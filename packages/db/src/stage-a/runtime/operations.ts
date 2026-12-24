import type { ReadonlyRegistration, Scope } from "@rakazo/contracts/stage-a";
import {
  currentLeaseFor,
  DigestSchema,
  HarnessTargetSchema,
  IdSchema,
  LeaseSchema,
  LocalRuntimeProtocolSchema,
  PolicyHeadSchema,
  RuntimeEngineSchema,
  RuntimeGrantSchema,
  runtimeScopeDigest,
} from "@rakazo/contracts/stage-a";
import type { PoolClient } from "pg";
import { profileDigest, requireBindingRole, runtimeDigest, tenantKeys } from "./profiles.js";

import { registerWriteGrant } from "./write-approvals.js";

type Dispatch = ReadonlyRegistration["dispatch"];
function metadata(f: Dispatch) {
  const { connectionId: _id, digest, ...body } = f;
  const { grant, profile, operationId, commandId, lease } = f;
  if (
    !grant ||
    !profile ||
    runtimeDigest(body) !== digest ||
    !RuntimeEngineSchema.safeParse(profile.agentId).success ||
    lease.deviceId !== f.deviceId ||
    profile.permissionMode !== grant.mode ||
    profile.deviceId !== f.deviceId ||
    lease.deviceId !== lease.installationId ||
    lease.accountRef !== grant.userId ||
    lease.fence === "0" ||
    Date.parse(grant.expiresAt) < Date.parse(lease.expiresAt)
  )
    throw Error("invalid registration");
  currentLeaseFor(lease, new Date().toISOString()).parse(lease);
  if (runtimeScopeDigest(grant, profile, lease, f.runId, runtimeDigest) !== lease.scopeDigest)
    throw Error("invalid scope");
  return {
    commandId,
    operationId,
    grant,
    profile,
    lease,
    digest,
    ...(grant.mode !== "read_only"
      ? { threadId: f.spec.id, requestId: f.requestId, dispatchId: f.dispatchId }
      : {}),
  };
}
// The restricted connection owns the entire reservation. Store only the immutable
// references and digest. A retry must bring the original dispatch back.
export async function registerOperation(
  db: PoolClient,
  { scope: s, dispatch, policy }: ReadonlyRegistration,
) {
  await requireBindingRole(db);
  const f = LocalRuntimeProtocolSchema.parse(dispatch);
  if (f.kind !== "dispatch") throw Error("dispatch expected");
  const m = { ...metadata(f), ...(policy ? { policy: PolicyHeadSchema.parse(policy) } : {}) };
  const { grant: q, lease: b } = m;
  if (
    (q.mode !== "read_only" && s.threadId !== f.spec.id) ||
    s.orgId !== q.orgId ||
    s.spaceId !== q.spaceId ||
    s.userId !== q.userId ||
    s.botId !== q.botId
  )
    throw Error("wrong actor");
  const keys = tenantKeys(s);
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [runtimeDigest(keys)]);
  const prior = await db.query(
    `SELECT run_id,checkpoint_ref,state FROM torchling_governance.a_local_run
 WHERE org=$1 AND space_id=$2 AND user_id=$3 AND (run_id=$4 OR command_id=$5 OR dispatch_id=$6 OR session_ref=$7 OR (work_id=$8 AND lock_released_at IS NULL)) FOR UPDATE`,
    [...keys, f.runId, f.commandId, f.dispatchId, f.operationId, f.workId],
  );
  if (prior.rowCount) {
    const r = prior.rows[0];
    if (
      prior.rowCount !== 1 ||
      r.run_id !== f.runId ||
      r.checkpoint_ref !== JSON.stringify(m) ||
      r.state !== "queued"
    )
      throw Error("operation conflict");
    return;
  }
  await db.query(
    `INSERT INTO torchling_governance.a_local_run(org,space_id,user_id,bot_id,work_id,run_id,dispatch_id,command_id,binding_id,binding_revision,installation_id,account_ref,engine_ref,workspace_ref,base_sha,session_ref,checkpoint_ref,state)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'queued')`,
    [
      ...keys,
      s.botId,
      f.workId,
      f.runId,
      f.dispatchId,
      f.commandId,
      b.bindingId,
      b.bindingRevision,
      b.installationId,
      b.accountRef,
      m.profile.agentId,
      q.rootRef,
      f.spec.digest,
      f.operationId,
      JSON.stringify(m),
    ],
  );
  if ("isolation" in q) await registerWriteGrant(db, s, f, q);
}
export async function readOperation(db: PoolClient, s: Scope, run: string) {
  const {
    rows: [r],
  } = await db.query(
    `SELECT * FROM torchling_governance.a_local_run WHERE org=$1 AND space_id=$2 AND user_id=$3 AND bot_id=$4 AND run_id=$5 AND state<>'frozen' FOR UPDATE`,
    [...tenantKeys(s), s.botId, run],
  );
  if (!r?.checkpoint_ref) throw Error("absent registration");
  const saved = JSON.parse(r.checkpoint_ref);
  const grant = RuntimeGrantSchema.parse(saved.grant),
    lease = LeaseSchema.parse(saved.lease),
    profile = HarnessTargetSchema.parse(saved.profile),
    digest = DigestSchema.parse(saved.digest),
    operationId = IdSchema.parse(saved.operationId),
    commandId = IdSchema.parse(saved.commandId);
  if (
    grant.orgId !== s.orgId ||
    grant.spaceId !== s.spaceId ||
    grant.userId !== s.userId ||
    grant.botId !== s.botId ||
    !RuntimeEngineSchema.safeParse(profile.agentId).success ||
    r.engine_ref !== profile.agentId ||
    profile.deviceId !== lease.deviceId ||
    r.session_ref !== operationId ||
    r.command_id !== commandId ||
    r.workspace_ref !== grant.rootRef ||
    r.account_ref !== lease.accountRef ||
    r.installation_id !== lease.installationId ||
    lease.deviceId !== lease.installationId ||
    r.binding_id !== lease.bindingId ||
    r.binding_revision !== lease.bindingRevision ||
    profile.permissionMode !== grant.mode ||
    lease.accountRef !== grant.userId ||
    lease.fence === "0" ||
    Date.parse(grant.expiresAt) < Date.parse(lease.expiresAt) ||
    (grant.mode !== "read_only" &&
      (grant.workId !== r.work_id ||
        r.run_id !== run ||
        saved.dispatchId !== r.dispatch_id ||
        !IdSchema.safeParse(saved.threadId).success)) ||
    runtimeScopeDigest(grant, profile, lease, run, runtimeDigest) !== lease.scopeDigest
  )
    throw Error("invalid authority");
  return {
    operationId,
    commandId,
    lease,
    digest,
    grant,
    profile,
    profileDigest: profileDigest(profile),
    policy: "isolation" in grant ? grant.policy : PolicyHeadSchema.optional().parse(saved.policy),
    state: String(r.state),
    phase: r.turn_ref as string | null,
    workId: String(r.work_id),
  };
}
export async function advanceOperation(
  db: PoolClient,
  run: string,
  from: string | null,
  to: string,
  state: "queued" | "running" | "stopping",
) {
  await requireBindingRole(db);
  const result = await db.query(
    `UPDATE torchling_governance.a_local_run SET turn_ref=$3,state=$4
 WHERE run_id=$1 AND turn_ref IS NOT DISTINCT FROM $2 AND state IN ('queued','running') AND lock_released_at IS NULL`,
    [run, from, to, state],
  );
  if (result.rowCount !== 1) throw Error("operation advanced");
}
export function matchesDispatch(f: Dispatch, expected: string) {
  return metadata(f).digest === expected;
}
