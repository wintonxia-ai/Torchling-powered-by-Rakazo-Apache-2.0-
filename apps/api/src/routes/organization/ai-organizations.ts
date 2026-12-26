import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import { RETIRED_ORG_SKILL_PACKS } from "@rakazo/contracts";
import { BOT_TEMPLATES, ClientError } from "@rakazo/core";
import type { AiTeamLifecycle, Pool, PrismaClient } from "@rakazo/db";
import {
  companyPolicyOrg,
  companyWorkspaceOrg,
  createPrivateAiTeam,
  enqueueBotTorchLinkLifecycle,
  personalEvolutionState,
  rebuildEvolution,
  runAsTenant,
} from "@rakazo/db";
import {
  allowedOrgSkillIds,
  append,
  bindScope,
  loadOrgSkills,
  orgSkillCatalog,
} from "@rakazo/db/stage-a";
import { getLogger } from "@rakazo/logging";
import type { Hono } from "hono";
import { z } from "zod";
import { parseJson } from "../../http/http-body.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import { mountOrganizationConfirmation } from "../stage-a/live/org-confirm.js";
import { ensureOrganizationGroup } from "../torchling-groups/index.js";
import { orgSkillRecommendation } from "../torchling-org/public-library/extended-presets.js";
import { checkTemplate, templateRef } from "../torchling-org/template-source.js";

import {
  memberError,
  mountMemberConfirmation,
  proposeMember,
  proposeTeamMember,
  removeMember,
  removeTeamMember,
} from "./ai-team-members.js";

const field = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !s.includes("\0"));
const create = z.strictObject({
  action: z.literal("create"),
  templateRef: templateRef.optional(),
  requestId: z.uuid(),
  kind: z.enum(["evolution", "coding", "custom"]),
  name: field(60),
  charter: field(4000),
  members: z
    .array(z.strictObject({ template: field(20), name: field(80).optional() }))
    .min(1)
    .max(16),
});
const draft = z.strictObject({
  action: z.literal("propose"),
  id: z.uuid(),
  revision: z.int().positive(),
  charter: field(4000),
});
const rename = z.strictObject({
  action: z.literal("rename"),
  id: z.uuid(),
  expectedRevision: z.int().positive().max(2147483646),
  name: z
    .string()
    .trim()
    .min(1)
    .refine((s) => !s.includes("\0") && Array.from(s).length <= 60),
});
const renamed = z.object({
  id: z.uuid(),
  name: z.string(),
  revision: z.int().positive(),
  spaceId: z.string(),
});
const archive = z.strictObject({
  action: z.literal("archive"),
  id: z.uuid(),
  expectedRevision: z.int().positive(),
  expectedMemberRevision: z.int().positive(),
  confirmName: field(120),
});
const archived = z.object({
  archived: z.literal(true),
  evolutionInitState: z.literal("dissolved").optional(),
  teamId: z.uuid(),
  spaceId: z.string(),
  archivedBotIds: z.array(z.string()),
  unlinkedBotIds: z.array(z.string()),
  archivedAt: z.string(),
  disabledWorkflows: z.int(),
  closedTaskStates: z.int(),
});
const preview = z.object({
  teamId: z.uuid(),
  name: z.string(),
  isDefaultEvolution: z.boolean(),
  activeBotCount: z.int().nonnegative(),
  linkedBotCount: z.int().nonnegative(),
  activeWorkflowCount: z.int().nonnegative(),
  openTaskStateCount: z.int().nonnegative(),
  warning: z.string(),
});
const changed = z.object({
  id: z.uuid(),
  spaceId: z.string(),
  revision: z.int().positive(),
  pausedAt: z.iso.datetime({ offset: true }).nullable(),
  evolutionInitState: z.enum(["active", "paused"]).optional(),
});
const pause = z.strictObject({
  action: z.literal("pause"),
  id: z.uuid(),
  expectedRevision: z.int().positive().max(2147483646),
});
const setOrgSkills = z.strictObject({
  action: z.literal("set_org_skills"),
  id: z.uuid(),
  skillIds: z.array(z.string()).max(orgSkillCatalog.length),
  expectedSkillIds: z
    .array(z.string())
    .max(orgSkillCatalog.length + RETIRED_ORG_SKILL_PACKS.length)
    .optional(),
});

async function teamSkills(
  pool: Pool,
  orgId: string,
  userId: string,
  spaceId: string,
  teamId: string,
  change?: z.infer<typeof setOrgSkills> & { sid: string },
) {
  const tx = await pool.connect();
  const scope = {
    orgId,
    userId,
    spaceId,
    botId: teamId,
    threadId: teamId,
    channel: "native" as const,
  };
  const deny = () =>
    new ClientError(
      "FORBIDDEN",
      "仅组织所有者可在当前组织空间为至少两位在岗助手配置可用的组织技能。",
    );
  try {
    await tx.query("BEGIN");
    await bindScope(tx, scope);
    if (change) {
      const locked = await tx.query(
        `SELECT a.id FROM torchling_governance.ai_organizations a
       JOIN torchling_governance.gov_employee($1) e ON e.org_id=a.org AND e.user_id=a.owner_id AND e.scope_id=a.space_id
       WHERE a.org=$2 AND a.owner_id=$3 AND a.space_id=$4 AND a.id=$5::uuid FOR UPDATE OF a`,
        [change.sid, orgId, userId, spaceId, teamId],
      );
      if (!locked.rowCount) throw deny();
    }
    const team = await loadOrgSkills(tx, scope, teamId);
    const available = team ? allowedOrgSkillIds(team.kind) : [];
    let ids = team?.ids ?? [];
    if (change) {
      const requested = new Set(change.skillIds);
      if (
        !team ||
        requested.size !== change.skillIds.length ||
        change.skillIds.some((id) => !available.includes(id))
      )
        throw deny();
      // Older clients may still include retired packs in their read snapshot.
      const expected = change.expectedSkillIds?.filter(
        (id) => !RETIRED_ORG_SKILL_PACKS.some((pack) => pack.id === id),
      );
      if (expected && (ids.length !== expected.length || ids.some((id) => !expected.includes(id))))
        throw new ClientError("CONFLICT", "组织技能已变化，请刷新后重试。");
      const operation = randomUUID();
      let part = 0;
      const previous = new Set([...ids, ...team.retired.map((item) => item.id)]);
      for (const item of [...orgSkillCatalog, ...team.retired]) {
        const enabled = requested.has(item.id);
        if (enabled === previous.has(item.id)) continue;
        await append(
          tx,
          scope,
          "org-skills:" + teamId,
          operation,
          "org-skill",
          { id: item.id, rev: item.revision, digest: item.version },
          JSON.stringify({ state: enabled ? "enabled" : "disabled" }),
          part++,
        );
      }
      ids = available.filter((id) => requested.has(id));
    }
    await tx.query("COMMIT");
    return {
      orgSkillIds: ids,
      availableOrgSkillIds: available,
      orgSkillRecommendation: orgSkillRecommendation(team?.template),
    };
  } catch (err) {
    await tx.query("ROLLBACK");
    throw err;
  } finally {
    tx.release();
  }
}

const commands = z.discriminatedUnion("action", [
  setOrgSkills,
  create,
  draft,
  proposeMember,
  removeMember,
  rename,
  archive,
  pause,
  pause.extend({ action: z.literal("resume") }),
  z.strictObject({ action: z.literal("archive_preview"), id: z.uuid() }),
  z.strictObject({ action: z.literal("rebuild_evolution"), requestId: z.uuid() }),
]);
type Team = AiTeamLifecycle & {
  isDefault: boolean;
  id: string;
  name: string;
  space: string;
  leader: string;
  charter: string;
  kind: string;
  revision: number;
  memberRevision: number;
  canManageMembers?: boolean;
  orgSkillIds?: string[];
  availableOrgSkillIds?: string[];
  orgSkillRecommendation?: string;
  candidates?: { id: string; name: string }[];
  members: {
    id: string;
    name: string;
    template: string;
    applications: string[];
    membershipKind: "native" | "external_link";
    isLead: boolean;
    isPersonalMain: boolean;
    hasActivePublicOrProjectPost: boolean;
    canRemoveOrArchive: boolean;
  }[];
  retrospective?: {
    workflow: string;
    node: string;
    reason: string;
    failures: number;
    lastFailure: string;
    laterCompletions: number;
  }[];
  pending: { id: string; charter: string } | null;
};

export function mountAiOrganizations(
  app: Hono,
  db: PrismaClient,
  origin: string,
  sessionFor: (r: Request) => Promise<{ actor: Actor; sessionId: string } | null>,
  groupPool?: Pool,
) {
  const company = companyWorkspaceOrg();
  if (!company) return;
  const path = "/api/v1/torchling/ai-organizations";
  mountMemberConfirmation(app, db, origin, sessionFor);
  mountOrganizationConfirmation(app, db, origin, sessionFor);
  app.use(path, requestBodyLimit(32000));
  app.on(["GET", "POST"], path, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "请先登录" }, 401);
    const { actor } = session;
    const writing = c.req.method === "POST";
    if (
      writing &&
      (c.req.header("origin") !== origin ||
        c.req.header("content-type")?.split(";")[0] !== "application/json")
    )
      return c.json({ error: "请求来源无效" }, 403);
    const body = writing ? parseJson(await c.req.text()) : null;
    const parsed = writing ? commands.safeParse(body) : null;
    if (
      parsed &&
      !parsed.success &&
      body &&
      typeof body === "object" &&
      "action" in body &&
      body.action === "set_org_skills"
    )
      return c.json({ error: "组织技能或组织标识无效。" }, 403);
    if (parsed && !parsed.success) return c.json({ error: "请检查组织名称、纲领和成员" }, 400);
    const op = parsed?.data;
    try {
      if (op?.action === "set_org_skills") {
        if (!groupPool || c.req.header("x-rakazo-space-id") !== actor.spaceId)
          throw new ClientError("FORBIDDEN", "请在目标组织空间内操作。");
        return c.json({
          id: op.id,
          ...(await teamSkills(groupPool, company, actor.userId, actor.spaceId, op.id, {
            ...op,
            sid: session.sessionId,
          })),
        });
      }
      const result = await db.$transaction(async (tx) => {
        if (
          op &&
          (op.action === "archive" ||
            op.action === "rename" ||
            op.action === "pause" ||
            op.action === "resume" ||
            op.action === "archive_preview" ||
            op.action === "rebuild_evolution")
        ) {
          const org = companyWorkspaceOrg();
          if (!org || c.req.header("x-rakazo-space-id") !== actor.spaceId)
            throw new ClientError("FORBIDDEN", "请在目标组织空间内操作");
          if (op.action === "rebuild_evolution")
            return rebuildEvolution(
              tx,
              org,
              actor.userId,
              actor.spaceId,
              session.sessionId,
              op.requestId,
            );
          if (op.action === "pause" || op.action === "resume" || op.action === "archive_preview") {
            const [row] = await tx.$queryRaw<
              { value: unknown }[]
            >`SELECT torchling_governance.ai_org_lifecycle(
              ${org},${session.sessionId},${op.id}::uuid,${op.action},${op.action === "archive_preview" ? null : op.expectedRevision}::int) AS value`;
            const error = z.object({ code: z.string() }).safeParse(row?.value);
            if (error.success) {
              if (error.data.code === "CONFLICT")
                throw new ClientError("CONFLICT", "组织状态已变化，请刷新后重试");
              throw new ClientError("FORBIDDEN", "仅组织所有者可在目标组织空间内操作");
            }
            if (op.action === "archive_preview") {
              const result = preview.parse(row?.value);
              if (result.teamId !== op.id) throw new ClientError("FORBIDDEN", "组织不一致");
              return result;
            }
            const { spaceId, ...result } = changed.parse(row?.value);
            if (spaceId !== actor.spaceId || result.id !== op.id)
              throw new ClientError("FORBIDDEN", "组织空间不一致");
            return {
              ...result,
              pausedAt: result.pausedAt && new Date(result.pausedAt).toISOString(),
            };
          }
          if (op.action === "rename") {
            const [row] = await tx.$queryRaw<
              { value: unknown }[]
            >`SELECT torchling_governance.rename_ai_organization(${org},${session.sessionId},${op.id}::uuid,${op.expectedRevision}::int,${op.name}) AS value`;
            const error = z.object({ code: z.string() }).safeParse(row?.value);
            if (error.success) {
              if (error.data.code === "CONFLICT")
                throw new ClientError("CONFLICT", "组织状态已变化，请刷新后重试");
              if (error.data.code === "INVALID_NAME")
                throw new ClientError("BAD_REQUEST", "请输入 1 至 60 个字符的组织名称");
              throw new ClientError("FORBIDDEN", "仅组织所有者可修改名称");
            }
            const updated = renamed.parse(row?.value);
            if (updated.id !== op.id || updated.spaceId !== actor.spaceId)
              throw new ClientError("FORBIDDEN", "组织空间不一致");
            return updated;
          }
          const [row] = await tx.$queryRaw<
            { value: unknown }[]
          >`SELECT torchling_governance.archive_ai_organization(${org},${session.sessionId},${op.id}::uuid,${op.expectedRevision}::int,${op.expectedMemberRevision}::int,${op.confirmName}) AS value`;
          const code = z.object({ code: z.string() }).safeParse(row?.value);
          if (code.success) {
            switch (code.data.code) {
              case "NAME_MISMATCH":
                throw new ClientError("BAD_REQUEST", "请输入与组织名称完全一致的确认文本");
              case "ACTIVE_RUNS_EXIST":
                throw new ClientError(
                  "CONFLICT",
                  "该组织仍有运行中的会话，请等待结束或停止后再归档",
                );
              case "ALREADY_ARCHIVED":
              case "CONFLICT":
                throw new ClientError("CONFLICT", "组织状态已变化，请刷新后重试");
              default:
                throw new ClientError("FORBIDDEN", "仅组织所有者可在目标组织空间内归档");
            }
          }
          const result = archived.parse(row?.value);
          if (result.spaceId !== actor.spaceId || result.teamId !== op.id)
            throw new ClientError("FORBIDDEN", "组织空间不一致");
          for (const botId of result.archivedBotIds)
            await enqueueBotTorchLinkLifecycle(tx, {
              orgId: org,
              userId: actor.userId,
              spaceId: result.spaceId,
              botId,
              action: "archive",
            });
          return result;
        }
        const org = await companyPolicyOrg(tx, actor);
        const uid = actor.userId;
        if (!org) throw new ClientError("FORBIDDEN", "当前账号无法管理私人组织");
        if (
          op?.action === "create" &&
          op.templateRef?.kind === "platform" &&
          process.env.TORCHLING_PUBLIC_LIBRARY_READ !== "0"
        )
          throw new ClientError("CONFLICT", "请重新选择新版组织蓝图。");
        if (
          op?.action === "proposeMember" &&
          op.templateRef?.kind === "platform" &&
          /^J/.test(op.templateRef.id)
        )
          throw new ClientError("CONFLICT", "请核对岗位六栏后提交岗位提案。");
        if (op?.action === "create" || op?.action === "proposeMember")
          await checkTemplate(
            tx,
            op.templateRef,
            op.action === "create" ? "ai-org-templates" : "role-templates",
            { org, sid: session.sessionId },
          );
        if (op?.action === "create")
          return { id: await createPrivateAiTeam(tx, org, uid, op, false, session.sessionId) };
        if (op?.action === "removeMember") return removeTeamMember(tx, session, op);
        if (op?.action === "proposeMember") return proposeTeamMember(tx, session, op);
        if (op?.action === "propose") {
          const [change] = await tx.$queryRaw<
            { id: string }[]
          >`INSERT INTO torchling_governance.ai_org_changes(ai_org,author,base_revision,charter)
            SELECT id,owner_id,revision,${op.charter} FROM torchling_governance.ai_organizations
            WHERE id=${op.id}::uuid AND org=${org} AND owner_id=${uid} AND revision=${op.revision}
              AND archived_at IS NULL AND paused_at IS NULL AND service_scope='internal'
              AND EXISTS(SELECT FROM public.space_members sm JOIN public.spaces s ON s.id=sm."spaceId"
                WHERE sm."organizationId"=ai_organizations.org AND sm."userId"=ai_organizations.owner_id AND sm.role='owner'
                AND s.id=ai_organizations.space_id AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL)
              AND NOT EXISTS(SELECT FROM public.space_members other WHERE other."spaceId"=ai_organizations.space_id
                AND other."userId"<>ai_organizations.owner_id) RETURNING id`;
          if (!change) throw new ClientError("CONFLICT", "组织状态已更新，请刷新后重试");
          return change;
        }
        const items = await tx.$queryRaw<
          Team[]
        >`SELECT a.id,a.name,a.paused_at AS "pausedAt",a.is_default AS "isDefault",a.space_id AS space,a.leader,a.charter,a.kind,a.revision,a.member_revision AS "memberRevision",
          (SELECT coalesce(jsonb_agg(jsonb_build_object(
              'workflow',x.workflow,'node',x.title,'reason',x.issue,'failures',x.failures,
              'lastFailure',x.last_failure,'laterCompletions',x.later_completions
            ) ORDER BY x.last_failure DESC),'[]'::jsonb) FROM (
              SELECT DISTINCT ON (h.last_failure,h.draft_id,h.node)
                coalesce(r.definition->>'name','未命名工作流') AS workflow,
                coalesce(n.elem->>'name','未命名节点') AS title,
                h.failures,h.last_failure,h.draft_id,h.node,
                CASE WHEN w.reason LIKE '交付表格%金额%不符%' THEN '金额校验未通过'
                  WHEN w.reason LIKE '指定的自训技能不可用%' THEN '技能或岗位授权不匹配'
                  ELSE '节点执行未通过' END AS issue,
                (SELECT count(*) FROM torchling_governance.workflow_instances ni
                  JOIN torchling_governance.workflow_node_runs nw ON nw.instance=ni.id
                  WHERE ni.org=a.org AND ni.owner_id=a.owner_id AND ni.space_id=a.space_id
                    AND ni.draft_id=h.draft_id AND nw.node=h.node AND nw.state='completed'
                    AND nw.updated_at>h.last_failure) AS later_completions
              FROM (
                SELECT i.draft_id,f.node,count(DISTINCT i.id) AS failures,max(f.updated_at) AS last_failure,
                  (array_agg(i.id ORDER BY f.updated_at DESC,i.id))[1] AS last_id
                FROM torchling_governance.workflow_instances i
                JOIN torchling_governance.workflow_node_runs f ON f.instance=i.id
                WHERE i.org=a.org AND i.owner_id=a.owner_id AND i.space_id=a.space_id
                  AND f.state='failed' AND f.updated_at>=now()-interval '30 days'
                GROUP BY i.draft_id,f.node ORDER BY last_failure DESC,i.draft_id,f.node LIMIT 5
              ) h
              JOIN torchling_governance.workflow_instances wi ON wi.id=h.last_id
              JOIN torchling_governance.workflow_node_runs w ON w.instance=h.last_id AND w.node=h.node
              JOIN torchling_governance.workflow_releases r ON r.org=wi.org AND r.owner_id=wi.owner_id
                AND r.space_id=wi.space_id AND r.draft_id=wi.draft_id AND r.revision=wi.revision
              LEFT JOIN LATERAL jsonb_array_elements(r.definition->'nodes') n(elem) ON n.elem->>'id'=h.node::text
              ORDER BY h.last_failure DESC,h.draft_id,h.node
            ) x) AS retrospective,
          '[]'::jsonb AS members,
          (SELECT jsonb_build_object('id',d.id,'charter',d.charter) FROM torchling_governance.ai_org_changes d
           WHERE d.ai_org=a.id AND d.author=${uid} AND d.base_revision=a.revision AND d.approved_at IS NULL ORDER BY d.created_at DESC LIMIT 1) AS pending
          FROM torchling_governance.ai_organizations a JOIN public.spaces s ON s.id=a.space_id AND s."deletingAt" IS NULL AND s."pausedAt" IS NULL
          WHERE a.org=${org} AND a.owner_id=${uid} AND a.archived_at IS NULL AND a.service_scope='internal'
            AND s."organizationId"=a.org AND EXISTS(SELECT FROM public.space_members own
              WHERE own."organizationId"=a.org AND own."spaceId"=a.space_id AND own."userId"=a.owner_id AND own.role='owner')
            AND NOT EXISTS(SELECT FROM public.space_members other WHERE other."spaceId"=a.space_id AND other."userId"<>a.owner_id)
          ORDER BY a.is_default DESC,a.created_at`;
        const [capability] = await tx.$queryRaw<
          { allowed: boolean }[]
        >`SELECT EXISTS(SELECT FROM torchling_governance.gov_employee(${session.sessionId}) e
            JOIN torchling_governance.personal_workspaces h ON h.org=e.org_id AND h.uid=e.user_id
            WHERE e.org_id=${org} AND e.user_id=${uid}) AS allowed`;
        return {
          evolutionInitState: await personalEvolutionState(tx, org, uid),
          canCreatePrivateTeam: capability?.allowed === true,
          items,
          templates: BOT_TEMPLATES.filter((t) => t.profile && t.id !== "BOT-001").map((t) => ({
            id: t.id,
            name: t.name,
            role: t.profile!.role.name,
            skills: t.profile!.recommendedSkills.map((s) => s.name),
            workflow: t.profile!.workflow,
          })),
        };
      });
      if (groupPool && (op?.action === "create" || op?.action === "rebuild_evolution")) {
        const teamId = "teamId" in result ? result.teamId : "id" in result ? result.id : undefined;
        if (typeof teamId === "string") {
          try {
            // Rebuild returns the committed space. Resolve it for creation, including on replay.
            const team =
              op.action === "rebuild_evolution" && "spaceId" in result
                ? result
                : (
                    await runAsTenant(
                      actor,
                      () => db.$queryRaw<
                        { spaceId: string }[]
                      >`SELECT space_id AS "spaceId" FROM torchling_governance.ai_organizations
             WHERE id=${teamId}::uuid AND org=${company} AND owner_id=${actor.userId}
              AND request_id=${op.requestId}::uuid AND service_scope='internal'
              AND archived_at IS NULL AND paused_at IS NULL`,
                    )
                  )[0];
            if (!team || typeof team.spaceId !== "string") throw new Error("Team unavailable");
            await ensureOrganizationGroup(
              groupPool,
              db,
              { org: company, spaceId: team.spaceId, userId: actor.userId },
              teamId,
            );
          } catch (error) {
            getLogger().warn("ai_organization.default_group_failed", {
              teamId,
              reason: error instanceof Error ? error.name : "unknown",
            });
          }
        }
      }
      if ("items" in result && result.items) {
        for (const team of result.items) {
          const [access] = await runAsTenant(
            { userId: actor.userId, spaceId: team.space },
            () =>
              db.$queryRaw<
                { allowed: boolean; candidates: { id: string; name: string }[] }[]
              >`WITH permission AS MATERIALIZED (
                SELECT (torchling_governance.team_members(${session.sessionId},${team.id}::uuid,'capability','{}'::jsonb)
                  ->'canManageMembers') IS NOT DISTINCT FROM 'true'::jsonb AS allowed
              )
              SELECT allowed,CASE WHEN allowed THEN (
              SELECT coalesce(jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) ORDER BY b.name,b.id),'[]'::jsonb)
              FROM public.bots b
            JOIN public.threads t ON t."botId"=b.id AND t."userId"=b."userId" AND t."spaceId"=b."spaceId"
            JOIN torchling_governance.ai_organizations a ON a.space_id=b."spaceId" AND a.owner_id=b."userId"
            WHERE a.id=${team.id}::uuid AND a.org=${companyWorkspaceOrg()} AND a.owner_id=${actor.userId} AND a.space_id=${team.space}
              AND t."groupId" IS NULL AND t."externalConversationId" IS NULL AND b."archivedAt" IS NULL
              AND torchling_governance.workspace_private_bot(a.org,a.owner_id,a.space_id,b.id)
              AND NOT EXISTS(SELECT FROM torchling_governance.ai_org_members mm WHERE mm.bot=b.id)
              AND NOT EXISTS(SELECT FROM torchling_governance.representative_posts p WHERE p.bot=b.id)
              AND EXISTS(SELECT FROM public.agent_imports i WHERE i."botId"=b.id AND i."spaceId"=a.space_id AND i."userId"=a.owner_id AND i.source='template')
              ) ELSE '[]'::jsonb END AS candidates FROM permission`,
          );
          if (groupPool)
            Object.assign(
              team,
              await teamSkills(groupPool, company, actor.userId, team.space, team.id),
            );
          team.canManageMembers = access?.allowed === true;
          team.candidates = team.canManageMembers ? (access?.candidates ?? []) : [];
          team.members = await runAsTenant(
            { userId: actor.userId, spaceId: team.space },
            () =>
              db.$queryRaw<
                Team["members"]
              >`SELECT * FROM torchling_governance.org_member_directory(${session.sessionId},${team.id}::uuid)`,
          );
        }
      }
      return c.json(result);
    } catch (e) {
      return memberError(c, e);
    }
  });
}
