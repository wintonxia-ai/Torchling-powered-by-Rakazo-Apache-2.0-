import { ORPCError, os } from "@orpc/server";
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
