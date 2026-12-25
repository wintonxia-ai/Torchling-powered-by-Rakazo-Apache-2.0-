import type { Actor } from "@rakazo/contracts";
import type { Pool, PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mountTorchlingPlatform } from "../../torchling/mount.js";
import { attachLive } from "../../torchling/stage-a-composition/registry.js";
import { registerWavePool } from "../../torchling/wave5/pool-role.js";
import { activateWave5 } from "../torchling-work/access.js";
import { mountTorchlingWork } from "../torchling-work/index.js";

const ORIGIN = "https://tenant.example.test";
const ORG = "org-w3c-goals";

type GoalState = {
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
};

type ReminderState = {
  id: string;
  org: string;
  space_id: string;
  owner_user_id: string;
  object_type: "goal";
  object_id: string;
  state: "scheduled" | "blocked_no_recipient" | "sending" | "invalidated" | "sent";
  invalidation_reason: string | null;
  has_unknown_intent: boolean;
};

function pgPermissionDenied(message: string) {
  return Object.assign(new Error(message), { code: "42501" });
}

function createWave5GoalFixture(opts?: {
  spaceKinds?: Record<string, "private" | "shared" | "project" | "ai-organization">;
}) {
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
  const sharedActor: Actor = {
    userId: "user-yi",
    spaceId: "space-shared",
    email: "yi@example.test",
    isDeploymentOwner: false,
  };

  const spaceKinds: Record<string, "private" | "shared" | "project" | "ai-organization"> = {
    [creator.spaceId]: "private",
    [outsider.spaceId]: "private",
    [sharedActor.spaceId]: "shared",
    ...opts?.spaceKinds,
  };

  const goalId = "d2ea5f44-2222-4222-8222-222222222222";
  const secondGoalId = "d2ea5f44-3333-4333-8333-333333333333";
  const goals = new Map<string, GoalState>([
    [
      goalId,
      {
        id: goalId,
        org: ORG,
        space_id: creator.spaceId,
        owner_id: creator.userId,
        bot_id: "bot-main",
        title: "目标 G-002",
        vision: "验证普通成员创建者本人删除个人目标",
        metric: "完成 1 项验证",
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
    [
      secondGoalId,
      {
        id: secondGoalId,
        org: ORG,
        space_id: creator.spaceId,
        owner_id: creator.userId,
        bot_id: "bot-main",
        title: "目标 G-003",
        vision: "验证新建目标在 v1 路径也可被本人删除",
        metric: "完成 1 项验证",
        cadence: "weekly",
        status: "active",
        goal_status: "active",
        goal_no: "G-003",
        criteria_version: 1,
        revision: 1,
        updated_at: new Date("2026-12-25T11:00:00Z"),
        achieved_at: null,
      },
    ],
  ]);

  const reminders: ReminderState[] = [
    {
      id: "aaaaaaaa-1111-4111-8111-111111111111",
      org: ORG,
      space_id: creator.spaceId,
      owner_user_id: creator.userId,
      object_type: "goal",
      object_id: goalId,
      state: "scheduled",
      invalidation_reason: null,
      has_unknown_intent: false,
    },
    {
      id: "aaaaaaaa-2222-4222-8222-222222222222",
      org: ORG,
      space_id: creator.spaceId,
      owner_user_id: creator.userId,
      object_type: "goal",
      object_id: goalId,
      state: "scheduled",
      invalidation_reason: null,
      has_unknown_intent: true,
    },
  ];

  let activeActor: Actor | null = creator;
  let dbQueries = 0;
  let attemptedReminderWorkerRole = false;

  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    dbQueries += 1;
    // Production PostgreSQL invariant (roles.sql & w5-role-cutover.sql):
    // rakazo_app is NOINHERIT and NOT a member of rakazo_w5_reminder_worker.
    if (/SET\s+LOCAL\s+ROLE\s+rakazo_w5_reminder_worker/i.test(sql)) {
      attemptedReminderWorkerRole = true;
      throw pgPermissionDenied('permission denied to set role "rakazo_w5_reminder_worker"');
    }
    if (
      sql === "BEGIN" ||
      sql === "COMMIT" ||
      sql === "ROLLBACK" ||
      sql.startsWith("SET LOCAL ") ||
      sql.startsWith("SET TRANSACTION ")
    ) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes("set_config") || sql.includes("pg_advisory_xact_lock")) {
      return { rows: [], rowCount: 1 };
    }
    // mount.ts tenant membership & session pin checks
    if (sql.includes("FROM public.member WHERE") || sql.includes("FROM public.session ss")) {
      return { rows: [{ "?column?": 1 }], rowCount: 1 };
    }
    // authorizeReadOnly (Wave 5)
    if (sql.includes("SELECT u.id,u.name,s.name AS space_name")) {
      const [, userId, spaceId] = params as [string, string, string];
      if (!spaceKinds[spaceId]) return { rows: [], rowCount: 0 };
      return { rows: [{ id: userId, name: userId, space_name: spaceId }], rowCount: 1 };
    }
    if (sql.includes("torchling_governance.work_people")) {
      const [, spaceId, uid] = params as [string, string, string];
      return { rows: [{ id: uid, name: uid, space_name: spaceId }], rowCount: 1 };
    }
    if (sql.includes("FROM torchling_governance.visible_workspaces")) {
      const [, spaceId] = params as [string, string, string];
      const kind = spaceKinds[spaceId];
      if (sql.includes("kind IN ('private','ai-organization','project')")) {
        if (!kind || kind === "shared") return { rows: [], rowCount: 0 };
      }
      return kind ? { rows: [{ kind }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    if (sql.includes("torchling_governance.work_bot_choices")) {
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
    if (sql.includes("FROM torchling_governance.personal_workspaces")) {
      return { rows: [{ main_bot: "bot-main" }], rowCount: 1 };
    }
    if (sql.includes("FROM torchling_governance.current_private_coordinators")) {
      return { rows: [{ bot: "bot-main" }], rowCount: 1 };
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
        rows: [{ goal_status: row.goal_status, owner_id: row.owner_id }],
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
    if (sql.includes("UPDATE torchling_governance.a_w5_reminder_schedules")) {
      // rakazo_app w5_rem_update RLS enforces org, space_id, owner_user_id, state IN ('scheduled','blocked_no_recipient')
      const [org, spaceId, objectId, ownerUserId] = params as [string, string, string, string];
      let updated = 0;
      for (const r of reminders) {
        if (
          r.org === org &&
          r.space_id === spaceId &&
          r.object_id === objectId &&
          r.owner_user_id === ownerUserId &&
          (r.state === "scheduled" || r.state === "blocked_no_recipient") &&
          !r.has_unknown_intent
        ) {
          r.state = "invalidated";
          r.invalidation_reason = "goal_status";
          updated += 1;
        }
      }
      return { rows: [], rowCount: updated };
    }
    if (sql.includes("UPDATE torchling_governance.a_w5_reminder_dispatch_intents")) {
      throw pgPermissionDenied(
        "permission denied for table a_w5_reminder_dispatch_intents (rakazo_app has SELECT only)",
      );
    }
    return { rows: [], rowCount: 0 };
  });

  const tx = { query, release: vi.fn() };
  const pool = {
    connect: vi.fn(async () => tx),
    query,
  } as unknown as Pool;

  return {
    pool,
    prisma: {} as PrismaClient,
    creator,
    grantee,
    outsider,
    sharedActor,
    goalId,
    secondGoalId,
    goals,
    reminders,
    getActiveActor: () => activeActor,
    setActiveActor: (actor: Actor | null) => {
      activeActor = actor;
    },
    resetDbQueries: () => {
      dbQueries = 0;
    },
    getDbQueries: () => dbQueries,
    didAttemptReminderWorkerRole: () => attemptedReminderWorkerRole,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Fix-W3C-GoalDeleteOwnerRbac", () => {
  it("allows an ordinary non-admin creator to delete own personal goals under Wave 5 rakazo_app pool without 403/42501", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", ORG);

    const fx = createWave5GoalFixture();
    // Register pool as Wave 5 application pool (exact production setup on Daqing).
    registerWavePool(fx.pool, "application", "rakazo_app");
    activateWave5(fx.pool, ORG);

    const app = new Hono();
    mountTorchlingWork(app, fx.pool, ORIGIN, fx.prisma, async () => {
      const actor = fx.getActiveActor();
      return actor ? { actor } : null;
    });

    // 1. Delete G-002 on /api/torchling/goals/:id as ordinary creator -> 200 (not 403).
    const res1 = await app.request(`/api/torchling/goals/${fx.goalId}`, {
      method: "DELETE",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "x-rakazo-space-id": fx.creator.spaceId,
      },
      body: JSON.stringify({ spaceId: fx.creator.spaceId }),
    });
    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({
      ok: true,
      id: fx.goalId,
      goalId: fx.goalId,
      deleted: true,
      archived: true,
    });
    expect(fx.didAttemptReminderWorkerRole()).toBe(false);
    expect(fx.goals.get(fx.goalId)?.status).toBe("paused");
    expect(fx.goals.get(fx.goalId)?.goal_status).toBe("archived");
    // Scheduled reminder without dispatched_unknown intent is invalidated; unknown-intent reminder stays protected.
    expect(fx.reminders[0]?.state).toBe("invalidated");
    expect(fx.reminders[0]?.invalidation_reason).toBe("goal_status");
    expect(fx.reminders[1]?.state).toBe("scheduled");

    // 2. Archived goal is excluded from list, returns 404 on detail and on repeat DELETE.
    const listAfter1 = await app.request("/api/torchling/goals", {
      headers: { "x-rakazo-space-id": fx.creator.spaceId },
    });
    expect(listAfter1.status).toBe(200);
    expect(
      ((await listAfter1.json()) as { goals: { id: string }[] }).goals.map((g) => g.id),
    ).toEqual([fx.secondGoalId]);

    const repeatDelete = await app.request(`/api/torchling/goals/${fx.goalId}`, {
      method: "DELETE",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "x-rakazo-space-id": fx.creator.spaceId,
      },
      body: JSON.stringify({ spaceId: fx.creator.spaceId }),
    });
    expect(repeatDelete.status).toBe(404);

    // 3. Delete G-003 on /api/v1/torchling/goals/:id as ordinary creator -> 200.
    const res2 = await app.request(`/api/v1/torchling/goals/${fx.secondGoalId}`, {
      method: "DELETE",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "x-rakazo-space-id": fx.creator.spaceId,
      },
      body: JSON.stringify({ spaceId: fx.creator.spaceId }),
    });
    expect(res2.status).toBe(200);
    expect(fx.goals.get(fx.secondGoalId)?.goal_status).toBe("archived");
    expect(fx.didAttemptReminderWorkerRole()).toBe(false);
  });

  it("works end-to-end through mountTorchlingPlatform in production personal-goals mode and blocks non-private spaces", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("TORCHLING_PRODUCTION_GOVERNANCE", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", ORG);
    vi.stubEnv("WEB_ORIGIN", ORIGIN);
    vi.stubEnv("AGENT_RUNTIME", "pi");

    const fx = createWave5GoalFixture({
      spaceKinds: {
        "space-yi": "private",
        "space-shared": "shared",
        "space-project": "project",
      },
    });
    const app = new Hono();
    attachLive(app, {
      policies: undefined,
      realtime: { publish: async () => {}, subscribe: async () => () => {} } as never,
      signal: new AbortController().signal,
      key: "k".repeat(64),
    });

    const requestSession = vi.fn(async () => {
      const actor = fx.getActiveActor();
      return actor ? { actor, sessionId: "sess-yi" } : null;
    });
    mountTorchlingPlatform(app, {
      pool: fx.pool,
      isolatedDrafts: false,
      sessions: {
        requestSession,
        readSession: async () => {
          const actor = fx.getActiveActor();
          return actor ? ({ user: { id: actor.userId } } as never) : null;
        },
      },
      routerDeps: {
        prisma: fx.prisma,
        env: { webOrigin: ORIGIN },
      } as unknown as Parameters<typeof mountTorchlingPlatform>[1]["routerDeps"],
    });

    // Creator deletes own personal goal -> 200.
    const ownDelete = await app.request(`/api/torchling/goals/${fx.goalId}`, {
      method: "DELETE",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "x-rakazo-space-id": fx.creator.spaceId,
      },
      body: JSON.stringify({ spaceId: fx.creator.spaceId }),
    });
    expect(ownDelete.status).toBe(200);
    expect(fx.didAttemptReminderWorkerRole()).toBe(false);

    // Public/shared space -> 403.
    fx.setActiveActor(fx.sharedActor);
    const sharedDelete = await app.request(`/api/torchling/goals/${fx.secondGoalId}`, {
      method: "DELETE",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "x-rakazo-space-id": fx.sharedActor.spaceId,
      },
      body: JSON.stringify({ spaceId: fx.sharedActor.spaceId }),
    });
    expect(sharedDelete.status).toBe(403);
    expect(fx.goals.get(fx.secondGoalId)?.goal_status).toBe("active");

    // Non-private project space in personal-only mode -> 403.
    fx.setActiveActor({ ...fx.creator, spaceId: "space-project" });
    const projectDelete = await app.request(`/api/torchling/goals/${fx.secondGoalId}`, {
      method: "DELETE",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "x-rakazo-space-id": "space-project",
      },
      body: JSON.stringify({ spaceId: "space-project" }),
    });
    expect(projectDelete.status).toBe(403);
    expect(fx.goals.get(fx.secondGoalId)?.goal_status).toBe("active");
  });

  it("enforces cross-user 403, cross-space/missing 404, shared-space 403, and Auth/Origin/Content-Type-before-Parse", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", ORG);

    const fx = createWave5GoalFixture();
    registerWavePool(fx.pool, "application", "rakazo_app");
    activateWave5(fx.pool, ORG);

    const app = new Hono();
    mountTorchlingWork(app, fx.pool, ORIGIN, fx.prisma, async () => {
      const actor = fx.getActiveActor();
      return actor ? { actor } : null;
    });

    // 1. Unauthenticated DELETE -> 401 before parsing malformed JSON or hitting DB.
    fx.setActiveActor(null);
    fx.resetDbQueries();
    const unauthed = await app.request(`/api/torchling/goals/${fx.goalId}`, {
      method: "DELETE",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "x-rakazo-space-id": fx.creator.spaceId,
      },
      body: "{not-json",
    });
    expect(unauthed.status).toBe(401);
    expect(fx.getDbQueries()).toBe(0);

    // 2. Invalid Origin -> 403 INVALID_ORIGIN before parsing malformed JSON or hitting DB.
    fx.setActiveActor(fx.creator);
    fx.resetDbQueries();
    const badOrigin = await app.request(`/api/torchling/goals/${fx.goalId}`, {
      method: "DELETE",
      headers: {
        origin: "https://evil.example.test",
        "content-type": "application/json",
        "x-rakazo-space-id": fx.creator.spaceId,
      },
      body: "{not-json",
    });
    expect(badOrigin.status).toBe(403);
    expect(await badOrigin.json()).toMatchObject({ ok: false, code: "INVALID_ORIGIN" });
    expect(fx.getDbQueries()).toBe(0);

    // 3. Invalid Content-Type -> 403 INVALID_ORIGIN before parsing malformed JSON or hitting DB.
    fx.resetDbQueries();
    const badContentType = await app.request(`/api/torchling/goals/${fx.goalId}`, {
      method: "DELETE",
      headers: {
        origin: ORIGIN,
        "content-type": "text/plain",
        "x-rakazo-space-id": fx.creator.spaceId,
      },
      body: "{not-json",
    });
    expect(badContentType.status).toBe(403);
    expect(await badContentType.json()).toMatchObject({ ok: false, code: "INVALID_ORIGIN" });
    expect(fx.getDbQueries()).toBe(0);

    // 4. Header/body spaceId mismatch -> 403 before touching DB.
    fx.resetDbQueries();
    const mismatchSpace = await app.request(`/api/torchling/goals/${fx.goalId}`, {
      method: "DELETE",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "x-rakazo-space-id": fx.creator.spaceId,
      },
      body: JSON.stringify({ spaceId: fx.outsider.spaceId }),
    });
    expect(mismatchSpace.status).toBe(403);
    expect(fx.getDbQueries()).toBe(0);

    // 5. Same-space non-owner grantee cannot delete another user's goal -> 403.
    fx.setActiveActor(fx.grantee);
    const nonOwner = await app.request(`/api/torchling/goals/${fx.goalId}`, {
      method: "DELETE",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "x-rakazo-space-id": fx.grantee.spaceId,
      },
      body: JSON.stringify({ spaceId: fx.grantee.spaceId }),
    });
    expect(nonOwner.status).toBe(403);
    expect(await nonOwner.json()).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(fx.goals.get(fx.goalId)?.goal_status).toBe("active");
    expect(fx.reminders[0]?.state).toBe("scheduled");

    // 6. Cross-space user cannot delete goal -> 404.
    fx.setActiveActor(fx.outsider);
    const crossSpace = await app.request(`/api/torchling/goals/${fx.goalId}`, {
      method: "DELETE",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "x-rakazo-space-id": fx.outsider.spaceId,
      },
      body: JSON.stringify({ spaceId: fx.outsider.spaceId }),
    });
    expect(crossSpace.status).toBe(404);
    expect(fx.goals.get(fx.goalId)?.goal_status).toBe("active");

    // 7. Non-existent goal UUID in creator's own space -> 404.
    fx.setActiveActor(fx.creator);
    const missing = await app.request("/api/torchling/goals/00000000-0000-4000-8000-000000000000", {
      method: "DELETE",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "x-rakazo-space-id": fx.creator.spaceId,
      },
      body: JSON.stringify({ spaceId: fx.creator.spaceId }),
    });
    expect(missing.status).toBe(404);

    // 8. Public/shared space cannot delete goals -> 403.
    fx.setActiveActor(fx.sharedActor);
    const sharedSpace = await app.request(`/api/torchling/goals/${fx.goalId}`, {
      method: "DELETE",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        "x-rakazo-space-id": fx.sharedActor.spaceId,
      },
      body: JSON.stringify({ spaceId: fx.sharedActor.spaceId }),
    });
    expect(sharedSpace.status).toBe(403);
    expect(fx.goals.get(fx.goalId)?.goal_status).toBe("active");
  });
});
