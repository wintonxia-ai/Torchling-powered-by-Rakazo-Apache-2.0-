import { describe, expect, it, vi } from "vitest";
import { taskCatalogFromTool } from "./task-catalog.js";
import { TASK_CATALOG_GUIDANCE } from "./task-catalog.prompt.js";

describe("task catalog", () => {
  it("uses only tenant-scoped task results, keeps parked entries and hides private tasks in groups", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "org");
    const rows = [
      {
        source: "quick_work",
        status: "parked",
        id: "q",
        title: "预算",
        notes: "user@example.test",
      },
      { source: "work_orders", status: "returned", id: "w", title: "审核", notes: "重核" },
    ];
    const tx = {
      $executeRaw: vi.fn(),
      $queryRaw: vi.fn(async (query: TemplateStringsArray | { text: string }) => {
        const text = "text" in query ? query.text : query.join("");
        if (text.includes("AS allowed")) return [{ allowed: true }];
        if (text.includes("WITH tasks")) return rows;
        return [];
      }),
    };
    const prisma = {
      $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
      scratchpadItem: { findMany: vi.fn() },
      routine: { findMany: async () => [] },
      taughtSkill: { findMany: async () => [] },
      space: { findFirst: async () => null },
      agentSkill: { findMany: async () => [] },
    };
    const deps = { prisma: prisma as never };
    const user = { spaceId: "home", userId: "owner", botId: "assistant" };
    const result = await taskCatalogFromTool(deps, user);
    expect(result.guidance).not.toMatch(/scratchpad|open work/i);
    expect(result.tasks).toEqual([
      { ...rows[0], notes: expect.not.stringContaining("example.test") },
      rows[1],
    ]);
    expect((await taskCatalogFromTool(deps, { ...user, groupThreadId: "group" })).tasks).toEqual(
      [],
    );
    expect(tx.$executeRaw).toHaveBeenCalledExactlyOnceWith(["SET LOCAL ROLE rakazo_app"]);
    expect(prisma.scratchpadItem.findMany).not.toHaveBeenCalled();
  });
  it("returns the bot's saved work records", async () => {
    const prisma = {
      scratchpadItem: {
        findMany: vi.fn(async () => [
          {
            id: "item-1",
            botId: "bot-1",
            title: "Check the inbox",
            status: "open",
            notes: "Use the connected mail tool.",
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            updatedAt: new Date("2026-01-02T00:00:00.000Z"),
          },
        ]),
      },
      routine: {
        findMany: vi.fn(async () => [
          {
            id: "routine-1",
            name: "Morning report",
            prompt: "Read the report and summarize it.",
            crons: ["0 9 * * *"],
            active: true,
            nextRunAt: new Date("2026-01-03T09:00:00.000Z"),
          },
        ]),
      },
      taughtSkill: {
        findMany: vi.fn(async (_args: Record<string, unknown>) => [
          { id: "taught-1", name: "Export report", goal: "Export the report", status: "saved" },
        ]),
      },
      space: { findFirst: vi.fn(async () => null) },
      agentSkill: {
        findMany: vi.fn(async () => [
          {
            id: "skill-1",
            name: "Daily report",
            description: "Build the daily report",
            content: "steps",
            source: "user",
          },
        ]),
      },
    };

    const result = await taskCatalogFromTool(
      { prisma: prisma as never },
      {
        spaceId: "space-1",
        botId: "bot-1",
        userId: "user-1",
      },
    );

    expect(result.tasks).toEqual([
      expect.objectContaining({ id: "item-1", title: "Check the inbox", source: "scratchpad" }),
    ]);
    expect(result.routines).toEqual([
      expect.objectContaining({ routineId: "routine-1", name: "Morning report", active: true }),
    ]);
    expect(result.taughtSkills).toEqual([
      {
        id: "taught-1",
        name: "Export report",
        goal: "Export the report",
        status: "saved",
        source: "taught_skill",
      },
    ]);
    expect(prisma.taughtSkill.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          spaceId: "space-1",
          botId: "bot-1",
          status: "saved",
        },
      }),
    );
    expect(prisma.taughtSkill.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.not.objectContaining({ userId: expect.anything() }),
      }),
    );
    expect(result.skills).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Daily report", source: "user", readOnly: false }),
      ]),
    );
    expect(result.guidance).toBe(TASK_CATALOG_GUIDANCE);
  });

  it("lists a group run's routines from every chat and marks the ones posting there", async () => {
    const findMany = vi.fn(async (_args: Record<string, unknown>) => [
      { id: "r-dm", name: "Daily check", crons: ["0 8 * * *"], threadId: "dm-thread" },
      { id: "r-group", name: "Digest", crons: ["0 9 * * *"], threadId: "group-thread" },
    ]);
    const prisma = {
      scratchpadItem: { findMany: vi.fn(async () => []) },
      routine: { findMany },
      taughtSkill: { findMany: vi.fn(async () => []) },
      space: { findFirst: vi.fn(async () => null) },
      agentSkill: { findMany: vi.fn(async () => []) },
    };
    const result = await taskCatalogFromTool(
      { prisma: prisma as never },
      {
        spaceId: "space-1",
        botId: "bot-1",
        userId: "user-1",
        groupThreadId: "group-thread",
      },
    );
    expect(findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { spaceId: "space-1", botId: "bot-1" },
    });
    expect(findMany.mock.calls[0]?.[0]?.where).not.toHaveProperty("threadId");
    expect(result.routines).toEqual([
      expect.objectContaining({ routineId: "r-dm", inThisChat: false }),
      expect.objectContaining({ routineId: "r-group", inThisChat: true }),
    ]);
  });
});
