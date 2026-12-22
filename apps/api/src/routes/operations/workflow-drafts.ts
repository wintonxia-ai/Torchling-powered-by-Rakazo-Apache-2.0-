import {
  engineeringGrantIssue,
  engineeringTrialConfig,
  engineeringTrialProfiles,
} from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { DraftSaveSchema, launchIssues } from "@rakazo/contracts";
import { readOnlyNode } from "@rakazo/contracts/public-ledger";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  availableWorkflowSkills,
  companyPolicyOrg,
  effectiveTaskRoles,
  requestTeamWorkflow,
  startPrivateWorkflow,
  workflowSkillIssues,
} from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { parseJson } from "../../http/http-body.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";

export function mountWorkflowDrafts(
  app: Hono,
  prisma: PrismaClient,
  origin: string,
  getSession: (request: Request) => Promise<{ actor: Actor } | null>,
) {
  const route = "/api/v1/torchling/workflow-drafts";
  app.use(route, requestBodyLimit(1024 * 1024));
  app.on(["GET", "POST"], route, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const session = await getSession(c.req.raw);
    if (!session) return c.json({ error: "请先登录" }, 401);
    const { actor } = session;
    let org: string | null;
    try {
      org = await companyPolicyOrg(prisma, actor);
    } catch (error) {
      if (error instanceof ClientError && error.kind === "FORBIDDEN")
        return c.json({ error: "无权访问此空间" }, 403);
      throw error;
    }
    if (!org) return c.json({ error: "企业空间不可用" }, 403);
    if (c.req.method === "GET") {
      if (c.req.query("gateway") === "1") {
        const profiles = engineeringTrialProfiles().filter(
          (cfg) => cfg.organization_id === org && cfg.user === actor.userId,
        );
        const controllers = await prisma.$queryRaw<
          { bot: string; name: string }[]
        >`SELECT bot,bot_name AS name FROM torchling_governance.workflow_node_engineering_roles WHERE org=${org} AND uid=${actor.userId} AND home=${actor.spaceId} AND role_key='private/ROLE-015' ORDER BY bot`;
        const notices: string[] = [],
          blocked = new Set<string>();
        for (const c of controllers) {
          const cfg = profiles.find(
            (p) => p.bot_id === c.bot && p.task_kind === "add-boundary-test",
          );
          const issue = cfg
            ? await engineeringGrantIssue(cfg)
            : "尚未配置此控制员专属的 Gateway 工程连接，不能使用其他 Bot 的授权。";
          if (issue) {
            blocked.add(c.bot);
            notices.push(c.name + " · " + issue);
          }
        }
        const groups = await Promise.all(
          profiles.map(async (cfg) => {
            const options =
              (await prisma.$queryRaw`SELECT bot, bot_name AS name, role_key AS "roleId", role_name AS role,
          COALESCE(array_to_string(v.deliverables,chr(10)),'变更、测试报告和提交记录') AS output, ''::text AS criteria
          FROM torchling_governance.workflow_node_engineering_roles r
          LEFT JOIN torchling_governance.published_positions v ON role_key='position/'||v.id::text WHERE org=${org} AND uid=${actor.userId}
          AND home=${actor.spaceId} AND bot=${cfg.bot_id} AND ${"gateway:" + cfg.task_kind}=ANY(task_capabilities) ORDER BY role_name`) as {
                bot: string;
                name: string;
                roleId: string;
                role: string;
                output: string;
                criteria: string;
              }[];
            return options
              .filter((o) => o.roleId !== "private/ROLE-015" || !blocked.has(o.bot))
              .map((option) => ({
                ...option,
                kind: cfg.task_kind,
                target: {
                  project: cfg.project_id,
                  repository: cfg.repository_ref,
                  branch: cfg.branch,
                },
              }));
          }),
        );
        return c.json({ options: groups.flat(), notices });
      }
      const botId = c.req.query("bot");
      if (botId !== undefined) {
        if (!botId || botId.length > 180) return c.json({ error: "Bot 编号无效" }, 400);
        const roles = await effectiveTaskRoles(prisma, org, { ...actor, botId });
        const methods = await availableWorkflowSkills(
          prisma,
          org,
          actor,
          botId,
          roles.map((r) => r.key),
        );
        return c.json({
          roles: roles.map(({ id, name, output, criteria, key }) => ({
            id,
            name,
            output,
            criteria,
            methods: methods
              .filter((m) => m.role === key && !/[\r\n]/.test(m.name))
              .map(({ name, digest }) => ({ name, digest })),
          })),
        });
      }
      const id = c.req.query("id");
      if (c.req.query("published") === "1") {
        const versions =
          await prisma.$queryRaw`SELECT draft_id::text AS id,revision,definition->>'name' AS name FROM torchling_governance.workflow_releases WHERE org=${org} AND owner_id=${actor.userId} AND space_id=${actor.spaceId} ORDER BY published_at DESC LIMIT 100`;
        return c.json({ versions });
      }
      if (id && c.req.query("release") !== undefined) {
        const revision = z.coerce.number().int().positive().safeParse(c.req.query("release"));
        if (!z.uuid().safeParse(id).success || !revision.success)
          return c.json({ error: "版本编号无效" }, 400);
        const [row] = await prisma.$queryRaw<
          { definition: unknown }[]
        >`SELECT definition FROM torchling_governance.workflow_releases WHERE org=${org} AND owner_id=${actor.userId} AND space_id=${actor.spaceId} AND draft_id=${id}::uuid AND revision=${revision.data}::int`;
        return row ? c.json(row) : c.json({ error: "找不到此版本" }, 404);
      }
      if (id !== undefined && c.req.query("versions") === "1") {
        if (!z.uuid().safeParse(id).success) return c.json({ error: "草稿编号无效" }, 400);
        const versions = await prisma.$queryRaw<
          { revision: number; at: Date }[]
        >`SELECT revision,published_at AS at FROM torchling_governance.workflow_releases WHERE org=${org} AND owner_id=${actor.userId} AND space_id=${actor.spaceId} AND draft_id=${id}::uuid ORDER BY revision DESC`;
        return c.json({ versions });
      }
      if (id !== undefined) {
        if (!z.uuid().safeParse(id).success) return c.json({ error: "草稿编号无效" }, 400);
        const [row] = await prisma.$queryRaw<
          { revision: number; definition: unknown }[]
        >`SELECT revision,definition FROM torchling_governance.workflow_draft_revisions
          WHERE (space_id=${actor.spaceId} OR (space_id IS NULL AND EXISTS(SELECT 1 FROM torchling_governance.personal_workspaces WHERE org=${org} AND uid=${actor.userId} AND space=${actor.spaceId}))) AND org=${org} AND owner_id=${actor.userId} AND draft_id=${id}::uuid ORDER BY revision DESC LIMIT 1`;
        return row ? c.json(row) : c.json({ error: "找不到该草稿" }, 404);
      }
      const items =
        await prisma.$queryRaw`SELECT * FROM (SELECT DISTINCT ON (draft_id) draft_id::text AS id,definition->>'name' AS name,
        definition->>'category' AS category,revision,updated_at AS "updatedAt" FROM torchling_governance.workflow_draft_revisions
        WHERE (space_id=${actor.spaceId} OR (space_id IS NULL AND EXISTS(SELECT 1 FROM torchling_governance.personal_workspaces WHERE org=${org} AND uid=${actor.userId} AND space=${actor.spaceId}))) AND org=${org} AND owner_id=${actor.userId} ORDER BY draft_id,revision DESC) latest ORDER BY "updatedAt" DESC`;
      return c.json({ items });
    }
    if (c.req.header("origin") !== origin) return c.json({ error: "来源无效" }, 403);
    if (c.req.header("content-type")?.split(";")[0] !== "application/json")
      return c.json({ error: "需要 JSON 请求" }, 415);
    const parsed = DraftSaveSchema.safeParse(parseJson(await c.req.text()));
    if (!parsed.success) return c.json({ error: "请检查草稿名称、字段长度和节点数量" }, 400);
    const { id, revision, definition } = parsed.data;
    const [source] = await prisma.$queryRaw<
      { blocked: boolean }[]
    >`SELECT torchling_governance.public_workflow_node(${org},${JSON.stringify(definition.nodes)}::jsonb) AS blocked`;
    if (source?.blocked) return c.json({ error: readOnlyNode }, 403);
    const issues = launchIssues(definition);
    const seen = new Map<string, Awaited<ReturnType<typeof effectiveTaskRoles>>>();
    for (const node of definition.nodes) {
      if (node.kind === "ENGINEERING_TASK") {
        const cfg = engineeringTrialConfig(node.gatewayKind),
          target = node.gatewayTarget;
        const [role] = await prisma.$queryRaw<
          { name: string }[]
        >`SELECT role_name AS name FROM torchling_governance.workflow_node_engineering_roles
          WHERE org=${org} AND uid=${actor.userId} AND home=${actor.spaceId} AND bot=${node.botId} AND role_key=${node.assignmentRoleId ?? ""} AND ${"gateway:" + (node.gatewayKind ?? "fix-readme-bom")}=ANY(task_capabilities)`;
        if (
          !role ||
          !target ||
          !cfg ||
          cfg.task_kind !== (node.gatewayKind ?? "fix-readme-bom") ||
          cfg.organization_id !== org ||
          cfg.user !== actor.userId ||
          cfg.bot_id !== node.botId ||
          cfg.project_id !== target.project ||
          cfg.repository_ref !== target.repository ||
          cfg.branch !== target.branch
        )
          issues.push("工程节点缺少有效任职或目标授权");
        else if (await engineeringGrantIssue(cfg))
          issues.push("工程 Bot 的 Gateway 长期授权未通过核验");
        else node.role = role.name;
      }
      if (node.kind !== "BOT_TASK" || !node.botId || !node.assignmentRoleId) continue;
      let roles = seen.get(node.botId);
      if (!roles) {
        roles = await effectiveTaskRoles(prisma, org, { ...actor, botId: node.botId });
        seen.set(node.botId, roles);
      }
      const role = roles.find((r) => r.id === node.assignmentRoleId);
      if (role) node.role = role.name;
      else issues.push((node.name || "Bot 任务") + "的岗位已失效，请重新选择任职");
    }
    const mode =
      c.req.query("validate") === "1"
        ? "preview"
        : c.req.query("publish") === "1"
          ? "verify"
          : "save";
    issues.push(...(await workflowSkillIssues(prisma, org, actor, definition, mode)));
    const review = await startPrivateWorkflow.intent.checkEntry({
      kind: "workflow",
      trigger: revision > 0 && mode === "save" ? "08" : "05",
      phase: mode === "verify" ? "confirm" : "preview",
      org,
      actor: actor.userId,
      space: actor.spaceId,
      version: String(mode === "save" ? revision + 1 : revision),
      data: parsed.data,
    });
    if (mode === "preview") return c.json({ issues, status: review?.status });
    if (c.req.query("publish") === "1") {
      if (issues.length) return c.json({ error: "请先处理流程校验问题", issues }, 422);
      try {
        const pending = await prisma.$transaction((tx) =>
          requestTeamWorkflow(tx, org, actor, {
            action: "publish",
            draft: id,
            revision,
            definition,
          }),
        );
        if (pending) return c.json(pending, 409);
      } catch (e) {
        if (e instanceof ClientError)
          return c.json({ error: e.message }, e.kind === "FORBIDDEN" ? 403 : 409);
        throw e;
      }
      // Publish only the saved head. Repeated confirmation of that revision is idempotent.
      const [row] = await prisma.$queryRaw<
        { revision: number }[]
      >`INSERT INTO torchling_governance.workflow_releases(org,owner_id,draft_id,revision,space_id,definition) SELECT d.org,d.owner_id,d.draft_id,d.revision,${actor.spaceId},d.definition FROM torchling_governance.workflow_draft_revisions d WHERE (d.space_id=${actor.spaceId} OR (d.space_id IS NULL AND EXISTS(SELECT 1 FROM torchling_governance.personal_workspaces WHERE org=${org} AND uid=${actor.userId} AND space=${actor.spaceId}))) AND d.org=${org} AND d.owner_id=${actor.userId} AND d.draft_id=${id}::uuid AND d.revision=${revision}::integer AND d.definition=${JSON.stringify(definition)}::jsonb AND d.revision=(SELECT max(h.revision) FROM torchling_governance.workflow_draft_revisions h WHERE (h.org,h.owner_id,h.draft_id)=(d.org,d.owner_id,d.draft_id)) ON CONFLICT DO NOTHING RETURNING revision`;
      if (!row) {
        const [same] = await prisma.$queryRaw<
          { revision: number }[]
        >`SELECT revision FROM torchling_governance.workflow_releases WHERE org=${org} AND owner_id=${actor.userId} AND space_id=${actor.spaceId} AND draft_id=${id}::uuid AND revision=${revision}::integer AND definition=${JSON.stringify(definition)}::jsonb`;
        if (!same) return c.json({ error: "草稿已变更，请重新保存后发布" }, 409);
      }
      return c.json({ revision, published: true });
    }
    // The unique key arbitrates concurrent inserts even when both readers see the same head.
    const count =
      await prisma.$executeRaw`INSERT INTO torchling_governance.workflow_draft_revisions (space_id,org,owner_id,draft_id,revision,definition)
      SELECT ${actor.spaceId},${org},${actor.userId},${id}::uuid,${revision + 1}::integer,${JSON.stringify(definition)}::jsonb
      WHERE ${revision}::integer = (SELECT COALESCE(MAX(revision),0) FROM torchling_governance.workflow_draft_revisions
        WHERE (space_id=${actor.spaceId} OR (space_id IS NULL AND EXISTS(SELECT 1 FROM torchling_governance.personal_workspaces WHERE org=${org} AND uid=${actor.userId} AND space=${actor.spaceId}))) AND org=${org} AND owner_id=${actor.userId} AND draft_id=${id}::uuid)
      ON CONFLICT DO NOTHING`;
    if (!count)
      return c.json({ error: "草稿已有新修订。可读取最新版，或将当前修改另存为副本。" }, 409);
    return c.json({ revision: revision + 1, issues, definition });
  });
}
