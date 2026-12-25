import { randomUUID } from "node:crypto";
import type {
  Wave5GoalCommand,
  Wave5GoalSupplement,
} from "../../../../../packages/contracts/src/torchling-wave5-goals.js";
import { activeReader } from "../../routes/torchling-work/access.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, hash } from "../../routes/torchling-work/model.js";
import { content, loadOrderReadOnly } from "../../routes/torchling-work/storage.js";
import { taskGate } from "./object-grants.js";
import { assertZone, ensureWorkSchedule } from "./schedule-projection.js";
import { allocateLocked, gate } from "./serial-allocator.js";

export function goalGate(ctx: Context, id: string) {
  return gate(ctx, `w5:goal-gate:${ctx.org}:${id}`);
}
export async function lockGoalExtension(ctx: Context, id: string) {
  const {
    rows: [row],
  } = await ctx.tx.query<{
    criteria_version: number;
    goal_no: string;
    owner_id: string;
    goal_status: string;
  }>(
    "SELECT criteria_version,goal_no,owner_id,goal_status FROM torchling_governance.a_w5_goal_extensions WHERE goal_id=$1 AND org=$2 AND space_id=$3 FOR UPDATE",
    [id, ctx.org, ctx.spaceId],
  );
  check(row);
  return row;
}
type Draft = Extract<Wave5GoalCommand, { action: "create" | "edit" }>;
async function appendCriteria(
  ctx: Context,
  id: string,
  v: number,
  criteria: Wave5GoalSupplement["criteria"],
  milestones: Wave5GoalSupplement["milestones"],
) {
  const { org, spaceId, tx } = ctx;
  check(criteria.length > 0 || milestones !== undefined, 400);
  const links = new Set([
    ...criteria.flatMap((c) => c.requiredWorkIds),
    ...(milestones ?? []).flatMap((m) => m.linkedWorkIds),
  ]);
  for (const m of milestones ?? []) {
    assertZone(m.spaceTz);
    if (m.ownerUserId) check(await activeReader(ctx, m.ownerUserId), 403);
    if (m.id) {
      const result = await tx.query(
        `UPDATE torchling_governance.a_w5_goal_milestones SET title=$3,checklist_json=$4,owner_user_id=$5,linked_work_ids=$6,updated_at=now()
WHERE id=$1 AND goal_id=$2 AND planned_local_date=$7 AND space_tz=$8`,
        [
          m.id,
          id,
          m.title,
          JSON.stringify(m.checklist),
          m.ownerUserId,
          m.linkedWorkIds,
          m.plannedLocalDate,
          m.spaceTz,
        ],
      );
      check(result.rowCount === 1);
    } else
      await tx.query(
        `INSERT INTO torchling_governance.a_w5_goal_milestones(id,org,space_id,goal_id,title,planned_local_date,space_tz,checklist_json,owner_user_id,linked_work_ids)
VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          randomUUID(),
          org,
          spaceId,
          id,
          m.title,
          m.plannedLocalDate,
          m.spaceTz,
          JSON.stringify(m.checklist),
          m.ownerUserId,
          m.linkedWorkIds,
        ],
      );
  }
  for (const work of [...links].sort()) {
    await taskGate(ctx, work);
    await loadOrderReadOnly(ctx, work);
  }
  for (const c of criteria)
    await tx.query(
      `INSERT INTO torchling_governance.a_w5_goal_criteria(id,org,space_id,goal_id,criteria_version,criterion_key,title,evidence_requirement,required_work_ids)
VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        randomUUID(),
        org,
        spaceId,
        id,
        v,
        c.criterionKey,
        c.title,
        c.evidenceRequirement,
        [...new Set(c.requiredWorkIds)].sort(),
      ],
    );
}
export async function writeGoalDraft(ctx: Context, input: Draft) {
  const { tx, org, spaceId, userId } = ctx,
    { id, draft } = input;
  let version = 1;
  let goalNo: string | undefined;
  if (input.action === "create") {
    const serial = await allocateLocked(ctx, "goal", { objectId: id });
    goalNo = serial.code;
    await tx.query(
      `INSERT INTO torchling_governance.a_w5_goal_extensions(org,space_id,goal_id,owner_id,serial_no,goal_no,assigned_user_id) VALUES($1,$2,$3,$4,$5,$6,$4)`,
      [org, spaceId, id, userId, serial.n, serial.code],
    );
  } else {
    const existing = await lockGoalExtension(ctx, id);
    if (input.criteria === undefined) {
      if (input.milestones)
        await appendCriteria(ctx, id, existing.criteria_version, [], input.milestones);
      return { id, criteriaVersion: existing.criteria_version };
    }
    version = existing.criteria_version + 1;
    check(
      (
        await tx.query(
          "UPDATE torchling_governance.a_w5_goal_extensions SET criteria_version=$2,updated_at=now() WHERE goal_id=$1",
          [id, version],
        )
      ).rowCount === 1,
    );
  }
  await appendCriteria(
    ctx,
    id,
    version,
    input.criteria ?? [
      {
        criterionKey: "metric",
        title: draft.title,
        evidenceRequirement: draft.metric,
        requiredWorkIds: [],
      },
    ],
    input.milestones,
  );
  return {
    id,
    criteriaVersion: version,
    goalNo,
    revision: input.action === "create" ? 1 : input.revision + 1,
  };
}
export async function supplementGoal(ctx: Context, id: string, s: Wave5GoalSupplement) {
  await goalGate(ctx, id);
  const { org, spaceId, userId, tx } = ctx;
  const lock = await tx.query(
    `SELECT id FROM torchling_governance.goals WHERE id=$1 AND owner_id=$2 AND status='active' AND revision=$3 AND EXISTS (SELECT FROM public.threads t WHERE t."spaceId"=goals.space_id AND t."botId"=goals.bot_id AND t."userId"=$2 AND t.id=$4) FOR UPDATE`,
    [id, userId, s.expectedRevision, s.threadId],
  );
  check(lock.rowCount === 1);
  const ext = await lockGoalExtension(ctx, id);
  check(ext.goal_status !== "archived", 404);
  check(ext.criteria_version === s.expectedCriteriaVersion);
  const next = s.expectedCriteriaVersion + 1,
    sid = randomUUID();
  await appendCriteria(ctx, id, next, s.criteria, s.milestones);
  const summary = await content(ctx, "a_w5_work_supplements", sid).seal(
    "diff_summary",
    s.diffSummary,
  );
  await tx.query(
    `INSERT INTO torchling_governance.a_w5_work_supplements(id,org,space_id,object_type,object_id,supplement_version,object_revision,origin_channel,origin_thread_id,diff_summary,authoritative_body_digest,actor_id,request_id)
SELECT $1,$2,$3,'goal',$4,coalesce(max(supplement_version),0)+1,$5,'manual',$6,$7,$8,$9,$10 FROM torchling_governance.a_w5_work_supplements WHERE object_type='goal' AND object_id=$4`,
    [
      sid,
      org,
      spaceId,
      id,
      s.expectedRevision + 1,
      s.threadId,
      summary,
      hash(s),
      userId,
      s.requestId,
    ],
  );
  check(
    (
      await tx.query(
        "UPDATE torchling_governance.a_w5_goal_extensions SET criteria_version=$2,updated_at=now() WHERE goal_id=$1",
        [id, next],
      )
    ).rowCount === 1,
  );
  check(
    (
      await tx.query(
        "UPDATE torchling_governance.goals SET revision=revision+1,updated_at=now() WHERE id=$1",
        [id],
      )
    ).rowCount === 1,
  );
  return { ok: true, criteriaVersion: next, goalRevision: s.expectedRevision + 1 };
}
export async function linkWorkGoal(ctx: Context, id: string, workId: string) {
  await taskGate(ctx, workId);
  check(
    (
      await ctx.tx.query(
        `UPDATE torchling_governance.a_w5_work_extensions SET goal_id=$1,updated_at=now() WHERE work_id=$2 AND (goal_id IS NULL OR goal_id=$1)`,
        [id, workId],
      )
    ).rowCount === 1,
  );
  await ensureWorkSchedule(ctx, workId);
}
