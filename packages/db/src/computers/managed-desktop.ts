import type { PrismaClient } from "../database/client.js";
import { companyWorkspaceOrg } from "../spaces/company-workspace.js";

type Scope = { userId: string; spaceId: string };

// Member-scoped, cleared on removal. This namespace is outside SpaceSettingSchema,
// so the generic settings RPC cannot grant desktop access. Bind to the actual VM.
export function desktopSetting(actor: Scope, botId: string, computerId: string) {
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
    { id: string; dedicated: boolean }[]
  >`SELECT c.id,c.scope='dedicated' AS dedicated
 FROM torchling_governance.personal_workspaces h
 JOIN public.bots b ON b."spaceId"=h.space AND b."userId"=h.uid
 JOIN public.computers c ON c.id=b."computerId" AND c."spaceId"=h.space AND c."userId"=h.uid
 JOIN public.spaces s ON s.id=h.space AND s."organizationId"=h.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 JOIN public.member m ON m."organizationId"=h.org AND m."userId"=h.uid AND m.role IN ('owner','admin','member')
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN public.space_members sm ON sm."spaceId"=h.space AND sm."organizationId"=h.org AND sm."userId"=h.uid AND sm.role='owner'
 WHERE h.org=${org} AND h.space=${actor.spaceId} AND h.uid=${actor.userId} AND b.id=${botId}
 AND c.kind='docker' AND b."archivedAt" IS NULL AND NOT b."computerSwitching"
 AND b."parentBotId" IS NULL AND b."spawnKey" IS NULL
 AND NOT EXISTS(SELECT FROM public.space_members peer WHERE peer."spaceId"=h.space AND peer."userId"<>h.uid)`;
  if (!row) return;
  const enabled =
    row.dedicated &&
    !!(await db.spaceSettingOverride.findUnique({
      where: { spaceId_userId_setting: desktopSetting(actor, botId, row.id) },
      select: { setting: true },
    }));
  return { enabled };
}
