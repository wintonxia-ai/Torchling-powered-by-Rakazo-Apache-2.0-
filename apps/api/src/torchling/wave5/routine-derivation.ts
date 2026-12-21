import { randomUUID } from "node:crypto";
import { z } from "zod";
import { orderCreate } from "../../routes/torchling-work/creation.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, hash } from "../../routes/torchling-work/model.js";
import { gate } from "./serial-allocator.js";
export const ruleInput = z.strictObject({
  deliverableRequired: z.boolean(),
  enabled: z.boolean(),
  expectedUpdatedAt: z.iso.datetime(),
});
export const triggerInput = z.strictObject({
  triggerId: z.string().min(1).max(160),
  scheduledAtUtc: z.iso.datetime(),
  confirmedRuleVersion: z.int32().positive(),
  order: orderCreate.optional(),
});
async function rule(ctx: Context, id: string) {
  const {
    rows: [r],
  } = await ctx.tx.query<{
    active: boolean;
    prompt: string;
    crons: string[];
    timezone: string;
    next: Date | null;
    updated: Date;
    bot: string;
  }>(
    `SELECT r.active,r.prompt,r.crons,r.timezone,r."botId" bot,r."updatedAt" AT TIME ZONE 'UTC' updated,r."nextRunAt" AT TIME ZONE 'UTC' AS next
 FROM public.routines r JOIN public.space_members sm ON sm."spaceId"=r."spaceId" AND sm."organizationId"=$1 AND sm."userId"=$3
 JOIN public.member m ON m."organizationId"=sm."organizationId" AND m."userId"=sm."userId"
 WHERE r.id=$4 AND r."spaceId"=$2 AND (r."userId"=$3 OR sm.role IN ('admin','owner') OR m.role IN ('admin','owner')) FOR UPDATE OF r`,
    [ctx.org, ctx.spaceId, ctx.userId, id],
  );
  check(r, 403);
  return { ...r, digest: hash(r.prompt, r.crons, r.timezone, r.bot) };
}
export async function confirmRoutine(ctx: Context, id: string, input: z.infer<typeof ruleInput>) {
  await gate(ctx, `w5:routine-trigger:${ctx.org}:${id}:confirmation`);
  const r = await rule(ctx, id);
  check(r.updated.getTime() === Date.parse(input.expectedUpdatedAt));
  const args = [ctx.org, ctx.spaceId, id];
  const {
    rows: [prior],
  } = await ctx.tx.query(
    `SELECT * FROM torchling_governance.a_w5_routine_confirmations
 WHERE org=$1 AND space_id=$2 AND routine_id=$3 ORDER BY confirmed_rule_version DESC LIMIT 1`,
    args,
  );
  if (
    prior?.status === "active" &&
    r.active === input.enabled &&
    prior.confirmed_rule_digest === r.digest &&
    prior.deliverable_required === input.deliverableRequired &&
    prior.confirmed_rule_updated_at.getTime() === r.updated.getTime()
  )
    return {
      ok: true,
      confirmedRuleVersion: prior.confirmed_rule_version,
      nextRunAt: r.active ? r.next : null,
      timezone: r.timezone,
    };
  if (prior?.status === "active")
    check(
      (
        await ctx.tx.query(
          `UPDATE torchling_governance.a_w5_routine_confirmations SET status='invalidated',invalidated_at=now(),updated_at=now()
 WHERE org=$1 AND space_id=$2 AND routine_id=$3 AND status='active'`,
          args,
        )
      ).rowCount === 1,
    );
  if (input.enabled !== r.active)
    check(
      (
        await ctx.tx.query(
          `UPDATE public.routines SET active=$3,"updatedAt"=clock_timestamp() AT TIME ZONE 'UTC' WHERE id=$1 AND "spaceId"=$2`,
          [id, ctx.spaceId, input.enabled],
        )
      ).rowCount === 1,
    );
  const version = (prior?.confirmed_rule_version ?? 0) + 1;
  const changed = await ctx.tx.query(
    `INSERT INTO torchling_governance.a_w5_routine_confirmations(org,space_id,routine_id,confirmed_rule_version,confirmed_rule_digest,confirmed_rule_updated_at,deliverable_required,confirmed_by)
 SELECT $1,$2,$3,$4,$5,"updatedAt" AT TIME ZONE 'UTC',$6,$7 FROM public.routines WHERE id=$3 AND "spaceId"=$2`,
    [...args, version, r.digest, input.deliverableRequired, ctx.userId],
  );
  check(changed.rowCount === 1);
  return {
    ok: true,
    confirmedRuleVersion: version,
    nextRunAt: input.enabled ? r.next : null,
    timezone: r.timezone,
  };
}
export async function derive(
  ctx: Context,
  id: string,
  input: z.infer<typeof triggerInput>,
  create: (order: z.infer<typeof orderCreate>) => Promise<string>,
) {
  await gate(ctx, `w5:routine-trigger:${ctx.org}:${id}:${input.triggerId}`);
  const r = await rule(ctx, id);
  const args = [ctx.org, ctx.spaceId, id];
  const {
    rows: [prior],
  } = await ctx.tx.query(
    "SELECT * FROM torchling_governance.a_w5_routine_derivations WHERE org=$1 AND space_id=$2 AND routine_id=$3 AND trigger_id=$4",
    [...args, input.triggerId],
  );
  if (prior) {
    check(
      prior.routine_version === input.confirmedRuleVersion &&
        prior.scheduled_at_utc.getTime() === Date.parse(input.scheduledAtUtc),
    );
    return { ok: true, workId: prior.derived_work_id, replayed: true };
  }
  const {
    rows: [rc],
  } = await ctx.tx.query(
    `SELECT * FROM torchling_governance.a_w5_routine_confirmations WHERE org=$1 AND space_id=$2 AND routine_id=$3 AND status='active' AND confirmed_rule_version=$4 FOR UPDATE`,
    [...args, input.confirmedRuleVersion],
  );
  check(
    r.active &&
      rc &&
      rc.confirmed_rule_digest === r.digest &&
      rc.confirmed_rule_updated_at.getTime() === r.updated.getTime(),
    403,
  );
  check(!!input.order === rc.deliverable_required, 400);
  if (input.order)
    check(
      input.order.draft.leadBotId === r.bot &&
        !input.order.draft.source &&
        !input.order.intentId &&
        !input.order.parentWorkId,
      403,
    );
  const workId = input.order ? await create(input.order) : null;
  const saved = await ctx.tx.query(
    `INSERT INTO torchling_governance.a_w5_routine_derivations
 (org,space_id,routine_id,id,routine_version,routine_confirmed_by,routine_confirmed_at,trigger_id,scheduled_at_utc,next_fire_utc,space_tz,deliverable_required,derived_work_id,state,actor_id)
 SELECT org,space_id,routine_id,$4,confirmed_rule_version,confirmed_by,confirmed_at,$5,$6,$7,$8,deliverable_required,$9,$10,$11
 FROM torchling_governance.a_w5_routine_confirmations WHERE org=$1 AND space_id=$2 AND routine_id=$3 AND status='active'`,
    [
      ...args,
      randomUUID(),
      input.triggerId,
      input.scheduledAtUtc,
      r.next,
      r.timezone,
      workId,
      workId ? "derived_task" : "recorded_no_deliverable",
      ctx.userId,
    ],
  );
  check(saved.rowCount === 1);
  return { ok: true, workId, replayed: false, nextRunAt: r.next, timezone: r.timezone };
}
