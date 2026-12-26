import { ACTIVE_RUN_STATUSES } from "@rakazo/core";
import type { PrismaClient } from "../database/client.js";
import { currentDbContext, runAsTenant } from "../database/row-security.js";
import { withTransactionRetry } from "../database/transaction-retry.js";
import { companyWorkspaceOrg } from "../spaces/company-workspace.js";
import {
  ComputerLimitError,
  computerScopeKey,
  ensureComputerRecord,
  hasActiveComputerControl,
} from "./computers.js";

type Scope = {
  userId: string;
  spaceId: string;
  threadId?: string;
  groupId?: string | null;
  externalConversationId?: string | null;
};

type ManagedDesktopDb = Pick<PrismaClient, "$queryRaw" | "spaceSettingOverride"> &
  Partial<
    Pick<PrismaClient, "$transaction" | "bot" | "computer" | "computerExecutionLease" | "run">
  >;

export interface ManagedDesktopResolution {
  homeSpaceId?: string;
  enabled: boolean;
  computerId?: string | null;
  bridgedFromLegacy?: boolean;
  migratedToTeam?: boolean;
}

interface PersonalBotRow {
  homeSpaceId: string;
  isAiOrgMember: boolean;
  teamId: string | null;
  botComputerId: string | null;
  botComputerScope: string | null;
}

interface LegacyDedicatedRow {
  legacyBotId: string;
  legacyComputerId: string;
  legacyState: string;
  legacyMaintenanceId: string | null;
  legacyControlHolder: string;
  legacyControlLeaseId: string | null;
  legacyControlLeaseExpiresAt: Date | null;
  legacySwitching: boolean;
}

const LIVE_COMPUTER_STATES = new Set(["running", "booting", "suspending"]);

// Member-scoped, cleared on removal. This namespace is outside SpaceSettingSchema,
// so the generic settings RPC cannot grant desktop access. Bound to the personal space's shared team VM.
export function desktopSetting(actor: Scope, computerId: string) {
  return {
    spaceId: actor.spaceId,
    userId: actor.userId,
    setting: `managed-desktop:${JSON.stringify([computerId])}`,
  };
}

/** Legacy per-bot managed-desktop key retained for read-compatibility and migration cleanup. */
export function legacyDesktopSetting(actor: Scope, botId: string, computerId: string) {
  return {
    spaceId: actor.spaceId,
    userId: actor.userId,
    setting: `managed-desktop:${JSON.stringify([botId, computerId])}`,
  };
}

function isLegacyRowLiveOrControlled(row: LegacyDedicatedRow, now: Date): boolean {
  return (
    LIVE_COMPUTER_STATES.has(row.legacyState) ||
    Boolean(row.legacyMaintenanceId) ||
    Boolean(row.legacySwitching) ||
    hasActiveComputerControl(
      {
        controlHolder: row.legacyControlHolder,
        controlLeaseId: row.legacyControlLeaseId,
        controlLeaseExpiresAt: row.legacyControlLeaseExpiresAt,
      },
      now,
    )
  );
}

function pickBridgedLegacyComputer(
  rows: readonly LegacyDedicatedRow[],
  now: Date,
): LegacyDedicatedRow {
  const rank = (row: LegacyDedicatedRow) => {
    if (row.legacyState === "running") return 0;
    if (row.legacyState === "booting") return 1;
    if (row.legacyState === "suspending") return 2;
    if (
      hasActiveComputerControl(
        {
          controlHolder: row.legacyControlHolder,
          controlLeaseId: row.legacyControlLeaseId,
          controlLeaseExpiresAt: row.legacyControlLeaseExpiresAt,
        },
        now,
      )
    ) {
      return 3;
    }
    return 4;
  };
  let best = rows[0]!;
  let bestRank = rank(best);
  for (let i = 1; i < rows.length; i += 1) {
    const candidate = rows[i]!;
    const candidateRank = rank(candidate);
    if (candidateRank < bestRank) {
      best = candidate;
      bestRank = candidateRank;
    }
  }
  return best;
}

async function queryVerifiedPersonalBot(
  db: Pick<PrismaClient, "$queryRaw">,
  org: string,
  actor: Scope,
  botId: string,
): Promise<PersonalBotRow | undefined> {
  const context = currentDbContext();
  if (
    actor.groupId ||
    actor.externalConversationId ||
    (context?.kind === "tenant" &&
      (context.spaceId !== actor.spaceId || context.userId !== actor.userId))
  )
    return;
  // personal_bot_home checks both memberships, seat provenance, principals and the actual thread.
  const [row] = await runAsTenant(
    actor,
    () => db.$queryRaw<PersonalBotRow[]>`SELECT
    h.space AS "homeSpaceId", b."spaceId"<>h.space AS "isAiOrgMember",
    tc.id AS "teamId", bc.id AS "botComputerId", bc.scope AS "botComputerScope"
 FROM torchling_governance.personal_workspaces h
 JOIN public.bots b ON b."userId"=h.uid
 LEFT JOIN public.computers tc ON tc."spaceId"=h.space AND tc."userId"=h.uid AND tc.scope='team' AND tc.kind='docker'
 LEFT JOIN public.computers bc ON bc.id=b."computerId" AND bc."spaceId"=h.space AND bc."userId"=h.uid AND bc.kind='docker'
 WHERE h.org=${org} AND b."spaceId"=${actor.spaceId} AND h.uid=${actor.userId} AND b.id=${botId}
 AND NOT b."computerSwitching"
 AND (b."spaceId"<>h.space OR b."computerId" IS NULL OR bc.id IS NOT NULL)
 AND h.space=torchling_governance.personal_bot_home(h.org,b."spaceId",h.uid,b.id,${actor.threadId ?? null},NULL)`,
  );
  return row;
}

async function findEnabledLegacyDedicatedBots(
  db: Pick<PrismaClient, "$queryRaw" | "spaceSettingOverride">,
  org: string,
  actor: Scope,
): Promise<LegacyDedicatedRow[]> {
  const raw = await db.$queryRaw<LegacyDedicatedRow[]>`SELECT
    lb.id AS "legacyBotId",
    lc.id AS "legacyComputerId",
    lc.state AS "legacyState",
    lc."maintenanceId" AS "legacyMaintenanceId",
    lc."controlHolder" AS "legacyControlHolder",
    lc."controlLeaseId" AS "legacyControlLeaseId",
    lc."controlLeaseExpiresAt" AS "legacyControlLeaseExpiresAt",
    lb."computerSwitching" AS "legacySwitching"
 FROM torchling_governance.personal_workspaces h
 JOIN public.bots lb ON lb."spaceId"=h.space AND lb."userId"=h.uid
 JOIN public.computers lc ON lc.id=lb."computerId" AND lc."spaceId"=h.space AND lc."userId"=h.uid
   AND lc.scope='dedicated' AND lc.kind='docker'
 WHERE h.org=${org} AND h.space=${actor.spaceId} AND h.uid=${actor.userId}
   AND lb."archivedAt" IS NULL
   AND lb."parentBotId" IS NULL
   AND lb."spawnKey" IS NULL
   AND NOT EXISTS(SELECT FROM public.space_members peer WHERE peer."spaceId"=h.space AND peer."userId"<>h.uid)
   AND NOT EXISTS(SELECT FROM torchling_governance.public_bot_catalog pub WHERE pub.org=h.org AND pub.bot=lb.id)
 ORDER BY lb."createdAt" ASC, lb.id ASC`;
  const candidates = raw.filter(
    (entry) =>
      typeof entry?.legacyBotId === "string" && typeof entry?.legacyComputerId === "string",
  );
  if (candidates.length === 0) return [];
  if (typeof db.spaceSettingOverride.findMany === "function") {
    const overrides = await db.spaceSettingOverride.findMany({
      where: {
        spaceId: actor.spaceId,
        userId: actor.userId,
        setting: { startsWith: "managed-desktop:" },
      },
      select: { setting: true },
    });
    const keys = new Set(overrides.map((entry) => entry.setting));
    return candidates.filter((entry) =>
      keys.has(legacyDesktopSetting(actor, entry.legacyBotId, entry.legacyComputerId).setting),
    );
  }
  const enabled: LegacyDedicatedRow[] = [];
  for (const entry of candidates) {
    const found = await db.spaceSettingOverride.findUnique({
      where: {
        spaceId_userId_setting: legacyDesktopSetting(
          actor,
          entry.legacyBotId,
          entry.legacyComputerId,
        ),
      },
      select: { setting: true },
    });
    if (found) enabled.push(entry);
  }
  return enabled;
}

async function hasBusyRunOrLease(
  db: Partial<Pick<PrismaClient, "run" | "computerExecutionLease">>,
  computerIds: string[],
  now: Date,
): Promise<boolean> {
  if (computerIds.length === 0) return false;
  if (typeof db.run?.findFirst === "function") {
    const activeRun = await db.run.findFirst({
      where: {
        bot: { computerId: { in: computerIds } },
        status: { in: [...ACTIVE_RUN_STATUSES] },
      },
      select: { id: true },
    });
    if (activeRun) return true;
  }
  if (typeof db.computerExecutionLease?.findFirst === "function") {
    const activeLease = await db.computerExecutionLease.findFirst({
      where: {
        computerId: { in: computerIds },
        expiresAt: { gt: now },
      },
      select: { id: true },
    });
    if (activeLease) return true;
  }
  return false;
}

async function tryLazyMigrateLegacyDedicated(
  db: ManagedDesktopDb,
  actor: Scope,
  teamId: string | null,
  enabledLegacy: readonly LegacyDedicatedRow[],
): Promise<{ migrated: true; teamComputerId: string } | { migrated: false }> {
  if (typeof db.$transaction !== "function") return { migrated: false };
  const legacyComputerIds = [...new Set(enabledLegacy.map((entry) => entry.legacyComputerId))];
  const lockIds = [...new Set([...legacyComputerIds, ...(teamId ? [teamId] : [])])].sort();
  try {
    return await withTransactionRetry(() =>
      db.$transaction!(async (tx) => {
        if (
          typeof tx.computer?.upsert !== "function" ||
          typeof tx.bot?.updateMany !== "function" ||
          typeof tx.spaceSettingOverride?.upsert !== "function" ||
          typeof tx.spaceSettingOverride?.deleteMany !== "function"
        ) {
          return { migrated: false as const };
        }
        const now = new Date();
        const legacyIdSet = new Set(legacyComputerIds);
        for (const cid of lockIds) {
          const rows = await tx.$queryRaw<
            Array<{
              id: string;
              state: string;
              maintenanceId: string | null;
              controlHolder: string;
              controlLeaseId: string | null;
              controlLeaseExpiresAt: Date | null;
            }>
          >`SELECT id, state, "maintenanceId", "controlHolder", "controlLeaseId", "controlLeaseExpiresAt"
            FROM public.computers WHERE id = ${cid} FOR UPDATE`;
          const locked = rows[0];
          if (!locked) {
            if (legacyIdSet.has(cid)) return { migrated: false as const };
            continue;
          }
          if (
            legacyIdSet.has(cid) &&
            (LIVE_COMPUTER_STATES.has(locked.state) ||
              Boolean(locked.maintenanceId) ||
              hasActiveComputerControl(locked, now))
          ) {
            return { migrated: false as const };
          }
          if (!legacyIdSet.has(cid) && locked.maintenanceId) {
            return { migrated: false as const };
          }
        }
        if (typeof tx.bot?.findFirst === "function") {
          const switching = await tx.bot.findFirst({
            where: {
              spaceId: actor.spaceId,
              userId: actor.userId,
              archivedAt: null,
              parentBotId: null,
              spawnKey: null,
              computerSwitching: true,
            },
            select: { id: true },
          });
          if (switching) return { migrated: false as const };
        }
        if (await hasBusyRunOrLease(tx, legacyComputerIds, now)) {
          return { migrated: false as const };
        }
        const teamComputer = await ensureComputerRecord(tx, {
          mode: "team",
          spaceId: actor.spaceId,
          userId: actor.userId,
          botId: enabledLegacy[0]!.legacyBotId,
          kind: "docker",
        });
        if (teamComputer.kind !== "docker" || teamComputer.scope !== "team") {
          return { migrated: false as const };
        }
        await tx.bot.updateMany({
          where: {
            spaceId: actor.spaceId,
            userId: actor.userId,
            archivedAt: null,
            parentBotId: null,
            spawnKey: null,
            computerSwitching: false,
          },
          data: { computerId: teamComputer.id },
        });
        const marker = desktopSetting(actor, teamComputer.id);
        await tx.spaceSettingOverride.deleteMany({
          where: {
            spaceId: actor.spaceId,
            userId: actor.userId,
            setting: { startsWith: "managed-desktop:", not: marker.setting },
          },
        });
        await tx.spaceSettingOverride.upsert({
          where: { spaceId_userId_setting: marker },
          create: marker,
          update: {},
        });
        return { migrated: true as const, teamComputerId: teamComputer.id };
      }),
    );
  } catch (error) {
    if (error instanceof ComputerLimitError) return { migrated: false };
    throw error;
  }
}

export async function resolveManagedDesktop(
  db: ManagedDesktopDb,
  actor: Scope,
  botId: string,
  options?: { migrate?: boolean },
): Promise<ManagedDesktopResolution | undefined> {
  const org = companyWorkspaceOrg();
  if (!org || process.env.SANDBOX_PROVIDER !== "docker") return;
  const row = await queryVerifiedPersonalBot(db, org, actor, botId);
  if (!row) return;
  const home = { userId: actor.userId, spaceId: row.homeSpaceId };
  if (row.isAiOrgMember) {
    // Do not bridge or migrate a seat's own computer. The owner's switch is authoritative.
    return runAsTenant(home, async () => {
      const [team] = await db.$queryRaw<{ id: string }[]>`SELECT id FROM public.computers
      WHERE "spaceId"=${home.spaceId} AND "userId"=${home.userId} AND scope='team' AND kind='docker'
      AND "scopeKey"=${computerScopeKey({ ...home, mode: "team" })}`;
      if (!team) return { enabled: false };
      const setting = await db.spaceSettingOverride.findUnique({
        where: { spaceId_userId_setting: desktopSetting(home, team.id) },
        select: { setting: true },
      });
      return setting
        ? { enabled: true, computerId: team.id, homeSpaceId: home.spaceId }
        : { enabled: false };
    });
  }
  const hasTeamSetting = row.teamId
    ? !!(await db.spaceSettingOverride.findUnique({
        where: { spaceId_userId_setting: desktopSetting(home, row.teamId) },
        select: { setting: true },
      }))
    : false;
  if (hasTeamSetting) {
    if (row.botComputerId === row.teamId) {
      return { enabled: true, computerId: row.teamId };
    }
    if (row.botComputerId && row.botComputerScope === "dedicated") {
      const legacyOwn = !!(await db.spaceSettingOverride.findUnique({
        where: { spaceId_userId_setting: legacyDesktopSetting(actor, botId, row.botComputerId) },
        select: { setting: true },
      }));
      return { enabled: legacyOwn, computerId: row.botComputerId };
    }
    return { enabled: false, computerId: row.botComputerId };
  }

  const enabledLegacy = await findEnabledLegacyDedicatedBots(db, org, actor);
  if (enabledLegacy.length === 0) {
    if (row.botComputerId && row.botComputerScope === "dedicated") {
      const legacyOwn = !!(await db.spaceSettingOverride.findUnique({
        where: { spaceId_userId_setting: legacyDesktopSetting(actor, botId, row.botComputerId) },
        select: { setting: true },
      }));
      return { enabled: legacyOwn, computerId: row.botComputerId };
    }
    return { enabled: false, computerId: row.botComputerId };
  }

  const now = new Date();
  const legacyComputerIds = [...new Set(enabledLegacy.map((entry) => entry.legacyComputerId))];
  const shouldMigrate =
    options?.migrate !== false &&
    typeof db.$transaction === "function" &&
    !enabledLegacy.some((entry) => isLegacyRowLiveOrControlled(entry, now)) &&
    !(await hasBusyRunOrLease(db, legacyComputerIds, now));

  if (shouldMigrate) {
    const migrated = await tryLazyMigrateLegacyDedicated(db, actor, row.teamId, enabledLegacy);
    if (migrated.migrated) {
      return {
        enabled: true,
        computerId: migrated.teamComputerId,
        migratedToTeam: true,
      };
    }
  }

  const bridged = pickBridgedLegacyComputer(enabledLegacy, now);
  return {
    enabled: true,
    computerId: bridged.legacyComputerId,
    bridgedFromLegacy: true,
  };
}

export async function managedDesktop(
  db: ManagedDesktopDb,
  actor: Scope,
  botId: string,
  options?: { migrate?: boolean },
): Promise<{ enabled: boolean } | undefined> {
  const resolved = await resolveManagedDesktop(db, actor, botId, options);
  return resolved ? { enabled: resolved.enabled } : undefined;
}

/**
 * Resolves the effective computer ID for an enabled personal-space managed desktop,
 * returning the newly migrated team computer (Case A) or live-bridged legacy dedicated
 * computer (Case B) when the caller holds a stale or team-bound reference.
 */
export async function resolveManagedDesktopComputerId(
  db: ManagedDesktopDb,
  actor: Scope,
  botId: string,
  currentComputerId: string | null | undefined,
): Promise<string | null | undefined> {
  const resolved = await resolveManagedDesktop(db, actor, botId, { migrate: false });
  if (!resolved?.enabled || !resolved.computerId) return currentComputerId;
  return resolved.computerId;
}

/**
 * Loads the effective computer row for an enabled personal-space managed desktop when
 * lazy migration or live legacy bridging points to a different computer than `currentComputer`.
 */
export async function resolveManagedDesktopComputer<T extends { id: string }>(
  db: ManagedDesktopDb,
  actor: Scope,
  botId: string,
  currentComputer: T | null,
): Promise<T | null> {
  const resolved = await resolveManagedDesktop(db, actor, botId, { migrate: false });
  if (!resolved?.enabled || !resolved.computerId) return currentComputer;
  if (currentComputer && currentComputer.id === resolved.computerId) return currentComputer;
  const { computerId, homeSpaceId } = resolved;
  if (typeof db.computer?.findUnique !== "function") {
    if (homeSpaceId) throw new Error("无法读取个人云电脑");
    return currentComputer;
  }
  const computer = db.computer;
  const loaded = homeSpaceId
    ? await runAsTenant({ userId: actor.userId, spaceId: homeSpaceId }, () =>
        computer.findUnique({
          where: {
            id: computerId,
            spaceId: homeSpaceId,
            userId: actor.userId,
            kind: "docker",
            scope: "team",
          },
        }),
      )
    : await computer.findUnique({ where: { id: computerId } });
  if (!loaded && homeSpaceId) throw new Error("个人云电脑授权已变化");
  return (loaded as T | null) ?? currentComputer;
}
