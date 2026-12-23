import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type {
  createEvent,
  eventWindow,
  NativeEvent,
} from "../../../../../packages/contracts/src/stage-a/torchling-wave5-schedule.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, hash } from "../../routes/torchling-work/model.js";
import { content } from "../../routes/torchling-work/storage.js";
import { assertZone, localToUtc } from "./schedule-projection.js";

export function instant(input: string, zone: string) {
  assertZone(zone);
  return input.length === 16 ? localToUtc(input, zone) : new Date(input).toISOString();
}
const fields = `id,title,start_at "startAt",end_at "endAt",time_zone "timeZone",all_day "allDay",notes`;
type RecordRow = Omit<NativeEvent, "startAt" | "endAt"> & { startAt: Date; endAt: Date };
async function project(ctx: Context, r: RecordRow): Promise<NativeEvent> {
  const { open } = content(ctx, "native_events", r.id);
  return {
    id: r.id,
    timeZone: r.timeZone,
    allDay: r.allDay,
    startAt: r.startAt.toISOString(),
    endAt: r.endAt.toISOString(),
    title: await open("title", r.title),
    notes: await open("notes", r.notes),
  };
}
export async function listEvents(ctx: Context, q: z.infer<typeof eventWindow>) {
  check(!q.spaceId || q.spaceId === ctx.spaceId, 403);
  const { rows } = await ctx.tx.query<RecordRow>(
    `SELECT ${fields} FROM torchling_planner.native_events
 WHERE org=$1 AND space_id=$2 AND owner_user_id=$3 AND start_at<$5 AND end_at>$4 ORDER BY start_at,id`,
    [ctx.org, ctx.spaceId, ctx.userId, q.from, q.to],
  );
  return { ok: true, events: await Promise.all(rows.map((r) => project(ctx, r))) };
}
export async function saveEvent(ctx: Context, x: z.infer<typeof createEvent>) {
  const zone = assertZone(x.timeZone),
    start = instant(x.startAt, x.timeZone),
    end = instant(x.endAt, x.timeZone);
  check(
    start < end &&
      (!x.allDay ||
        [start, end].every(
          (t) => zone.format(new Date(t)).endsWith("00:00") && t.endsWith(":00.000Z"),
        )),
    400,
  );
  const id = randomUUID(),
    digest = hash(x),
    { seal } = content(ctx, "native_events", id);
  const args = [ctx.org, ctx.spaceId, ctx.userId, x.requestId];
  const saved = await ctx.tx.query<RecordRow>(
    `INSERT INTO torchling_planner.native_events(org,space_id,owner_user_id,request_id,id,request_hash,title,start_at,end_at,time_zone,all_day,notes)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT(org,space_id,owner_user_id,request_id) DO NOTHING RETURNING ${fields}`,
    [
      ...args,
      id,
      digest,
      await seal("title", x.title),
      start,
      end,
      x.timeZone,
      x.allDay,
      await seal("notes", x.notes),
    ],
  );
  const row =
    saved.rows[0] ??
    (
      await ctx.tx.query<RecordRow>(
        `SELECT ${fields} FROM torchling_planner.native_events WHERE org=$1 AND space_id=$2 AND owner_user_id=$3 AND request_id=$4 AND request_hash=$5`,
        [...args, digest],
      )
    ).rows[0];
  check(row, 409);
  return { ok: true, event: await project(ctx, row), replayed: !saved.rowCount };
}
export async function removeEvent(ctx: Context, id: string) {
  const deleted = await ctx.tx.query(
    "DELETE FROM torchling_planner.native_events WHERE org=$1 AND space_id=$2 AND owner_user_id=$3 AND id=$4",
    [ctx.org, ctx.spaceId, ctx.userId, id],
  );
  check(deleted.rowCount, 404);
  return { ok: true };
}
