import type { KeyObject } from "node:crypto";
import { createHash, verify } from "node:crypto";
import type { Pool } from "../../packages/db/src/database/client.js";

// Snapshot only the revocation and hold history. The caller supplies an independent,
// current checkpoint ID and a pinned public key before considering any service restart.
export async function recoveryLedger(pool: Pool) {
  const { rows } = await pool.query<{ kind: string; id: string; digest: string }>(`
    SELECT kind,id,encode(sha256(convert_to(document,'UTF8')),'hex') AS digest
    FROM (
      SELECT 'revoke' AS kind, event_id::text AS id,
        (to_jsonb(r)-'recorded_at' || jsonb_build_object('utc_us', (extract(epoch from recorded_at)*1000000)::bigint))::text AS document
        FROM torchling_governance.grant_revocations r
      UNION ALL SELECT 'hold',event_id::text,
        (to_jsonb(h)-'recorded_at' || jsonb_build_object('utc_us', (extract(epoch from recorded_at)*1000000)::bigint))::text
        FROM torchling_governance.hold_events h
    ) entries ORDER BY kind COLLATE "C", id COLLATE "C"`);
  return {
    events: rows.length,
    digest: createHash("sha256").update(JSON.stringify(rows)).digest("hex"),
  };
}
export async function verifyRecoveredLedger(
  pool: Pool,
  checkpoint: { payload: string; signature: Buffer },
  trustedKey: KeyObject,
  expected: { id: string; instance: string },
) {
  if (
    trustedKey.type !== "public" ||
    trustedKey.asymmetricKeyType !== "ed25519" ||
    !verify(null, Buffer.from(checkpoint.payload), trustedKey, checkpoint.signature)
  )
    return { verified: false, reason: "CHECKPOINT_SIGNATURE_INVALID" };
  const saved = JSON.parse(checkpoint.payload);
  if (saved.format !== 1 || saved.id !== expected.id || saved.instance !== expected.instance)
    return { verified: false, reason: "CHECKPOINT_SCOPE_MISMATCH" };
  const observed = await recoveryLedger(pool);
  if (observed.events !== saved.events || observed.digest !== saved.digest)
    return { verified: false, reason: "LEDGER_MISMATCH", ...observed };
  const state = await pool.query(`SELECT NOT EXISTS(
    SELECT 1 FROM torchling_governance.grant_revocations r FULL JOIN torchling_governance.project_grants g USING(grant_id)
    WHERE (r.event_id IS NOT NULL AND (g.status IS DISTINCT FROM 'revoked' OR g.revision IS DISTINCT FROM r.revision OR g.revocation_epoch IS DISTINCT FROM r.revocation_epoch))
       OR (g.status='revoked' AND r.event_id IS NULL)
  ) AS consistent`);
  return state.rows[0].consistent
    ? { verified: true, reason: "LEDGER_MATCH", ...observed }
    : { verified: false, reason: "REVOKED_STATE_MISMATCH", ...observed };
}
