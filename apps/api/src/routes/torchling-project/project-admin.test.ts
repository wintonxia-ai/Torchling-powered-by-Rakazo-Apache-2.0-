import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Actor } from "@rakazo/contracts";
import type { Pool, PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prismaProjectAdminStore } from "./grants.js";
import { mountTorchlingProject } from "./index.js";

const ORG = "company-org";
const ORIGIN = "https://torchling.test";
const PROJECT = "NexusOne alpha";
const SOURCE_ONLY = "proj-no-owner";
const APPROVED_SPACE = "space-project-1";
const SQL_FILE = new URL(
  "../../../../../yansheng/governance/torchling-project.sql",
  import.meta.url,
);

type Role = "owner" | "admin" | "member" | "guest";
type User = { id: string; name: string; deactivated?: boolean };
type Membership = { userId: string; role: Role };
type GrantRow = {
  id: string;
  projectId: string;
  userId: string;
  revision: number;
  grantedByUserId: string;
  grantedAt: Date;
  revokedByUserId: string | null;
  revokedAt: Date | null;
  requestId: string;
  commandHash: string;
  revokeRequestId: string | null;
  revokeCommandHash: string | null;
};
type Receipt = {
  requestId: string;
  action: "grant" | "revoke";
  commandHash: string;
  grantId: string;
  response: unknown;
};
type FakeState = {
  users: User[];
  memberships: Membership[];
  projectSources: string[];
  approvedProjects: { resultId: string; name: string | null }[];
  grants: GrantRow[];
  receipts: Receipt[];
  trace: string[];
  projectLockCalls: { org: string; projectId: string; userId: string }[];
  relationshipLocked?: boolean;
  /** An independent winner row this transaction lost to; never written by the caller itself. */
  winner?: GrantRow;
  /** Simulates a concurrent request that already owns this request id. */
  receiptConflictOnce?: boolean;
};

type GrantBody = {
  ok: boolean;
  changed: boolean;
  replayed: boolean;
  grant: {
    id: string;
    projectId: string;
    memberId: string;
    memberName: string | null;
    revision: number;
    grantedBy: string | null;
    grantedByName: string | null;
    grantedAt: string;
    revokedBy: string | null;
    revokedByName: string | null;
    revokedAt: string | null;
    active: boolean;
    requestId: string;
    revokeRequestId: string | null;
  };
};
type ErrorBody = { error: string; code: string };
type ListBody = {
  ok: boolean;
  projectId: string;
  viewer: { role: string; isEnterpriseAdmin: boolean; isProjectAdmin: boolean };
  admins: GrantBody["grant"][];
  history: GrantBody["grant"][] | null;
};
type MeBody = {
  ok: boolean;
  projectId: string;
  isProjectAdmin: boolean;
  isEnterpriseAdmin: boolean;
  canManage: boolean;
  role: string | null;
  reason: string;
  grantId?: string;
  revision?: number;
  grantedAt?: string;
};
type ProjectsBody = { ok: boolean; projects: { id: string; name: string }[] };

function actor(userId: string): Actor {
  return {
    userId,
    spaceId: "space-1",
    email: `${userId}@torchling.test`,
    isDeploymentOwner: false,
  };
}

function baseState(): FakeState {
  return {
    users: [
      { id: "admin", name: "夏总" },
      { id: "wang", name: "王芳" },
      { id: "li", name: "李明" },
      { id: "guest", name: "访客" },
      { id: "outsider", name: "外企成员" },
    ],
    memberships: [
      { userId: "admin", role: "owner" },
      { userId: "wang", role: "member" },
      { userId: "li", role: "member" },
      { userId: "guest", role: "guest" },
    ],
    projectSources: [PROJECT, SOURCE_ONLY],
    approvedProjects: [
      { resultId: PROJECT, name: null },
      { resultId: APPROVED_SPACE, name: "Agile project" },
    ],
    grants: [],
    receipts: [],
    trace: [],
    projectLockCalls: [],
  };
}

/**
 * A stateful, offline stand-in for the injected Prisma client. It answers only the SQL shapes
 * this feature issues and mutates its own arrays for grant/revoke/receipts, so no database is
 * touched. It deliberately keeps no principals at all: T47 must work from native user ids only.
 */
function fakePrisma(state: FakeState) {
  const user = (id: string | null | undefined) =>
    id === null || id === undefined ? undefined : state.users.find((row) => row.id === id);
  const membership = (id: string) => state.memberships.find((row) => row.userId === id);
  const eligibleMember = (id: string) => {
    const member = membership(id);
    const account = user(id);
    if (!member || !account || account.deactivated) return undefined;
    return member.role === "member" || member.role === "owner" || member.role === "admin"
      ? member
      : undefined;
  };
  const active = (projectId: string, userId: string) =>
    state.grants.find(
      (row) => row.projectId === projectId && row.userId === userId && !row.revokedAt,
    );
  const withNames = (row: GrantRow) => ({
    ...row,
    memberName: user(row.userId)?.name ?? null,
    grantedByName: user(row.grantedByUserId)?.name ?? null,
    revokedByName: row.revokedByUserId ? (user(row.revokedByUserId)?.name ?? null) : null,
  });
  const receiptView = (receipt: Receipt) => ({
    action: receipt.action,
    commandHash: receipt.commandHash,
    grantId: receipt.grantId,
    response: receipt.response,
  });

  const queryRaw = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = strings.join("?");
    if (
      sql.includes("current_setting('app.org_id',true) as org") &&
      sql.includes("current_setting('app.rls_bypass',true) as bypass")
    ) {
      state.trace.push("fence-snapshot");
      return [{ org: "previous-org", bypass: "off" }];
    }
    // `Prisma.raw(fragment)` travels as an interpolated fragment; keep only real parameters.
    const params = values.filter(
      (value) => !(value && typeof value === "object" && "strings" in value),
    );
    if (sql.includes("/* t47:active */") || sql.includes("/* t47:lock-active */")) {
      state.trace.push("active");
    }
    if (sql.includes("/* t47:insert */")) {
      state.trace.push("insert");
      if (!state.relationshipLocked) throw new Error("T47 insert without relationship lock");
    }
    if (sql.includes("/* t47:admin */")) {
      const member = membership(String(params[1]));
      const account = user(String(params[1]));
      if (!member || !account || account.deactivated) return [];
      return ["owner", "admin"].includes(member.role)
        ? [{ role: member.role, userId: account.id, name: account.name }]
        : [];
    }
    if (sql.includes("/* t47:member */")) {
      const member = eligibleMember(String(params[1]));
      return member ? [{ userId: member.userId, name: user(member.userId)?.name ?? "" }] : [];
    }
    if (sql.includes("/* t47:projects */")) {
      const known = new Map<string, string>();

      for (const project of state.approvedProjects)
        known.set(project.resultId, project.name ?? project.resultId);
      return [...known].map(([id, name]) => ({ id, name }));
    }
    if (sql.includes("/* t47:resolve */")) {
      const key = params[1] === "approved-alias" ? PROJECT : params[1];
      const match = state.approvedProjects.find((p) => p.resultId === key);
      return [{ space: match?.resultId ?? null }];
    }
    if (sql.includes("/* t47:project-lock */")) {
      const org = String(params[0]);
      const projectId = String(params[1]);
      const userId = String(params[2]);
      state.projectLockCalls.push({ org, projectId, userId });
      if (!eligibleMember(userId)) return [{ present: false }];
      const present = state.approvedProjects.some((project) => project.resultId === projectId);
      return [{ present }];
    }
    if (sql.includes("/* t47:list-active */")) {
      const projectId = String(params[1]);
      return state.grants
        .filter((row) => row.projectId === projectId && !row.revokedAt)
        .map(withNames);
    }
    if (sql.includes("/* t47:list-history */")) {
      const projectId = String(params[1]);
      return state.grants
        .filter((row) => row.projectId === projectId && row.revokedAt)
        .map(withNames);
    }
    if (sql.includes("/* t47:receipt-get */")) {
      const requestId = String(params[1]);
      const found = state.receipts.find((receipt) => receipt.requestId === requestId);
      return found ? [receiptView(found)] : [];
    }
    if (sql.includes("/* t47:receipt-insert */")) {
      const requestId = String(params[1]);
      if (state.receipts.some((receipt) => receipt.requestId === requestId)) return [];
      const receipt: Receipt = {
        requestId,
        action: String(params[2]) as "grant" | "revoke",
        commandHash: String(params[3]),
        grantId: String(params[4]),
        response: JSON.parse(String(params[5])),
      };
      state.receipts.push(receipt);
      if (state.receiptConflictOnce) {
        state.receiptConflictOnce = false;
        return [];
      }
      return [receiptView(receipt)];
    }
    if (sql.includes("/* t47:active */")) {
      const found = active(String(params[1]), String(params[2]));
      return found ? [withNames(found)] : [];
    }
    if (sql.includes("/* t47:lock-active */")) {
      const found = active(String(params[1]), String(params[2]));
      return found ? [withNames(found)] : [];
    }
    if (sql.includes("/* t47:insert */")) {
      if (state.winner) {
        // The winner is an independent row that committed first; this transaction writes nothing.
        const winner = state.winner;
        state.winner = undefined;
        if (!state.grants.some((row) => row.id === winner.id)) state.grants.push(winner);
        return [];
      }
      if (active(String(params[2]), String(params[3]))) return [];
      const projectId = String(params[2]);
      const userId = String(params[3]);
      // The PM's BEFORE INSERT trigger assigns MAX(revision)+1 across the member's history.
      const revision =
        Math.max(
          0,
          ...state.grants
            .filter((row) => row.projectId === projectId && row.userId === userId)
            .map((row) => row.revision),
        ) + 1;
      const row: GrantRow = {
        id: String(params[0]),
        projectId,
        userId,
        revision,
        grantedByUserId: String(params[4]),
        grantedAt: new Date(),
        revokedByUserId: null,
        revokedAt: null,
        requestId: String(params[5]),
        commandHash: String(params[6]),
        revokeRequestId: null,
        revokeCommandHash: null,
      };
      state.grants.push(row);
      return [row];
    }
    if (sql.includes("/* t47:revoke */")) {
      const found = active(String(params[4]), String(params[5]));
      if (!found || found.revision !== Number(params[6])) return [];
      found.revokedByUserId = String(params[0]);
      found.revokedAt = new Date();
      found.revision += 1;
      found.revokeRequestId = String(params[1]);
      found.revokeCommandHash = String(params[2]);
      return [withNames(found)];
    }
    throw new Error(`Unexpected T47 query: ${sql}`);
  });

  const executeRaw = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = strings.join("?");
    if (sql.startsWith("select set_config('app.org_id'")) {
      if (sql.includes("set_config('app.rls_bypass','off'")) {
        expect(values).toEqual([ORG]);
        state.trace.push("fence-enter");
      } else {
        expect(values).toEqual(["previous-org", "off"]);
        state.trace.push("fence-restore");
      }
      return 1;
    }
    if (
      sql.startsWith("select pg_advisory_xact_lock(") &&
      String(values[0]).startsWith(`doc-fence:${ORG}:`)
    ) {
      state.trace.push(String(values[0]));
      return 1;
    }
    if (sql.startsWith("insert into torchling_governance.a_doc_revocation_fences ")) {
      const [org, kind, key, reason, by] = values;
      expect([org, reason, by]).toEqual([ORG, "project_revoked", "admin"]);
      state.trace.push(`fenced:${kind}:${key}`);
      return 1;
    }
    if (sql === "select pg_notify('doc_fence_changed','')") {
      state.trace.push("fence-notify");
      return 1;
    }
    if (sql.includes("/* t47:lock */")) {
      state.trace.push("request-lock");
      return 1;
    }
    if (sql.includes("/* t47:relationship-lock */")) {
      state.trace.push("relationship-lock");
      state.relationshipLocked = true;
      return 1;
    }
    throw new Error(`Unexpected T47 execute: ${sql}`);
  });

  const client = {
    $transaction: vi.fn(
      async (
        work: (tx: {
          $queryRaw: typeof queryRaw;
          $executeRaw: typeof executeRaw;
        }) => Promise<unknown>,
      ) => work({ $queryRaw: queryRaw, $executeRaw: executeRaw }),
    ),
  };
  return { prisma: client as unknown as PrismaClient, queryRaw };
}

function mount(state: FakeState, session: Actor | null) {
  const { prisma, queryRaw } = fakePrisma(state);
  const app = new Hono();
  mountTorchlingProject(app, {} as Pool, ORIGIN, prisma, async () =>
    session ? { actor: session } : null,
  );
  return { app, queryRaw };
}

function post(app: Hono, path: string, body: unknown, headers: Record<string, string> = {}) {
  return app.request(path, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function get(app: Hono, path: string) {
  return app.request(path, { headers: { origin: ORIGIN } });
}

function grantBody(overrides: Record<string, unknown> = {}) {
  return { requestId: randomUUID(), projectId: PROJECT, memberId: "wang", ...overrides };
}

function revokeBody(overrides: Record<string, unknown> = {}) {
  return {
    requestId: randomUUID(),
    projectId: PROJECT,
    memberId: "wang",
    expectedRevision: 1,
    ...overrides,
  };
}

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

async function grantOnce(app: Hono, body = grantBody()) {
  const response = await post(app, "/api/v1/torchling/project-admins/grant", body);
  expect(response.status).toBe(200);
  return json<GrantBody>(response);
}

async function revokeOnce(app: Hono, body = revokeBody()) {
  const response = await post(app, "/api/v1/torchling/project-admins/revoke", body);
  expect(response.status).toBe(200);
  return json<GrantBody>(response);
}

beforeEach(() => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", ORG);
});

describe("T47 mounting and request guards", () => {
  it("registers nothing when the deployment is not an enrolled Torchling enterprise", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "0");
    const { app } = mount(baseState(), actor("admin"));
    const response = await get(app, `/api/v1/torchling/project-admins/me?projectId=${PROJECT}`);
    expect(response.status).toBe(404);
  });

  it("answers 401 without a session and 413 over the body limit", async () => {
    const { app } = mount(baseState(), null);
    const response = await get(app, `/api/v1/torchling/project-admins/me?projectId=${PROJECT}`);
    expect(response.status).toBe(401);
    expect(await json<ErrorBody>(response)).toMatchObject({ code: "UNAUTHORIZED" });

    const admin = mount(baseState(), actor("admin"));
    const huge = await post(admin.app, "/api/v1/torchling/project-admins/grant", {
      ...grantBody(),
      padding: "x".repeat(20_000),
    });
    expect(huge.status).toBe(413);
  });

  it("rejects a write from another origin and a non-JSON body", async () => {
    const { app } = mount(baseState(), actor("admin"));
    const other = await post(app, "/api/v1/torchling/project-admins/grant", grantBody(), {
      origin: "https://evil.test",
    });
    expect(other.status).toBe(403);
    expect(await json<ErrorBody>(other)).toMatchObject({ code: "ORIGIN_REJECTED" });

    const plain = await app.request("/api/v1/torchling/project-admins/grant", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "text/plain" },
      body: "{}",
    });
    expect(plain.status).toBe(415);
    expect(await json<ErrorBody>(plain)).toMatchObject({ code: "JSON_REQUIRED" });
  });

  it("answers malformed JSON, unknown fields and a non-uuid request id with 400", async () => {
    const { app } = mount(baseState(), actor("admin"));
    const malformed = await app.request("/api/v1/torchling/project-admins/grant", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: "{not json",
    });
    expect(malformed.status).toBe(400);
    expect(await json<ErrorBody>(malformed)).toMatchObject({ code: "INVALID_REQUEST" });

    const extra = await post(app, "/api/v1/torchling/project-admins/grant", {
      ...grantBody(),
      role: "owner",
    });
    expect(extra.status).toBe(400);

    const badId = await post(app, "/api/v1/torchling/project-admins/grant", {
      ...grantBody(),
      requestId: "not-a-uuid",
    });
    expect(badId.status).toBe(400);
  });

  it("requires expectedRevision on revoke", async () => {
    const { app } = mount(baseState(), actor("admin"));
    const response = await post(app, "/api/v1/torchling/project-admins/revoke", {
      requestId: randomUUID(),
      projectId: PROJECT,
      memberId: "wang",
    });
    expect(response.status).toBe(400);
    expect(await json<ErrorBody>(response)).toMatchObject({ code: "INVALID_REQUEST" });
  });
});

describe("T47 grant with native user ids and no principals", () => {
  it("grants an ordinary member who has no governance principal", async () => {
    const state = baseState();
    const { app } = mount(state, actor("admin"));
    const body = await grantOnce(app);
    expect(body).toMatchObject({
      ok: true,
      changed: true,
      replayed: false,
      grant: {
        projectId: PROJECT,
        memberId: "wang",
        memberName: "王芳",
        revision: 1,
        grantedBy: "admin",
        grantedByName: "夏总",
        revokedAt: null,
        active: true,
        revokeRequestId: null,
      },
    });
    expect(state.grants).toHaveLength(1);
    expect(state.grants[0]).toMatchObject({ userId: "wang", grantedByUserId: "admin" });
    expect(state.receipts).toHaveLength(1);
    expect(state.receipts[0]).toMatchObject({ action: "grant", grantId: state.grants[0]?.id });
  });

  it("records a receipt on the existing-relation branch and replays it", async () => {
    const state = baseState();
    const { app } = mount(state, actor("admin"));
    await grantOnce(app);
    const second = grantBody();
    const existing = await grantOnce(app, second);
    expect(existing).toMatchObject({ changed: false, replayed: false });
    expect(state.grants).toHaveLength(1);
    expect(state.receipts).toHaveLength(2);

    const replay = await post(app, "/api/v1/torchling/project-admins/grant", second);
    expect(replay.status).toBe(200);
    expect(await json<GrantBody>(replay)).toMatchObject({
      changed: false,
      replayed: true,
      grant: { memberId: "wang", revision: 1 },
    });
  });

  it("does not restore permission when a recorded grant request is replayed after revocation", async () => {
    const state = baseState();
    const { app } = mount(state, actor("admin"));
    const first = grantBody();
    const second = grantBody();
    await grantOnce(app, first);
    const recorded = await grantOnce(app, second);
    expect(recorded.changed).toBe(false);

    await revokeOnce(app, revokeBody());
    const replay = await post(app, "/api/v1/torchling/project-admins/grant", second);
    expect(replay.status).toBe(200);
    expect(await json<GrantBody>(replay)).toMatchObject({
      changed: false,
      replayed: true,
      grant: { memberId: "wang", active: true },
    });
    // The replay is a historical snapshot, not current permission: query as the member.
    const wang = mount(state, actor("wang"));
    const me = await get(wang.app, `/api/v1/torchling/project-admins/me?projectId=${PROJECT}`);
    expect(await json<MeBody>(me)).toMatchObject({ isProjectAdmin: false });
    expect(state.grants).toHaveLength(1);
    expect(state.grants[0]?.revokedAt).not.toBeNull();
  });

  it("refuses a recorded request id with different content or a different action", async () => {
    const state = baseState();
    const { app } = mount(state, actor("admin"));
    const request = grantBody();
    await grantOnce(app, request);

    const differentContent = await post(app, "/api/v1/torchling/project-admins/grant", {
      ...request,
      memberId: "li",
    });
    expect(differentContent.status).toBe(409);
    expect(await json<ErrorBody>(differentContent)).toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
    });

    const differentAction = await post(app, "/api/v1/torchling/project-admins/revoke", {
      requestId: request.requestId,
      projectId: PROJECT,
      memberId: "wang",
      expectedRevision: 1,
    });
    expect(differentAction.status).toBe(409);
    expect(await json<ErrorBody>(differentAction)).toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
    });
    expect(state.grants).toHaveLength(1);
  });

  it("normalises an upper-case UUID request id before locking and storing", async () => {
    const state = baseState();
    const { app } = mount(state, actor("admin"));
    const request = grantBody({ requestId: randomUUID().toUpperCase() });
    const created = await grantOnce(app, request);
    expect(created.changed).toBe(true);
    expect(state.receipts[0]?.requestId).toBe(String(request.requestId).toLowerCase());

    const replay = await post(app, "/api/v1/torchling/project-admins/grant", {
      ...request,
      requestId: String(request.requestId).toLowerCase(),
    });
    expect(replay.status).toBe(200);
    expect(await json<GrantBody>(replay)).toMatchObject({ changed: false, replayed: true });
  });

  it("returns the independent winner and records a receipt for that winner", async () => {
    const state = baseState();
    const winner: GrantRow = {
      id: "winner-grant",
      projectId: PROJECT,
      userId: "wang",
      revision: 1,
      grantedByUserId: "admin",
      grantedAt: new Date(),
      revokedByUserId: null,
      revokedAt: null,
      requestId: randomUUID(),
      commandHash: "winner-hash",
      revokeRequestId: null,
      revokeCommandHash: null,
    };
    state.winner = winner;
    const { app } = mount(state, actor("admin"));
    const body = await grantOnce(app);
    expect(body).toMatchObject({ changed: false, replayed: false, grant: { id: "winner-grant" } });
    const receipt = state.receipts.find((row) => row.action === "grant");
    expect(receipt?.grantId).toBe("winner-grant");
    expect(receipt?.response).toMatchObject({ grant: { id: "winner-grant" } });
    expect(state.grants).toHaveLength(1);
  });

  it("takes the relationship lock before reading or writing the active relation", async () => {
    const state = baseState();
    const { app } = mount(state, actor("admin"));
    await grantOnce(app);
    const request = state.trace.indexOf("request-lock");
    const relationship = state.trace.indexOf("relationship-lock");
    const active = state.trace.indexOf("active");
    expect(request).toBeGreaterThanOrEqual(0);
    expect(relationship).toBeGreaterThan(request);
    expect(active).toBeGreaterThan(relationship);
    expect(state.trace.indexOf("insert")).toBeGreaterThan(relationship);

    state.trace = [];
    await revokeOnce(app);
    expect(state.trace.indexOf("request-lock")).toBeGreaterThanOrEqual(0);
    expect(state.trace.indexOf("relationship-lock")).toBeGreaterThan(
      state.trace.indexOf("request-lock"),
    );
    expect(state.trace.indexOf("active")).toBeGreaterThan(state.trace.indexOf("relationship-lock"));
  });

  it("refuses a legacy placeholder receipt instead of replaying or re-granting", async () => {
    const state = baseState();
    const { app } = mount(state, actor("admin"));
    const request = grantBody();
    await grantOnce(app, request);
    const receipt = state.receipts.find(
      (row) => row.requestId === String(request.requestId).toLowerCase(),
    );
    if (receipt) receipt.response = { legacy: true, reason: "LEGACY_RECEIPT_UNAVAILABLE" };

    const replay = await post(app, "/api/v1/torchling/project-admins/grant", request);
    expect(replay.status).toBe(409);
    expect(await json<ErrorBody>(replay)).toMatchObject({
      code: "IDEMPOTENCY_RECEIPT_UNAVAILABLE",
    });
    expect(state.grants).toHaveLength(1);
    expect(state.grants[0]?.revokedAt).toBeNull();
  });

  it("replays the receipt winner when its own receipt insert lost the request race", async () => {
    const state = baseState();
    state.receiptConflictOnce = true;
    const { app } = mount(state, actor("admin"));
    const body = await grantOnce(app);
    expect(body).toMatchObject({ changed: false, replayed: true });
    expect(state.grants).toHaveLength(1);
  });

  it("refuses an ordinary member and a project lead acting as admin", async () => {
    const state = baseState();
    const admin = mount(state, actor("admin"));
    await grantOnce(admin.app);
    const lead = mount(state, actor("wang"));
    const asLead = await post(lead.app, "/api/v1/torchling/project-admins/grant", {
      ...grantBody(),
      memberId: "li",
    });
    expect(asLead.status).toBe(403);
    expect(await json<ErrorBody>(asLead)).toMatchObject({ code: "ENTERPRISE_ADMIN_REQUIRED" });
    const ordinary = mount(state, actor("li"));
    const asMember = await post(ordinary.app, "/api/v1/torchling/project-admins/grant", {
      ...grantBody(),
      memberId: "li",
    });
    expect(asMember.status).toBe(403);
  });

  it("rejects a source with no approved enterprise space", async () => {
    const { app } = mount(baseState(), actor("admin"));
    const res = await post(
      app,
      "/api/v1/torchling/project-admins/grant",
      grantBody({ projectId: SOURCE_ONLY }),
    );
    expect(res.status).toBe(404);
  });

  it("resolves an approved source before taking the project relationship lock", async () => {
    const state = baseState();
    const { app } = mount(state, actor("admin"));
    const first = await grantOnce(app, grantBody({ projectId: "approved-alias" }));
    expect(first.grant.projectId).toBe(PROJECT);
    expect(state.projectLockCalls.at(-1)?.projectId).toBe(PROJECT);
    const second = await grantOnce(
      app,
      grantBody({ projectId: PROJECT, requestId: crypto.randomUUID() }),
    );
    expect(second.changed).toBe(false);
    expect(state.grants).toHaveLength(1);
  });

  it("accepts an approved project by its Space id and name snapshot", async () => {
    const { app } = mount(baseState(), actor("admin"));
    const body = await grantOnce(app, grantBody({ projectId: APPROVED_SPACE }));
    expect(body.grant.projectId).toBe(APPROVED_SPACE);
    expect(body.grant.memberId).toBe("wang");
  });

  it("passes the acting member to the project lock and rejects non-members there", async () => {
    const state = baseState();
    const { app } = mount(state, actor("admin"));
    await grantOnce(app);
    expect(state.projectLockCalls.at(-1)).toMatchObject({
      org: ORG,
      projectId: PROJECT,
      userId: "admin",
    });

    const { prisma } = fakePrisma(state);
    const store = prismaProjectAdminStore(prisma);
    await expect(
      store.transaction((tx) => tx.projectInEnterprise(ORG, PROJECT, "outsider")),
    ).resolves.toBe(false);
    await expect(
      store.transaction((tx) => tx.projectInEnterprise(ORG, PROJECT, "wang")),
    ).resolves.toBe(true);
  });

  it("refuses an unknown project and an unknown, guest or deactivated member", async () => {
    const state = baseState();
    const li = state.users.find((candidate) => candidate.id === "li");
    if (li) li.deactivated = true;
    const { app } = mount(state, actor("admin"));
    const unknownProject = await post(app, "/api/v1/torchling/project-admins/grant", {
      ...grantBody(),
      projectId: "unknown",
    });
    expect(unknownProject.status).toBe(404);
    expect(await json<ErrorBody>(unknownProject)).toMatchObject({ code: "PROJECT_NOT_FOUND" });

    for (const memberId of ["stranger", "guest", "li"]) {
      const response = await post(app, "/api/v1/torchling/project-admins/grant", {
        ...grantBody(),
        memberId,
      });
      expect(response.status).toBe(404);
      expect(await json<ErrorBody>(response)).toMatchObject({ code: "MEMBER_NOT_FOUND" });
    }
  });
});

describe("T47 versioned revoke and revision history", () => {
  it("revokes exactly the expected revision and writes both revocation columns", async () => {
    const state = baseState();
    const { app } = mount(state, actor("admin"));
    await grantOnce(app);
    const request = revokeBody();
    const response = await post(app, "/api/v1/torchling/project-admins/revoke", request);
    expect(response.status).toBe(200);
    expect(await json<GrantBody>(response)).toMatchObject({
      changed: true,
      replayed: false,
      grant: {
        memberId: "wang",
        revision: 2,
        grantedBy: "admin",
        revokedBy: "admin",
        revokedByName: "夏总",
        active: false,
        requestId: expect.any(String),
        revokeRequestId: request.requestId,
      },
    });
    expect(state.receipts.some((receipt) => receipt.action === "revoke")).toBe(true);
    expect(state.grants[0]).toMatchObject({ revision: 2, revokeRequestId: request.requestId });
    expect(state.trace.slice(state.trace.indexOf("fence-snapshot"))).toEqual([
      "fence-snapshot",
      "fence-enter",
      `doc-fence:${ORG}:project:${PROJECT}`,
      `fenced:project:${PROJECT}`,
      `doc-fence:${ORG}:user_all:wang`,
      "fenced:user_all:wang",
      "fence-notify",
      "fence-restore",
    ]);
  });

  it("uses the DB trigger revision on re-grant: 1 -> 2 -> 3", async () => {
    const state = baseState();
    const { app } = mount(state, actor("admin"));
    const first = await grantOnce(app);
    expect(first.grant.revision).toBe(1);
    const revoked = await revokeOnce(app, revokeBody({ expectedRevision: 1 }));
    expect(revoked.grant.revision).toBe(2);
    const regranted = await grantOnce(app, grantBody());
    expect(regranted.grant.revision).toBe(3);

    const stale = await post(
      app,
      "/api/v1/torchling/project-admins/revoke",
      revokeBody({ expectedRevision: 1 }),
    );
    expect(stale.status).toBe(409);
    expect(await json<ErrorBody>(stale)).toMatchObject({ code: "STALE_REVISION" });

    const fresh = await revokeOnce(app, revokeBody({ expectedRevision: 3 }));
    expect(fresh.grant.revision).toBe(4);
    const revisions = state.grants.map((grant) => grant.revision);
    expect(new Set(revisions).size).toBe(revisions.length);
  });

  it("refuses a stale expectedRevision and leaves the grant active", async () => {
    const state = baseState();
    const { app } = mount(state, actor("admin"));
    await grantOnce(app);
    const response = await post(
      app,
      "/api/v1/torchling/project-admins/revoke",
      revokeBody({ expectedRevision: 9 }),
    );
    expect(response.status).toBe(409);
    expect(await json<ErrorBody>(response)).toMatchObject({ code: "STALE_REVISION" });
    expect(state.grants[0]?.revokedAt).toBeNull();
  });

  it("replays the same revoke request and refuses different content", async () => {
    const state = baseState();
    const { app } = mount(state, actor("admin"));
    await grantOnce(app);
    const request = revokeBody();
    await revokeOnce(app, request);
    const replay = await post(app, "/api/v1/torchling/project-admins/revoke", request);
    expect(replay.status).toBe(200);
    expect(await json<GrantBody>(replay)).toMatchObject({
      changed: false,
      replayed: true,
      grant: { revision: 2, active: false },
    });

    const conflict = await post(app, "/api/v1/torchling/project-admins/revoke", {
      ...request,
      expectedRevision: 2,
    });
    expect(conflict.status).toBe(409);
    expect(await json<ErrorBody>(conflict)).toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    expect(state.grants[0]?.revision).toBe(2);
  });

  it("answers 404 when there is no active relation", async () => {
    const { app } = mount(baseState(), actor("admin"));
    const response = await post(app, "/api/v1/torchling/project-admins/revoke", revokeBody());
    expect(response.status).toBe(404);
    expect(await json<ErrorBody>(response)).toMatchObject({
      code: "PROJECT_ADMIN_GRANT_NOT_ACTIVE",
    });
  });

  it("revokes after the member left the company and after deactivation", async () => {
    const state = baseState();
    const { app } = mount(state, actor("admin"));
    await grantOnce(app);
    state.memberships = state.memberships.filter((row) => row.userId !== "wang");
    const wang = state.users.find((candidate) => candidate.id === "wang");
    if (wang) wang.deactivated = true;
    const response = await post(app, "/api/v1/torchling/project-admins/revoke", revokeBody());
    expect(response.status).toBe(200);
    expect((await json<GrantBody>(response)).grant.active).toBe(false);
  });

  it("refuses an ordinary member on revoke", async () => {
    const state = baseState();
    const admin = mount(state, actor("admin"));
    await grantOnce(admin.app);
    const ordinary = mount(state, actor("wang"));
    const refused = await post(
      ordinary.app,
      "/api/v1/torchling/project-admins/revoke",
      revokeBody(),
    );
    expect(refused.status).toBe(403);
  });
});

describe("T47 current permission", () => {
  it("reports an active grant and stops reporting it immediately after revocation", async () => {
    const state = baseState();
    const admin = mount(state, actor("admin"));
    await grantOnce(admin.app);
    const wang = mount(state, actor("wang"));
    const before = await get(wang.app, `/api/v1/torchling/project-admins/me?projectId=${PROJECT}`);
    expect(await json<MeBody>(before)).toMatchObject({
      isProjectAdmin: true,
      role: "project_admin",
      reason: "ACTIVE_GRANT",
    });
    expect(state.projectLockCalls.at(-1)?.userId).toBe("wang");

    await post(admin.app, "/api/v1/torchling/project-admins/revoke", revokeBody());
    const after = await get(wang.app, `/api/v1/torchling/project-admins/me?projectId=${PROJECT}`);
    expect(await json<MeBody>(after)).toMatchObject({
      isProjectAdmin: false,
      role: null,
      reason: "NO_ACTIVE_GRANT",
    });
  });

  it("scopes the permission to the project it was granted for", async () => {
    const state = baseState();
    const admin = mount(state, actor("admin"));
    await grantOnce(admin.app);
    const wang = mount(state, actor("wang"));
    const other = await get(
      wang.app,
      `/api/v1/torchling/project-admins/me?projectId=${encodeURIComponent(APPROVED_SPACE)}`,
    );
    expect(await json<MeBody>(other)).toMatchObject({
      isProjectAdmin: false,
      reason: "NO_ACTIVE_GRANT",
    });
  });

  it("reports an unknown project without leaking anything", async () => {
    const { app } = mount(baseState(), actor("wang"));
    const response = await get(
      app,
      "/api/v1/torchling/project-admins/me?projectId=unknown-project",
    );
    expect(response.status).toBe(200);
    expect(await json<MeBody>(response)).toMatchObject({
      isProjectAdmin: false,
      reason: "PROJECT_NOT_IN_ENTERPRISE",
    });
  });

  it("tells an enterprise admin they can manage without being a project lead", async () => {
    const { app } = mount(baseState(), actor("admin"));
    const response = await get(app, `/api/v1/torchling/project-admins/me?projectId=${PROJECT}`);
    expect(await json<MeBody>(response)).toMatchObject({
      isProjectAdmin: false,
      isEnterpriseAdmin: true,
      canManage: true,
      reason: "NO_ACTIVE_GRANT",
    });
  });

  it("refuses a guest or a user outside the enterprise", async () => {
    const guest = mount(baseState(), actor("guest"));
    const guestResponse = await get(
      guest.app,
      `/api/v1/torchling/project-admins/me?projectId=${PROJECT}`,
    );
    expect(guestResponse.status).toBe(403);
    expect(await json<ErrorBody>(guestResponse)).toMatchObject({
      code: "ENTERPRISE_MEMBER_REQUIRED",
    });

    const outsider = mount(baseState(), actor("outsider"));
    const outsiderResponse = await get(
      outsider.app,
      `/api/v1/torchling/project-admins/me?projectId=${PROJECT}`,
    );
    expect(outsiderResponse.status).toBe(403);
  });
});

describe("T47 project list", () => {
  it("lets an enterprise admin read active leads and separately request history", async () => {
    const state = baseState();
    const { app } = mount(state, actor("admin"));
    await grantOnce(app, grantBody({ memberId: "li" }));
    await grantOnce(app, grantBody({ memberId: "wang" }));
    await post(app, "/api/v1/torchling/project-admins/revoke", revokeBody({ memberId: "li" }));
    const response = await get(
      app,
      `/api/v1/torchling/project-admins?projectId=${encodeURIComponent(PROJECT)}&includeHistory=1`,
    );
    expect(response.status).toBe(200);
    const body = await json<ListBody>(response);
    expect(body.viewer).toEqual({
      role: "enterprise_admin",
      isEnterpriseAdmin: true,
      isProjectAdmin: false,
    });
    expect(body.admins.map((grant) => grant.memberId)).toEqual(["wang"]);
    expect(body.history?.map((grant) => grant.memberId)).toEqual(["li"]);
  });

  it("lets a project lead read active leads but never history", async () => {
    const state = baseState();
    const admin = mount(state, actor("admin"));
    await grantOnce(admin.app);
    const wang = mount(state, actor("wang"));
    const response = await get(
      wang.app,
      `/api/v1/torchling/project-admins?projectId=${encodeURIComponent(PROJECT)}&includeHistory=1`,
    );
    expect(response.status).toBe(200);
    const body = await json<ListBody>(response);
    expect(body.viewer.role).toBe("project_admin");
    expect(body.admins.map((grant) => grant.memberId)).toEqual(["wang"]);
    expect(body.history).toBeNull();
    expect(state.projectLockCalls.at(-1)?.userId).toBe("wang");
  });

  it("rechecks project ownership for a lead and hides a project that left the enterprise", async () => {
    const state = baseState();
    const admin = mount(state, actor("admin"));
    await grantOnce(admin.app);
    const wang = mount(state, actor("wang"));
    state.projectSources = state.projectSources.filter((id) => id !== PROJECT);
    state.approvedProjects = state.approvedProjects.filter(
      (project) => project.resultId !== PROJECT,
    );

    const leadList = await get(
      wang.app,
      `/api/v1/torchling/project-admins?projectId=${encodeURIComponent(PROJECT)}`,
    );
    expect(leadList.status).toBe(403);
    expect(await json<ErrorBody>(leadList)).toMatchObject({
      code: "PROJECT_ADMIN_READ_FORBIDDEN",
    });

    const adminList = await get(
      admin.app,
      `/api/v1/torchling/project-admins?projectId=${encodeURIComponent(PROJECT)}`,
    );
    expect(adminList.status).toBe(404);

    const me = await get(wang.app, `/api/v1/torchling/project-admins/me?projectId=${PROJECT}`);
    expect(await json<MeBody>(me)).toMatchObject({
      isProjectAdmin: false,
      reason: "PROJECT_NOT_IN_ENTERPRISE",
    });
  });

  it("refuses ordinary members, guests and outsiders", async () => {
    const state = baseState();
    for (const userId of ["li", "guest", "outsider"]) {
      const { app } = mount(state, actor(userId));
      const response = await get(
        app,
        `/api/v1/torchling/project-admins?projectId=${encodeURIComponent(PROJECT)}`,
      );
      expect(response.status).toBe(403);
    }
  });

  it("answers 404 for an admin asking about a project outside the enterprise", async () => {
    const { app } = mount(baseState(), actor("admin"));
    const response = await get(app, "/api/v1/torchling/project-admins?projectId=unknown-project");
    expect(response.status).toBe(404);
    expect(await json<ErrorBody>(response)).toMatchObject({ code: "PROJECT_NOT_FOUND" });
  });

  it("requires projectId", async () => {
    const { app } = mount(baseState(), actor("admin"));
    const response = await get(app, "/api/v1/torchling/project-admins");
    expect(response.status).toBe(400);
    expect(await json<ErrorBody>(response)).toMatchObject({ code: "INVALID_REQUEST" });
  });
});

describe("T47 project candidates", () => {
  it("lists only approved project Space ids", async () => {
    const { app } = mount(baseState(), actor("admin"));
    const response = await get(app, "/api/v1/torchling/projects");
    expect(response.status).toBe(200);
    const ids = (await json<ProjectsBody>(response)).projects.map((project) => project.id).sort();
    expect(ids).toEqual([APPROVED_SPACE, PROJECT].sort());
  });

  it("refuses non-admins", async () => {
    const wang = mount(baseState(), actor("wang"));
    const response = await get(wang.app, "/api/v1/torchling/projects");
    expect(response.status).toBe(403);
    expect(await json<ErrorBody>(response)).toMatchObject({ code: "ENTERPRISE_ADMIN_REQUIRED" });
  });
});

describe("T47 SQL static validation", () => {
  it("keeps the receipt table, grants, trigger, rename guard and backfill guards", () => {
    const sql = readFileSync(SQL_FILE, "utf8");
    for (const fragment of [
      "CREATE TABLE IF NOT EXISTS torchling_governance.project_admin_grant_request",
      "PRIMARY KEY (org_id, request_id)",
      "GRANT SELECT, INSERT ON torchling_governance.project_admin_grant_request TO rakazo_app",
      "next_project_admin_revision",
      "CREATE TRIGGER assign_project_admin_revision",
      "GRANT SELECT,INSERT",
      "RAISE EXCEPTION",
      "DROP COLUMN IF EXISTS granted_by",
      "CREATE UNIQUE INDEX IF NOT EXISTS project_admin_grant_active",
      "project_admin_grant_request_uq",
      "ALTER INDEX torchling_governance.project_admin_grant_request",
      "existing = 'i'",
      "c.relkind = 'r'",
      "LEGACY_RECEIPT_UNAVAILABLE",
      "ON CONFLICT (org_id, request_id) DO NOTHING",
      "CREATE OR REPLACE FUNCTION torchling_governance.lock_project_admin_project",
      "SECURITY DEFINER",
      "SET search_path = pg_catalog",
      "FROM public.member m",
      'u."deactivatedAt" IS NULL',
      "REVOKE ALL ON FUNCTION torchling_governance.lock_project_admin_project(text, text, text) FROM PUBLIC",
      "GRANT EXECUTE ON FUNCTION torchling_governance.lock_project_admin_project(text, text, text) TO rakazo_app",
    ]) {
      expect(sql).toContain(fragment);
    }
    // The renamed index must be created before the receipt table that used to collide with it.
    const indexAt = sql.indexOf("CREATE UNIQUE INDEX IF NOT EXISTS project_admin_grant_request_uq");
    const tableAt = sql.indexOf(
      "CREATE TABLE IF NOT EXISTS torchling_governance.project_admin_grant_request",
    );
    expect(indexAt).toBeGreaterThanOrEqual(0);
    expect(tableAt).toBeGreaterThan(indexAt);
    const lockFunction = "CREATE OR REPLACE FUNCTION torchling_governance.resolve_admin_space";
    const functionStart = sql.indexOf(lockFunction);
    const functionEnd = sql.indexOf("$$;", functionStart);
    expect(functionStart).toBeGreaterThanOrEqual(0);
    const functionSql = sql.slice(functionStart, functionEnd);
    expect(functionSql).not.toContain("FROM torchling_governance.project_sources s");
    expect(functionSql).toContain("FROM torchling_governance.workspace_requests w");
    expect(functionSql).toContain('s."organizationId"=w.org');
    expect(functionSql).toContain("w.result_id=p_project OR w.source=p_project");
    expect(functionSql).toMatch(/workspace_requests w[\s\S]*?FOR SHARE/);
    expect((functionSql.match(/FOR SHARE/g) ?? []).length).toBe(2);
    expect(sql).not.toContain(
      "CREATE UNIQUE INDEX IF NOT EXISTS project_admin_grant_request ON torchling_governance.project_admin_grant",
    );
    // The receipt table only needs SELECT + INSERT; a row lock would need UPDATE.
    expect(sql).not.toMatch(/GRANT[^;]*UPDATE[^;]*project_admin_grant_request/s);
    // The fact tables must not gain UPDATE for the runtime role.
    expect(sql).not.toMatch(/GRANT[^;]*UPDATE[^;]*(project_sources|workspace_requests)/s);

    // The receipt query is append-only and must not take a row lock (needs UPDATE under least privilege).
    const store = readFileSync(new URL("./grants.ts", import.meta.url), "utf8");
    expect(store).toContain("FOR SHARE");
    expect(store).toContain("/* t47:receipt-insert */");
    expect(store).toContain("/* t47:relationship-lock */");
    expect(store).toContain("lockRelationship");
    expect(store).toContain("/* t47:project-lock */");
    expect(store).toContain("lock_project_admin_project");
    expect(store).not.toContain("/* t47:project-source */");
    expect(store).not.toContain("/* t47:project-workspace */");
    const receiptStart = store.indexOf("/* t47:receipt-get */");
    expect(receiptStart).toBeGreaterThanOrEqual(0);
    const receiptEnd = store.indexOf("`", receiptStart);
    expect(store.slice(receiptStart, receiptEnd)).not.toContain("FOR SHARE");
  });
});
