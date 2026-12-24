import { randomUUID } from "node:crypto";
import { isMessagingEmail } from "@rakazo/core";
import type { EvolutionInitState, Prisma, PrismaClient } from "@rakazo/db";
import {
  companyWorkspaceOrg,
  createPrivateAiTeam,
  ensureCompanyHome,
  evolutionCharter,
  evolutionMembers,
  syncCompanyHuman,
  withTransactionRetry,
} from "@rakazo/db";

type Home = {
  space: string | null;
  main_bot: string | null;
  team: string | null;
  evolution_init_state: EvolutionInitState | null;
  shared_member: boolean;
  home_member: boolean;
  team_member: boolean;
};

// Only a live membership in this deployment's company admits a user. Neither a reset
// link nor an email match with a pending invitation confers organization access.
async function invitedHome(db: Pick<PrismaClient, "$queryRaw">, org: string, uid: string) {
  const [home] = await db.$queryRaw<Home[]>`
    SELECT h.space, h.main_bot, h.evolution_init_state, a.space_id AS team,
      sm.id IS NOT NULL AND sm.role = CASE WHEN m.role='member' THEN 'member' ELSE 'owner' END AS shared_member,
      pm.id IS NOT NULL AS home_member, tm.id IS NOT NULL AS team_member
    FROM public.member m
    JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
    JOIN torchling_governance.company_workspaces c ON c.org=m."organizationId"
    LEFT JOIN torchling_governance.personal_workspaces h ON h.org=c.org AND h.uid=u.id
    LEFT JOIN torchling_governance.ai_organizations a ON a.org=c.org AND a.owner_id=u.id AND a.is_default AND a.archived_at IS NULL
    LEFT JOIN public.space_members sm ON sm."spaceId"=c.shared AND sm."userId"=u.id
    LEFT JOIN public.space_members pm ON pm."spaceId"=h.space AND pm."userId"=u.id
    LEFT JOIN public.space_members tm ON tm."spaceId"=a.space_id AND tm."userId"=u.id
    WHERE m."organizationId"=${org} AND m."userId"=${uid}
      AND m.role IN ('owner','admin','member') FOR SHARE OF m,u`;
  return home;
}

function complete(home: Home) {
  return Boolean(
    home.space &&
      home.main_bot &&
      home.shared_member &&
      home.home_member &&
      (home.evolution_init_state === "dissolved" || (home.team && home.team_member)),
  );
}

// ensureCompanyHome owns the new-home transaction, but deliberately skips existing
// profiles. Resume older, incomplete homes under the very same transaction lock.
async function repairHome(tx: Prisma.TransactionClient, org: string, uid: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('company-home/'||${org}||'/'||${uid},0))`;
  const home = await invitedHome(tx, org, uid);
  if (!home) return false;
  if (complete(home)) return true;
  if (!home.space) throw new Error("Company home missing during initialization");

  // Only restore the owner's own mapped Spaces. Never create a company member or
  // change an existing membership's role, even if a concurrent writer won the insert.
  const missing = [];
  if (!home.home_member) missing.push(home.space);
  if (home.evolution_init_state !== "dissolved" && home.team && !home.team_member)
    missing.push(home.team);
  if (missing.length) {
    await tx.spaceMember.createMany({
      data: missing.map((spaceId) => ({
        id: randomUUID(),
        organizationId: org,
        userId: uid,
        spaceId,
        role: "owner",
        createdAt: new Date(),
      })),
      skipDuplicates: true,
    });
  }
  if (!home.shared_member) {
    await tx.$executeRaw`SELECT torchling_governance.ensure_workspaces(${org},${uid})`;
  }
  if (!home.main_bot) {
    // Reuse the bind_main_bot trigger: it prefers a current active Bot over creating one.
    await tx.$executeRaw`UPDATE torchling_governance.personal_workspaces SET main_bot=NULL
      WHERE org=${org} AND uid=${uid} AND main_bot IS NULL`;
  }
  if (!home.team && home.evolution_init_state === "active") {
    await tx.$executeRaw`INSERT INTO torchling_governance.workflow_coordinators(org,owner_id,space_id,bot,revision,active)
      SELECT org,uid,space,main_bot,1,true FROM torchling_governance.personal_workspaces
      WHERE org=${org} AND uid=${uid} ON CONFLICT DO NOTHING`;
    await createPrivateAiTeam(
      tx,
      org,
      uid,
      {
        kind: "evolution",
        name: "我的 AI 进化组织",
        charter: evolutionCharter,
        requestId: randomUUID(),
        members: evolutionMembers,
      },
      true,
    );
  }
  const result = await invitedHome(tx, org, uid);
  if (!result || !complete(result)) throw new Error("Company home initialization incomplete");
  return true;
}

export async function initializeInvitedAccount(
  prisma: PrismaClient,
  user: { id: string; email: string },
): Promise<"standalone" | "ineligible" | "ready"> {
  if (process.env.NODE_ENV !== "production" && process.env.TORCHLING_ISOLATED_DRAFTS !== "1") {
    return "standalone";
  }
  const org = companyWorkspaceOrg();
  if (!org) return "standalone";
  if (isMessagingEmail(user.email)) return "ineligible";
  const uid = user.id;
  return withTransactionRetry(async () => {
    const home = await invitedHome(prisma, org, uid);
    if (!home) return "ineligible";
    if (home.space) await syncCompanyHuman(prisma, org, uid, "login");
    if (complete(home)) return "ready";
    if (!home.space) {
      // This helper locks by (company, user), checks membership again, and commits
      // the home, main Bot and default team together. Do not nest its transaction.
      await ensureCompanyHome(prisma, org, uid);
      const created = await invitedHome(prisma, org, uid);
      if (!created) return "ineligible";
      if (complete(created)) return "ready";
    }
    const repaired = await prisma.$transaction((tx) => repairHome(tx, org, uid));
    return repaired ? "ready" : "ineligible";
  });
}
