import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type {
  QuickFields,
  QuickInput,
  QuickOptions,
} from "../../../../../packages/contracts/src/stage-a/quick-work.js";
import { specification } from "../../../../../packages/contracts/src/stage-a/quick-work.js";
import type { Wave5WorkItem } from "../../../../../packages/contracts/src/torchling-wave5-work.js";
import { bots } from "../../../../../packages/db/src/ai-meetings/store.js";
import { instant } from "../../torchling/wave5/native-events.js";
import { assertZone } from "../../torchling/wave5/schedule-projection.js";
import { mappedBot } from "../../torchling/wave5/work-dynamic-cards.js";
import { candidates } from "./access.js";
import type { orderCreate } from "./creation.js";
import { createOrder } from "./creation.js";
import type { Context, Ref, State } from "./model.js";
import { check, hash, parse } from "./model.js";
import { content } from "./storage.js";

export async function people(c: Context) {
  const { rows } = await c.tx.query<Ref>(
    `SELECT u.id,u.name FROM public.space_members sm
 JOIN public.member m USING("organizationId","userId") JOIN public."user" u ON u.id=m."userId"
 WHERE sm."organizationId"=$1 AND sm."spaceId"=$2 AND m.role IN ('owner','admin','member')
 AND sm.role IN ('owner','member') AND u."deactivatedAt" IS NULL ORDER BY u.name,u.id`,
    [c.org, c.spaceId],
  );
  check(
    rows.some((u) => u.id === c.userId),
    403,
  );
  return rows;
}
export async function quickOptions(c: Context): Promise<QuickOptions> {
  const available = await candidates(c, null);
  const {
    rows: [scope],
  } = await c.tx.query<{ action: boolean }>(
    `SELECT kind<>'shared' OR manager AS action FROM torchling_governance.visible_workspaces($1,$2) WHERE id=$3`,
    [c.org, c.userId, c.spaceId],
  );
  const executable = new Set(scope?.action ? available?.bots.map((b) => b.id) : []);
  return {
    me: c.me,
    people: await people(c),
    bots: (await bots(c)).map(({ id, name, kind }) => ({
      id,
      name,
      kind,
      executable: executable.has(id),
    })),
  };
}

export async function quickCreate(
  c: Context,
  x: Omit<QuickInput, "botId"> & { botId?: string | null },
) {
  const { tx, spaceId, org, userId } = c;
  const reviewer = x.reviewerId ?? userId;
  const members = await people(c);
  check(
    [reviewer, x.assigneeId].every((id) => members.some((p) => p.id === id)),
    403,
  );
  if (x.botId) {
    check(
      (await bots(c)).some((b) => b.id === x.botId),
      403,
    );
    check(await mappedBot(c, { kind: "manual", bot: x.botId, source: null }), 403);
  }
  if (x.liveMeetingDecisionId) {
    check(!x.decisionId, 400);
    const decision = await tx.query(
      `SELECT d.decision_id FROM torchling_governance.a_live_meeting_decisions d
       JOIN torchling_governance.a_live_meetings m USING(org_id,space_id,meeting_id)
       WHERE d.org_id=$1 AND d.space_id=$2 AND d.decision_id=$3 AND m.host_user_id=$4
       AND m.state='ended' AND torchling_governance.live_attended(m.meeting_id) FOR UPDATE OF d`,
      [org, spaceId, x.liveMeetingDecisionId, userId],
    );
    check(decision.rowCount === 1, 403);
  }
  if (x.decisionId) {
    const allowed = await tx.query(
      `SELECT FROM torchling_governance.a_ai_meeting_decisions d
  JOIN torchling_governance.a_ai_meetings m USING(org_id,space_id,meeting_id)
  WHERE d.org_id=$1 AND d.space_id=$2 AND d.meeting_decision_id=$3 AND d.status IN ('approved','advisory_delivered')
  AND $4 IN (m.host_user_id,m.decision_owner_user_id) AND m.status='closed'`,
      [org, spaceId, x.decisionId, userId],
    );
    check(allowed.rowCount, 403);
  }
  const due = instant(x.dueAt, x.timeZone);
  const id = randomUUID(),
    digest = hash(x),
    { seal } = content(c, "quick_work", id);
  const args = [org, spaceId, userId, x.requestId, digest];
  const inserted = await tx.query(
    `INSERT INTO torchling_planner.quick_work
  (org,space_id,creator_id,request_id,request_hash,id,title,assignee_id,reviewer_id,due_at,time_zone,bot_id,decision_id,specification)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT DO NOTHING RETURNING id`,
    [
      ...args,
      id,
      await seal("title", x.title),
      x.assigneeId,
      reviewer,
      due,
      x.timeZone,
      x.botId,
      x.decisionId ?? null,
      await seal("specification", JSON.stringify(x.specification ?? {})),
    ],
  );
  const workId = inserted.rowCount
    ? id
    : (
        await tx.query<{ id: string }>(
          `SELECT id FROM torchling_planner.quick_work WHERE org=$1 AND space_id=$2 AND creator_id=$3 AND request_id=$4 AND request_hash=$5`,
          args,
        )
      ).rows[0]?.id;
  check(workId, 409);
  if (x.liveMeetingDecisionId) {
    const linked = await tx.query(
      `UPDATE torchling_governance.a_live_meeting_decisions SET quick_work_id=$4
       WHERE org_id=$1 AND space_id=$2 AND decision_id=$3 AND (quick_work_id IS NULL OR quick_work_id=$4)`,
      [org, spaceId, x.liveMeetingDecisionId, workId],
    );
    check(linked.rowCount === 1, 409);
  }
  return { ok: true, workId, replayed: !inserted.rowCount, dispatched: false };
}

type Row = {
  id: string;
  title: string;
  assignee_id: string;
  reviewer_id: string;
  creator_id: string;
  assignee: string;
  reviewer: string;
  creator: string;
  due_at: Date;
  time_zone: string;
  bot_id: string | null;
  bot_name: string | null;
  state: State;
  updated: string;
  decision_id: string | null;
  ai_work_id: string | null;
  specification: string;
};
export type QuickItem = Omit<Wave5WorkItem, "leadBot"> &
  QuickFields & { leadBot: Ref | null; updated: string };
export async function quickRows(c: Context, id?: string, bot?: string): Promise<QuickItem[]> {
  const { rows } = await c.tx.query<Row>(
    `SELECT q.*,q.updated_at::text updated,
 a.name assignee,r.name reviewer,u.name creator,b.name bot_name
 FROM torchling_planner.quick_work q LEFT JOIN public."user" a ON a.id=q.assignee_id
 LEFT JOIN public."user" r ON r.id=q.reviewer_id LEFT JOIN public."user" u ON u.id=q.creator_id
 LEFT JOIN torchling_planner.eligible_bots() b ON b.id=q.bot_id
 WHERE q.org=$1 AND q.space_id=$2 AND $3 IN (q.creator_id,q.assignee_id,q.reviewer_id)
 AND ($4::uuid IS NULL OR q.id=$4) AND ($5::text IS NULL OR b.id=$5)`,
    [c.org, c.spaceId, c.userId, id, bot],
  );
  return Promise.all(
    rows.map(async (r): Promise<QuickItem> => {
      const { open } = content(c, "quick_work", r.id);
      const review = r.state === "pending_review",
        needsMe = r.state !== "approved" && (review ? r.reviewer_id : r.assignee_id) === c.userId;
      return {
        quick: true,
        workId: r.id,
        spaceId: c.spaceId,
        spaceName: c.space.name,
        title: await open("title", r.title),
        updated: r.updated,
        taskNo: "",
        businessState: r.state,
        executionState: "not_dispatched",
        assignee: { id: r.assignee_id, name: r.assignee ?? "已离开" },
        creator: { id: r.creator_id, name: r.creator ?? "已离开" },
        reviewer: { id: r.reviewer_id, name: r.reviewer ?? "已离开" },
        leadBot: r.bot_id && r.bot_name ? { id: r.bot_id, name: r.bot_name } : null,
        needsMe,
        mine: true,
        dueLocalDate: assertZone(r.time_zone).format(r.due_at).slice(0, 10),
        dueAt: r.due_at.toISOString(),
        dueSpaceTz: r.time_zone,
        openDecisionCount: 0,
        pendingDecision: null,
        currentAttemptNo: null,
        stepProgress: { done: 0, total: null },
        blockedReason: null,
        nextAction: needsMe ? (review ? "待我验收" : "待我完成") : null,
        allowedActions: [
          "view",
          ...(needsMe ? (review ? ["approve", "return"] : ["submit"]) : []),
          ...(r.creator_id === c.userId ? ["delete"] : []),
        ],
        dynamicCard: null,
        goalRef: null,
        parentRef: null,
        sourceKind: "manual",
        collabMechanism: "single",
        externalSource: null,
        aiWorkId: r.ai_work_id,
        decisionId: r.decision_id,
        specification: parse(
          specification,
          JSON.parse(await open("specification", r.specification)),
        ),
      };
    }),
  );
}
export async function changeQuick(c: Context, id: string, action: "submit" | "approve" | "return") {
  const next = { submit: "pending_review", approve: "approved", return: "returned" }[action];
  const result = await c.tx.query(
    `UPDATE torchling_planner.quick_work SET state=$5,updated_at=clock_timestamp()
 WHERE org=$1 AND space_id=$2 AND id=$3 AND (($5='pending_review' AND assignee_id=$4 AND state IN ('open','returned'))
 OR ($5 IN ('approved','returned') AND reviewer_id=$4 AND state='pending_review'))`,
    [c.org, c.spaceId, id, c.userId, next],
  );
  check(result.rowCount, 403);
  return { ok: true };
}
export async function deleteQuick(c: Context, id: string) {
  const {
    rows: [row],
  } = await c.tx.query<{ creator_id: string }>(
    `SELECT creator_id FROM torchling_planner.quick_work
 WHERE org=$1 AND space_id=$2 AND id=$3 AND $4 IN (creator_id,assignee_id,reviewer_id) FOR UPDATE`,
    [c.org, c.spaceId, id, c.userId],
  );
  check(row, 404);
  check(row.creator_id === c.userId, 403);
  const result = await c.tx.query(
    `DELETE FROM torchling_planner.quick_work WHERE org=$1 AND space_id=$2 AND id=$3 AND creator_id=$4`,
    [c.org, c.spaceId, id, c.userId],
  );
  check(result.rowCount === 1, 403);
  return { ok: true, workId: id, deleted: true };
}
export async function convertQuick(c: Context, id: string, data: z.infer<typeof orderCreate>) {
  const args = [c.org, c.spaceId, id, c.userId];
  const {
    rows: [row],
  } = await c.tx.query<{ ai_work_id: string | null; bot_id: string; reviewer_id: string }>(
    `SELECT ai_work_id,bot_id,reviewer_id FROM torchling_planner.quick_work
 WHERE org=$1 AND space_id=$2 AND id=$3 AND creator_id=$4 AND state IN ('open','returned') FOR UPDATE`,
    args,
  );
  check(
    row &&
      row.bot_id === data.draft.leadBotId &&
      row.reviewer_id === data.draft.reviewerId &&
      !data.draft.source,
    403,
  );
  if (row.ai_work_id) return { ok: true, workId: row.ai_work_id, replayed: true };
  check(await mappedBot(c, { kind: "manual", bot: row.bot_id, source: null }), 403);
  const result = await createOrder(c, data);
  check(!result.replayed, 409);
  await c.tx.query(
    `UPDATE torchling_planner.quick_work SET ai_work_id=$5,updated_at=clock_timestamp() WHERE org=$1 AND space_id=$2 AND id=$3 AND creator_id=$4`,
    [...args, result.workId],
  );
  return result;
}
