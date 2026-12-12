import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import { BotTemplateOriginSchema, RoleTemplateDefinitionSchema } from "@rakazo/contracts";
import { botTemplateOrigin, ClientError, findBotTemplate } from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { companyPolicyOrg, companyWorkspaceOrg } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import catalog from "../../../../yansheng/governance/role-templates.v1.json" with { type: "json" };
import { permitsPrivateAppointment } from "../bots/private-role-scope.js";
import { requestBodyLimit } from "../http/request-body-limit.js";

const path = "/api/v1/torchling/positions";
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !s.includes("\0"));
const write = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("assign"),
    bot: text(180),
    roles: z.array(text(80)).max(100),
    revision: z.number().int().nonnegative().max(2147483646),
  }),
  z.strictObject({
    action: z.literal("propose"),
    bot: text(180),
    name: text(80),
    duties: text(1500),
    definition: RoleTemplateDefinitionSchema,
  }),
  z.strictObject({ action: z.literal("decide"), id: z.uuid(), publish: z.boolean() }),
]);
type Proposal = {
  id: string;
  name: string;
  duties: string;
  definition: z.infer<typeof RoleTemplateDefinitionSchema> | null;
  status: "pending" | "published" | "declined";
};
type Source = { private: boolean; main: boolean };
const builtin = catalog.roles.filter((role) => permitsPrivateAppointment(role.id)).map((r) => ({
  id: r.id,
  name: r.name,
  duties: r.responsibilities.join("；"),
}));
function roleNameKey(name: string) {
  return name.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}
const builtinNames = new Set(catalog.roles.map(role => roleNameKey(role.name)));

// All published templates appear in the same picker. Serialize the name
// check with publication, including requests queued by older clients.
async function assertRoleNameAvailable(
  tx: Prisma.TransactionClient, org: string, name: string, applicant?: string,
) {
  const key = roleNameKey(name);
  if (builtinNames.has(key))
    throw new ClientError("CONFLICT", "已有同名内置岗位，请使用现有模板或换一个名称");
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["role-template", org, key])}, 0))`;
  // Never disclose another member's pending submissions.
  const rows = await tx.$queryRaw<Pick<Proposal, "name" | "status">[]>`
    SELECT name,status FROM torchling_governance.bot_role_proposals
    WHERE org=${org} AND (status='published' OR (status='pending' AND applicant=${applicant ?? null}::text))`;
  for (const row of rows) {
    if (roleNameKey(row.name) !== key) continue;
    throw new ClientError("CONFLICT", row.status === "published"
      ? "同名岗位模板已发布，请使用现有模板或换一个名称"
      : "你已有同名申请待处理，请勿重复提交");
  }
}

export function mountPrivatePositions(
  app: Hono,
  prisma: PrismaClient,
  origin: string,
  sessionFor: (request: Request) => Promise<{ actor: Actor } | null>,
) {
  if (!companyWorkspaceOrg()) return;
  app.use(path, requestBodyLimit(200_000));
  app.on(["GET", "POST"], path, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "请先登录炬灵" }, 401);
    let command: z.infer<typeof write> | undefined;
    if (c.req.method === "POST") {
      if (c.req.header("origin") !== origin) return c.json({ error: "来源无效" }, 403);
      if (c.req.header("content-type")?.split(";")[0] !== "application/json")
        return c.json({ error: "需要 JSON 请求" }, 415);
      const parsed = write.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: "请检查提交内容" }, 400);
      command = parsed.data;
    }
    const actor = session.actor;
    try {
      const result = await prisma.$transaction(async (tx) => {
        const org = await companyPolicyOrg(tx, actor, command?.action === "decide");
        if (!org) throw new ClientError("NOT_FOUND", "企业空间不可用");
        const uid = actor.userId;
        if (command?.action === "decide") {
          const state = command.publish ? "published" : "declined";
          if (command.publish) {
            const [row] = await tx.$queryRaw<Pick<Proposal, "definition" | "name">[]>`SELECT definition,name FROM torchling_governance.bot_role_proposals WHERE org=${org} AND id=${command.id}::uuid AND status='pending' FOR UPDATE`;
            if (row && !RoleTemplateDefinitionSchema.safeParse(row.definition).success)
              throw new ClientError("BAD_REQUEST", "旧申请缺少完整岗位定义，请退回后重新提交");
            if (row) await assertRoleNameAvailable(tx, org, row.name);
          }
          const count =
            await tx.$executeRaw`UPDATE torchling_governance.bot_role_proposals SET status=${state},decided_at=now(),decided_by=${uid} WHERE org=${org} AND id=${command.id}::uuid AND status='pending'`;
          if (count !== 1) throw new ClientError("CONFLICT", "该申请已处理或不存在");
          return { ok: true };
        }
        const id = command?.bot ?? c.req.query("bot");
        if (!id) {
          const [member] = await tx.$queryRaw<
            { role: string }[]
          >`SELECT role FROM public.member WHERE "userId"=${uid} AND "organizationId"=${org}`;
          const canPublish = member?.role === "owner" || member?.role === "admin";
          const proposals = await tx.$queryRaw<
            Proposal[]
          >`SELECT id,name,duties,status,definition FROM torchling_governance.bot_role_proposals WHERE org=${org} AND (status='published' OR applicant=${uid} OR ${canPublish}) ORDER BY created_at DESC,id`;
          return { canPublish, proposals };
        }
        // Lock the actual Bot before validating its space, owner and current revision.
        const [source] = await tx.$queryRaw<Source[]>`SELECT (p.uid=${uid} AND b."userId"=${uid}
         AND NOT EXISTS(SELECT 1 FROM torchling_governance.principals g WHERE g.bot_id=b.id AND g.platform='rakazo' AND g.kind='public_ai')
         AND NOT EXISTS(SELECT 1 FROM torchling_governance.representative_posts rp WHERE rp.bot=b.id)) IS TRUE AS private,
         (p.main_bot=b.id) IS TRUE AS main FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId" AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
         LEFT JOIN (SELECT org,uid,space,main_bot FROM torchling_governance.personal_workspaces
          UNION ALL SELECT org,owner_id,space_id,NULL::text FROM torchling_governance.ai_organizations) p ON p.space=b."spaceId" AND p.org=${org}
         WHERE b.id=${id} AND b."spaceId"=${actor.spaceId} AND b."archivedAt" IS NULL AND (p.uid IS NULL OR p.uid=${uid}) FOR UPDATE OF b`;
        if (!source) throw new ClientError("NOT_FOUND", "当前空间没有这个 Bot");
        if (command?.action === "propose") {
          await assertRoleNameAvailable(tx, org, command.name, uid);
          const count =
            await tx.$executeRaw`INSERT INTO torchling_governance.bot_role_proposals (id,org,source_bot,applicant,name,duties,definition) VALUES (${randomUUID()}::uuid,${org},${id},${uid},${command.name},${command.duties},${JSON.stringify(command.definition)}::jsonb) ON CONFLICT DO NOTHING`;
          if (count !== 1) throw new ClientError("CONFLICT", "已有同名申请待处理");
          return { ok: true };
        }
        const imported = await tx.agentImport.findFirst({
          where: { botId: id, spaceId: actor.spaceId, ...(source.private ? { userId: uid } : {}), source: "template" },
          select: { created: true },
          orderBy: { createdAt: "asc" },
        });
        const parsed = z.object({ templateOrigin: BotTemplateOriginSchema }).safeParse(imported?.created);
        const origin = parsed.success ? parsed.data.templateOrigin : null;
        // Older snapshots predate the workflow field. Only the exact catalog revision can supply it.
        if (origin && !origin.defaults) {
          const template = findBotTemplate(origin.templateId);
          if (template?.version === origin.revision) origin.defaults = botTemplateOrigin(template)?.defaults;
        }
        if (!source.private) {
          if (command) throw new ClientError("FORBIDDEN", "仅可直接设置自己的私人 Bot 岗位");
          return { kind: "shared", roles: [], revision: 0, options: [], origin };
        }
        const published = await tx.$queryRaw<
          { id: string; name: string; duties: string }[]
        >`SELECT id::text,name,duties FROM torchling_governance.bot_role_proposals WHERE org=${org} AND status='published' ORDER BY name,id`;
        const options = [...builtin, ...published];
        const [record] = await tx.$queryRaw<
          { roles: string[]; revision: number }[]
        >`SELECT roles,revision FROM torchling_governance.private_bot_positions WHERE bot=${id} AND owner_id=${uid} AND space_id=${actor.spaceId}`;
        const revision = record?.revision ?? 0;
        const current = record?.roles ?? (source.main ? ["ROLE-001"] : []);
        if (!command) return { kind: "private", revision, roles: current.filter(permitsPrivateAppointment), origin, options };
        const roles = [...new Set(command.roles)];
        if (roles.some((key) => !options.some((o) => o.id === key)))
          throw new ClientError("BAD_REQUEST", "只能选择已发布的岗位模板");
        if (roles.length === current.length && roles.every((role) => current.includes(role)))
          return { kind: "private", roles: current, origin, options, revision };
        if (command.revision !== revision)
          throw new ClientError("CONFLICT", "岗位已更新，请重新读取后再保存");
        await tx.$executeRaw`INSERT INTO torchling_governance.private_bot_positions(bot,owner_id,space_id,roles,revision) VALUES(${id},${uid},${actor.spaceId},${roles}::text[],${revision + 1}::int)
         ON CONFLICT(bot) DO UPDATE SET owner_id=excluded.owner_id,space_id=excluded.space_id,roles=excluded.roles,revision=excluded.revision`;
        return { kind: "private", roles, origin, options, revision: revision + 1 };
      });
      return c.json(result);
    } catch (error) {
      if (!(error instanceof ClientError)) throw error;
      return c.json(
        { error: error.message },
        error.kind === "CONFLICT"
          ? 409
          : error.kind === "FORBIDDEN"
            ? 403
            : error.kind === "NOT_FOUND"
              ? 404
              : 400,
      );
    }
  });
}
