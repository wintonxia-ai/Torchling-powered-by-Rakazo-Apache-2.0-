import { randomUUID } from "node:crypto";
import {
  authorizePage,
  cancelJobBody,
  draftScopes,
  ExternalError,
  submitExternalJob,
} from "@rakazo/contracts/external-ai-org";
import type { Pool } from "@rakazo/db";
import { cancelJob, createJob, getJob } from "@rakazo/db/external-ai-org";
import type { Hono } from "hono";
import { z } from "zod";
import type { GatewayEnv } from "./auth.js";
import { jsonBody, requireScope } from "./auth.js";

function validId(id: string) {
  if (!z.uuid().safeParse(id).success) throw new ExternalError(404, "JOB_NOT_FOUND");
  return id;
}
export function mountJobs(api: Hono<GatewayEnv>, pool: Pool) {
  api.post("/jobs", async (c) => {
    const a = c.get("access"),
      { claims } = a;
    if (claims.role === "enterprise_readonly") throw new ExternalError(403, "READ_ONLY");
    const body = await jsonBody(c.req.raw, submitExternalJob);
    authorizePage(claims, body.pageContext);
    if (body.jobType === "simulation") requireScope(claims, draftScopes["nx.simulation_report.v1"]);
    if (
      claims.role === "station_ops_admin" ||
      !claims.allowed_objects.projectIds?.includes(body.projectId) ||
      (body.schemeId && !claims.allowed_objects.schemeIds?.includes(body.schemeId)) ||
      (body.jobType === "pdf_parse" &&
        !claims.allowed_objects.resourceIds?.includes(body.attachmentId)) ||
      (body.pageContext?.projectId && body.pageContext.projectId !== body.projectId) ||
      (body.pageContext?.schemeId && body.pageContext.schemeId !== body.schemeId) ||
      (body.pageContext?.resourceVersion && body.pageContext.resourceVersion !== body.baseVersion)
    )
      throw new ExternalError(403, "RESOURCE_OUT_OF_SCOPE");
    const key = c.req.header("Idempotency-Key");
    if (
      key !== undefined &&
      (!z.uuid().safeParse(key).success || (body.requestId && body.requestId !== key))
    )
      throw new ExternalError(400, "INVALID_IDEMPOTENCY_KEY");
    return c.json(await createJob(pool, a, body, key ?? body.requestId ?? randomUUID()), 202);
  });
  api.get("/jobs/:jobId", async (c) => {
    const result = await getJob(pool, c.get("access"), validId(c.req.param("jobId")));
    if (!result) throw new ExternalError(404, "JOB_NOT_FOUND");
    return c.json(result);
  });
  api.post("/jobs/:jobId/cancel", async (c) => {
    const a = c.get("access");
    if (a.claims.role === "enterprise_readonly") throw new ExternalError(403, "READ_ONLY");
    await jsonBody(c.req.raw, cancelJobBody, true);
    const result = await cancelJob(pool, a, validId(c.req.param("jobId")));
    if (!result) throw new ExternalError(404, "JOB_NOT_FOUND");
    return c.json(result);
  });
}
