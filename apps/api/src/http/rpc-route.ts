import { getRouter, isProcedure, onError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { databaseOutage } from "@rakazo/db";
import { enrichLogContext } from "@rakazo/logging";
import type { Hono } from "hono";
import type { requestSessions } from "../auth/request-session.js";
import { isTrustedOrigin } from "../auth/trusted-origins.js";
import type { AppEnv } from "../env.js";
import type { createRouter } from "../router.js";
import { sessionDigest, takeTicket } from "../routes/torchling-work-binding/ticket.js";
import {
  DATABASE_RETRY_AFTER_SECONDS,
  handleRpcError,
  requestHitDatabaseOutage,
} from "../rpc-errors.js";
import { clientBuildMiddleware, readDeployedWebBuild } from "./client-build.js";
import { rpcBodyLimit } from "./request-body-limit.js";

/** `/rpc/*`: every procedure, with the signed-in member it acts as. */
export function mountRpcRoute(
  app: Hono,
  router: ReturnType<typeof createRouter>,
  requestSession: ReturnType<typeof requestSessions>["requestSession"],
  env: Pick<AppEnv, "minimumClientBuilds" | "maxUploadSizeBytes"> &
    Parameters<typeof isTrustedOrigin>[1],
) {
  const rpc = new RPCHandler(router, {
    clientInterceptors: [onError((error, { path, signal }) => handleRpcError(error, path, signal))],
  });
  app.use("/rpc/*", async (c, next) => {
    const procedure = c.req.path.slice("/rpc/".length);
    if (isProcedure(getRouter(router, procedure.split("/")))) {
      enrichLogContext({ "rpc.procedure": procedure });
    }
    await next();
  });
  app.use(
    "/rpc/*",
    clientBuildMiddleware({
      webBuild: readDeployedWebBuild(),
      minimums: env.minimumClientBuilds ?? {},
    }),
  );
  const limitRpcBody = rpcBodyLimit(env.maxUploadSizeBytes);
  app.use("/rpc/*", async (c, next) => {
    const ticket = takeTicket(c.req.raw, env.webOrigin);
    if (ticket === null) return c.json({ error: "Invalid work binding" }, 403);
    if (crossSiteCookieRequest(c.req.raw, env)) {
      return c.json({ error: "Request origin is not allowed." }, 403);
    }
    const session = await requestSession(c.req.raw);
    const actor = session?.actor ?? null;
    // A valid account without membership of the requested Space must not be
    // mistaken for an expired login. Never run the procedure with its home actor.
    if (
      !actor &&
      c.req.header("x-rakazo-space-id") &&
      (c.req.path.startsWith("/rpc/agentSkills/") ||
        c.req.path === "/rpc/bots/archive" ||
        c.req.path === "/rpc/bots/restore" ||
        /^\/rpc\/memory\/(create|update|remove|list|search|budget)$/.test(c.req.path)) &&
      (await requestSession(c.req.raw, true, null))?.actor
    )
      return c.json(
        {
          json: {
            defined: false,
            code: "FORBIDDEN",
            status: 403,
            message: "当前空间权限不允许此操作",
          },
        },
        403,
      );
    if (ticket && (!session?.sessionId || actor?.spaceId !== c.req.header("x-rakazo-space-id")))
      return c.json({ error: "Invalid work binding" }, 403);
    const tooLarge = await limitRpcBody(c, actor !== null);
    if (tooLarge) return tooLarge;
    if (actor) {
      enrichLogContext({ "user.id": actor.userId, "space.id": actor.spaceId });
    }
    const { matched, response } = await rpc.handle(c.req.raw, {
      prefix: "/rpc",
      context: {
        actor,
        workTicketDigest: ticket && session ? sessionDigest(ticket, session.sessionId) : undefined,
        sessionId: session?.sessionId,
        browserSessionCookie: c.req.header("authorization") ? undefined : c.req.header("cookie"),
        nativeSessionId:
          c.req.header("origin") === "rakazo://" &&
          c.req.header("authorization")?.startsWith("Bearer ")
            ? session?.sessionId
            : undefined,
        signal: c.req.raw.signal,
        // Same user in the same space, so leaving the space also ends a stream.
        // A database failure rejects this check; only a missing membership is unauthorized.
        stillAuthorized: async () => {
          const current = (await requestSession(c.req.raw, true))?.actor;
          return Boolean(
            actor && current?.userId === actor.userId && current.spaceId === actor.spaceId,
          );
        },
      },
    });
    if (!matched) return next();
    const reply = c.newResponse(response.body, response);
    if (requestHitDatabaseOutage())
      reply.headers.set("Retry-After", String(DATABASE_RETRY_AFTER_SECONDS));
    // A signed-in request that went through reached the database, so any outage is over.
    else if (actor && reply.status < 500) databaseOutage.succeeded();
    return reply;
  });
}

/**
 * SameSite=Lax still sends cookies on a form post from a sibling subdomain, and the RPC
 * handler reads form bodies as full input, so a cookie request must come from a trusted page.
 */
export function crossSiteCookieRequest(
  request: Request,
  env: Parameters<typeof isTrustedOrigin>[1],
): boolean {
  if (!request.headers.has("cookie")) return false;
  if (request.headers.get("authorization")?.startsWith("Bearer ")) return false;
  const origin = request.headers.get("origin");
  return origin !== null && !isTrustedOrigin(origin, env);
}
