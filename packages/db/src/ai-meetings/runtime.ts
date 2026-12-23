import { randomUUID } from "node:crypto";
import type { AgentRunModel, AgentRuntime } from "@rakazo/adapter-kit";
import { deadlineSignal } from "@rakazo/core";
import type { EvidenceSourceRef, Meeting, Seat } from "../../../contracts/src/ai-meetings/types.js";
import { meetingPrompt } from "./meeting.prompt.js";
import type { Context } from "./store.js";
import {
  bots,
  clean,
  ensure,
  entries,
  find,
  inspect,
  meetings,
  minutesFor,
  seats,
} from "./store.js";

export type Runtime = {
  runtime: AgentRuntime;
  resolveModel(scope: { spaceId: string; userId: string; botId: string }): Promise<AgentRunModel>;
};
export type Execute = <T>(body: (c: Context) => Promise<T>) => Promise<T>;
export type Panel = {
  meeting: Meeting;
  panel: Seat[];
  resources: Map<string, string>;
  published: string[];
  evidence: EvidenceSourceRef[];
};
export async function prepare(
  c: Context,
  m: Meeting,
  mode: string,
  resume = false,
): Promise<Panel> {
  const round =
    resume && m.unsealed_round < m.current_round ? m.current_round : m.current_round + 1;
  ensure(
    round <= m.max_rounds &&
      (!resume || !["cost_limit", "round_limit"].includes(m.pause_state ?? "")),
    409,
    "LIMIT_REACHED",
  );
  ensure(round === 1 || m.template_kind !== "blind_vote", 409, "ROUND_CLOSED");
  ensure(!m.version_stale, 409, "DOCUMENT_VERSION_STALE");
  const { participants, entries: submitted, evidenceSummary } = await inspect(c, m);
  const available = await bots(c);
  const panel = participants.filter(
    (p) =>
      p.participant_kind === "bot" &&
      p.role !== "observer" &&
      p.status !== "removed" &&
      !(resume && round === m.current_round && p.status === "submitted"),
  );
  if (m.template_kind === "red_blue_review" && round > 1) {
    const red = panel.filter((p) => p.role === "proposer"),
      blue = panel.filter((p) => p.role === "challenger");
    panel.splice(0, panel.length);
    while (red.length || blue.length) {
      const r = red.shift(),
        b = blue.shift();
      if (r) panel.push(r);
      if (b) panel.push(b);
    }
  }
  for (const p of panel) {
    ensure(available.some((b) => b.id === p.participant_id));
    if (round === 1) {
      const seen = await c.tx.query("SELECT 1 WHERE torchling_governance.meeting_exposed($1,$2)", [
        m.topic_key,
        p.participant_id,
      ]);
      ensure(!seen.rowCount, 403, "BLIND_REENTRY_FORBIDDEN");
    }
  }
  await c.tx.query(
    `UPDATE ${meetings} SET status='running',pause_state=NULL,mode=$2,current_round=$3,run_epoch=run_epoch+1,version=version+1 WHERE meeting_id=$1`,
    [m.meeting_id, mode, round],
  );
  await c.tx.query(
    `UPDATE ${seats} SET status='pending' WHERE meeting_id=$1 AND participant_kind='bot' AND participant_id=ANY($2) AND removed_at IS NULL`,
    [m.meeting_id, panel.map((p) => p.participant_id)],
  );
  return {
    meeting: await find(c, m.meeting_id),
    panel,
    resources: new Map(available.map((b) => [b.id, b.resource])),
    evidence: evidenceSummary.slice(0, 24),
    published: submitted
      .filter((s) => s.visibility === "unsealed")
      .map((s) => s.body_text)
      .slice(-20),
  };
}
export async function stop(c: Context, m: Meeting, reason: string, close = false) {
  const id = m.meeting_id;
  await c.tx.query(
    `UPDATE ${seats} SET status='absent' WHERE meeting_id=$1 AND participant_kind='bot' AND status='pending'`,
    [id],
  );
  if (close && m.unsealed_round < m.current_round) await reveal(c, m);
  await c.tx.query(
    `UPDATE ${meetings} SET status=$2,pause_state=$3,close_reason=$4,spent_cost_micros=spent_cost_micros+reserved_cost_micros,reserved_cost_micros=0,version=version+1 WHERE meeting_id=$1`,
    [id, close ? "closed" : "paused", close ? null : reason, close ? reason : null],
  );
  if (close) await minutesFor(c, await find(c, id));
}
export async function reveal(c: Context, m: Meeting) {
  await c.tx.query("SELECT torchling_governance.meeting_unseal($1,$2)", [m.meeting_id, m.version]);
}
export async function advance(c: Context, m: Meeting) {
  await reveal(c, m);
  const current = await find(c, m.meeting_id);
  if (m.template_kind === "blind_vote" || m.current_round >= m.max_rounds) {
    await stop(c, current, "round_limit");
    return;
  }
  return prepare(c, current, m.mode ?? "interactive");
}
export const meetingTrigger = "ai_meeting";
type Result = {
  evidence?: EvidenceSourceRef[];
  text: string;
  cost: number;
  reserved: number;
  limit: boolean;
};
async function invoke(
  r: Runtime | undefined,
  plan: Panel,
  p: Seat,
  signal: AbortSignal,
  authorize: (upper: number) => Promise<void>,
  share: number,
): Promise<Result> {
  const m = plan.meeting,
    botId = p.participant_id;
  let cost = 0,
    reserved = 0,
    limit = false,
    called = false;
  try {
    if (!r || signal.aborted) return { text: "", cost, reserved, limit };
    const spaceId = plan.resources.get(botId);
    ensure(spaceId);
    const model = await r.resolveModel({ userId: m.host_user_id, spaceId, botId });
    const previous = model.callObserver;
    const runId = `${meetingTrigger}:${randomUUID()}`;
    const request = {
      trigger: meetingTrigger,
      runId,
      threadId: m.meeting_id,
      botId,
      instructions: meetingPrompt(m.template_kind, p.role, m.current_round),
      prompt: JSON.stringify({
        topic: m.title,
        forbiddenActions: m.forbidden_actions_jsonb,
        publicStatements: plan.published,
        evidence: plan.evidence.map(({ label, snippet, version }, i) => ({
          n: i + 1,
          label,
          snippet,
          version,
        })),
        role: p.role,
        round: m.current_round,
      }),
      history: [],
      tools: [],
      allowSilentEmpty: true,
      model: {
        ...model,
        maxTokens: Math.min(model.maxTokens ?? 1024, 1024),
        callObserver: {
          async beforeCall(call) {
            signal.throwIfAborted();
            const upper = Math.ceil((call.maxCostUsd ?? 0) * 1e6);
            if (
              called ||
              !call.maxOutputTokens ||
              !Number.isSafeInteger(upper) ||
              upper <= 0 ||
              upper > share
            ) {
              limit = true;
              throw Error("MEETING_COST_LIMIT");
            }
            await authorize(upper);
            reserved = upper;
            cost = upper;
            signal.throwIfAborted();
            called = true;
            const receipt = previous ? await previous.beforeCall(call) : runId;
            cost = upper;
            signal.throwIfAborted();
            return receipt;
          },
          onRequestId: previous?.onRequestId?.bind(previous),
          async afterCall(receipt, usage) {
            if (usage === null) cost = 0;
            else if (usage.costUsd != null && usage.costUsd >= 0)
              cost = Math.min(cost, Math.ceil(usage.costUsd * 1e6));
            return (await previous?.afterCall(receipt, usage)) ?? undefined;
          },
        },
      } satisfies AgentRunModel,
    };
    let text = "",
      done = false;
    for await (const event of r.runtime.run(request, { signal })) {
      signal.throwIfAborted();
      if (event.type === "text") text += event.text;
      if (event.type === "done") {
        done = true;
        text = event.text || text;
      }
      if (["ask", "takeover", "tool", "subagent"].includes(event.type))
        throw Error("MEETING_NO_TOOLS");
    }
    text = text.trim();
    if (
      !called ||
      !done ||
      text.length > 6000 ||
      (m.template_kind === "blind_vote" && !["赞成", "反对", "弃权"].includes(text))
    )
      text = "";
    clean(text);
    return {
      text,
      cost,
      reserved,
      limit,
      evidence: plan.evidence.filter((_, i) => text.includes(`[${i + 1}]`)),
    };
  } catch {
    return { text: "", cost, reserved, limit };
  }
}
export async function dispatch(
  plan: Panel,
  run: Execute,
  r: Runtime | undefined,
  signal: AbortSignal,
): Promise<void> {
  const { meeting: m, panel } = plan,
    id = m.meeting_id;
  const share = Math.floor(
    (Number(m.max_cost_micros) - Number(m.spent_cost_micros)) / Math.max(1, panel.length),
  );
  const active = (x: Meeting) =>
    x.status === "running" &&
    x.run_epoch === m.run_epoch &&
    x.current_round === m.current_round &&
    x.unsealed_round < m.current_round;
  const eligible = async (c: Context, bot: string) =>
    (await bots(c)).some((b) => b.id === bot && b.resource === plan.resources.get(bot));
  const perform = async (p: Seat) => {
    const bot = p.participant_id;
    const result = await invoke(
      r,
      plan,
      p,
      deadlineSignal(90000, signal),
      (upper) =>
        run(async (c) => {
          const live = await find(c, id, true);
          ensure(active(live) && !live.version_stale);
          const a = await c.tx.query(
            `SELECT FROM ${seats} WHERE meeting_id=$1 AND participant_kind='bot' AND participant_id=$2 AND status='pending'`,
            [id, bot],
          );
          ensure(a.rowCount && (await eligible(c, bot)));
          if (m.current_round === 1) {
            ensure(
              !(
                await c.tx.query("SELECT 1 WHERE torchling_governance.meeting_exposed($1,$2)", [
                  m.topic_key,
                  bot,
                ])
              ).rowCount,
            );
          }
          await c.tx.query(
            `UPDATE ${meetings} SET reserved_cost_micros=reserved_cost_micros+$2,version=version+1 WHERE meeting_id=$1`,
            [id, upper],
          );
        }),
      share,
    );
    return run(async (c) => {
      const live = await find(c, id, true);
      if (!active(live)) return;
      const pending = await c.tx.query(
        `SELECT FROM ${seats} WHERE meeting_id=$1 AND participant_kind='bot' AND participant_id=$2 AND status='pending'`,
        [id, bot],
      );
      if (!pending.rowCount) return;
      if (result.text && !(await eligible(c, bot))) result.text = "";
      if (result.text) {
        const blind = m.current_round === 1;
        const kind =
          m.template_kind === "blind_vote"
            ? "vote"
            : p.role === "proposer"
              ? "claim"
              : p.role === "challenger"
                ? "rebuttal"
                : "opinion";
        await c.tx.query(
          `INSERT INTO ${entries}(org_id,space_id,meeting_id,round_no,phase,author_kind,author_id,entry_kind,body_text,visibility,doc_version_seen,idempotency_key,evidence_refs_jsonb)
 VALUES($1,$2,$3,$4,$5,'bot',$6,$7,$8,$9,$10,$11,$12)`,
          [
            c.org,
            c.spaceId,
            id,
            m.current_round,
            blind ? "sealed" : "public",
            bot,
            kind,
            result.text,
            blind ? "sealed" : "unsealed",
            m.linked_doc_ref_jsonb?.version,
            `bot:${bot}:${m.current_round}`,
            JSON.stringify(result.evidence ?? []),
          ],
        );
      }
      await c.tx.query(
        `UPDATE ${seats} SET status=$3 WHERE meeting_id=$1 AND participant_kind='bot' AND participant_id=$2`,
        [id, bot, result.text ? "submitted" : result.limit ? "failed" : "absent"],
      );
      await c.tx.query(
        `UPDATE ${meetings} SET spent_cost_micros=spent_cost_micros+$2,reserved_cost_micros=reserved_cost_micros-$3,version=version+1 WHERE meeting_id=$1`,
        [id, result.cost, result.reserved],
      );
      if (
        (
          await c.tx.query(
            `SELECT FROM ${seats} WHERE meeting_id=$1 AND participant_kind='bot' AND status='pending'`,
            [id],
          )
        ).rowCount
      )
        return;
      const latest = await find(c, id);
      if (
        Number(latest.spent_cost_micros) >= Number(m.max_cost_micros) ||
        (await c.tx.query(`SELECT FROM ${seats} WHERE meeting_id=$1 AND status='failed'`, [id]))
          .rowCount
      ) {
        await stop(c, latest, "cost_limit");
        return;
      }
      if (m.mode === "autonomous") return advance(c, latest);
    });
  };
  if (!panel.length) {
    await run(async (c) => {
      const live = await find(c, id, true);
      if (active(live)) await stop(c, live, "no_eligible_member");
    });
    return;
  }
  const parallel = m.template_kind !== "red_blue_review" || m.current_round === 1;
  if (parallel) {
    const next = (await Promise.all(panel.map(perform))).find(Boolean);
    if (next && !signal.aborted) await dispatch(next, run, r, signal);
  } else {
    for (const p of panel) {
      if (signal.aborted) return;
      plan.published = await run(async (c) =>
        (await inspect(c, await find(c, id))).entries.map((s) => s.body_text).slice(-20),
      );
      const next = await perform(p);
      if (next) await dispatch(next, run, r, signal);
    }
  }
}
