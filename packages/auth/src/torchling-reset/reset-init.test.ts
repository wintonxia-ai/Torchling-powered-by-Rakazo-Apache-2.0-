import { deferred } from "@rakazo/core/test-async";
import type * as Db from "@rakazo/db";
import { bootstrapUserSpace, recordSecurityEvent } from "@rakazo/db";
import { memoryAdapter } from "better-auth/adapters/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAuth } from "../index.js";
import { initializeInvitedAccount } from "./reset-init.js";

vi.mock("better-auth/adapters/prisma", () => ({
  prismaAdapter: (prisma: { authData: Record<string, unknown[]> }) =>
    memoryAdapter(prisma.authData),
}));

// Exercise the real ensureCompanyHome and createPrivateAiTeam, including their template choices.
vi.mock("@rakazo/db", async (original) => ({
  ...(await original<typeof Db>()),
  recordSecurityEvent: vi.fn(),
  bootstrapUserSpace: vi.fn(),
}));

const org = "enrolled-company";
const uid = "invited-employee";
const email = "employee@example.test";
const password = "offline-password-1234";
const origin = "https://auth.example.test";

type State = {
  dissolved?: boolean;
  spaces: string[];
  bots: string[];
  teams: string[];
  teamTemplates: string[];
  memberships: string[];
};
type Membership = { userId: string; organizationId: string; spaceId: string; role: string };

function persistence() {
  const state: State = { spaces: [], bots: [], teams: [], teamTemplates: [], memberships: [] };
  const member = { organizationId: org, userId: uid, role: "member", active: true };
  const eligible = () =>
    member.organizationId === org &&
    member.userId === uid &&
    member.active &&
    ["owner", "admin", "member"].includes(member.role);

  // Model only the governance rows used by this flow. Unknown queries and writes fail the test.
  function read(rows: State, sql: string, args: unknown[]) {
    expect(args).toEqual([org, uid]);
    expect(sql).toContain('m."organizationId"=');
    expect(sql).toContain('m."userId"=');
    expect(sql).toContain('u."deactivatedAt" IS NULL');
    expect(sql).toContain("m.role IN ('owner','admin','member')");
    expect(sql).toContain("a.is_default AND a.archived_at IS NULL");
    expect(sql).toContain("h.evolution_init_state");
    expect(sql).toContain("FOR SHARE OF m,u");
    if (!eligible()) return [];
    return [
      {
        space: rows.spaces[0] ?? null,
        main_bot: rows.bots[0] ?? null,
        team: rows.teams[0] ?? null,
        evolution_init_state: rows.dissolved ? "dissolved" : "active",
        shared_member: rows.memberships.includes("shared"),
        home_member: rows.memberships.includes(rows.spaces[0] ?? ""),
        team_member: rows.memberships.includes(rows.teams[0] ?? ""),
      },
    ];
  }
  const query = vi.fn(async (strings: TemplateStringsArray, ...args: unknown[]) =>
    read(state, strings.join("?"), args),
  );
  const beforeLock = vi.fn<() => void>();
  const beforeCommit = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const mainProfile = vi.fn();
  const locks = vi.fn();

  function transactionClient(rows: State) {
    let locked = false;
    const assignments = new Map<unknown, unknown>();
    function addMembership(data: Membership) {
      expect(data).toMatchObject({ organizationId: org, userId: uid, role: "owner" });
      rows.memberships.push(data.spaceId);
    }
    return {
      async $executeRaw(strings: TemplateStringsArray, ...args: unknown[]) {
        const sql = strings.join("?");
        if (sql.includes("pg_advisory_xact_lock")) {
          expect(sql).toContain("'company-home/'");
          expect(args).toEqual([org, uid]);
          locked = true;
          locks();
          return 1;
        }
        expect(locked).toBe(true);
        if (sql.includes("sync_company_human(")) {
          expect(args).toEqual([org, uid, "login"]);
          return 1;
        }
        if (sql.includes("ensure_workspaces(")) {
          expect(args).toEqual([org, uid]);
          if (!eligible()) return 0;
          if (!rows.memberships.includes("shared")) rows.memberships.push("shared");
          if (!rows.spaces.length) {
            rows.spaces.push("private");
            rows.memberships.push("private");
            rows.bots.push("main");
          }
        } else if (sql.includes("UPDATE torchling_governance.personal_workspaces")) {
          expect(args).toEqual([org, uid]);
          expect(sql).toContain("AND main_bot IS NULL");
          rows.bots.push("rebound");
        } else if (sql.includes("INSERT INTO torchling_governance.ai_organizations")) {
          expect(args.slice(1, 4)).toEqual([org, uid, expect.any(String)]);
          expect(args.slice(5, 7)).toEqual(["evolution", true]);
          rows.teams.push(String(args[3]));
        } else if (sql.includes("INSERT INTO torchling_governance.ai_org_members")) {
          rows.teamTemplates.push(String(args[2]));
        } else if (sql.includes("INSERT INTO torchling_governance.private_bot_positions")) {
          assignments.set(args[6], args[2]);
        } else if (!sql.includes("workflow_coordinators")) {
          throw new Error(`Unexpected write: ${sql}`);
        }
        return 1;
      },
      async $queryRaw(strings: TemplateStringsArray | { sql: string }, ...args: unknown[]) {
        expect(locked).toBe(true);
        const sql = "sql" in strings ? strings.sql : strings.join("?");
        if (sql.includes("AS shared_member")) return read(rows, sql, args);
        if (sql.includes("SELECT p.roles FROM torchling_governance.private_bot_positions"))
          return [{ roles: [assignments.get(args[1])] }];
        if (sql.includes("FROM torchling_governance.personal_workspaces")) {
          return rows.spaces.length && eligible()
            ? [
                {
                  space: rows.spaces[0],
                  main_bot: rows.bots[0],
                  evolution_init_state: rows.dissolved ? "dissolved" : "active",
                },
              ]
            : [];
        }
        if (sql.includes("FROM torchling_governance.ai_organizations")) {
          expect(args[3]).toBe(true);
          return rows.teams.map((id) => ({ id }));
        }
        if (
          sql.includes("pg_advisory_xact_lock") ||
          sql.includes("set_config") ||
          sql.includes("computerId")
        )
          return [];
        throw new Error(`Unexpected read: ${sql}`);
      },
      user: { findUniqueOrThrow: async () => ({ name: "Fixture" }) },
      bot: {
        findMany: async () => [],
        update: mainProfile,
        create: async () => ({ id: `team-bot-${rows.teamTemplates.length}` }),
      },
      space: { count: async () => 0, create: vi.fn() },
      spaceMember: {
        count: async () => rows.memberships.length,
        create: async ({ data }: { data: Membership }) => addMembership(data),
        createMany: async ({
          data,
          skipDuplicates,
        }: {
          data: Membership[];
          skipDuplicates: boolean;
        }) => {
          expect(skipDuplicates).toBe(true);
          for (const entry of data) addMembership(entry);
        },
      },
      memoryDocument: { create: vi.fn() },
      notificationPreference: { create: vi.fn() },
      spaceSettingOverride: { create: vi.fn() },
      agentImport: { create: vi.fn() },
    };
  }

  // Each transaction represents the same (org, uid) advisory key. Only publish its
  // private copy on commit, so another request may still see the pre-commit state.
  let tail = Promise.resolve();
  const transaction = vi.fn(
    async (work: (tx: ReturnType<typeof transactionClient>) => Promise<unknown>) => {
      const previous = tail;
      const done = deferred();
      tail = done.promise;
      try {
        await previous;
        beforeLock();
        const pending = structuredClone(state);
        const result = await work(transactionClient(pending));
        await beforeCommit();
        Object.assign(state, pending);
        return result;
      } finally {
        done.resolve();
      }
    },
  );
  return { state, member, query, transaction, beforeLock, beforeCommit, mainProfile, locks };
}

function fixture() {
  const db = persistence();
  const now = new Date();
  const user = {
    id: uid,
    email,
    name: "Fixture",
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
    deactivatedAt: null as Date | null,
  };
  const authData: Record<string, Record<string, unknown>[]> = {
    user: [user],
    account: [],
    session: [],
    verification: [],
  };
  const messages: string[] = [];
  const revoke = vi.fn(async () => ({ count: 0 }));
  const prisma = {
    authData,
    $queryRaw: db.query,
    $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...args: unknown[]) => {
      expect(strings.join("?")).toContain("sync_company_human(");
      expect(args).toEqual([org, uid, "login"]);
      return 1;
    }),
    $transaction: db.transaction,
    user: { findUnique: async () => ({ locale: "en" }) },
    pageApp: { deleteMany: revoke },
    spaceMember: { findFirst: vi.fn(async () => null) },
  } as unknown as Db.PrismaClient;
  const auth = createAuth(prisma, {
    baseURL: origin,
    webOrigin: origin,
    secret: "offline-test-only-reset-init-32-characters",
    signupsEnabled: "true",
    signupAllowlist: "",
    logger: { level: "error", log: vi.fn() },
    email: {
      describe: () => ({
        id: "offline-mail",
        contractVersion: "1",
        adapterVersion: "1",
        capabilities: { transactional: true },
      }),
      send: async (message) => {
        messages.push(message.text);
      },
    },
  });
  const post = (path: string, body: unknown) =>
    auth.handler(
      new Request(`${origin}/api/auth/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin },
        body: JSON.stringify(body),
      }),
    );
  async function issue() {
    const index = messages.length;
    expect((await post("request-password-reset", { email })).status).toBe(200);
    await vi.waitFor(() => expect(messages).toHaveLength(index + 1));
    const token = messages[index]!.match(/reset-password\/([^?\s]+)/)?.[1];
    if (!token) throw new Error("Missing offline reset token");
    return token;
  }
  const reset = (token: string, newPassword = password) =>
    post("reset-password", { token, newPassword });
  const login = (value = password) => post("sign-in/email", { email, password: value });
  async function existingPassword() {
    const context = await auth.$context;
    await context.internalAdapter.createAccount({
      userId: uid,
      accountId: uid,
      providerId: "credential",
      password: await context.password.hash(password),
    });
  }
  return { ...db, user, prisma, authData, revoke, issue, reset, login, existingPassword };
}

function expectInitialized(state: State) {
  expect(state.spaces).toHaveLength(1);
  expect(state.bots).toHaveLength(1);
  expect(state.teams).toHaveLength(1);
  expect(state.teamTemplates).toEqual(["BOT-E01", "BOT-E02"]);
  expect(state.memberships.slice().sort()).toEqual(
    ["shared", state.spaces[0], state.teams[0]].sort(),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);
});

describe("A01-1 invited account initialization", () => {
  it("finishes before the reset response and stays read-only on replay, a new reset and repeat sign-ins", async () => {
    const f = fixture();
    const token = await f.issue();
    expect(f.query).not.toHaveBeenCalled();
    expect((await f.reset(token)).status).toBe(200);
    expectInitialized(f.state);
    expect(f.authData.session).toHaveLength(0);
    expect(f.revoke).toHaveBeenCalledWith({ where: { userId: uid } });
    expect(recordSecurityEvent).toHaveBeenCalledWith({
      type: "auth.password.changed",
      userId: uid,
      metadata: { via: "/reset-password" },
    });
    const original = structuredClone(f.state);
    expect((await f.reset(token)).status).toBe(400);
    expect(f.query).toHaveBeenCalledTimes(2);
    expect((await f.login()).status).toBe(200);
    const changed = "new-offline-password-5678";
    expect((await f.reset(await f.issue(), changed)).status).toBe(200);
    expect((await f.login(changed)).status).toBe(200);
    expect(f.state).toEqual(original);
    expect(f.transaction).toHaveBeenCalledOnce();
    expect(f.mainProfile).toHaveBeenCalledOnce();
    expect(bootstrapUserSpace).not.toHaveBeenCalled();
  });

  it("does not start initialization for a refused reset or wrong password, and admits first login", async () => {
    const f = fixture();
    await f.existingPassword();
    const token = await f.issue();
    expect((await f.reset(token, "short")).status).toBe(400);
    expect((await f.reset("unknown-token")).status).toBe(400);
    f.authData.verification![0]!.expiresAt = new Date(0);
    expect((await f.reset(token)).status).toBe(400);
    expect((await f.login("another-offline-password")).status).toBe(401);
    expect(f.query).not.toHaveBeenCalled();
    expect((await f.login()).status).toBe(200);
    expectInitialized(f.state);
  });

  it("rolls back a failed first provision, refuses a session during failure, then resumes on login", async () => {
    const f = fixture();
    const token = await f.issue();
    const empty = structuredClone(f.state);
    f.beforeCommit.mockRejectedValueOnce(new Error("Interrupted after team creation"));
    expect((await f.reset(token)).status).toBe(500);
    expect(f.beforeCommit).toHaveBeenCalledOnce();
    expect(f.state).toEqual(empty);
    expect((await f.reset(token)).status).toBe(400);
    f.beforeCommit.mockRejectedValueOnce(new Error("Still unavailable"));
    expect((await f.login()).status).toBe(500);
    expect(f.authData.session).toHaveLength(0);
    expect(f.state).toEqual(empty);
    expect((await f.login()).status).toBe(200);
    expectInitialized(f.state);
  });

  it("resumes a partial home on a fresh reset without replacing its Bot or overwriting a profile", async () => {
    const f = fixture();
    f.state.spaces.push("old-private");
    f.state.bots.push("chosen-main");
    f.state.memberships.push("shared");
    const before = structuredClone(f.state);
    f.beforeCommit.mockRejectedValueOnce(new Error("Interrupted during repair"));
    expect((await f.reset(await f.issue())).status).toBe(500);
    expect(f.state).toEqual(before);
    expect((await f.reset(await f.issue())).status).toBe(200);
    expectInitialized(f.state);
    expect(f.state.spaces).toEqual(["old-private"]);
    expect(f.state.bots).toEqual(["chosen-main"]);
    expect(f.mainProfile).not.toHaveBeenCalled();
    expect((await f.login()).status).toBe(200);
    expect(f.locks).toHaveBeenCalledTimes(2);
  });

  it("honors dissolution on reset, login and repair of a missing home membership", async () => {
    const f = fixture();
    f.state.spaces.push("home");
    f.state.bots.push("chosen-main");
    f.state.memberships.push("shared");
    f.state.dissolved = true;
    expect((await f.reset(await f.issue())).status).toBe(200);
    expect(f.state.memberships).toContain("home");
    expect((await f.login()).status).toBe(200);
    expect(f.state.teams).toEqual([]);
    expect(f.state.teamTemplates).toEqual([]);
    expect(f.state.bots).toEqual(["chosen-main"]);
  });

  it("repairs missing bindings and owned Space memberships without recreating the mapped default team", async () => {
    const f = fixture();
    f.state.spaces.push("home");
    f.state.teams.push("existing-team");
    f.state.teamTemplates.push("BOT-E01", "BOT-E02");
    expect((await f.reset(await f.issue())).status).toBe(200);
    expectInitialized(f.state);
    expect(f.state.teams).toEqual(["existing-team"]);
    expect(f.state.bots).toEqual(["rebound"]);
    expect(f.member.role).toBe("member");
  });

  it("serializes overlapping reset and login through the same key and creates only one set of resources", async () => {
    const f = fixture();
    const token = await f.issue();
    const resume = deferred();
    f.beforeCommit.mockImplementationOnce(() => resume.promise);
    const resetting = f.reset(token);
    await vi.waitFor(() => expect(f.beforeCommit).toHaveBeenCalledOnce(), { timeout: 5000 });
    const signingIn = f.login();
    try {
      await vi.waitFor(() => expect(f.transaction).toHaveBeenCalledTimes(2), { timeout: 5000 });
      expect(f.authData.session).toHaveLength(0);
      expect(f.state.spaces).toHaveLength(0);
    } finally {
      resume.resolve();
    }
    expect((await resetting).status).toBe(200);
    expect((await signingIn).status).toBe(200);
    expect(f.locks).toHaveBeenCalledTimes(2);
    expect(f.mainProfile).toHaveBeenCalledOnce();
    expectInitialized(f.state);
  });

  it("rechecks after waiting for the repair lock and does not revive withdrawn access", async () => {
    const f = fixture();
    f.state.spaces.push("existing");
    f.state.bots.push("chosen");
    const original = structuredClone(f.state);
    f.beforeLock.mockImplementationOnce(() => {
      f.member.role = "guest";
    });
    expect((await f.reset(await f.issue())).status).toBe(200);
    expect(f.locks).toHaveBeenCalledOnce();
    expect((await f.login()).status).toBe(403);
    expect(f.state).toEqual(original);
    expect(bootstrapUserSpace).not.toHaveBeenCalled();
  });

  it("retries a transaction conflict against committed state", async () => {
    const f = fixture();
    f.beforeCommit.mockRejectedValueOnce(Object.assign(new Error("conflict"), { code: "P2034" }));
    expect((await f.reset(await f.issue())).status).toBe(200);
    expect(f.transaction).toHaveBeenCalledTimes(2);
    expectInitialized(f.state);
  });
});

describe("ordinary password recovery", () => {
  it.each([
    ["no company membership", { userId: "another-employee" }],
    ["another company", { organizationId: "other-company" }],
    ["guest", { role: "guest" }],
    ["deactivated", { active: false }],
  ] as const)(
    "grants nothing to an account with %s, even when signup is open",
    async (_, changes) => {
      const f = fixture();
      Object.assign(f.member, changes);
      if (!f.member.active) f.user.deactivatedAt = new Date();
      const previous = structuredClone(f.member);
      await f.existingPassword();
      const changed = "changed-offline-password-3456";
      expect((await f.reset(await f.issue(), changed)).status).toBe(200);
      expect(f.revoke).toHaveBeenCalledOnce();
      expect((await f.login(changed)).status).toBe(403);
      expect(f.member).toEqual(previous);
      expect(f.transaction).not.toHaveBeenCalled();
      expect(f.authData.session).toHaveLength(0);
      expect(bootstrapUserSpace).not.toHaveBeenCalled();
    },
  );

  it("does not call any company or personal provisioning on a standalone recovery", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "0");
    const f = fixture();
    await f.existingPassword();
    expect((await f.reset(await f.issue())).status).toBe(200);
    expect(f.query).not.toHaveBeenCalled();
    expect(f.transaction).not.toHaveBeenCalled();
    expect(bootstrapUserSpace).not.toHaveBeenCalled();
  });

  it("never treats a messaging identity as an invited human", async () => {
    const f = fixture();
    expect(
      await initializeInvitedAccount(f.prisma, { id: uid, email: "bot@messaging.invalid" }),
    ).toBe("ineligible");
    expect(f.query).not.toHaveBeenCalled();
  });
});
