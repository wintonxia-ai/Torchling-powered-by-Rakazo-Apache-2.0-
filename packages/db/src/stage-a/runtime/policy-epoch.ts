import type { PolicyHead, Scope } from "@rakazo/contracts/stage-a";
import { RevisionSchema } from "@rakazo/contracts/stage-a";
import type { PoolClient } from "pg";
import { tenantKeys } from "./profiles.js";

// No TTL cache. Read under the caller's existing tenant transaction. A missing
// head for a new tenant is zero, a missing view or an unbound session is fatal.
export async function readPolicyEpoch(db: PoolClient, s: Scope) {
  const result = await db.query(
    `SELECT coalesce((SELECT policy_epoch FROM torchling_governance.runtime_policy_head_v1 WHERE org=$1),'0') AS epoch
 WHERE current_setting('app.org_id',true)=$1 AND current_setting('app.space_id',true)=$2
 AND current_setting('app.user_id',true)=$3 AND current_setting('app.rls_bypass',true)='off'`,
    tenantKeys(s),
  );
  return RevisionSchema.parse(result.rows[0]?.epoch);
}
export function assertPolicyHead(expected: PolicyHead | undefined, actual: PolicyHead) {
  if (
    !expected ||
    expected.policyEpoch !== actual.policyEpoch ||
    expected.policyDigest !== actual.policyDigest
  )
    throw Error("runtime policy changed");
}
