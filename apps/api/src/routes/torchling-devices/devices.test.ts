import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import type { Pool, PoolClient, PrismaClient } from "@rakazo/db";
import { currentDbContext } from "@rakazo/db";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { mountTorchlingDevices } from "./index.js";
import { assertLocalStart } from "./runtime.js";

const actor: Actor = {
  spaceId: "space",
  userId: "owner",
  email: "owner@example.test",
  isDeploymentOwner: false,
};
const origin = "https://app.example.test";
const root = "/api/torchling/devices";
const headers = {
  cookie: "test=offline",
  origin,
  "x-rakazo-space-id": actor.spaceId,
  "content-type": "application/json",
};
const selected = { requestId: randomUUID(), deviceId: "other-computer", expectedVersion: 3 };
const replace = { ...selected, confirmationId: randomUUID(), confirm: true };
const state = {
  space: { id: actor.spaceId, name: "Workspace" },
  devices: [{ deviceId: "computer", platform: "linux", name: "Laptop" }],
  bots: [
    {
      botId: "bot",
      name: "Assistant",
      version: 3,
      binding: {
        bindingId: randomUUID(),
        deviceId: "computer",
        startsAt: "2030-01-01T08:00:00+08:00",
        state: "bound",
      },
    },
  ],
};

function http(value: unknown, options: { disabled?: boolean; loggedOut?: boolean } = {}) {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", options.disabled ? "0" : "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  const app = new Hono();
  const login = vi.fn(async () => (options.loggedOut ? null : { actor, sessionId: "session" }));
  const query = vi.fn(async (_sql: string, _args: unknown[]) => {
    expect(currentDbContext()).toEqual({
      kind: "tenant",
      spaceId: actor.spaceId,
      userId: actor.userId,
    });
    return { rows: [{ value }] };
  });
  mountTorchlingDevices(app, { query } as unknown as Pool, origin, {} as PrismaClient, login);
  const post = (action: string, body: unknown, extra: Record<string, string> = {}) =>
    app.request(`${root}/bot/${action}`, {
      method: "POST",
      headers: { ...headers, ...extra },
      body: JSON.stringify(body),
    });
  return { login, query, get: () => app.request(root, { headers }), post };
}

describe("device registration boundary", () => {
  it("does not mount outside the isolated switch", async () => {
    const { get, login } = http(state, { disabled: true });
    expect((await get()).status).toBe(404);
    expect(login).not.toHaveBeenCalled();
  });
  it("requires a live login independently of the space header", async () => {
    const { get, query } = http(state, { loggedOut: true });
    expect((await get()).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });
  it("rejects an authenticated different space before the database", async () => {
    const { post, query } = http(state);
    expect((await post("bind", selected, { "x-rakazo-space-id": "other" })).status).toBe(403);
    expect(query).not.toHaveBeenCalled();
  });
  it.each<Record<string, string>>([
    { origin: "https://outside.example.test" },
    { "x-bot-token": "bot" },
    { "x-api-key": "api" },
    { authorization: "Bearer placeholder" },
    { "content-type": "text/plain" },
  ])("rejects ambiguous or cross-origin credentials %j", async (extra) => {
    const { post, login } = http(state);
    expect((await post("bind", selected, extra)).status).toBe(403);
    expect(login).not.toHaveBeenCalled();
  });
  it("displays a registration without advertising a running host", async () => {
    const { get, query } = http(state);
    const response = await get();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      runtime: { enabled: false, reason: "UNVERIFIED_RUNTIME" },
      bots: [{ binding: { state: "bound", startsAt: "2030-01-01T00:00:00.000Z" } }],
    });
    expect(query).toHaveBeenCalledWith(expect.stringContaining("device_list"), [
      "org",
      actor.spaceId,
      "session",
    ]);
  });
  it("refuses a lost workspace grant despite a live browser session", async () => {
    expect((await http(null).post("bind", selected)).status).toBe(403);
  });
  it.each([
    ["bind", { ...selected, userId: "outsider", org: "other" }],
    [
      "prepare-replace",
      { ...selected, instanceKey: "claimed", orcaBotKey: "claimed", directory: true },
    ],
    ["replace", { ...replace, confirm: false }],
    ["replace", { ...selected, confirm: true }],
    ["unbind", selected],
    ["bind?spaceId=other", selected],
    ["bind", { ...selected, expectedVersion: Number.MAX_SAFE_INTEGER + 1 }],
  ] as const)("requires strict %s parameters %j", async (action, body) => {
    const { query, post } = http(null);
    expect((await post(action, body)).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });
  it("bounds JSON even without a length header", async () => {
    const { query, post } = http(null);
    expect((await post("bind", { ...selected, deviceId: "a".repeat(8193) })).status).toBe(413);
    expect(query).not.toHaveBeenCalled();
  });
  it("scopes confirmation to the original device, version, request and login", async () => {
    const result = {
      botId: "bot",
      result: "replaced",
      version: 4,
      bindingId: randomUUID(),
      replayed: true,
    };
    const { query, post } = http(result);
    expect(await (await post("replace", replace)).json()).toEqual(result);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("device_change"), [
      "org",
      actor.spaceId,
      "session",
      "bot",
      "replace",
      selected.requestId,
      3,
      selected.deviceId,
      replace.confirmationId,
      true,
    ]);
  });
  it("reports a stale tab without silently retrying the operation", async () => {
    const { query, post } = http({ code: "VERSION_CONFLICT" });
    const response = await post("unbind", { requestId: randomUUID(), expectedVersion: 3 });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "VERSION_CONFLICT" });
    expect(query).toHaveBeenCalledTimes(1);
  });
  it("never exposes dispatch as a device operation", async () => {
    const { post, query } = http(null);
    expect((await post("start", replace)).status).toBe(404);
    expect(query).not.toHaveBeenCalled();
  });
});

const target = {
  org: "org",
  spaceId: "space",
  sessionId: "session",
  botId: "bot",
  deviceId: "computer",
  bindingId: randomUUID(),
  bindingVersion: 3,
  rootRef: "root",
  action: "read",
} as const;
const mapping = { instance_key: "instance", orca_bot_key: "host-bot" };
const host = {
  deviceId: "computer",
  instanceKey: mapping.instance_key,
  orcaBotKey: mapping.orca_bot_key,
};
const directory = {
  spaceId: "space",
  bindingId: target.bindingId,
  rootRef: "root",
  actions: ["read"] as const,
  expiresAt: new Date("2099-01-01"),
  revokedAt: null,
};
function locked(...rows: unknown[]) {
  const query = vi.fn(async () => ({ rows }));
  return { tx: { query } as unknown as PoolClient, query };
}
describe("local execution remains closed", () => {
  it("pins the assignment to its exact original binding", async () => {
    const { tx, query } = locked();
    await expect(assertLocalStart(tx, target)).rejects.toMatchObject({ code: "STALE_BINDING" });
    expect(query).toHaveBeenCalledWith(expect.stringContaining("device_current_binding"), [
      "org",
      "space",
      "session",
      "bot",
      "computer",
      target.bindingId,
      3,
    ]);
  });
  it.each([
    [{ ...mapping, instance_key: null }, "MISSING_INSTANCE"],
    [{ ...mapping, orca_bot_key: " " }, "MISSING_ORCA_BOT"],
  ] as const)("rejects incomplete mapping %j", async (row, code) => {
    await expect(assertLocalStart(locked(row).tx, target, host, directory)).rejects.toMatchObject({
      code,
    });
  });
  it.each([
    [null, "UNVERIFIED_DEVICE"],
    [{ ...host, instanceKey: "other" }, "INSTANCE_MISMATCH"],
    [{ ...host, orcaBotKey: "other" }, "ORCA_BOT_MISMATCH"],
  ] as const)("requires independent host proof %j", async (proof, code) => {
    await expect(
      assertLocalStart(locked(mapping).tx, target, proof, directory),
    ).rejects.toMatchObject({ code });
  });
  it.each([
    null,
    { ...directory, bindingId: randomUUID() },
    { ...directory, spaceId: "other" },
    { ...directory, rootRef: "elsewhere" },
    { ...directory, actions: ["search"] as const },
    { ...directory, revokedAt: new Date(0) },
    { ...directory, expiresAt: new Date(0) },
  ])("does not inherit or reuse directory grants %j", async (grant) => {
    await expect(assertLocalStart(locked(mapping).tx, target, host, grant)).rejects.toMatchObject({
      code: "DIRECTORY_FORBIDDEN",
    });
  });
  it("denies even matching data without a verified runtime", async () => {
    await expect(
      assertLocalStart(locked(mapping).tx, target, host, directory),
    ).rejects.toMatchObject({ code: "UNVERIFIED_RUNTIME" });
  });
});
