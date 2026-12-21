import type { Signer } from "@rakazo/adapters/external-ai-org";
import { allowedUrl, pinned, toolHeaders } from "@rakazo/adapters/external-ai-org";
import {
  ExternalError,
  filterConfidential,
  noPrecheckedDisclaimer,
  parsedDocument,
  simulationReport,
} from "@rakazo/contracts/external-ai-org";
import { abortableDelay } from "@rakazo/core";
import type { Pool, PoolClient } from "@rakazo/db";
import type { LeasedJob } from "@rakazo/db/external-ai-org";
import { claimJob, finishJob, renewJob } from "@rakazo/db/external-ai-org";

export async function executeJob(j: LeasedJob, signer: Signer, signal: AbortSignal, send = pinned) {
  if (!j.engine) throw new ExternalError(503, "SERVICE_OFFLINE");
  const url = allowedUrl(j.engine.url, j.engine.hosts);
  if (url.search) throw new ExternalError(403, "RESOURCE_OUT_OF_SCOPE");
  const headers = toolHeaders(
    { sub: j.extUserId, tenant: j.extTenantId, role: j.input.role, acl_epoch: j.input.epoch },
    signer,
    j.jobId,
  );
  const body = JSON.stringify({
    jobId: j.jobId,
    projectId: j.projectId,
    schemeId: j.schemeId,
    baseVersion: j.baseVersion,
    ...(j.jobType === "simulation" ? { steps: 35040 } : { attachmentId: j.input.attachmentId }),
  });
  const bytes = await send(
    url,
    AbortSignal.any([signal, AbortSignal.timeout(15 * 60_000)]),
    4 * 1024 * 1024,
    { ...headers, "Idempotency-Key": j.jobId },
    body,
  );
  signal.throwIfAborted();
  const data = filterConfidential(JSON.parse(bytes.toString("utf8")), j.input.role);
  const result =
    j.jobType === "simulation" ? simulationReport.safeParse(data) : parsedDocument.safeParse(data);
  if (
    !result.success ||
    !noPrecheckedDisclaimer(result.data) ||
    ("attachmentId" in result.data && result.data.attachmentId !== j.input.attachmentId)
  )
    throw new ExternalError(502, "SCHEMA_VALIDATION_FAILED");
  return result.data;
}

export async function runExternalJobs(
  pool: Pool,
  org: string,
  signer: Signer,
  stop: AbortSignal,
  warn: () => void,
  execute = executeJob,
) {
  while (!stop.aborted) {
    let listener: PoolClient | undefined;
    const disconnected = new AbortController();
    let running: { id: string; controller: AbortController } | undefined;
    const lost = () => {
      disconnected.abort();
      running?.controller.abort();
    };
    const cancel = ({ channel, payload }: { channel: string; payload?: string }) => {
      if (channel === "a_ext_job_cancel" && running && payload === running.id)
        running.controller.abort();
    };
    try {
      listener = await pool.connect();
      listener.on("error", lost);
      listener.on("end", lost);
      listener.on("notification", cancel);
      await listener.query("LISTEN a_ext_job_cancel");
      const signal = AbortSignal.any([stop, disconnected.signal]);
      while (!signal.aborted) {
        const job = await claimJob(pool, org);
        if (!job) {
          await abortableDelay(1000, signal);
          continue;
        }
        const controller = new AbortController();
        running = { id: job.jobId, controller };
        const current = AbortSignal.any([signal, controller.signal]);
        // Recheck after registering to close the claim / NOTIFY race.
        if (!(await renewJob(pool, job)) || current.aborted) {
          running = undefined;
          continue;
        }
        const heartbeat = (async () => {
          while (!current.aborted) {
            await abortableDelay(10_000, current);
            if (!current.aborted && !(await renewJob(pool, job))) controller.abort();
          }
        })().catch(() => {
          controller.abort();
          warn();
        });
        try {
          const result = await execute(job, signer, current).catch((e: unknown) => ({
            error: e instanceof ExternalError ? e.code : "ENGINE_FAILED",
          }));
          if (!current.aborted) await finishJob(pool, job, result);
        } finally {
          controller.abort();
          await heartbeat;
          running = undefined;
        }
      }
    } catch {
      if (!stop.aborted) warn();
    } finally {
      listener?.removeListener("notification", cancel);
      listener?.removeListener("error", lost);
      listener?.removeListener("end", lost);
      listener?.release(true);
    }
    await abortableDelay(2500, stop);
  }
}
