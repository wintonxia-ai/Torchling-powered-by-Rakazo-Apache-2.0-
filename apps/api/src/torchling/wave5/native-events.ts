import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type {
  createEvent,
  eventChange,
  eventConfirm,
  eventInvite,
  eventInviteStatus,
  eventMeeting,
  eventReconcile,
  eventWindow,
  NativeEvent,
  rescheduleEvent,
  respondEvent,
} from "../../../../../packages/contracts/src/stage-a/torchling-wave5-schedule.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, hash } from "../../routes/torchling-work/model.js";
import { content } from "../../routes/torchling-work/storage.js";
import type { InvitationTarget } from "./event-delivery.js";
import {
  confirmInvitation,
  invitationStatus,
  previewInvitation,
  reconcileInvitation,
  refreshEvent,
  requireSettled,
} from "./event-delivery.js";
import { instances, timing, wall } from "./event-series.js";

export { instant } from "./event-series.js";

// Series are bounded and materialized at creation. Revisions only increase, including on cancellation.
const select = `SELECT e.*, e.owner_user_id=$3 AS own,
 CASE WHEN e.series_id IS NOT NULL AND e.owner_user_id=$3 THEN
  (SELECT sum(i.revision)::text FROM torchling_planner.native_events i
   WHERE i.org=e.org AND i.space_id=e.space_id AND i.owner_user_id=$3 AND i.series_id=e.series_id)
 END AS series_revision,
 (SELECT CASE WHEN a.response_revision=e.revision THEN a.response ELSE 'pending' END
 FROM torchling_planner.event_attendees a WHERE a.event_id=e.id AND a.user_ref=$3) response,
 EXISTS(SELECT FROM torchling_planner.event_reminders r WHERE r.event_id=e.id AND r.recipient=$3
 AND r.revision=e.revision AND r.state='delivered' AND r.start_at>now()) reminded
 FROM torchling_planner.native_events e WHERE e.org=$1 AND e.space_id=$2`;
type Row = {
  id: string;
  title: string;
  notes: string;
  start_at: Date;
  end_at: Date;
  time_zone: string;
  all_day: boolean;
  own: boolean;
  revision: number;
  series_id: string | null;
  series_revision: string | null;
  occurrence_key: Date | null;
  meeting_id: string | null;
  response: string | null;
  reminded: boolean;
  external_mail: boolean;
  cancelled_at: Date | null;
};
function actor(c: Context) {
  return [c.org, c.spaceId, c.userId];
}
async function project(c: Context, r: Row): Promise<NativeEvent> {
  const { open } = content(c, "native_events", r.id);
  return {
    id: r.id,
    title: await open("title", r.title),
    notes: await open("notes", r.notes),
    timeZone: r.time_zone,
    allDay: r.all_day,
    startAt: r.start_at.toISOString(),
    endAt: r.end_at.toISOString(),
    own: r.own,
    revision: r.revision,
    seriesId: r.series_id,
    seriesRevision: r.series_revision ? Number(r.series_revision) : undefined,
    occurrenceKey: r.occurrence_key?.toISOString() ?? null,
    meetingId: r.meeting_id,
    response: r.response,
    reminded: r.reminded && r.response !== "declined",
    ...(r.external_mail ? { source: "external_mail", tainted: true } : {}),
  };
}
async function read(c: Context, id: string, lock = false) {
  const row = (
    await c.tx.query<Row>(select + " AND e.id=$4" + (lock ? " FOR UPDATE OF e" : ""), [
      ...actor(c),
      id,
    ])
  ).rows[0];
  check(row, 403);
  return row;
}
export async function listEvents(c: Context, q: z.infer<typeof eventWindow>) {
  check(!q.spaceId || q.spaceId === c.spaceId, 403);
  const { rows } = await c.tx.query<Row>(
    select +
      " AND e.cancelled_at IS NULL AND e.start_at<$5 AND e.end_at>$4 ORDER BY e.start_at,e.id",
    [...actor(c), q.from, q.to],
  );
  return { ok: true, events: await Promise.all(rows.map((r) => project(c, r))) };
}
async function receipt(c: Context, id: string) {
  return (
    await c.tx.query<{ event_id: string; revision: number; action: string; request_hash: string }>(
      `SELECT event_id,revision,action,request_hash FROM torchling_planner.event_mutations WHERE org=$1 AND space_id=$2 AND owner_user_id=$3 AND request_id=$4`,
      [...actor(c), id],
    )
  ).rows[0];
}
export async function reconcileEvent(c: Context, id: string) {
  const old = await receipt(c, id);
  check(old, 404);
  const r = await read(c, old.event_id);
  return {
    ok: true,
    replayed: true,
    event: await project(c, r),
    cancelled: !!r.cancelled_at,
    action: old.action,
    revision: old.revision,
  };
}
async function mutate(
  c: Context,
  action: string,
  x: { spaceId?: string; requestId: string },
  fn: () => Promise<string>,
) {
  check(!x.spaceId || x.spaceId === c.spaceId, 403);
  const args = [...actor(c), x.requestId],
    digest = hash(action, x);
  await c.tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [hash("event", args)]);
  const old = await receipt(c, x.requestId);
  if (old) {
    check(old.request_hash === digest, 409);
    return reconcileEvent(c, x.requestId);
  }
  const id = await fn(),
    row = await read(c, id);
  await c.tx.query(
    `INSERT INTO torchling_planner.event_mutations(org,space_id,owner_user_id,request_id,request_hash,event_id,revision,action)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
    [...args, digest, id, row.revision, action],
  );
  return { ok: true, event: await project(c, row), cancelled: !!row.cancelled_at, replayed: false };
}
export async function saveEvent(c: Context, x: z.infer<typeof createEvent>, externalMail = false) {
  return mutate(c, externalMail ? "mail" : "create", x, async () => {
    const times = instances(x),
      id = randomUUID(),
      series = x.repeat ? randomUUID() : null,
      attendees = [...new Set(x.attendees)];
    check(!attendees.includes(c.userId), 400);
    if (x.repeat)
      await c.tx.query(
        "INSERT INTO torchling_planner.event_series(org,space_id,owner_user_id,id,frequency,occurrences,time_zone) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [...actor(c), series, x.repeat.frequency, x.repeat.count, x.timeZone],
      );
    for (const [i, { start, end }] of times.entries()) {
      const key = i ? randomUUID() : id,
        { seal } = content(c, "native_events", key);
      const result = await c.tx.query(
        `INSERT INTO torchling_planner.native_events(org,space_id,owner_user_id,request_id,id,request_hash,title,start_at,end_at,time_zone,all_day,notes,series_id,occurrence_key,external_mail)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) ON CONFLICT(org,space_id,owner_user_id,request_id) DO NOTHING`,
        [
          ...actor(c),
          i ? randomUUID() : x.requestId,
          key,
          hash(x),
          await seal("title", x.title),
          start,
          end,
          x.timeZone,
          x.allDay,
          await seal("notes", x.notes),
          series,
          series ? start : null,
          externalMail,
        ],
      );
      if (!result.rowCount) {
        const old = (
          await c.tx.query<{ id: string }>(
            "SELECT id FROM torchling_planner.native_events WHERE org=$1 AND space_id=$2 AND owner_user_id=$3 AND request_id=$4 AND request_hash=$5",
            [...actor(c), x.requestId, hash(x)],
          )
        ).rows[0];
        check(!series && old, 409);
        return old.id;
      }
      if (attendees.length) {
        const added = await c.tx.query(
          `INSERT INTO torchling_planner.event_attendees(org,space_id,owner_user_id,event_id,user_ref)
 SELECT $1,$2,$3,$4,u FROM unnest($5::text[]) u WHERE torchling_planner.event_member($1,$2,u)`,
          [...actor(c), key, attendees],
        );
        check(added.rowCount === attendees.length, 403);
      }
      await refreshEvent(c, key);
    }
    return id;
  });
}
type Change = z.infer<typeof eventChange>;
type Mutation =
  | Change
  | z.infer<typeof rescheduleEvent>
  | z.infer<typeof eventMeeting>
  | z.infer<typeof respondEvent>;
async function base(c: Context, x: Change, respond = false) {
  const r = await read(c, x.eventId, !respond);
  check(respond ? !r.own && r.response : r.own, 403);
  check(
    !r.cancelled_at &&
      r.revision === x.baseRevision &&
      (r.occurrence_key?.toISOString() ?? null) === (x.occurrenceKey ?? null),
    409,
  );
  check(x.scope === "single" || r.series_id, 400);
  return r;
}
type TargetInput = z.infer<typeof eventInviteStatus> | z.infer<typeof eventInvite>;
async function invitationTarget(
  c: Context,
  x: TargetInput,
  lock: boolean,
): Promise<InvitationTarget> {
  check(x.scope === "single" || x.scope === "series", 400);
  check(!("spaceId" in x) || !x.spaceId || x.spaceId === c.spaceId, 403);
  const candidate = await read(c, x.eventId);
  check(candidate.own && !candidate.external_mail, 403);
  if (lock && candidate.series_id)
    await c.tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      hash("event-series", ...actor(c), candidate.series_id),
    ]);
  const row = lock ? await read(c, x.eventId, true) : candidate;
  check(row.own && !row.external_mail, 403);
  if ("baseRevision" in x)
    check(
      !row.cancelled_at &&
        row.revision === x.baseRevision &&
        (row.occurrence_key?.toISOString() ?? null) === (x.occurrenceKey ?? null),
    );
  if (x.scope === "single")
    return { event: await project(c, row), icalUid: row.id, revision: row.revision, rrule: null };
  check(row.series_id && row.series_revision, 400);
  const revision = Number(row.series_revision);
  if ("baseRevision" in x) check(revision === x.seriesRevision);
  const args = [...actor(c), row.series_id];
  const { rows } = await c.tx.query<Row>(
    select + " AND e.owner_user_id=$3 AND e.series_id=$4 ORDER BY e.occurrence_key",
    args,
  );
  const first = rows[0];
  check(first && rows.every((r) => r.own && !r.external_mail), 403);
  const event = await project(c, first);
  const {
    rows: [series],
  } = await c.tx.query<{ frequency: "daily" | "weekly" | "monthly"; occurrences: number }>(
    "SELECT frequency,occurrences FROM torchling_planner.event_series WHERE org=$1 AND space_id=$2 AND owner_user_id=$3 AND id=$4",
    args,
  );
  check(series);
  // RRULE must describe all actual instances. Never silently reintroduce a local exception.
  if ("baseRevision" in x) {
    const expected = instances({
      ...event,
      repeat: { frequency: series.frequency, count: series.occurrences },
    });
    check(
      rows.length === expected.length &&
        rows.every(
          (r, i) =>
            !r.cancelled_at &&
            r.time_zone === event.timeZone &&
            r.start_at.toISOString() === expected[i]?.start &&
            r.end_at.toISOString() === expected[i]?.end,
        ),
    );
  }
  return {
    event,
    icalUid: row.series_id,
    revision,
    rrule: "FREQ=" + series.frequency.toUpperCase() + ";COUNT=" + series.occurrences,
  };
}
export async function previewEvent(c: Context, x: z.infer<typeof eventInvite>, key: Uint8Array) {
  return previewInvitation(c, await invitationTarget(c, x, false), x, key);
}
export async function confirmEvent(c: Context, x: z.infer<typeof eventConfirm>, key: Uint8Array) {
  const reload = (fresh: Context) => invitationTarget(fresh, x, true);
  return confirmInvitation(c, await reload(c), x, key, reload);
}
export async function eventStatus(c: Context, x: z.infer<typeof eventInviteStatus>, sync = false) {
  return invitationStatus(c, await invitationTarget(c, x, sync), sync);
}
export async function reconcileInvite(c: Context, x: z.infer<typeof eventReconcile>) {
  check(x.confirmed === true, 403);
  return reconcileInvitation(c, await invitationTarget(c, x, true), x.previewDigest);
}
export async function changeEvent(c: Context, action: string, x: Mutation) {
  return mutate(c, action, x, async () => {
    // Lock the whole series before any instance, regardless of which occurrence the caller selected.
    if (!("response" in x)) {
      const candidate = await read(c, x.eventId);
      check(candidate.own, 403);
      if (candidate.series_id)
        await c.tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
          hash("event-series", ...actor(c), candidate.series_id),
        ]);
    }
    const r = await base(c, x, "response" in x);
    if (x.scope !== "single" && x.seriesRevision !== undefined)
      check(Number(r.series_revision) === x.seriesRevision, 409);
    if ("response" in x) {
      check(x.scope === "single", 400);
      const updated = await c.tx.query(
        `UPDATE torchling_planner.event_attendees a SET response=$5,response_revision=$6
 WHERE org=$1 AND space_id=$2 AND user_ref=$3 AND event_id=$4 AND EXISTS(SELECT FROM torchling_planner.native_events e WHERE e.id=$4 AND e.revision=$6 AND e.cancelled_at IS NULL)`,
        [...actor(c), r.id, x.response, x.baseRevision],
      );
      check(updated.rowCount === 1);
      return r.id;
    }
    if ("meetingId" in x) {
      await requireSettled(c, [r.id], r.series_id);
      check(x.scope === "single" && !r.meeting_id && !r.external_mail, 409);
      const linked = await c.tx.query(
        `UPDATE torchling_planner.native_events SET meeting_id=$5,updated_at=now(),revision=revision+1
 WHERE org=$1 AND space_id=$2 AND owner_user_id=$3 AND id=$4 AND revision=$6 AND EXISTS(
 SELECT FROM torchling_governance.a_ai_meetings m WHERE m.org_id=$1 AND m.space_id=$2 AND m.host_user_id=$3 AND m.meeting_id=$5)`,
        [...actor(c), r.id, x.meetingId, x.baseRevision],
      );
      check(linked.rowCount === 1, 403);
      await refreshEvent(c, r.id);
      return r.id;
    }
    const rows =
      x.scope === "single"
        ? [r]
        : (
            await c.tx.query<Row>(
              select +
                ` AND e.owner_user_id=$3 AND e.series_id=$4 AND e.cancelled_at IS NULL AND ($5::timestamptz IS NULL OR e.occurrence_key>=$5) ORDER BY e.occurrence_key FOR UPDATE OF e`,
              [...actor(c), r.series_id, x.scope === "future" ? r.occurrence_key : null],
            )
          ).rows;
    const next = "startAt" in x ? timing({ ...x, allDay: r.all_day }) : null;
    await requireSettled(
      c,
      rows.map((item) => item.id),
      r.series_id,
    );
    for (const item of rows) {
      if (x.scope === "single" || x.seriesRevision === undefined)
        check(item.revision === x.baseRevision, 409);
      const zone = "timeZone" in x ? x.timeZone : r.time_zone;
      const shift = (t: string) => {
        const d = (v: Date) => Date.parse(wall(v.toISOString(), r.time_zone) + "Z");
        return new Date(Date.parse(wall(t, zone) + "Z") + d(item.start_at) - d(r.start_at))
          .toISOString()
          .slice(0, 16);
      };
      const time =
        next && item.id !== r.id
          ? timing({
              timeZone: zone,
              allDay: item.all_day,
              startAt: shift(next.start),
              endAt: shift(next.end),
            })
          : next;
      const updated = await c.tx.query(
        `UPDATE torchling_planner.native_events SET start_at=coalesce($6,start_at),end_at=coalesce($7,end_at),time_zone=$8,
 cancelled_at=CASE WHEN $9 THEN now() END,revision=revision+1,updated_at=now()
 WHERE org=$1 AND space_id=$2 AND owner_user_id=$3 AND id=$4 AND revision=$5 AND cancelled_at IS NULL`,
        [...actor(c), item.id, item.revision, time?.start ?? null, time?.end ?? null, zone, !next],
      );
      check(updated.rowCount === 1);
      if (item.series_id)
        await c.tx.query(
          `INSERT INTO torchling_planner.event_exceptions(org,space_id,owner_user_id,series_id,occurrence_key,revision,cancelled)
 VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(org,space_id,owner_user_id,series_id,occurrence_key) DO UPDATE SET revision=excluded.revision,cancelled=excluded.cancelled`,
          [...actor(c), item.series_id, item.occurrence_key, item.revision + 1, !next],
        );
      await refreshEvent(c, item.id);
    }
    return r.id;
  });
}
export async function removeEvent(c: Context, id: string) {
  const r = await read(c, id, true);
  return changeEvent(c, "cancel", {
    eventId: id,
    requestId: randomUUID(),
    baseRevision: r.revision,
    scope: "single",
    occurrenceKey: r.occurrence_key?.toISOString(),
  });
}
