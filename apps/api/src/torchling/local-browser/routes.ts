import { isPersonalVaultScope } from "@rakazo/adapters";
import type { PrismaClient } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { requestClientIp } from "../../http/client-ip.js";
import { parseJson, readBoundedBody } from "../../http/http-body.js";
import {
  isValidP256PublicJwk,
  LOCAL_BROWSER_DISPATCH_MAX_BODY,
  LOCAL_BROWSER_ERROR_CODES,
  LOCAL_BROWSER_EXTENSION_ID_RE,
  LOCAL_BROWSER_HTTP_MAX_BODY,
  LOCAL_BROWSER_HTTP_PREFIX,
  LOCAL_BROWSER_INTERNAL_DISPATCH_PATH,
  parseAllowedExtensionIds,
  resolveAllowedExtensionOrigin,
  validLocalBrowserForwardSecret,
} from "./protocol.js";
import type { LocalBrowserRelayRegistry } from "./relay-registry.js";

export interface LocalBrowserWebSession {
  sessionId: string;
  actor: {
    userId: string;
    spaceId: string;
  };
}

export interface LocalBrowserRouteDeps {
  prisma: Pick<PrismaClient, "spaceSettingOverride" | "$queryRaw">;
  relay: LocalBrowserRelayRegistry;
  session: (request: Request) => Promise<LocalBrowserWebSession | null>;
  allowedExtensionIds?: ReadonlySet<string> | null;
}

export interface LocalBrowserInternalRouteDeps {
  relay: LocalBrowserRelayRegistry;
  forwardSecret: string;
}

const pairRequestSchema = z
  .strictObject({
    spaceId: z.string().min(1).max(200).optional(),
  })
  .optional();

const pairExchangeSchema = z.strictObject({
  code: z.string().regex(/^\d{6}$/),
  extensionId: z.string().regex(LOCAL_BROWSER_EXTENSION_ID_RE),
  extensionVersion: z.string().min(1).max(64),
  clientPubKeyJwk: z.record(z.string(), z.unknown()),
});

const revokeRequestSchema = z
  .strictObject({
    sessionId: z.string().min(1).max(128).optional(),
    reason: z.string().min(1).max(64).optional(),
  })
  .optional();

const revokeSelfSchema = z.strictObject({
  sessionId: z.string().min(1).max(128),
  timestamp: z.number().finite(),
  reason: z.enum(["extension_emergency_stop", "browser_unload"]).optional(),
});

const internalDispatchSchema = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("status"),
    userId: z.string().min(1).max(200),
    spaceId: z.string().min(1).max(200),
  }),
  z.strictObject({
    op: z.literal("dispatch"),
    userId: z.string().min(1).max(200),
    spaceId: z.string().min(1).max(200),
    sessionId: z.string().min(1).max(128).optional(),
    action: z.enum(["local_browser_snapshot", "local_browser_act", "local_browser_blind_fill"]),
    origin: z.string().max(512).optional(),
    payload: z.unknown().optional(),
    blindFill: z
      .strictObject({
        ref: z.string().min(1).max(64),
        expectedOrigin: z.string().min(1).max(512),
        fieldKind: z.enum(["password", "username"]),
        hidden: z.boolean(),
        plaintext: z.string(),
      })
      .optional(),
    timeoutMs: z.number().int().min(1000).max(120_000).optional(),
  }),
]);

function resolvedAllowlist(deps: LocalBrowserRouteDeps): ReadonlySet<string> | null {
  return deps.allowedExtensionIds !== undefined
    ? deps.allowedExtensionIds
    : parseAllowedExtensionIds();
}

export function mountLocalBrowserRoutes(app: Hono, deps: LocalBrowserRouteDeps): void {
  const { prisma, relay } = deps;

  // 1) Web-side status check (same-origin Cookie + isPersonalVaultScope).
  app.get(`${LOCAL_BROWSER_HTTP_PREFIX}/status`, async (c) => {
    c.header("Cache-Control", "no-store");
    const current = await deps.session(c.req.raw);
    if (!current) {
      return c.json({ error: "请先登录炬灵", code: "UNAUTHORIZED" }, 401);
    }
    const allowed = await isPersonalVaultScope(prisma, {
      userId: current.actor.userId,
      spaceId: current.actor.spaceId,
    });
    if (!allowed) {
      return c.json(
        {
          error: "本机 Chrome 协同仅限个人零同行私有空间使用。",
          code: LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN,
        },
        403,
      );
    }
    return c.json(
      relay.getStatus({
        userId: current.actor.userId,
        spaceId: current.actor.spaceId,
      }),
      200,
    );
  });

  // 2) Web-side 60s 6-digit pairing code creation.
  app.post(`${LOCAL_BROWSER_HTTP_PREFIX}/pair`, async (c) => {
    c.header("Cache-Control", "no-store");
    const current = await deps.session(c.req.raw);
    if (!current) {
      return c.json({ error: "请先登录炬灵", code: "UNAUTHORIZED" }, 401);
    }
    const allowed = await isPersonalVaultScope(prisma, {
      userId: current.actor.userId,
      spaceId: current.actor.spaceId,
    });
    if (!allowed) {
      return c.json(
        {
          error: "本机 Chrome 协同仅限个人零同行私有空间使用。",
          code: LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN,
        },
        403,
      );
    }

    const rawBody = await readBoundedBody(c.req.raw, LOCAL_BROWSER_HTTP_MAX_BODY);
    if (rawBody === null) {
      return c.json({ error: "Request too large", code: "PAYLOAD_TOO_LARGE" }, 413);
    }
    const parsedJson = rawBody.trim() ? parseJson(rawBody) : {};
    const parsed = pairRequestSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return c.json({ error: "Invalid request body", code: "INVALID_REQUEST" }, 400);
    }
    if (parsed.data?.spaceId && parsed.data.spaceId !== current.actor.spaceId) {
      return c.json(
        {
          error: "空间上下文不匹配。",
          code: LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN,
        },
        403,
      );
    }

    const created = relay.createPairCode({
      userId: current.actor.userId,
      spaceId: current.actor.spaceId,
      webSessionId: current.sessionId,
      clientIp: requestClientIp(c),
    });
    if (!created.ok) {
      c.header("Retry-After", String(created.retryAfterSeconds));
      return c.json(
        {
          error: created.message,
          code: created.code,
          retryAfterSeconds: created.retryAfterSeconds,
        },
        created.status,
      );
    }
    return c.json(created.data, 201);
  });

  // 3) Extension-side ECDH P-256 pairing exchange (strictly cookie-less, chrome-extension:// origin).
  app.post(`${LOCAL_BROWSER_HTTP_PREFIX}/pair/exchange`, async (c) => {
    c.header("Cache-Control", "no-store");
    if (c.req.raw.headers.has("cookie")) {
      return c.json(
        {
          error: "Cookies are not permitted on extension pair exchange.",
          code: LOCAL_BROWSER_ERROR_CODES.PAIR_INVALID_OR_EXPIRED,
        },
        400,
      );
    }

    const origin = c.req.header("origin");
    const originExtensionId = resolveAllowedExtensionOrigin(origin, resolvedAllowlist(deps));
    if (!originExtensionId) {
      return c.json({ error: "请求来源无效", code: "INVALID_ORIGIN" }, 403);
    }

    const contentType = c.req.header("content-type")?.split(";")[0]?.trim();
    if (contentType !== "application/json") {
      return c.json({ error: "需要 JSON 请求", code: "JSON_REQUIRED" }, 415);
    }

    const rawBody = await readBoundedBody(c.req.raw, LOCAL_BROWSER_HTTP_MAX_BODY);
    if (rawBody === null) {
      return c.json({ error: "Request too large", code: "PAYLOAD_TOO_LARGE" }, 413);
    }

    const parsed = pairExchangeSchema.safeParse(parseJson(rawBody));
    if (!parsed.success || !isValidP256PublicJwk(parsed.data.clientPubKeyJwk)) {
      // Count malformed exchange attempts against rate-limit/3-strike budget.
      const rejected = relay.exchangePairCode({
        code: "",
        extensionId: originExtensionId,
        extensionVersion: "0.0.0",
        clientPubKeyJwk: {},
        clientIp: requestClientIp(c),
      });
      if (!rejected.ok && rejected.retryAfterSeconds) {
        c.header("Retry-After", String(rejected.retryAfterSeconds));
      }
      return c.json(
        {
          error: !rejected.ok ? rejected.message : "配对请求格式无效。",
          code: !rejected.ok ? rejected.code : LOCAL_BROWSER_ERROR_CODES.PAIR_INVALID_OR_EXPIRED,
          ...(!rejected.ok && rejected.retryAfterSeconds
            ? { retryAfterSeconds: rejected.retryAfterSeconds }
            : {}),
        },
        !rejected.ok ? rejected.status : 400,
      );
    }

    if (parsed.data.extensionId !== originExtensionId) {
      return c.json({ error: "扩展身份与 Origin 不一致", code: "INVALID_ORIGIN" }, 403);
    }

    const exchanged = relay.exchangePairCode({
      code: parsed.data.code,
      extensionId: originExtensionId,
      extensionVersion: parsed.data.extensionVersion,
      clientPubKeyJwk: parsed.data.clientPubKeyJwk,
      clientIp: requestClientIp(c),
    });

    if (!exchanged.ok) {
      if (exchanged.retryAfterSeconds) {
        c.header("Retry-After", String(exchanged.retryAfterSeconds));
      }
      return c.json(
        {
          error: exchanged.message,
          code: exchanged.code,
          ...(exchanged.retryAfterSeconds
            ? { retryAfterSeconds: exchanged.retryAfterSeconds }
            : {}),
        },
        exchanged.status,
      );
    }

    return c.json(exchanged.data, 201);
  });

  // 4) Web-side red emergency stop / manual disconnect.
  app.post(`${LOCAL_BROWSER_HTTP_PREFIX}/revoke`, async (c) => {
    c.header("Cache-Control", "no-store");
    const current = await deps.session(c.req.raw);
    if (!current) {
      return c.json({ error: "请先登录炬灵", code: "UNAUTHORIZED" }, 401);
    }
    const allowed = await isPersonalVaultScope(prisma, {
      userId: current.actor.userId,
      spaceId: current.actor.spaceId,
    });
    if (!allowed) {
      return c.json(
        {
          error: "本机 Chrome 协同仅限个人零同行私有空间使用。",
          code: LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN,
        },
        403,
      );
    }

    const rawBody = await readBoundedBody(c.req.raw, LOCAL_BROWSER_HTTP_MAX_BODY);
    if (rawBody === null) {
      return c.json({ error: "Request too large", code: "PAYLOAD_TOO_LARGE" }, 413);
    }
    const parsedJson = rawBody.trim() ? parseJson(rawBody) : {};
    const parsed = revokeRequestSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return c.json({ error: "Invalid request body", code: "INVALID_REQUEST" }, 400);
    }

    const revokedSessionId = relay.revokeForUserSpace(
      current.actor.userId,
      current.actor.spaceId,
      parsed.data?.sessionId,
      parsed.data?.reason ?? "user_emergency_stop",
    );
    return c.json({ revoked: true, revokedSessionId }, 200);
  });

  // 5) Extension-side keepalive fallback revoke (cookie-less + HMAC proof).
  app.post(`${LOCAL_BROWSER_HTTP_PREFIX}/revoke-self`, async (c) => {
    c.header("Cache-Control", "no-store");
    if (c.req.raw.headers.has("cookie")) {
      return c.json(
        {
          error: "Cookies are not permitted on extension revoke-self.",
          code: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG,
        },
        400,
      );
    }

    const origin = c.req.header("origin");
    const originExtensionId = resolveAllowedExtensionOrigin(origin, resolvedAllowlist(deps));
    if (!originExtensionId) {
      return c.json({ error: "请求来源无效", code: "INVALID_ORIGIN" }, 403);
    }

    const contentType = c.req.header("content-type")?.split(";")[0]?.trim();
    if (contentType !== "application/json") {
      return c.json({ error: "需要 JSON 请求", code: "JSON_REQUIRED" }, 415);
    }

    const rawBody = await readBoundedBody(c.req.raw, LOCAL_BROWSER_HTTP_MAX_BODY);
    if (rawBody === null) {
      return c.json({ error: "Request too large", code: "PAYLOAD_TOO_LARGE" }, 413);
    }

    const parsed = revokeSelfSchema.safeParse(parseJson(rawBody));
    if (!parsed.success) {
      return c.json({ error: "Invalid request body", code: "INVALID_REQUEST" }, 400);
    }

    const headerSession = c.req.header("x-local-browser-session")?.trim();
    const headerProof = c.req.header("x-local-browser-proof")?.trim();
    if (!headerSession || !headerProof || headerSession !== parsed.data.sessionId) {
      return c.json(
        {
          error: "Missing or mismatched revoke proof headers",
          code: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG,
        },
        401,
      );
    }

    const revoked = relay.revokeSelf({
      sessionId: parsed.data.sessionId,
      timestamp: parsed.data.timestamp,
      proof: headerProof,
      extensionId: originExtensionId,
      reason: parsed.data.reason ?? "extension_emergency_stop",
    });

    if (!revoked.ok) {
      return c.json({ error: revoked.message, code: revoked.code }, revoked.status);
    }

    return c.body(null, 204);
  });
}

/**
 * Private inter-process forwarding route for worker-to-API local browser dispatch.
 * Protected by HMAC-SHA256(ENCRYPTION_KEY, "torchling:local-browser-forward:v1") and
 * blocked publicly by Caddy (/internal/* -> 404). Never logs request bodies or secrets.
 */
export function mountLocalBrowserInternalRoutes(
  app: Hono,
  deps: LocalBrowserInternalRouteDeps,
): void {
  app.post(LOCAL_BROWSER_INTERNAL_DISPATCH_PATH, async (c) => {
    c.header("Cache-Control", "no-store");
    if (!validLocalBrowserForwardSecret(deps.forwardSecret, c.req.header("authorization"))) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    const rawBody = await readBoundedBody(c.req.raw, LOCAL_BROWSER_DISPATCH_MAX_BODY);
    if (rawBody === null) {
      return c.json({ error: "Request too large" }, 413);
    }
    const parsed = internalDispatchSchema.safeParse(parseJson(rawBody));
    if (!parsed.success) {
      return c.json({ error: "Invalid dispatch request" }, 400);
    }
    if (parsed.data.op === "status") {
      return c.json(
        deps.relay.getStatus({
          userId: parsed.data.userId,
          spaceId: parsed.data.spaceId,
        }),
        200,
      );
    }
    const { op: _op, ...dispatchReq } = parsed.data;
    const result = await deps.relay.dispatch(dispatchReq, c.req.raw.signal);
    return c.json(result, 200);
  });
}
