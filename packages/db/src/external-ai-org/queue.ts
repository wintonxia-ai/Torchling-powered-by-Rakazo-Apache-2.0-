import type {
  ExternalJobPayload,
  ExternalRole,
  ExternalScope,
} from "@rakazo/contracts/external-ai-org";
import { ExternalError } from "@rakazo/contracts/external-ai-org";
import type { Pool, PoolClient } from "pg";

export { dedicatedProcedures } from "../stage-a/composition/bot-skills.js";

async function worker<T>(pool: Pool, org: string, fn: (db: PoolClient) => Promise<T>) {
  const db = await pool.connect();
  let broken = false;
  try {
    await db.query("BEGIN");
    await db.query("SET LOCAL ROLE rakazo_ext_callback_worker");
    await db.query("SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp");
    const checked = await db.query(
      `SELECT set_config('app.org_id',$1,true),set_config('app.rls_bypass','off',true)
    FROM pg_roles WHERE rolname=session_user AND NOT rolsuper AND NOT rolbypassrls AND NOT rolinherit
    AND NOT rolcreaterole AND NOT pg_has_role(session_user,'rakazo_app','MEMBER')
    AND NOT pg_has_role(session_user,'rakazo_external_public_gateway','MEMBER')
    AND current_user='rakazo_ext_callback_worker'`,
      [org],
    );
    if (!checked.rowCount) throw new ExternalError(503, "SERVICE_OFFLINE");
    const result = await fn(db);
    await db.query("COMMIT");
    return result;
  } catch (e) {
    try {
      await db.query("ROLLBACK");
    } catch {
      broken = true;
    }
    throw e;
  } finally {
    db.release(broken);
  }
}

export type LeasedJob = ExternalScope & {
  jobId: string;
  sessionId: string;
  projectId: string;
  schemeId: string | null;
  baseVersion: string;
  jobType: "simulation" | "pdf_parse";
  leaseToken: string;
  input: { role: ExternalRole; epoch: number; attachmentId: string | null };
  engine: { hosts: string[]; url: string } | null;
};
export function claimJob(pool: Pool, org: string) {
  return worker(pool, org, async (db) => {
    const row = (
      await db.query<Omit<LeasedJob, "engine">>(`WITH due AS (
   SELECT job_id FROM a_external_async_jobs WHERE status='queued'
    OR (status='running' AND worker_lease_until<=clock_timestamp())
   ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
   UPDATE a_external_async_jobs j SET status='running',lease_token=gen_random_uuid(),
    worker_lease_until=clock_timestamp()+interval '45 seconds'
   FROM due WHERE j.job_id=due.job_id RETURNING j.job_id AS "jobId",org_id AS "orgId",
    client_id AS "clientId",ext_tenant_id AS "extTenantId",ext_user_id AS "extUserId",
    session_id AS "sessionId",project_id AS "projectId",scheme_id AS "schemeId",base_version AS "baseVersion",
    job_type AS "jobType",lease_token AS "leaseToken",input_jsonb AS input`)
    ).rows[0];
    if (!row) return null;
    const engine = (await db.query("SELECT external_engine($1) AS engine", [row.jobId])).rows[0]
      ?.engine;
    return { ...row, engine } as LeasedJob;
  });
}
const active =
  "job_id=$1 AND lease_token=$2 AND status='running' AND worker_lease_until>clock_timestamp()";
export function renewJob(pool: Pool, j: LeasedJob) {
  return worker(
    pool,
    j.orgId,
    async (db) =>
      !!(
        await db.query(
          `UPDATE a_external_async_jobs
  SET worker_lease_until=clock_timestamp()+interval '45 seconds' WHERE ${active}`,
          [j.jobId, j.leaseToken],
        )
      ).rowCount,
  );
}

export function finishJob(
  pool: Pool,
  j: LeasedJob,
  result: ExternalJobPayload | { error: string },
) {
  const failed = "error" in result;
  return worker(
    pool,
    j.orgId,
    async (db) =>
      !!(
        await db.query(
          `UPDATE a_external_async_jobs
  SET status=$3,result_type=$4,payload_jsonb=$5,error_code=$6 WHERE ${active}`,
          [
            j.jobId,
            j.leaseToken,
            failed ? "failed" : "succeeded",
            failed ? null : j.jobType === "simulation" ? "structured_draft" : "document_chunks",
            failed ? null : result,
            failed ? result.error : null,
          ],
        )
      ).rowCount,
  );
}

export type Delivery = {
  seq: string;
  orgId: string;
  clientId: string;
  kind: "job_complete" | "decision_writeback" | "microgrid_deploy";
  key: string;
  version: string | null;
  url: string;
  payload: unknown;
  attempts: number;
  hosts: string[];
};
export type DeliveryResult = {
  status: "pending" | "dead_letter" | "conflict_412" | "succeeded";
  http: number | null;
  error: string | null;
  delay: number;
};
export function claimDelivery(pool: Pool, org: string) {
  return worker(pool, org, async (db) => {
    const row = (
      await db.query<Delivery & { exhausted: boolean }>(`WITH due AS (
   SELECT seq FROM a_external_callback_outbox WHERE status IN ('pending','delivering')
    AND next_retry_at<=clock_timestamp() ORDER BY next_retry_at,seq LIMIT 1 FOR UPDATE SKIP LOCKED)
   UPDATE a_external_callback_outbox o SET status=CASE WHEN attempts=8 THEN 'dead_letter' ELSE 'delivering' END,
    attempts=least(attempts+1,8),next_retry_at=clock_timestamp()+interval '60 seconds',
    last_error_code=CASE WHEN attempts=8 THEN 'LEASE_EXPIRED' END
   FROM due WHERE o.seq=due.seq RETURNING o.seq,org_id AS "orgId",client_id AS "clientId",kind,
    idempotency_key AS key,if_match_version AS version,target_url AS url,payload_jsonb AS payload,attempts,
    external_delivery_hosts(client_id) AS hosts,status='dead_letter' AS exhausted`)
    ).rows[0];
    return row ?? null;
  });
}
export function settleDelivery(pool: Pool, d: Delivery, r: DeliveryResult) {
  return worker(
    pool,
    d.orgId,
    async (db) =>
      !!(
        await db.query(
          `UPDATE a_external_callback_outbox
  SET status=$3,last_http_status=$4,last_error_code=$5,
   next_retry_at=clock_timestamp()+$6::int*interval '1 second',
   delivered_at=CASE WHEN $3='succeeded' THEN clock_timestamp() END
  WHERE seq=$1 AND attempts=$2 AND status='delivering'`,
          [d.seq, d.attempts, r.status, r.http, r.error, r.delay],
        )
      ).rowCount,
  );
}
