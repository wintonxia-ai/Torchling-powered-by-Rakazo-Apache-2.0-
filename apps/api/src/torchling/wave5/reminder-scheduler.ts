import { randomUUID } from "node:crypto";
import type { Wave5ReminderResult } from "../../../../../packages/contracts/src/torchling-wave5-schedule.js";
import { activeReader } from "../../routes/torchling-work/access.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, hash } from "../../routes/torchling-work/model.js";
import { restoreWaveBase } from "./pool-role.js";
import { localToUtc } from "./schedule-projection.js";
import { gate } from "./serial-allocator.js";

type Target = { objectType: "task" | "goal"; objectId: string };
type Truth = {
  owner: string;
  recipient: string | null;
  version: number;
  assignment: number;
  due: string | null;
  zone: string | null;
  active: boolean;
};
const worker = "SET LOCAL ROLE rakazo_w5_reminder_worker";
export type ReminderChannel = {
  // lookup returns null when the channel cannot prove a delivery. In particular
  // a timeout does not authorize a second dispatch.
  lookup: (key: string) => Promise<string | null>;
  send: (key: string, recipient: string, target: Target) => Promise<string | null>;
};
export function reminderTime(type: Target["objectType"], due: string, zone: string) {
  const d = new Date(`${due}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (type === "task" ? 1 : 7));
  return localToUtc(`${d.toISOString().slice(0, 10)}T09:00`, zone);
}
async function truth(ctx: Context, x: Target) {
  const {
    rows: [row],
  } = await ctx.tx.query<Truth>(
    x.objectType === "task"
      ? `SELECT s.creator_id AS owner,s.assigned_user_id recipient,s.date_version version,s.assignment_version assignment,
 s.due_local_date::text due,s.due_space_tz zone,s.work_status<>'approved' AND e.assignment_version=s.assignment_version AND e.assigned_user_id IS NOT DISTINCT FROM s.assigned_user_id AS active
 FROM torchling_governance.a_w5_work_schedules s JOIN torchling_governance.a_w5_work_extensions e USING(org,space_id,work_id) WHERE s.work_id=$1`
      : `SELECT owner_id AS owner,assigned_user_id recipient,date_version version,assignment_version assignment,due_local_date::text due,due_space_tz zone,goal_status='active' active FROM torchling_governance.a_w5_goal_extensions WHERE goal_id=$1`,
    [x.objectId],
  );
  return row;
}
async function lockReminders(ctx: Context, targets: Target[]) {
  const { tx, org } = ctx;
  const keys = targets.map((x) => `w5:remind:${org}:${x.objectType}:${x.objectId}`).sort();
  for (const key of new Set(keys)) await gate(ctx, key);
  await tx.query(worker);
  const args = [targets.map((x) => `${x.objectType}:${x.objectId}`)];
  const where = "object_type||':'||object_id::text = ANY($1::text[])";
  for (const [table, filter] of [
    ["reminder_schedules", "state<>'sent'"],
    ["reminder_dispatch_intents", "delivery_commit_state IN ('prepared','dispatched_unknown')"],
  ] as const) {
    const expected = await tx.query(
      `SELECT id FROM torchling_governance.a_w5_${table} WHERE ${where} AND ${filter} ORDER BY id`,
      args,
    );
    const locked = await tx.query(
      `SELECT id FROM torchling_governance.a_w5_${table} WHERE ${where} AND ${filter} ORDER BY id FOR UPDATE`,
      args,
    );
    check(
      locked.rowCount === expected.rowCount &&
        expected.rows.every((r, i) => locked.rows[i]?.id === r.id),
    );
  }
}
export async function refreshReminders(
  ctx: Context,
  targets: Target[],
  reason: string,
  stop = false,
) {
  const { tx, org, spaceId } = ctx;
  await lockReminders(ctx, targets);
  const invalidated = new Map<string, number>();
  for (const x of targets) {
    const args = [x.objectType, x.objectId];
    const old = await tx.query(
      `UPDATE torchling_governance.a_w5_reminder_schedules SET state='invalidated',invalidation_reason=$3,updated_at=now()
 WHERE object_type=$1 AND object_id=$2 AND state IN ('scheduled','blocked_no_recipient','sending')
 AND NOT EXISTS (SELECT FROM torchling_governance.a_w5_reminder_dispatch_intents i WHERE i.current_schedule_id=torchling_governance.a_w5_reminder_schedules.id AND i.delivery_commit_state='dispatched_unknown') RETURNING id`,
      [...args, reason],
    );
    invalidated.set(x.objectId, old.rows.length);
    if (old.rows.length)
      await tx.query(
        `UPDATE torchling_governance.a_w5_reminder_dispatch_intents SET delivery_commit_state='aborted_revoked',updated_at=now()
 WHERE current_schedule_id=ANY($1::uuid[]) AND delivery_commit_state='prepared'`,
        [old.rows.map((r) => r.id)],
      );
    if (stop) continue;
    const data = await truth(ctx, x);
    check(data);
    if (!data.active || !data.due || !data.zone) continue;
    const fire = reminderTime(x.objectType, data.due, data.zone);
    await tx.query(
      `INSERT INTO torchling_governance.a_w5_reminder_schedules AS s(id,org,space_id,object_type,object_id,owner_user_id,date_kind,date_version,assignment_version,recipient_user_id,fire_at_utc,space_tz,state)
 SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13 WHERE NOT EXISTS(SELECT FROM torchling_governance.a_w5_reminder_schedules
 WHERE object_type=$4 AND object_id=$5 AND date_kind=$7 AND date_version=$8 AND recipient_user_id IS NOT DISTINCT FROM $10 AND fire_at_utc=$11 AND state IN ('sent','sending','reconciling'))`,
      [
        randomUUID(),
        org,
        spaceId,
        ...args,
        data.owner,
        `${x.objectType}_due`,
        data.version,
        data.assignment,
        data.recipient,
        fire,
        data.zone,
        data.recipient ? "scheduled" : "blocked_no_recipient",
      ],
    );
  }
  await restoreWaveBase(tx);
  return invalidated;
}
export async function dispatchReminder(
  ctx: Context,
  id: string,
  channel: ReminderChannel,
  reconcileOnly = false,
): Promise<Wave5ReminderResult> {
  const result = await dispatchLocked(ctx, id, channel, reconcileOnly);
  await restoreWaveBase(ctx.tx);
  return result;
}
async function dispatchLocked(
  ctx: Context,
  id: string,
  channel: ReminderChannel,
  reconcileOnly: boolean,
): Promise<Wave5ReminderResult> {
  const { org, spaceId, tx } = ctx;
  if (!reconcileOnly) await tx.query(worker);
  const {
    rows: [ref],
  } = await tx.query(
    "SELECT object_type,object_id FROM torchling_governance.a_w5_reminder_schedules WHERE id=$1",
    [id],
  );
  check(ref, 404);
  const target: Target = { objectType: ref.object_type, objectId: ref.object_id };
  await lockReminders(ctx, [target]);
  const {
    rows: [s],
  } = await tx.query(
    "SELECT *,fire_at_utc<=clock_timestamp() due FROM torchling_governance.a_w5_reminder_schedules WHERE id=$1",
    [id],
  );
  check(s);
  if (s.state === "sent" || s.state === "invalidated") return { state: s.state, replayed: true };
  const recipient = s.recipient_user_id;
  check(recipient && s.due);
  const slot = hash(
    org,
    spaceId,
    s.object_type,
    s.object_id,
    s.date_kind,
    s.date_version,
    recipient,
    s.fire_at_utc,
  );
  const {
    rows: [intent],
  } = await tx.query(
    `SELECT * FROM torchling_governance.a_w5_reminder_dispatch_intents WHERE object_type=$1 AND object_id=$2 AND date_kind=$3 AND date_version=$4 AND recipient_user_id=$5 AND fire_at_utc=$6`,
    [s.object_type, s.object_id, s.date_kind, s.date_version, recipient, s.fire_at_utc],
  );
  const key = intent?.channel_idempotency_key ?? `w5rem:${slot}`;
  const unknown = intent?.delivery_commit_state === "dispatched_unknown";
  if (unknown && intent.current_schedule_id !== id)
    return { state: "reconciling", action: "query_channel_receipt_before_any_retry" };
  const data = await truth(ctx, target);
  await restoreWaveBase(tx);
  const authorized =
    data?.active &&
    data.owner === s.owner_user_id &&
    data.assignment === s.assignment_version &&
    data.recipient === recipient &&
    data.version === s.date_version &&
    data.due &&
    data.zone &&
    reminderTime(s.object_type, data.due, data.zone) === s.fire_at_utc.toISOString() &&
    (await activeReader(ctx, recipient));
  await tx.query(worker);
  if (!unknown && (!authorized || intent?.delivery_commit_state === "confirmed_sent")) {
    check(
      (
        await tx.query(
          "UPDATE torchling_governance.a_w5_reminder_schedules SET state='invalidated',invalidation_reason='revoked_or_sent',updated_at=now() WHERE id=$1",
          [id],
        )
      ).rowCount === 1,
    );
    await tx.query(
      "UPDATE torchling_governance.a_w5_reminder_dispatch_intents SET delivery_commit_state='aborted_revoked',updated_at=now() WHERE current_schedule_id=$1 AND delivery_commit_state='prepared'",
      [id],
    );
    return { state: "invalidated" };
  }
  if (reconcileOnly && !unknown) return { state: "scheduled" };
  if (!intent)
    await tx.query(
      `INSERT INTO torchling_governance.a_w5_reminder_dispatch_intents(id,org,space_id,object_type,object_id,date_kind,date_version,fire_at_utc,origin_schedule_id,current_schedule_id,business_dedup_key,recipient_user_id,channel_idempotency_key,delivery_commit_state)
 SELECT $2,org,space_id,object_type,object_id,date_kind,date_version,fire_at_utc,id,id,$3,recipient_user_id,$4,'prepared' FROM torchling_governance.a_w5_reminder_schedules WHERE id=$1`,
      [id, randomUUID(), slot, key],
    );
  else if (intent.delivery_commit_state === "aborted_revoked") {
    await tx.query("SET LOCAL ROLE rakazo_w5_reminder_rebinder");
    check(
      (
        await tx.query(
          "UPDATE torchling_governance.a_w5_reminder_dispatch_intents SET current_schedule_id=$2,last_auth_checked_at=now(),delivery_commit_state='prepared',updated_at=now() WHERE id=$1",
          [intent.id, id],
        )
      ).rowCount === 1,
    );
    await tx.query(worker);
  } else check(intent.current_schedule_id === id);
  if (!unknown)
    check(
      (
        await tx.query(
          "UPDATE torchling_governance.a_w5_reminder_schedules SET state='sending',updated_at=now() WHERE id=$1 AND state IN ('scheduled','sending')",
          [id],
        )
      ).rowCount === 1,
    );
  // Consult the channel even on first delivery in case a prior process died
  // between its network call and COMMIT. Always reuse the same channel key.
  let receipt = await channel.lookup(key);
  if (!receipt && !unknown) {
    try {
      receipt = await channel.send(key, recipient, target);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      receipt = null;
    }
  }
  check(
    (
      await tx.query(
        `UPDATE torchling_governance.a_w5_reminder_schedules SET state=$2,receipt_id=$3,updated_at=now() WHERE id=$1`,
        [id, receipt ? "sent" : "reconciling", receipt ? randomUUID() : null],
      )
    ).rowCount === 1,
  );
  check(
    (
      await tx.query(
        `UPDATE torchling_governance.a_w5_reminder_dispatch_intents SET delivery_commit_state=$2,channel_receipt_id=$3,last_auth_checked_at=now(),updated_at=now() WHERE current_schedule_id=$1`,
        [id, receipt ? "confirmed_sent" : "dispatched_unknown", receipt],
      )
    ).rowCount === 1,
  );
  return receipt
    ? { state: "sent" }
    : { state: "reconciling", action: "query_channel_receipt_before_any_retry" };
}
export async function dueReminders(ctx: Context, channel: ReminderChannel) {
  await ctx.tx.query(worker);
  const { rows } = await ctx.tx.query(
    `SELECT id,object_type "objectType",object_id "objectId" FROM torchling_governance.a_w5_reminder_schedules WHERE state IN ('scheduled','reconciling') AND fire_at_utc<=now() ORDER BY fire_at_utc,id LIMIT 64`,
  );
  await lockReminders(
    ctx,
    rows.map((r) => ({ objectType: r.objectType, objectId: r.objectId })),
  );
  const results = [];
  for (const row of rows) results.push(await dispatchReminder(ctx, row.id, channel));
  await restoreWaveBase(ctx.tx);
  return results;
}
