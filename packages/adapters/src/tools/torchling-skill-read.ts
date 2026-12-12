import type { PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg } from "@rakazo/db";
type Scope = { spaceId: string; userId: string };
export type SkillTrace = { runId: string; botId: string };

// Couple the authorization decision and the load receipt in the same SQL statement.
// A skill_read result is a content read, not evidence of successful task execution.
export async function recordTorchlingSkillRead(
  prisma: PrismaClient,
  scope: Scope,
  nativeId: string,
  trace: SkillTrace | undefined,
  outcome: "loaded" | "missing_file",
) {
  const org = companyWorkspaceOrg();
  if (!org || !trace) return false;
  const rows = await prisma.$queryRaw<{ ok: number }[]>`
    INSERT INTO torchling_governance.skill_center_reads(org,skill,version,digest,uid,space,bot,run,outcome)
    SELECT i.org,i.skill,i.version,v.digest,i.uid,i.space,${trace.botId},${trace.runId},${outcome}
    FROM torchling_governance.skill_center_installs i
    JOIN torchling_governance.skill_center_active a USING(org,skill,version)
    JOIN torchling_governance.skill_center_versions v USING(org,skill,version)
    JOIN torchling_governance.visible_workspaces(${org},${scope.userId}) w ON w.id=i.space AND w.kind='private'
    JOIN public."user" u ON u.id=i.uid AND u."deactivatedAt" IS NULL
    JOIN public.bots b ON b.id=${trace.botId} AND b."spaceId"=i.space
    WHERE i.native_id=${nativeId} AND i.org=${org} AND i.uid=${scope.userId} AND i.space=${scope.spaceId}
    RETURNING 1 AS ok`;
  return rows.length === 1;
}
