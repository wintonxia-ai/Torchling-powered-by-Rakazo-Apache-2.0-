import { randomUUID } from "node:crypto";
import { ORPCError } from "@orpc/server";
import { readTorchlingGuidePreview } from "@rakazo/adapters";
import type {
  Actor,
  TorchSkillEvent,
  TorchSkillPackage,
  TorchSkillSummary,
} from "@rakazo/contracts";
import { HIDDEN_SKILL_DRAFT_IDS, resolveSkillGovernanceMeta } from "@rakazo/contracts";
import { buildSkillMd, ClientError } from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import {
  assertNameFreeWhereAvailable,
  companyPolicyOrg,
  companyWorkspaceOrg,
  IsolationError,
  skillEngineeringGuide,
} from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { createAgentSkillsService } from "../../bots/agent-skills.js";
import { parseJson } from "../../http/http-body.js";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import { engineeringGuide } from "./engineering-guide.js";
import { skillEvidence } from "./skill-evidence.js";

const endpoint = "/api/v1/torchling/skill-center";
const note = z
  .string()
  .trim()
  .min(1)
  .max(4000)
  .refine((s) => !s.includes("\0"));
const base = {
  id: z.string().regex(/^SK-\d{3,6}$/),
  version: z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  revision: z.number().int().nonnegative(),
};
const change = z.discriminatedUnion("action", [
  z.strictObject({
    ...base,
    action: z.literal("run_case"),
    caseId: z.string().min(1).max(64),
    requestId: z.uuid(),
  }),
  z.strictObject({
    ...base,
    action: z.literal("tested"),
    caseId: z.string().max(64),
    runId: z.uuid().optional(),
    result: z.enum(["pass", "fail"]),
    note,
  }),
  z.strictObject({ ...base, action: z.literal("submitted"), note }),
  z.strictObject({
    ...base,
    action: z.literal("approved"),
    note,
    licenseBasis: note,
    safetyEvidence: note,
  }),
  ...(["rejected", "activated", "disabled"] as const).map((action) =>
    z.strictObject({ ...base, action: z.literal(action), note }),
  ),
  z.strictObject({ ...base, action: z.enum(["installed", "removed"]) }),
]);
export const RESTRICTED_ROLE_ONLY_TAG = "restricted_role_only";

export function isRestrictedRoleOnlyPackage(pkg: Pick<TorchSkillPackage, "manifest">): boolean {
  const tags = pkg.manifest?.metadata?.tags;
  return Array.isArray(tags) && tags.includes(RESTRICTED_ROLE_ONLY_TAG);
}

export function filterVisibleSkillCenterItems<
  T extends TorchSkillSummary & { restrictedRoleOnly?: boolean },
>(
  items: readonly T[],
  options: { canReview: boolean; authorizedRestrictedSkills: ReadonlySet<string> },
): TorchSkillSummary[] {
  return items
    .filter(
      (item) =>
        !item.restrictedRoleOnly ||
        options.canReview ||
        options.authorizedRestrictedSkills.has(item.id),
    )
    .map(({ restrictedRoleOnly, ...summary }) => {
      const { mountPolicy, consumesSlot } = resolveSkillGovernanceMeta({
        ...summary,
        restrictedRoleOnly,
      });
      return { ...summary, mountPolicy, consumesSlot };
    });
}

async function authorizedRestrictedSkillsForActor(
  tx: Tx,
  org: string,
  actor: Actor,
): Promise<Set<string>> {
  const rows = await tx.$queryRaw<{ skill: string }[]>`
    SELECT DISTINCT r.skill
    FROM public.bots b
    CROSS JOIN LATERAL torchling_governance.bot_skill_rows(${org}, ${actor.userId}, b."spaceId", b.id) r
    WHERE b."spaceId"=${actor.spaceId}
      AND b."archivedAt" IS NULL
      AND r.state='enabled'`;
  return new Set(rows.map((r) => r.skill));
}

async function actorCanAccessRestrictedSkill(
  tx: Tx,
  org: string,
  actor: Actor,
  skillId: string,
  canReview: boolean,
): Promise<boolean> {
  if (canReview) return true;
  const authorized = await authorizedRestrictedSkillsForActor(tx, org, actor);
  return authorized.has(skillId);
}

type Tx = Prisma.TransactionClient;
async function actorInfo(tx: Tx, org: string, actor: Actor) {
  const [who] = await tx.$queryRaw<{ name: string; canReview: boolean; privateSpace: boolean }[]>`
    SELECT coalesce(nullif(u.name,''),u.email) AS name, m.role IN ('owner','admin') AS "canReview", w.kind='private' AS "privateSpace"
    FROM public.member m JOIN public."user" u ON u.id=m."userId", torchling_governance.visible_workspaces(${org},${actor.userId}) w
    WHERE m."organizationId"=${org} AND m."userId"=${actor.userId} AND w.id=${actor.spaceId}`;
  if (!who) throw new ClientError("FORBIDDEN", "当前账户无法访问此空间");
  return who;
}
async function detail(tx: Tx, org: string, id: string, version: string, actor: Actor) {
  const [row] = await tx.$queryRaw<
    { item: TorchSkillPackage; activeVersion: string | null; installed: boolean }[]
  >`
    SELECT v.package AS item, a.version AS "activeVersion", EXISTS(SELECT FROM torchling_governance.skill_center_installs i WHERE i.org=v.org AND i.skill=v.skill AND i.version=v.version AND i.uid=${actor.userId} AND i.space=${actor.spaceId}) AS installed
    FROM torchling_governance.skill_center_versions v LEFT JOIN torchling_governance.skill_center_active a USING(org,skill)
    WHERE v.org=${org} AND v.skill=${id} AND v.version=${version}`;
  if (!row) throw new ClientError("NOT_FOUND", "没有找到这个技能版本");
  const history = await tx.$queryRaw<(TorchSkillEvent & { actorId: string; snapshot: unknown })[]>`
    SELECT seq::float8 AS seq, actor_name AS actor, actor_id AS "actorId", action, case_id AS "caseId",result,note,created_at AS "createdAt"
     ,test_evidence AS snapshot,test_run::text AS "runId",output_hash AS "outputHash",
    EXISTS(SELECT 1 FROM torchling_governance.skill_case_runs r WHERE r.id=e.test_run AND r.org=e.org AND r.skill=e.skill
      AND r.version=e.version AND r.digest=${row.item.digest} AND r.case_id=e.case_id AND r.uid=e.actor_id
      AND r.native_skill IS NULL AND r.state='ready' AND r.sha256=e.output_hash AND length(trim(r.output))>0
      AND encode(sha256(convert_to(r.output,'UTF8')),'hex')=e.output_hash) AS "verifiedOutput"
    FROM torchling_governance.skill_center_events e WHERE org=${org} AND skill=${id} AND version=${version}
      AND (action NOT IN ('installed','removed') OR actor_id=${actor.userId})
    ORDER BY seq DESC`;
  return { ...row, history, revision: history[0]?.seq ?? 0 };
}
function conflict(message: string): never {
  throw new ClientError("CONFLICT", message);
}
async function clearInstallations(tx: Tx, org: string, skill: string) {
  // Removing only rows created by this catalog also drops their installation links by FK.
  await tx.$executeRaw`DELETE FROM public.agent_skills n USING torchling_governance.skill_center_installs i
    WHERE i.org=${org} AND i.skill=${skill} AND i.native_id=n.id`;
}

export function mountSkillCenter(
  app: Hono,
  prisma: PrismaClient,
  origin: string,
  sessionFor: (req: Request) => Promise<{ actor: Actor } | null>,
) {
  if (!companyWorkspaceOrg()) return;
  const skills = createAgentSkillsService(prisma);
  const lifecycle = z.strictObject({
    skillId: z.string().trim().min(1).max(256),
    status: z.enum(["active", "disabled", "archived"]),
    reason: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .refine((value) =>
        Array.from(value).every((c) => c.charCodeAt(0) >= 32 || "\t\n\r".includes(c)),
      )
      .optional(),
  });
  app.post(`${endpoint}/lifecycle`, requestBodyLimit(4096), async (c) => {
    c.header("Cache-Control", "private, no-store");
    if (c.req.header("origin") !== origin) return c.json({ error: "请求来源无效" }, 403);
    if (c.req.header("content-type")?.split(";")[0]?.trim() !== "application/json")
      return c.json({ error: "需要 JSON 请求" }, 415);
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "请先登录炬灵" }, 401);
    const input = lifecycle.safeParse(parseJson(await c.req.text()));
    if (!input.success) return c.json({ error: "请检查技能、状态和原因" }, 400);
    if (HIDDEN_SKILL_DRAFT_IDS.includes(input.data.skillId))
      return c.json({ error: "该历史技能仅支持查看详情。" }, 403);
    try {
      return c.json({ ok: true, ...(await skills.setLifecycle(session.actor, input.data)) });
    } catch (error) {
      if (
        error instanceof IsolationError ||
        error instanceof ORPCError ||
        error instanceof ClientError
      )
        return c.json({ error: "无权更改该技能" }, 403);
      throw error;
    }
  });
  app.use(endpoint, requestBodyLimit(48000));
  app.on(["GET", "POST"], endpoint, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const session = await sessionFor(c.req.raw);
    if (!session) return c.json({ error: "请先登录炬灵" }, 401);
    const { actor } = session;
    let action: z.infer<typeof change> | undefined;
    if (c.req.method === "POST") {
      if (c.req.header("origin") !== origin) return c.json({ error: "请求来源无效" }, 403);
      if (c.req.header("content-type")?.split(";")[0]?.trim() !== "application/json")
        return c.json({ error: "需要 JSON 请求" }, 415);
      const data = change.safeParse(parseJson(await c.req.text()));
      if (!data.success) return c.json({ error: "请检查提交的技能、版本和记录" }, 400);
      action = data.data;
    }
    try {
      const value = await prisma.$transaction(async (tx) => {
        const org = await companyPolicyOrg(tx, actor);
        if (!org) throw new ClientError("NOT_FOUND", "当前环境未启用技能中心");
        const who = await actorInfo(tx, org, actor);
        if (!action) {
          if (c.req.query("guide") === "1") {
            const [source] = await tx.$queryRaw<{ installed: boolean; ready: boolean }[]>`
              SELECT target IS NOT NULL AS installed,coalesce(has_table_privilege(target,'SELECT'),false) AS ready
              FROM (SELECT to_regclass('torchling_governance.skill_center_guides') AS target) catalog`;
            if (!source || (source.installed && !source.ready))
              throw new ClientError("FORBIDDEN", "无权读取技能开发方法");
            return {
              title: "技能开发与进化",
              content: source.installed
                ? await readTorchlingGuidePreview(tx, org)
                : skillEngineeringGuide(engineeringGuide),
            };
          }
          const id = c.req.query("id"),
            version = c.req.query("version");
          if (id || version) {
            if (!id || !version) throw new ClientError("BAD_REQUEST", "请指定技能及版本");
            const d = await detail(tx, org, id, version, actor);
            if (
              isRestrictedRoleOnlyPackage(d.item) &&
              !(await actorCanAccessRestrictedSkill(tx, org, actor, id, who.canReview))
            ) {
              throw new ClientError("NOT_FOUND", "没有找到这个技能版本");
            }
            const loads = await tx.$queryRaw<
              { bot: string; run: string; outcome: string; createdAt: string }[]
            >`
              SELECT bot,run,outcome,created_at AS "createdAt" FROM torchling_governance.skill_center_reads
              WHERE org=${org} AND skill=${id} AND version=${version} AND uid=${actor.userId} AND space=${actor.spaceId}
              ORDER BY seq DESC LIMIT 20`;
            const trials =
              await tx.$queryRaw`SELECT id,case_id AS "caseId",state,model,output,sha256 FROM torchling_governance.skill_case_runs WHERE org=${org} AND uid=${actor.userId} AND space=${actor.spaceId} AND skill=${id} AND version=${version} ORDER BY created_at DESC LIMIT 12`;
            return {
              ...d,
              history: d.history.map(({ snapshot: _, actorId: __, ...event }) => event),
              loads,
              trials,
              canReview: who.canReview && !HIDDEN_SKILL_DRAFT_IDS.includes(id),
              privateSpace: who.privateSpace,
              readOnly: HIDDEN_SKILL_DRAFT_IDS.includes(id),
            };
          }
          const rawItems = await tx.$queryRaw<
            (TorchSkillSummary & { restrictedRoleOnly: boolean })[]
          >`
            SELECT v.skill AS id,v.version,v.digest,v.package->>'name' AS name,v.package->>'description' AS description,v.package->>'category' AS category,v.package->>'slug' AS slug,v.package#>>'{manifest,activation,mode}' AS mode,
              coalesce((SELECT action FROM torchling_governance.skill_center_events e WHERE e.org=v.org AND e.skill=v.skill AND e.version=v.version AND e.action IN ('submitted','approved','rejected') ORDER BY seq DESC LIMIT 1),'draft') AS state,
              coalesce(a.version=v.version,false) AS active, EXISTS(SELECT FROM torchling_governance.skill_center_installs i WHERE i.org=v.org AND i.skill=v.skill AND i.version=v.version AND i.uid=${actor.userId} AND i.space=${actor.spaceId}) AS installed,
              EXISTS(SELECT FROM jsonb_array_elements(v.package->'findings') f WHERE f->>'level'='block') AS blocked,
              (coalesce(v.package#>'{manifest,metadata,tags}','[]'::jsonb) ? 'restricted_role_only') AS "restrictedRoleOnly"
            FROM torchling_governance.skill_center_versions v LEFT JOIN torchling_governance.skill_center_active a USING(org,skill)
            WHERE v.org=${org}
              AND v.skill <> ALL(${HIDDEN_SKILL_DRAFT_IDS}::text[])
            ORDER BY v.skill,string_to_array(v.version,'.')::int[] DESC`;
          const authorizedRestrictedSkills =
            who.canReview || !rawItems.some((item) => item.restrictedRoleOnly)
              ? new Set<string>()
              : await authorizedRestrictedSkillsForActor(tx, org, actor);
          const items = filterVisibleSkillCenterItems(rawItems, {
            canReview: who.canReview,
            authorizedRestrictedSkills,
          });
          return { items, canReview: who.canReview };
        }
        const op = action;
        if (HIDDEN_SKILL_DRAFT_IDS.includes(op.id))
          throw new ClientError("FORBIDDEN", "该历史技能仅支持查看详情。");
        const admin = ["approved", "rejected", "activated", "disabled"].includes(op.action);
        if (admin && !who.canReview)
          throw new ClientError("FORBIDDEN", "仅企业管理员可审核或变更企业可用版本");
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([org, op.id])},0))`;
        const d = await detail(tx, org, op.id, op.version, actor),
          p = d.item;
        if (isRestrictedRoleOnlyPackage(p)) {
          if (op.action === "installed") {
            throw new ClientError("FORBIDDEN", "受限岗位技能仅支持管理员按岗位授权，禁止自助安装");
          }
          if (!(await actorCanAccessRestrictedSkill(tx, org, actor, op.id, who.canReview))) {
            throw new ClientError("FORBIDDEN", "无权访问该受限岗位技能");
          }
        }
        if (op.digest !== p.digest || op.revision !== d.revision)
          conflict("版本或记录已经更新，请重新打开详情后重试");
        const last = d.history.find((e) =>
          ["submitted", "approved", "rejected"].includes(e.action),
        );
        const state = last?.action ?? "draft";
        const blocked = p.findings.find((f) => f.level === "block");
        if (op.action === "run_case") {
          if (
            !who.privateSpace ||
            blocked ||
            !["draft", "rejected"].includes(state) ||
            !p.cases.some((t) => t.id === op.caseId)
          )
            throw new ClientError("BAD_REQUEST", "请在私人工作台选择可测试版本的有效用例");
          const [home] = await tx.$queryRaw<
            { bot: string }[]
          >`SELECT main_bot AS bot FROM torchling_governance.personal_workspaces WHERE org=${org} AND uid=${actor.userId} AND space=${actor.spaceId} AND main_bot IS NOT NULL`;
          if (!home) throw new ClientError("BAD_REQUEST", "请先指定主 Bot");
          const inserted =
            await tx.$executeRaw`INSERT INTO torchling_governance.skill_case_runs(id,org,uid,space,bot,skill,version,digest,case_id) VALUES(${op.requestId}::uuid,${org},${actor.userId},${actor.spaceId},${home.bot},${p.id},${p.version},${p.digest},${op.caseId}) ON CONFLICT DO NOTHING`;
          if (!inserted) {
            const [same] = await tx.$queryRaw<
              unknown[]
            >`SELECT 1 FROM torchling_governance.skill_case_runs WHERE id=${op.requestId}::uuid AND org=${org} AND uid=${actor.userId} AND space=${actor.spaceId} AND skill=${p.id} AND version=${p.version} AND case_id=${op.caseId}`;
            if (!same) conflict("此用例已在运行，请刷新结果");
          }
          return { id: op.requestId };
        }
        const { rows: caseEvidence, complete: completed, matches } = skillEvidence(p, d.history);
        let verifiedHash: string | null = null;
        let evidence = "note" in op ? op.note : "";
        if (op.action === "tested") {
          if (state === "submitted" || state === "approved")
            conflict("此版本已送审或已准用，测试记录已锁定");
          if (!p.cases.some((tc) => tc.id === op.caseId))
            throw new ClientError("BAD_REQUEST", "用例不存在");
          if (op.result === "pass" || op.runId) {
            if (!op.runId) conflict("登记通过须引用本用例的实际输出，请先运行用例");
            const [proof] = await tx.$queryRaw<
              { sha256: string }[]
            >`SELECT sha256 FROM torchling_governance.skill_case_runs
              WHERE id=${op.runId}::uuid AND org=${org} AND uid=${actor.userId} AND space=${actor.spaceId}
              AND skill=${p.id} AND version=${p.version} AND case_id=${op.caseId} AND digest=${p.digest}
              AND native_skill IS NULL AND state='ready' AND length(trim(output))>0
              AND sha256=encode(sha256(convert_to(output,'UTF8')),'hex') FOR SHARE`;
            if (!proof) conflict("找不到此工作台、版本和用例的有效测试输出");
            verifiedHash = proof.sha256;
          }
        }
        if (op.action === "submitted" || op.action === "approved") {
          if (blocked) conflict(blocked.text);
          if (!completed) conflict("每条行为用例都须有最近一次通过的隔离测试记录");
          if (op.action === "submitted" && !["draft", "rejected"].includes(state))
            conflict("此版本已经送审或准用");
          if (op.action === "approved") {
            if (state !== "submitted") conflict("此版本尚未提交审核");
            if (!matches(last?.snapshot)) conflict("送审测试证据已变化，请退回并重新验证");
            if (last?.actorId === actor.userId)
              throw new ClientError("FORBIDDEN", "请由另一位管理员复核提交的申请");
            evidence += `\n内部使用依据：${op.licenseBasis}\n安全与兼容性验证：${op.safetyEvidence}`;
          }
        }
        if (op.action === "rejected" && state !== "submitted") conflict("仅可退回待审核的版本");
        if (op.action === "activated" && !completed) conflict("切换准用版本须有每个用例的实测证据");
        if (op.action === "activated" && (state !== "approved" || d.activeVersion === op.version))
          conflict("仅可切换到已准用的其他版本");
        if (op.action === "activated" && !matches(last?.snapshot))
          conflict("切换版本须与原准用审批的实测证据一致");
        if (op.action === "disabled" && d.activeVersion !== op.version)
          conflict("仅可停用当前生效版本");
        if (op.action === "approved" || op.action === "activated" || op.action === "disabled") {
          await clearInstallations(tx, org, op.id);
          await tx.$executeRaw`DELETE FROM torchling_governance.skill_center_active WHERE org=${org} AND skill=${op.id}`;
          if (op.action !== "disabled")
            await tx.$executeRaw`INSERT INTO torchling_governance.skill_center_active(org,skill,version) VALUES(${org},${op.id},${op.version})`;
        }
        if (op.action === "installed") {
          if (d.activeVersion !== op.version || state !== "approved") conflict("此版本尚未准用");
          if (!who.privateSpace)
            throw new ClientError("FORBIDDEN", "请在自己的私人工作台启用此技能");
          if (d.installed) conflict("此版本已经启用");
          if (
            p.manifest.tool_requirements.required.length ||
            p.manifest.dependencies.skills.length ||
            p.manifest.dependencies.policies.length ||
            p.manifest.activation.mode === "mandatory"
          )
            conflict("该版本要求岗位、工具或资源依赖，当前私人工作台尚未验证这些条件");
          const name = `torchling-${p.slug}`;

          await assertNameFreeWhereAvailable(tx, "skill", actor, name, {
            allSpaces: false,
            spaceIds: [actor.spaceId],
          });
          const native = await tx.agentSkill.create({
            data: {
              id: `torchskill-${randomUUID()}`,
              name,
              spaceId: actor.spaceId,
              userId: actor.userId,
              description: p.description,
              source: "plugin",
              content: buildSkillMd({
                name,
                description: p.description,
                body: p.files["SKILL.md"]!,
                frontmatter: { torchling_id: p.id, version: p.version },
              }),
              files: Object.fromEntries(
                Object.entries(p.files).filter(([file]) => file.startsWith("references/")),
              ),
            },
          });
          await tx.$executeRaw`INSERT INTO torchling_governance.skill_center_installs(org,skill,version,uid,space,native_id) VALUES(${org},${p.id},${p.version},${actor.userId},${actor.spaceId},${native.id})`;
        }
        if (op.action === "removed") {
          if (!d.installed) conflict("当前工作台没有启用此版本");
          await tx.$executeRaw`DELETE FROM public.agent_skills n USING torchling_governance.skill_center_installs i WHERE i.org=${org} AND i.skill=${op.id} AND i.uid=${actor.userId} AND i.space=${actor.spaceId} AND n.id=i.native_id`;
        }
        await tx.$executeRaw`INSERT INTO torchling_governance.skill_center_events(org,skill,version,actor_id,actor_name,action,case_id,result,note,test_run,output_hash,test_evidence)
          VALUES(${org},${p.id},${p.version},${actor.userId},${who.name},${op.action},${op.action === "tested" ? op.caseId : null},${op.action === "tested" ? op.result : null},${evidence},${op.action === "tested" ? (op.runId ?? null) : null}::uuid,${verifiedHash},
            ${["submitted", "approved", "activated"].includes(op.action) ? JSON.stringify(caseEvidence) : null}::jsonb)`;
        return { ok: true };
      });
      return c.json(value);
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
