import { ORPCError, os } from "@orpc/server";
import { createLogger, createTestSink, getLogger, installLogger } from "@rakazo/logging";
import { requestLogging } from "@rakazo/logging/hono";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { crossSiteCookieRequest, mountRpcRoute } from "./rpc-route.js";

const env = {
  webOrigin: "https://app.example.test",
  apiUrl: "https://api.example.test",
  authUrl: "https://app.example.test",
};

function rpcRequest(headers: Record<string, string>) {
  return new Request("https://api.example.test/rpc/me", { method: "POST", headers });
}

describe.each(["archive", "restore"])("bots.%s space authorization", (action) => {
  it.each([
    [false, "foreign", 401],
    [true, "foreign", 403],
    [true, "own", 200],
  ] as const)("signed in %s, space %s returns %i", async (signedIn, space, status) => {
    const app = new Hono();
    const applied = vi.fn();
    const procedure = os
      .$context<{ actor: { spaceId: string } | null }>()
      .handler(({ context }) => {
        if (!context.actor) throw new ORPCError("UNAUTHORIZED");
        applied(context.actor.spaceId);
        return true;
      });
    const session = vi.fn(
      async (
        request: Request,
        disableRefresh = false,
        scope = request.headers.get("x-rakazo-space-id"),
      ) => {
        if (scope === null) expect(disableRefresh).toBe(true);
        if (!signedIn || scope === "foreign") return null;
        return {
          actor: {
            spaceId: "own",
            userId: "owner",
            email: "owner@example.test",
            isDeploymentOwner: false,
          },
          sessionId: "session",
        };
      },
    );
    mountRpcRoute(app, { bots: { [action]: procedure } } as never, session, {
      ...env,
      maxUploadSizeBytes: 1024,
    });
    const reply = await app.request(`/rpc/bots/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-rakazo-space-id": space },
      body: JSON.stringify({ json: { botId: "side" } }),
    });
    expect(reply.status).toBe(status);
    if (status === 403) expect(await reply.json()).toMatchObject({ json: { code: "FORBIDDEN" } });
    if (status === 200) expect(applied).toHaveBeenCalledWith("own");
    else expect(applied).not.toHaveBeenCalled();
  });
});

describe("crossSiteCookieRequest", () => {
  it("refuses a cookie request from an untrusted page", () => {
    const request = rpcRequest({ cookie: "session=1", origin: "https://www.example.test" });
    expect(crossSiteCookieRequest(request, env)).toBe(true);
  });

  it("accepts a cookie request from the app or with no origin", () => {
    expect(
      crossSiteCookieRequest(
        rpcRequest({ cookie: "session=1", origin: "https://app.example.test" }),
        env,
      ),
    ).toBe(false);
    expect(crossSiteCookieRequest(rpcRequest({ cookie: "session=1" }), env)).toBe(false);
  });

  it("leaves bearer and cookieless requests to their own checks", () => {
    const origin = "https://www.example.test";
    expect(
      crossSiteCookieRequest(
        rpcRequest({ cookie: "session=1", origin, authorization: "Bearer token" }),
        env,
      ),
    ).toBe(false);
    expect(crossSiteCookieRequest(rpcRequest({ origin }), env)).toBe(false);
  });
});

it("opens only the two catalog reads to a directory member and logs no ambient account data", async () => {
  const app = new Hono();
  const sink = createTestSink();
  const prior = getLogger();
  const logger = createLogger({ service: "api", sinks: [sink] });
  installLogger(logger);
  app.use("*", requestLogging());
  const handler = os.$context<{ actor: unknown }>().handler(({ context }) => {
    if (!context.actor) throw new ORPCError("UNAUTHORIZED");
    return true;
  });
  const session = vi.fn(
    async (
      request: Request,
      _refresh = false,
      space = request.headers.get("x-rakazo-space-id"),
      purpose = "work",
    ) => {
      if (space === "shared" && purpose !== "directory") return null;
      return {
        actor: {
          spaceId: space ?? "home",
          userId: "private-user",
          email: "user@example.test",
          isDeploymentOwner: false,
        },
        sessionId: "private-session",
      };
    },
  );
  try {
    mountRpcRoute(
      app,
      { agentSkills: { list: handler, get: handler, update: handler } } as never,
      session,
      { ...env, maxUploadSizeBytes: 1024 },
    );
    for (const action of ["list", "get", "update"]) {
      const response = await app.request(`/rpc/agentSkills/${action}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-rakazo-space-id": "shared",
          "x-request-id": "private-reference",
          cookie: "session=private-cookie",
        },
        body: JSON.stringify({ json: { skillId: "private-input" } }),
      });
      if (action !== "update") {
        expect(response.status).toBe(200);
        continue;
      }
      expect(response.status).toBe(403);
      const events = sink.events.filter((e) => e.message === "rpc.forbidden");
      expect(events).toHaveLength(1);
      expect(events[0]).toEqual({
        timestamp: expect.any(String),
        level: "warn",
        message: "rpc.forbidden",
        "service.name": "api",
        procedure: "agentSkills/update",
        correlationId: response.headers.get("x-correlation-id"),
        reasonCode: "REQUESTED_SPACE_DENIED",
        spaceKind: "unknown",
      });
      expect(JSON.stringify(events)).not.toContain("private-");
    }
  } finally {
    installLogger(prior);
  }
});

describe("SSE anti-buffering headers on RPC streams", () => {
  it("sets X-Accel-Buffering and Cache-Control on text/event-stream responses only", async () => {
    const app = new Hono();
    const subscribe = os.$context<{ actor: unknown }>().handler(async function* () {
      yield { type: "thread.progress", text: "hi" };
    });
    const ping = os.$context<{ actor: unknown }>().handler(() => ({ ok: true }));
    const session = vi.fn(async () => ({
      actor: {
        spaceId: "own",
        userId: "owner",
        email: "owner@example.test",
        isDeploymentOwner: false,
      },
      sessionId: "session",
    }));
    mountRpcRoute(app, { threads: { subscribe, ping } } as never, session, {
      ...env,
      maxUploadSizeBytes: 1024,
    });

    const sseReply = await app.request("/rpc/threads/subscribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ json: {} }),
    });
    expect(sseReply.status).toBe(200);
    expect(sseReply.headers.get("content-type")?.toLowerCase()).toContain("text/event-stream");
    expect(sseReply.headers.get("x-accel-buffering")).toBe("no");
    expect(sseReply.headers.get("cache-control")).toBe("private, no-store, no-transform");
    await sseReply.body?.cancel();

    const jsonReply = await app.request("/rpc/threads/ping", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ json: {} }),
    });
    expect(jsonReply.status).toBe(200);
    expect(jsonReply.headers.get("x-accel-buffering")).toBeNull();
  });
});
