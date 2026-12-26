import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRepos } from "../bots/bot-repository.js";
import type { Prisma, PrismaClient } from "../database/client.js";
import { currentDbContext, runAsTenant } from "../database/row-security.js";
import { createAiMemberBot } from "../spaces/private-ai-organizations.js";
import {
  desktopSetting,
  legacyDesktopSetting,
  managedDesktop,
  resolveManagedDesktopComputer,
  resolveManagedDesktopComputerId,
} from "./managed-desktop.js";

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

  it("uses only the owner's team setting for native seats and never migrates or bridges a seat VM", async () => {
    const seat = { userId: "alice", spaceId: "team", threadId: "t-seat" };
    const home = { userId: seat.userId, spaceId: "home" };
    let enabled = true;
    const migrate = vi.fn();
    const db = {
      $transaction: migrate,
      $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
        const sql = strings.join("?");
        if (sql.includes("personal_bot_home")) {
          expect(currentDbContext()).toMatchObject({ spaceId: "team" });
          return [
            {
              homeSpaceId: "home",
              isAiOrgMember: true,
              teamId: null,
              botComputerId: "seat-vm",
              botComputerScope: "dedicated",
            },
          ];
        }
        expect(sql).toContain("FROM public.computers");
        expect(currentDbContext()).toMatchObject(home);
        return [{ id: "owner-vm" }];
      }),
      spaceSettingOverride: {
        findUnique: vi.fn(async ({ where }) => {
          expect(currentDbContext()).toMatchObject(home);
          expect(where.spaceId_userId_setting).toEqual(desktopSetting(home, "owner-vm"));
          return enabled ? { setting: "on" } : null;
        }),
      },
    } as unknown as PrismaClient;
    await runAsTenant(seat, async () => {
      expect(await resolveManagedDesktopComputerId(db, seat, "seat", "seat-vm")).toBe("owner-vm");
      enabled = false;
      expect(await managedDesktop(db, seat, "seat")).toEqual({ enabled: false });
      expect(currentDbContext()).toMatchObject({ spaceId: "team" });
      expect(migrate).not.toHaveBeenCalled();
    });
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
            threads: [{ id: "thread-1", reads: [] }],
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

  it("W3C-BING-LEGACY-DEDICATED Case A: lazily migrates idle legacy dedicated main bot to unique team computer when sub-bot queries without starting container", async () => {
    const actor = { userId: "emp-bing", spaceId: "home-bing" };
    const computers = new Map<
      string,
      {
        id: string;
        spaceId: string;
        userId: string;
        scope: "team" | "dedicated";
        scopeKey: string;
        homeKey: string;
        kind: string;
        state: string;
        maintenanceId: string | null;
        controlHolder: string;
        controlLeaseId: string | null;
        controlLeaseExpiresAt: Date | null;
      }
    >([
      [
        "comp-ded-bing",
        {
          id: "comp-ded-bing",
          spaceId: "home-bing",
          userId: "emp-bing",
          scope: "dedicated",
          scopeKey: "bot:bot-bing-main",
          homeKey: "bot-bing-main",
          kind: "docker",
          state: "stopped",
          maintenanceId: null,
          controlHolder: "none",
          controlLeaseId: null,
          controlLeaseExpiresAt: null,
        },
      ],
      [
        "comp-team-bing",
        {
          id: "comp-team-bing",
          spaceId: "home-bing",
          userId: "emp-bing",
          scope: "team",
          scopeKey: "team:home-bing:emp-bing",
          homeKey: "team-bing",
          kind: "docker",
          state: "stopped",
          maintenanceId: null,
          controlHolder: "none",
          controlLeaseId: null,
          controlLeaseExpiresAt: null,
        },
      ],
    ]);
    const bots = new Map<
      string,
      {
        id: string;
        spaceId: string;
        userId: string;
        computerId: string | null;
        computerSwitching: boolean;
      }
    >([
      [
        "bot-bing-main",
        {
          id: "bot-bing-main",
          spaceId: "home-bing",
          userId: "emp-bing",
          computerId: "comp-ded-bing",
          computerSwitching: false,
        },
      ],
      [
        "bot-bing-sub",
        {
          id: "bot-bing-sub",
          spaceId: "home-bing",
          userId: "emp-bing",
          computerId: "comp-team-bing",
          computerSwitching: false,
        },
      ],
    ]);
    const overrides = new Set<string>([
      legacyDesktopSetting(actor, "bot-bing-main", "comp-ded-bing").setting,
    ]);

    const tx = {
      $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join("?");
        if (sql.includes("FOR UPDATE")) {
          const cid = String(values[0]);
          const comp = computers.get(cid);
          return comp ? [comp] : [];
        }
        return [];
      }),
      computer: {
        findUnique: vi.fn(
          async ({ where }: { where: { id?: string; scopeKey?: string; homeKey?: string } }) => {
            for (const comp of computers.values()) {
              if (
                (where.id && comp.id === where.id) ||
                (where.scopeKey && comp.scopeKey === where.scopeKey) ||
                (where.homeKey && comp.homeKey === where.homeKey)
              ) {
                return comp;
              }
            }
            return null;
          },
        ),
        upsert: vi.fn(async ({ where }: { where: { scopeKey: string } }) => {
          for (const comp of computers.values()) {
            if (comp.scopeKey === where.scopeKey) return comp;
          }
          throw new Error("unexpected create");
        }),
      },
      bot: {
        findFirst: vi.fn(async () => null),
        updateMany: vi.fn(async ({ data }: { data: { computerId: string } }) => {
          for (const b of bots.values()) b.computerId = data.computerId;
          return { count: bots.size };
        }),
      },
      run: { findFirst: vi.fn(async () => null) },
      computerExecutionLease: { findFirst: vi.fn(async () => null) },
      spaceSettingOverride: {
        findUnique: vi.fn(
          async ({ where }: { where: { spaceId_userId_setting: { setting: string } } }) =>
            overrides.has(where.spaceId_userId_setting.setting)
              ? { setting: where.spaceId_userId_setting.setting }
              : null,
        ),
        findMany: vi.fn(async () => [...overrides].map((setting) => ({ setting }))),
        deleteMany: vi.fn(
          async ({ where }: { where: { setting?: { startsWith?: string; not?: string } } }) => {
            for (const key of [...overrides]) {
              if (
                (!where.setting?.startsWith || key.startsWith(where.setting.startsWith)) &&
                (!where.setting?.not || key !== where.setting.not)
              ) {
                overrides.delete(key);
              }
            }
            return { count: 1 };
          },
        ),
        upsert: vi.fn(async ({ create }: { create: { setting: string } }) => {
          overrides.add(create.setting);
          return create;
        }),
      },
    };
    const db = {
      ...tx,
      $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join("?");
        const [org, spaceId, userId, botId] = values.map(String);
        if (org !== "acme-org" || spaceId !== "home-bing" || userId !== "emp-bing") return [];
        if (sql.includes("legacyBotId")) {
          const results = [];
          for (const b of bots.values()) {
            const comp = b.computerId ? computers.get(b.computerId) : undefined;
            if (comp?.scope === "dedicated") {
              results.push({
                legacyBotId: b.id,
                legacyComputerId: comp.id,
                legacyState: comp.state,
                legacyMaintenanceId: comp.maintenanceId,
                legacyControlHolder: comp.controlHolder,
                legacyControlLeaseId: comp.controlLeaseId,
                legacyControlLeaseExpiresAt: comp.controlLeaseExpiresAt,
                legacySwitching: b.computerSwitching,
              });
            }
          }
          return results;
        }
        const bot = bots.get(botId!);
        if (!bot) return [];
        const botComp = bot.computerId ? computers.get(bot.computerId) : undefined;
        return [
          {
            teamId: "comp-team-bing",
            botComputerId: botComp?.id ?? null,
            botComputerScope: botComp?.scope ?? null,
          },
        ];
      }),
      $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaClient;

    // Sub-bot query triggers safe lazy migration: both bots converge to comp-team-bing, state stays stopped.
    expect(await managedDesktop(db, actor, "bot-bing-sub")).toEqual({ enabled: true });
    expect(bots.get("bot-bing-main")?.computerId).toBe("comp-team-bing");
    expect(bots.get("bot-bing-sub")?.computerId).toBe("comp-team-bing");
    expect([...overrides]).toEqual(['managed-desktop:["comp-team-bing"]']);
    expect(computers.get("comp-team-bing")?.state).toBe("stopped");
    expect(computers.get("comp-ded-bing")?.state).toBe("stopped");

    // Old main bot also reads enabled: true and resolves to the unique team computer.
    expect(await managedDesktop(db, actor, "bot-bing-main")).toEqual({ enabled: true });
    const resolvedForMain = await resolveManagedDesktopComputer(
      db,
      actor,
      "bot-bing-main",
      computers.get("comp-ded-bing")!,
    );
    expect(resolvedForMain?.id).toBe("comp-team-bing");

    // Cross-employee, project space, and public bots still strictly receive undefined.
    expect(
      await managedDesktop(db, { userId: "emp-other", spaceId: "home-bing" }, "bot-bing-sub"),
    ).toBeUndefined();
    expect(
      await managedDesktop(db, { userId: "emp-bing", spaceId: "project-500kw" }, "bot-project"),
    ).toBeUndefined();
    expect(
      await managedDesktop(db, { userId: "emp-bing", spaceId: "shared-org" }, "bot-public"),
    ).toBeUndefined();
  });

  it("W3C-BING-LEGACY-DEDICATED Case B: bridges running legacy dedicated container to personal sub-bot without interrupting it, then migrates once stopped", async () => {
    const actor = { userId: "emp-bing", spaceId: "home-bing" };
    const dedComp = {
      id: "comp-ded-bing",
      spaceId: "home-bing",
      userId: "emp-bing",
      scope: "dedicated",
      scopeKey: "bot:bot-bing-main",
      homeKey: "bot-bing-main",
      kind: "docker",
      state: "running",
      maintenanceId: null,
      controlHolder: "none",
      controlLeaseId: null,
      controlLeaseExpiresAt: null,
    };
    const teamComp = {
      id: "comp-team-bing",
      spaceId: "home-bing",
      userId: "emp-bing",
      scope: "team",
      scopeKey: "team:home-bing:emp-bing",
      homeKey: "team-bing",
      kind: "docker",
      state: "stopped",
      maintenanceId: null,
      controlHolder: "none",
      controlLeaseId: null,
      controlLeaseExpiresAt: null,
    };
    const bots = new Map<string, { id: string; computerId: string }>([
      ["bot-bing-main", { id: "bot-bing-main", computerId: "comp-ded-bing" }],
      ["bot-bing-sub", { id: "bot-bing-sub", computerId: "comp-team-bing" }],
    ]);
    const overrides = new Set<string>([
      legacyDesktopSetting(actor, "bot-bing-main", "comp-ded-bing").setting,
    ]);
    let activeRun: { id: string } | null = null;
    const computers = new Map([
      [dedComp.id, dedComp],
      [teamComp.id, teamComp],
    ]);

    const tx = {
      $queryRaw: vi.fn(async (_strings: TemplateStringsArray, cid: string) => {
        const comp = computers.get(String(cid));
        return comp ? [comp] : [];
      }),
      computer: {
        findUnique: vi.fn(async ({ where }: { where: { id?: string; scopeKey?: string } }) => {
          for (const c of computers.values()) {
            if (
              (where.id && c.id === where.id) ||
              (where.scopeKey && c.scopeKey === where.scopeKey)
            )
              return c;
          }
          return null;
        }),
        upsert: vi.fn(async () => teamComp),
      },
      bot: {
        findFirst: vi.fn(async () => null),
        updateMany: vi.fn(async ({ data }: { data: { computerId: string } }) => {
          for (const b of bots.values()) b.computerId = data.computerId;
          return { count: bots.size };
        }),
      },
      run: { findFirst: vi.fn(async () => activeRun) },
      computerExecutionLease: { findFirst: vi.fn(async () => null) },
      spaceSettingOverride: {
        findUnique: vi.fn(
          async ({ where }: { where: { spaceId_userId_setting: { setting: string } } }) =>
            overrides.has(where.spaceId_userId_setting.setting)
              ? { setting: where.spaceId_userId_setting.setting }
              : null,
        ),
        findMany: vi.fn(async () => [...overrides].map((setting) => ({ setting }))),
        deleteMany: vi.fn(
          async ({ where }: { where: { setting?: { startsWith?: string; not?: string } } }) => {
            for (const key of [...overrides]) {
              if (
                (!where.setting?.startsWith || key.startsWith(where.setting.startsWith)) &&
                (!where.setting?.not || key !== where.setting.not)
              ) {
                overrides.delete(key);
              }
            }
            return { count: 1 };
          },
        ),
        upsert: vi.fn(async ({ create }: { create: { setting: string } }) => {
          overrides.add(create.setting);
          return create;
        }),
      },
    };
    const transactionSpy = vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx));
    const db = {
      ...tx,
      $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join("?");
        const [org, spaceId, userId, botId] = values.map(String);
        if (org !== "acme-org" || spaceId !== "home-bing" || userId !== "emp-bing") return [];
        if (sql.includes("legacyBotId")) {
          const results = [];
          for (const b of bots.values()) {
            const comp = computers.get(b.computerId);
            if (comp?.scope === "dedicated") {
              results.push({
                legacyBotId: b.id,
                legacyComputerId: comp.id,
                legacyState: comp.state,
                legacyMaintenanceId: null,
                legacyControlHolder: "none",
                legacyControlLeaseId: null,
                legacyControlLeaseExpiresAt: null,
                legacySwitching: false,
              });
            }
          }
          return results;
        }
        const bot = bots.get(botId!);
        if (!bot) return [];
        const botComp = computers.get(bot.computerId)!;
        return [
          {
            teamId: teamComp.id,
            botComputerId: botComp.id,
            botComputerScope: botComp.scope,
          },
        ];
      }),
      $transaction: transactionSpy,
    } as unknown as PrismaClient;

    // 1. While legacy dedicated container is running: sub-bot immediately gets enabled=true & resolves to comp-ded-bing without migrating.
    expect(await managedDesktop(db, actor, "bot-bing-sub")).toEqual({ enabled: true });
    expect(transactionSpy).not.toHaveBeenCalled();
    expect(bots.get("bot-bing-main")?.computerId).toBe("comp-ded-bing");
    const bridged = await resolveManagedDesktopComputer(db, actor, "bot-bing-sub", teamComp);
    expect(bridged).toMatchObject({ id: "comp-ded-bing", state: "running" });

    // 2. If container is stopped but a run is still active on it: still bridges without migrating.
    dedComp.state = "stopped";
    activeRun = { id: "run-active" };
    expect(await managedDesktop(db, actor, "bot-bing-sub")).toEqual({ enabled: true });
    expect(transactionSpy).not.toHaveBeenCalled();

    // 3. Once container is stopped and run finishes: next read lazily converges all personal bots to comp-team-bing.
    activeRun = null;
    expect(await managedDesktop(db, actor, "bot-bing-sub")).toEqual({ enabled: true });
    expect(transactionSpy).toHaveBeenCalledOnce();
    expect(bots.get("bot-bing-main")?.computerId).toBe("comp-team-bing");
    expect(bots.get("bot-bing-sub")?.computerId).toBe("comp-team-bing");
    expect([...overrides]).toEqual(['managed-desktop:["comp-team-bing"]']);
  });
});
