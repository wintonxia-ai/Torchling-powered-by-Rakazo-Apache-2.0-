import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import type { Pool, PoolClient, PrismaClient } from "@rakazo/db";
import { currentDbContext, runAsTenant } from "@rakazo/db";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { checkDirectoryAction, mountTorchlingDirectoryGrants } from "./index.js";

const actor: Actor = {
  spaceId: "space",
  userId: "owner",
  email: "owner@example.test",
  isDeploymentOwner: false,
};
const origin = "https://app.example.test";
const bindingId = randomUUID();
const path = `/api/torchling/devices/bindings/${bindingId}/directories`;
const headers = {
  cookie: "test=offline",
  origin,
  "x-rakazo-space-id": actor.spaceId,
  "content-type": "application/json",
};
const input = {
  requestId: randomUUID(),
  bindingVersion: 5,
  selectionId: randomUUID(),
  expectedVersion: 0,
  actions: ["read", "send_model"],
  expiresAt: "2030-01-01T00:00:00.000Z",
};
const revoke = {
  requestId: randomUUID(),
  bindingVersion: 5,
  grantId: randomUUID(),
  expectedVersion: 2,
};

function enable(enabled = true) {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", enabled ? "1" : "0");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
}

function http(value: unknown, options: { disabled?: boolean; loggedOut?: boolean } = {}) {
  enable(!options.disabled);
  const app = new Hono();
  app.onError((_error, c) => c.json({ error: "internal" }, 500));
  const login = vi.fn(async () => (options.loggedOut ? null : { actor, sessionId: "login" }));
  const query = vi.fn(async (_sql: string, _args: unknown[]) => {
    expect(currentDbContext()).toEqual({
      kind: "tenant",
      spaceId: actor.spaceId,
      userId: actor.userId,
    });
    if (value instanceof Error) throw value;
    return { rows: [{ value }] };
  });
  mountTorchlingDirectoryGrants(
    app,
    { query } as unknown as Pool,
    origin,
    {} as PrismaClient,
    login,
  );
  const post = (body: unknown, suffix = "", extra: Record<string, string> = {}) =>
    app.request(path + suffix, {
      method: "POST",
      headers: { ...headers, ...extra },
      body: JSON.stringify(body),
    });
  const get = (queryString = "bindingVersion=5") =>
    app.request(`${path}?${queryString}`, { headers });
  return { login, query, get, post };
}

describe("directory grant API", () => {
  it("does not mount outside the isolated instance", async () => {
    const { get, login } = http([], { disabled: true });
    expect((await get()).status).toBe(404);
    expect(login).not.toHaveBeenCalled();
  });
  it("discloses no path, selector or execution capability", async () => {
    const row = {
      grantId: randomUUID(),
      version: 1,
      actions: ["read"],
      expiresAt: input.expiresAt,
    };
    const { get, query } = http([row]);
    const response = await get();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      bindingId,
      bindingVersion: 5,
      grants: [row],
      runtimeEnabled: false,
      grantEnabled: false,
      reason: "UNVERIFIED_HOST",
    });
    expect(query).toHaveBeenCalledWith(expect.stringContaining("directory_list"), [
      "org",
      "space",
      "login",
      bindingId,
      5,
    ]);
  });
  it("fails closed on unexpected database fields", async () => {
    const response = await http([
      {
        grantId: randomUUID(),
        version: 1,
        actions: ["read"],
        expiresAt: input.expiresAt,
        rootRef: "untrusted",
      },
    ]).get();
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("untrusted");
  });
  it("rejects ambiguous binding versions", async () => {
    const { get, query } = http([]);
    expect((await get("bindingVersion=5&bindingVersion=6")).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });
  it("requires the recorded login", async () => {
    const { get, query } = http([], { loggedOut: true });
    expect((await get()).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });
  it.each<Record<string, string>>([
    { "x-rakazo-space-id": "other" },
    { origin: "https://outside.example.test" },
    { "x-api-key": "fake" },
    { "x-bot-token": "fake" },
    { authorization: "Bearer fake" },
  ])("refuses an invalid browser context %j", async (extra) => {
    const { post, query } = http(null);
    expect((await post(input, "", extra)).status).toBe(403);
    expect(query).not.toHaveBeenCalled();
  });
  it.each([
    { path: "/example" },
    { selectionId: "C:\\example" },
    { rootRef: randomUUID() },
    { hostProof: { verified: true } },
    { actions: ["read", "read"] },
    { actions: ["write"] },
    { actions: ["read", "send_group", "other"] },
    { bindingVersion: 0 },
    { expiresAt: "infinity" },
  ])("refuses client authority or malformed grants %j", async (fields) => {
    const { post, query } = http(null);
    expect((await post({ ...input, ...fields })).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });
  it("bounds untrusted request bytes before decoding", async () => {
    const { post, query } = http(null);
    expect((await post({ ...input, selectionId: "x".repeat(8200) })).status).toBe(413);
    expect(query).not.toHaveBeenCalled();
  });
  it("resolves only an independent host selection", async () => {
    const { post, query } = http({ code: "UNVERIFIED_HOST" });
    const response = await post(input);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "UNVERIFIED_HOST" });
    expect(query).toHaveBeenCalledWith(expect.stringContaining("directory_change"), [
      "org",
      "space",
      "login",
      bindingId,
      5,
      "grant",
      input.requestId,
      input.selectionId,
      0,
      JSON.stringify(input.actions),
      input.expiresAt,
    ]);
  });
  it("does not treat a replay as execution authority", async () => {
    const result = { grantId: revoke.grantId, version: 2, result: "revoked", replayed: true };
    const { post, query } = http(result);
    expect(await (await post(revoke, "/revoke")).json()).toEqual({
      ...result,
      runtimeEnabled: false,
    });
    expect(query).toHaveBeenCalledWith(expect.stringContaining("directory_change"), [
      "org",
      "space",
      "login",
      bindingId,
      5,
      "revoke",
      revoke.requestId,
      revoke.grantId,
      2,
      null,
      null,
    ]);
  });
  it("rechecks lost access on retries", async () => {
    expect((await http(null).post(revoke, "/revoke")).status).toBe(403);
  });
  it("does not retry a conflicting write on behalf of a stale tab", async () => {
    const { post, query } = http(Object.assign(new Error("private detail"), { code: "55P03" }));
    const response = await post(input);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "BUSY" });
    expect(query).toHaveBeenCalledTimes(1);
  });
  it("has no host proof or file operation routes", async () => {
    const { post, query } = http([]);
    expect((await post(input, "/read")).status).toBe(404);
    expect((await post(input, "/proof")).status).toBe(404);
    expect(query).not.toHaveBeenCalled();
  });
});

const target = {
  botId: "bot",
  deviceId: "device",
  bindingId,
  bindingVersion: 5,
  grantId: revoke.grantId,
  grantVersion: 2,
  rootRef: randomUUID(),
  action: "read",
} as const;
function transaction(matches: boolean) {
  enable();
  const query = vi.fn(async () => ({ rows: [{ matches }] }));
  return { tx: { query } as unknown as PoolClient, query };
}
describe("task and root intersection", () => {
  it("requires a tenant-scoped execution transaction", async () => {
    const { tx, query } = transaction(true);
    await expect(checkDirectoryAction(tx, "login", target, ["read"])).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(query).not.toHaveBeenCalled();
  });
  it("does not let task read permission imply sending to a model or group", async () => {
    const { tx, query } = transaction(true);
    for (const action of ["send_model", "send_group"] as const) {
      const result = await runAsTenant(actor, () =>
        checkDirectoryAction(tx, "login", { ...target, action }, ["read"]),
      );
      expect(result.matches).toBe(false);
    }
    expect(query).not.toHaveBeenCalled();
  });
  it("checks each action on the exact binding, grant and opaque root", async () => {
    const { tx, query } = transaction(true);
    const result = await runAsTenant(actor, () =>
      checkDirectoryAction(tx, "login", target, ["read"]),
    );
    expect(query).toHaveBeenCalledWith(expect.stringContaining("directory_matches"), [
      "org",
      "space",
      "login",
      "bot",
      "device",
      bindingId,
      5,
      target.grantId,
      2,
      target.rootRef,
      "read",
      actor.userId,
    ]);
    expect(result).toEqual({ matches: true, runtimeEnabled: false });
  });
  it("treats a failed live grant check as a denial", async () => {
    const { tx } = transaction(false);
    const result = await runAsTenant(actor, () =>
      checkDirectoryAction(tx, "login", target, ["read"]),
    );
    expect(result.matches).toBe(false);
  });
  it("rejects raw roots before they reach the database", async () => {
    const { tx, query } = transaction(true);
    await expect(
      runAsTenant(actor, () =>
        checkDirectoryAction(tx, "login", { ...target, rootRef: "/example" }, ["read"]),
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(query).not.toHaveBeenCalled();
  });
});
