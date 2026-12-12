import type { PrismaClient } from "../database/client.js";

/** Only the explicitly enrolled, isolated Torchling instance activates this policy. */
export function companyWorkspaceOrg() {
  if (process.env.NODE_ENV === "production" && process.env.TORCHLING_PRODUCTION_GOVERNANCE === "1") {
    const org = process.env.TORCHLING_COMPANY_WORKSPACE_ORG?.trim();
    if (!org || !process.env.WEB_ORIGIN?.startsWith("https://") || process.env.AGENT_RUNTIME !== "pi")
      throw new Error("Torchling production requires a company, HTTPS and the pi runtime");
    return org;
  }
  return process.env.NODE_ENV === "test" && process.env.TORCHLING_ISOLATED_DRAFTS === "1"
    ? process.env.TORCHLING_COMPANY_WORKSPACE_ORG
    : undefined;
}
export async function companyChatModel(prisma:PrismaClient,org:string,scope:{userId:string;spaceId:string;botId?:string}) {
  const bot = scope.botId ?? null;
  const [choice] = await prisma.$queryRaw<{id:string;provider:string;modelId:string;manual:boolean}[]>`
    SELECT m.id,m.provider,m."modelId",c.connection IS NOT NULL AS manual
    FROM public.spaces s
    JOIN public.member member ON member."organizationId"=s."organizationId"
      AND member."userId"=${scope.userId} AND member.role IN ('owner','admin','member')
    JOIN public."user" u ON u.id=member."userId" AND u."deactivatedAt" IS NULL
    LEFT JOIN torchling_governance.chat_reply_choice c ON c.org=s."organizationId" AND c.uid=u.id AND c.bot=${bot}
    JOIN torchling_governance.platform_reply_models m ON m."organizationId"=s."organizationId"
      AND (CASE WHEN c.connection IS NULL THEN m.position=0 ELSE m.id=c.connection END)
    WHERE s.id=${scope.spaceId} AND s."organizationId"=${org} AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
      AND CASE WHEN ${bot}::text IS NULL THEN EXISTS (
        SELECT 1 FROM torchling_governance.visible_workspaces(${org},u.id) w WHERE w.id=s.id)
      ELSE EXISTS (SELECT 1 FROM public.bots b WHERE b.id=${bot} AND b."spaceId"=s.id
        AND b."archivedAt" IS NULL AND torchling_governance.bot_access_workspace(${org},u.id,b.id,s.id) IS NOT NULL)
      END`;
  return choice ?? null;
}
export type CompanySpace = { id: string; kind: "shared" | "private" | "project" | "ai-organization"; manager: boolean };
export async function companySpaces(prisma: PrismaClient, userId: string) {
  const org = companyWorkspaceOrg();
  if (!org) return null;
  return prisma.$queryRaw<
    CompanySpace[]
  >`SELECT * FROM torchling_governance.visible_workspaces(${org},${userId})`;
}
