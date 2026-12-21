import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type {
  Wave5Confirm,
  Wave5Move,
} from "../../../../../packages/contracts/src/torchling-wave5-schedule.js";
import { wave5Move } from "../../../../../packages/contracts/src/torchling-wave5-schedule.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, hash, parse } from "../../routes/torchling-work/model.js";
import { goalGate } from "./goal-criteria.js";
import { taskGate } from "./object-grants.js";
import { restoreWaveBase } from "./pool-role.js";
import { refreshReminders } from "./reminder-scheduler.js";
import { activeWork, assertZone, ensureWorkSchedule, localToUtc } from "./schedule-projection.js";

export function signPreview(data: unknown, key: Uint8Array, domain = "w5pv1") {
  check(key.byteLength >= 32, 403);
  const body = `${domain}.${Buffer.from(JSON.stringify(data)).toString("base64url")}`;
  return `${body}.${createHmac("sha256", key).update(body).digest("hex")}`;
}
export function openPreview(token: string, key: Uint8Array, domain = "w5pv1"): unknown {
  const [kind, encoded, mac] = token.split(".");
  check(
    token.split(".").length === 3 &&
      kind === domain &&
      encoded &&
      mac &&
      /^[a-f0-9]{64}$/.test(mac) &&
      key.byteLength >= 32,
    400,
  );
  check(
    timingSafeEqual(
      Buffer.from(mac, "hex"),
      createHmac("sha256", key).update(`${kind}.${encoded}`).digest(),
    ),
    403,
  );
  return JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
}
const envelope = z.object({
  org: z.string(),
  spaceId: z.string(),
  actorId: z.string(),
  previewExpiresAt: z.iso.datetime(),
  move: wave5Move,
});
export function readMove(ctx: Context, token: string, key: Uint8Array) {
  const raw = openPreview(token, key);
  const p = parse(envelope, raw);
  check(p.org === ctx.org && p.spaceId === ctx.spaceId && p.actorId === ctx.userId, 403);
  check(Date.parse(p.previewExpiresAt) > Date.now());
  return { ...p, raw };
}
function normalize(x: Wave5Move) {
  if (x.fieldKind === "exec_block") {
    const a = x.after;
    if ("execStartUtc" in a && a.execStartUtc === null) return a;
    assertZone(a.execTz);
    const execStartUtc =
      "execStartLocal" in a
        ? localToUtc(a.execStartLocal, a.execTz, a.startOffset)
        : new Date(a.execStartUtc).toISOString();
    const execEndUtc =
      "execEndLocal" in a
        ? localToUtc(a.execEndLocal, a.execTz, a.endOffset)
        : new Date(a.execEndUtc).toISOString();
    const duration = Date.parse(execEndUtc) - Date.parse(execStartUtc);
    check(duration > 0 && duration <= 366 * 86400000, 400);
    return { execStartUtc, execEndUtc, execTz: a.execTz };
  }
  if (x.fieldKind === "milestone_date") assertZone(x.after.spaceTz);
  else if (x.after.dueSpaceTz) assertZone(x.after.dueSpaceTz);
  return x.after;
}
async function dependencies(ctx: Context, x: Wave5Move) {
  if (x.objectType === "goal") return [{ goal_id: x.objectId }];
  if (x.objectType === "milestone")
    return (
      await ctx.tx.query(
        "SELECT goal_id FROM torchling_governance.a_w5_goal_milestones WHERE id=$1",
        [x.objectId],
      )
    ).rows;
  return (
    await ctx.tx.query(
      `SELECT id,goal_id,title,planned_local_date::text due,date_version FROM torchling_governance.a_w5_goal_milestones WHERE $1::uuid=ANY(linked_work_ids) ORDER BY id`,
      [x.objectId],
    )
  ).rows;
}
export async function snapshotMove(ctx: Context, move: Wave5Move, lock = false) {
  const { tx, userId } = ctx,
    { objectId: id, objectType: type, fieldKind } = move;
  const after = normalize(move);
  const deps = await dependencies(ctx, move);
  const schedule = "SET LOCAL ROLE rakazo_w5_schedule";
  await tx.query(schedule);
  const suffix = lock ? " FOR UPDATE" : "";
  const query =
    type === "task"
      ? `SELECT assignment_version,creator_id owner,task_no code,date_version,due_local_date::text due,due_space_tz tz,exec_start_utc,exec_end_utc,exec_tz,work_status<>'approved' active FROM torchling_governance.a_w5_work_schedules WHERE work_id=$1`
      : type === "goal"
        ? `SELECT assignment_version,owner_id owner,goal_no code,date_version,due_local_date::text due,due_space_tz tz,goal_status='active' active FROM torchling_governance.a_w5_goal_extensions WHERE goal_id=$1`
        : `SELECT e.assignment_version,e.owner_id owner,e.goal_no code,m.date_version,m.planned_local_date::text due,m.space_tz tz,e.goal_status='active' active,m.goal_id FROM torchling_governance.a_w5_goal_milestones m JOIN torchling_governance.a_w5_goal_extensions e USING(goal_id) WHERE m.id=$1`;
  let row = (await tx.query(query, [id])).rows[0];
  if (!row && type === "task") {
    await restoreWaveBase(tx);
    // A P1 task may not have a projection yet. Only the creator may initialize
    // the missing row. Preview remains a pure read.
    if (lock) await ensureWorkSchedule(ctx, id);
    else
      row = (
        await tx.query(
          `SELECT e.assignment_version,creator_id owner,e.task_no code,1 date_version,w.state<>'approved' active FROM torchling_governance.work_orders w JOIN torchling_governance.a_w5_work_extensions e ON e.work_id=w.id WHERE w.id=$1 AND w.creator_id=$2`,
          [id, userId],
        )
      ).rows[0];
    await tx.query(schedule);
    if (lock) row = (await tx.query(query, [id])).rows[0];
  }
  check(row, 403);
  const grant = type === "task" ? "work_schedule_write" : "goal_schedule_write";
  const {
    rows: [ticket],
  } = await tx.query(
    `SELECT id,granted_at FROM torchling_governance.a_w5_object_grants WHERE object_id=$1 AND grantee_user_id=$2 AND revoked_at IS NULL AND permission=$3`,
    [row.goal_id ?? id, userId, grant],
  );
  check(row.owner === userId || ticket, 403);
  check(row.active && row.date_version === move.baseDateVersion);
  if (lock) {
    if (type === "milestone" && row.owner === userId) await restoreWaveBase(tx);
    check((await tx.query(query + suffix, [id])).rowCount === 1);
  }
  await restoreWaveBase(tx);
  if (type === "task") check((await activeWork(ctx, [id])).has(id));
  const before =
    fieldKind === "exec_block"
      ? {
          execStartUtc: row.exec_start_utc?.toISOString() ?? null,
          execEndUtc: row.exec_end_utc?.toISOString() ?? null,
          execTz: row.exec_tz ?? null,
        }
      : type === "milestone"
        ? { plannedLocalDate: row.due, spaceTz: row.tz }
        : { dueLocalDate: row.due ?? null, dueSpaceTz: row.tz ?? null };
  check(!isDeepStrictEqual(before, after), 400);
  const due = "dueLocalDate" in after ? after.dueLocalDate : null;
  const impacts =
    type === "task" && due
      ? deps
          .filter((d) => d.due < due)
          .map((d) => ({
            milestoneId: d.id,
            title: d.title,
            plannedLocalDate: d.due,
            days: (Date.parse(due) - Date.parse(d.due)) / 86400000,
          }))
      : [];
  const choice =
    type === "goal" ? "goal_due_confirmed" : impacts.length ? "move_with_risk" : "move_no_risk";
  return {
    before,
    after,
    displayCode: row.code,
    authorityVersion: row.assignment_version,
    dependencyDigest: hash(deps, ticket ?? row.owner),
    impactDigest: hash(impacts),
    riskLevel: impacts.length ? "milestone_breach" : "none",
    impacts,
    choice,
    goalId: row.goal_id ?? null,
    owner: row.owner === userId,
  };
}
function payload(
  ctx: Context,
  move: Wave5Move,
  s: Awaited<ReturnType<typeof snapshotMove>>,
  previewExpiresAt: string,
) {
  return {
    v: 1,
    org: ctx.org,
    spaceId: ctx.spaceId,
    actorId: ctx.userId,
    ...move,
    move,
    ...s,
    previewExpiresAt,
  };
}
export async function previewMove(
  ctx: Context,
  move: Wave5Move,
  key: Uint8Array,
  expires = new Date(Date.now() + 900000).toISOString(),
) {
  const snapshot = await snapshotMove(ctx, move),
    signedPayload = payload(ctx, move, snapshot, expires),
    risk = snapshot.impacts[0];
  return {
    ok: true,
    dbWrites: 0,
    previewToken: signPreview(signedPayload, key),
    signedPayload,
    displayCode: snapshot.displayCode,
    impacts: snapshot.impacts.map((i) => ({
      ...i,
      summary: `晚于 ${i.plannedLocalDate}「${i.title}」里程碑 ${i.days} 天`,
    })),
    riskSummary: risk
      ? `晚于 ${risk.plannedLocalDate}「${risk.title}」里程碑 ${risk.days} 天`
      : null,
    choices: [
      { id: "cancel", label: "取消", mutatesData: false },
      { id: snapshot.choice, label: risk ? "仅改本任务并标风险" : "确认改期", mutatesData: true },
      ...(risk
        ? [{ id: "ai_replan_proposal", label: "回到原对话让 AI 重排", mutatesData: false }]
        : []),
    ],
  };
}
export type LocalStep = { planId: string; planVersion: number; stepNo: number };
export async function commitMoves(
  ctx: Context,
  input: Wave5Confirm,
  key: Uint8Array,
  step?: LocalStep,
) {
  const { tx, org, userId, spaceId } = ctx;
  const items = input.items.map((i) => ({ ...i, ...readMove(ctx, i.previewToken, key) }));
  check(
    new Set(items.map((i) => i.itemSeq)).size === items.length &&
      new Set(items.map((i) => i.move.objectId)).size === items.length,
    400,
  );
  if (items.some((i) => i.choice === "cancel" || i.choice === "ai_replan_proposal")) {
    check(items.length === 1 && !step, 400);
    return { ok: true, dbWrites: 0, committedItems: [], choice: items[0]?.choice };
  }
  const goals = new Set<string>(),
    works = new Set<string>();
  for (const { move } of items) {
    for (const d of await dependencies(ctx, move)) goals.add(d.goal_id);
    if (move.objectType === "task") works.add(move.objectId);
  }
  for (const id of [...goals].sort()) await goalGate(ctx, id);
  const ordered = items.sort(
    (a, b) =>
      a.move.objectType.localeCompare(b.move.objectType) ||
      a.move.objectId.localeCompare(b.move.objectId),
  );
  const committedItems = [],
    targets = [];
  let locked = false;
  for (const i of ordered) {
    const { move, choice, itemSeq } = i,
      { objectId: id, objectType: type, baseDateVersion: old } = move;
    if (type === "task" && !locked) {
      for (const work of [...works].sort()) await taskGate(ctx, work);
      locked = true;
    }
    const s = await snapshotMove(ctx, move, true);
    check(
      choice === s.choice &&
        Date.parse(i.previewExpiresAt) > Date.now() &&
        isDeepStrictEqual(payload(ctx, move, s, i.previewExpiresAt), i.raw),
    );
    const { after, before } = s;
    if (!(type === "milestone" && s.owner)) await tx.query("SET LOCAL ROLE rakazo_w5_schedule");
    const update =
      "execStartUtc" in after
        ? await tx.query(
            `UPDATE torchling_governance.a_w5_work_schedules SET exec_start_utc=$3,exec_end_utc=$4,exec_tz=$5,date_version=date_version+1,updated_at=now() WHERE work_id=$1 AND date_version=$2`,
            [id, old, after.execStartUtc, after.execEndUtc, after.execTz],
          )
        : "plannedLocalDate" in after
          ? await tx.query(
              `UPDATE torchling_governance.a_w5_goal_milestones SET planned_local_date=$3,space_tz=$4,date_version=date_version+1,updated_at=now() WHERE id=$1 AND date_version=$2`,
              [id, old, after.plannedLocalDate, after.spaceTz],
            )
          : type === "goal"
            ? await tx.query(
                `UPDATE torchling_governance.a_w5_goal_extensions SET due_local_date=$3,due_space_tz=$4,date_version=date_version+1,updated_at=now() WHERE goal_id=$1 AND date_version=$2`,
                [id, old, after.dueLocalDate, after.dueSpaceTz],
              )
            : await tx.query(
                `UPDATE torchling_governance.a_w5_work_schedules SET due_local_date=$3,due_space_tz=$4,planned_local_date=NULL,risk_flags=$5,date_version=date_version+1,updated_at=now() WHERE work_id=$1 AND date_version=$2`,
                [
                  id,
                  old,
                  after.dueLocalDate,
                  after.dueSpaceTz,
                  JSON.stringify(s.impacts.length ? ["milestone_breach"] : []),
                ],
              );
    check(update.rowCount === 1);
    const commitId = randomUUID();
    await tx.query(
      `INSERT INTO torchling_governance.a_w5_reschedule_commits(id,org,space_id,batch_request_id,item_seq,replan_plan_id,replan_plan_version,replan_step_no,preview_token_digest,preview_expires_at,object_type,object_id,field_kind,choice,before_json,after_json,impact_digest,actor_id)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      [
        commitId,
        org,
        spaceId,
        input.batchRequestId,
        itemSeq,
        step?.planId,
        step?.planVersion,
        step?.stepNo,
        hash(i.previewToken),
        i.previewExpiresAt,
        type,
        id,
        move.fieldKind,
        choice,
        JSON.stringify({ ...before, dateVersion: old }),
        JSON.stringify({ ...after, dateVersion: old + 1 }),
        s.impactDigest,
        userId,
      ],
    );
    await restoreWaveBase(tx);
    if (type !== "milestone") targets.push({ objectType: type, objectId: id });
    committedItems.push({
      itemSeq,
      commitId,
      objectId: id,
      beforeDateVersion: old,
      afterDateVersion: old + 1,
    });
  }
  const counts = await refreshReminders(ctx, targets, "rescheduled");
  await tx.query("SELECT pg_notify('w5_schedule_changed',$1)", [spaceId]);
  return {
    ok: true,
    batchRequestId: input.batchRequestId,
    committedItems: committedItems.map((x) => ({
      ...x,
      remindersInvalidated: counts.get(x.objectId) ?? 0,
    })),
  };
}
