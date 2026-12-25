import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRepos } from "../bots/bot-repository.js";
import type { Prisma, PrismaClient } from "../database/client.js";
import { createAiMemberBot } from "../spaces/private-ai-organizations.js";
import { desktopSetting, legacyDesktopSetting, managedDesktop } from "./managed-desktop.js";

describe("managedDesktop personal-space 1+1 semantics", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "acme-org");
    vi.stubEnv("SANDBOX_PROVIDER", "docker");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keys desktopSetting strictly by computerId (space-level) independent of botId", () => {
    const actor = { userId: "emp-a", spaceId: "home-a" };
    expect(desktopSetting(actor, "comp-team-a")).toEqual({
      spaceId: "home-a",
      userId: "emp-a",
      setting: 'managed-desktop:["comp-team-a"]',
    });
    expect(legacyDesktopSetting(actor, "bot-main", "comp-ded-a")).toEqual({
      spaceId: "home-a",
      userId: "emp-a",
      setting: 'managed-desktop:["bot-main","comp-ded-a"]',
    });
  });

  it("shares managedDesktop enabled state across main and sub-bots while rejecting cross-employee, public, and project bots", async () => {
    const overrides = new Set<string>([
      desktopSetting({ userId: "emp-a", spaceId: "home-a" }, "comp-team-a").setting,
    ]);
    const bots = new Map([
      [
        "bot-a-main",
        {
          spaceId: "home-a",
          userId: "emp-a",
          teamId: "comp-team-a",
          botComputerId: "comp-team-a",
          botComputerScope: "team",
        },
      ],
      [
        "bot-a-sub",
        {
          spaceId: "home-a",
          userId: "emp-a",
          teamId: "comp-team-a",
          botComputerId: "comp-team-a",
          botComputerScope: "team",
        },
      ],
      [
        "bot-a-legacy",
        {
          spaceId: "home-a",
          userId: "emp-a",
          teamId: "comp-team-a",
          botComputerId: "comp-ded-old",
          botComputerScope: "dedicated",
        },
      ],
    ]);

    const db = {
      $queryRaw: vi.fn(async (_strings: TemplateStringsArray, ...values: unknown[]) => {
        // values: [org, spaceId, userId, botId]
        const [org, spaceId, userId, botId] = values.map(String);
        if (org !== "acme-org") return [];
        const entry = bots.get(botId!);
        if (!entry || entry.spaceId !== spaceId || entry.userId !== userId) return [];
        return [
          {
            teamId: entry.teamId,
            botComputerId: entry.botComputerId,
            botComputerScope: entry.botComputerScope,
          },
        ];
      }),
      spaceSettingOverride: {
        findUnique: vi.fn(
          async ({ where }: { where: { spaceId_userId_setting: { setting: string } } }) =>
            overrides.has(where.spaceId_userId_setting.setting)
              ? { setting: where.spaceId_userId_setting.setting }
              : null,
        ),
      },
    } as unknown as Pick<PrismaClient, "$queryRaw" | "spaceSettingOverride">;

    // Main bot and personal sub-bot both see enabled: true via single space-level key.
    expect(await managedDesktop(db, { userId: "emp-a", spaceId: "home-a" }, "bot-a-main")).toEqual({
      enabled: true,
    });
    expect(await managedDesktop(db, { userId: "emp-a", spaceId: "home-a" }, "bot-a-sub")).toEqual({
      enabled: true,
    });

    // Cross-employee B, public bot, and project bot all receive undefined.
    expect(
      await managedDesktop(db, { userId: "emp-b", spaceId: "home-a" }, "bot-a-main"),
    ).toBeUndefined();
    expect(
      await managedDesktop(db, { userId: "emp-a", spaceId: "project-1" }, "bot-project"),
    ).toBeUndefined();
    expect(
      await managedDesktop(db, { userId: "emp-a", spaceId: "shared-org" }, "bot-public"),
    ).toBeUndefined();

    // Legacy dedicated bot still reads legacyDesktopSetting before migration.
    expect(
      await managedDesktop(db, { userId: "emp-a", spaceId: "home-a" }, "bot-a-legacy"),
    ).toEqual({
      enabled: false,
    });
    overrides.add(
      legacyDesktopSetting({ userId: "emp-a", spaceId: "home-a" }, "bot-a-legacy", "comp-ded-old")
        .setting,
    );
    expect(
      await managedDesktop(db, { userId: "emp-a", spaceId: "home-a" }, "bot-a-legacy"),
    ).toEqual({
      enabled: true,
    });
  });

  it("binds all active personal bots to the single team computer on setBotComputer managed toggle", async () => {
    const botRows = [
      {
        id: "bot-main",
        spaceId: "home-a",
        userId: "emp-a",
        archivedAt: null,
        parentBotId: null,
        spawnKey: null,
        computerId: "comp-ded-old" as string | null,
      },
      {
        id: "bot-sub-null",
        spaceId: "home-a",
        userId: "emp-a",
        archivedAt: null,
        parentBotId: null,
        spawnKey: null,
        computerId: null as string | null,
      },
    ];
    const teamComputer = {
      id: "comp-team-a",
      spaceId: "home-a",
      userId: "emp-a",
      scope: "team",
      scopeKey: "team:home-a:emp-a",
      homeKey: "team-digest",
      kind: "docker",
    };
    const settings = new Set<string>(['managed-desktop:["bot-main","comp-ded-old"]']);
    const tx = {
      computer: {
        findUnique: vi.fn(async () => teamComputer),
        upsert: vi.fn(async () => teamComputer),
      },
      bot: {
        findFirst: vi.fn(async ({ where }: { where: { id: string } }) => {
          const found = botRows.find((b) => b.id === where.id);
          return found
            ? { ...found, computer: { id: "comp-ded-old", scope: "dedicated", kind: "docker" } }
            : null;
        }),
        updateMany: vi.fn(async ({ data }: { data: { computerId: string } }) => {
          for (const b of botRows) b.computerId = data.computerId;
          return { count: botRows.length };
        }),
        findFirstOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
          const found = botRows.find((b) => b.id === where.id)!;
          return {
            ...found,
            name: "主助手",
            description: "",
            instructions: "",
            color: "#3b82f6",
            notifyOnFinish: true,
            pinned: false,
            sectionId: null,
            memoryScope: null,
            createdAt: new Date("2026-12-25T00:00:00Z"),
            updatedAt: new Date("2026-12-25T00:00:00Z"),
            thread: { id: "thread-1", reads: [] },
            computer: teamComputer,
          };
        }),
      },
      spaceSettingOverride: {
        deleteMany: vi.fn(
          async ({ where }: { where: { setting?: { startsWith?: string; not?: string } } }) => {
            for (const key of [...settings]) {
              if (
                (!where.setting?.startsWith || key.startsWith(where.setting.startsWith)) &&
                (!where.setting?.not || key !== where.setting.not)
              ) {
                settings.delete(key);
              }
            }
            return { count: 1 };
          },
        ),
        upsert: vi.fn(async ({ create }: { create: { setting: string } }) => {
          settings.add(create.setting);
          return create;
        }),
      },
    };
    const prisma = {
      ...tx,
      $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaClient;

    const repos = createRepos(prisma);
    const actor = {
      userId: "emp-a",
      spaceId: "home-a",
      email: "a@example.com",
      isDeploymentOwner: false,
    };

    // Enable: binds both main and null sub-bot to comp-team-a and migrates override to space-level key.
    const enabledBot = await repos.setBotComputer(actor, "bot-main", "team", true);
    expect(enabledBot.computerMode).toBe("team");
    expect(botRows.every((b) => b.computerId === "comp-team-a")).toBe(true);
    expect([...settings]).toEqual(['managed-desktop:["comp-team-a"]']);

    // Disable: removes space-level override cleanly.
    await repos.setBotComputer(actor, "bot-main", "team", false);
    expect([...settings]).toEqual([]);
  });

  it("binds createAiMemberBot directly to the personal space team computer instead of leaving computerId null", async () => {
    let createdData: Record<string, unknown> | undefined;
    const tx = {
      deploymentSettings: { findUnique: vi.fn(async () => null) },
      computer: {
        findUnique: vi.fn(async () => null),
        upsert: vi.fn(async ({ create }: { create: Record<string, unknown> }) => ({
          ...create,
          id: "comp-team-home-a",
        })),
      },
      bot: {
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          createdData = data;
          return { id: "bot-sub-new" };
        }),
      },
      agentImport: { create: vi.fn(async () => ({})) },
    } as unknown as Prisma.TransactionClient;

    await createAiMemberBot(tx, "home-a", "emp-a", { template: "BOT-002", name: "文档副助手" });
    expect(createdData).toMatchObject({
      spaceId: "home-a",
      userId: "emp-a",
      computerId: "comp-team-home-a",
    });
  });
});
