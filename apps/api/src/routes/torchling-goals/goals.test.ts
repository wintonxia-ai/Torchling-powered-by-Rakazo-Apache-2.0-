import type { Actor } from "@rakazo/contracts";
import { goalCommand } from "@rakazo/contracts";
import type { Pool, PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { afterEach, expect, it, vi } from "vitest";
import { wave5GoalCommand } from "../../../../../packages/contracts/src/torchling-wave5-goals.js";
import { mountTorchlingPlatform } from "../../torchling/mount.js";
import { attachLive } from "../../torchling/stage-a-composition/registry.js";
import { mountTorchlingWork } from "../torchling-work/index.js";
import { canTransition, goalReviewData } from "./index.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

it("allows resuming only a paused goal and keeps archived goals immutable", () => {
  expect(canTransition("paused", "active")).toBe(true);
  expect(canTransition("paused", "achieved")).toBe(false);
  expect(canTransition("achieved", "active")).toBe(false);
  expect(canTransition("active", "paused")).toBe(true);
  expect(canTransition("active", "achieved")).toBe(false);
  expect(canTransition("achieved", "paused")).toBe(false);
  const command = { action: "transition", id, revision: 1 };
  for (const status of ["active", "paused", "achieved"])
    expect(wave5GoalCommand.safeParse({ ...command, status }).success).toBe(status !== "achieved");
});
const id = "013d40b8-50e6-4f17-877a-0a4163a9ee02";
it("does not accept identity, space or state on a client note", () => {
  const command = { action: "note", id, revision: 1, body: "记录" };
  expect(goalCommand.safeParse(command).success).toBe(true);
  expect(goalCommand.safeParse({ ...command, noteId: id }).success).toBe(true);
  expect(goalCommand.safeParse({ ...command, noteId: "invalid" }).success).toBe(false);
  expect(
    goalCommand.safeParse({ ...command, spaceId: "another", status: "active", owner: "another" })
      .success,
  ).toBe(false);
});
it("requires a quantitative measure", () => {
  const draft = {
    title: "每周交付",
    vision: "关闭风险",
    metric: "全部完成",
    cadence: "weekly",
    botId: "main",
  };
  expect(goalCommand.safeParse({ action: "create", id, draft }).success).toBe(false);
  expect(
    goalCommand.safeParse({ action: "create", id, draft: { ...draft, metric: "每周完成 5 项" } })
      .success,
  ).toBe(true);
});

it("设定与修改目标时以校验后的目标标题审查并保留完整草稿", () => {
  const draft = {
    title: "每周交付",
    vision: "关闭风险",
    metric: "每周完成 5 项",
    cadence: "weekly" as const,
    botId: "main",
  };
  const create = goalReviewData({ action: "create", id, draft });
  expect(create.title).toBe(draft.title);
  expect(create.draft).toEqual(draft);
  const edit = goalReviewData({
    action: "edit",
    revision: 2,
    id,
    draft: { ...draft, title: "每月交付" },
  });
  expect(edit.title).toBe("每月交付");
  expect(edit.draft.metric).toBe(draft.metric);
});

it.each([
  { label: "policies omitted (undefined)", policies: undefined },
  { label: "policies explicitly JSON null", policies: null },
  { label: "no live attachment", policies: "no-live" as const },
])(
  "YI-EXP-GOAL-CREATE mounts personal /api/torchling/goals under v3 governance when $label instead of 404",
  async ({ policies }) => {
    const origin = "https://tenant.example.test";
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("TORCHLING_PRODUCTION_GOVERNANCE", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
    vi.stubEnv("WEB_ORIGIN", origin);
    vi.stubEnv("AGENT_RUNTIME", "pi");
    const app = new Hono();
    if (policies !== "no-live") {
      attachLive(app, {
        policies,
        realtime: { publish: async () => {}, subscribe: async () => () => {} } as never,
        signal: new AbortController().signal,
        key: "k".repeat(64),
      });
    }
    const pool = {
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
      connect: vi.fn(),
    } as unknown as Pool;
    const requestSession = vi.fn(async () => null);
    mountTorchlingPlatform(app, {
      pool,
      isolatedDrafts: false,
      sessions: { requestSession, readSession: async () => null },
      routerDeps: {
        env: { webOrigin: origin },
      } as unknown as Parameters<typeof mountTorchlingPlatform>[1]["routerDeps"],
    });
    const routes = app.routes.map((r) => `${r.method} ${r.path}`);
    expect(routes).toContain("GET /api/torchling/goals");
    expect(routes).toContain("POST /api/torchling/goals");
    const unauthedPost = await app.request("/api/torchling/goals", {
      method: "POST",
      headers: { origin, "content-type": "application/json", "x-rakazo-space-id": "home" },
      body: JSON.stringify({ action: "create", id, draft: { title: "t" } }),
    });
    // Route is mounted and enforces auth (401), never 404.
    expect(unauthedPost.status).toBe(401);
  },
);

it("does not downgrade invalid non-null policies (false) to default personal goals", async () => {
  const origin = "https://tenant.example.test";
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("TORCHLING_PRODUCTION_GOVERNANCE", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
  vi.stubEnv("WEB_ORIGIN", origin);
  vi.stubEnv("AGENT_RUNTIME", "pi");
  const app = new Hono();
  attachLive(app, {
    policies: false,
    realtime: { publish: async () => {}, subscribe: async () => () => {} } as never,
    signal: new AbortController().signal,
    key: "k".repeat(64),
  });
  const pool = {
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    connect: vi.fn(),
  } as unknown as Pool;
  mountTorchlingPlatform(app, {
    pool,
    isolatedDrafts: false,
    sessions: { requestSession: async () => null, readSession: async () => null },
    routerDeps: {
      env: { webOrigin: origin },
    } as unknown as Parameters<typeof mountTorchlingPlatform>[1]["routerDeps"],
  });
  const routes = app.routes.map((r) => `${r.method} ${r.path}`);
  expect(routes).not.toContain("POST /api/torchling/goals");
});

it("YI-W3B2-GOAL-DELETE serves GET list on both /api/torchling/goals and /api/v1/torchling/goals, archives creator goal on DELETE, and blocks non-owner/cross-user/bad-origin", async () => {
  const origin = "https://tenant.example.test";
  const org = "org-goals";
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);

  const creator: Actor = {
    userId: "user-yi",
    spaceId: "space-yi",
    email: "yi@example.test",
    isDeploymentOwner: false,
  };
  const grantee: Actor = {
    userId: "user-grantee",
    spaceId: "space-yi",
    email: "grantee@example.test",
    isDeploymentOwner: false,
  };
  const outsider: Actor = {
    userId: "user-bing",
    spaceId: "space-bing",
    email: "bing@example.test",
    isDeploymentOwner: false,
  };

  let activeActor: Actor | null = creator;
  const goalId = "d2ea5f44-1111-4111-8111-111111111111";
  const goals = new Map<
    string,
    {
      id: string;
      org: string;
      space_id: string;
      owner_id: string;
      bot_id: string;
      title: string;
      vision: string;
      metric: string;
      cadence: "weekly";
      status: "active" | "paused" | "achieved";
      goal_status: "active" | "paused" | "achieved" | "archived";
      goal_no: string;
      criteria_version: number;
      revision: number;
      updated_at: Date;
      achieved_at: Date | null;
    }
  >([
    [
      goalId,
      {
        id: goalId,
        org,
        space_id: creator.spaceId,
        owner_id: creator.userId,
        bot_id: "bot-main",
        title: "测试目标 G-002",
        vision: "验证目标清理链路",
        metric: "完成 1 项清理",
        cadence: "weekly",
        status: "active",
        goal_status: "active",
        goal_no: "G-002",
        criteria_version: 1,
        revision: 1,
        updated_at: new Date("2026-12-25T10:00:00Z"),
        achieved_at: null,
      },
    ],
  ]);

  let dbQueries = 0;
  const tx = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      dbQueries += 1;
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK")
        return { rows: [], rowCount: 0 };
      if (sql.includes("set_config") || sql.includes("pg_advisory_xact_lock"))
        return { rows: [], rowCount: 1 };
      if (sql.includes("a_w5_serial_counters")) return { rows: [{ next_serial: 1 }], rowCount: 1 };
      if (sql.includes("torchling_governance.work_people")) {
        const [, spaceId, uid] = params as [string, string, string];
        return { rows: [{ id: uid, name: uid, space_name: spaceId }], rowCount: 1 };
      }
      if (sql.includes("torchling_governance.work_bots")) {
        return {
          rows: [
            {
              id: "bot-main",
              name: "乙主助手",
              authority: "private",
              ai_org_id: null,
              leader_revision: null,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM torchling_governance.visible_workspaces")) {
        return { rows: [{ kind: "private" }], rowCount: 1 };
      }
      if (sql.includes("FROM torchling_governance.personal_workspaces")) {
        return { rows: [{ main_bot: "bot-main" }], rowCount: 1 };
      }
      if (sql.includes("FROM public.bots")) {
        return { rows: [{ id: "bot-main", name: "乙主助手", authority: "private" }], rowCount: 1 };
      }
      if (sql.includes("FROM torchling_governance.goals g LEFT JOIN")) {
        const [, spaceId, userId, targetId] = params as [string, string, string, string | null];
        const rows = [...goals.values()]
          .filter(
            (g) =>
              g.space_id === spaceId &&
              g.goal_status !== "archived" &&
              (g.owner_id === userId || userId === grantee.userId) &&
              (!targetId || g.id === targetId),
          )
          .map((g) => ({
            ...g,
            can_complete: false,
            total: 0,
            completed: 0,
            latest_id: null,
            latest_title: null,
          }));
        return { rows, rowCount: rows.length };
      }
      if (
        sql.includes(
          "FROM torchling_governance.goals WHERE org=$1 AND space_id=$2 AND id=$3 FOR UPDATE",
        )
      ) {
        const [, spaceId, targetId] = params as [string, string, string];
        const row = goals.get(targetId);
        if (!row || row.space_id !== spaceId) return { rows: [], rowCount: 0 };
        if (activeActor?.userId !== row.owner_id && activeActor?.userId !== grantee.userId)
          return { rows: [], rowCount: 0 };
        return { rows: [row], rowCount: 1 };
      }
      if (sql.includes("FROM torchling_governance.a_w5_goal_extensions WHERE goal_id=$1")) {
        const [targetId, , spaceId] = params as [string, string | undefined, string | undefined];
        const row = goals.get(targetId);
        if (!row || (spaceId && row.space_id !== spaceId)) return { rows: [], rowCount: 0 };
        return {
          rows: [
            {
              goal_status: row.goal_status,
              owner_id: row.owner_id,
              owner: row.owner_id,
              recipient: row.owner_id,
              version: 1,
              assignment: 1,
              due: null,
              zone: null,
              active: row.goal_status === "active",
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("UPDATE torchling_governance.goals SET status='paused'")) {
        const [, spaceId, userId, targetId] = params as [string, string, string, string];
        const row = goals.get(targetId);
        if (!row || row.space_id !== spaceId || row.owner_id !== userId)
          return { rows: [], rowCount: 0 };
        row.status = "paused";
        row.revision += 1;
        return { rows: [], rowCount: 1 };
      }
      if (
        sql.includes("UPDATE torchling_governance.a_w5_goal_extensions SET goal_status='archived'")
      ) {
        const [targetId, , spaceId, userId] = params as [string, string, string, string];
        const row = goals.get(targetId);
        if (
          !row ||
          row.space_id !== spaceId ||
          row.owner_id !== userId ||
          row.goal_status === "archived"
        )
          return { rows: [], rowCount: 0 };
        row.goal_status = "archived";
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("a_w5_reminder_schedules")) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    }),
    release: vi.fn(),
  };

  const pool = {
    connect: vi.fn(async () => tx),
    query: tx.query,
  } as unknown as Pool;
  const prisma = {} as PrismaClient;

  const app = new Hono();
  mountTorchlingWork(app, pool, origin, prisma, async () =>
    activeActor ? { actor: activeActor } : null,
  );

  // 1. Both unversioned and v1 GET goal list endpoints (with or without trailing slash) return 200 (never 404).
  for (const url of [
    "/api/torchling/goals",
    "/api/torchling/goals/",
    "/api/v1/torchling/goals",
    "/api/v1/torchling/goals/",
  ]) {
    const res = await app.request(url, { headers: { "x-rakazo-space-id": creator.spaceId } });
    expect(res.status, url).toBe(200);
    const body = (await res.json()) as { goals: { id: string; goalNo: string }[] };
    expect(body.goals).toHaveLength(1);
    expect(body.goals[0]).toMatchObject({ id: goalId, goalNo: "G-002" });
  }

  for (const path of ["/api/torchling/goals/overview", "/api/v1/torchling/goals/overview"]) {
    expect((await app.request(path + "?spaceId=")).status).toBe(400);
    expect((await app.request(path + "?ownerId=intruder")).status).toBe(400);
  }

  // 2. Auth/Origin-before-Parse: unauthenticated DELETE -> 401 before parsing malformed JSON or hitting DB.
  activeActor = null;
  dbQueries = 0;
  const unauthed = await app.request(`/api/torchling/goals/${goalId}`, {
    method: "DELETE",
    headers: { origin, "content-type": "application/json", "x-rakazo-space-id": creator.spaceId },
    body: "{invalid-json",
  });
  expect(unauthed.status).toBe(401);
  expect(dbQueries).toBe(0);

  // 3. Invalid Origin -> 403 before parsing malformed JSON or hitting DB.
  activeActor = creator;
  dbQueries = 0;
  const badOrigin = await app.request(`/api/torchling/goals/${goalId}`, {
    method: "DELETE",
    headers: {
      origin: "https://evil.example.test",
      "content-type": "application/json",
      "x-rakazo-space-id": creator.spaceId,
    },
    body: "{invalid-json",
  });
  expect(badOrigin.status).toBe(403);
  expect(dbQueries).toBe(0);

  // 4. Same-space non-owner grantee cannot delete -> 403, goal remains active.
  activeActor = grantee;
  const nonOwner = await app.request(`/api/torchling/goals/${goalId}`, {
    method: "DELETE",
    headers: { origin, "content-type": "application/json", "x-rakazo-space-id": grantee.spaceId },
    body: JSON.stringify({ spaceId: grantee.spaceId }),
  });
  expect(nonOwner.status).toBe(403);
  expect(goals.get(goalId)?.goal_status).toBe("active");

  // 5. Cross-user / cross-space cannot delete -> 404, goal remains active.
  activeActor = outsider;
  const crossSpace = await app.request(`/api/torchling/goals/${goalId}`, {
    method: "DELETE",
    headers: { origin, "content-type": "application/json", "x-rakazo-space-id": outsider.spaceId },
    body: JSON.stringify({ spaceId: outsider.spaceId }),
  });
  expect(crossSpace.status).toBe(404);
  expect(goals.get(goalId)?.goal_status).toBe("active");

  // 6. Creator deletes own goal -> 200, archived, excluded from list, detail returns 404.
  activeActor = creator;
  const deleted = await app.request(`/api/torchling/goals/${goalId}`, {
    method: "DELETE",
    headers: { origin, "content-type": "application/json", "x-rakazo-space-id": creator.spaceId },
    body: JSON.stringify({ spaceId: creator.spaceId }),
  });
  expect(deleted.status).toBe(200);
  expect(await deleted.json()).toEqual({
    ok: true,
    id: goalId,
    goalId,
    deleted: true,
    archived: true,
  });
  expect(goals.get(goalId)?.goal_status).toBe("archived");
  expect(goals.get(goalId)?.status).toBe("paused");

  const afterList = await app.request("/api/torchling/goals", {
    headers: { "x-rakazo-space-id": creator.spaceId },
  });
  expect(afterList.status).toBe(200);
  expect(((await afterList.json()) as { goals: unknown[] }).goals).toEqual([]);

  const afterDetail = await app.request(`/api/torchling/goals/${goalId}`, {
    headers: { "x-rakazo-space-id": creator.spaceId },
  });
  expect(afterDetail.status).toBe(404);
});

it("rejects creating personal goals against a public shared space or public Bot with 403", async () => {
  const origin = "https://tenant.example.test";
  const org = "org-goals";
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", org);

  let spaceKind: "shared" | "private" = "shared";
  const actor: Actor = {
    userId: "user-emp",
    spaceId: "space-shared",
    email: "emp@example.test",
    isDeploymentOwner: false,
  };
  const tx = {
    query: vi.fn(async (sql: string) => {
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK")
        return { rows: [], rowCount: 0 };
      if (sql.includes("set_config") || sql.includes("pg_advisory_xact_lock"))
        return { rows: [], rowCount: 1 };
      if (sql.includes("a_w5_serial_counters")) return { rows: [{ next_serial: 1 }], rowCount: 1 };
      if (sql.includes("torchling_governance.work_people"))
        return { rows: [{ id: actor.userId, name: "员工", space_name: "空间" }], rowCount: 1 };
      if (sql.includes("FROM torchling_governance.visible_workspaces")) {
        return spaceKind === "shared"
          ? { rows: [], rowCount: 0 }
          : { rows: [{ kind: "private" }], rowCount: 1 };
      }
      if (sql.includes("torchling_governance.work_bots")) {
        return {
          rows: [
            {
              id: "bot-main",
              name: "私人主助手",
              authority: "private",
              ai_org_id: null,
              leader_revision: null,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("torchling_governance.personal_workspaces")) {
        return { rows: [{ main_bot: "bot-main" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }),
    release: vi.fn(),
  };
  const pool = {
    connect: vi.fn(async () => tx),
    query: tx.query,
  } as unknown as Pool;
  const app = new Hono();
  mountTorchlingWork(app, pool, origin, {} as PrismaClient, async () => ({ actor }));

  const payload = {
    action: "create",
    id: "d2ea5f44-2222-4222-8222-222222222222",
    draft: {
      title: "在公共 Bot 建个人目标",
      vision: "尝试绕过前端限制",
      metric: "每周完成 3 项",
      cadence: "weekly",
      botId: "pub-bot-1",
    },
  };

  // 1. Public shared space is rejected with 403.
  const sharedRes = await app.request("/api/v1/torchling/goals", {
    method: "POST",
    headers: {
      origin,
      "content-type": "application/json",
      "x-rakazo-space-id": "space-shared",
    },
    body: JSON.stringify(payload),
  });
  expect(sharedRes.status).toBe(403);
  expect((await sharedRes.json()).error).toContain("无权");

  // 2. Private space with a public Bot ID in draft.botId is also rejected with 403.
  spaceKind = "private";
  actor.spaceId = "space-private";
  const wrongBotRes = await app.request("/api/v1/torchling/goals", {
    method: "POST",
    headers: {
      origin,
      "content-type": "application/json",
      "x-rakazo-space-id": "space-private",
    },
    body: JSON.stringify(payload),
  });
  expect(wrongBotRes.status).toBe(403);
  expect((await wrongBotRes.json()).error).toContain("无权");
});
