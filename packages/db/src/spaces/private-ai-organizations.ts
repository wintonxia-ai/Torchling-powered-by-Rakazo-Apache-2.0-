import { dayZeroCharters } from "@rakazo/contracts/stage-a";
import { appointOnCreate } from "../stage-a/access/creation.js";

export { appointOnCreate, projectBot } from "../stage-a/access/creation.js";

import { randomUUID } from "node:crypto";
import { botTemplateOrigin, ClientError, findBotTemplate } from "@rakazo/core";
import { computerScopeKey, ensureComputerRecord, newComputerKind } from "../computers/computers.js";
import type { PoolClient, PrismaClient } from "../database/client.js";
import { Prisma } from "../database/client.js";
import { currentDbContext, runAsTenant } from "../database/row-security.js";
import { storedMessageBlocks } from "../threads/message-blocks.js";
import { companyWorkspaceOrg } from "./company-workspace.js";
import {
  countActiveSpacesForMember,
  createOwnSpace,
  lockOrganizationSpaces,
  MAX_SPACES_PER_MEMBER,
  normalizeSpaceName,
  SpaceLimitError,
} from "./spaces.js";

// Governance tables live outside Prisma's public schema. Raw queries use these mappings.
export type EvolutionInitState = "active" | "paused" | "dissolved";
export type AiTeamLifecycle = { pausedAt: Date | null };

export async function personalEvolutionState(tx: Tx, org: string, uid: string) {
  const [home] = await tx.$queryRaw<{ evolution_init_state: EvolutionInitState }[]>`
    SELECT evolution_init_state FROM torchling_governance.personal_workspaces WHERE org=${org} AND uid=${uid}`;
  return home?.evolution_init_state;
}

export type AiTeamInput = {
  kind: "evolution" | "coding" | "custom";
  name: string;
  charter: string;
  requestId: string;
  members: { template: string; name?: string; initialDuties?: string }[];
};
export const evolutionMembers = [{ template: "BOT-E01" }, { template: "BOT-E02" }];
export const evolutionCharter = dayZeroCharters.evolution;
type Tx = Prisma.TransactionClient;
// An interactive transaction keeps its connection, so runAsTenant alone cannot
// change SQL visibility. Only use the home verified in this transaction, then
// restore the exact original space before creating/updating the native bot.
async function personalComputer(
  tx: Tx,
  source: string,
  spaceId: string,
  userId: string,
  kind: string,
) {
  const input = { mode: "team" as const, spaceId, userId, kind };
  const ensure = async () => {
    const computer = await ensureComputerRecord(tx, input);
    if (
      computer.spaceId !== spaceId ||
      computer.userId !== userId ||
      computer.scope !== "team" ||
      computer.scopeKey !== computerScopeKey(input)
    )
      throw new ClientError("CONFLICT", "私人 Bot 的电脑归属不匹配");
    return computer;
  };
  if (source === spaceId || currentDbContext()?.kind === "system") return ensure();
  const switched = await tx.$queryRaw<
    { space: string }[]
  >`SELECT set_config('app.space_id',${spaceId},true) AS space
  WHERE current_setting('app.space_id',true)=${source} AND current_setting('app.user_id',true)=${userId}
    AND current_setting('app.rls_bypass',true)='off'`;
  if (!switched.length) throw new ClientError("FORBIDDEN", "无法核验私人空间");
  const computer = await runAsTenant({ spaceId, userId }, ensure);
  await tx.$queryRaw`SELECT set_config('app.space_id',${source},true)`;
  return computer;
}

/** Repair pre-existing organization members on first use, and provision new members atomically. */
export async function ensureTeamComputers(
  tx: Tx,
  org: string,
  uid: string,
  space: string,
  workspace: "private" | "ai-organization" = "ai-organization",
  newlyCreated?: string,
) {
  const missing: { id: string; computerId?: string | null; homeSpaceId?: string }[] =
    workspace === "private"
      ? await tx.$queryRaw<
          { id: string; computerId?: string | null }[]
        >`SELECT b.id, b."computerId" FROM torchling_governance.personal_workspaces h
      JOIN public.bots b ON b."spaceId"=h.space AND b."userId"=h.uid
      JOIN public.member m ON m."organizationId"=h.org AND m."userId"=h.uid AND m.role IN ('owner','admin','member')
      JOIN public.spaces s ON s.id=h.space AND s."organizationId"=h.org
      JOIN public."user" u ON u.id=h.uid AND u."deactivatedAt" IS NULL
      WHERE h.org=${org} AND h.uid=${uid} AND h.space=${space}
        AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL AND b."archivedAt" IS NULL
        AND (b."computerId" IS NULL OR (${newlyCreated ?? null}::text IS NOT NULL AND b.id=${newlyCreated ?? ""}))
        AND NOT b."computerSwitching"
        AND EXISTS (SELECT FROM public.space_members sm WHERE sm."spaceId"=h.space AND sm."userId"=h.uid AND sm."organizationId"=h.org AND sm.role IN ('owner','admin','member'))
        AND NOT EXISTS (SELECT FROM public.space_members sm WHERE sm."spaceId"=h.space AND sm."userId"<>h.uid)
      ORDER BY b.id FOR UPDATE OF b FOR SHARE OF h,m,u,s`
      : await tx.$queryRaw<
          { id: string; computerId?: string | null }[]
        >`SELECT b.id, h.space AS "homeSpaceId" FROM public.bots b
    JOIN torchling_governance.personal_workspaces h ON h.org=${org} AND h.uid=b."userId"
    JOIN torchling_governance.ai_org_members m ON m.bot=b.id
    JOIN torchling_governance.ai_organizations a ON a.id=m.ai_org AND a.owner_id=b."userId" AND a.space_id=b."spaceId"
    WHERE a.org=${org} AND a.owner_id=${uid} AND a.space_id=${space} AND b."archivedAt" IS NULL
      AND b."computerId" IS NULL AND NOT b."computerSwitching" AND m.link_space_id IS NULL
      AND a.service_scope='internal' AND a.archived_at IS NULL AND a.paused_at IS NULL
      AND h.space=torchling_governance.personal_bot_home(a.org,a.space_id,a.owner_id,b.id,NULL,NULL)
      ORDER BY b.id FOR UPDATE OF b`;
  if (newlyCreated && !missing.some((row) => row.id === newlyCreated))
    throw new ClientError("CONFLICT", "无法确认新建 Bot 的电脑归属");
  if (!missing.length) return;
  const settings = await tx.deploymentSettings.findUnique({
    where: { id: "default" },
    select: { computerHost: true },
  });
  const kind = newComputerKind(process.env.SANDBOX_PROVIDER ?? "docker", settings?.computerHost);
  for (const { id, computerId, homeSpaceId } of missing) {
    const computer = await personalComputer(tx, space, homeSpaceId ?? space, uid, kind);
    if (computerId !== computer.id) {
      await tx.bot.update({ where: { id }, data: { computerId: computer.id } });
    }
  }
}

export async function createAiMemberBot(
  tx: Tx,
  space: string,
  uid: string,
  member: AiTeamInput["members"][number],
  leader = false,
  foundingHome?: string,
) {
  const template = findBotTemplate(member.template);
  if (!template?.profile || template.id === "BOT-001")
    throw new ClientError("BAD_REQUEST", "请选择适用于组织的成员模板");
  const role = template.profile.role.id;
  const settings = await tx.deploymentSettings?.findUnique({
    where: { id: "default" },
    select: { computerHost: true },
  });
  const kind = newComputerKind(process.env.SANDBOX_PROVIDER ?? "docker", settings?.computerHost);
  // The founding roster precedes registration. Use its already verified home
  // from the enclosing creation transaction. Later additions must match a live team.
  const org = companyWorkspaceOrg();
  const [home] =
    org && tx.$queryRaw
      ? await tx.$queryRaw<{ space: string }[]>`
    SELECT h.space FROM torchling_governance.personal_workspaces h
    JOIN public.spaces s ON s."organizationId"=h.org AND s.id=${space}
    JOIN public.member emp ON emp."organizationId"=h.org AND emp."userId"=h.uid
    JOIN public."user" u ON u.id=h.uid AND u."deactivatedAt" IS NULL
    JOIN public.spaces hs ON hs.id=h.space AND hs."organizationId"=h.org
    WHERE h.org=${org} AND h.uid=${uid} AND emp.role IN ('owner','admin','member')
      AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL AND hs."pausedAt" IS NULL AND hs."deletingAt" IS NULL
      AND NOT EXISTS (SELECT FROM public.space_members peer WHERE peer."spaceId" IN (h.space,s.id) AND peer."userId"<>h.uid)
      AND EXISTS (SELECT FROM public.space_members sm WHERE sm."spaceId"=h.space AND sm."userId"=h.uid AND sm.role='owner')
      AND EXISTS (SELECT FROM public.space_members sm WHERE sm."spaceId"=s.id AND sm."userId"=h.uid AND sm.role='owner')
      AND (h.space=s.id OR h.space=${foundingHome ?? null}::text OR EXISTS (SELECT FROM torchling_governance.ai_organizations a
        WHERE a.org=h.org AND a.owner_id=h.uid AND a.space_id=s.id AND a.service_scope='internal'
          AND a.archived_at IS NULL AND a.paused_at IS NULL))
    FOR SHARE OF h,emp,u,s,hs`
      : [{ space }];
  if (!home?.space) throw new ClientError("FORBIDDEN", "无法核验私人空间");
  const computer = tx.computer
    ? org
      ? await personalComputer(tx, space, home.space, uid, kind)
      : await ensureComputerRecord(tx, { mode: "team", spaceId: space, userId: uid, kind })
    : undefined;
  const bot = await tx.bot.create({
    data: {
      spaceId: space,
      userId: uid,
      ...(computer ? { computerId: computer.id } : {}),
      name: member.name?.trim() || template.name,
      instructions: "",
      description: member.initialDuties?.trim() || template.description,
      color: leader ? "#805ad5" : "#0e7490",
      fleetManagement: false,
      crossSpaceCommunication: false,
      dailyCheckIns: false,
      threads: { create: { isHome: true, spaceId: space, userId: uid } },
    },
    select: { id: true },
  });
  await tx.agentImport.create({
    data: {
      userId: uid,
      spaceId: space,
      botId: bot.id,
      source: "template",
      created: { templateOrigin: botTemplateOrigin(template)! },
    },
  });
  return {
    bot: bot.id,
    name: member.name?.trim() || template.name,
    template: template.id,
    version: template.version,
    role,
  };
}

export async function createPrivateAiTeam(
  tx: Tx,
  org: string,
  uid: string,
  input: AiTeamInput,
  isDefault = false,
  sessionId?: string,
  options?: { skipPrecheckRowLock?: boolean; plannedSpaceId?: string },
) {
  if (
    input.members.length < 1 ||
    input.members.length > 16 ||
    !input.charter.trim() ||
    input.charter.length > 4000
  )
    throw new ClientError("BAD_REQUEST", "请填写组织纲领并选择一至十六名成员");
  if (!isDefault && !sessionId) throw new ClientError("FORBIDDEN", "请重新登录后创建组织");
  await lockOrganizationSpaces(tx, org);
  const [home] = await tx.$queryRaw<
    { space: string; evolution_init_state?: EvolutionInitState }[]
  >`SELECT h.space${isDefault ? Prisma.sql`,h.evolution_init_state` : Prisma.empty} FROM torchling_governance.personal_workspaces h
    JOIN public.member m ON m."organizationId"=h.org AND m."userId"=h.uid
    JOIN public."user" u ON u.id=h.uid AND u."deactivatedAt" IS NULL
    WHERE h.org=${org} AND h.uid=${uid} AND m.role IN ('owner','admin','member') ${options?.skipPrecheckRowLock ? Prisma.empty : Prisma.sql`FOR SHARE OF m,u`}`;
  if (!home) throw new ClientError("FORBIDDEN", "此账号没有私人空间");
  if (isDefault && home.evolution_init_state !== "active")
    throw new ClientError("CONFLICT", "默认进化组织已暂停或解散，不能自动创建");
  const [prior] = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM torchling_governance.ai_organizations
    WHERE org=${org} AND owner_id=${uid} AND (request_id=${input.requestId}::uuid OR (${isDefault} AND is_default AND archived_at IS NULL))`;
  if (prior) return prior.id;
  if ((await countActiveSpacesForMember(tx, org, uid)) >= MAX_SPACES_PER_MEMBER)
    throw new SpaceLimitError();
  if (
    await tx.space.count({
      where: { organizationId: org, isDefault: true, deletingAt: { not: null } },
    })
  )
    throw new ClientError("CONFLICT", "企业空间正在注销");
  const name = normalizeSpaceName(input.name);
  // Only an already verified home transaction may resume its original scope.
  // createOwnSpace scopes its defaults to the new team on this same connection.
  const [homeContext] =
    isDefault && input.kind === "evolution" && currentDbContext()?.kind === "system"
      ? await tx.$queryRaw<{ space: string; uid: string; bypass: string }[]>`
          SELECT current_setting('app.space_id') AS space, current_setting('app.user_id') AS uid,
                 current_setting('app.rls_bypass') AS bypass
          FROM torchling_governance.check_home_context()`
      : [];
  const space = await createOwnSpace(
    tx,
    { organizationId: org, userId: uid, name },
    true,
    options?.plannedSpaceId,
  );
  if (homeContext) {
    await tx.$queryRaw`SELECT set_config('app.space_id', ${homeContext.space}, true),
      set_config('app.user_id', ${homeContext.uid}, true),
      set_config('app.rls_bypass', ${homeContext.bypass}, true)`;
  }
  if (options?.plannedSpaceId) {
    await tx.$executeRaw`INSERT INTO public.space_setting_overrides("spaceId","userId",setting) VALUES(${space},${uid},'credentials')`;
  } else
    await tx.spaceSettingOverride.create({
      select: { spaceId: true },
      data: { spaceId: space, userId: uid, setting: "credentials" },
    });
  const team = randomUUID();
  const roster: Awaited<ReturnType<typeof createAiMemberBot>>[] = [];
  for (const [index, member] of input.members.entries()) {
    const info = await createAiMemberBot(tx, space, uid, member, index === 0, home.space);
    if (!isDefault) {
      roster.push(info);
      continue;
    }
    if (index === 0) {
      await tx.$executeRaw`INSERT INTO torchling_governance.ai_organizations(id,org,owner_id,space_id,leader,kind,is_default,name,charter,request_id)
        VALUES(${team}::uuid,${org},${uid},${space},${info.bot},${input.kind},${isDefault},${name},${input.charter},${input.requestId}::uuid)`;
      await tx.$executeRaw`INSERT INTO torchling_governance.workflow_coordinators(org,owner_id,space_id,bot,revision,active)
        VALUES(${org},${uid},${space},${info.bot},1,true)`;
    }
    await tx.$executeRaw`INSERT INTO torchling_governance.ai_org_members(ai_org,bot,template_id,template_revision)
      VALUES(${team}::uuid,${info.bot},${info.template},${info.version})`;
    await appointOnCreate(tx, { ...info, org, space, uid }, { kind: "default" });
  }
  if (!isDefault) {
    const [registered] = await tx.$queryRaw<
      { ok: boolean }[]
    >`SELECT torchling_governance.register_private_team(
     ${sessionId},${team}::uuid,${input.requestId}::uuid,${input.kind},${name},${input.charter},${JSON.stringify(roster)}::jsonb) AS ok`;
    if (!registered?.ok) throw new ClientError("FORBIDDEN", "无权创建这个私人组织");
    for (const info of roster)
      await appointOnCreate(tx, { ...info, org, space, uid }, { kind: "registered" });
  }
  await ensureTeamComputers(tx, org, uid, space);
  return team;
}

// Serialize retries with normal team creation. Registration, role admission, computers
// and restoring the default all commit together, under the caller's tenant context.
export async function rebuildEvolution(
  tx: Tx,
  org: string,
  uid: string,
  home: string,
  sid: string,
  requestId: string,
) {
  await lockOrganizationSpaces(tx, org);
  const [row] = await tx.$queryRaw<
    {
      evolution_init_state: EvolutionInitState;
      live: boolean;
      used: boolean;
      teamId: string | null;
      spaceId: string | null;
    }[]
  >`SELECT h.evolution_init_state, a.id AS "teamId",a.space_id AS "spaceId",
      EXISTS(SELECT FROM torchling_governance.ai_organizations t WHERE t.org=h.org
         AND t.owner_id=h.uid AND t.is_default AND t.archived_at IS NULL) AS live,
      EXISTS(SELECT FROM torchling_governance.ai_organizations t WHERE t.org=h.org
         AND t.owner_id=h.uid AND t.request_id=${requestId}::uuid) AS used
    FROM torchling_governance.gov_employee(${sid}) e
    JOIN torchling_governance.personal_workspaces h ON h.org=e.org_id AND h.uid=e.user_id AND h.space=e.scope_id
    JOIN public.space_members sm ON sm."organizationId"=h.org AND sm."spaceId"=h.space AND sm."userId"=h.uid AND sm.role='owner'
    LEFT JOIN torchling_governance.ai_organizations a ON a.org=h.org AND a.owner_id=h.uid AND a.is_default
      AND a.kind='evolution' AND a.request_id=${requestId}::uuid AND a.archived_at IS NULL AND a.paused_at IS NULL
    WHERE h.org=${org} AND h.uid=${uid} AND h.space=${home}
      AND NOT EXISTS(SELECT FROM public.space_members other WHERE other."spaceId"=h.space AND other."userId"<>h.uid)`;
  if (!row) throw new ClientError("FORBIDDEN", "仅本人可在私人空间重建进化组织");
  const evolutionInitState = "active" as const;
  if (row.teamId && row.spaceId && row.evolution_init_state === "active")
    return { teamId: row.teamId, spaceId: row.spaceId, evolutionInitState };
  if (row.live || row.used || row.evolution_init_state !== "dissolved")
    throw new ClientError("CONFLICT", "组织状态已变化，请刷新后重试");
  const teamId = await createPrivateAiTeam(
    tx,
    org,
    uid,
    {
      kind: "evolution",
      name: "我的 AI 进化组织",
      charter: evolutionCharter,
      requestId,
      members: evolutionMembers,
    },
    false,
    sid,
  );
  // createOwnSpace scoped the transaction to the newly registered team.
  await tx.$queryRaw`SELECT set_config('app.space_id', ${home}, true)`;
  const [result] = await tx.$queryRaw<
    { spaceId: string }[]
  >`SELECT torchling_governance.finish_evolution_rebuild(
    ${org},${sid},${teamId}::uuid,${requestId}::uuid) AS "spaceId"`;
  if (!result?.spaceId) throw new ClientError("CONFLICT", "重建未完成，请刷新后重试");
  return { teamId, spaceId: result.spaceId, evolutionInitState };
}

// Initialize only newly provisioned private homes. Preserve existing profiles and team choices.
// Same parameterized owner lookup for bootstrap and an already bound runtime transaction.
function companyHomeQuery(org: string, uid: string) {
  return Prisma.sql`SELECT space,main_bot FROM torchling_governance.personal_workspaces WHERE org=${org} AND uid=${uid}`;
}
export async function isCompanyMainBot(
  db: Pick<PoolClient, "query">,
  s: { orgId: string; userId: string; spaceId: string; botId: string },
) {
  const query = companyHomeQuery(s.orgId, s.userId);
  const { rows } = await db.query<{ space: string; main_bot: string }>(query.text, query.values);
  return rows.length === 1 && rows[0]?.space === s.spaceId && rows[0].main_bot === s.botId;
}

export async function ensureCompanyHome(prisma: PrismaClient, org: string, uid: string) {
  await prisma.$transaction((tx) => ensureCompanyHomeInTransaction(tx, org, uid));
}

export async function syncCompanyHuman(
  tx: Prisma.TransactionClient,
  org: string,
  uid: string,
  phase: "login" | "founder" | "join" | "role",
) {
  await tx.$executeRaw`SELECT torchling_governance.sync_company_human(${org},${uid},${phase})`;
}

// Callers that grant membership must roll it back if workspace creation fails.
export async function ensureCompanyHomeInTransaction(
  tx: Prisma.TransactionClient,
  org: string,
  uid: string,
  phase: "login" | "founder" | "join" = "login",
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('company-home/'||${org}||'/'||${uid},0))`;
  const [before] = await tx.$queryRaw<
    { space: string }[]
  >`SELECT space FROM torchling_governance.personal_workspaces WHERE org=${org} AND uid=${uid}`;
  const existingBots = before
    ? []
    : await tx.bot.findMany({
        where: { userId: uid, space: { organizationId: org } },
        select: { id: true },
      });
  await tx.$executeRaw`SELECT torchling_governance.ensure_workspaces(${org},${uid})`;
  await syncCompanyHuman(tx, org, uid, phase);
  if (before) return before.space;
  const [home] = await tx.$queryRaw<{ space: string; main_bot: string }[]>(
    companyHomeQuery(org, uid),
  );
  if (!home) return;
  if (!existingBots.some((bot) => bot.id === home.main_bot)) {
    const template = findBotTemplate("BOT-001");
    const origin = template && botTemplateOrigin(template);
    if (origin?.role.id !== "ROLE-001" || !template) throw new Error("缺少 BOT-001 私人主助手模板");
    const user = await tx.user.findUniqueOrThrow({ where: { id: uid }, select: { name: true } });
    await tx.bot.update({
      where: { id: home.main_bot },
      data: {
        name: user.name.trim() ? `Torchling · ${user.name.trim()}` : "我的 Torchling",
        instructions: "",
        description: template.description,
      },
    });
    await tx.agentImport.create({
      data: {
        userId: uid,
        spaceId: home.space,
        botId: home.main_bot,
        source: "template",
        created: { templateOrigin: origin },
      },
    });
  }
  await tx.$executeRaw`INSERT INTO torchling_governance.workflow_coordinators(org,owner_id,space_id,bot,revision,active)
      VALUES(${org},${uid},${home.space},${home.main_bot},1,true) ON CONFLICT DO NOTHING`;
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
  return home.space;
}

/** Only a persisted direct message written by the owner to the active leader can confirm a draft. */
export async function confirmAiCharter(
  db: PrismaClient,
  actor: { userId: string; spaceId: string },
  org: string,
  bot: string,
  thread: string,
  nonce: string,
  draft: string,
) {
  return db.$transaction(async (tx) => {
    const message = await tx.message.findFirst({
      where: {
        threadId: thread,
        clientNonce: nonce,
        role: "user",
        authorUserId: actor.userId,
        thread: {
          botId: bot,
          spaceId: actor.spaceId,
          userId: actor.userId,
          groupId: null,
          externalConversationId: null,
        },
      },
    });
    if (!message) return false;
    const blocks = storedMessageBlocks(message);
    if (
      blocks.length !== 1 ||
      blocks[0]?.kind !== "text" ||
      blocks[0].text.trim() !== `确认组织纲领 ${draft}`
    )
      return false;
    const [approved] = await tx.$queryRaw<{ id: string }[]>`WITH applied AS (
      UPDATE torchling_governance.ai_organizations a SET charter=d.charter,revision=a.revision+1
      FROM torchling_governance.ai_org_changes d,torchling_governance.current_private_coordinators w,public.member m
      WHERE d.id=${draft}::uuid AND d.ai_org=a.id AND d.author=${actor.userId} AND d.base_revision=a.revision
      AND a.paused_at IS NULL AND a.archived_at IS NULL AND d.approved_message IS NULL AND a.org=${org} AND a.owner_id=d.author AND a.space_id=${actor.spaceId}
      AND a.leader=${bot} AND w.org=a.org AND w.owner_id=a.owner_id AND w.space_id=a.space_id AND w.bot=a.leader
      AND m."organizationId"=a.org AND m."userId"=a.owner_id AND d.created_at<=${message.createdAt} RETURNING d.id)
      UPDATE torchling_governance.ai_org_changes d SET approved_at=now(),approved_message=${message.id}
      FROM applied WHERE applied.id=d.id RETURNING d.id`;
    if (approved) return true;
    const [replay] = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 FROM torchling_governance.ai_org_changes WHERE id=${draft}::uuid AND approved_message=${message.id} AND author=${actor.userId}`;
    return !!replay;
  });
}
