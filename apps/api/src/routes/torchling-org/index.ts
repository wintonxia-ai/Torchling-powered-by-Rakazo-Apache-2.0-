import { phaseOneRuntime } from "@rakazo/adapters/stage-a";
import { ClientError } from "@rakazo/core";
import type { Pool, PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg } from "@rakazo/db";
import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import { clientErrorStatus } from "../../client-error-status.js";
import type { SessionFor } from "../torchling-customer/http.js";
import { body, internal, parse, reject } from "../torchling-customer/http.js";
import { nodeAddSchema, nodeAdjustSchema, nodeDeleteSchema } from "./departments.js";
import type { OrgStore } from "./store.js";
import { orgStore } from "./store.js";
import { studioRoutes } from "./studio.js";

const base = "/api/v1/torchling/org";
const uuid = z.uuid().transform((v) => v.toLowerCase());
const version = z.int().positive().max(2147483646);
const pathVersion = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .transform(Number)
  .pipe(version);
const prepare = z.strictObject({
  teamId: uuid,
  nextLeaderId: z
    .string()
    .min(1)
    .max(200)
    .refine((v) => v.trim() === v && !/[\0\p{Surrogate}]/u.test(v)),
  expectedRevision: version,
  expectedGrantRevision: version,
});
const confirm = z.strictObject({ confirmationId: uuid, confirm: z.literal(true) });
const entry = z.strictObject({ teamId: uuid, revision: pathVersion, grantRevision: pathVersion });

// Mirrors torchling-customer/http.ts respond(), with one extra stable code:
// NODE_NOT_EMPTY arrives as a CONFLICT-kind ClientError with its own code and
// actionable message, so the department dialog can tell why deletion failed.
async function respondOrg(c: Context, origin: string, run: () => Promise<object>) {
  c.header("Cache-Control", "no-store");
  try {
    const request = c.req.raw;
    const from = request.headers.get("origin");
    if ((from !== null || request.method === "POST") && from !== origin) reject("FORBIDDEN");
    if (new URL(request.url).search) reject("INVALID_REQUEST");
    return c.json(await run());
  } catch (error) {
    if (error instanceof ClientError) {
      return c.json({ code: error.code, error: error.message }, clientErrorStatus(error.kind));
    }
    // Database diagnostics can contain service or session parameters.
    const code = error instanceof Error && "code" in error ? String(error.code) : "";
    if (["55P03", "40001", "40P01", "23505"].includes(code))
      return c.json({ code: "CONFLICT", error: "状态已变化，请刷新后重试" }, 409);
    if (code === "P1103") return c.json({ code: "FORBIDDEN", error: "无权访问" }, 403);
    return c.json({ code: "CLOSED", error: "服务暂不可用" }, 503);
  }
}

export function orgRoutes(origin: string, sessionFor: SessionFor, store: OrgStore) {
  const api = new Hono();
  for (const view of ["tree", "design"] as const) {
    api.get(`${base}/${view}`, (c) =>
      respondOrg(c, origin, () =>
        internal(c.req.raw, sessionFor, (session) => store(session, { action: view })),
      ),
    );
  }
  api.post(`${base}/transfer/prepare`, (c) =>
    respondOrg(c, origin, () =>
      internal(c.req.raw, sessionFor, async (session) =>
        store(session, { action: "prepare", ...(await body(c.req.raw, prepare, 8192)) }),
      ),
    ),
  );
  api.post(`${base}/transfer/confirm`, (c) =>
    respondOrg(c, origin, () =>
      internal(c.req.raw, sessionFor, async (session) => {
        const { confirmationId } = await body(c.req.raw, confirm, 8192);
        return store(session, { action: "confirm", confirmationId });
      }),
    ),
  );
  api.post(`${base}/node-add`, (c) =>
    respondOrg(c, origin, () =>
      internal(c.req.raw, sessionFor, async (session) =>
        store(session, {
          action: "node-add",
          ...(await body(c.req.raw, nodeAddSchema, 8192)),
        }),
      ),
    ),
  );
  api.post(`${base}/node-adjust`, (c) =>
    respondOrg(c, origin, () =>
      internal(c.req.raw, sessionFor, async (session) =>
        store(session, {
          action: "node-adjust",
          ...(await body(c.req.raw, nodeAdjustSchema, 8192)),
        }),
      ),
    ),
  );
  api.post(`${base}/node-delete`, (c) =>
    respondOrg(c, origin, () =>
      internal(c.req.raw, sessionFor, async (session) =>
        store(session, {
          action: "node-delete",
          ...(await body(c.req.raw, nodeDeleteSchema, 8192)),
        }),
      ),
    ),
  );
  api.get(`${base}/teams/:teamId/leader/:revision/:grantRevision`, (c) =>
    respondOrg(c, origin, () =>
      internal(c.req.raw, sessionFor, (session) =>
        store(session, { action: "entry", ...parse(entry, c.req.param()) }),
      ),
    ),
  );
  return api;
}

export function mountTorchlingOrg(
  app: Hono,
  jobPool: Pool,
  origin: string,
  prisma: PrismaClient,
  sessionFor: SessionFor,
  evolutionDb?: PrismaClient,
  live?: { policies?: unknown; signal: AbortSignal; key: string },
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  const bindReview =
    live && evolutionDb
      ? phaseOneRuntime({
          pool: jobPool,
          org,
          signal: live.signal,
          key: live.key,
          policies: live.policies,
        })
      : undefined;
  app.route(
    "/",
    studioRoutes(new URL(origin).origin, sessionFor, prisma, org, evolutionDb, bindReview, jobPool),
  );
  app.route("/", orgRoutes(new URL(origin).origin, sessionFor, orgStore(prisma, org)));
}
