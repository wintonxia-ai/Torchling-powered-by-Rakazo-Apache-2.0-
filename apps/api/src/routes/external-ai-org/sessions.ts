import { clientVerification } from "@rakazo/adapters/external-ai-org";
import {
  authorizePage,
  confirmExternal,
  createExternalSession,
  ExternalError,
  externalId,
  externalMessage,
  filterConfidential,
  publicNotice,
} from "@rakazo/contracts/external-ai-org";
import type { ReviewDispatch } from "@rakazo/db/external-ai-org";
import { confirmSession, sessionFor, sessionState } from "@rakazo/db/external-ai-org";
import { Hono } from "hono";
import { z } from "zod";
import { revoke } from "./acl.js";
import type { GatewayEnv } from "./auth.js";
import { authenticate, jsonBody } from "./auth.js";
import { mountInbound } from "./events-inbound.js";
import { mountJobs } from "./jobs.js";
import { offlineResponse } from "./offline.js";
import type { Gateway } from "./stream.js";
import { messages } from "./stream.js";

function sessionId(id: string) {
  if (!z.uuid().safeParse(id).success) throw new ExternalError(404, "SESSION_NOT_FOUND");
  return id;
}
export function externalRoutes(org: string, g: Gateway, dispatch?: ReviewDispatch) {
  const api = new Hono<GatewayEnv>();
  const verification = g.verification ?? clientVerification();
  api.onError((error, c) => {
    if (!(error instanceof ExternalError)) return c.json({ code: "SERVICE_UNAVAILABLE" }, 503);
    if (error.status === 503 && error.code === "SERVICE_OFFLINE")
      return offlineResponse(error.offlineNotice);
    return c.json({ code: error.code }, error.status);
  });
  mountInbound(api, org, g.pool, verification, dispatch);
  api.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.set("access", await authenticate(c.req.raw, org, g.pool, verification, g.price));
    return next();
  });
  mountJobs(api, g.pool);
  api.get("/health", (c) => {
    const { client } = c.get("access");
    const offline = client.status !== "published" || client.quotaExhausted;
    const detail =
      client.status !== "published"
        ? publicNotice(client.offlineNotice)
        : client.quotaExhausted
          ? publicNotice(undefined, "quota_exhausted")
          : client.offlineNotice
            ? publicNotice(client.offlineNotice)
            : undefined;
    return c.json({
      status: offline ? "offline" : client.canaryPercent < 100 ? "degraded" : "online",
      publishedEdition: String(client.edition ?? ""),
      canaryEnabled: client.canaryPercent > 0 && client.canaryPercent < 100,
      offlineNotice: detail?.displayMessage ?? null,
      offlineNoticeDetail: detail,
      contractVersion: "1.1",
      clientId: client.clientId,
      activeKids: verification.kids(client),
    });
  });
  api.post("/acl/revoke", async (c) =>
    c.json(await revoke(c.req.raw, c.get("access"), g.pool, g.signals)),
  );
  api.post("/sessions", async (c) => {
    const a = c.get("access"),
      body = await jsonBody(c.req.raw, createExternalSession);
    authorizePage(a.claims, body.pageContext);
    const s = await sessionFor(g.pool, a, body.businessRef);
    if (!s) throw new ExternalError(503, "SERVICE_OFFLINE");
    return c.json({
      sessionId: s.sessionId,
      workflowEdition: s.workflowEdition,
      currentNode: s.currentNode,
      state: s.state,
      version: s.version,
    });
  });
  api.get("/sessions/:sessionId/state", async (c) => {
    const a = c.get("access"),
      s = await sessionState(g.pool, a, sessionId(c.req.param("sessionId")));
    const {
      sessionId: id,
      currentNode,
      workflowEdition,
      version,
      state,
      companionCard,
      pendingConfirm,
    } = s;
    return c.json({
      sessionId: id,
      currentNode,
      workflowEdition,
      version,
      state,
      companionCard: filterConfidential(companionCard, a.claims.role),
      pendingConfirm:
        a.claims.role === "enterprise_readonly"
          ? null
          : filterConfidential(pendingConfirm, a.claims.role),
    });
  });
  api.post("/sessions/:sessionId/confirm", async (c) => {
    const a = c.get("access");
    if (a.claims.role === "enterprise_readonly") throw new ExternalError(403, "READ_ONLY");
    const key = externalId.safeParse(c.req.header("Idempotency-Key"));
    if (!key.success) throw new ExternalError(400, "IDEMPOTENCY_KEY_REQUIRED");
    const body = await jsonBody(c.req.raw, confirmExternal);
    return c.json(
      await confirmSession(g.pool, a, sessionId(c.req.param("sessionId")), key.data, body),
    );
  });
  api.post("/sessions/:sessionId/messages", async (c) => {
    const a = c.get("access"),
      body = await jsonBody(c.req.raw, externalMessage);
    authorizePage(a.claims, body.pageContext);
    return messages(c, g, a, sessionId(c.req.param("sessionId")), body);
  });
  return api;
}
