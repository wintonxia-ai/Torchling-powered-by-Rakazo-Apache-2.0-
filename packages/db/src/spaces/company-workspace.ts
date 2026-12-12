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
  if (!scope.botId) {
    // Account and composer readiness are evaluated before a Bot target is selected.
    const [base] = await prisma.$queryRaw<{id:string;provider:string;modelId:string;manual:boolean}[]>`
      SELECT m.id,m.provider,m."modelId",false AS manual
      FROM torchling_governance.visible_workspaces(${org},${scope.userId}) w
      JOIN public.spaces s ON s.id=w.id AND s."pausedAt" IS NULL
      JOIN public."user" u ON u.id=${scope.userId} AND u."deactivatedAt" IS NULL
      JOIN torchling_governance.router_settings rs ON rs.org=${org}
      JOIN torchling_governance.available_router_models m ON m.id=rs.base_connection AND m."organizationId"=rs.org
      WHERE w.id=${scope.spaceId}`;
    return base ?? null;
  }
  const rows=await prisma.$queryRaw<{id:string;provider:string;modelId:string;manual:boolean}[]>`SELECT m.id,m.provider,m."modelId",c.connection IS NOT NULL AS manual
    FROM public.bots b
    LEFT JOIN torchling_governance.chat_model_choice c ON c.org=${org} AND c.uid=${scope.userId} AND c.bot=b.id
    LEFT JOIN torchling_governance.router_settings rs ON rs.org=${org}
    JOIN torchling_governance.available_router_models m ON m.id=coalesce(c.connection,rs.base_connection) AND m."organizationId"=${org}
    WHERE b.id=${scope.botId} AND b."spaceId"=${scope.spaceId} AND torchling_governance.bot_access_workspace(${org},${scope.userId},b.id,b."spaceId") IS NOT NULL`;
  return rows[0]??null;
}
export type CompanySpace = { id: string; kind: "shared" | "private" | "project" | "ai-organization"; manager: boolean };
export async function companySpaces(prisma: PrismaClient, userId: string) {
  const org = companyWorkspaceOrg();
  if (!org) return null;
  return prisma.$queryRaw<
    CompanySpace[]
  >`SELECT * FROM torchling_governance.visible_workspaces(${org},${userId})`;
}
