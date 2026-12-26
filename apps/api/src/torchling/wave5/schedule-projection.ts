import type { z } from "zod";
import type {
  Wave5ViewerSegment,
  wave5ScheduleQuery,
} from "../../../../../packages/contracts/src/torchling-wave5-schedule.js";
import { workReader } from "../../routes/torchling-work/access.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check } from "../../routes/torchling-work/model.js";
import { content } from "../../routes/torchling-work/storage.js";
import { WaveError } from "./group-intake-bridge.js";
import { restoreWaveBase } from "./pool-role.js";

function timeError(): never {
  throw new WaveError(422, "INVALID_LOCAL_TIME", "请检查时区和本地时间，重叠时段需明确 UTC 偏移。");
}
const formats = new Map<string, Intl.DateTimeFormat>();
export function assertZone(zone: string) {
  let value = formats.get(zone);
  if (!value) {
    if (!/^[A-Za-z_]+(?:\/[a-zA-Z_0-9+-]+)*$/.test(zone)) timeError();
    try {
      value = new Intl.DateTimeFormat("sv-SE", {
        timeZone: zone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      });
    } catch (error) {
      if (error instanceof RangeError) timeError();
      throw error;
    }
    if (formats.size >= 512) formats.clear();
    formats.set(zone, value);
  }
  return value;
}
const day = 86400000;
export function localToUtc(value: string, zone: string, offset?: string) {
  const wall = value.replace("T", " "),
    naive = Date.parse(`${wall.replace(" ", "T")}:00Z`),
    fmt = assertZone(zone);
  if (!Number.isFinite(naive)) timeError();
  const options = new Set<number>();
  for (const delta of [-day, 0, day]) {
    const t = naive + delta,
      local = Date.parse(`${fmt.format(t).replace(" ", "T")}:00Z`);
    const result = naive - (local - t);
    if (fmt.format(result) === wall) options.add(result);
  }
  if (offset) {
    const exact = Date.parse(`${wall.replace(" ", "T")}:00${offset}`);
    if (!options.has(exact)) timeError();
    return new Date(exact).toISOString();
  }
  if (options.size !== 1) timeError();
  return new Date([...options][0] as number).toISOString();
}
export function splitBlock(start: string, end: string, zone: string, blockId: string) {
  const fmt = assertZone(zone),
    limit = Date.parse(end),
    segments: Wave5ViewerSegment[] = [];
  let cursor = Date.parse(start);
  if (!(cursor < limit) || limit - cursor > 366 * day) timeError();
  while (cursor < limit) {
    const date = fmt.format(cursor).slice(0, 10);
    let lo = cursor,
      hi = Math.min(limit, cursor + day * 2);
    // Find the first different civil date, even if a zone skipped midnight.
    if (fmt.format(hi - 1).slice(0, 10) !== date) {
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        if (fmt.format(mid).slice(0, 10) === date) lo = mid;
        else hi = mid;
      }
    }
    segments.push({
      viewerDate: date,
      segmentStartUtc: new Date(cursor).toISOString(),
      segmentEndUtc: new Date(hi).toISOString(),
      countedOnceKey: blockId,
    });
    cursor = hi;
  }
  return segments;
}
export async function ensureWorkSchedule(ctx: Context, id: string) {
  const { tx, org, spaceId, userId } = ctx;
  const {
    rows: [row],
  } = await tx.query(
    `SELECT w.title FROM torchling_governance.work_orders w WHERE w.org=$1 AND w.space_id=$2 AND w.id=$3 AND w.creator_id=$4 AND w.showcase_archived_at IS NULL`,
    [org, spaceId, id, userId],
  );
  check(row, 403);
  const title = await content(ctx, "work_orders", id).open("title", row.title);
  await tx.query(
    `INSERT INTO torchling_governance.a_w5_work_schedules(work_id,org,space_id,creator_id,reviewer_id,task_no,display_title,assignment_version,assigned_user_id,work_status)
 SELECT w.id,w.org,w.space_id,w.creator_id,w.reviewer_id,e.task_no,$4,e.assignment_version,e.assigned_user_id,w.state
 FROM torchling_governance.work_orders w JOIN torchling_governance.a_w5_work_extensions e ON e.work_id=w.id
 WHERE w.org=$1 AND w.space_id=$2 AND w.id=$3 ON CONFLICT (work_id) DO NOTHING`,
    [org, spaceId, id, title],
  );
}
export const rights = `SELECT object_type,object_id FROM torchling_governance.a_w5_object_grants WHERE grantee_user_id=$1 AND revoked_at IS NULL AND permission IN ('work_schedule_write','goal_schedule_write')`;
// A reviewer may approve without creator-only update rights on the projection.
// Recheck state only for already authorized schedule IDs, without reading any body.
export async function activeWork(ctx: Context, ids: string[]) {
  const { rows } = await ctx.tx.query<{ id: string }>(
    "SELECT task.id FROM unnest($3::uuid[]) AS task(id) WHERE NOT EXISTS (SELECT FROM torchling_governance.work_reviews r WHERE r.org=$1 AND r.space_id=$2 AND r.work_id=task.id AND r.decision='approve')",
    [ctx.org, ctx.spaceId, ids],
  );
  return new Set(rows.map((row) => row.id));
}
export async function backfillWorkSchedules(ctx: Context) {
  const { rows } = await ctx.tx.query(
    "SELECT w.id FROM torchling_governance.work_orders w JOIN torchling_governance.a_w5_work_extensions e ON e.work_id=w.id LEFT JOIN torchling_governance.a_w5_work_schedules s ON s.work_id=w.id WHERE w.org=$1 AND w.space_id=$2 AND w.creator_id=$3 AND s.work_id IS NULL AND w.showcase_archived_at IS NULL ORDER BY w.id LIMIT 100",
    [ctx.org, ctx.spaceId, ctx.userId],
  );
  for (const row of rows) await ensureWorkSchedule(ctx, row.id);
  return { ok: true, processed: rows.length };
}
export async function workItems(
  ctx: Context,
  q: z.infer<typeof wave5ScheduleQuery>,
  spaceTimezone = process.env.TORCHLING_W5_SPACE_TIMEZONE ?? "UTC",
) {
  assertZone(spaceTimezone);
  const { tx, org, spaceId, userId } = ctx,
    { viewerTz, from, to } = q;
  assertZone(viewerTz);
  check(!q.spaceId || q.spaceId === spaceId, 403);
  check(!from || !to || from < to, 400);
  const included = (date: string) => (!from || date >= from) && (!to || date < to);
  const { rows: missing } = await tx.query(
    `SELECT work_orders.id,work_orders.title,work_orders.creator_id,e.task_no FROM torchling_governance.work_orders
 JOIN torchling_governance.a_w5_work_extensions e ON e.work_id=work_orders.id
 WHERE work_orders.org=$1 AND work_orders.space_id=$2 AND ${workReader} AND work_orders.state<>'approved' AND work_orders.showcase_archived_at IS NULL
 AND NOT EXISTS(SELECT FROM torchling_governance.a_w5_work_schedules s WHERE s.work_id=work_orders.id) ORDER BY work_orders.id`,
    [org, spaceId, userId],
  );
  const { rows: routines } = await tx.query(
    `SELECT r.id "routineId",r.name,r."nextRunAt" "nextRunAt",r.timezone FROM public.routines r
 JOIN torchling_governance.a_w5_routine_confirmations c ON c.routine_id=r.id AND c.space_id=r."spaceId" AND c.status='active' AND c.confirmed_rule_updated_at=r."updatedAt"
 WHERE r.active AND r."spaceId"=$1 AND r."nextRunAt" IS NOT NULL AND r."userId"=$2`,
    [spaceId, userId],
  );
  await tx.query("SET LOCAL ROLE rakazo_w5_schedule");
  const grants = new Set(
    (await tx.query(rights, [userId])).rows.map((x) => x.object_type + x.object_id),
  );
  const { rows: tasks } = await tx.query(
    `SELECT work_id,creator_id,display_title,task_no,date_version,work_status,due_local_date::text due,due_space_tz,planned_local_date::text planned,exec_start_utc,exec_end_utc,exec_tz,risk_flags FROM torchling_governance.a_w5_work_schedules ORDER BY work_id`,
  );
  const { rows: goals } = await tx.query(
    `SELECT goal_id,owner_id,goal_no,due_local_date::text due,due_space_tz,date_version,goal_status FROM torchling_governance.a_w5_goal_extensions ORDER BY goal_id`,
  );
  const { rows: landmarks } = await tx.query(
    `SELECT id,goal_id,title,planned_local_date::text planned,space_tz,date_version FROM torchling_governance.a_w5_goal_milestones ORDER BY id`,
  );
  await restoreWaveBase(tx);
  const ids = tasks.map((t) => t.work_id);
  const archived = new Set(
    (
      await tx.query<{ id: string }>(
        "SELECT id FROM torchling_governance.work_orders WHERE org=$1 AND space_id=$2 AND id=ANY($3::uuid[]) AND showcase_archived_at IS NOT NULL",
        [org, spaceId, ids],
      )
    ).rows.map((row) => row.id),
  );
  const active = await activeWork(ctx, ids);
  const quick = await tx.query<{ id: string; title: string; due: Date; zone: string }>(
    `SELECT id,title,due_at due,time_zone zone FROM torchling_planner.quick_work WHERE org=$1 AND space_id=$2 AND $3 IN (creator_id,assignee_id,reviewer_id) AND state<>'approved' AND due_at IS NOT NULL ORDER BY due_at,id`,
    [org, spaceId, userId],
  );
  const taskDue = [],
    execBlocks = [],
    unscheduled = [],
    goalDue = [],
    milestones = [];
  for (const row of quick.rows) {
    const date = assertZone(viewerTz).format(row.due).slice(0, 10);
    if (included(date))
      taskDue.push({
        quick: true,
        workId: row.id,
        title: await content(ctx, "quick_work", row.id).open("title", row.title),
        taskNo: "同事任务",
        spaceId,
        dateVersion: 1,
        canReschedule: false,
        dueAt: row.due.toISOString(),
        dueLocalDate: date,
        dueSpaceTz: row.zone,
        riskFlags: [],
      });
  }
  for (const w of missing)
    unscheduled.push({
      workId: w.id,
      taskNo: w.task_no,
      title: await content(ctx, "work_orders", w.id).open("title", w.title),
      spaceId,
      dateVersion: 1,
      canReschedule: w.creator_id === userId,
    });
  for (const t of tasks) {
    if (archived.has(t.work_id)) continue;
    const enabled = active.has(t.work_id) && t.work_status !== "approved";
    const item = {
      workId: t.work_id,
      taskNo: t.task_no,
      title: t.display_title,
      spaceId,
      dateVersion: t.date_version,
      riskFlags: t.risk_flags,
      canReschedule: enabled && (t.creator_id === userId || grants.has(`task${t.work_id}`)),
    };
    if (t.due && included(t.due))
      taskDue.push({ ...item, dueLocalDate: t.due, dueSpaceTz: t.due_space_tz });
    if (!t.due && !t.exec_start_utc && enabled)
      unscheduled.push({ ...item, plannedLocalDate: t.planned });
    if (t.exec_start_utc) {
      const blockId = `block:${t.work_id}`,
        startUtc = t.exec_start_utc.toISOString(),
        endUtc = t.exec_end_utc.toISOString();
      const viewerSegments = splitBlock(startUtc, endUtc, viewerTz, blockId);
      if (viewerSegments.some((s) => included(s.viewerDate)))
        execBlocks.push({
          ...item,
          blockId,
          startUtc,
          endUtc,
          originTz: t.exec_tz,
          durationMs: Date.parse(endUtc) - Date.parse(startUtc),
          viewerSegments,
        });
    }
  }
  for (const g of goals) {
    if (g.goal_status === "archived") continue;
    const info = {
      goalId: g.goal_id,
      goalNo: g.goal_no,
      spaceId,
      canReschedule:
        g.goal_status === "active" && (g.owner_id === userId || grants.has(`goal${g.goal_id}`)),
    };
    if (g.due && included(g.due))
      goalDue.push({
        ...info,
        dueLocalDate: g.due,
        dueSpaceTz: g.due_space_tz,
        dateVersion: g.date_version,
      });
    if (!g.due && g.goal_status === "active")
      unscheduled.push({ ...info, dateVersion: g.date_version });
    for (const m of landmarks)
      if (m.goal_id === g.goal_id && included(m.planned))
        milestones.push({
          ...info,
          milestoneId: m.id,
          title: m.title,
          plannedLocalDate: m.planned,
          spaceTz: m.space_tz,
          dateVersion: m.date_version,
        });
  }
  return {
    ok: true,
    viewerTz,
    spaceTimezone,
    googleCalendarDependency: false,
    layers: {
      taskDue,
      execBlocks,
      goalDue,
      milestones,
      unscheduled,
      routines: routines.filter((r) =>
        included(assertZone(viewerTz).format(r.nextRunAt).slice(0, 10)),
      ),
    },
  };
}
