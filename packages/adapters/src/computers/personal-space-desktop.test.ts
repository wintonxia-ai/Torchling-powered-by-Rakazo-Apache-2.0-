import type { AgentHomeStore, SandboxProvider } from "@rakazo/adapter-kit";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import * as dbModule from "@rakazo/db";
import { computerLeaseTopic, IsolationError } from "@rakazo/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryRealtimeFanout } from "../notifications/realtime.js";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import { claimRunAttempt } from "../runs/lifecycle/run-attempt.js";
import * as runLifecycleModule from "../runs/lifecycle/run-lifecycle.js";
import { switchBotComputer } from "./bot-computer-switch.js";
import {
  acquireComputerExecutionLease,
  ComputerBusyError,
  releaseComputerExecutionLease,
  waitForRunComputerLease,
} from "./computer-lifecycle.js";
import * as computerWorkspaceModule from "./computer-workspace.js";

describe("personal-space managed desktop switch, single-active mutex, and queue wakeup", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "acme-org");
    vi.stubEnv("SANDBOX_PROVIDER", "docker");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("rejects non-personal / cross-employee / public / project bots and dedicated mode on switchBotComputer", async () => {
    const actor = {
      userId: "emp-b",
      spaceId: "home-a",
      email: "b@example.com",
      isDeploymentOwner: false,
    };
    vi.spyOn(dbModule, "managedDesktop").mockResolvedValue(undefined);
    const deps = {
      prisma: {} as PrismaClient,
      home: {} as AgentHomeStore,
      sandbox: {} as SandboxProvider,
      events: { draftRecordingsOfLease: vi.fn(async () => []) } as unknown as Pick<
        ThreadEvents,
        "draftRecordingsOfLease"
      >,
      repos: {
        getBot: vi.fn(async () => ({
          id: "bot-a-main",
          userId: "emp-a",
          computerId: "comp-team-a",
          computer: { id: "comp-team-a", scope: "team", kind: "docker", state: "stopped" },
        })),
        setBotComputer: vi.fn(),
      },
    };

    await expect(
      switchBotComputer(deps as never, actor, "bot-a-main", "team", true),
    ).rejects.toBeInstanceOf(IsolationError);

    vi.spyOn(dbModule, "managedDesktop").mockResolvedValue({ enabled: false });
    await expect(
      switchBotComputer(deps as never, actor, "bot-a-main", "dedicated", true),
    ).rejects.toBeInstanceOf(IsolationError);
    expect(deps.repos.setBotComputer).not.toHaveBeenCalled();
  });

  it("checkpoints running legacy dedicated containers on enable and refuses disable while any bot run or takeover is active", async () => {
    const actor = {
      userId: "emp-a",
      spaceId: "home-a",
      email: "a@example.com",
      isDeploymentOwner: false,
    };
    vi.spyOn(dbModule, "managedDesktop").mockResolvedValue({ enabled: true });
    vi.spyOn(dbModule, "expireComputerExecutionLeases").mockResolvedValue(undefined);
    vi.spyOn(dbModule, "recordComputerRunEnd").mockResolvedValue(undefined);
    const checkpointSpy = vi
      .spyOn(computerWorkspaceModule, "checkpointAndStopComputer")
      .mockResolvedValue(undefined);

    const legacyComp = {
      id: "comp-legacy-ded",
      scope: "dedicated",
      kind: "docker",
      state: "running",
      providerRef: "ctr-legacy",
      controlHolder: "none",
      controlLeaseId: null,
      controlLeaseExpiresAt: null,
      controlBotId: null,
    };
    const teamComp = {
      id: "comp-team-a",
      scope: "team",
      kind: "docker",
      state: "running",
      providerRef: "ctr-team",
      controlHolder: "none",
      controlLeaseId: null,
      controlLeaseExpiresAt: null,
      controlBotId: null,
    };

    let activeRun: { id: string } | null = null;
    const personalBots = [
      {
        id: "bot-main",
        userId: "emp-a",
        spaceId: "home-a",
        computerId: legacyComp.id,
        computer: legacyComp,
      },
      { id: "bot-sub", userId: "emp-a", spaceId: "home-a", computerId: null, computer: null },
    ];
    const prisma = {
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
      $queryRaw: vi.fn(async () => [{ id: "comp-1", maintenanceId: null }]),
      bot: {
        findMany: vi.fn(async () => personalBots),
        updateMany: vi.fn(async () => ({ count: personalBots.length })),
      },
      computer: {
        findFirst: vi.fn(async () => teamComp),
        update: vi.fn(async () => ({})),
      },
      run: {
        findFirst: vi.fn(async () => activeRun),
      },
    } as unknown as PrismaClient;

    const setBotComputer = vi.fn(async () => ({ id: "bot-main", computerMode: "team" as const }));
    const deps = {
      prisma,
      home: {} as AgentHomeStore,
      sandbox: {} as SandboxProvider,
      events: { draftRecordingsOfLease: vi.fn(async () => []) } as unknown as Pick<
        ThreadEvents,
        "draftRecordingsOfLease"
      >,
      repos: {
        getBot: vi.fn(async () => personalBots[0]),
        setBotComputer,
      },
    };

    // Enable: checkpoints & stops running legacy dedicated container, then binds all bots to team VM.
    await switchBotComputer(deps as never, actor, "bot-main", "team", true);
    expect(checkpointSpy).toHaveBeenCalledTimes(1);
    expect(checkpointSpy).toHaveBeenCalledWith(
      expect.anything(),
      legacyComp,
      expect.objectContaining({ providerRef: "ctr-legacy" }),
      expect.anything(),
    );
    expect(setBotComputer).toHaveBeenCalledWith(actor, "bot-main", "team", true);

    // Now both bots share teamComp; disable must refuse if ANY bot has an active computer-using run.
    personalBots[0]!.computerId = teamComp.id;
    personalBots[0]!.computer = teamComp as never;
    personalBots[1]!.computerId = teamComp.id;
    personalBots[1]!.computer = teamComp as never;
    activeRun = { id: "run-sub-active" };
    await expect(
      switchBotComputer(deps as never, actor, "bot-main", "team", false),
    ).rejects.toThrow("Stop the bot first");

    // Disable must also refuse if a human takeover lease is active.
    activeRun = null;
    teamComp.controlHolder = "user";
    teamComp.controlLeaseId = "lease-human" as never;
    teamComp.controlLeaseExpiresAt = new Date(Date.now() + 60_000) as never;
    await expect(
      switchBotComputer(deps as never, actor, "bot-main", "team", false),
    ).rejects.toThrow("Release the computer first");

    // Once idle and released, disable checkpoints & stops shared team VM and clears override.
    teamComp.controlHolder = "none";
    teamComp.controlLeaseId = null;
    teamComp.controlLeaseExpiresAt = null;
    checkpointSpy.mockClear();
    await switchBotComputer(deps as never, actor, "bot-main", "team", false);
    expect(checkpointSpy).toHaveBeenCalledTimes(1);
    expect(checkpointSpy).toHaveBeenCalledWith(
      expect.anything(),
      teamComp,
      expect.objectContaining({ providerRef: "ctr-team" }),
      expect.anything(),
    );
    expect(setBotComputer).toHaveBeenLastCalledWith(actor, "bot-main", "team", false);
  });

  it("enforces cross-bot single-active mutex on shared team computer and auto-wakes waiting personal sub-bot upon release", async () => {
    type LeaseRow = {
      id: string;
      computerId: string;
      botId: string;
      runId: string;
      fence: number;
      expiresAt: Date;
    };
    const leases: LeaseRow[] = [];
    const realtime = new InMemoryRealtimeFanout();
    const queryRawCalls: string[] = [];

    const tx = {
      $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
        queryRawCalls.push(strings.join(" "));
        return [{ id: "ok" }];
      }),
      run: {
        update: vi.fn(async () => ({})),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      bot: {
        findUnique: vi.fn(async () => ({
          computerId: "comp-team-a",
          computerSwitching: false,
          archivedAt: null,
        })),
      },
      computer: {
        findUniqueOrThrow: vi.fn(async () => ({
          id: "comp-team-a",
          scope: "team",
          state: "running",
          maintenanceId: null,
          updatedAt: new Date(),
        })),
      },
      computerExecutionLease: {
        findFirst: vi.fn(
          async ({
            where,
          }: {
            where: {
              computerId: string;
              botId?: { not: string };
              expiresAt: { gt: Date };
            };
          }) =>
            leases.find(
              (row) =>
                row.computerId === where.computerId &&
                (!where.botId?.not || row.botId !== where.botId.not) &&
                row.expiresAt > where.expiresAt.gt,
            ) ?? null,
        ),
        updateManyAndReturn: vi.fn(
          async ({
            where,
            data,
          }: {
            where: {
              computerId: string;
              botId: string;
              OR: Array<{ expiresAt?: { lt: Date }; runId?: string }>;
            };
            data: { runId: string; expiresAt: Date; fence: { increment: number } };
          }) => {
            const found = leases.find(
              (row) =>
                row.computerId === where.computerId &&
                row.botId === where.botId &&
                where.OR.some(
                  (cond) =>
                    (cond.expiresAt?.lt && row.expiresAt < cond.expiresAt.lt) ||
                    (cond.runId && row.runId === cond.runId),
                ),
            );
            if (!found) return [];
            found.runId = data.runId;
            found.expiresAt = data.expiresAt;
            found.fence += data.fence.increment;
            return [{ fence: found.fence }];
          },
        ),
        create: vi.fn(
          async ({
            data,
          }: {
            data: {
              computerId: string;
              botId: string;
              runId: string;
              fence: number;
              expiresAt: Date;
            };
          }) => {
            if (
              leases.some((row) => row.computerId === data.computerId && row.botId === data.botId)
            ) {
              throw Object.assign(new Error("unique"), { code: "P2002" });
            }
            const row: LeaseRow = { id: `lease-${leases.length + 1}`, ...data };
            leases.push(row);
            return { fence: row.fence };
          },
        ),
        updateMany: vi.fn(
          async ({
            where,
            data,
          }: {
            where: { computerId?: string; botId?: string; runId?: string; fence?: number };
            data: { expiresAt: Date };
          }) => {
            let count = 0;
            for (const row of leases) {
              if (
                (!where.computerId || row.computerId === where.computerId) &&
                (!where.botId || row.botId === where.botId) &&
                (!where.runId || row.runId === where.runId) &&
                (where.fence === undefined || row.fence === where.fence)
              ) {
                row.expiresAt = data.expiresAt;
                count += 1;
              }
            }
            return { count };
          },
        ),
      },
    };
    const prisma = {
      ...tx,
      $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaClient;

    // 1. Main bot acquires lease on shared team computer (locks computers row FOR UPDATE).
    const mainLease = await acquireComputerExecutionLease(prisma, {
      computerId: "comp-team-a",
      botId: "bot-main",
      runId: "run-main",
      workerId: "worker-1",
      runFence: 1,
    });
    expect(mainLease).toMatchObject({
      computerId: "comp-team-a",
      botId: "bot-main",
      runId: "run-main",
    });
    expect(
      queryRawCalls.some(
        (q) => q.includes("FROM computers WHERE id =") && q.includes("FOR UPDATE"),
      ),
    ).toBe(true);

    // 2. Concurrent personal sub-bot immediately gets ComputerBusyError.
    await expect(
      acquireComputerExecutionLease(prisma, {
        computerId: "comp-team-a",
        botId: "bot-sub",
        runId: "run-sub",
        workerId: "worker-2",
        runFence: 1,
      }),
    ).rejects.toBeInstanceOf(ComputerBusyError);

    // 3. Sub-bot waits in queue via waitForRunComputerLease and wakes automatically when main bot releases.
    const abort = new AbortController();
    const waiting = waitForRunComputerLease(
      prisma,
      {
        computerId: "comp-team-a",
        botId: "bot-sub",
        runId: "run-sub",
        workerId: "worker-2",
        runFence: 1,
      },
      abort.signal,
      realtime,
    );

    await new Promise((r) => setTimeout(r, 20));
    await releaseComputerExecutionLease(prisma, mainLease);
    await realtime.publish(computerLeaseTopic("comp-team-a"), "");

    const subLease = await waiting;
    expect(subLease).toMatchObject({
      computerId: "comp-team-a",
      botId: "bot-sub",
      runId: "run-sub",
    });
  });

  it("requeues a blocked personal sub-bot with waitForLease=true when another bot holds the shared team computer", async () => {
    const claimSpy = vi.spyOn(runLifecycleModule, "claimRun").mockResolvedValue({
      fence: 2,
      current: { startedAt: null },
    } as never);
    const requeueSpy = vi
      .spyOn(runLifecycleModule, "requeueComputerRun")
      .mockResolvedValue(undefined);

    const findFirstCalls: Array<Record<string, unknown>> = [];
    const leaseFindFirst = vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      findFirstCalls.push(where);
      return { id: "lease-held-by-main" };
    });

    const prisma = {
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
      $queryRaw: vi.fn(async () => [{ id: "ok" }]),
      bot: {
        findUniqueOrThrow: vi.fn(async () => ({
          computerId: "comp-team-a",
          computerSwitching: false,
          computer: { scope: "team" },
        })),
      },
      computer: {
        findUniqueOrThrow: vi.fn(async () => ({
          id: "comp-team-a",
          scope: "team",
          state: "running",
          maintenanceId: null,
          updatedAt: new Date(),
        })),
      },
      run: { update: vi.fn(async () => ({})) },
      computerExecutionLease: {
        findFirst: leaseFindFirst,
      },
    } as unknown as PrismaClient;

    const deps = {
      prisma,
      events: { publishSpaceChange: vi.fn(async () => undefined) },
    } as unknown as ExecutorDeps;

    const run = {
      id: "run-sub",
      spaceId: "home-a",
      userId: "emp-a",
      threadId: "thread-sub",
      botId: "bot-sub",
      trigger: "user",
      status: "waiting_takeover",
      checkpoint: { kind: "takeover", reason: "login" },
    };

    const result = await claimRunAttempt(deps, run as never, "worker-2");
    expect(result).toBeUndefined();
    expect(claimSpy).toHaveBeenCalledOnce();
    // Call 1: acquireComputerExecutionLease cross-bot mutex check; Call 2: heldByAnotherRun without botId filter.
    expect(findFirstCalls).toHaveLength(2);
    expect(findFirstCalls[0]).toMatchObject({
      computerId: "comp-team-a",
      botId: { not: "bot-sub" },
    });
    expect(findFirstCalls[1]).not.toHaveProperty("botId");
    expect(findFirstCalls[1]).toMatchObject({
      computerId: "comp-team-a",
      runId: { not: "run-sub" },
    });
    expect(requeueSpy).toHaveBeenCalledWith(deps, "run-sub", "worker-2", 2, null, true, true);
  });

  it("W3C-BING-LEGACY-DEDICATED Case B: enforces cross-bot single-active mutex on bridged running legacy dedicated computer", async () => {
    type LeaseRow = {
      id: string;
      computerId: string;
      botId: string;
      runId: string;
      fence: number;
      expiresAt: Date;
    };
    const leases: LeaseRow[] = [];
    const tx = {
      $queryRaw: vi.fn(async () => [{ id: "ok" }]),
      run: {
        update: vi.fn(async () => ({})),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      computer: {
        findUniqueOrThrow: vi.fn(async () => ({
          id: "comp-ded-bing",
          scope: "dedicated",
          state: "running",
          maintenanceId: null,
          updatedAt: new Date(),
        })),
      },
      computerExecutionLease: {
        findFirst: vi.fn(
          async ({
            where,
          }: {
            where: { computerId: string; botId?: { not: string }; expiresAt: { gt: Date } };
          }) =>
            leases.find(
              (row) =>
                row.computerId === where.computerId &&
                (!where.botId?.not || row.botId !== where.botId.not) &&
                row.expiresAt > where.expiresAt.gt,
            ) ?? null,
        ),
        updateManyAndReturn: vi.fn(async () => []),
        create: vi.fn(
          async ({
            data,
          }: {
            data: {
              computerId: string;
              botId: string;
              runId: string;
              fence: number;
              expiresAt: Date;
            };
          }) => {
            const row: LeaseRow = { id: `lease-${leases.length + 1}`, ...data };
            leases.push(row);
            return { fence: row.fence };
          },
        ),
        updateMany: vi.fn(
          async ({
            where,
            data,
          }: {
            where: { computerId?: string; botId?: string; runId?: string; fence?: number };
            data: { expiresAt: Date };
          }) => {
            let count = 0;
            for (const row of leases) {
              if (
                (!where.computerId || row.computerId === where.computerId) &&
                (!where.botId || row.botId === where.botId) &&
                (!where.runId || row.runId === where.runId) &&
                (where.fence === undefined || row.fence === where.fence)
              ) {
                row.expiresAt = data.expiresAt;
                count += 1;
              }
            }
            return { count };
          },
        ),
      },
    };
    const prisma = {
      ...tx,
      $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaClient;

    // 1. Legacy dedicated main bot acquires execution lease in enterprise mode.
    const mainLease = await acquireComputerExecutionLease(prisma, {
      computerId: "comp-ded-bing",
      botId: "bot-bing-main",
      runId: "run-main",
      workerId: "worker-1",
      runFence: 1,
    });
    expect(mainLease).toMatchObject({
      computerId: "comp-ded-bing",
      botId: "bot-bing-main",
      runId: "run-main",
    });

    // 2. Bridged personal sub-bot is blocked by single-active mutex until main bot releases.
    await expect(
      acquireComputerExecutionLease(prisma, {
        computerId: "comp-ded-bing",
        botId: "bot-bing-sub",
        runId: "run-sub",
        workerId: "worker-2",
        runFence: 1,
      }),
    ).rejects.toBeInstanceOf(ComputerBusyError);

    // 3. Once main bot releases, bridged sub-bot can acquire the lease on comp-ded-bing.
    await releaseComputerExecutionLease(prisma, mainLease);
    const subLease = await acquireComputerExecutionLease(prisma, {
      computerId: "comp-ded-bing",
      botId: "bot-bing-sub",
      runId: "run-sub",
      workerId: "worker-2",
      runFence: 1,
    });
    expect(subLease).toMatchObject({
      computerId: "comp-ded-bing",
      botId: "bot-bing-sub",
      runId: "run-sub",
    });
  });
});
