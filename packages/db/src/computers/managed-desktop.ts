import type { PrismaClient } from "../database/client.js";
import { companyWorkspaceOrg } from "../spaces/company-workspace.js";

type Scope = { userId: string; spaceId: string };

// Member-scoped, cleared on removal. This namespace is outside SpaceSettingSchema,
// so the generic settings RPC cannot grant desktop access. Bound to the personal space's shared team VM.
export function desktopSetting(actor: Scope, computerId: string) {
  return {
    spaceId: actor.spaceId,
    userId: actor.userId,
    setting: "managed-desktop:" + JSON.stringify([computerId]),
  };
}

/** Legacy per-bot managed-desktop key retained for read-compatibility and migration cleanup. */
export function legacyDesktopSetting(actor: Scope, botId: string, computerId: string) {
  return {
    spaceId: actor.spaceId,
    userId: actor.userId,
    setting: "managed-desktop:" + JSON.stringify([botId, computerId]),
  };
}

export async function managedDesktop(
  db: Pick<PrismaClient, "$queryRaw" | "spaceSettingOverride">,
  actor: Scope,
  botId: string,
) {
  const org = companyWorkspaceOrg();
  if (!org || process.env.SANDBOX_PROVIDER !== "docker") return;
  const [row] = await db.$queryRaw<
    { teamId: string | null; botComputerId: string | null; botComputerScope: string | null }[]
  >`SELECT
    tc.id AS "teamId",
    bc.id AS "botComputerId",
    bc.scope AS "botComputerScope"
 FROM torchling_governance.personal_workspaces h
 JOIN public.bots b ON b."spaceId"=h.space AND b."userId"=h.uid
 JOIN public.spaces s ON s.id=h.space AND s."organizationId"=h.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 JOIN public.member m ON m."organizationId"=h.org AND m."userId"=h.uid AND m.role IN ('owner','admin','member')
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN public.space_members sm ON sm."spaceId"=h.space AND sm."organizationId"=h.org AND sm."userId"=h.uid AND sm.role='owner'
 LEFT JOIN public.computers tc ON tc."spaceId"=h.space AND tc."userId"=h.uid AND tc.scope='team' AND tc.kind='docker'
 LEFT JOIN public.computers bc ON bc.id=b."computerId" AND bc."spaceId"=h.space AND bc."userId"=h.uid AND bc.kind='docker'
 WHERE h.org=${org} AND h.space=${actor.spaceId} AND h.uid=${actor.userId} AND b.id=${botId}
 AND b."archivedAt" IS NULL AND NOT b."computerSwitching"
 AND b."parentBotId" IS NULL AND b."spawnKey" IS NULL
 AND (b."computerId" IS NULL OR bc.id IS NOT NULL)
 AND NOT EXISTS(SELECT FROM public.space_members peer WHERE peer."spaceId"=h.space AND peer."userId"<>h.uid)
 AND NOT EXISTS(SELECT FROM torchling_governance.public_bot_catalog pub WHERE pub.org=h.org AND pub.bot=b.id)`;
  if (!row) return;
  let enabled = false;
  if (row.teamId && row.botComputerId === row.teamId) {
    enabled = !!(await db.spaceSettingOverride.findUnique({
      where: { spaceId_userId_setting: desktopSetting(actor, row.teamId) },
      select: { setting: true },
    }));
  }
  if (!enabled && row.botComputerId && row.botComputerScope === "dedicated") {
    enabled = !!(await db.spaceSettingOverride.findUnique({
      where: { spaceId_userId_setting: legacyDesktopSetting(actor, botId, row.botComputerId) },
      select: { setting: true },
    }));
  }
  return { enabled };
}
