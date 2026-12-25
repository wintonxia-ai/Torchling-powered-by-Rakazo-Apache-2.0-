import type { AgentHomeStore, SandboxProvider } from "@rakazo/adapter-kit";
import { createAdapterContext } from "@rakazo/adapter-kit";
import type { Actor, Bot, ComputerMode } from "@rakazo/contracts";
import { ACTIVE_RUN_STATUSES, ClientError, computerUsingRuns } from "@rakazo/core";
import type { createRepos, PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  expireComputerExecutionLeases,
  hasActiveComputerControl,
  IsolationError,
  isRecordNotFound,
  managedDesktop,
  recordComputerRunEnd,
} from "@rakazo/db";
import { toComputerRef } from "./computer-lifecycle.js";
import { checkpointAndStopComputer } from "./computer-workspace.js";
import { endTeachingWithLease } from "./screens/computer-control.js";

export type BotComputerSwitchDeps = {
  prisma: PrismaClient;
  home: AgentHomeStore;
  sandbox: SandboxProvider;
  events: Pick<ThreadEvents, "draftRecordingsOfLease">;
  repos: Pick<ReturnType<typeof createRepos>, "getBot" | "setBotComputer">;
};

/**
 * Moves a bot between the Space's team computer and its own. Leaving its own computer saves and
 * stops it first, so nothing it was doing is lost; a bot that is working or being driven by a
 * person is refused instead.
 */
export async function switchBotComputer(
  deps: BotComputerSwitchDeps,
  actor: Actor,
  botId: string,
  mode: ComputerMode,
  managed?: boolean,
): Promise<{ bot: Bot; switched: boolean }> {
  const bot = await deps.repos.getBot(actor, botId);
  if (managed !== undefined) {
    if (mode !== "team" || !(await managedDesktop(deps.prisma, actor, botId, { migrate: false }))) {
      throw new IsolationError();
    }
    const personalBots = await deps.prisma.bot.findMany({
      where: {
        spaceId: actor.spaceId,
        userId: actor.userId,
        archivedAt: null,
        parentBotId: null,
        spawnKey: null,
      },
      include: { computer: true },
    });
    if (!personalBots.some((entry) => entry.id === bot.id)) throw new IsolationError();
    const personalBotIds = personalBots.map((entry) => entry.id);
    const spaceTeamComputer =
      personalBots.find(
        (entry) => entry.computer?.scope === "team" && entry.computer.kind === "docker",
      )?.computer ??
      (await deps.prisma.computer.findFirst({
        where: { spaceId: actor.spaceId, userId: actor.userId, scope: "team", kind: "docker" },
      }));
    const lockComputerIds = [
      ...new Set([
        ...personalBots.flatMap((entry) => (entry.computerId ? [entry.computerId] : [])),
        ...(spaceTeamComputer ? [spaceTeamComputer.id] : []),
      ]),
    ].sort();
    const claimed = await deps.prisma.$transaction(async (tx) => {
      for (const cid of lockComputerIds) {
        const rows = await tx.$queryRaw<Array<{ id: string; maintenanceId: string | null }>>`
          SELECT id, "maintenanceId" FROM computers WHERE id = ${cid} FOR UPDATE`;
        if (rows[0]?.maintenanceId) return { count: 0 };
      }
      return tx.bot.updateMany({
        where: { id: { in: personalBotIds }, computerSwitching: false },
        data: { computerSwitching: true },
      });
    });
    if (claimed.count !== personalBotIds.length) {
      throw new ClientError("CONFLICT", "The computer is busy; try again in a moment.");
    }
    const stopAndReleaseComputer = async (
      comp: NonNullable<typeof spaceTeamComputer>,
      ownerBotId: string,
    ) => {
      const active = await deps.prisma.run.findFirst({
        where: {
          bot: { computerId: comp.id },
          status: { in: [...ACTIVE_RUN_STATUSES] },
          ...computerUsingRuns(),
        },
        select: { id: true },
      });
      if (active) throw new ClientError("BAD_REQUEST", "Stop the bot first");
      if (hasActiveComputerControl(comp)) {
        throw new ClientError("BAD_REQUEST", "Release the computer first");
      }
      if (comp.providerRef) {
        const context = createAdapterContext(actor, ownerBotId, "computer.switch");
        const ref = toComputerRef(comp);
        if (comp.state === "running") {
          await checkpointAndStopComputer(deps, comp, ref, context);
        }
        await expireComputerExecutionLeases(deps.prisma, { computerId: comp.id });
        await deps.prisma.computer.update({
          where: { id: comp.id },
          data: {
            state: "stopped",
            controlHolder: "none",
            controlLeaseId: null,
            controlUserId: null,
            controlLeaseExpiresAt: null,
            controlBotId: null,
          },
        });
        await recordComputerRunEnd(deps.prisma, comp, "stopped");
        await endTeachingWithLease(deps, actor.spaceId, comp.controlLeaseId);
      }
    };
    try {
      const targets = new Map<
        string,
        { comp: NonNullable<typeof spaceTeamComputer>; ownerBotId: string }
      >();
      for (const entry of personalBots) {
        if (entry.computer?.scope === "dedicated") {
          targets.set(entry.computer.id, { comp: entry.computer, ownerBotId: entry.id });
        }
      }
      if (managed === false && spaceTeamComputer) {
        targets.set(spaceTeamComputer.id, { comp: spaceTeamComputer, ownerBotId: bot.id });
      }
      for (const { comp, ownerBotId } of targets.values()) {
        await stopAndReleaseComputer(comp, ownerBotId);
      }
      return {
        bot: await deps.repos.setBotComputer(actor, bot.id, "team", managed),
        switched: true,
      };
    } catch (error) {
      if (isRecordNotFound(error)) throw new ClientError("NOT_FOUND", "Not Found");
      throw error;
    } finally {
      await deps.prisma.bot.updateMany({
        where: { id: { in: personalBotIds } },
        data: { computerSwitching: false },
      });
    }
  }
  if (!bot.computer) throw new IsolationError();
  const currentMode = bot.computer.scope === "dedicated" ? "dedicated" : "team";
  if (currentMode === mode) {
    return {
      bot: await deps.repos.setBotComputer(actor, bot.id, mode),
      switched: false,
    };
  }
  const claimed = await deps.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM computers WHERE id = ${bot.computerId} FOR UPDATE`;
    return tx.bot.updateMany({
      where: { id: bot.id, computerSwitching: false, computer: { maintenanceId: null } },
      data: { computerSwitching: true },
    });
  });
  if (claimed.count !== 1)
    throw new ClientError("CONFLICT", "The computer is busy; try again in a moment.");
  try {
    const active = await deps.prisma.run.findFirst({
      where: { botId: bot.id, status: { in: [...ACTIVE_RUN_STATUSES] }, ...computerUsingRuns() },
      select: { id: true },
    });
    if (active) throw new ClientError("BAD_REQUEST", "Stop the bot first");
    if (bot.computer.controlBotId === bot.id && hasActiveComputerControl(bot.computer)) {
      throw new ClientError("BAD_REQUEST", "Release the computer first");
    }
    if (bot.computer.scope === "dedicated" && bot.computer.providerRef) {
      const context = createAdapterContext(actor, bot.id, "computer.switch");
      const ref = toComputerRef(bot.computer);
      if (bot.computer.state === "running") {
        await checkpointAndStopComputer(deps, bot.computer, ref, context);
      }
      await expireComputerExecutionLeases(deps.prisma, {
        computerId: bot.computer.id,
        botId: bot.id,
      });
      await deps.prisma.computer.update({
        where: { id: bot.computer.id },
        data: {
          state: "stopped",
          controlHolder: "none",
          controlLeaseId: null,
          controlUserId: null,
          controlLeaseExpiresAt: null,
          controlBotId: null,
        },
      });
      await recordComputerRunEnd(deps.prisma, bot.computer, "stopped");
      await endTeachingWithLease(deps, actor.spaceId, bot.computer.controlLeaseId);
    }
    return {
      bot: await deps.repos.setBotComputer(actor, bot.id, mode),
      switched: true,
    };
  } catch (error) {
    // Removing the bot mid-switch also deletes its dedicated computer.
    if (isRecordNotFound(error)) throw new ClientError("NOT_FOUND", "Not Found");
    throw error;
  } finally {
    await deps.prisma.bot.updateMany({
      where: { id: bot.id },
      data: { computerSwitching: false },
    });
  }
}
