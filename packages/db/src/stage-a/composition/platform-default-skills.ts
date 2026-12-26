import { createHash } from "node:crypto";
import type { Scope } from "@rakazo/contracts/stage-a";
import { enterpriseNormDesigner, governanceSkillCatalog } from "@rakazo/contracts/stage-a";
import { buildSkillMd } from "@rakazo/core";
import type { EvolutionDB } from "../evolution/rollout.js";
import { evolutionRollout } from "../evolution/rollout.js";
import type { SkillBinding } from "./skill-projection.js";

export const platformReadonly = Object.freeze({
  ok: false,
  code: "PLATFORM_SKILL_READONLY",
  error: "平台内置治理技能为只读原件，不可修改、删除、暂停或解绑。",
});
export function isPlatformSkill(id: unknown, source?: unknown) {
  const normalized = typeof id === "string" ? id.trim().toLowerCase() : "";
  return (
    source === "platform_builtin" ||
    normalized.startsWith("platform:gov:") ||
    normalized === enterpriseNormDesigner.id
  );
}
export function governanceSkill(
  skill: string,
  name: string,
  shortPurpose: string | undefined,
  guide: string,
) {
  if (!shortPurpose?.trim() || !guide.trim()) throw Error("平台技能用途和正文不能为空");
  const body = buildSkillMd({ name, description: shortPurpose, body: guide });
  return Object.freeze({
    skill,
    name,
    shortPurpose,
    body,
    revision: "1",
    sourceKind: "platform_builtin",
    version: createHash("sha256").update(body, "utf8").digest("hex"),
  });
}
// Readable projections mix these guides with ordinary business skills.
export const PLATFORM_DEFAULT_GOVERNANCE_SKILLS: readonly Readonly<
  SkillBinding & { shortPurpose?: string }
>[] = Object.freeze(
  governanceSkillCatalog.map(({ skill, name, shortPurpose, canonicalGuide }) =>
    governanceSkill(skill, name, shortPurpose, canonicalGuide),
  ),
);

export async function isGovernancePrimaryBot(db: EvolutionDB, s: Scope) {
  if (s.channel !== "native") return false;
  const { rows } = await db.query<{ eligible: boolean }>(
    `SELECT EXISTS(
 SELECT FROM public.bots b WHERE b.id=$4 AND b."spaceId"=$2 AND b."userId"=$3 AND b."archivedAt" IS NULL
 AND NOT ('skill_read'=ANY(b."disabledBuiltinTools"))
 AND (SELECT kind FROM torchling_governance.a_event e WHERE e.org=$1 AND e.space_id=$2 AND e.recipient_ref=$3
 AND e.stream_id='access:execution:'||$3 ORDER BY seq DESC LIMIT 1) IS DISTINCT FROM 'execution-revoked'
 AND (EXISTS (SELECT FROM torchling_governance.personal_workspaces h WHERE h.org=$1 AND h.uid=$3 AND h.space=$2 AND h.main_bot=b.id)
 OR EXISTS(SELECT FROM torchling_governance.ai_organizations a JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id AND m.bot=a.leader
 WHERE a.org=$1 AND a.owner_id=$3 AND a.space_id=$2 AND a.leader=b.id AND a.archived_at IS NULL AND a.paused_at IS NULL AND m.link_space_id IS NULL AND m.membership_instance_id IS NOT NULL))) AS eligible`,
    [s.orgId, s.spaceId, s.userId, s.botId],
  );
  return rows[0]?.eligible === true;
}
export async function platformSkills(db: EvolutionDB, s: Scope) {
  return (await isGovernancePrimaryBot(db, s)) ? PLATFORM_DEFAULT_GOVERNANCE_SKILLS : [];
}

export async function isEnterpriseAdmin(db: EvolutionDB, s: Pick<Scope, "orgId" | "userId">) {
  const { rows } = await db.query<{ admin: boolean }>(
    `SELECT EXISTS(
 SELECT 1 FROM public.member m
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 WHERE m."organizationId"=$1 AND m."userId"=$2 AND m.role IN ('owner','admin')) AS admin`,
    [s.orgId, s.userId],
  );
  return rows[0]?.admin === true;
}

export async function isEnterpriseStandardEvolutionEnabled(
  db: EvolutionDB,
  s: Scope,
  policies?: unknown,
) {
  if (process.env.TORCHLING_AI_ORG_EVOLUTION_PROPOSALS !== "1") return false;
  if (policies !== undefined) {
    return (await evolutionRollout(db, s, null, policies)).includes("enterprise_standard");
  }
  const { rows } = await db.query<{ allowed_kinds: string[] }>(
    `SELECT allowed_kinds FROM torchling_governance.a_governance_rollout WHERE enabled AND org=$1 AND space_id=$2`,
    [s.orgId, s.spaceId],
  );
  return rows[0]?.allowed_kinds?.includes("enterprise_standard") === true;
}

export const specialistHandoff =
  "专业助手遇越权造物、建组或改规范请求，只输出《建组/治理建议草案》，列出目标、分工和所需权限。经内部协作单向移交主助手，生成一键跳转至主助手的确认卡，禁止循环转交。污点会话（tainted）禁止自动落库，须主人在干净会话重新核对并确认。";
const governanceTriage =
  "主助手建组前核验三条红线，是否需要红蓝对抗、物理权限隔离或超大上下文并行。均未命中时建议单助手挂 1–2 个业务技能，不把专业技能都装进主助手。命中时说明分席理由，交主人确认。\n" +
  specialistHandoff;

/** Index only. It never replaces a versioned document in the read ledger. */
export const governanceRouter = governanceSkill(
  "platform:gov:router",
  "治理导航",
  "建组先分诊，专业助手越权请求移交主助手。按需读取原件，变更须本人在确认卡核准。",
  "仅按授权读取组织创建、成员、岗位六栏、章程、内部工作流或技能编写指南。提交变更须本人确认，工作单决策只走专用工具。\n" +
    governanceTriage,
);
