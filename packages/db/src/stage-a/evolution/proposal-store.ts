import { createHash, randomUUID } from "node:crypto";
import { readOnlyNode } from "@rakazo/contracts/public-ledger";
import type { Scope } from "@rakazo/contracts/stage-a";
import { BOT_TEMPLATES, buildSkillMd, parseSkillMd } from "@rakazo/core";
import { z } from "zod";
import { isPlatformSkill, platformReadonly } from "../composition/platform-default-skills.js";
import { append } from "../live/ledger.js";
import { consumeCreation, issueCreation } from "./creation-ledger.js";
import { evaluateBots, requireEvalRollout } from "./eval-store.js";
import {
  adminRequired,
  governanceInputs,
  governancePlan,
  idempotencyKeyInput,
  lineChanges,
  normalizeEnterpriseStandardPayload,
  normalizeIdempotencyKey,
  requireCharterTarget,
} from "./governance-proposal-store.js";
import { loadEffectivePositionSix, memberDiff, memberFacts } from "./position-profile.js";
import type { EvolutionDB, EvolutionKind, EvolutionTeam } from "./rollout.js";
import { accessDenied, consent, drift, EvolutionError } from "./rollout.js";

const text = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .refine((v) => !/[\0\p{Surrogate}]/u.test(v));
const workflowNodeInput = z.strictObject({
  nodeId: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9_-]{0,47}$/),
  name: text(60),
  assigneeBotId: text(180),
  duty: text(400),
  entry: text(400),
  handoff: text(400),
});
const proposeOrgWorkflowInput = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("create"),
    reviewerRef: text(180).optional(),
    reviewNodeId: text(48).optional(),
    name: text(80),
    purpose: text(400),
    routeSource: z.enum(["task", "order", "cross"]),
    enabled: z.boolean().default(true),
    summary: text(400),
    nodes: z.array(workflowNodeInput).min(1).max(16),
    idempotencyKey: idempotencyKeyInput.optional(),
  }),
  z.strictObject({
    mode: z.literal("update"),
    reviewerRef: text(180).optional(),
    reviewNodeId: text(48).optional(),
    workflowId: z.uuid(),
    baseVersion: z.int().positive().optional(),
    name: text(80),
    purpose: text(400),

    routeSource: z.enum(["default", "task", "order", "cross"]),
    enabled: z.boolean(),
    summary: text(400),
    nodes: z.array(workflowNodeInput).min(1).max(16),
    idempotencyKey: idempotencyKeyInput.optional(),
  }),
]);
const proposeSkillDraftInput = z.strictObject({
  mode: z.enum(["create", "upgrade"]),
  skillId: text(160).optional(),
  baseDigest: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  name: text(100),
  description: text(400),
  body: z.string().trim().min(1).max(90_000),
  availabilityScope: z
    .enum(["private_only", "ai_org_space", "expand_to_ai_org"])
    .default("ai_org_space"),
  targetBotIds: z.array(text(180)).min(0).max(16).default([]),
  remount: z.boolean().default(true),
  summary: text(400),
  idempotencyKey: idempotencyKeyInput.optional(),
});
const proposeOrgMemberBotInput = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("add"),
    reviewerRef: text(180).optional(),
    templateId: text(40),
    name: text(80),
    initialDuties: text(1500),
    summary: text(400),
    idempotencyKey: idempotencyKeyInput.optional(),
  }),
  z.strictObject({
    mode: z.literal("attach"),
    reviewerRef: text(180).optional(),
    existingBotId: text(180),
    name: text(80).optional(),
    initialDuties: text(1500).optional(),
    summary: text(400),
    idempotencyKey: idempotencyKeyInput.optional(),
  }),
]);
const sixFieldsPatch = z
  .strictObject({
    positioning: text(400).optional(),
    responsibilities: z.array(text(400)).min(1).max(20).optional(),
    boundaries: z.array(text(400)).min(1).max(20).optional(),
    acceptanceCriteria: z.array(text(400)).min(1).max(20).optional(),

    supplement: z.string().trim().max(2000).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "至少修改一栏内容");

const proposeBotPositionUpdateInput = z.strictObject({
  targetBotId: text(180),
  basePositionRevision: z.int().nonnegative().optional(),
  changes: sixFieldsPatch,
  rationale: text(600),
  idempotencyKey: idempotencyKeyInput.optional(),
});
export const proposalInputs = {
  ...governanceInputs,
  knowledge_patch: z.strictObject({
    documentId: text(180),
    baseRevision: z.int().positive(),
    replacement: text(4000),
    rationale: text(600),
    idempotencyKey: idempotencyKeyInput.optional(),
  }),
  policy_model_hint: z.strictObject({
    targetBotId: text(180),
    change: z.union([
      z.strictObject({ modelConnectionId: text(180) }),
      z.strictObject({ dailyCheckIns: z.boolean() }),
    ]),
    rationale: text(600),
    idempotencyKey: idempotencyKeyInput.optional(),
  }),
  workflow: proposeOrgWorkflowInput,
  skill: proposeSkillDraftInput,
  member_bot: proposeOrgMemberBotInput,
  position: proposeBotPositionUpdateInput,
};
type ProposalKind = keyof typeof proposalInputs;
export type ProposalInput<K extends ProposalKind> = z.infer<(typeof proposalInputs)[K]>;
export type ProposalContext = {
  db: EvolutionDB;
  s: Scope;
  team: EvolutionTeam;
  policies: unknown;
  confirmation?: boolean;
};
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export function evolutionDigest(value: unknown) {
  return hash(
    JSON.stringify(value, (_, v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, v[k]]),
          )
        : v,
    ),
  );
}
const norm = (s: string) => s.trim().normalize("NFKC").toLowerCase();
const NS_EVOLUTION_PROPOSAL = "f1768587-eb13-4ad9-a65f-e29d2649637b";
export function proposalKey(runId: string, name: string, target: string, digest: string) {
  const b = createHash("sha256")
    .update(NS_EVOLUTION_PROPOSAL)
    .update(JSON.stringify([runId, name, target, digest]))
    .digest()
    .subarray(0, 16);
  b[6] = (b[6]! & 15) | 128;
  b[8] = (b[8]! & 63) | 128;
  return b.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.+)$/, "$1-$2-$3-$4-$5");
}
export function proposalTarget(kind: ProposalKind, input: unknown) {
  if (kind === "knowledge_patch")
    return `knowledge_patch:${proposalInputs.knowledge_patch.parse(input).documentId}`;
  if (kind === "create_ai_org")
    return (
      "ai_org:new:" + hash(norm(governanceInputs.create_ai_org.parse(input).name)).slice(0, 16)
    );
  if (kind === "org_charter")
    return "ai_org_charter:" + governanceInputs.org_charter.parse(input).targetOrgId;
  if (kind === "enterprise_standard") return "enterprise_standard:current";
  const p = z
    .object({
      name: z.string().optional(),
      targetBotId: z.string().optional(),
      existingBotId: z.string().optional(),
      workflowId: z.string().optional(),
      skillId: z.string().optional(),
    })
    .parse(input);
  return (
    (kind === "member_bot" ? "member" : kind) +
    ":" +
    (p.workflowId ??
      p.skillId ??
      p.targetBotId ??
      p.existingBotId ??
      "new:" + hash(norm(p.name!)).slice(0, 16))
  );
}
type Node = z.infer<typeof workflowNodeInput>;
type Head = {
  name: string;
  workflow_id: string;
  edition: number;
  version: number;
  enabled: boolean;
  route_source: string | null;
  nodes: Node[];
  purpose: string;
  count: number;
};
async function heads({ db, team }: ProposalContext) {
  return (
    await db.query<Head>(
      `SELECT DISTINCT ON(w.workflow_id) w.workflow_id,w.edition,w.version,w.enabled,w.name,w.purpose,w.route_source,w.nodes,
 (SELECT count(*)::int FROM torchling_governance.ai_org_workflow_task_states t JOIN torchling_governance.ai_org_internal_workflows f
 ON f.team=t.team AND f.version=t.version WHERE t.team=w.team AND t.status<>'completed' AND f.workflow_id=w.workflow_id) AS count
 FROM torchling_governance.ai_org_internal_workflows w WHERE w.team=$1::uuid ORDER BY w.workflow_id,w.edition DESC`,
      [team.id],
    )
  ).rows;
}
function invalid(code: string, msg: string): never {
  throw new EvolutionError(400, code, msg);
}
async function workflowDiff(c: ProposalContext, p: ProposalInput<"workflow">) {
  if (
    (
      await c.db.query<{ blocked: boolean }>(
        "SELECT torchling_governance.public_workflow_node($1,$2::jsonb) AS blocked",
        [c.s.orgId, JSON.stringify(p.nodes)],
      )
    ).rows[0]?.blocked
  )
    throw new EvolutionError(403, "READ_ONLY_PUBLIC_BOT", readOnlyNode);
  const rows = await heads(c),
    members = await memberFacts(c);
  const before = p.mode === "update" ? rows.find((r) => r.workflow_id === p.workflowId) : undefined;
  if (
    p.mode === "update" &&
    (!before || (p.baseVersion !== undefined && before.version !== p.baseVersion))
  )
    throw drift();
  if (p.routeSource === "default" && p.workflowId !== c.team.id)
    invalid("INVALID_ROUTE_SOURCE", "仅原默认流程可以使用默认路由。");
  if (new Set(p.nodes.map((n) => n.nodeId)).size !== p.nodes.length)
    invalid("DUPLICATE_NODE", "节点编号不能重复。");
  for (const n of p.nodes)
    if (!members.some((m) => m.bot === n.assigneeBotId))
      invalid("INVALID_ASSIGNEE", "责任人必须为在任成员。");
  if (
    rows.some(
      (r) =>
        r !== before &&
        (norm(r.name) === norm(p.name) ||
          (p.enabled && r.enabled && (r.route_source ?? "default") === p.routeSource)),
    )
  )
    throw new EvolutionError(409, "WORKFLOW_COLLISION", "名称重复或启用路由已占用。");
  const old = before?.nodes ?? [];
  const nodesDiff = [
    ...p.nodes,
    ...old.filter((o) => !p.nodes.some((n) => o.nodeId === n.nodeId)),
  ].map((n, i) => {
    const prior = old.find((a) => a.nodeId === n.nodeId);
    const op =
      i >= p.nodes.length
        ? "removed"
        : !prior
          ? "added"
          : evolutionDigest(prior) === evolutionDigest(n) && old.indexOf(prior) === i
            ? "unchanged"
            : "modified";
    return {
      op,
      ...n,
      assigneeBotName: members.find((m) => m.bot === n.assigneeBotId)?.name ?? "已离任",
      ...(prior && op === "modified" ? { before: prior } : {}),
    };
  });
  const basis = (
    await c.db.query(
      "SELECT revision,encode(sha256(convert_to(content,'UTF8')),'hex') AS digest FROM torchling_governance.enterprise_standard_versions WHERE org=$1 AND enabled AND revision=(SELECT max(revision) FROM torchling_governance.enterprise_standard_versions WHERE org=$1)",
      [c.s.orgId],
    )
  ).rows;
  const diff = {
    kind: "workflow" as const,
    mode: p.mode,
    workflowId: before?.workflow_id ?? null,
    workflowName: p.name,
    purpose: p.purpose,
    beforeEdition: before?.edition ?? null,
    afterEdition: (before?.edition ?? 0) + 1,
    routeSourceBefore: before ? (before.route_source ?? "default") : null,
    routeSourceAfter: p.routeSource,
    enabledBefore: before?.enabled ?? null,
    enabledAfter: p.enabled,
    nodesDiff,
    inFlightCount: before?.count ?? 0,
    inFlightPolicy: [
      p.enabled ? "启用后新单按新版路由进入。" : "禁用后不接收新单。",
      before && p.routeSource !== (before.route_source ?? "default") ? "路由变更仅影响新单。" : "",
      "在途任务仍按原节点和原物理版本执行。",
      "cross 仅承接外部转入任务，不授予跨组织启动权。",
    ].join(""),
  };
  return {
    base: [before, basis],
    revision: before?.version ?? c.team.revision,
    label: p.name,
    diff,
  };
}
type SkillRow = {
  id: string;
  spaceId: string;
  name: string;
  description: string;
  content: string;
  spaces: string[];
  digest: string;
};
async function catalog({ db, s, team, confirmation }: ProposalContext, id?: string) {
  return (
    await db.query<SkillRow>(
      `SELECT n.id,n."spaceId",n.name,n.description,n.content,encode(sha256(convert_to(n.content,'UTF8')),'hex') AS digest,
 ARRAY(SELECT "spaceId" FROM public.agent_skill_spaces WHERE "skillId"=n.id AND "userId"=$1 ORDER BY "spaceId") AS spaces
 FROM public.agent_skills n WHERE n."userId"=$1 AND n."spaceId" IN ($2,$3) AND n.source='user' AND NOT n."allSpaces"
 AND n."organizationId" IS NULL AND ($4::text IS NULL OR n.id=$4) AND NOT EXISTS(SELECT FROM torchling_governance.skill_center_installs i WHERE i.native_id=n.id)
 ORDER BY n.id` + (confirmation && id ? " FOR UPDATE OF n" : ""),
      [s.userId, s.spaceId, team.home, id ?? null],
    )
  ).rows;
}
export type PreviousBinding = {
  bot: string;
  version: string;
  state: string;
  revision: number;
  params: unknown;
  shared: boolean;
  kind: string;
};
async function bindings({ db, s }: ProposalContext, id: string) {
  return (
    await db.query<PreviousBinding>(
      `WITH recent AS (SELECT DISTINCT ON(stream_id) substring(stream_id from 15) AS bot,digest AS version,
 detail_ref::jsonb->>'state' AS state,rev_after::int AS revision,detail_ref::jsonb->'paramOverrides' AS params,true AS shared,'direct' AS kind
 FROM torchling_governance.a_event WHERE org=$1 AND space_id=$2 AND actor=$3 AND kind='shared-skill' AND object_ref=$4 ORDER BY stream_id,seq DESC)
 SELECT * FROM recent WHERE state<>'unbound' UNION ALL
 SELECT bot_id,version,state,revision,param_overrides,false,bind_kind FROM torchling_governance.bot_skill_bindings
 WHERE org=$1 AND space_id=$2 AND user_id=$3 AND skill=$4 AND state<>'unbound' ORDER BY bot`,
      [s.orgId, s.spaceId, s.userId, id],
    )
  ).rows;
}
async function skillDiff(c: ProposalContext, p: ProposalInput<"skill">) {
  if ((p.mode === "upgrade") !== !!p.skillId || (p.mode === "create" && p.baseDigest))
    invalid("INVALID_SKILL", "升级须提供原技能编号，新建请省略编号和摘要。");
  const { s, team, db } = c;
  const old = p.skillId ? (await catalog(c, p.skillId))[0] : undefined;
  if (p.skillId && !old) throw consent();
  if (p.baseDigest && p.baseDigest !== old?.digest) throw drift();
  const privateOnly = p.availabilityScope === "private_only";
  const origin =
    old?.spaceId ??
    (privateOnly || p.availabilityScope === "expand_to_ai_org" ? team.home : s.spaceId);
  if (
    !origin ||
    (privateOnly && (origin !== team.home || p.targetBotIds.length || old?.spaces.length))
  )
    throw consent();
  const scopeBefore = old ? [...new Set([old.spaceId, ...old.spaces])] : [];
  const addedSpaces =
    !privateOnly && origin !== s.spaceId && !scopeBefore.includes(s.spaceId) ? [s.spaceId] : [];
  const scopeAfter = [...new Set([origin, ...scopeBefore, ...addedSpaces])];
  const parsed = old ? parseSkillMd(old.content) : undefined;
  if (parsed && "error" in parsed) invalid("INVALID_SKILL", "原技能正文格式无效。");
  const content = buildSkillMd({ ...p, frontmatter: parsed?.frontmatter });
  if ("error" in parseSkillMd(content) || content.length > 100000)
    invalid("INVALID_SKILL", "请检查技能名称、说明和正文格式。");
  const afterDigest = hash(content);
  const members = await memberFacts(c);
  const targets = [...new Set(p.targetBotIds)].sort();
  if (targets.length !== p.targetBotIds.length) invalid("DUPLICATE_TARGET", "目标不能重复。");
  for (const id of targets) {
    const m = members.find((m) => m.bot === id);
    if (!m || m.link_space_id || m.disabledBuiltinTools.includes("skill_read")) throw consent();
    if (c.confirmation) {
      await db.query(
        "SELECT pg_advisory_xact_lock(hashtextextended(jsonb_build_array($1::text,$2::text,$3::text)::text,0))",
        [s.orgId, s.spaceId, id],
      );
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        JSON.stringify([s.orgId, s.spaceId, "shared-skills:" + id]),
      ]);
    }
  }
  const previous = old ? await bindings(c, old.id) : [];
  const targetBots = [...new Set([...targets, ...previous.map((b) => b.bot)])]
    .sort()
    .map((botId) => {
      const b = previous.find((x) => x.bot === botId),
        target = targets.includes(botId);
      if (b && target && b.kind !== "direct") throw consent();
      const effect =
        target && (!b || p.remount)
          ? b
            ? "remount"
            : "mount"
          : b && b.version !== afterDigest
            ? "stale_after_upgrade"
            : "unchanged";
      return {
        botId,
        botName: members.find((m) => m.bot === botId)?.name ?? "已离任",
        currentDigest: b?.version ?? null,
        effect,
      };
    });
  const diff = {
    kind: "skill" as const,
    mode: p.mode,
    skillId: p.skillId ?? null,
    skillName: p.name,
    sourceLabel: origin === s.spaceId ? "本组织" : "本人私人工作台",
    beforeDigest: old?.digest ?? null,
    afterDigest,
    fullBodyPreview: content,
    bodyDiffHunks: lineChanges(old?.content, content),
    scopeBefore,
    scopeAfter,
    addedSpaces,
    requiresScopeExpansion: addedSpaces.length > 0,
    remount: p.remount,
    targetBots,
  };
  return {
    base: [old?.digest, previous, scopeBefore],
    revision: team.revision,
    label: p.name,
    diff,
    skill: { old, previous, origin, content },
  };
}

async function plan(c: ProposalContext, kind: EvolutionKind, payload: unknown) {
  switch (kind) {
    case "create_ai_org":
    case "org_charter":
    case "enterprise_standard":
      return governancePlan(c, kind, payload);
    case "workflow":
      return workflowDiff(c, proposalInputs.workflow.parse(payload));
    case "skill":
      return skillDiff(c, proposalInputs.skill.parse(payload));
    case "member_bot":
      return memberDiff(c, proposalInputs.member_bot.parse(payload));
    case "position": {
      const p = proposalInputs.position.parse(payload);
      const position = await loadEffectivePositionSix(
        c.db,
        { ...c.s, botId: p.targetBotId },
        { confirmation: c.confirmation, changes: p.changes, teamId: c.team.id },
      );
      if (p.basePositionRevision !== undefined && p.basePositionRevision !== position.revision)
        throw drift();
      if (position.after.contentDigest === position.before.contentDigest)
        invalid("EMPTY_CHANGE", "请至少调整一栏内容。");
      const m = position.post!;
      const diff = {
        kind: "position" as const,
        targetBotId: p.targetBotId,
        targetBotName: m.name,
        membershipKind: m.membership_kind,
        isLeader: c.team.leader === p.targetBotId,
        rationale: p.rationale,
        beforeRevision: position.revision,
        afterRevision: position.revision + 1,
        beforeDigest: position.before.contentDigest,
        afterDigest: position.after.contentDigest,
        totalLength: position.after.length,
        maxLength: 8192,
        sixFieldsDiff: position.sixFieldsDiff,
      };
      return {
        position,
        base: [m.membership_instance_id, m.link_revision, position.before.contentDigest],
        revision: position.revision,
        label: m.name,
        diff,
      };
    }
  }
}
export async function evolutionPlan(c: ProposalContext, kind: EvolutionKind, payload: unknown) {
  return withDigests(c, await plan(c, kind, payload), payload);
}
function withDigests<T extends { revision: number; base: unknown; diff: unknown }>(
  c: ProposalContext,
  result: T,
  payload: unknown,
) {
  const baseRevision = String(result.revision),
    baseDigest = evolutionDigest([
      c.team.id,
      c.team.revision,
      c.team.member_revision,
      result.base,
      baseRevision,
    ]);
  const diffDigest = evolutionDigest([baseDigest, result.diff, payload]);
  return { result, baseRevision, baseDigest, diffDigest };
}
export type EvolutionPlan = Awaited<ReturnType<typeof evolutionPlan>>;
export async function inspectEvolution(c: ProposalContext) {
  const members = await memberFacts(c);
  const workflows = (await heads(c)).map((r) => ({
    workflowId: r.workflow_id,
    edition: r.edition,
    version: r.version,
    name: r.name,
    purpose: r.purpose,
    routeSource: r.route_source ?? "default",
    enabled: r.enabled,
    nodes: r.nodes,
    inFlightCount: r.count,
  }));
  const skills = (await catalog(c)).map((r) => ({
    skillId: r.id,
    name: r.name,
    digest: r.digest,
    source: r.spaceId === c.s.spaceId ? "本组织" : "本人工作台",
  }));
  const templates = BOT_TEMPLATES.filter(
    (t) => t.profile && t.id !== "BOT-001" && !["ROLE-009", "ROLE-010"].includes(t.profile.role.id),
  ).map((t) => ({ templateId: t.id, name: t.name, version: t.version }));
  const roster = [];
  for (const m of members) {
    const { revision, skills } = await loadEffectivePositionSix(
      c.db,
      { ...c.s, botId: m.bot },
      { teamId: c.team.id },
    );
    roster.push({
      botId: m.bot,
      name: m.name,
      membershipKind: m.link_space_id ? "external_link" : "native",
      currentPositionRevision: revision,
      actualPermissions: {
        ...m.flags,
        disabledBuiltinTools: m.disabledBuiltinTools,
        applications: m.apps,
        drive: m.drive,
      },
      skills: skills.map((x) => ({ id: x.skill, name: x.name, digest: x.version })),
    });
  }
  return {
    teamId: c.team.id,
    orgRevision: c.team.revision,
    memberRevision: c.team.member_revision,
    members: roster,
    workflows,
    skills,
    templates,
  };
}
// These two recommendations use the same pending ledger and replay fence.
// They never mutate a live memory, policy or model on submission.
async function evalDraft(
  c: ProposalContext,
  kind: Exclude<ProposalKind, EvolutionKind>,
  payload: unknown,
) {
  const { db, s, team } = c;
  if (
    team.revoked ||
    s.botId !== team.leader ||
    s.threadId !== team.thread ||
    s.channel !== "native"
  )
    throw accessDenied();
  if (kind === "policy_model_hint") {
    const p = proposalInputs.policy_model_hint.parse(payload);
    const target = await db.query<{ allowed: boolean }>(
      "SELECT torchling_governance.bot_eval_private_target($1::uuid,$2) AS allowed",
      [team.id, p.targetBotId],
    );
    if (target.rows[0]?.allowed !== true)
      throw new EvolutionError(
        403,
        "PRIVATE_MODEL_ONLY",
        "企业公共 Bot 和项目公共 Bot 永久禁止改模型，仅可为本人组织内的私人 Bot 提出建议。",
      );
    await requireEvalRollout({ db, s, teamId: team.id }, c.policies, kind);
    if ("modelConnectionId" in p.change) {
      const pool = await db.query(
        'SELECT 1 FROM torchling_governance.platform_reply_models WHERE "organizationId"=$1 AND id=$2',
        [s.orgId, p.change.modelConnectionId],
      );
      if (pool.rowCount !== 1) throw accessDenied();
    }
    return withDigests(
      c,
      { revision: team.revision, base: p.targetBotId, diff: { kind, ...p } },
      payload,
    );
  }
  await requireEvalRollout({ db, s, teamId: team.id }, c.policies, kind);
  const p = proposalInputs.knowledge_patch.parse(payload);
  const before = (
    await db.query<{ revision: number; digest: string }>(
      `SELECT revision,encode(sha256(convert_to(content,'UTF8')),'hex') AS digest
      FROM public.memory_documents WHERE id=$1 AND "spaceId"=$2 AND "userId"=$3`,
      [p.documentId, s.spaceId, s.userId],
    )
  ).rows[0];
  if (!before) throw accessDenied();
  if (before.revision !== p.baseRevision) throw drift();
  if (before.digest === hash(p.replacement)) invalid("EMPTY_CHANGE", "请实际修订一条知识内容。");
  return withDigests(
    c,
    {
      revision: before.revision,
      base: before.digest,
      diff: { kind, ...p, beforeDigest: before.digest },
    },
    payload,
  );
}
export async function submitEvolution(
  c: ProposalContext,
  kind: ProposalKind,
  input: unknown,
  runId: string,
  toolName: string,
  callId: string,
) {
  const { db, s, team } = c;
  if (
    kind === "skill" &&
    input &&
    typeof input === "object" &&
    isPlatformSkill(
      "skillId" in input ? input.skillId : undefined,
      "sourceKind" in input ? input.sourceKind : undefined,
    )
  )
    throw new EvolutionError(403, platformReadonly.code, platformReadonly.error);
  const personal = !!team.personal,
    scopeKind = personal ? "personal_home" : "ai_org";
  if (
    (personal && !Object.hasOwn(governanceInputs, kind)) ||
    (!personal && (kind === "create_ai_org" || kind === "enterprise_standard"))
  )
    throw accessDenied();
  if (kind === "enterprise_standard" && !team.admin) throw adminRequired();
  const { idempotencyKey, ...payload } = proposalInputs[kind].parse(input);
  let teamId: string | null = personal ? null : team.id;
  if (kind === "org_charter") {
    const p = governanceInputs.org_charter.parse(payload);
    const target = await requireCharterTarget({ ...c, confirmation: false }, p.targetOrgId);
    teamId = target.id;
    Object.assign(payload, { targetOrgId: teamId });
  }
  if (kind === "enterprise_standard") {
    Object.assign(payload, await normalizeEnterpriseStandardPayload(c, payload));
  }
  const draft =
    kind === "knowledge_patch" || kind === "policy_model_hint"
      ? await evalDraft(c, kind, payload)
      : undefined;
  const target = proposalTarget(kind, payload),
    digest = evolutionDigest(payload),
    key = idempotencyKey
      ? normalizeIdempotencyKey(idempotencyKey)
      : proposalKey(runId, toolName, target, digest);
  const tenant = [s.orgId, s.spaceId, teamId, s.userId];
  for (const lock of [
    ["evo-run", s.orgId, s.spaceId, runId],
    ["evo-key", s.orgId, s.spaceId, scopeKind, ...(personal ? [] : [team.id]), s.userId, key],
  ])
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [JSON.stringify(lock)]);
  const prior = (
    await db.query(
      `SELECT id,state,payload_digest,kind,target_ref,expires_at FROM torchling_governance.a_evolution_proposals
 WHERE org=$1 AND space_id=$2 AND (($3::uuid IS NULL AND scope_kind='personal_home') OR (scope_kind='ai_org' AND ai_org_id=$3::uuid)) AND owner_id=$4 AND idempotency_key=$5::uuid`,
      [s.orgId, s.spaceId, personal ? null : team.id, s.userId, key],
    )
  ).rows[0];
  if (prior) {
    if (
      prior.payload_digest !== digest ||
      prior.kind !== kind ||
      (prior.target_ref !== undefined && prior.target_ref !== target)
    )
      throw new EvolutionError(
        409,
        "IDEMPOTENCY_KEY_REUSED",
        "请求编号已用于不同内容。",
        "修改内容时请改用新编号",
      );
    return {
      proposalId: prior.id,
      state: prior.state,
      expiresAt: prior.expires_at,
      replayed: true,
    };
  }
  const counts = (
    await db.query(
      "SELECT count(*)::int AS total,count(*) FILTER(WHERE kind=$4)::int AS same FROM torchling_governance.a_evolution_proposals WHERE org=$1 AND space_id=$2 AND run_id=$3",
      [s.orgId, s.spaceId, runId, kind],
    )
  ).rows[0]!;
  if (counts.total >= 4 || counts.same >= 2)
    throw new EvolutionError(
      429,
      "PROPOSAL_RATE_LIMIT",
      "本轮最多四项，同类最多两项。",
      "请在下一轮继续",
    );
  const { result, baseRevision, baseDigest, diffDigest } =
    kind === "knowledge_patch" || kind === "policy_model_hint"
      ? draft!
      : await evolutionPlan(c, kind, payload);
  const id = randomUUID();
  const row = (
    await db.query(
      `INSERT INTO torchling_governance.a_evolution_proposals
 (org,space_id,ai_org_id,owner_id,original_human_id,required_approver_id,id,kind,thread_id,run_id,tool_call_id,proposer_bot_id,target_ref,
 payload_json,payload_digest,base_revision,base_digest,diff_summary,diff_digest,idempotency_key,requires_scope_expansion,expires_at,scope_kind,admin_epoch)
 VALUES($1,$2,$3::uuid,$4,$4,$4,$5::uuid,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16::jsonb,$17,$18::uuid,$19,clock_timestamp()+interval '30 minutes',$20,$21::bigint) RETURNING expires_at`,
      [
        ...tenant,
        id,
        kind,
        s.threadId,
        runId,
        callId,
        s.botId,
        target,
        JSON.stringify(payload),
        digest,
        baseRevision,
        baseDigest,
        JSON.stringify(result.diff),
        diffDigest,
        key,
        result.diff.kind === "skill" && result.diff.requiresScopeExpansion,
        scopeKind,
        kind === "enterprise_standard" ? team.epoch : null,
      ],
    )
  ).rows[0]!;
  await append(
    db,
    s,
    s.threadId,
    id,
    "evolution-proposed",
    { id: team.id, rev: String(team.revision), digest: diffDigest },
    id,
  );
  return {
    proposalId: id,
    state: "pending",
    expiresAt: row.expires_at,
    replayed: false,
    ...(result.diff.kind === "enterprise_standard"
      ? {
          beforeVersion: result.diff.beforeVersion,
          afterVersion: result.diff.afterVersion,
          title: result.diff.title,
        }
      : {}),
    message: "已生成待审草案，请由负责人在确认卡核对差异。",
  };
}

export { lineChanges };

submitEvolution.issueCreation = issueCreation;
submitEvolution.consumeCreation = consumeCreation;
submitEvolution.evaluateBots = evaluateBots;
