import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  boundTorchSkills,
  companyPolicyOrg,
  companyWorkspaceOrg,
  torchRoleSkillIssue,
} from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { parseJson } from "../../http/http-body.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";
const endpoint = "/api/v1/torchling/skill-roles";
const write = z.strictObject({
  role: z.string().min(1).max(80),
  skill: z.string().regex(/^SK-\d{3,6}$/),
  version: z.string().max(24),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  mode: z.enum(["required", "recommended", "discoverable", "unbound"]),
  base: z.number().int().nonnegative(),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .refine((x) => !x.includes("\0")),
});
export function mountSkillRoles(
  app: Hono,
  prisma: PrismaClient,
  origin: string,
  sessionFor: (req: Request) => Promise<{ actor: Actor } | null>,
) {
  if (!companyWorkspaceOrg()) return;
  app.use(endpoint, requestBodyLimit(8192));
  app.on(["GET", "POST"], endpoint, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "请先登录炬灵" }, 401);
    const actor = session.actor;
    let command: z.infer<typeof write> | undefined;
    if (c.req.method === "POST") {
      if (c.req.header("origin") !== origin) return c.json({ error: "请求来源无效" }, 403);
      if (c.req.header("content-type")?.split(";")[0]?.trim() !== "application/json")
        return c.json({ error: "需要 JSON 请求" }, 415);
      const parsed = write.safeParse(parseJson(await c.req.text()));
      if (!parsed.success) return c.json({ error: "请检查岗位、版本及变更理由" }, 400);
      command = parsed.data;
    }
    try {
      const result = await prisma.$transaction(async (tx) => {
        const org = await companyPolicyOrg(tx, actor, !!command);
        if (!org) throw new ClientError("NOT_FOUND", "未启用岗位技能");
        const bot = c.req.query("bot");
        if (bot && !command) {
          const exists = await tx.bot.findFirst({
            where: { id: bot, spaceId: actor.spaceId, archivedAt: null },
            select: { id: true },
          });
          if (!exists) throw new ClientError("NOT_FOUND", "此空间中没有该 Bot");
          const scope = { ...actor, botId: bot };
          const bindings = (await boundTorchSkills(tx, scope)).map((r) => ({
            name: r.item.name,
            id: r.skill,
            version: r.version,
            mode: r.mode,
            role: r.roleName,
            reason: torchRoleSkillIssue(r),
          }));
          const records = await tx.$queryRaw<
            {
              skill: string;
              name: string;
              version: string;
              event: string;
              run: string;
              reason: string;
            }[]
          >`
            SELECT r.skill,v.package->>'name' AS name,r.version,r.event,r.run,r.reason FROM (
              SELECT skill,version,outcome AS event,run,CASE outcome WHEN 'loaded' THEN '工作台技能已读取' ELSE '参考文件不存在' END AS reason,created_at
              FROM torchling_governance.skill_center_reads WHERE org=${org} AND uid=${actor.userId} AND space=${actor.spaceId} AND bot=${bot}
              UNION ALL SELECT skill,version,event,run,reason,created_at FROM torchling_governance.skill_center_role_events WHERE org=${org} AND uid=${actor.userId} AND bot=${bot} AND run IS NOT NULL
            ) r JOIN torchling_governance.skill_center_versions v ON v.org=${org} AND v.skill=r.skill AND v.version=r.version
            ORDER BY r.created_at DESC LIMIT 20`;
          const tasks = await tx.$queryRaw<{task:string;role:string|null;at:Date;skills:{name:string;version:string}[]}[]>`SELECT t.task,t.role_name AS role,t.bound_at AS at,coalesce((SELECT jsonb_agg(DISTINCT jsonb_build_object('name',v.package->>'name','version',e.version)) FROM torchling_governance.skill_center_role_events e JOIN torchling_governance.skill_center_versions v USING(org,skill,version) WHERE e.org=t.org AND e.uid=t.uid AND e.bot=t.bot AND e.task=t.task AND e.role_key=t.role_key AND e.event IN ('loaded','read')),'[]'::jsonb) AS skills FROM torchling_governance.task_role_bindings t WHERE t.org=${org} AND t.uid=${actor.userId} AND t.space=${actor.spaceId} AND t.bot=${bot} ORDER BY t.bound_at DESC LIMIT 10`;
          return { bindings, records, tasks };
        }
        const skill = command?.skill ?? c.req.query("skill");
        if (!skill) throw new ClientError("BAD_REQUEST", "请指定技能");
        const roles = await tx.$queryRaw<
          { id: string; name: string }[]
        >`SELECT id,name FROM torchling_governance.skill_center_role_catalog(${org}) ORDER BY id`;
        if (!command) {
          const bindings = await tx.$queryRaw<
            { role: string; version: string; mode: string }[]
          >`SELECT role_key AS role,version,mode FROM torchling_governance.skill_center_role_bindings WHERE org=${org} AND skill=${skill}`;
          const history = await tx.$queryRaw<
            {
              seq: number;
              role: string;
              version: string;
              mode: string;
              reason: string;
              actor: string;
              at: string;
            }[]
          >`
            SELECT e.seq::float8 AS seq,e.role_key AS role,e.version,e.event AS mode,e.reason,coalesce(nullif(u.name,''),u.email,e.uid) AS actor,e.created_at AS at
            FROM torchling_governance.skill_center_role_events e LEFT JOIN public."user" u ON u.id=e.uid
            WHERE e.org=${org} AND e.skill=${skill} AND e.bot IS NULL ORDER BY e.seq DESC LIMIT 20`;
          return { roles, bindings, history, revision: history[0]?.seq ?? 0 };
        }
        const op = command;
        if (!roles.some((r) => r.id === op.role))
          throw new ClientError("BAD_REQUEST", "岗位不属于当前企业或已失效");
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([org, skill])},0))`;
        const [prior] = await tx.$queryRaw<
          { seq: number }[]
        >`SELECT coalesce(max(seq),0)::float8 AS seq FROM torchling_governance.skill_center_role_events WHERE org=${org} AND skill=${skill} AND bot IS NULL`;
        if (op.base !== prior?.seq) throw new ClientError("CONFLICT", "岗位配置已更新，请重新核对");
        if (op.mode === "unbound") {
          const rows =
            await tx.$executeRaw`DELETE FROM torchling_governance.skill_center_role_bindings b USING torchling_governance.skill_center_versions v WHERE b.org=${org} AND b.role_key=${op.role} AND b.skill=${skill} AND b.version=${op.version} AND v.org=b.org AND v.skill=b.skill AND v.version=b.version AND v.digest=${op.digest}`;
          if (!rows) throw new ClientError("CONFLICT", "未找到对应版本的岗位绑定");
        } else {
          const released = await tx.$queryRaw<
            { ok: number }[]
          >`SELECT 1 AS ok FROM torchling_governance.skill_center_active a JOIN torchling_governance.skill_center_versions v USING(org,skill,version) WHERE a.org=${org} AND a.skill=${skill} AND a.version=${op.version} AND v.digest=${op.digest}`;
          if (!released.length) throw new ClientError("CONFLICT", "岗位只能绑定当前已准用的版本");
          await tx.$executeRaw`INSERT INTO torchling_governance.skill_center_role_bindings(org,role_key,skill,version,mode) VALUES(${org},${op.role},${skill},${op.version},${op.mode})
            ON CONFLICT(org,role_key,skill) DO UPDATE SET version=excluded.version, mode=excluded.mode`;
        }
        await tx.$executeRaw`INSERT INTO torchling_governance.skill_center_role_events(org,role_key,skill,version,uid,event,reason) VALUES(${org},${op.role},${skill},${op.version},${actor.userId},${op.mode},${op.reason})`;
        return { ok: true };
      });
      return c.json(result);
    } catch (e) {
      if (e instanceof ClientError)
        return c.json(
          { error: e.message },
          e.kind === "FORBIDDEN"
            ? 403
            : e.kind === "CONFLICT"
              ? 409
              : e.kind === "NOT_FOUND"
                ? 404
                : 400,
        );
      throw e;
    }
  });
}
