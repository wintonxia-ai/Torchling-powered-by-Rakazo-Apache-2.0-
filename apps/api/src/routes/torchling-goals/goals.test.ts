import { goalCommand } from "@rakazo/contracts";
import type { Pool } from "@rakazo/db";
import { Hono } from "hono";
import { afterEach, expect, it, vi } from "vitest";
import { wave5GoalCommand } from "../../../../../packages/contracts/src/torchling-wave5-goals.js";
import { mountTorchlingPlatform } from "../../torchling/mount.js";
import { attachLive } from "../../torchling/stage-a-composition/registry.js";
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
