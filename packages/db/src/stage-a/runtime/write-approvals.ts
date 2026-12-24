import type {
  LocalRuntimeProtocol,
  Scope,
  WorktreeReceipt,
  WriteApproval,
  WriteGrant,
} from "@rakazo/contracts/stage-a";
import type { PoolClient } from "pg";
import { runtimeDigest, tenantKeys } from "./profiles.js";

type Dispatch = Extract<LocalRuntimeProtocol, { kind: "dispatch" }>;
type Frame = Extract<LocalRuntimeProtocol, { kind: "approval" }>;
const prefix = "org=$1 AND space_id=$2 AND user_id=$3 AND run_id=$4 AND command_id=$5 AND fence=$6";
const keys = (s: Scope, f: Dispatch | Frame) => [
  ...tenantKeys(s),
  f.runId,
  f.commandId,
  f.lease.fence,
];
export async function registerWriteGrant(db: PoolClient, s: Scope, f: Dispatch, q: WriteGrant) {
  const { rows } = await db.query(
    `SELECT 1 FROM torchling_governance.harness_requests
 WHERE org=$1 AND uid=$2 AND bot=$3 AND target->>'writeProof'=$4 AND result->>'bindingId'=$5 AND result->>'revision'=$6`,
    [s.orgId, s.userId, s.botId, q.bindingProof, f.lease.bindingId, f.lease.bindingRevision],
  );
  if (rows.length !== 1) throw Error("unconfirmed write binding");
  await db.query(
    `INSERT INTO torchling_governance.runtime_write_grants
 (org,space_id,user_id,run_id,command_id,fence,bot_id,mode,scope_digest,policy_epoch,policy_digest,worktree_ref,grant_digest,max_count,max_bytes,expires_at)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [
      ...keys(s, f),
      s.botId,
      q.mode,
      f.lease.scopeDigest,
      q.policy.policyEpoch,
      q.policy.policyDigest,
      q.isolation.worktreeRef,
      runtimeDigest(q),
      q.budget.maxCount,
      q.budget.maxBytes,
      q.expiresAt,
    ],
  );
}
export async function lockWriteGrant(
  db: PoolClient,
  s: Scope,
  run: string,
  command: string,
  fence: string,
  q: WriteGrant,
) {
  const r = await db.query(
    `SELECT 1 FROM torchling_governance.runtime_write_grants WHERE ${prefix}
 AND grant_digest=$7 AND revoked_at IS NULL AND expires_at>clock_timestamp()
 AND policy_epoch=coalesce((SELECT policy_epoch FROM torchling_governance.runtime_policy_head_v1 WHERE org=$1),'0')::numeric FOR UPDATE`,
    [...tenantKeys(s), run, command, fence, runtimeDigest(q)],
  );
  if (r.rowCount !== 1) throw Error("revoked write grant");
}
export async function revokeWriteGrant(db: PoolClient, s: Scope, run: string) {
  await db.query(
    `UPDATE torchling_governance.runtime_write_grants SET revoked_at=clock_timestamp()
 WHERE org=$1 AND space_id=$2 AND user_id=$3 AND run_id=$4 AND revoked_at IS NULL`,
    [...tenantKeys(s), run],
  );
}
function requestDigest(f: Frame) {
  const { authorization: _proof, decision: _answer, ...immutable } = f;
  return runtimeDigest(immutable);
}
// Call after locking the grant. Count pending requests as reserved budget.
export async function savePending(
  db: PoolClient,
  s: Scope,
  f: Frame,
  card: WriteApproval,
  q: WriteGrant,
) {
  const r = await db.query(
    `INSERT INTO torchling_governance.runtime_write_approvals
 (org,space_id,user_id,run_id,command_id,fence,approval_id,request_digest,rpc_id,policy_epoch,policy_digest,content_digest,target_digest,item_count,byte_count,review,expires_at)
 SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17
 WHERE $17::timestamptz>clock_timestamp() AND (SELECT coalesce(sum(item_count),0)+$14::int <= $18 AND coalesce(sum(byte_count),0)+$15::int <= $19
 FROM torchling_governance.runtime_write_approvals WHERE ${prefix} AND decision<>'deny')`,
    [
      ...keys(s, f),
      card.approvalId,
      requestDigest(f),
      card.rpcId,
      card.policyEpoch,
      card.policyDigest,
      card.effect.contentDigest,
      /^[a-f0-9]{64}$/.test(card.effect.target.id)
        ? card.effect.target.id
        : runtimeDigest(card.effect.target.id),
      card.effect.count,
      card.effect.bytes,
      card.review,
      card.expiresAt,
      q.budget.maxCount,
      q.budget.maxBytes,
    ],
  );
  if (r.rowCount !== 1) throw Error("write budget exhausted");
}
// The server commits the user's decision first. Only the authenticated send
// transaction may redeem it, after repeating the live binding and policy checks.
export async function transitionApproval(db: PoolClient, s: Scope, f: Frame, consume: boolean) {
  if (f.decision === "pending") throw Error("missing decision");
  const r = await db.query(
    `UPDATE torchling_governance.runtime_write_approvals SET ${consume ? "consumed_at=clock_timestamp()" : "decision=$9,decided_by=$3,decided_at=clock_timestamp()"}
 WHERE ${prefix} AND approval_id=$7 AND request_digest=$8 AND expires_at>clock_timestamp() AND consumed_at IS NULL
 AND ${consume ? "decision=$9 AND decided_by=$3" : "decision='pending'"} AND ($9='deny' OR review<>'error')
 AND policy_epoch=coalesce((SELECT policy_epoch FROM torchling_governance.runtime_policy_head_v1 WHERE org=$1),'0')::numeric`,
    [...keys(s, f), f.approvalId, requestDigest(f), f.decision],
  );
  if (r.rowCount !== 1) throw Error("approval unavailable");
}
export async function saveWorktreeReceipt(
  db: PoolClient,
  s: Scope,
  run: string,
  command: string,
  fence: string,
  r: WorktreeReceipt,
) {
  const ids = [...tenantKeys(s), run, command, fence];
  const approved = await db.query<{ target_digest: string }>(
    `SELECT target_digest FROM torchling_governance.runtime_write_approvals
 WHERE ${prefix} AND decision='allow' AND consumed_at IS NOT NULL`,
    ids,
  );
  const targets = new Set(approved.rows.map((a) => a.target_digest));
  if (r.changedFiles.some((ref) => !targets.has(ref))) throw Error("unapproved delivery target");
  const args = [...ids, runtimeDigest(r)];
  await db.query(
    `INSERT INTO torchling_governance.runtime_worktree_receipts
 (org,space_id,user_id,run_id,command_id,fence,delivery_digest,base_commit,changed_files,patch_digest,verification,cleanup_ref)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING`,
    [...args, r.baseCommit, r.changedFiles, r.patchDigest, r.verification, r.cleanupRef],
  );
  if (
    (
      await db.query(
        `SELECT 1 FROM torchling_governance.runtime_worktree_receipts WHERE ${prefix} AND delivery_digest=$7`,
        args,
      )
    ).rowCount !== 1
  )
    throw Error("delivery conflict");
}
