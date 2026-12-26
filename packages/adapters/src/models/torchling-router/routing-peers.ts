import type { PrismaClient } from "@rakazo/db";

export async function privateRoutingPeers(
  db: Pick<PrismaClient, "$queryRaw">,
  org: string,
  scope: { userId: string; spaceId: string; botId: string },
) {
  return db.$queryRaw<{ id: string; name: string; main: boolean; self: boolean }[]>`
    SELECT b.id,b.name,b.id=h.main_bot AS main,b.id=${scope.botId} AS self
    FROM torchling_governance.private_skill_workspaces h
    JOIN public.member m ON m."organizationId"=h.org AND m."userId"=h.uid AND m.role IN ('owner','admin','member')
    JOIN public."user" u ON u.id=h.uid AND u."deactivatedAt" IS NULL
    JOIN public.spaces s ON s.id=h.space AND s."organizationId"=h.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
    JOIN public.bots b ON b."spaceId"=s.id AND b."userId"=h.uid AND b."archivedAt" IS NULL
    JOIN public.computers c ON c.id=b."computerId" AND c."spaceId"=s.id AND c."userId"=h.uid
      AND c.state IN ('running','stopped') AND NOT b."computerSwitching"
    JOIN public.threads t ON t."isHome" AND t."botId"=b.id AND t."spaceId"=s.id AND t."userId"=h.uid AND t."groupId" IS NULL AND t."externalConversationId" IS NULL
    WHERE h.org=${org} AND h.uid=${scope.userId} AND h.space=${scope.spaceId}
      AND torchling_governance.bot_access_workspace(h.org,h.uid,b.id,h.space) IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM public.space_members o WHERE o."spaceId"=s.id AND o."userId"<>h.uid)
    ORDER BY b.name,b.id FOR SHARE OF m,u,s,b,c,t`;
}

export async function aiOrgRoutingPeers(
  db: Pick<PrismaClient, "$queryRaw">,
  org: string,
  scope: { userId: string; spaceId: string; botId: string },
) {
  return db.$queryRaw<{ id: string; name: string; main: boolean; self: boolean }[]>`
    SELECT b.id,b.name,b.id=o.leader AS main,b.id=${scope.botId} AS self
    FROM torchling_governance.ai_organizations o
    JOIN torchling_governance.ai_org_members am ON am.ai_org=o.id
    JOIN public.member m ON m."organizationId"=o.org AND m."userId"=o.owner_id AND m.role IN ('owner','admin','member')
    JOIN public."user" u ON u.id=o.owner_id AND u."deactivatedAt" IS NULL
    JOIN public.spaces s ON s.id=o.space_id AND s."organizationId"=o.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
    JOIN public.bots b ON b.id=am.bot AND b."spaceId"=s.id AND b."userId"=o.owner_id AND b."archivedAt" IS NULL
    JOIN public.threads t ON t."isHome" AND t."botId"=b.id AND t."spaceId"=s.id AND t."userId"=o.owner_id AND t."groupId" IS NULL AND t."externalConversationId" IS NULL
    WHERE o.org=${org} AND o.owner_id=${scope.userId} AND o.space_id=${scope.spaceId} AND o.archived_at IS NULL AND o.paused_at IS NULL
      AND torchling_governance.bot_access_workspace(o.org,o.owner_id,b.id,o.space_id) IS NOT NULL
    ORDER BY (b.id=o.leader) DESC,b.name,b.id FOR SHARE OF m,u,s,b,t`;
}
