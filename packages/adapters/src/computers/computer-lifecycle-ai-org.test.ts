import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AdapterContext, JobPublisher } from "@rakazo/adapter-kit";
import type { ThreadEvents } from "@rakazo/db";
import {
  createAiMemberBot,
  createDb,
  currentDbContext,
  desktopSetting,
  ensureTeamComputers,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSandboxProvider } from "../providers/computer/fake/fake-sandbox.js";
import { LocalAgentHomeStore } from "../storage/home.js";
import {
  acquireComputerExecutionLease,
  ComputerBusyError,
  holdComputerExecutionLeaseForTakeover,
  provisionComputer,
  releaseComputerExecutionLease,
  renewComputerExecutionLease,
  screenLeaseIdForRun,
  waitForRunComputerLease,
} from "./computer-lifecycle.js";

const url = process.env.TORCHLING_P2A_TEST_URL;
const team = { userId: "alice", spaceId: "team" };
const home = { ...team, spaceId: "home" };
const target = (botId: string) => ({
  botId,
  computerId: "pc-home",
  runId: `run-t-${botId}`,
  workerId: "worker",
  runFence: 7,
});
const first = target("seat");
const second = target("seat2");

// Local 54/55/56 fixture. The two native seats deliberately have different
// persisted assignments. Tests run all computer operations as the runtime login.
describe.runIf(url)("personal desktop execution in a private AI organization", () => {
  let db: ReturnType<typeof createDb>;
  beforeAll(async () => {
    if (!url || new URL(url).hostname !== "127.0.0.1" || new URL(url).username !== "rakazo_app")
      throw new Error("Disposable local rakazo_app required");
    db = createDb(url, { encryptContent: false });
    expect(
      (
        await db.pool.query(
          "SELECT current_user AS login,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user",
        )
      ).rows,
    ).toEqual([{ login: "rakazo_app", rolsuper: false, rolbypassrls: false }]);
  });
  beforeEach(async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
    vi.stubEnv("TORCHLING_COMPANY_WORKSPACE_ORG", "p1a");
    vi.stubEnv("SANDBOX_PROVIDER", "docker");
    await runAsTenant(team, () =>
      db.prisma.run.updateMany({
        where: { id: { in: [first.runId, second.runId] } },
        data: { computerUseStartedAt: null, leaseOwner: "worker", leaseFence: 7 },
      }),
    );
  });
  afterAll(async () => {
    if (!db) return;
    await db.prisma.$disconnect();
    await db.pool.end();
  });
  const take = (input: ReturnType<typeof target>) =>
    waitForRunComputerLease(db.prisma, input, AbortSignal.timeout(8000));
  const queued = () =>
    vi.waitFor(
      async () =>
        expect(
          (
            await db.prisma.run.findUniqueOrThrow({
              where: { id: second.runId },
              select: { computerUseStartedAt: true },
            })
          ).computerUseStartedAt,
        ).not.toBeNull(),
      { timeout: 3000 },
    );
  const marker = desktopSetting(home, first.computerId);
  const revoke = () =>
    runAsTenant(home, () =>
      db.prisma.spaceSettingOverride.delete({ where: { spaceId_userId_setting: marker } }),
    );
  const restore = () =>
    runAsTenant(home, () =>
      db.prisma.spaceSettingOverride.upsert({
        where: { spaceId_userId_setting: marker },
        create: marker,
        update: {},
      }),
    );

  it("serializes a legacy and a newly bound seat, preserves RLS and leaves both bindings intact", () =>
    runAsTenant(team, async () => {
      const prisma = db.prisma;
      expect(await prisma.computer.findUnique({ where: { id: first.computerId } })).toBeNull();
      const a = await take(first);
      expect(a?.seat?.homeSpaceId).toBe(home.spaceId);
      try {
        expect(await renewComputerExecutionLease(prisma, a)).toBe(true);
        await expect(acquireComputerExecutionLease(prisma, second)).rejects.toBeInstanceOf(
          ComputerBusyError,
        );
        const waiting = take(second);
        await queued();
        expect(
          await prisma.computerExecutionLease.count({
            where: { computerId: first.computerId, expiresAt: { gt: new Date() } },
          }),
        ).toBe(1);
        await releaseComputerExecutionLease(prisma, a);
        const b = await waiting;
        try {
          expect(b?.fence).toBeGreaterThan(a?.fence ?? 0);
          expect(await renewComputerExecutionLease(prisma, a)).toBe(false);
          await releaseComputerExecutionLease(prisma, a);
          expect(await renewComputerExecutionLease(prisma, b)).toBe(true);
        } finally {
          await releaseComputerExecutionLease(prisma, b);
        }
        expect(
          await prisma.computerExecutionLease.count({
            where: { computerId: first.computerId, expiresAt: { gt: new Date() } },
          }),
        ).toBe(0);
        expect(
          await prisma.bot.findMany({
            where: { id: { in: [first.botId, second.botId] } },
            select: { id: true, computerId: true },
            orderBy: { id: "asc" },
          }),
        ).toEqual([
          { id: "seat", computerId: "pc-team" },
          { id: "seat2", computerId: "pc-home" },
        ]);
        expect(currentDbContext()).toMatchObject(team);
        expect(await prisma.computer.findUnique({ where: { id: first.computerId } })).toBeNull();
      } finally {
        await releaseComputerExecutionLease(prisma, a);
      }
    }));
  it("withdraws a queued authorization, refuses both renewal and takeover, and still releases", () =>
    runAsTenant(team, async () => {
      const a = await take(first);
      try {
        const waiting = expect(take(second)).rejects.toThrow("computer changed");
        await queued();
        await revoke();
        await waiting;
        expect(await renewComputerExecutionLease(db.prisma, a)).toBe(false);
        expect(await holdComputerExecutionLeaseForTakeover(db.prisma, a)).toBe(false);
        await releaseComputerExecutionLease(db.prisma, a);
        expect(
          await db.prisma.computerExecutionLease.count({
            where: { computerId: first.computerId, expiresAt: { gt: new Date() } },
          }),
        ).toBe(0);
      } finally {
        await restore();
        await releaseComputerExecutionLease(db.prisma, a);
      }
    }));
  it("rechecks a worker replaced while waiting on the real home computer row lock", () =>
    runAsTenant(team, async () => {
      const holder = await runAsTenant(home, () => db.pool.connect());
      try {
        await holder.query("BEGIN");
        const locked = await holder.query(
          "SELECT pg_backend_pid() AS pid FROM public.computers WHERE id='pc-home' FOR UPDATE",
        );
        const pid = locked.rows[0].pid;
        const pending = take(first);
        try {
          await vi.waitFor(
            async () => {
              const result = await db.pool.query(
                "SELECT FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid)) AND datname=current_database()",
                [pid],
              );
              expect(result.rowCount).toBe(1);
            },
            { timeout: 3000 },
          );
          await db.prisma.run.update({
            where: { id: first.runId },
            data: { leaseOwner: "replacement", leaseFence: 8 },
          });
        } finally {
          await holder.query("ROLLBACK");
        }
        await expect(pending).rejects.toThrow("computer changed");
        expect(
          await db.prisma.computerExecutionLease.count({
            where: { computerId: first.computerId, expiresAt: { gt: new Date() } },
          }),
        ).toBe(0);
      } finally {
        holder.release(true);
      }
    }));
  it("fences the former worker even on a same-run reclaim and never revives an expired lease", () =>
    runAsTenant(team, async () => {
      const prisma = db.prisma;
      const a = await take(first);
      try {
        await prisma.run.update({
          where: { id: first.runId },
          data: { leaseOwner: "new", leaseFence: 8 },
        });
        expect(await renewComputerExecutionLease(prisma, a)).toBe(false);
        await expect(acquireComputerExecutionLease(prisma, first)).rejects.toThrow(
          "computer changed",
        );
        const b = await take({ ...first, workerId: "new", runFence: 8 });
        try {
          await releaseComputerExecutionLease(prisma, a);
          expect(await holdComputerExecutionLeaseForTakeover(prisma, b)).toBe(true);
          await releaseComputerExecutionLease(prisma, b);
          expect(await renewComputerExecutionLease(prisma, b)).toBe(false);
        } finally {
          await releaseComputerExecutionLease(prisma, b);
        }
      } finally {
        await releaseComputerExecutionLease(prisma, a);
      }
    }));
  it("rejects a forged seat, foreign user, wrong worker, wrong machine and group or external runs", () =>
    runAsTenant(team, async () => {
      for (const input of [
        target("unseated"),
        { ...first, runId: second.runId },
        { ...first, runId: "run-t-group" },
        { ...first, runId: "run-t-external" },
        { ...first, workerId: "wrong" },
        { ...first, computerId: "pc-fake" },
        { ...first, runFence: 9 },
      ]) {
        await expect(acquireComputerExecutionLease(db.prisma, input)).rejects.toThrow(
          "computer changed",
        );
      }
      await expect(
        runAsTenant({ ...team, userId: "bob" }, () =>
          acquireComputerExecutionLease(db.prisma, first),
        ),
      ).rejects.toThrow("computer changed");
    }));
  it("creates and repairs seats using the existing team machine without changing a legacy assignment", () =>
    runAsTenant(team, async () => {
      const rollback = new Error("rollback fixture");
      await expect(
        db.prisma.$transaction(async (tx) => {
          const before = await tx.computer.count();
          const created = await createAiMemberBot(tx, team.spaceId, team.userId, {
            template: "BOT-002",
          });
          await ensureTeamComputers(tx, "p1a", team.userId, team.spaceId);
          for (const id of [created.bot, "new-seat"])
            expect(
              (await tx.bot.findUniqueOrThrow({ where: { id }, select: { computerId: true } }))
                .computerId,
            ).toBe("pc-home");
          expect(await tx.computer.count()).toBe(before);
          expect(
            (
              await tx.bot.findUniqueOrThrow({
                where: { id: "seat" },
                select: { computerId: true },
              })
            ).computerId,
          ).toBe("pc-team");
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    }));
  it.each([first, second])(
    "cold starts, activates and reuses the personal computer for $botId under forced tenant isolation",
    async (input) => {
      const dataDir = await mkdtemp(path.join(tmpdir(), "p2a-provision-"));
      const sandbox = new FakeSandboxProvider();
      const start = sandbox.provision.bind(sandbox);
      const provision = vi.spyOn(sandbox, "provision").mockImplementation(async (request, ctx) => ({
        ...(await start(request, ctx)),
        kind: "docker",
      }));
      const prepare = vi.spyOn(sandbox, "prepare");
      const deps = {
        prisma: db.prisma,
        home: new LocalAgentHomeStore(dataDir),
        sandbox,
        dataDir,
        jobs: { enqueue: vi.fn(), cancel: vi.fn(), cancelIn: vi.fn() } as unknown as JobPublisher,
        events: { append: vi.fn() } as unknown as ThreadEvents,
      };
      const where = { id: input.computerId };
      const reset = () =>
        runAsTenant(home, () =>
          db.prisma.computer.update({
            where,
            data: {
              state: "stopped",
              providerRef: null,
              runningSince: null,
              restorePending: false,
            },
          }),
        );
      try {
        await reset();
        await runAsTenant(team, async () => {
          const lease = await take(input);
          const ctx = {
            ...team,
            botId: input.botId,
            runId: input.runId,
            operationId: input.runId,
            traceId: input.runId,
            screenLeaseId: screenLeaseIdForRun(lease, input.runId),
            signal: AbortSignal.timeout(12000),
          } satisfies AdapterContext;
          try {
            expect(lease?.seat?.homeSpaceId).toBe("home");
            const ref = await provisionComputer(deps, input.computerId, ctx);
            expect(ref.kind).toBe("docker");
            expect(
              await runAsTenant(home, () => db.prisma.computer.findUnique({ where })),
            ).toMatchObject({ state: "running", providerRef: ref.providerRef });
            expect(await provisionComputer(deps, input.computerId, ctx)).toMatchObject({
              providerRef: ref.providerRef,
            });
            expect(provision).toHaveBeenCalledTimes(1);
            expect(prepare).toHaveBeenCalledTimes(2);
            expect(await db.prisma.computer.findUnique({ where })).toBeNull();
            expect(
              await db.prisma.bot.findUniqueOrThrow({ where: { id: input.botId } }),
            ).toMatchObject({ computerId: input.botId === "seat" ? "pc-team" : "pc-home" });
            // Lose this exact fence after the provider confirms liveness. The retained
            // write must fail even though the computer and provider have not changed.
            vi.spyOn(sandbox, "isRunning").mockImplementationOnce(async () => {
              await releaseComputerExecutionLease(db.prisma, lease);
              return true;
            });
            await expect(provisionComputer(deps, input.computerId, ctx)).rejects.toBeInstanceOf(
              ComputerBusyError,
            );
            expect(prepare).toHaveBeenCalledTimes(2);
          } finally {
            await releaseComputerExecutionLease(db.prisma, lease);
          }
          await reset();
          const next = await take(input);
          try {
            const nextCtx = { ...ctx, screenLeaseId: screenLeaseIdForRun(next, input.runId) };
            prepare.mockImplementationOnce(async () => {
              await releaseComputerExecutionLease(db.prisma, next);
            });
            await expect(provisionComputer(deps, input.computerId, nextCtx)).rejects.toBeInstanceOf(
              ComputerBusyError,
            );
            expect(
              await runAsTenant(home, () => db.prisma.computer.findUnique({ where })),
            ).not.toMatchObject({ state: "running" });
          } finally {
            await releaseComputerExecutionLease(db.prisma, next);
          }
        });
      } finally {
        await reset();
        await rm(dataDir, { recursive: true, force: true });
      }
    },
  );
  it("fails closed before creating an enterprise seat without a verified home", async () => {
    const invalid = { ...team, spaceId: "peer" };
    await runAsTenant(invalid, async () => {
      const count = await db.prisma.bot.count();
      await expect(
        db.prisma.$transaction((tx) =>
          createAiMemberBot(tx, invalid.spaceId, invalid.userId, { template: "BOT-002" }),
        ),
      ).rejects.toMatchObject({ kind: "FORBIDDEN" });
      expect(await db.prisma.bot.count()).toBe(count);
    });
  });
  it("keeps the local team computer without querying company governance outside enterprise mode", async () => {
    vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "0");
    const rollback = new Error("rollback non-company seat");
    await expect(
      runAsTenant(team, () =>
        db.prisma.$transaction(async (tx) => {
          const raw = vi.spyOn(tx, "$queryRaw");
          try {
            const created = await createAiMemberBot(tx, team.spaceId, team.userId, {
              template: "BOT-002",
            });
            expect(await tx.bot.findUniqueOrThrow({ where: { id: created.bot } })).toMatchObject({
              computerId: "pc-team",
            });
            expect(
              raw.mock.calls.some(([query]) => String(query).includes("personal_workspaces")),
            ).toBe(false);
            throw rollback;
          } finally {
            raw.mockRestore();
          }
        }),
      ),
    ).rejects.toBe(rollback);
  });
});
