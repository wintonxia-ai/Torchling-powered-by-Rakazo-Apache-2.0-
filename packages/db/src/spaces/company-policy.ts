import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "../database/client.js";
import { companyWorkspaceOrg } from "./company-workspace.js";

export type PolicyActor = { userId: string; spaceId: string };
export function policySql(client: object): Pick<PrismaClient, "$queryRaw"> {
  if (!("$queryRaw" in client)) throw new Error("Database query context required");
  return client as Pick<PrismaClient, "$queryRaw">;
}
export async function companyPolicyOrg(client: object, actor: PolicyActor, write = false) {
  const org = companyWorkspaceOrg();
  if (!org) return null;
  const rows = await policySql(client).$queryRaw<
    { role: string }[]
  >`SELECT m.role FROM public.member m
    JOIN public."user" u ON u.id=m."userId" CROSS JOIN torchling_governance.visible_workspaces(${org},${actor.userId}) v
    WHERE m."organizationId"=${org} AND m."userId"=${actor.userId} AND v.id=${actor.spaceId}
      AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member') FOR SHARE OF m,u`;
  if (!rows.length || (write && !["admin", "owner"].includes(rows[0]!.role)))
    throw new ClientError(
      "FORBIDDEN",
      write ? "仅企业管理员可修改企业配置" : "没有此企业空间的使用权限",
    );
  return org;
}
export type EnterpriseVoiceInfo = {
  id: string;
  provider: string;
  voiceId: string;
  speechModel: string;
};
export async function companyVoiceInfo(client: object, actor: PolicyActor) {
  const org = await companyPolicyOrg(client, actor);
  if (!org) return null;
  const rows = await policySql(client).$queryRaw<
    EnterpriseVoiceInfo[]
  >`SELECT org AS id,provider,"voiceId","speechModel"
    FROM torchling_governance.company_voice WHERE org=${org}`;
  return rows[0] ?? null;
}
