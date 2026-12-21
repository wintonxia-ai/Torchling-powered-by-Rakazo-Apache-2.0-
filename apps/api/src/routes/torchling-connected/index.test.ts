import type { Actor } from "@rakazo/contracts";
import type { Pool, PrismaClient } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import { Hono } from "hono";
import { beforeEach, expect, it, vi } from "vitest";
import { mountTorchlingConnected } from "./index.js";

const ORG = "company-org";
const PRIVATE = "space-private";
const PROJECT = "space-project";

type Row = {
  id: string;
  provider: string;
  displayName: string;
  status: string;
  spaceId: string;
  userId: string;
  organizationId?: string | null;
  providerRef?: string;
  secretId?: string;
  metadata?: unknown;
};

type State = {
  privateSpace: string | null;
  rows: Row[];
  poolError?: Error;
  prismaError?: Error;
};

type AccountsBody = {
  uid: string;
  spaceId: string;
  section: "mail" | "calendar";
  accounts: { id: string; displayName: string; providerLabel: string; state: string }[];
  content: { available: boolean; reason?: string };
};

type ErrorBody = { error: string; code: string };

function actor(userId = "admin", spaceId = PRIVATE): Actor {
  return {
    userId,
    spaceId,
    email: `${userId}@torchling.test`,
    isDeploymentOwner: false,
  };
}

function row(overrides: Partial<Row>): Row {
  return {
    id: "own-mail",
    provider: "gmail",
    displayName: "工作邮箱",
    status: "connected",
    spaceId: PRIVATE,
    userId: "admin",
    ...overrides,
  };
}

function baseState(): State {
  return {
    privateSpace: PRIVATE,
    rows: [
      row({ id: "own-mail" }),
      row({ id: "own-cal", provider: "googlecalendar", displayName: "工作日历" }),
      row({ id: "pending", displayName: "待授权邮箱", status: "pending" }),
      row({ id: "stale", displayName: "过期邮箱", status: "error" }),
      row({ id: "revoked", provider: "outlook", displayName: "已断邮箱", status: "revoked" }),
      row({ id: "another-space", displayName: "项目空间邮箱", spaceId: PROJECT }),
      row({ id: "another-user", displayName: "别人的邮箱", userId: "li" }),
      row({ id: "shared", displayName: "企业邮箱", organizationId: "org-1" }),
    ],
  };
}

function fakePool(state: State) {
  const queries: { sql: string; values: unknown[] }[] = [];
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    queries.push({ sql, values: values ?? [] });
    if (state.poolError) throw state.poolError;
    return { rows: state.privateSpace ? [{ space: state.privateSpace }] : [] };
  });
  return { query, queries };
}

function fakePrisma(state: State) {
  const findMany = vi.fn(
    async (args: { where: { spaceId: string; userId: string; organizationId: null } }) => {
      if (state.prismaError) throw state.prismaError;
      return state.rows
        .filter(
          (entry) =>
            entry.spaceId === args.where.spaceId &&
            entry.userId === args.where.userId &&
            (args.where.organizationId === null ? entry.organizationId == null : true),
        )
        .map((entry) => ({
          id: entry.id,
          provider: entry.provider,
          displayName: entry.displayName,
          status: entry.status,
        }));
    },
  );
  return { findMany };
}

function mount(state: State, session: Actor | null) {
  const pool = fakePool(state);
  const { findMany } = fakePrisma(state);
  const app = new Hono();
  mountTorchlingConnected(
    app,
    { query: pool.query } as unknown as Pool,
    { connection: { findMany } } as unknown as PrismaClient,
    async () => (session ? { actor: session } : null),
  );
  return { app, findMany, queries: pool.queries };
}

/** The app.ts middleware runs the route inside this tenant context after resolving the session. */
function get(
  app: Hono,
  path: string,
  options: {
    session?: Actor | null;
    tenantSpace?: string;
    tenantUser?: string;
    header?: string;
  } = {},
) {
  const session = options.session === undefined ? actor() : options.session;
  if (!session) return app.request(path);
  const tenantSpace = options.tenantSpace ?? session.spaceId;
  const header = options.header ?? tenantSpace;
  return runAsTenant({ spaceId: tenantSpace, userId: options.tenantUser ?? session.userId }, () =>
    app.request(path, { headers: { "x-rakazo-space-id": header } }),
  );
}

const json = async <T>(response: Response): Promise<T> => (await response.json()) as T;
const accountsPath = "/api/v1/torchling/connected/accounts";

beforeEach(() => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", ORG);
});

it("asks for a session before reading anything", async () => {
  const { app, findMany } = mount(baseState(), null);
  const response = await get(app, `${accountsPath}?section=mail`, { session: null });
  expect(response.status).toBe(401);
  expect(await json<ErrorBody>(response)).toEqual({
    code: "UNAUTHENTICATED",
    error: "请先登录炬灵",
  });
  expect(findMany).not.toHaveBeenCalled();
});

it("refuses a request without the Torchling tenant context", async () => {
  const state = baseState();
  const { app, findMany } = mount(state, actor("admin"));
  const response = await app.request(`${accountsPath}?section=mail`, {
    headers: { "x-rakazo-space-id": PRIVATE },
  });
  expect(response.status).toBe(403);
  expect(await json<ErrorBody>(response)).toMatchObject({ code: "NO_TENANT" });
  expect(findMany).not.toHaveBeenCalled();
});

it("refuses when the tenant account differs from the session account", async () => {
  const { app, findMany } = mount(baseState(), actor("admin"));
  const response = await get(app, `${accountsPath}?section=mail`, { tenantUser: "li" });
  expect(response.status).toBe(403);
  expect(await json<ErrorBody>(response)).toMatchObject({ code: "ACCOUNT_CHANGED" });
  expect(findMany).not.toHaveBeenCalled();
});

it("refuses any workspace other than the member's private workspace", async () => {
  const { app, findMany, queries } = mount(baseState(), actor("admin", PROJECT));
  const response = await get(app, `${accountsPath}?section=mail`, {
    session: actor("admin", PROJECT),
    tenantSpace: PROJECT,
  });
  expect(response.status).toBe(403);
  expect(await json<ErrorBody>(response)).toMatchObject({ code: "SPACE_NOT_ALLOWED" });
  expect(queries).toHaveLength(1);
  expect(queries[0]?.values).toEqual([ORG, "admin"]);
  expect(findMany).not.toHaveBeenCalled();
});

it("refuses a declared space that differs from the resolved tenant space", async () => {
  const { app, findMany } = mount(baseState(), actor());
  const response = await get(app, `${accountsPath}?section=mail`, {
    header: PROJECT,
    tenantSpace: PRIVATE,
  });
  expect(response.status).toBe(403);
  expect(await json<ErrorBody>(response)).toMatchObject({ code: "SPACE_NOT_ALLOWED" });
  expect(findMany).not.toHaveBeenCalled();
});

it("answers 409 when the member has no private workspace", async () => {
  const state = { ...baseState(), privateSpace: null };
  const { app, findMany } = mount(state, actor());
  const response = await get(app, `${accountsPath}?section=mail`);
  expect(response.status).toBe(409);
  expect(await json<ErrorBody>(response)).toMatchObject({ code: "NO_PRIVATE_SPACE" });
  expect(findMany).not.toHaveBeenCalled();
});

it("rejects a missing or unknown section", async () => {
  const { app } = mount(baseState(), actor());
  const missing = await get(app, accountsPath);
  expect(missing.status).toBe(400);
  expect(await json<ErrorBody>(missing)).toMatchObject({ code: "INVALID_SECTION" });
  const unknown = await get(app, `${accountsPath}?section=drive`);
  expect(unknown.status).toBe(400);
  expect(await json<ErrorBody>(unknown)).toMatchObject({ code: "INVALID_SECTION" });
});

it("lists only the caller's own private connections and maps real states", async () => {
  const { app, findMany } = mount(baseState(), actor());
  const response = await get(app, `${accountsPath}?section=mail`);
  expect(response.status).toBe(200);
  const body = await json<AccountsBody>(response);
  expect(body.uid).toBe("admin");
  expect(body.spaceId).toBe(PRIVATE);
  expect(body.section).toBe("mail");
  expect(body.content).toEqual({ available: false, reason: "no_safe_read_channel" });
  expect(body.accounts.map((account) => account.id)).toEqual([
    "own-mail",
    "pending",
    "stale",
    "revoked",
  ]);
  expect(body.accounts.map((account) => account.state)).toEqual([
    "connected",
    "pending",
    "expired",
    "revoked",
  ]);
  expect(body.accounts[0]?.providerLabel).toBe("Gmail");
  expect(findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { spaceId: PRIVATE, userId: "admin", organizationId: null },
      select: { id: true, provider: true, displayName: true, status: true },
    }),
  );
});

it("keeps calendar providers out of the mail entry and mail out of the calendar entry", async () => {
  const { app } = mount(baseState(), actor());
  const calendar = await json<AccountsBody>(await get(app, `${accountsPath}?section=calendar`));
  expect(calendar.accounts.map((account) => account.id)).toEqual(["own-cal"]);
  expect(calendar.accounts[0]?.providerLabel).toBe("Google 日历");
});

it("returns no authorization internals and no provider slug", async () => {
  const state = baseState();
  state.rows[0] = {
    ...row({ id: "own-mail" }),
    providerRef: "apn_secret_ref",
    secretId: "secret-id",
    metadata: { account: "someone@example.test" },
  };
  const { app } = mount(state, actor());
  const response = await get(app, `${accountsPath}?section=mail`);
  const text = await response.text();
  expect(text).not.toContain("apn_secret_ref");
  expect(text).not.toContain("secret-id");
  expect(text).not.toContain("someone@example.test");
  expect(text).not.toContain('"provider"');
  expect(text).not.toContain("organizationId");
  expect(text).not.toContain("userId");
  const body = JSON.parse(text) as AccountsBody;
  expect(Object.keys(body.accounts[0] ?? {}).sort()).toEqual([
    "displayName",
    "id",
    "providerLabel",
    "state",
  ]);
});

it("closes the content channel instead of serving mail or calendar content", async () => {
  const { app } = mount(baseState(), actor());
  for (const path of ["/api/v1/torchling/connected/mail", "/api/v1/torchling/connected/calendar"]) {
    const response = await get(app, `${path}?accountId=own-mail`);
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain("工作邮箱");
  }
});

it("answers 500 with a generic body when the read fails", async () => {
  const prisma = baseState();
  prisma.prismaError = new Error("relation connection does not exist");
  const prismaApp = mount(prisma, actor());
  const prismaResponse = await get(prismaApp.app, `${accountsPath}?section=mail`);
  expect(prismaResponse.status).toBe(500);
  const prismaBody = await prismaResponse.text();
  expect(prismaBody).toContain("READ_FAILED");
  expect(prismaBody).not.toContain("relation connection");

  const pool = baseState();
  pool.poolError = new Error("pool exploded");
  const poolApp = mount(pool, actor());
  const poolResponse = await get(poolApp.app, `${accountsPath}?section=mail`);
  expect(poolResponse.status).toBe(500);
  expect(await poolResponse.text()).not.toContain("pool exploded");
});

it("mounts nothing outside a Torchling deployment", async () => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "0");
  const { app } = mount(baseState(), actor());
  const response = await get(app, `${accountsPath}?section=mail`);
  expect(response.status).toBe(404);
});
