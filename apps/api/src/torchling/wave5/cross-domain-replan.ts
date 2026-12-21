import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Pool } from "@rakazo/db";
import { z } from "zod";
import type {
  Wave5ReplanPreview,
  wave5ReplanConfirm,
} from "../../../../../packages/contracts/src/torchling-wave5-trace-cross.js";
import { wave5ReplanPreview } from "../../../../../packages/contracts/src/torchling-wave5-trace-cross.js";
import { activeReader, authorizeReadOnly, bindSpace } from "../../routes/torchling-work/access.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, hash, parse } from "../../routes/torchling-work/model.js";
import { requireSealPool, restoreWaveBase, workTransaction } from "./pool-role.js";
import {
  commitMoves,
  openPreview,
  previewMove,
  signPreview,
  snapshotMove,
} from "./reschedule-preview.js";
import { gate } from "./serial-allocator.js";

const token = z.strictObject({
  planId: z.uuid(),
  planVersion: z.literal(1),
  creator: z.string(),
  org: z.string(),
  expires: z.iso.datetime(),
  input: wave5ReplanPreview,
  impacts: z.array(z.string()),
  authorities: z.array(z.int32().positive()),
});
type Plan = z.infer<typeof token>;
type Target = Plan["input"]["targets"][number];
type Pin = { planId: string; planVersion: number; stepNo?: number };
const domain = "w5rp1";
const spaces = (p: Plan) => [...new Set(p.input.targets.map((t) => t.spaceId))].sort();
const required = (p: Plan) =>
  p.input.targets.map((t, i) => ({
    spaceId: t.spaceId,
    objectId: t.move.objectId,
    objectType: t.move.objectType,
    requiredAuthorityVersion: p.authorities[i],
    baseDateVersion: t.move.baseDateVersion,
  }));
async function validate(ctx: Context, t: Target) {
  const s = await snapshotMove(ctx, t.move);
  check(s.choice === t.choice);
  return {
    authority: s.authorityVersion,
    digest: hash(
      s.authorityVersion,
      s.before,
      s.after,
      s.impactDigest,
      s.goalId,
      t.move.baseDateVersion,
    ),
    goalId: s.goalId,
  };
}
export async function previewReplan(ctx: Context, input: Wave5ReplanPreview, key: Uint8Array) {
  const plan: Plan = {
    planId: randomUUID(),
    planVersion: 1,
    creator: ctx.userId,
    org: ctx.org,
    expires: new Date(Date.now() + 900000).toISOString(),
    input,
    impacts: [],
    authorities: [],
  };
  check(
    spaces(plan).length >= 2 &&
      spaces(plan).includes(ctx.spaceId) &&
      new Set(input.targets.map((t) => t.move.objectId)).size === input.targets.length,
    400,
  );
  for (const t of input.targets) {
    const local = await authorizeReadOnly(
      ctx.tx,
      { org: ctx.org, spaceId: t.spaceId, userId: ctx.userId },
      ctx.ring,
    );
    const checked = await validate(local, t);
    plan.impacts.push(checked.digest);
    plan.authorities.push(checked.authority);
  }
  await bindSpace(ctx.tx, ctx);
  return {
    ok: true,
    dbWrites: 0,
    planId: plan.planId,
    planVersion: 1,
    planToken: signPreview(plan, key, domain),
    planDigest: hash(plan),
    requiredConfirmSpaces: spaces(plan),
    requiredTargets: required(plan).map((t) => ({ ...t, canConfirm: true })),
    confirmations: [],
    steps: [],
    canRecover: false,
    state: "awaiting_confirmations",
  };
}
function planGate(ctx: Context, id: string) {
  return gate(ctx, `w5:replan:${ctx.org}:${id}`);
}
async function freeze(ctx: Context, p: Plan) {
  const { tx, userId, org } = ctx;
  check(p.creator === userId, 403);
  const digest = hash(p);
  await tx.query(
    `INSERT INTO torchling_governance.a_w5_replan_plans(id,org,plan_version,plan_digest,involved_space_ids,required_confirm_spaces,required_targets_json,dependencies_json,state,created_by)
 VALUES($1,$2,1,$3,$4,$4,$5,$6,'awaiting_confirmations',$7)`,
    [p.planId, org, digest, spaces(p), JSON.stringify(required(p)), JSON.stringify(p), userId],
  );
  for (const uid of new Set([userId, p.input.coordinatorUserId ?? userId])) {
    check(await activeReader(ctx, uid), 403);
    await tx.query(
      `INSERT INTO torchling_governance.a_w5_replan_coord_grants(id,org,plan_id,plan_version,plan_digest,grantee_user_id,granted_by,expires_at)
 VALUES($1,$2,$3,1,$4,$5,$6,now()+interval '1 day')`,
      [randomUUID(), org, p.planId, digest, uid, userId],
    );
  }
  for (const [i, t] of p.input.targets.entries()) {
    await tx.query(
      `INSERT INTO torchling_governance.a_w5_replan_steps(id,org,plan_id,plan_version,plan_digest,step_no,target_space_id,object_type,object_id,expected_date_version,proposed_json,state)
 VALUES($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,'pending')`,
      [
        randomUUID(),
        org,
        p.planId,
        digest,
        i + 1,
        t.spaceId,
        t.move.objectType,
        t.move.objectId,
        t.move.baseDateVersion,
        JSON.stringify(t),
      ],
    );
  }
}
export async function confirmReplan(
  ctx: Context,
  x: z.infer<typeof wave5ReplanConfirm>,
  key: Uint8Array,
) {
  const p = parse(token, openPreview(x.planToken, key, domain));
  check(p.org === ctx.org && Date.parse(p.expires) > Date.now(), 403);
  const i = p.input.targets.findIndex(
      (t) => t.spaceId === ctx.spaceId && t.move.objectId === x.objectId,
    ),
    t = p.input.targets[i];
  check(t, 403);
  await planGate(ctx, p.planId);
  const { tx, org, userId, spaceId } = ctx;
  const {
    rows: [prior],
  } = await tx.query(
    "SELECT state,plan_digest FROM torchling_governance.a_w5_replan_plans WHERE id=$1",
    [p.planId],
  );
  if (!prior) await freeze(ctx, p);
  else check(prior.plan_digest === hash(p) && prior.state === "awaiting_confirmations");
  const impact = await validate(ctx, t);
  check(impact.digest === p.impacts[i] && impact.authority === p.authorities[i]);
  await tx.query(
    `INSERT INTO torchling_governance.a_w5_replan_confirmations(id,org,plan_id,plan_version,plan_digest,space_id,confirmed_object_type,confirmed_object_id,milestone_goal_id,confirmer_user_id,authority_version,request_id)
 VALUES($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      randomUUID(),
      org,
      p.planId,
      hash(p),
      spaceId,
      t.move.objectType,
      x.objectId,
      impact.goalId,
      userId,
      impact.authority,
      x.requestId,
    ],
  );
  return {
    ...(await readReplan(ctx, p, key)),
    confirmedObjectId: x.objectId,
    spaceId,
    requestId: x.requestId,
  };
}
export async function readReplan(ctx: Context, p: Pin, key: Uint8Array) {
  const { tx, userId } = ctx;
  const leased =
    (
      await tx.query(
        "SELECT 1 FROM torchling_governance.a_w5_replan_coord_grants WHERE plan_id=$1 AND plan_version=$2 AND grantee_user_id=$3 AND revoked_at IS NULL AND expires_at>clock_timestamp()",
        [p.planId, p.planVersion, userId],
      )
    ).rowCount === 1;
  const c = await coordinate(ctx, p, true, leased);
  await restoreWaveBase(tx);
  const targets = [];
  for (const [i, t] of required(c.data).entries()) {
    let canConfirm = false;
    if (
      !c.signers[i] &&
      c.plan.state === "awaiting_confirmations" &&
      Date.parse(c.data.expires) > Date.now()
    ) {
      const target = c.data.input.targets[i];
      if (target) {
        try {
          const local =
            t.spaceId === ctx.spaceId
              ? ctx
              : await authorizeReadOnly(tx, { org: ctx.org, userId, spaceId: t.spaceId }, ctx.ring);
          canConfirm = (await validate(local, target)).digest === c.data.impacts[i];
        } catch (err) {
          if (!(err instanceof Error && "status" in err)) throw err;
        } finally {
          await restoreWaveBase(tx);
          await bindSpace(tx, ctx);
        }
      }
    }
    targets.push({ ...t, canConfirm });
  }
  return {
    ok: true,
    planId: p.planId,
    planVersion: p.planVersion,
    planDigest: c.plan.plan_digest,
    state: c.plan.state,
    planToken: signPreview(c.data, key, domain),
    requiredTargets: targets,
    confirmations: c.votes.map((v) => ({
      spaceId: v.space_id,
      confirmedObjectType: v.confirmed_object_type,
      confirmedObjectId: v.confirmed_object_id,
      authorityVersion: v.authority_version,
      requestId: v.request_id,
      confirmedAt: v.confirmed_at,
      acknowledged: true,
    })),
    canRecover:
      leased &&
      c.signers.every(Boolean) &&
      c.steps.length === targets.length &&
      ["awaiting_confirmations", "ready", "partially_committed_pending_recovery"].includes(
        c.plan.state,
      ),
    steps: c.steps.map((s) => ({
      stepNo: s.step_no,
      targetSpaceId: s.target_space_id,
      objectType: s.object_type,
      objectId: s.object_id,
      state: s.state,
      receiptId: s.receipt_id,
      localRescheduleCommitId: s.receipt_id,
      beforeDateVersion: s.before_json?.dateVersion ?? s.expected_date_version,
      afterDateVersion: s.after_json?.dateVersion,
      failureCode: s.failure_code,
    })),
  };
}
async function coordinate(ctx: Context, p: Pin, reading = false, leased = true) {
  await planGate(ctx, p.planId);
  const { tx } = ctx;
  await tx.query(
    "SELECT set_config('app.replan_plan_id',$1,true),set_config('app.replan_plan_version',$2,true)",
    [p.planId, String(p.planVersion)],
  );
  if (leased) await tx.query("SET LOCAL ROLE rakazo_w5_replan_coordinator");
  const {
    rows: [plan],
  } = await tx.query(
    "SELECT state,plan_digest,dependencies_json,required_targets_json FROM torchling_governance.a_w5_replan_plans WHERE id=$1 AND plan_version=$2",
    [p.planId, p.planVersion],
  );
  check(plan, 403);
  const data = parse(token, plan.dependencies_json);
  check(
    hash(data) === plan.plan_digest &&
      isDeepStrictEqual(required(data), plan.required_targets_json),
  );
  const { rows: votes } = await tx.query(
    "SELECT space_id,confirmed_object_type,confirmed_object_id,authority_version,request_id,confirmed_at,confirmer_user_id FROM torchling_governance.a_w5_replan_confirmations WHERE plan_id=$1 AND plan_version=$2",
    [p.planId, p.planVersion],
  );
  const { rows: steps } = await tx.query(
    "SELECT id,step_no,target_space_id,object_type,object_id,state,receipt_id,before_json,after_json,expected_date_version,failure_code FROM torchling_governance.a_w5_replan_steps WHERE plan_id=$1 AND plan_version=$2 ORDER BY step_no",
    [p.planId, p.planVersion],
  );
  const signers = required(data).map(
    (t) =>
      votes.find(
        (v) =>
          v.space_id === t.spaceId &&
          v.confirmed_object_type === t.objectType &&
          v.confirmed_object_id === t.objectId &&
          v.authority_version === t.requiredAuthorityVersion,
      )?.confirmer_user_id,
  );
  if (!reading) check(signers.every(Boolean) && steps.length === signers.length);
  return { plan, data, signers, steps, votes };
}
async function transaction<T>(pool: Pool, base: Context, fn: (c: Context) => Promise<T>) {
  requireSealPool(pool);
  return workTransaction(pool, async (tx) => {
    const c = await authorizeReadOnly(
      tx,
      { org: base.org, userId: base.userId, spaceId: base.spaceId },
      base.ring,
    );
    return fn(c);
  });
}
async function state(ctx: Context, id: string, next: string) {
  check(
    (
      await ctx.tx.query(
        "UPDATE torchling_governance.a_w5_replan_plans SET state=$2,updated_at=now() WHERE id=$1",
        [id, next],
      )
    ).rowCount === 1,
  );
}
async function receipt(ctx: Context, p: Pin, n: number, space: string) {
  await ctx.tx.query("SELECT set_config('app.space_id',$1,true)", [space]);
  return (
    await ctx.tx.query(
      "SELECT id,before_json,after_json FROM torchling_governance.a_w5_reschedule_commits WHERE replan_plan_id=$1 AND replan_plan_version=$2 AND replan_step_no=$3 AND space_id=$4",
      [p.planId, p.planVersion, n, space],
    )
  ).rows[0];
}
// Run from the work host's post-commit continuation. Every local transaction
// commits its receipt first. A subsequent coordinator can reconstruct progress.
export async function recoverReplan(pool: Pool, base: Context, p: Pin, key: Uint8Array) {
  const initial = await transaction(pool, base, async (ctx) => {
    const c = await coordinate(ctx, p);
    if (p.stepNo !== undefined) {
      const step = c.steps[p.stepNo - 1];
      check(
        step &&
          step.step_no === p.stepNo &&
          c.steps.slice(0, p.stepNo - 1).every((s) => s.state === "committed"),
      );
    }
    if (c.plan.state === "awaiting_confirmations") await state(ctx, p.planId, "ready");
    check(!["cancelled", "compensated"].includes(c.plan.state));
    return c;
  });
  for (const [i, t] of initial.data.input.targets.entries()) {
    if (p.stepNo !== undefined && i + 1 !== p.stepNo) continue;
    if (initial.steps[i]?.state === "committed") continue;
    const n = i + 1;
    let failure = false;
    try {
      await transaction(pool, base, async (ctx) => {
        const c = await coordinate(ctx, p);
        if (c.steps[i]?.state === "committed" || (await receipt(ctx, p, n, t.spaceId))) return;
        check(c.plan.state !== "committed" && Date.parse(c.data.expires) > Date.now());
        await restoreWaveBase(ctx.tx);
        const local = await authorizeReadOnly(
          ctx.tx,
          { org: base.org, spaceId: t.spaceId, userId: c.signers[i] },
          base.ring,
        );
        check((await validate(local, t)).digest === c.data.impacts[i]);
        const { previewToken } = await previewMove(local, t.move, key, c.data.expires);
        await commitMoves(
          local,
          { batchRequestId: p.planId, items: [{ itemSeq: n, previewToken, choice: t.choice }] },
          key,
          { ...p, stepNo: n },
        );
      });
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      failure = true;
    }
    const ok = await transaction(pool, base, async (ctx) => {
      const c = await coordinate(ctx, p);
      const step = c.steps[i];
      check(step);
      if (step.state === "committed") return true;
      const r = await receipt(ctx, p, n, t.spaceId);
      const updated = await ctx.tx.query(
        `UPDATE torchling_governance.a_w5_replan_steps SET state=$2,receipt_id=$3,before_json=$4,after_json=$5,failure_code=$6,updated_at=now() WHERE id=$1`,
        [
          step.id,
          r ? "committed" : failure ? "failed" : "unknown_reconciling",
          r?.id,
          r?.before_json,
          r?.after_json,
          r ? null : "LOCAL_RECEIPT_REQUIRED",
        ],
      );
      check(updated.rowCount === 1);
      if (!r) await state(ctx, p.planId, "partially_committed_pending_recovery");
      return !!r;
    });
    if (!ok) break;
  }
  return transaction(pool, base, async (ctx) => {
    const { steps, plan } = await coordinate(ctx, p);
    const all = steps.every((s) => s.state === "committed");
    if (all && plan.state !== "committed") await state(ctx, p.planId, "committed");
    if (!all && p.stepNo && plan.state === "ready")
      await state(ctx, p.planId, "partially_committed_pending_recovery");
    await restoreWaveBase(ctx.tx);
    await bindSpace(ctx.tx, ctx);
    return {
      ...(await readReplan(ctx, p, key)),
      stateLabel: all ? "已提交" : "部分已提交，待恢复",
    };
  });
}
