import type { Scope } from "@rakazo/contracts/stage-a";
import type { Pool, PoolClient, Prisma } from "@rakazo/db";
import type { Access } from "@rakazo/db/external-ai-org";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import { ownedBots, ownedSpaces } from "../../torchling/stage-a-gateway/catalog.js";
import type { Session } from "../torchling-customer/http.js";
import { studio } from "../torchling-org/studio.js";
import { revoke, StreamSignals } from "./acl.js";
import { mountExternalAdmin } from "./admin.js";

const origin = "https://console.invalid";
const adminPath = "/api/v1/torchling/org/external-services";
const json = { "content-type": "application/json" };
it.each([
  ["missing origin", json],
  ["wrong origin", { ...json, origin: "https://other.invalid" }],
  ["opaque origin", { ...json, origin: "null" }],
  ["missing type", { origin }],
  ["form type", { origin, "content-type": "application/x-www-form-urlencoded" }],
  ["incorrect JSON type", { origin, "content-type": "application/jsonp" }],
  ["api key", { ...json, origin, "x-api-key": "key" }],
  ["empty api key", { ...json, origin, "x-api-key": "" }],
  ["bot token", { ...json, origin, "x-bot-token": "token" }],
  ["empty bot token", { ...json, origin, "x-bot-token": "" }],
] as const)("rejects %s before looking up an administrator session", async (_name, headers) => {
  const app = new Hono();
  const session = vi.fn(async () => null);
  mountExternalAdmin(app, {} as Pool, "org", origin, session);
  const res = await app.request(adminPath, { method: "POST", headers });
  expect(res.status).toBe(403);
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(session).not.toHaveBeenCalled();
});
it("admits same-origin JSON with a charset to the browser session check", async () => {
  const app = new Hono();
  const session = vi.fn(async () => null);
  mountExternalAdmin(app, {} as Pool, "org", origin, session);
  const res = await app.request(adminPath, {
    method: "POST",
    headers: { origin, "content-type": "application/json; charset=utf-8" },
  });
  expect(session).toHaveBeenCalledTimes(1);
  expect(res.status).toBe(403);
  expect(res.headers.get("cache-control")).toBe("private, no-store");
});

it.each([false, true])(
  "persists the effective ACL floor and honors terminateActiveStreams=%s",
  async (terminateActiveStreams) => {
    const statements: string[] = [];
    const db = {
      query: async (sql: string) => {
        statements.push(sql);
        return { rowCount: 1, rows: [{ min_acl_epoch: "8" }] };
      },
      release: vi.fn(),
    };
    const pool = { connect: async () => db } as unknown as Pool;
    const signals = new StreamSignals(pool);
    const stop = vi.spyOn(signals, "revoke").mockReturnValue(2);
    const access = {
      scope: { orgId: "org", clientId: "client", extTenantId: "tenant", extUserId: "service" },
    } as Access;
    const req = new Request("https://fixture.invalid/acl/revoke", {
      method: "POST",
      body: JSON.stringify({
        eventId: "e1f165c1-0c7d-427b-97e0-b5f42a8a48b7",
        extTenantId: "tenant",
        extUserId: "alice",
        minAclEpoch: 5,
        reason: "change",
        terminateActiveStreams,
      }),
    });
    await expect(revoke(req, access, pool, signals)).resolves.toEqual({
      ok: true,
      effectiveMinEpoch: 8,
      abortedStreams: terminateActiveStreams ? 2 : 0,
    });
    expect(
      statements.filter((sql) => sql.includes("INSERT INTO a_external_acl_watermarks")),
    ).toHaveLength(1);
    expect(statements.filter((sql) => sql.includes("pg_notify('a_ext_acl_revoked'"))).toHaveLength(
      terminateActiveStreams ? 1 : 0,
    );
    expect(statements.at(-1)).toBe("COMMIT");
    expect(stop).toHaveBeenCalledTimes(terminateActiveStreams ? 1 : 0);
    if (terminateActiveStreams) expect(stop).toHaveBeenCalledWith(expect.any(String), 8);
  },
);

it("restricts both Stage A catalog projections to internal teams", async () => {
  const query = vi.fn().mockResolvedValue({ rowCount: 1, rows: [] });
  const db = { query } as unknown as PoolClient;
  const scope = { orgId: "org", userId: "admin", spaceId: "shared" } as Scope;
  await ownedSpaces(db, scope);
  await ownedBots(db, scope);
  const lookups = query.mock.calls
    .map(([sql]) => String(sql))
    .filter((sql) => sql.includes("ai_organizations"));
  expect(lookups).toHaveLength(2);
  for (const sql of lookups) expect(sql).toMatch(/service_scope\s*=\s*'internal'/);
});

it("filters the studio roster through the internal team query", async () => {
  const id = "7524a42d-6afc-46a5-a757-5c2401e26ed1";
  const query = vi
    .fn()
    .mockResolvedValueOnce([
      { value: { teams: [{ id }, { id: "79cc7efc-9fd1-4ccb-84e2-7581881cc1a2" }], bots: [] } },
    ])
    .mockResolvedValueOnce([{ value: [] }])
    .mockResolvedValueOnce([{ id, is_default: false }])
    .mockResolvedValueOnce([]);
  const result = await studio(
    { $queryRaw: query } as unknown as Prisma.TransactionClient,
    "org",
    { sessionId: "s", actor: { userId: "admin" } } as Session,
    { action: "roster" },
  );
  expect(query.mock.calls[2]?.[0].join("?")).toMatch(
    /archived_at IS NULL AND service_scope\s*=\s*'internal'/,
  );
  expect(result).toMatchObject({ teams: [{ id, isDefault: false }] });
});

it.each([
  { action: "candidates", org: "other" },
  { action: "list", includeKeys: true },
  { action: "authorizeProjectBot", botId: "b", authorized: "true", expectedVersion: 1 },
  { action: "reassignCustodian", botId: "b", custodianUserId: "other", expectedVersion: 0 },
])("rejects malformed $action before opening the database", async (body) => {
  const app = new Hono(),
    connect = vi.fn();
  mountExternalAdmin(app, { connect } as unknown as Pool, "org", origin, async () => ({
    sessionId: "session",
    actor: { userId: "admin", spaceId: "space" },
  }));
  const res = await app.request(adminPath, {
    method: "POST",
    headers: { origin, ...json },
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(400);
  expect(connect).not.toHaveBeenCalled();
});
