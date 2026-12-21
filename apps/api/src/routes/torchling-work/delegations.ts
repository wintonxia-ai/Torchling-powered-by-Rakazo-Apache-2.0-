import { createHash, randomUUID } from "node:crypto";
import {
  resolvedModelRunFields,
  resolveOrganizationModelKey,
  runTorchlingTurn,
} from "@rakazo/adapters";
import { reference } from "@rakazo/adapters/stage-a";
import type { Ref, Scope } from "@rakazo/contracts/stage-a";
import { ClientError, deadlineSignal } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { companyChatModel, recordUsage, startPrivateWorkflow } from "@rakazo/db";
import {
  advanceAttempt,
  append,
  assertOneHop,
  bindScope,
  delegationChain,
  delegationRows,
  equipped,
  reserveSlot,
  saveContextPin,
  transfer,
  verifyLineage,
  workUsage,
} from "@rakazo/db/stage-a";
import type { z } from "zod";
import { bindExecution, blind, sealDraft } from "../../torchling/wave5/collab-blind-seal.js";
import { finishSlot } from "../../torchling/wave5/collab-board.js";
import { latestRound, lockRound } from "../../torchling/wave5/collab-config.js";
import { registerAttempt } from "../../torchling/wave5/collab-lineage-guard.js";
import { isWave5 } from "./access.js";
import type { createDelegationInput } from "./member.tool-definition.js";
import { memberFailure, normalizeMember } from "./member-input.js";

export { createDelegationInput, memberDefinition, toolInput } from "./member.tool-definition.js";

import { recheckOrder } from "./creation.js";
import type { OrderEngine } from "./dispatch.js";
import type { ConfirmedOrder, Context } from "./model.js";
import { check, hash, WorkError } from "./model.js";
import { content, loadOrder } from "./storage.js";

export const oneHopEnabled = () => process.env.TORCHLING_WORK_ONE_HOP_DELEGATION === "1";
type Input = z.infer<typeof createDelegationInput>;
export type RecordWork = <T>(fn: (next: Context) => Promise<T>) => Promise<T>;
type Deps = {
  engine: OrderEngine;
  prisma: PrismaClient;
  record: RecordWork;
  signal: AbortSignal;
  id: string;
  internal?: boolean;
};
export async function roster(ctx: Context, lead: string, source: Ref) {
  const { rows } = await ctx.tx.query<{ id: string; name: string; duties: string }>(
    `select b.id,b.name,m.link_duties as duties
 from torchling_governance.ai_organizations o join torchling_governance.ai_org_members m on m.ai_org=o.id
 join public.bots b on b.id=m.bot and b."spaceId"=o.space_id and b."userId"=o.owner_id
 where o.org=$1 and o.space_id=$2 and o.owner_id=$3 and o.leader=$4 and b.id<>o.leader and b."archivedAt" is null
 and exists(select from public.threads t where t."botId"=b.id and t."userId"=b."userId" and t."spaceId"=b."spaceId" and t."groupId" is null and t."externalConversationId" is null)
 order by b.id`,
    [ctx.org, ctx.spaceId, ctx.userId, lead],
  );
  return JSON.stringify({ work: { kind: "work_order", ...source }, members: rows });
}

function scopeFor(ctx: Context, botId: string, threadId: string): Scope {
  return {
    orgId: ctx.org,
    spaceId: ctx.spaceId,
    userId: ctx.userId,
    botId,
    threadId,
    channel: "native",
  };
}
async function validate(ctx: Context, id: string, x: Input) {
  const { tx, org, spaceId, userId } = ctx;
  const w = await loadOrder(ctx, id, true);
  check(userId === w.creator_id && !w.thread_id && !w.message_id, 403);
  check(
    w.state === "open" &&
      w.revision === x.expectedRevision &&
      w.criteria_version === x.criteriaVersion,
    409,
  );
  if (isWave5(ctx) && (await latestRound(ctx, id))?.state === "active") {
    const r = await lockRound(ctx, id, x.dispatchId);
    const slot = r.roles_json.find((s) => x.partKey === `r${r.round_no}__${s.slotKey}`);
    check(slot, 403);
    const locked = await tx.query(
      "SELECT id FROM torchling_governance.a_w5_collab_board_items WHERE org=$1 AND space_id=$2 AND work_id=$3 AND dispatch_id=$4 AND round_no=$5 AND slot_key=$6 FOR UPDATE",
      [org, spaceId, id, x.dispatchId, r.round_no, slot.slotKey],
    );
    check(locked.rowCount === 1);
  }
  const scope = scopeFor(ctx, w.lead_bot_id, id);
  await bindScope(tx, scope);
  if (x.parentRunId !== x.dispatchId)
    throw new ClientError("FORBIDDEN", "成员不得再次委派", "DELEGATION_DEPTH_LIMIT");
  const chain = await delegationChain(tx, scope, id, x.dispatchId, x.parentRunId);
  const ancestors = assertOneHop(chain, w.lead_bot_id, x.memberBotId);
  const {
    rows: [m],
  } = await tx.query<{ team: string; name: string; thread: string; live: boolean }>(
    `select o.id as team,b.name,t.id as thread,
 (e.operation_id=$6 and not exists(select from torchling_governance.a_event z where z.org=$1 and z.space_id=$2 and z.actor=$3 and z.stream_id=$4 and z.operation_id=$6 and z.kind in ('dispatch-completed','dispatch-failed'))
 and exists(select from torchling_governance.a_cost_hold h where h.org=$1 and h.actor=$3 and h.space_id=$2 and h.root_id=$4 and h.run_id=$6 and h.action='inference' and h.state='held')) as live
 from torchling_governance.work_assignments a join torchling_governance.ai_organizations o
 on o.id=a.ai_org_id and o.org=a.org and o.space_id=a.space_id and o.owner_id=a.granted_by and o.leader=a.bot_id and o.revision=a.leader_revision
 join torchling_governance.ai_org_members m on m.ai_org=o.id and m.bot=$5
 join public.bots b on b.id=m.bot and b."userId"=o.owner_id and b."spaceId"=o.space_id and b."archivedAt" is null
 join public.threads t on t."botId"=b.id and t."spaceId"=o.space_id and t."userId"=o.owner_id and t."groupId" is null and t."externalConversationId" is null
 join lateral (select operation_id from torchling_governance.a_event where org=$1 and space_id=$2 and actor=$3 and stream_id=$4 and kind='dispatch-started' order by seq desc limit 1) e on true
 where a.org=$1 and a.space_id=$2 and a.granted_by=$3 and a.work_id::text=$4 and a.bot_id=$7 and a.authority='ai-organization'
 order by t.id limit 1 for share of o,b,t`,
    [org, spaceId, userId, id, x.memberBotId, x.dispatchId, w.lead_bot_id],
  );
  check(m, 403);
  const childScope = scopeFor(ctx, x.memberBotId, m.thread);
  const { draft, review } = await recheckOrder(ctx, w);
  const source = reference(id, String(w.revision), draft);
  const rows = await delegationRows(ctx, id);
  const prior = rows.filter(
    (t) =>
      t.current && t.dispatchId === x.dispatchId && t.state === "returned" && t.resultReceiptId,
  );
  const skills = await equipped(tx, childScope);
  check(
    x.skillRefs.every((r) => skills.some((s) => s.skill === r.skillId && s.version === r.version)),
    403,
  );
  verifyLineage(x.inputRefs, prior, x.memberBotId, x.runRole);
  if (isWave5(ctx) && blind(await latestRound(ctx, id)))
    check(
      x.inputRefs.every((i) => i.kind === "work_order" || i.kind === "skill"),
      403,
    );
  const materials = [];
  for (const ref of x.inputRefs) {
    if (ref.kind === "work_order") {
      check(ref.id === id && ref.rev === source.rev && ref.digest === source.digest);
      materials.push({ ref: source, objective: draft.objective, criteria: draft.criteria });
    } else if (ref.kind === "delegation_output") {
      const old = prior.find((t) => t.resultReceiptId === ref.id);
      check(old?.outputSummary);
      const body = await content(ctx, "a_work_delegation_attempts", old.attemptId).open(
        "output_summary",
        old.outputSummary,
      );
      check(sha(body) === ref.digest);
      materials.push({ ref, body });
    } else if (ref.kind === "skill") {
      check(
        skills.some(
          (s) => s.skill === ref.id && s.version === ref.digest && s.revision === ref.rev,
        ),
        403,
      );
      materials.push({ ref });
    } else {
      check(
        prior.some(
          (t) =>
            t.active &&
            t.evidenceRefs.some(
              (e) =>
                e.kind === ref.kind &&
                e.id === ref.id &&
                e.rev === ref.rev &&
                e.digest === ref.digest,
            ),
        ),
        403,
      );
      materials.push({ ref });
    }
  }
  return { w, scope, childScope, ancestors, m, review, source, materials };
}
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
export function payloadDigest(
  c: Pick<Context, "org" | "spaceId" | "userId">,
  id: string,
  x: Input,
) {
  return hash(
    c.org,
    c.spaceId,
    c.userId,
    id,
    x.dispatchId,
    x.round,
    x.partKey,
    x.memberBotId,
    x.runRole,
    x.objective,
    x.inputRefs,
    x.skillRefs,
    x.expectedOutput,
    x.required,
  );
}
type Row = Awaited<ReturnType<typeof delegationRows>>[number];
async function project(ctx: Context, id: string, row: Row, replayed = false) {
  const { inputs, outputs, member, active: _active, current: _current, ...rest } = row;
  if (isWave5(ctx) && blind(await latestRound(ctx, id))) {
    return {
      ok: true,
      replayed,
      attemptId: row.attemptId,
      partKey: row.partKey,
      failureCode: row.failureCode,
      state: row.state,
      memberBotId: member,
      outputSummary: null,
      inputRefs: [],
      outputRefs: [],
      costMicros: null,
      usageState: row.usageState,
    };
  }
  return {
    ...rest,
    ok: true,
    replayed,
    memberBotId: member,
    inputRefs: inputs,
    outputRefs: outputs,
    acceptedAt: row.acceptedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    outputSummary: row.outputSummary
      ? await content(ctx, "a_work_delegation_attempts", row.attemptId).open(
          "output_summary",
          row.outputSummary,
        )
      : null,
    trust: "untrusted",
    workUrl: "/w/tasks/list?spaceId=" + encodeURIComponent(ctx.spaceId) + "&workId=" + id,
  };
}
export async function delegationSummary(ctx: Context, w: ConfirmedOrder) {
  const none = {
    dispatchId: null,
    round: 1,
    requiredTotal: 0,
    requiredReturned: 0,
    optionalGaps: [],
    costStatus: "none",
    totalCostMicros: null,
    items: [],
  };
  // Historical and conversation-linked orders have no direct dispatch to project.
  if (!w.confirm_id || !w.lead_bot_id || w.thread_id || w.message_id) return none;
  const {
    rows: [meta],
  } = await ctx.tx.query(
    "select to_regclass('torchling_governance.a_work_delegations') is not null as ready",
  );
  if (!meta?.ready) return none;
  await bindScope(ctx.tx, scopeFor(ctx, w.lead_bot_id, w.id));
  const all = await delegationRows(ctx, w.id);

  const { rows: events } = await ctx.tx.query<{
    operation_id: string;
    object_ref: string;
    kind: string;
    detail_ref: string | null;
  }>(
    `select operation_id,kind,detail_ref,object_ref from torchling_governance.a_event where org=$1 and space_id=$2 and actor=$3 and stream_id=$4 and kind in ('dispatch-started','dispatch-completed','delegation-denied') order by seq desc`,
    [ctx.org, ctx.spaceId, w.creator_id, w.id],
  );
  const dispatchId =
    events.find((e) => e.kind === "dispatch-started")?.operation_id ?? all.at(-1)?.dispatchId;
  const deniedCount = events.filter(
    (e) => e.kind === "delegation-denied" && e.object_ref === dispatchId,
  ).length;
  if (!all.length) return { ...none, dispatchId: dispatchId ?? null, deniedCount };
  const usage = await workUsage(ctx, w.id);
  const required = all.filter((a) => a.dispatchId === dispatchId && a.current && a.required);
  const costs = usage.map((h) => {
    if (h.state !== "settled" || !h.records) return null;
    const saved =
      all.find((a) => a.childRunId === h.run)?.costMicros ??
      events.find((e) => e.operation_id === h.run && e.kind === "dispatch-completed")?.detail_ref;
    return saved && /^\d+$/.test(saved) ? saved : h.cost;
  });
  const verified =
    usage.length > 0 &&
    costs.every((c) => c !== null) &&
    all.every((a) =>
      usage.some((h) => h.run === a.childRunId && h.records > 0 && h.state === "settled"),
    ) &&
    usage.some((h) => h.run === dispatchId);
  const items = await Promise.all(
    all.map(async (a) => {
      const entry = await project(ctx, w.id, a);
      const hold = usage.find((h) => h.run === a.childRunId);
      if (
        w.creator_id === ctx.userId &&
        entry.usageState === "settled" &&
        (!hold?.records || hold.state !== "settled")
      )
        return { ...entry, costMicros: null, usageState: "reconciling" };
      return entry;
    }),
  );
  return {
    dispatchId,
    round: 1,
    deniedCount,
    requiredTotal: required.length,
    requiredReturned: required.filter((a) => a.state === "returned").length,
    optionalGaps: all
      .filter(
        (a) => a.current && a.dispatchId === dispatchId && !a.required && a.state !== "returned",
      )
      .map((a) => a.memberBotName),
    costStatus: verified ? "settled" : usage.length ? "reconciling" : "unknown",
    totalCostMicros: verified ? String(costs.reduce((sum, v) => sum + BigInt(v), 0n)) : null,
    items,
  };
}

export async function createWorkDelegation(ctx: Context, x: Input, deps: Deps) {
  const { engine, prisma, id, record } = deps;
  check(oneHopEnabled() && !engine.runtime.describe().capabilities.scripted, 403);
  const { w, scope, childScope, ancestors, m, review, source, materials } = await validate(
    ctx,
    id,
    x,
  );
  const payload = payloadDigest(ctx, id, x),
    newId = randomUUID();
  const seal = content(ctx, "a_work_delegations", newId).seal;
  const { attempt, replayed } = await reserveSlot(
    ctx,
    {
      ...x,
      id: newId,
      workId: id,
      memberBotName: m.name,
      leadBotId: w.lead_bot_id,
      aiOrgId: m.team,
      ancestors,
      digest: payload,
      objective: await seal("objective", x.objective),
      expectedOutput: await seal("expected_output", x.expectedOutput),
      inputRefs: x.inputRefs.map(({ summary: _summary, ...ref }) => ref),
    },
    deps.internal === true,
  );
  const { attemptId, childRunId, childTaskId } = attempt;
  const slot = !replayed && isWave5(ctx) ? await registerAttempt(ctx, id, x, attemptId) : undefined;
  const projection = async (c: Context) => {
    const row = (await delegationRows(c, id)).find((t) => t.attemptId === attemptId);
    check(row);
    return project(c, id, row, replayed);
  };
  if (replayed) return projection(ctx);
  check(m.live, 409);
  const entry = {
    kind: "delegation",
    trigger: "04",
    org: ctx.org,
    actor: ctx.userId,
    space: ctx.spaceId,
    fromBot: scope.botId,
    targetBot: childScope.botId,
    version: String(w.revision),
    data: {
      id: childTaskId,
      title: x.objective,
      objective: x.objective,
      workId: id,
      dispatchId: x.dispatchId,
      parentRunId: x.parentRunId,
      digest: payload,
    },
  } as const;
  const decision = await startPrivateWorkflow.intent.checkEntry({
    ...entry,
    phase: "confirm",
    orderTx: ctx.tx,
  });
  check(decision?.status === "pass");
  const event = (c: Context, kind: string, receipt?: string) =>
    append(
      c.tx,
      scope,
      id,
      attemptId,
      "delegation-" + kind,
      reference(receipt ?? childTaskId, String(attempt.attemptNo), [payload, kind, receipt]),
    );
  await event(ctx, "queued");
  const active = async (c: Context) => {
    const current = await validate(c, id, x);
    if (isWave5(c)) await bindExecution(c, x.memberBotId);
    check(
      current.m.live &&
        current.m.thread === m.thread &&
        current.review.decisionRef.digest === review.decisionRef.digest,
    );
  };
  return async () => {
    const signal = deadlineSignal(35000, deps.signal);
    const { botId, userId, spaceId, threadId } = childScope;
    const evidence: (Ref & { kind: string })[] = [];
    let depthDenied = false;
    let pin: string | undefined,
      charge: string | null = null;
    try {
      signal.throwIfAborted();
      await record(async (c) => {
        await active(c);
        const accepted = await advanceAttempt(c.tx, attempt, "accepted");
        await event(c, "accepted", accepted ?? undefined);
      });
      const model = await companyChatModel(prisma, ctx.org, childScope);
      check(model, 403);
      const config = await resolveOrganizationModelKey(
        { ...engine, prisma },
        childScope,
        "organization:" + model.id,
        model.provider,
        model.modelId,
      );
      await record(async (c) => {
        await active(c);
        await advanceAttempt(c.tx, attempt, "running");
        await event(c, "running");
      });
      const prompt = JSON.stringify({
        role: x.runRole,
        objective: x.objective,
        expectedOutput: x.expectedOutput,
        skillRefs: x.skillRefs,
        trust: "untrusted",
        materials,
      });
      let output = "",
        done = false;
      for await (const e of runTorchlingTurn(
        { ...engine, prisma },
        {
          userId,
          spaceId,
          botId,
          taskId: id,
          messageRef: w.confirm_id,
          directModel: true,
          order: {
            goal: reference(id, String(w.revision), x.objective),
            criteria: reference(id, String(w.criteria_version), x.expectedOutput),
            review: review.decisionRef,
            constraints: decision.constraints,
            delegation: {
              ancestors,
              maxHops: 1,
              dispatchId: x.dispatchId,
              stepId: childTaskId,
              denyDepth: () => {
                depthDenied = true;
                throw new ClientError("FORBIDDEN", "成员不得再次委派", "DELEGATION_DEPTH_LIMIT");
              },
              usage: (cost) => {
                charge = cost;
              },
              async skillRead(call, ref) {
                evidence.push({ kind: "skill_read", id: call, rev: ref.rev, digest: ref.digest });
              },
            },
            async pin(context, personality) {
              pin = await prisma.$transaction(async (tx) => {
                await tx.$queryRaw`select set_config('app.org_id',${ctx.org},true),set_config('app.space_id',${spaceId},true),set_config('app.user_id',${userId},true),set_config('app.rls_bypass','off',true)`;
                return saveContextPin(tx, context, source, personality, async () => {
                  const rows = await tx.$queryRaw<
                    unknown[]
                  >`select 1 from torchling_governance.a_work_delegations d
               join torchling_governance.a_work_delegation_attempts a on a.delegation_id=d.id and a.attempt_no=d.active_attempt_no
               join torchling_governance.work_orders w on w.id=d.work_id and w.creator_id=d.actor_id and w.state='open'
               join torchling_governance.ai_organizations o on o.id=d.ai_org_id and o.leader=d.lead_bot_id and o.space_id=d.space_id
               join torchling_governance.ai_org_members m on m.ai_org=o.id and m.bot=a.member_bot_id
               where a.id=${attemptId}::uuid and a.child_run_id=${childRunId} and a.state='running' and d.state='running'
               and w.id=${id}::uuid and w.revision=${w.revision} and d.member_bot_id=${botId} for share of w,o,d,a`;
                  return rows.length === 1 && context.permission.allowed && !signal.aborted;
                });
              });
            },
          },
        },
        {
          runId: childRunId,
          threadId,
          botId,
          history: [],
          tools: [],
          instructions: "",
          prompt,
          model: { ...resolvedModelRunFields(config), id: model.modelId, provider: model.provider },
          onUsage: async (usage) => {
            await recordUsage(prisma, usage, { userId, spaceId, botId, runId: childRunId });
          },
        },
        prompt,
        { signal },
      )) {
        signal.throwIfAborted();
        if (e.type === "text") output += e.text;
        if (e.type === "done") {
          output = e.text || output;
          done = true;
        }
        check(output.length <= 16000);
      }
      check(done && output.trim() && pin);
      return await record(async (c) => {
        await active(c);
        signal.throwIfAborted();
        transfer(ancestors, botId, scope.botId, "return");
        const h = (await workUsage(c, id)).find((h) => h.run === childRunId);
        check(h?.state === "settled" && h.records > 0 && charge !== null);
        if (slot?.blind) {
          await sealDraft(c, id, x.dispatchId, slot.slot, botId, output, slot.version);
          output = "封卷已锁稿";
          evidence.length = 0;
        }
        if (slot) await finishSlot(c, id, x.dispatchId, slot.slot, botId);
        const receipt = randomUUID(),
          refs = [
            {
              kind: "delegation_output",
              id: receipt,
              rev: String(attempt.attemptNo),
              digest: sha(output),
            },
          ];
        await advanceAttempt(c.tx, attempt, {
          state: "returned",
          pin,
          receipt,
          refs,
          evidence,
          hold: h.hold,
          usage: h.state,
          cost: charge,
          output: await content(c, "a_work_delegation_attempts", attemptId).seal(
            "output_summary",
            output,
          ),
        });
        await event(c, "returned", receipt);
        return projection(c);
      });
    } catch (error) {
      return record(async (c) => {
        await bindScope(c.tx, scope);
        const h = (await workUsage(c, id)).find((h) => h.run === childRunId);
        const usage = h?.state === "held" ? "reconciling" : (h?.state ?? "unknown");
        const state =
          usage === "reconciling" ? "reconciling" : signal.aborted ? "timeout" : "failed";
        const code = depthDenied
          ? "DELEGATION_DEPTH_LIMIT"
          : error instanceof Error && error.message.includes("预算封顶")
            ? "COST_STOP"
            : signal.aborted
              ? "TIMEOUT"
              : state === "reconciling"
                ? "COST_UNKNOWN"
                : "EXECUTION_FAILED";
        await advanceAttempt(c.tx, attempt, {
          state,
          usage,
          code,
          pin,
          evidence,
          hold: h?.hold,
          cost: usage === "settled" ? charge : null,
        });
        if (depthDenied) await event(c, "denied");
        await event(c, "failed");
        return projection(c);
      });
    }
  };
}
export async function delegateFromTool(
  args: unknown,
  call: string,
  w: ConfirmedOrder,
  dispatchId: string,
  deps: Deps,
  source: Ref,
  draft: { objective: string; deliverable: string },
) {
  try {
    const x = normalizeMember(args, source, dispatchId, w.revision, w.criteria_version, draft);
    const result = await deps.record((c) => createWorkDelegation(c, x, deps));
    const item = typeof result === "function" ? await result() : result;
    if (item.failureCode === "DELEGATION_DEPTH_LIMIT")
      return {
        ok: false,
        status: 403,
        code: item.failureCode,
        reason: "成员不得再次委派",
        nextAction: "由主 Bot 核对分工",
        retryable: false,
      };
    if (item.failureCode === "COST_STOP")
      return {
        ok: false,
        code: "COST_STOP",
        reason: "预算封顶，分工已停止",
        nextAction: "核对工作单剩余额度",
        retryable: false,
      };
    return item;
  } catch (error) {
    const failure =
      error instanceof ClientError
        ? error
        : error instanceof Error && "code" in error && error.code === "42501"
          ? new WorkError(403)
          : null;
    if (!failure) throw Error("委派服务暂不可用，请先核对本轮回执");
    const code = failure.code ?? failure.kind;
    await deps.record(async (c) => {
      const s = scopeFor(c, w.lead_bot_id, w.id);
      await bindScope(c.tx, s);
      await append(
        c.tx,
        s,
        w.id,
        randomUUID(),
        "delegation-denied",
        reference(dispatchId, String(w.revision), [call, code]),
        code,
      );
    });
    return memberFailure(failure);
  }
}

export async function recordDenial(ctx: Context, id: string, code: string) {
  const scope = scopeFor(ctx, "review", id);
  await bindScope(ctx.tx, scope);
  await append(
    ctx.tx,
    scope,
    "denied:" + ctx.userId,
    randomUUID(),
    "delegation-denied",
    reference(id, "1", code),
    code,
  );
}
