import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { Pool, PrismaClient } from "@rakazo/db";
import {
  companyWorkspaceOrg,
  contentEncryptionOf,
  currentDbContext,
  runAsTenant,
} from "@rakazo/db";
import type { Handler, Context as HttpContext } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import {
  quickAction,
  quickInput,
  quickUpdate,
} from "../../../../../packages/contracts/src/stage-a/quick-work.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import { WaveError } from "../../torchling/wave5/group-intake-bridge.js";
import type { WorkTransactionMode } from "../../torchling/wave5/pool-role.js";
import { requireSealPool, workTransaction } from "../../torchling/wave5/pool-role.js";
import { registerWave5Host, wave5BHosts, wave5Execution } from "../../torchling/wave5/routes-p1.js";
import { mountTorchlingGoals } from "../torchling-goals/index.js";
import { botWorkDeliveryEnabled } from "../torchling-work-binding/switch.js";
import { authorize, authorizeReadOnly, options, wavePool } from "./access.js";
import type { BotSubmission, RunGrant } from "./bot-delivery.js";
import { bindRun, botSubmission, runGrant } from "./bot-delivery.js";
import { changeOrder } from "./changes.js";
import { contractInput, contractReview } from "./contract-review.js";
import { createOrder, orderCreate, orderPreview, prepare } from "./creation.js";
import { createDelegationInput, createWorkDelegation, recordDenial } from "./delegations.js";
import type { OrderEngine } from "./dispatch.js";
import { dispatchInput, prepareDispatch } from "./dispatch.js";
import type { Context, Identity } from "./model.js";
import {
  check,
  create,
  pagination,
  parse,
  preview,
  review,
  setReviewer,
  source,
  submit,
  uuid,
  WorkError,
} from "./model.js";
import { mountNativeTools } from "./native-tools.js";
import { mountProjectTools } from "./project-tools.js";
import {
  changeQuick,
  convertQuick,
  deleteQuick,
  quickCreate,
  quickOptions,
  quickRows,
  updateQuick,
} from "./quick-work.js";
import { detail, list } from "./reads.js";

const quickDeleteBody = z.strictObject({
  spaceId: z.string().trim().min(1).max(160).optional(),
});

type Operation = (ctx: Context) => Promise<unknown>;

// group_readable_messages rechecks membership with FOR SHARE. Only these
// projections need row locks, even when the overview returns no records.
function workReadMode(c: HttpContext): WorkTransactionMode {
  const path = c.req.path;
  if (
    path === "/api/torchling/work-overview" ||
    /^\/api\/torchling\/work\/[0-9a-f-]{36}$/i.test(path) ||
    (path === "/api/torchling/work-cards" && c.req.query("hostKind") === "managed_group")
  )
    return "locking-read";
  return /^\/api\/torchling\/(work-cards|work(?:\/?|\/[0-9a-f-]{36}\/.*))$/i.test(path)
    ? "read-only"
    : "default";
}

async function transact<T>(
  pool: Pool,
  prisma: PrismaClient,
  identity: Identity,
  work: (ctx: Context) => Promise<T>,
  mode: WorkTransactionMode = "default",
) {
  try {
    return await workTransaction(
      pool,
      async (tx) => {
        const ctx = await (wavePool(pool) ? authorizeReadOnly : authorize)(
          tx,
          identity,
          contentEncryptionOf(prisma)?.ring,
        );
        return work(ctx);
      },
      mode,
    );
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error.code === "40001" || error.code === "40P01" || error.code === "55P03")
    ) {
      throw new WorkError(409);
    }
    // require_work_binding() refuses a Bot delivery whose ticket, run or batch
    // does not match the local proof. The caller can retry after re-reading.
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === "42501" &&
      error.message.includes("Missing current work binding")
    ) {
      throw new WorkError(409);
    }
    if (error instanceof Error && "code" in error) {
      if (error.code === "42501") throw new WorkError(403);
      if (["23503", "23505", "23514"].includes(String(error.code))) throw new WorkError(409);
    }
    throw error;
  }
}

function caller(): Identity {
  const org = companyWorkspaceOrg();
  const tenant = currentDbContext();
  check(org && tenant?.kind === "tenant", 403);
  return { org, spaceId: tenant.spaceId, userId: tenant.userId };
}

// Trusted server integrations only. No request can choose a Bot or a tenant.
// The master switch is checked before the pool is touched, so a default-off
// deployment never connects, queries or writes for either entry.
export async function authorizeTorchlingWorkRun(pool: Pool, prisma: PrismaClient, input: RunGrant) {
  check(botWorkDeliveryEnabled(), 403);
  const data = parse(runGrant, input);
  return transact(pool, prisma, caller(), (ctx) => bindRun(ctx, data));
}

export async function submitTorchlingBotDelivery(
  pool: Pool,
  prisma: PrismaClient,
  input: BotSubmission,
) {
  check(botWorkDeliveryEnabled(), 403);
  const data = parse(botSubmission, input);
  return transact(pool, prisma, caller(), (ctx) =>
    changeOrder(ctx, data.workId, { kind: "submitBot", data }),
  );
}

async function readJson(c: HttpContext): Promise<unknown> {
  try {
    return await c.req.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw new WorkError(400);
    throw error;
  }
}

function query(c: HttpContext) {
  const params = new URL(c.req.url).searchParams;
  const result = Object.fromEntries(params);
  check(Object.keys(result).length === params.size, 400);
  return result;
}

function workHandler(
  org: string,
  pool: Pool,
  origin: string,
  prisma: PrismaClient,
  sessionFor: (request: Request) => Promise<{ actor: Actor } | null>,
  authenticated?: (request: Request) => Promise<boolean>,
  changed?: (spaceId: string) => void,
) {
  const webOrigin = new URL(origin).origin;
  const handle =
    (operation: (c: HttpContext, body: unknown) => Operation, connectionPool = pool): Handler =>
    async (c) => {
      c.header("Cache-Control", "no-store");
      try {
        check(!c.req.header("x-api-key") && !c.req.header("x-bot-token"), 403);
        const session = await sessionFor(c.req.raw);
        if (!session && authenticated && (await authenticated(c.req.raw))) throw new WorkError(403);
        check(session, 401);
        const { spaceId, userId } = session.actor;
        const space = c.req.header("x-rakazo-space-id");
        check(space === undefined || space === spaceId, 403);
        let body: unknown;
        const write =
          c.req.method === "POST" || c.req.method === "PATCH" || c.req.method === "DELETE";
        if (write) {
          if (c.req.header("origin") !== webOrigin) throw new WorkError(403, true);
          const contentType = c.req.header("content-type")?.split(";")[0]?.trim();
          const scheduleIdDelete =
            c.req.method === "DELETE" &&
            /^\/api\/(?:v1\/)?torchling\/schedule\/events\/[^/]+$/i.test(c.req.path);
          if (scheduleIdDelete) {
            if (contentType && contentType !== "application/json") throw new WorkError(403, true);
            check(!new URL(c.req.url).search, 400);
            const rawText = await c.req.text();
            if (rawText.trim()) {
              if (contentType !== "application/json") throw new WorkError(403, true);
              try {
                body = JSON.parse(rawText);
              } catch (error) {
                if (error instanceof SyntaxError) throw new WorkError(400);
                throw error;
              }
            }
          } else {
            if (contentType !== "application/json") throw new WorkError(403, true);
            check(!new URL(c.req.url).search, 400);
            body = await readJson(c);
          }
          if (wavePool(pool)) {
            check(space && space === spaceId && !space.includes(","), 403);
            if (body && typeof body === "object" && "spaceId" in body)
              check(body.spaceId === spaceId, 403);
          }
        }
        const op = operation(c, body);
        const sessionId =
          "sessionId" in session && typeof session.sessionId === "string"
            ? session.sessionId
            : null;
        const transactAgain = <T>(fn: (fresh: Context) => Promise<T>) =>
          transact(connectionPool, prisma, { org, spaceId, userId }, (fresh) =>
            fn({ ...fresh, sessionId }),
          );
        const run = (ctx: Context) => op(Object.assign(ctx, { sessionId, transactAgain }));
        const result = await runAsTenant(session.actor, async () => {
          const mode = wavePool(pool) && !write ? workReadMode(c) : "default";
          const ready = await transact(
            connectionPool,
            prisma,
            { org, spaceId, userId },
            run,
            mode,
          ).catch(async (error) => {
            if (error instanceof ClientError && c.req.path.endsWith("/delegations")) {
              const workId = uuid.safeParse(c.req.param("workId"));
              if (workId.success)
                await transact(pool, prisma, { org, spaceId, userId }, (ctx) =>
                  recordDenial(ctx, workId.data, error.code ?? error.kind),
                );
            }
            throw error;
          });
          return typeof ready === "function" ? ready() : ready;
        });
        if (write && !c.req.path.endsWith("/preview")) changed?.(spaceId);
        return c.json(result);
      } catch (error) {
        if (error instanceof WaveError)
          return c.json(
            { ok: false, code: error.code, error: error.message, ...error.details },
            error.status,
          );
        if (error instanceof WorkError)
          return c.json(
            { ...(wavePool(pool) ? { ok: false } : {}), error: error.message, code: error.code },
            error.status,
          );
        if (error instanceof ClientError)
          return c.json(
            { error: error.message, code: error.code },
            error.kind === "FORBIDDEN" ? 403 : error.code === "REVIEW_UNAVAILABLE" ? 503 : 409,
          );
        throw error;
      }
    };
  return handle;
}

export function mountDefaultGoals(
  app: Hono,
  pool: Pool,
  origin: string,
  prisma: PrismaClient,
  sessionFor: (request: Request) => Promise<{ actor: Actor } | null>,
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  mountTorchlingGoals(app, workHandler(org, pool, origin, prisma, sessionFor), "personal");
}

export function mountTorchlingWork(
  app: Hono,
  pool: Pool,
  origin: string,
  prisma: PrismaClient,
  sessionFor: (request: Request) => Promise<{ actor: Actor } | null>,
  authenticated?: (request: Request) => Promise<boolean>,
  changed?: (spaceId: string) => void,
  engine?: OrderEngine,
  sealPool?: Pool,
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  if (sealPool) requireSealPool(sealPool);
  if (wavePool(pool)) {
    mountProjectTools(app, org, pool, prisma, changed);
    mountNativeTools(
      app,
      org,
      prisma,
      (actor, operation, mode) => transact(pool, prisma, actor, operation, mode),
      changed,
      pool,
      sealPool
        ? (actor, operation, mode) => transact(sealPool, prisma, actor, operation, mode)
        : undefined,
    );
  }
  const api = new Hono();
  api.use("*", requestBodyLimit(64 * 1024));
  const handle = workHandler(org, pool, origin, prisma, sessionFor, authenticated, changed);
  api.get(
    "/options",
    handle((c) => {
      const params = query(c);
      const pair = Object.keys(params).length === 0 ? null : parse(source, params);
      return (ctx) => options(ctx, pair);
    }),
  );
  api.get(
    "/quick/options",
    handle(() => quickOptions),
  );
  api.post(
    "/quick",
    handle((c, b) => async (ctx) => {
      const result = await quickCreate(ctx, parse(quickInput, b));
      if (!result.replayed) c.status(201);
      return result;
    }),
  );
  api.get(
    "/quick/:id",
    handle((c) => async (ctx) => {
      const [item] = await quickRows(ctx, parse(uuid, c.req.param("id")));
      check(item, 404);
      return { ok: true, item };
    }),
  );
  api.patch(
    "/quick/:id",
    handle(
      (c, b) => (ctx) => updateQuick(ctx, parse(uuid, c.req.param("id")), parse(quickUpdate, b)),
    ),
  );
  api.delete(
    "/quick/:id",
    handle((c, b) => (ctx) => {
      const body = parse(quickDeleteBody, b);
      if (body.spaceId !== undefined) check(body.spaceId === ctx.spaceId, 403);
      return deleteQuick(ctx, parse(uuid, c.req.param("id")));
    }),
  );
  api.post(
    "/quick/:id/state",
    handle(
      (c, b) => (ctx) =>
        changeQuick(ctx, parse(uuid, c.req.param("id")), parse(quickAction, b).action),
    ),
  );
  api.post(
    "/quick/:id/convert",
    handle(
      (c, b) => (ctx) => convertQuick(ctx, parse(uuid, c.req.param("id")), parse(orderCreate, b)),
    ),
  );
  api.post(
    "/contract-review",
    handle((_, body) => {
      const data = parse(contractInput, body);
      return (ctx) => contractReview(ctx, data);
    }),
  );
  api.post(
    "/preview",
    handle((_, body) => {
      const data = wavePool(pool) ? parse(orderPreview, body) : parse(preview, body);
      return (ctx) => prepare(ctx, data);
    }),
  );
  api.post(
    "/",
    handle((_, body) => {
      const data = wavePool(pool) ? parse(orderCreate, body) : parse(create, body);
      return (ctx) => createOrder(ctx, data);
    }),
  );
  api.get(
    "/",
    handle((c) => {
      const page = parse(pagination, query(c));
      return (ctx) => list(ctx, page);
    }),
  );
  api.get(
    "/:workId",
    handle((c) => {
      const id = parse(uuid, c.req.param("workId"));
      check(!new URL(c.req.url).search, 400);
      return (ctx) =>
        detail(
          ctx,
          id,
          !!engine,
          async (dispatch, slot) =>
            !!(await wave5Execution(app)?.(c.req.raw, ctx, id, dispatch, slot)),
          wave5BHosts.has(app),
        );
    }),
  );
  if (engine)
    api.post(
      "/:workId/dispatch",
      handle((c, body) => {
        const id = parse(uuid, c.req.param("workId")),
          input = parse(dispatchInput, body);
        return (ctx) =>
          prepareDispatch(ctx, id, input, engine, prisma, c.req.raw.signal, (fn) =>
            transact(pool, prisma, { org: ctx.org, spaceId: ctx.spaceId, userId: ctx.userId }, fn),
          );
      }),
    );
  if (engine)
    api.post(
      "/:workId/delegations",
      handle((c, body) => {
        const id = parse(uuid, c.req.param("workId")),
          input = parse(createDelegationInput, body);
        return (ctx) =>
          createWorkDelegation(ctx, input, {
            engine,
            prisma,
            id,
            internal: true,
            signal: c.req.raw.signal,
            record: (fn) =>
              transact(
                pool,
                prisma,
                { org: ctx.org, spaceId: ctx.spaceId, userId: ctx.userId },
                fn,
              ),
          });
      }),
    );
  api.post(
    "/:workId/submit",
    handle((c, body) => {
      const id = parse(uuid, c.req.param("workId"));
      if (
        !body ||
        typeof body !== "object" ||
        !("evidence" in body) ||
        typeof body.evidence !== "string" ||
        !body.evidence.trim()
      )
        throw new WorkError(400, false, "evidence");
      const data = parse(submit, body);
      return (ctx) => changeOrder(ctx, id, { kind: "submit", data });
    }),
  );
  api.post(
    "/:workId/reviewer",
    handle((c, body) => {
      const id = parse(uuid, c.req.param("workId"));
      const data = parse(setReviewer, body);
      return (ctx) => changeOrder(ctx, id, { kind: "setReviewer", data });
    }),
  );
  api.post(
    "/:workId/review",
    handle((c, body) => {
      const id = parse(uuid, c.req.param("workId"));
      const data = parse(review, body);
      return (ctx) => changeOrder(ctx, id, { kind: "review", data });
    }),
  );
  registerWave5Host(app, pool, handle, sealPool);
  mountTorchlingGoals(app, handle);
  app.route("/api/torchling/work", api);
}
