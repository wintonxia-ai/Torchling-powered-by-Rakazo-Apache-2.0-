import { createHash } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import type { SkillPlaybook } from "@rakazo/core";
import { ClientError, formatTaughtSkillMd } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { companyPolicyOrg, companyWorkspaceOrg, queueSkillPractice } from "@rakazo/db";
import { isPlatformSkill } from "@rakazo/db/stage-a";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { parseJson } from "../../http/http-body.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";

const path = "/api/v1/torchling/personal-skills";
const text = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .refine((x) => !x.includes("\0"));
const sample = z
  .string()
  .trim()
  .min(1)
  .max(4000)
  .refine((x) => !x.includes("\0"));
const commands = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("bind"),
    skill: text,
    roles: z.array(text).max(80),
    revision: z.int().nonnegative(),
  }),
  z.strictObject({
    action: z.literal("practice"),
    skill: text,
    input: sample,
    expected: sample,
    id: z.uuid(),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  z.strictObject({
    action: z.literal("evaluate"),
    skill: text,
    id: z.uuid(),
    evaluation: z.enum(["pass", "revise"]),
  }),
]);
const deleteBody = z.strictObject({
  skill: text.optional(),
});

function isProtectedSkillId(skillId: string): boolean {
  return isPlatformSkill(skillId) || /^(?:builtin|platform):/i.test(skillId.trim());
}

function clientErrorStatus(error: ClientError): 400 | 403 | 404 | 409 {
  const kind = error.kind ?? error.code;
  return kind === "CONFLICT" ? 409 : kind === "FORBIDDEN" ? 403 : kind === "NOT_FOUND" ? 404 : 400;
}

export function mountPersonalSkillTraining(
  app: Hono,
  db: PrismaClient,
  origin: string,
  sessionFor: (r: Request) => Promise<{ actor: Actor } | null>,
) {
  if (!companyWorkspaceOrg()) return;
  const webOrigin = new URL(origin).origin;
  app.use(path, requestBodyLimit(40000));
  app.use(`${path}/:skillId`, requestBodyLimit(4096));

  const handleDelete = async (c: Context) => {
    c.header("Cache-Control", "private, no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "请先登录" }, 401);
    if (c.req.header("origin") !== webOrigin) return c.json({ error: "请求来源无效" }, 403);
    let bodySkill: string | undefined;
    const rawBody = await c.req.text();
    if (rawBody.trim()) {
      if (c.req.header("content-type")?.split(";")[0]?.trim() !== "application/json")
        return c.json({ error: "请求来源无效" }, 403);
      const parsedBody = deleteBody.safeParse(parseJson(rawBody));
      if (!parsedBody.success) return c.json({ error: "请指定要删除的个人技能" }, 400);
      bodySkill = parsedBody.data.skill;
    }
    const rawId = c.req.param("skillId") ?? c.req.query("skill") ?? bodySkill;
    const parsedId = text.safeParse(rawId);
    if (!parsedId.success) return c.json({ error: "请指定要删除的个人技能" }, 400);
    const skillId = parsedId.data;
    if (isProtectedSkillId(skillId))
      return c.json({ error: "平台或内置技能为只读，不能删除" }, 403);
    const a = session.actor;
    try {
      const result = await db.$transaction(async (tx) => {
        const org = await companyPolicyOrg(tx, a);
        const [home] = await tx.$queryRaw<
          { bot: string | null }[]
        >`SELECT h.main_bot AS bot FROM torchling_governance.private_skill_workspaces h JOIN public.spaces s ON s.id=h.space AND s."organizationId"=h.org JOIN public.member m ON m."userId"=h.uid AND m."organizationId"=h.org JOIN public."user" u ON u.id=h.uid WHERE h.org=${org} AND h.uid=${a.userId} AND h.space=${a.spaceId} AND u."deactivatedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL FOR SHARE OF s,m,u`;
        if (!org || !home) throw new ClientError("FORBIDDEN", "请在自己的私人工作台管理个人技能");
        const [protectedRow] = await tx.$queryRaw<{ protected: number }[]>`
          SELECT 1 AS protected FROM torchling_governance.skill_center_versions v
            WHERE v.org=${org} AND v.skill=${skillId}
          UNION ALL
          SELECT 1 AS protected FROM torchling_governance.skill_center_installs i
            WHERE i.org=${org} AND i.uid=${a.userId} AND i.space=${a.spaceId} AND i.native_id=${skillId}
          UNION ALL
          SELECT 1 AS protected FROM public.agent_skills n
            WHERE n.id=${skillId} AND (n."organizationId" IS NOT NULL OR n.source<>'user')
          LIMIT 1`;
        if (protectedRow)
          throw new ClientError("FORBIDDEN", "企业官方或插件技能不可通过个人技能接口删除");
        const deletedAgent =
          await tx.$executeRaw`DELETE FROM public.agent_skills WHERE id=${skillId} AND "spaceId"=${a.spaceId} AND "userId"=${a.userId} AND "organizationId" IS NULL AND source='user'`;
        const deletedTaught =
          await tx.$executeRaw`DELETE FROM public.taught_skills WHERE id=${skillId} AND "spaceId"=${a.spaceId} AND "userId"=${a.userId} AND personal_scope`;
        if (deletedAgent + deletedTaught === 0)
          throw new ClientError("NOT_FOUND", "此私人空间没有该个人技能");
        return { ok: true, skillId, deleted: true };
      });
      return c.json(result);
    } catch (e) {
      if (e instanceof ClientError) return c.json({ error: e.message }, clientErrorStatus(e));
      throw e;
    }
  };

  app.delete(`${path}/:skillId`, handleDelete);
  app.on(["GET", "POST", "DELETE"], path, async (c) => {
    if (c.req.method === "DELETE") return handleDelete(c);
    c.header("Cache-Control", "private, no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "请先登录" }, 401);
    const a = session.actor;
    const write = c.req.method === "POST";
    if (
      write &&
      (c.req.header("origin") !== webOrigin ||
        c.req.header("content-type")?.split(";")[0]?.trim() !== "application/json")
    )
      return c.json({ error: "请求来源无效" }, 403);
    const parsed = write ? commands.safeParse(parseJson(await c.req.text())) : undefined;
    if (parsed && !parsed.success) return c.json({ error: "请检查岗位或练习内容" }, 400);
    const op = parsed?.data;
    const skill = op?.skill ?? c.req.query("skill");
    try {
      const result = await db.$transaction(async (tx) => {
        const org = await companyPolicyOrg(tx, a);
        const [home] = await tx.$queryRaw<
          { bot: string | null }[]
        >`SELECT h.main_bot AS bot FROM torchling_governance.private_skill_workspaces h JOIN public.spaces s ON s.id=h.space AND s."organizationId"=h.org JOIN public.member m ON m."userId"=h.uid AND m."organizationId"=h.org JOIN public."user" u ON u.id=h.uid WHERE h.org=${org} AND h.uid=${a.userId} AND h.space=${a.spaceId} AND u."deactivatedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL FOR SHARE OF s,m,u`;
        if (!org || !home) throw new ClientError("FORBIDDEN", "请在自己的私人工作台查看训练技能");
        if (!skill) {
          const items = await tx.$queryRaw`
            SELECT skill,name,bot,author FROM (
              SELECT t.skill,n.name,t.author_bot AS bot,b.name AS author,t.created_at
              FROM torchling_governance.personal_skill_training t
              JOIN public.agent_skills n ON n.id=t.skill AND n."userId"=t.uid AND n."spaceId"=t.space AND n.source='user' AND n."organizationId" IS NULL
              LEFT JOIN public.bots b ON b.id=t.author_bot AND b."spaceId"=t.space AND b."userId"=t.uid
              WHERE t.org=${org} AND t.uid=${a.userId} AND t.space=${a.spaceId} AND t.author_bot IS NOT NULL
              UNION ALL
              SELECT k.id AS skill,coalesce(nullif(btrim(k.name),''),left(k.goal,80)) AS name,k."botId" AS bot,b.name AS author,k."updatedAt" AS created_at
              FROM public.taught_skills k
              LEFT JOIN public.bots b ON b.id=k."botId" AND b."spaceId"=k."spaceId" AND b."userId"=k."userId"
              WHERE k."userId"=${a.userId} AND k."spaceId"=${a.spaceId} AND k.status='saved' AND k.personal_scope
                AND NOT EXISTS (
                  SELECT 1 FROM torchling_governance.personal_skill_training t
                  JOIN public.agent_skills n ON n.id=t.skill AND n."userId"=t.uid AND n."spaceId"=t.space AND n.source='user' AND n."organizationId" IS NULL
                  WHERE t.org=${org} AND t.uid=${a.userId} AND t.space=${a.spaceId} AND t.skill=k.id AND t.author_bot IS NOT NULL
                )
            ) items ORDER BY created_at DESC, skill`;
          return { items };
        }
        const [native] = await tx.$queryRaw<
          { digest: string }[]
        >`SELECT encode(sha256(convert_to(content,'UTF8')),'hex') AS digest FROM public.agent_skills WHERE id=${skill} AND "spaceId"=${a.spaceId} AND "userId"=${a.userId} AND "organizationId" IS NULL AND source='user' FOR UPDATE`;
        let digest = native?.digest;
        let taughtAuthor: string | null = null;
        if (!digest && !op) {
          const [taught] = await tx.$queryRaw<
            { name: string; goal: string; playbook: SkillPlaybook; author: string | null }[]
          >`SELECT k.name,k.goal,k.playbook,b.name AS author FROM public.taught_skills k LEFT JOIN public.bots b ON b.id=k."botId" AND b."spaceId"=k."spaceId" AND b."userId"=k."userId" WHERE k.id=${skill} AND k."spaceId"=${a.spaceId} AND k."userId"=${a.userId} AND k.status='saved' AND k.personal_scope`;
          if (taught) {
            const formatted = formatTaughtSkillMd(
              taught.name || taught.goal.slice(0, 80),
              taught.playbook,
            );
            digest = createHash("sha256").update(formatted.content, "utf8").digest("hex");
            taughtAuthor = taught.author;
          }
        }
        if (!digest) throw new ClientError("NOT_FOUND", "此私人空间没有该技能");
        const roles = await tx.$queryRaw<
          { id: string; name: string }[]
        >`SELECT DISTINCT r.id,c.name FROM public.bots b CROSS JOIN LATERAL torchling_governance.skill_center_bot_roles(${org},${a.userId},${a.spaceId},b.id) r JOIN torchling_governance.skill_center_role_catalog(${org}) c ON c.id=r.id WHERE b."userId"=${a.userId} AND b."spaceId"=${a.spaceId} AND b."archivedAt" IS NULL ORDER BY c.name,r.id`;
        const [meta] = await tx.$queryRaw<
          { roles: string[]; revision: number; author: string | null; created: Date }[]
        >`SELECT t.roles,t.revision,b.name AS author,t.created_at AS created FROM torchling_governance.personal_skill_training t LEFT JOIN public.bots b ON b.id=t.author_bot AND b."spaceId"=t.space AND b."userId"=t.uid WHERE t.skill=${skill} AND t.uid=${a.userId} AND t.space=${a.spaceId} AND t.org=${org}`;
        if (!op) {
          const trials =
            await tx.$queryRaw`SELECT id::text,state,model,output,digest AS version,practice_input AS input,expected_output AS expected,evaluation,created_at AS at FROM torchling_governance.skill_case_runs WHERE org=${org} AND uid=${a.userId} AND space=${a.spaceId} AND native_skill=${skill} ORDER BY created_at DESC LIMIT 20`;
          return {
            roles,
            selected: meta?.roles ?? [],
            revision: meta?.revision ?? 0,
            author: meta?.author ?? taughtAuthor,
            digest,
            trials,
            canPractice: !!home.bot && Boolean(native),
          };
        }
        if (op.action === "bind") {
          const selected = [...new Set(op.roles)];
          if (op.revision !== (meta?.revision ?? 0))
            throw new ClientError("CONFLICT", "岗位关联已更新，请重新打开");
          if (!selected.every((id) => roles.some((r) => r.id === id)))
            throw new ClientError("BAD_REQUEST", "请从当前有效岗位中选择");
          await tx.$executeRaw`INSERT INTO torchling_governance.personal_skill_training(skill,org,uid,space,roles,revision) VALUES(${skill},${org},${a.userId},${a.spaceId},${selected}::text[],1) ON CONFLICT(skill) DO UPDATE SET roles=excluded.roles,revision=torchling_governance.personal_skill_training.revision+1`;
        } else if (op.action === "practice") {
          if (!home.bot) throw new ClientError("BAD_REQUEST", "请先指定私人主 Bot");
          await queueSkillPractice(tx, org, { ...a, botId: home.bot }, skill, op, op.id, op.digest);
        } else {
          const changed =
            await tx.$executeRaw`UPDATE torchling_governance.skill_case_runs SET evaluation=${op.evaluation} WHERE id=${op.id}::uuid AND org=${org} AND uid=${a.userId} AND space=${a.spaceId} AND native_skill=${skill} AND state='ready' AND (evaluation IS NULL OR evaluation=${op.evaluation})`;
          if (!changed) throw new ClientError("CONFLICT", "此练习无法确认，请刷新结果");
        }
        return { ok: true };
      });
      return c.json(result);
    } catch (e) {
      if (e instanceof ClientError) return c.json({ error: e.message }, clientErrorStatus(e));
      throw e;
    }
  });
}
