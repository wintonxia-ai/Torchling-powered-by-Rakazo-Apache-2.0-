import { dayZeroCharters } from "@rakazo/contracts/stage-a";
import { previewOrganization } from "@rakazo/core/node/stage-a-boot";
import { createRepos } from "../bots/bot-repository.js";
import type { Prisma, PrismaClient } from "../database/client.js";
import { runAsTenant } from "../database/row-security.js";

type ProjectTarget = {
  org: string;
  request?: string;
  space?: string;
  session?: string;
  preview?: boolean;
};
type ProjectReceipt = {
  owner: string;
  space: string;
  disk: string;
  bot: string | null;
  membersAdded: number;
  disksAdded: number;
  botsAdded: number;
  conflicts: number;
};

export async function provisionProject(tx: Prisma.TransactionClient, target: ProjectTarget) {
  const phase = async (bot: string | null) => {
    const [row] = await tx.$queryRaw<{ receipt: ProjectReceipt }[]>`
   SELECT torchling_governance.provision_project(${target.org},${target.request ?? null}::uuid,
    ${target.space ?? null},${target.session ?? null},${bot}) AS receipt`;
    if (!row) throw new Error("Project provisioning refused");
    return row.receipt;
  };
  const receipt = await phase(null);
  if (receipt.bot) return receipt;
  // The dry run rolls back disk changes and never opens a key store for
  // a prospective Bot whose native resources will not be committed.
  if (target.preview) return { ...receipt, botsAdded: 1 };
  const [prior] = await tx.$queryRaw<{ uid: string; space: string }[]>`
   SELECT current_setting('app.user_id',true) AS uid,current_setting('app.space_id',true) AS space`;
  const userId = receipt.owner;
  const spaceId = receipt.space;
  await tx.$queryRaw`SELECT set_config('app.user_id',${userId},true),set_config('app.space_id',${spaceId},true)`;
  const [owner] = await tx.$queryRaw<
    { email: string }[]
  >`SELECT email FROM public."user" WHERE id=${userId} AND "deactivatedAt" IS NULL`;
  if (!owner) throw new Error("Project owner unavailable");
  // createBot opens its own interactive transaction. Bind that callback to
  // the approval transaction, retaining encryption and the normal repository.
  // Define an own property. Assignment would hit Prisma's proxy setter and
  // replace $transaction on the shared client after the approval commits.
  const scoped: PrismaClient = Object.create(tx, {
    $transaction: {
      value: <T>(work: (inner: Prisma.TransactionClient) => Promise<T>) => work(tx),
    },
  });
  const bot = await runAsTenant({ spaceId, userId }, () =>
    createRepos(scoped).createBot(
      { spaceId, userId, email: owner.email, isDeploymentOwner: false },
      {
        name: "项目助手",
        description: "协助本项目成员推进任务",
        instructions: dayZeroCharters.project,
        notifyOnFinish: false,
        dailyCheckIns: false,
        fleetManagement: false,
        computerMode: "dedicated",
        seed: async (inner, botId) => {
          await inner.bot.update({
            where: { id: botId },
            data: { crossSpaceCommunication: false },
          });
        },
      },
    ),
  );
  await tx.$queryRaw`SELECT set_config('app.user_id',${prior?.uid ?? ""},true),set_config('app.space_id',${prior?.space ?? ""},true)`;
  const bound = await phase(bot.id);
  if (bound.bot !== bot.id) throw new Error("Default Bot binding failed");
  return { ...receipt, bot: bound.bot, botsAdded: bound.botsAdded };
}

// Identifies the request inside the same tenant transaction as workspace_decide.
// Other decision types keep their existing checks and response codes.
export async function approveProject(
  prisma: PrismaClient,
  org: string,
  session: string,
  request: string,
  userId: string,
) {
  return prisma.$transaction(
    async (tx) => {
      const [project] = await tx.$queryRaw<{ applicant: string }[]>`
    SELECT applicant FROM torchling_governance.workspace_requests
    WHERE org=${org} AND id=${request}::uuid AND kind='project'`;
      if (!project) return;
      if (project.applicant === userId) return "self" as const;
      const [row] = await tx.$queryRaw<
        { result: { id: string; state: string; result: string; conflict?: boolean } | null }[]
      >`
    SELECT torchling_governance.workspace_decide(${session},${request}::uuid,'approved',NULL) AS result`;
      if (!row?.result || row.result.conflict) return row?.result ?? null;
      if (row.result.state !== "approved" || !row.result.result)
        throw new Error("Invalid project decision");
      await provisionProject(tx, { org, session, request, space: row.result.result });
      return row.result;
    },
    { timeout: 30000 },
  );
}

/** Only the explicitly enrolled, isolated Torchling instance activates this policy. */
export function companyWorkspaceOrg() {
  if (process.env.NODE_ENV === "development") return previewOrganization();
  if (
    process.env.NODE_ENV === "production" &&
    process.env.TORCHLING_PRODUCTION_GOVERNANCE === "1"
  ) {
    const org = process.env.TORCHLING_COMPANY_WORKSPACE_ORG?.trim();
    if (
      !org ||
      !process.env.WEB_ORIGIN?.startsWith("https://") ||
      process.env.AGENT_RUNTIME !== "pi"
    )
      throw new Error("Torchling production requires a company, HTTPS and the pi runtime");
    return org;
  }
  return process.env.NODE_ENV === "test" && process.env.TORCHLING_ISOLATED_DRAFTS === "1"
    ? process.env.TORCHLING_COMPANY_WORKSPACE_ORG
    : undefined;
}
export async function companyChatModel(
  prisma: PrismaClient,
  org: string,
  scope: { userId: string; spaceId: string; botId?: string },
) {
  const bot = scope.botId ?? null;
  const [choice] = await prisma.$queryRaw<
    { id: string; provider: string; modelId: string; manual: boolean }[]
  >`
    SELECT m.id,m.provider,m."modelId",c.connection IS NOT NULL AS manual
    FROM public.spaces s
    JOIN public.member member ON member."organizationId"=s."organizationId"
      AND member."userId"=${scope.userId} AND member.role IN ('owner','admin','member')
    JOIN public."user" u ON u.id=member."userId" AND u."deactivatedAt" IS NULL
    LEFT JOIN torchling_governance.chat_reply_choice c ON c.org=s."organizationId" AND c.uid=u.id AND c.bot=${bot}
      AND EXISTS (SELECT 1 FROM public.bots owned JOIN torchling_governance.visible_workspaces(${org},u.id) v ON v.id=owned."spaceId"
        WHERE owned.id=c.bot AND owned."userId"=u.id AND v.kind IN ('private','ai-organization') AND NOT EXISTS (SELECT FROM torchling_governance.public_bot_catalog pub WHERE pub.org=c.org AND pub.bot=c.bot))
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
/** Project assistant access. $1 org, $2 bot, $3 employee. The API also locks the
 * signed-in session. The worker rechecks membership before publishing a reply. */
export const projectChatAccessSql = `
  SELECT s.id AS space, b.instructions, true AS project, b.id AS bot, b.name, b.description, b.color, b."avatarSet", s.name AS workspace
  FROM public.bots b
  JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=$1
  JOIN torchling_governance.workspace_requests w
    ON w.org=$1 AND w.kind='project' AND w.state='approved' AND w.result_id=s.id
  JOIN public.member m ON m."organizationId"=$1 AND m."userId"=$3
  JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
  JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."organizationId"=$1 AND sm."userId"=u.id
  WHERE b.id=$2 AND b."archivedAt" IS NULL AND b."parentBotId" IS NULL AND b."spawnKey" IS NULL
    AND s."deletingAt" IS NULL AND s."pausedAt" IS NULL
    AND m.role IN ('owner','admin','member') AND sm.role IN ('owner','admin','member')
    AND (w.applicant=u.id OR u.id=ANY(w.audience))
    AND EXISTS (SELECT FROM torchling_governance.visible_workspaces($1,$3) v WHERE v.id=s.id AND v.kind='project')
    AND torchling_governance.bot_access_workspace($1,$3,b.id,s.id)=s.id
    AND NOT EXISTS (SELECT FROM torchling_governance.public_bot_catalog c WHERE c.bot=b.id)
    AND NOT EXISTS (SELECT FROM torchling_governance.representative_posts p WHERE p.bot=b.id)
    AND NOT EXISTS (SELECT FROM torchling_governance.personal_workspaces h WHERE h.space=s.id OR h.main_bot=b.id)
    AND NOT EXISTS (SELECT FROM torchling_governance.ai_organizations a WHERE a.space_id=s.id)`;

/** Same predicate for a directory already bound to a visible project. $2 is the space. */
export const projectAssistantsSql = projectChatAccessSql.replace("b.id=$2", "s.id=$2");

export type CompanySpace = {
  id: string;
  kind: "shared" | "private" | "project" | "ai-organization";
  manager: boolean;
};
export async function companySpaces(prisma: PrismaClient, userId: string) {
  const org = companyWorkspaceOrg();
  if (!org) return null;
  return prisma.$queryRaw<
    CompanySpace[]
  >`SELECT * FROM torchling_governance.visible_workspaces(${org},${userId})`;
}

/** A company has per-employee homes. It need not have a native signup default.
 * Bind identity, active membership and the visible home in one tenant statement. */
export async function companyMembership(prisma: PrismaClient, userId: string, sessionId?: string) {
  const org = companyWorkspaceOrg();
  if (!org || !sessionId) return null;
  const [row] = await prisma.$queryRaw<
    {
      id: string;
      name: string;
      role: string;
      defaultSpaceId: string;
      spaceIds: string[];
      memberCount: number;
    }[]
  >`
 SELECT o.id,o.name,e.mandate AS role,h.space AS "defaultSpaceId",
   array_agg(DISTINCT v.id ORDER BY v.id) AS "spaceIds",
   (SELECT count(*)::int FROM public.member m JOIN public."user" u ON m."userId"=u.id
     WHERE m."organizationId"=o.id AND m.role IN ('owner','admin','member') AND u."deactivatedAt" IS NULL) AS "memberCount"
 FROM torchling_governance.gov_employee(${sessionId}) e
 JOIN public.organization o ON o.id=e.org_id
 JOIN torchling_governance.personal_workspaces h ON h.org=e.org_id AND h.uid=e.user_id
 CROSS JOIN LATERAL torchling_governance.visible_workspaces(e.org_id,e.user_id) v
 JOIN public.space_members sm ON sm."spaceId"=v.id AND sm."organizationId"=e.org_id AND sm."userId"=e.user_id
 WHERE e.org_id=${org} AND e.user_id=${userId}
 GROUP BY o.id,o.name,e.mandate,h.space
 HAVING bool_or(v.id=h.space AND v.kind='private')`;
  return row ?? null;
}
