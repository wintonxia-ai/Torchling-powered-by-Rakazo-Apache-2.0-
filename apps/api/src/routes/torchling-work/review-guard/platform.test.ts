import { randomUUID } from "node:crypto";
import type { Pool } from "@rakazo/db";
import { currentDbContext } from "@rakazo/db";
import { Hono } from "hono";
import { beforeEach, expect, it, vi } from "vitest";
import { mountTorchlingPlatform, resolveTorchlingRuntimeFlags } from "../../../torchling/mount.js";

const prefix = "/api/v1/torchling/";
const external = "/api/v1/nexusone/customer/records";
const origin = "https://tenant.example.test";
const cookie = { cookie: "test=member" };
const actor = {
  spaceId: "home",
  userId: "member",
  email: "member@example.test",
  isDeploymentOwner: false,
};
const session = { actor, sessionId: "session" };
const employee = { kind: "tenant", spaceId: actor.spaceId, userId: actor.userId };
type Platform = Parameters<typeof mountTorchlingPlatform>[1];

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  vi.stubEnv("TORCHLING_ISOLATED_WORK_BINDING", "");
  vi.stubEnv("TORCHLING_BOT_WORK_DELIVERY", "");
});

function platform(overrides: Partial<Platform> = {}, admin = false) {
  const app = new Hono();
  const requestSession = vi.fn(async (): Promise<typeof session | null> => session);
  const query = vi.fn(async (sql: string, args: unknown[]) => {
    expect(currentDbContext()).toEqual(employee);
    if (sql.includes("customer_exchange")) {
      expect(args.slice(0, 4)).toEqual(["org", expect.any(String), "session", null]);
      return { rows: [{ value: admin ? { records: [] } : { code: "FORBIDDEN" } }] };
    }
    if (sql.includes("customer_delivery")) return { rows: [{ allowed: admin }] };
    if (sql.includes("t52:project-bots")) expect(args).toEqual(["org", "project", "member"]);
    return { rows: [] };
  });
  const orgView = vi.fn(async (_sql: unknown, ...args: unknown[]) => {
    expect(currentDbContext()).toEqual(employee);
    expect(args.slice(0, 2)).toEqual(["org", "session"]);
    const design = admin
      ? { mode: "design", revision: 1, nodes: [], teams: [] }
      : { code: "FORBIDDEN" };
    return [{ value: args[2] ? design : { mode: "readonly", revision: 1, nodes: [] } }];
  });
  const prisma = {
    $transaction: (run: (tx: unknown) => Promise<unknown>) => run({ $queryRaw: orgView }),
    $contentEncryption: () => ({ ring: {} }),
  };
  const generation = randomUUID();
  const resolve = vi.fn(async () => {
    expect(currentDbContext()).toBeUndefined();
    return null;
  });
  // The platform checks the session pin on the tenant connection before
  // dispatching. Count this separately from the module's business queries.
  const pin = vi.fn(async (sql: string, args: unknown[]) => {
    expect(currentDbContext()).toEqual(employee);
    expect(args).toEqual(["org", actor.userId, actor.spaceId, session.sessionId]);
    expect(sql).toContain('ss."activeOrganizationId"=$1');
    expect(sql).toContain("current_setting('app.rls_bypass',true)='off'");
    return { rows: [{}] };
  });
  const pool = {
    query: (sql: string, args: unknown[]) =>
      sql.startsWith("SELECT 1 FROM public.session ss") ? pin(sql, args) : query(sql, args),
    connect: async () => ({ query, release: () => {} }),
  };
  mountTorchlingPlatform(app, {
    pool: pool as unknown as Pool,
    isolatedDrafts: true,
    sessions: { requestSession, readSession: async () => null },
    routerDeps: { env: { webOrigin: origin }, prisma } as unknown as Platform["routerDeps"],
    customerGateway: { generation: async () => generation, resolve, current: async () => [] },
    ...overrides,
  });
  return { app, requestSession, orgView, query, resolve, pin };
}

it("rejects an anonymous work replay before session pinning or receipt access", async () => {
  const { app, requestSession, query, pin } = platform();
  requestSession.mockResolvedValue(null);
  const response = await app.request(`/api/torchling/work/${randomUUID()}/review`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ requestId: randomUUID() }),
  });
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ error: "需要登录", code: "UNAUTHENTICATED" });
  expect(pin).not.toHaveBeenCalled();
  expect(query).not.toHaveBeenCalled();
});

it("keeps customer and high-risk defaults closed, and requires the isolated tenant and a pool", async () => {
  expect(resolveTorchlingRuntimeFlags(true)).toEqual({
    org: "org",
    v3Modules: true,
    workBinding: false,
    botWorkDelivery: false,
    customerPortal: false,
    remoteGatewayHost: false,
    orcaLocalHost: false,
    connectedContentRead: false,
    connectedContentWrite: false,
  });
  vi.stubEnv("TORCHLING_CUSTOMER_PORTAL", "1");
  expect(resolveTorchlingRuntimeFlags(true).customerPortal).toBe(false);
  const enabled = { customerPortal: true };
  const f = platform();
  expect((await f.app.request(external)).status).toBe(404);
  expect((await f.app.request(`${prefix}customer/replays`)).status).toBe(404);
  expect(f.resolve).not.toHaveBeenCalled();
  expect(platform({ pool: undefined, flags: enabled }).app.routes).toHaveLength(0);
  expect(
    platform({ isolatedDrafts: false, flags: enabled }).app.routes.some((r) =>
      r.path.startsWith(`${prefix}org/`),
    ),
  ).toBe(false);
  vi.stubEnv("TORCHLING_ISOLATED_WORK_BINDING", "1");
  expect(resolveTorchlingRuntimeFlags(true)).toMatchObject({
    workBinding: true,
    botWorkDelivery: false,
  });
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "");
  const missing = platform({ flags: enabled });
  expect((await missing.app.request(`${prefix}org/tree`)).status).toBe(404);
  expect((await missing.app.request(external)).status).toBe(404);
  expect(missing.requestSession).not.toHaveBeenCalled();
});

it("registers the browser guard first and enforces it on every browser method, including denied replies", async () => {
  const { app, requestSession, orgView, query } = platform({ flags: { customerPortal: true } });
  const enabled = platform({
    workbench: {} as NonNullable<Platform["workbench"]>,
    liveMeetingEnv: {
      livekitUrl: "wss://rtc.example.test",
      livekitPublicUrl: "wss://rtc.example.test",
      livekitApiKey: "fixture",
      livekitApiSecret: randomUUID(),
      liveMeetingBridgeUrl: "https://bridge.example.test",
      liveMeetingBridgeSecret: randomUUID(),
    },
  });
  const oversized = await enabled.app.request(prefix + "live-meetings", {
    method: "POST",
    headers: {
      ...cookie,
      origin,
      "content-type": "application/json",
      "x-rakazo-space-id": actor.spaceId,
      "Idempotency-Key": randomUUID(),
    },
    body: JSON.stringify({ title: "x".repeat(65536) }),
  });
  expect(oversized.status).toBe(400);
  expect(await oversized.json()).toMatchObject({ humanReasonZh: "请求超过大小限制" });
  expect(oversized.headers.get("cache-control")).toContain("no-store");
  expect(enabled.pin).toHaveBeenCalledOnce();
  expect(enabled.query).not.toHaveBeenCalled();
  requestSession.mockResolvedValue(null);
  enabled.requestSession.mockResolvedValue(null);
  const handlers = [
    ...app.routes.filter((r) => r.path.startsWith(prefix)),
    ...enabled.app.routes.filter((r) => r.path.startsWith(prefix + "live-meetings")),
  ];
  expect(handlers[0]).toMatchObject({ method: "ALL", path: `${prefix}*` });
  const seen = new Map<string, number>();
  const service = new Set([
    "events/nexusone-project",
    "business-sync",
    "bot-directory",
    "engineering-callback",
  ]);
  for (const { path, method } of handlers) {
    if (method === "ALL") continue;
    const key = `${method} ${path}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
    if (service.has(path.slice(prefix.length))) continue;
    const target = path.startsWith(prefix + "live-meetings") ? enabled.app : app;
    const url = path.replace(/:[^/]+/g, "sample");
    const badOrigin = await target.request(url, {
      method,
      headers: { origin: "https://other.example.test" },
    });
    expect(badOrigin.status, key).toBe(403);
    expect(badOrigin.headers.get("cache-control"), key).toContain("no-store");
    if (method === "POST") {
      const badType = await target.request(url, {
        method,
        headers: { origin, "content-type": "text/plain" },
      });
      expect([403, 415], key).toContain(badType.status);
      expect(badType.headers.get("cache-control"), key).toContain("no-store");
    }
    const file = /\/private-chat\/(?:files|uploads)$|\/desk-files\/[^/]+$/.test(url);
    const response = await target.request(url, {
      method,
      headers: { origin, "content-type": file ? "application/octet-stream" : "application/json" },
    });
    const extension =
      path === prefix + "local-browser/pair/exchange" ||
      path === prefix + "local-browser/revoke-self";
    expect(response.status, key).toBe(extension ? 403 : 401);
    expect(response.headers.get("cache-control"), key).toContain("no-store");
  }
  expect([...seen.keys()].filter((k) => k.includes(prefix + "live-meetings"))).toHaveLength(15);
  // Hono records each route-specific body limit and final callback as two handlers of one POST.
  expect([...seen].filter(([, n]) => n > 1)).toEqual([
    [`POST ${prefix}ai-meetings/preflight`, 2],
    [`POST ${prefix}ai-meetings`, 2],
    [`POST ${prefix}ai-meetings/:id/start`, 2],
    [`POST ${prefix}ai-meetings/:id/entries`, 2],
    [`POST ${prefix}ai-meetings/:id/control`, 2],
    [`POST ${prefix}ai-meetings/:id/decisions/:no/escalate`, 2],
    [`POST ${prefix}workspaces/members/lifecycle`, 2],
    ["POST /api/v1/torchling/dialogues/settings/save", 2],
    [`POST ${prefix}skill-center/lifecycle`, 2],
    [`POST ${prefix}bot-access/projects/:project/bots/:bot/conversation`, 2],
    [`POST ${prefix}bot-access/bots/:bot/conversation`, 2],
  ]);
  expect(seen.get(`POST ${prefix}org/external-services`)).toBe(1);
  expect([...seen.keys()].filter((k) => k.includes(`${prefix}ai-meetings`))).toHaveLength(8);
  for (const [feature, size] of [
    ["org", 10],
    ["bot-access", 10],
    ["customer", 6],
  ] as const)
    expect([...seen.keys()].filter((k) => k.includes(`${prefix}${feature}/`))).toHaveLength(size);
  expect(orgView).not.toHaveBeenCalled();
  expect(query).not.toHaveBeenCalled();
});

it("keeps C3 and D2 on the same live session and scopes a member to authorized projections", async () => {
  const { app, requestSession, orgView, query } = platform();
  const read = (route: string) => app.request(prefix + route, { headers: cookie });
  expect(await (await read("org/tree")).json()).toMatchObject({ mode: "readonly" });
  expect((await read("org/design")).status).toBe(403);
  expect(await (await read("bot-access/projects/project/bots")).json()).toEqual({
    projectId: "project",
    bots: [],
  });
  expect((await read("bot-access/bots/bot/conversation")).status).toBe(404);
  const post = () =>
    app.request(`${prefix}bot-access/bots/bot/conversation`, {
      method: "POST",
      headers: { ...cookie, origin, "content-type": "application/json" },
      body: JSON.stringify({ entry: "member" }),
    });
  expect((await post()).status).toBe(404);
  expect(query.mock.calls.filter(([sql]) => sql === "BEGIN")).toHaveLength(2);
  requestSession
    .mockResolvedValueOnce(session)
    .mockResolvedValueOnce({ ...session, sessionId: "changed" });
  expect((await read("org/tree")).status).toBe(401);
  expect(orgView).toHaveBeenCalledTimes(2);
  expect(
    (
      await app.request(`${prefix}bot-access/projects/project/bots`, {
        headers: { ...cookie, "x-rakazo-space-id": "another" },
      })
    ).status,
  ).toBe(403);
  expect(query.mock.calls.filter(([sql]) => sql === "BEGIN")).toHaveLength(2);
});

it("requires explicit portal opt-in and keeps external credentials separate from staff and maintenance", async () => {
  const { app, requestSession, resolve, query } = platform({ flags: { customerPortal: true } });
  expect((await app.request(external, { headers: cookie })).status).toBe(403);
  expect(resolve).not.toHaveBeenCalled();
  expect((await app.request(external)).status).toBe(403);
  expect(resolve).toHaveBeenCalledOnce();
  expect(requestSession).not.toHaveBeenCalled();
  expect((await app.request(`${prefix}customer/replays`, { headers: cookie })).status).toBe(403);
  const exchange = ["BEGIN", expect.stringContaining("customer_exchange"), "COMMIT"];
  expect(query.mock.calls.map(([sql]) => sql)).toEqual(exchange);
  for (const path of [`${prefix}customer/restore`, `${prefix}customer/maintenance`]) {
    expect(
      (
        await app.request(path, {
          method: "POST",
          headers: { ...cookie, origin, "content-type": "application/json" },
        })
      ).status,
    ).toBe(403);
  }
  expect(query.mock.calls.map(([sql]) => sql)).toEqual(exchange);
  const closed = platform({ flags: { customerPortal: true }, customerGateway: undefined });
  expect((await closed.app.request(external)).status).toBe(503);
  expect(closed.query).not.toHaveBeenCalled();
});

it("keeps administration separate from restoration even when both read projections authorize", async () => {
  const { app, query, pin } = platform({ flags: { customerPortal: true } }, true);
  const get = (url: string) => app.request(prefix + url, { headers: cookie });
  expect(await (await get("org/design")).json()).toMatchObject({ mode: "design" });
  expect(await (await get("customer/replays")).json()).toEqual({ records: [] });
  expect((await get("customer/restore")).status).toBe(403);
  expect(pin).toHaveBeenCalledTimes(2);
  expect(query.mock.calls.map(([sql]) => sql)).toEqual([
    "BEGIN",
    expect.stringContaining("customer_exchange"),
    "COMMIT",
    expect.stringContaining("customer_delivery"),
  ]);
});

it("never treats signed service paths as general session exceptions", async () => {
  const { app, requestSession, query } = platform();
  requestSession.mockResolvedValue(null);
  for (const route of ["engineering-callback", "business-sync", "events/nexusone-project"]) {
    const service = await app.request(prefix + route, {
      method: "POST",
      headers: { "content-type": "text/plain" },
    });
    expect(service.status).toBe(415);
    expect(service.headers.get("cache-control")).toBe("no-store");
    expect((await app.request(prefix + route)).status).toBe(404);
  }
  expect(requestSession).not.toHaveBeenCalled();
  expect((await app.request(`${prefix}events/nexusone-project/extra`)).status).toBe(401);
  expect(requestSession).toHaveBeenCalledOnce();
  expect(query).not.toHaveBeenCalled();
});
