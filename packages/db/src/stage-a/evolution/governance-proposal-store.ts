import { createHash } from "node:crypto";
import { BOT_TEMPLATES, findBotTemplate } from "@rakazo/core";
import { z } from "zod";
import { MAX_SPACES_PER_MEMBER, normalizeSpaceName } from "../../spaces/spaces.js";
import { compilePublishedPolicy, readPublishedPolicy } from "./policy-artifacts.js";
import type { ProposalContext } from "./proposal-store.js";

import { accessDenied, drift, EvolutionError } from "./rollout.js";

const uuid = z.uuid().refine((v) => v === v.toLowerCase());
const CONTROL_OR_SURROGATE = /[\p{Control}\p{Surrogate}]/u;
const NS_EVOLUTION_IDEMPOTENCY = "c6a74b8c-94f2-4b2e-9c7b-3d6f5c2d9a10";
export const idempotencyKeyInput = z
  .string()
  .min(1)
  .max(128)
  .refine((v) => !CONTROL_OR_SURROGATE.test(v) && v.trim().length > 0)
  .describe(
    "可选幂等键（建议省略，由系统自动生成；若传入支持 1-128 字符的 UUID、字母数字、下划线、连字符或中文标识，不含控制字符）。",
  );
export function normalizeIdempotencyKey(value: string) {
  const trimmed = value.trim();
  if (z.uuid().safeParse(trimmed).success) return trimmed.toLowerCase();
  const b = createHash("sha256")
    .update(NS_EVOLUTION_IDEMPOTENCY)
    .update("\0")
    .update(trimmed)
    .digest()
    .subarray(0, 16);
  b[6] = (b[6]! & 15) | 128;
  b[8] = (b[8]! & 63) | 128;
  return b.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.+)$/, "$1-$2-$3-$4-$5");
}
const text = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .refine((v) => !/[\0\p{Surrogate}]/u.test(v));
const member = z.strictObject({
  templateId: text(40),
  name: text(80).optional(),
  initialDuties: text(1500).optional(),
});
const blueprint = z.strictObject({
  name: text(80),
  purpose: text(400),
  routeSource: z.enum(["task", "order", "cross"]).default("order"),
  nodes: z
    .array(
      z.strictObject({
        nodeId: z
          .string()
          .trim()
          .regex(/^[a-z0-9][a-z0-9_-]{0,47}$/),
        name: text(60),
        assigneeSlot: z.int().min(0).max(15),
        duty: text(400),
        entry: text(400),
        handoff: text(400),
      }),
    )
    .min(1)
    .max(16),
});
const DEFAULT_STANDARD_TITLE_SUFFIX = /\s*[（(]\s*默认\s*v?\d+(?:\.\d+)*\s*[)）]\s*$/iu;
export function sanitizeEnterpriseStandardTitle(title?: string) {
  const cleaned = (title ?? "").trim().replace(DEFAULT_STANDARD_TITLE_SUFFIX, "").trim();
  return cleaned || "企业规范";
}
export function nextEnterpriseStandardVersion(
  existingVersions: readonly string[],
  latestVersion?: string | null,
  preferred?: string | null,
) {
  const exact = new Set(existingVersions.map((v) => v.trim()).filter(Boolean));
  const lower = new Set([...exact].map((v) => v.toLowerCase()));
  const requested = preferred?.trim();
  if (requested && !exact.has(requested)) return requested;
  const seed = latestVersion?.trim() || requested || "";
  const match = /^([vV]?)(\d+(?:\.\d+)*)$/.exec(seed);
  if (match) {
    const prefix = match[1] ?? "";
    const parts = match[2]!.split(".").map((n) => Number.parseInt(n, 10));
    if (parts.length > 0 && parts.every((n) => Number.isSafeInteger(n) && n >= 0)) {
      let tail = parts.pop()! + 1;
      for (;;) {
        const candidate = `${prefix}${[...parts, tail].join(".")}`;
        if (!exact.has(candidate) && !lower.has(candidate.toLowerCase())) return candidate;
        tail++;
      }
    }
  }
  if (!exact.size) return "v1.0";
  let minor = exact.size;
  for (;;) {
    const candidate = `v1.${minor}`;
    if (!exact.has(candidate) && !lower.has(candidate.toLowerCase())) return candidate;
    minor++;
  }
}
export async function normalizeEnterpriseStandardPayload(c: ProposalContext, payload: unknown) {
  const p = governanceInputs.enterprise_standard.parse(payload);
  if (p.mode !== "publish") return {};
  const { rows } = await c.db.query<{ revision: number; version: string }>(
    "SELECT revision,version FROM torchling_governance.enterprise_standard_versions WHERE org=$1 ORDER BY revision DESC",
    [c.s.orgId],
  );
  const latest = rows[0];
  const existingVersions = rows.map((r) => r.version);
  return {
    baseRevision: p.baseRevision ?? latest?.revision ?? 0,
    version: nextEnterpriseStandardVersion(existingVersions, latest?.version, p.version),
    title: sanitizeEnterpriseStandardTitle(p.title),
  };
}
const common = { summary: text(400), idempotencyKey: idempotencyKeyInput.optional() };
const change = { ...common, rationale: text(600) };
export const personalInspectInput = z.strictObject({ targetOrgId: uuid.optional() });
export const governanceInputs = {
  create_ai_org: z.strictObject({
    ...common,
    reviewerRef: text(180).optional(),
    orgKind: z.enum(["custom", "coding", "evolution"]).default("custom"),
    name: text(60),
    positioning: text(400),
    charter: text(4000),
    leader: member,
    initialMembers: z.array(member).max(15).default([]),
    initialWorkflowBlueprint: blueprint.optional(),
  }),
  org_charter: z.strictObject({
    ...change,
    targetOrgId: uuid.optional(),
    baseRevision: z.int32().positive().optional(),
    charter: text(4000),
  }),
  enterprise_standard: z.discriminatedUnion("mode", [
    z.strictObject({
      ...change,
      mode: z.literal("publish"),
      baseRevision: z.int32().nonnegative().max(2147483646).optional(),
      title: text(120).default("企业规范").transform(sanitizeEnterpriseStandardTitle),
      scope: text(500).default("全企业私人和公共 Bot"),
      version: text(64).optional(),
      content: text(32000).transform((s) => s.replace(/\r\n?/g, "\n")),
    }),
    z.strictObject({
      ...change,
      mode: z.literal("toggle"),
      baseRevision: z.int32().positive(),
      enabled: z.boolean(),
    }),
  ]),
};
export const adminRequired = () =>
  new EvolutionError(
    403,
    "ENTERPRISE_ADMIN_REQUIRED",
    "仅企业管理员可起草或发布企业规范。",
    "如需调整企业规范，请联系企业管理员处理",
  );
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
const noChange = () => new EvolutionError(400, "NO_EFFECTIVE_CHANGE", "没有可生效的调整。");
export function validateMemberTemplate(item: z.infer<typeof member>) {
  const t = findBotTemplate(item.templateId);
  if (!t?.profile || t.id === "BOT-001" || ["ROLE-009", "ROLE-010"].includes(t.profile.role.id))
    throw new EvolutionError(400, "INVALID_TEMPLATE", "请选择有效成员模板。");
  return {
    templateId: t.id,
    templateName: t.name,
    templateVersion: t.version,
    roleId: t.profile.role.id,
    roleName: t.profile.role.name,
    customName: item.name ?? null,
    botName: item.name ?? t.name,
    initialDuties: item.initialDuties ?? t.description,
  };
}
async function spaces({ db, s }: ProposalContext) {
  const { rows } = await db.query<{ used: number; deleting: boolean }>(
    `SELECT count(*)::int AS used,EXISTS(SELECT FROM public.spaces WHERE "organizationId"=$1 AND "isDefault" AND "deletingAt" IS NOT NULL) AS deleting FROM public.space_members WHERE "organizationId"=$1 AND "userId"=$2`,
    [s.orgId, s.userId],
  );
  if (!rows[0] || rows[0].deleting) throw accessDenied();
  return rows[0].used;
}
type Target = { id: string; name: string; is_default: boolean; revision: number; charter: string };
export async function requireCharterTarget(
  { db, s, team, confirmation }: ProposalContext,
  id?: string,
) {
  if (team.personal && !id)
    throw new EvolutionError(400, "INVALID_INPUT", "请指定要修订纲领的组织。");
  if (!team.personal && id && id !== team.id) throw accessDenied();
  const { rows } = await db.query<Target>(
    `SELECT a.id,a.name,a.is_default,a.revision,a.charter FROM torchling_governance.ai_organizations a
 JOIN public.spaces sp ON sp.id=a.space_id AND sp."organizationId"=a.org AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL
 JOIN public.bots b ON b.id=a.leader AND b."spaceId"=sp.id AND b."userId"=a.owner_id AND b."archivedAt" IS NULL
 JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id AND m.bot=a.leader
 WHERE a.org=$1 AND a.owner_id=$2 AND a.id=$3::uuid AND EXISTS(SELECT 1 FROM torchling_governance.evolution_owned_targets allowed
   WHERE allowed.id=a.id AND allowed.org=a.org AND allowed.owner_id=a.owner_id AND allowed.space_id=a.space_id)` +
      (confirmation ? " FOR UPDATE OF a" : ""),
    [s.orgId, s.userId, id ?? team.id],
  );
  if (!rows[0]) throw accessDenied();
  return rows[0];
}
async function latestStandard(db: ProposalContext["db"], s: Pick<ProposalContext["s"], "orgId">) {
  const result = await db.query(
    `SELECT revision,version,title,scope,enabled,published_at AS "publishedAt" FROM torchling_governance.enterprise_standard_versions WHERE org=$1 ORDER BY revision DESC LIMIT 1`,
    [s.orgId],
  );
  if (
    result.rowCount !== result.rows.length ||
    result.rows.length > 1 ||
    (result.rows.length === 1 && typeof result.rows[0]?.enabled !== "boolean")
  )
    throw accessDenied();
  return result.rows[0];
}
export async function inspectPersonalGovernance(c: ProposalContext, id?: string) {
  const { team, db, s } = c;
  if (!team.personal || team.revoked) throw accessDenied();
  const target = id ? await requireCharterTarget(c, id) : undefined;
  const owned = await db.query(
    `SELECT a.id AS "teamId",a.name,a.kind,a.space_id AS "spaceId",a.leader AS "leaderBotId",a.is_default AS "isDefault",a.revision,
 (SELECT count(*)::int FROM torchling_governance.ai_org_members m WHERE m.ai_org=a.id) AS "memberCount",
 true AS "canEditCharter",encode(sha256(convert_to(a.charter,'UTF8')),'hex') AS "charterDigest"
 FROM torchling_governance.ai_organizations a JOIN public.spaces sp ON sp.id=a.space_id AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL
 JOIN public.bots b ON b.id=a.leader AND b."spaceId"=sp.id AND b."userId"=a.owner_id AND b."archivedAt" IS NULL WHERE a.org=$1 AND a.owner_id=$2 AND EXISTS(SELECT 1 FROM torchling_governance.evolution_owned_targets allowed
   WHERE allowed.id=a.id AND allowed.org=a.org AND allowed.owner_id=a.owner_id AND allowed.space_id=a.space_id) ORDER BY a.id`,
    [s.orgId, s.userId],
  );
  const current = await latestStandard(db, s);
  const memberTemplates = BOT_TEMPLATES.flatMap((t) =>
    t.profile && t.id !== "BOT-001" && !["ROLE-009", "ROLE-010"].includes(t.profile.role.id)
      ? [
          {
            templateId: t.id,
            name: t.name,
            version: t.version,
            roleId: t.profile.role.id,
            roleName: t.profile.role.name,
          },
        ]
      : [],
  );
  return {
    homeSpaceId: s.spaceId,
    usedSpaceCount: await spaces(c),
    maxSpacesPerMember: MAX_SPACES_PER_MEMBER,
    ownedAiOrganizations: owned.rows,
    memberTemplates,
    enterpriseStandard: {
      isEnterpriseAdmin: !!team.admin,
      current: current && (current.enabled || team.admin) ? current : null,
    },
    ...(target
      ? { targetOrgId: target.id, charter: target.charter, revision: target.revision }
      : {}),
  };
}
inspectPersonalGovernance.latestStandard = latestStandard;
inspectPersonalGovernance.readPublishedPolicy = readPublishedPolicy;
inspectPersonalGovernance.compilePublishedPolicy = compilePublishedPolicy;

export async function governancePlan(
  c: ProposalContext,
  kind: keyof typeof governanceInputs,
  input: unknown,
) {
  const { db, s, team } = c;
  if (kind === "org_charter") {
    const p = governanceInputs.org_charter.parse(input),
      a = await requireCharterTarget(c, p.targetOrgId);
    if (p.baseRevision !== undefined && a.revision !== p.baseRevision) throw drift();
    if (a.charter === p.charter) throw noChange();
    const diff = {
      kind: "org_charter" as const,
      teamId: a.id,
      teamName: a.name,
      isDefault: a.is_default,
      beforeRevision: a.revision,
      afterRevision: a.revision + 1,
      beforeDigest: hash(a.charter),
      afterDigest: hash(p.charter),
      beforeCharter: a.charter,
      afterCharter: p.charter,
      charterDiffHunks: lineChanges(a.charter, p.charter),
      rationale: p.rationale,
      impactNotice: "后续任务按新纲领审查，在途任务沿用原结论。纲领全文不常驻日常对话。",
    };
    return { revision: a.revision, base: [a.id, diff.beforeDigest], label: a.name, diff };
  }
  if (!team.personal || team.revoked) throw accessDenied();
  if (kind === "create_ai_org") {
    const p = governanceInputs.create_ai_org.parse(input),
      used = await spaces(c);
    if (used >= MAX_SPACES_PER_MEMBER)
      throw new EvolutionError(409, "SPACE_LIMIT", "空间数量已达到上限。");
    let name: string;
    try {
      name = normalizeSpaceName(p.name);
    } catch {
      throw new EvolutionError(400, "INVALID_NAME", "请填写有效组织名称。");
    }
    const leader = validateMemberTemplate(p.leader),
      initialMembers = p.initialMembers.map(validateMemberTemplate),
      members = [leader, ...initialMembers];
    if (
      new Set(members.map((x) => x.botName.normalize("NFKC").toLowerCase())).size !== members.length
    )
      throw new EvolutionError(400, "DUPLICATE_MEMBER", "成员名称不能重复。");
    if (members.length > 5) throw new EvolutionError(400, "META_ROLES", "含负责人在内最多五岗。");
    if (p.reviewerRef && p.reviewerRef !== s.userId) throw accessDenied();
    if (
      p.reviewerRef &&
      new Set(members.map((x) => x.initialDuties.normalize("NFKC").trim())).size !== members.length
    )
      throw new EvolutionError(400, "META_DUTIES", "请为每个岗位明确不同职责。");
    const b = p.initialWorkflowBlueprint;
    if (
      b &&
      (new Set(b.nodes.map((x) => x.nodeId)).size !== b.nodes.length ||
        b.nodes.some((x) => !members[x.assigneeSlot]))
    )
      throw new EvolutionError(400, "INVALID_BLUEPRINT", "请核对节点编号与成员槽位。");
    const diff = {
      kind: "create_ai_org" as const,
      orgKind: p.orgKind,
      orgName: name,
      positioning: p.positioning,
      charter: p.charter,
      dedicatedSpaceName: name,
      usedSpacesBefore: used,
      maxSpacesPerMember: MAX_SPACES_PER_MEMBER,
      leader,
      initialMembers,
      initialWorkflowBlueprint: b
        ? {
            ...b,
            nodes: b.nodes.map((n) => ({
              ...n,
              assigneeBotName: members[n.assigneeSlot]!.botName,
            })),
            reviewNotice:
              "蓝图仅供参考。建组织仅初始化默认流，定制内部流程须由首任主 Bot 经意图审查（触发 05）与确认卡生效。",
          }
        : null,
    };
    return { revision: 0, base: [used, members], label: name, diff };
  }
  if (!team.admin) throw adminRequired();
  const p = governanceInputs.enterprise_standard.parse(input);
  if (c.confirmation)
    await db.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('enterprise-standards:' || $1,0))",
      [s.orgId],
    );
  const latest = (
    await db.query<{
      revision: number;
      version: string;
      title: string;
      scope: string;
      content: string;
      enabled: boolean;
    }>(
      `SELECT revision,version,title,scope,content,enabled FROM torchling_governance.enterprise_standard_versions WHERE org=$1 ORDER BY revision DESC LIMIT 1` +
        (c.confirmation ? " FOR UPDATE" : ""),
      [s.orgId],
    )
  ).rows[0];
  const baseRevision =
    p.mode === "publish" ? (p.baseRevision ?? latest?.revision ?? 0) : p.baseRevision;
  if ((latest?.revision ?? 0) !== baseRevision) throw drift();
  if (p.mode === "toggle" && (!latest || latest.enabled === p.enabled))
    throw c.confirmation ? drift() : noChange();
  let resolvedVersion = p.mode === "publish" ? p.version : latest!.version;
  if (p.mode === "publish") {
    if (c.confirmation) {
      if (
        !resolvedVersion ||
        (
          await db.query(
            "SELECT FROM torchling_governance.enterprise_standard_versions WHERE org=$1 AND version=$2",
            [s.orgId, resolvedVersion],
          )
        ).rowCount
      )
        throw drift();
    } else {
      const existing = (
        await db.query<{ version: string }>(
          "SELECT version FROM torchling_governance.enterprise_standard_versions WHERE org=$1 ORDER BY revision DESC",
          [s.orgId],
        )
      ).rows.map((r) => r.version);
      resolvedVersion = nextEnterpriseStandardVersion(existing, latest?.version, resolvedVersion);
    }
  }
  const artifact = p.mode === "publish" ? compilePublishedPolicy(p.content) : undefined;
  const resolvedTitle =
    p.mode === "publish" ? sanitizeEnterpriseStandardTitle(p.title) : latest!.title;
  const next =
      p.mode === "publish" ? { ...p, title: resolvedTitle, version: resolvedVersion! } : latest!,
    before = baseRevision;
  const diff = {
    kind: "enterprise_standard" as const,
    mode: p.mode,
    beforeRevision: before,
    afterRevision: p.mode === "publish" ? before + 1 : before,
    beforeVersion: latest?.version ?? null,
    afterVersion: next.version,
    beforeEnabled: latest?.enabled ?? false,
    afterEnabled: p.mode === "publish" || p.enabled,
    title: next.title,
    scope: next.scope,
    beforeDigest: hash(latest?.content ?? ""),
    afterDigest: hash(next.content),
    contentDiffHunks: p.mode === "publish" ? lineChanges(latest?.content, p.content) : [],
    fullContentPreview: next.content,
    rationale: p.rationale,
    impactNotice:
      p.mode === "toggle" && !p.enabled
        ? "停用后普通同事不再看到该版本，新意图审查暂不引用。"
        : "确认后新意图审查按企业规范执行，全文不常驻日常对话。",
  };
  return {
    revision: before,
    base: artifact
      ? [team.epoch, latest, artifact.digestSha256, artifact.rules]
      : [team.epoch, latest],
    label: next.title,
    diff,
  };
}
export function lineChanges(old: string | undefined, body: string) {
  const a = old?.split("\n") ?? [],
    b = body.split("\n");
  let i = 0,
    j = 0;
  while (i < a.length && a[i] === b[i]) i++;
  while (j < Math.min(a.length, b.length) - i && a[a.length - j - 1] === b[b.length - j - 1]) j++;
  const h = (op: string, lines: string[]) => lines.map((line) => ({ op, line }));
  return [
    ...h("ctx", b.slice(0, i)),
    ...h("del", a.slice(i, a.length - j)),
    ...h("add", b.slice(i, b.length - j)),
    ...h("ctx", b.slice(b.length - j)),
  ];
}
