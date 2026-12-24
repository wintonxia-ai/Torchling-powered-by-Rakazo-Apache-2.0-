import type {
  ExternalClient,
  InboundEvent,
  SubmitExternalJob,
} from "@rakazo/contracts/external-ai-org";
import {
  cancelJobResult,
  ExternalError,
  jobAccepted,
  jobState,
  publicNotice,
} from "@rakazo/contracts/external-ai-org";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { live } from "./sessions.js";
import type { Access } from "./transactions.js";
import { loadClient, recheck, scoped, tuple } from "./transactions.js";

const https = z.url({ protocol: /^https$/ }).refine((v) => {
  const u = new URL(v);
  return !u.username && !u.password && !u.search && !u.port && !u.hash;
});
const registration = z.object({
  callback_base: https,
  allowed_callback_hosts: z.array(z.hostname()),
  allowed_tool_hosts: z.array(z.hostname()),
  engine: z.object({ endpointUrl: https, allowedRoles: z.array(z.string()) }),
});
export async function createJob(pool: Pool, a: Access, body: SubmitExternalJob, requestId: string) {
  return scoped(pool, a.scope, async (db) => {
    await recheck(db, a);
    await live(db, a, body.sessionId);
    const config = await db.query(
      `SELECT callback_base,allowed_callback_hosts,allowed_tool_hosts,job_endpoints->$1::text AS engine
   FROM a_external_service_clients`,
      [body.jobType],
    );
    const cfg = registration.parse(config.rows[0]);
    if (
      !cfg.engine.allowedRoles.includes(a.claims.role) ||
      !cfg.allowed_callback_hosts.includes(new URL(cfg.callback_base).hostname) ||
      !cfg.allowed_tool_hosts.includes(new URL(cfg.engine.endpointUrl).hostname)
    )
      throw new ExternalError(503, "SERVICE_OFFLINE");
    // Retain only authorised pointers, never the bearer token, attachment URLs or conversation.
    const input = {
      role: a.claims.role,
      epoch: a.claims.acl_epoch,
      attachmentId: body.jobType === "pdf_parse" ? body.attachmentId : null,
    };
    const args = [
      ...tuple(a.scope),
      body.sessionId,
      body.projectId,
      body.schemeId ?? null,
      body.jobType,
      body.jobType === "simulation" ? 90 : 60,
      body.baseVersion,
      requestId,
      input,
    ];
    const projection = `job_id AS "jobId",'queued' AS status,estimated_sec AS "estimatedSec",
   session_id AS "sessionId",project_id AS "targetResourceId",base_version AS "baseVersion"`;
    const inserted = await db.query(
      `INSERT INTO a_external_async_jobs(org_id,client_id,ext_tenant_id,ext_user_id,
   session_id,project_id,scheme_id,job_type,estimated_sec,base_version,request_id,input_jsonb)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
   ON CONFLICT(request_id) DO NOTHING RETURNING ${projection}`,
      args,
    );
    const receipt =
      inserted.rows[0] ??
      (
        await db.query(
          `SELECT ${projection} FROM a_external_async_jobs
   WHERE request_id=$1 AND session_id=$2 AND project_id=$3 AND scheme_id IS NOT DISTINCT FROM $4
   AND job_type=$5 AND base_version=$6 AND input_jsonb=$7`,
          [
            requestId,
            body.sessionId,
            body.projectId,
            body.schemeId ?? null,
            body.jobType,
            body.baseVersion,
            input,
          ],
        )
      ).rows[0];
    if (!receipt) throw new ExternalError(409, "IDEMPOTENCY_CONFLICT");
    return jobAccepted.parse(receipt);
  });
}
export async function getJob(pool: Pool, a: Access, id: string) {
  return scoped(pool, a.scope, async (db) => {
    await recheck(db, a);
    const row = (
      await db.query(
        `SELECT job_id AS "jobId",status,estimated_sec AS "estimatedSec",
   CASE status WHEN 'succeeded' THEN 100 WHEN 'running' THEN 1 ELSE 0 END AS "progressPercent",
   error_code AS error FROM a_external_async_jobs WHERE job_id=$1`,
        [id],
      )
    ).rows[0];
    return row ? jobState.parse(row) : null;
  });
}
export async function cancelJob(pool: Pool, a: Access, id: string) {
  return scoped(pool, a.scope, async (db) => {
    await recheck(db, a);
    // The terminal trigger atomically writes the receipt and notifies a_ext_job_cancel.
    const updated = await db.query(
      `UPDATE a_external_async_jobs SET status='canceled'
   WHERE job_id=$1 AND status IN ('queued','running') RETURNING status`,
      [id],
    );
    const row =
      updated.rows[0] ??
      (await db.query("SELECT status FROM a_external_async_jobs WHERE job_id=$1", [id])).rows[0];
    return row
      ? cancelJobResult.parse({ jobId: id, status: row.status, canceled: !!updated.rowCount })
      : null;
  });
}

export type ReviewDispatch = (
  db: PoolClient,
  receipt: { dispatchId: string; targetBotId: string; eventId: string },
) => Promise<void>;
export async function receiveEvent(
  pool: Pool,
  orgId: string,
  keyId: string,
  event: InboundEvent,
  verify: (client: ExternalClient) => void,
  dispatch?: ReviewDispatch,
  configuredClientId?: string,
) {
  const { eventId, eventType, extTenantId, extUserId, resourceId, resourceVersion, payload } =
    event;
  return scoped(pool, { orgId, clientId: keyId, extTenantId, extUserId }, async (db) => {
    const clientId =
      configuredClientId ??
      (await db.query("SELECT external_event_client($1) AS id", [keyId])).rows[0]?.id;
    if (!clientId) throw new ExternalError(401, "INVALID_SIGNATURE");
    await db.query("SELECT set_config('app.ext_client_id',$1,true)", [clientId]);
    const client = await loadClient(db, true);
    if (client.clientId !== clientId || (!configuredClientId && client.keyId !== keyId))
      throw new ExternalError(401, "INVALID_SIGNATURE");
    verify(client);
    if (client.status !== "published")
      throw new ExternalError(503, "SERVICE_OFFLINE", publicNotice(client.offlineNotice));
    const prior = (
      await db.query(
        `SELECT dispatch_run_id AS id, payload_jsonb-'jti'=($2::jsonb-'jti') AS same
    FROM a_external_inbound_events WHERE event_id=$1`,
        [eventId, event],
      )
    ).rows[0];
    if (prior) {
      if (!prior.same) throw new ExternalError(409, "IDEMPOTENCY_CONFLICT");
      return { dispatchId: String(prior.id), deduplicated: true };
    }
    const targetBotId = (
      await db.query("SELECT review_routes->>$1::text AS bot FROM a_external_service_clients", [
        eventType,
      ])
    ).rows[0]?.bot;
    if (!targetBotId) throw new ExternalError(503, "REVIEW_ROUTE_UNAVAILABLE");
    const row = (
      await db.query(
        `INSERT INTO a_external_inbound_events
   (org_id,client_id,event_id,jti,event_type,ext_tenant_id,ext_user_id,resource_id,resource_version,lead_id,project_id,target_bot_id,payload_jsonb,status)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT DO NOTHING RETURNING dispatch_run_id AS id`,
        [
          orgId,
          clientId,
          eventId,
          event.jti ?? eventId,
          eventType,
          extTenantId,
          extUserId,
          resourceId,
          resourceVersion,
          payload.leadId ?? null,
          payload.projectId ?? null,
          targetBotId,
          event,
          dispatch ? "dispatched" : "queued",
        ],
      )
    ).rows[0];
    if (!row) throw new ExternalError(401, "REPLAY_DETECTED");
    const dispatchId = String(row.id);
    await dispatch?.(db, { dispatchId, targetBotId, eventId });
    return { dispatchId, deduplicated: false };
  });
}
