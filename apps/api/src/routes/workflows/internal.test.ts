import type { PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountInternalWorkflows } from "./internal.js";

const team = "7ab071ed-0b94-4613-9c96-dabaf0155dd8",
  flow = "1d95c206-f816-4834-9bf2-17da9e20c1ea";
const root = "/api/v1/torchling/ai-orgs/" + team + "/workflows";
const url = root + "/" + flow + "/feedback";
const origin = "https://example.invalid";
const db = vi.fn(async () => [{ result: { status: 403 } }]);
const app = new Hono();
mountInternalWorkflows(app, { $queryRaw: db } as unknown as PrismaClient, origin, async () => ({
  actor: {
    userId: "case",
    spaceId: "home",
    email: "case@example.invalid",
    isDeploymentOwner: false,
  },
  sessionId: "session",
}));
const post = (data: object, source = origin) =>
  app.request(url, {
    method: "POST",
    headers: { origin: source, "content-type": "application/json" },
    body: JSON.stringify(data),
  });
beforeEach(() => {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "enterprise");
});
afterEach(() => {
  vi.unstubAllEnvs();
  db.mockClear();
});
it("binds each read to its session, team and optional workflow", async () => {
  for (const [path, op] of [
    [root, "list"],
    [root + "/" + flow, "detail"],
    [url, "feedback"],
  ] as const) {
    expect((await app.request(path)).status).toBe(403);
    expect(db).toHaveBeenLastCalledWith(
      expect.anything(),
      "enterprise",
      "session",
      team,
      op === "list" ? null : flow,
      op,
      "{}",
    );
  }
});
it("validates whole stars, bounds, field ownership and origin before writing", async () => {
  for (const data of [
    { score: 1.2 },
    { score: 6 },
    { score: 0 },
    { actor: "lead", score: 4 },
    { score: 4, comment: "x".repeat(1001) },
  ])
    expect((await post({ comment: "test", ...data })).status).toBe(400);
  expect((await post({ score: 5, comment: "" }, "https://other.invalid")).status).toBe(403);
  expect(db).not.toHaveBeenCalled();
});
it("keeps the database decision when submitting an optimization request", async () => {
  const data = { score: 4, comment: "减少等待", requestLeadBotOptimization: true, version: 2 };
  expect((await post(data)).status).toBe(403);
  expect(db).toHaveBeenCalledWith(
    expect.anything(),
    "enterprise",
    "session",
    team,
    flow,
    "rate",
    JSON.stringify(data),
  );
});
