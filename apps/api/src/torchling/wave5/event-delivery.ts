import type { NativeEvent } from "../../../../../packages/contracts/src/stage-a/torchling-wave5-schedule.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, hash } from "../../routes/torchling-work/model.js";
// Visible from the persistent shell. No title, participants, body or mail data leaves this query.
export async function upcomingReminders(ctx: Context) {
  const { rows } = await ctx.tx.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM torchling_planner.event_reminders r
   JOIN torchling_planner.native_events e ON e.id=r.event_id AND e.org=r.org AND e.space_id=r.space_id
    AND e.owner_user_id=r.owner_user_id AND e.revision=r.revision AND e.cancelled_at IS NULL
   WHERE r.org=$1 AND r.space_id=$2 AND r.recipient=$3 AND r.state='delivered'
    AND r.start_at>now() AND r.fire_at<=now() AND (r.recipient=r.owner_user_id OR EXISTS (
     SELECT FROM torchling_planner.event_attendees a WHERE a.event_id=e.id AND a.org=e.org AND a.space_id=e.space_id
     AND a.user_ref=$3 AND (a.response_revision<>e.revision OR a.response<>'declined')))`,
    [ctx.org, ctx.spaceId, ctx.userId],
  );
  return { count: rows[0]?.count ?? 0 };
}
export async function refreshEvent(ctx: Context, id: string) {
  await ctx.tx.query(
    `UPDATE torchling_planner.event_reminders SET state='revoked' WHERE event_id=$1 AND state<>'revoked'`,
    [id],
  );
  await ctx.tx.query(
    `INSERT INTO torchling_planner.event_reminders
 (org,space_id,owner_user_id,event_id,occurrence_key,revision,recipient,fire_at,start_at)
 SELECT e.org,e.space_id,e.owner_user_id,e.id,coalesce(e.occurrence_key,e.start_at),e.revision,p.uid,
 greatest(e.start_at-interval '15 minutes',now()),e.start_at
 FROM torchling_planner.native_events e CROSS JOIN LATERAL (
 SELECT e.owner_user_id uid UNION ALL SELECT user_ref FROM torchling_planner.event_attendees a
 WHERE a.event_id=e.id AND a.org=e.org AND a.space_id=e.space_id
 ) p WHERE e.id=$1 AND e.cancelled_at IS NULL AND e.start_at>now()
 ON CONFLICT DO NOTHING`,
    [id],
  );
}
export async function invite(
  ctx: Context,
  event: NativeEvent,
  recipients: string[],
  previewHash?: string,
) {
  const emails = [...new Set(recipients.map((v) => v.toLowerCase()))].sort();
  const preview = {
    recipients: emails,
    title: event.title,
    startAt: event.startAt,
    endAt: event.endAt,
    attachments: [],
    sequence: event.revision,
    method: "REQUEST",
  };
  const digest = hash(ctx.org, ctx.spaceId, ctx.userId, event.id, preview);
  if (previewHash) {
    check(previewHash === digest, 409);
    await ctx.tx.query(
      `INSERT INTO torchling_planner.event_invite_outbox(org,space_id,owner_user_id,uid,sequence,recipient,method,preview_hash)
 SELECT $1,$2,$3,$4,$5,u,'REQUEST',$7 FROM unnest($6::text[]) u ON CONFLICT DO NOTHING`,
      [ctx.org, ctx.spaceId, ctx.userId, event.id, event.revision, emails, digest],
    );
  }
  return { ...preview, previewHash: digest, recorded: !!previewHash, sent: false };
}
