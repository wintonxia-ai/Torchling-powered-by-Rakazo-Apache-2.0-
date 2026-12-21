import type { Pool, PrismaClient } from "@rakazo/db";
import { currentDbContext } from "@rakazo/db";
import { Hono } from "hono";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { projectBotsSql } from "../routes/torchling-bot-access/sql.js";
import { mountTorchlingPlatform } from "./mount.js";

const origin = "https://example.test";
const actor = { userId: "member", spaceId: "home" };
const headers = { cookie: "session=test", "x-rakazo-space-id": actor.spaceId };
const routes = [
  ["/api/torchling/work?limit=10", { items: [], hasMore: false }],
  ["/api/torchling/groups", { items: [], invitations: [] }],
  ["/api/torchling/devices", { bots: [], devices: [] }],
  ["/api/v1/torchling/connected/accounts?section=mail", { accounts: [], uid: actor.userId }],
  ["/api/v1/torchling/org/tree", { mode: "readonly", revision: 1, nodes: [] }],
  ["/api/v1/torchling/bot-access/projects/project/bots", { projectId: "project", bots: [] }],
] as const;

beforeEach(() => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
});
afterEach(() => vi.unstubAllEnvs());

// Use the registered handlers and real AsyncLocalStorage. Only session resolution
// and statements at the PostgreSQL/Prisma boundary are simulated.
function setup(isolatedDrafts = true, customerPortal = false, gateway = false) {
  const generation = "00000000-0000-4000-8000-000000000001";
  type Platform = Parameters<typeof mountTorchlingPlatform>[1];
  const tenant = () => expect(currentDbContext()).toEqual({ kind: "tenant", ...actor });
  const queries = vi.fn(async (sql: string, args?: unknown[]) => {
    tenant();
    if (sql === "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY") return { rows: [] };
    if (sql.startsWith("SELECT set_config('app.org_id'")) {
      expect(args).toEqual(["org", "member", "home"]);
      expect(sql).toContain("set_config('app.rls_bypass','off',true)");
      return { rows: [] };
    }
    if (sql.includes("torchling_governance.visible_workspaces($1,$2)")) {
      expect(args).toEqual(["org", "member", "home"]);
      return { rows: [{ id: actor.userId, name: "Test", space_name: "Home" }] };
    }
    if (/^(BEGIN|SET LOCAL|COMMIT|ROLLBACK)/.test(sql)) return { rows: [] };
    if (/governance\.(group|work)_people/.test(sql)) {
      expect(args).toEqual(["org", "home", "member"]);
      return { rows: [{ id: actor.userId, name: "Test", member_key: "m", space_name: "Home" }] };
    }
    if (/governance\.(group_conversations|work_orders)/.test(sql)) {
      expect(args?.slice(0, 3)).toEqual(["org", "home", "member"]);
      return { rows: [] };
    }
    if (sql.includes("device_list")) {
      expect(args).toEqual(["org", "home", "sid"]);
      return { rows: [{ value: { space: { id: "home", name: "Home" }, devices: [], bots: [] } }] };
    }
    if (sql.includes("governance.personal_workspaces")) {
      expect(args).toEqual(["org", "member"]);
      return { rows: [{ space: "home" }] };
    }
    if (sql.includes("customer_exchange")) {
      expect(args?.slice(0, 5)).toEqual(["org", generation, "sid", null, 1]);
      return { rows: [{ value: { records: [] } }] };
    }
    if (sql.includes("customer_delivery")) {
      expect(args).toEqual(["org", generation, "sid", null, []]);
      return { rows: [{ allowed: true }] };
    }
    expect(sql).toBe(projectBotsSql);
    expect(args).toEqual(["org", "project", "member"]);
    return { rows: [] };
  });
  const pin = vi.fn(async () => ({ rows: [{}] }));
  const pool = {
    query: async (sql: string, args?: unknown[]) => {
      if (!sql.startsWith("SELECT 1 FROM public.session ss")) return queries(sql, args);
      tenant();
      expect(args).toEqual(["org", "member", "home", "sid"]);
      expect(sql).toContain('ss."activeOrganizationId"=$1');
      expect(sql).toContain('s."organizationId"=m."organizationId"');
      expect(sql).toContain("current_setting('app.space_id',true)=$3");
      return pin();
    },
    connect: async () => ({ query: queries, release: vi.fn() }),
  };
  const prisma = {
    $contentEncryption: () => (gateway ? { ring: {} } : undefined),
    connection: {
      findMany: async ({ where }: { where: unknown }) => {
        tenant();
        expect(where).toEqual({ ...actor, organizationId: null });
        return [];
      },
    },
    $transaction: async (run: (db: object) => Promise<unknown>) =>
      run({
        $queryRaw: async (sql: TemplateStringsArray, ...args: unknown[]) => {
          tenant();
          expect(sql.join("?")).toContain("org_view");
          expect(args).toEqual(["org", "sid", false]);
          return [{ value: { mode: "readonly", revision: 1, nodes: [] } }];
        },
      }),
  };
  const app = new Hono();
  const requestSession = vi.fn(async (request: Request) => {
    if (!request.headers.has("cookie")) return null;
    if (currentDbContext()) tenant();
    return { actor, sessionId: "sid" };
  });
  mountTorchlingPlatform(app, {
    pool: pool as unknown as Pool,
    isolatedDrafts,
    flags: { customerPortal },
    customerGateway: gateway
      ? {
          current: async () => [],
          resolve: async () => null,
          generation: async () => generation,
        }
      : undefined,
    sessions: { requestSession, readSession: async () => null } as Platform["sessions"],
    routerDeps: {
      env: { webOrigin: origin },
      prisma: prisma as unknown as PrismaClient,
    } as Platform["routerDeps"],
  });
  return { app, queries, requestSession, pin };
}

it.each(routes)("executes %s under the same tenant on both session reads", async (path, body) => {
  const { app, requestSession, pin } = setup();
  const res = await app.request(path, { headers });
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject(body);
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(requestSession).toHaveBeenCalledTimes(2);
  expect(pin).toHaveBeenCalledTimes(1);
  expect(currentDbContext()).toBeUndefined();
});

it.each([...routes.map(([path]) => path), "/api/v1/torchling/customer/replays"])(
  "rejects missing or mismatched sessions before any query for %s",
  async (path) => {
    const { app, queries } = setup(true, true);
    expect((await app.request(path)).status).toBe(401);
    const r = await app.request(path, {
      headers: { ...headers, "x-rakazo-space-id": "elsewhere" },
    });
    expect(r.status).toBe(403);
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(queries).not.toHaveBeenCalled();
    expect((await setup(false, true).app.request(path, { headers })).status).toBe(404);
  },
);

it("never switches the signed-in member during a legacy request", async () => {
  const { app, queries, requestSession } = setup();
  requestSession.mockResolvedValueOnce({ actor, sessionId: "sid" }).mockResolvedValueOnce({
    actor: { ...actor, userId: "different" },
    sessionId: "sid",
  });
  expect((await app.request("/api/torchling/groups", { headers })).status).toBe(401);
  expect(queries).not.toHaveBeenCalled();
});

it("keeps incompatible customer and draft paths closed without mirroring the entire prefix", async () => {
  const { app } = setup(true, true);
  for (const path of [
    "/api/torchling/customer/channel",
    "/api/torchling/customer/replays",
    "/api/torchling/work-orders",
    "/api/v1/torchling/work-orders",
    "/api/v1/torchling/work",
    "/api/torchling/project-drafts",
  ]) {
    expect((await app.request(path, { headers })).status).toBe(404);
  }
  const replay = "/api/v1/torchling/customer/replays";
  expect((await setup().app.request(replay, { headers })).status).toBe(404);
  expect((await app.request(replay, { headers })).status).toBe(503);
});

it("keeps the customer's external identity separate from an authenticated replay", async () => {
  const { app, queries, requestSession } = setup(true, true, true);
  const external = "/api/v1/nexusone/customer/records";
  expect((await app.request(external, { headers })).status).toBe(403);
  expect((await app.request(external)).status).toBe(403);
  expect(requestSession).not.toHaveBeenCalled();
  const res = await app.request("/api/v1/torchling/customer/replays", { headers });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ records: [] });
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(queries.mock.calls.map(([sql]) => sql)).toEqual([
    "BEGIN",
    expect.stringContaining("customer_exchange("),
    "COMMIT",
    expect.stringContaining("customer_delivery("),
  ]);
});

it.each(["/api/torchling/work", "/api/v1/torchling/bot-access/projects/project/bots"])(
  "rejects a different active organization even with a valid local membership on %s",
  async (path) => {
    const { app, queries, pin } = setup();
    pin.mockResolvedValueOnce({ rows: [] });
    const response = await app.request(path, { headers });
    expect(response.status).toBe(403);
    expect(queries).not.toHaveBeenCalled();
  },
);
