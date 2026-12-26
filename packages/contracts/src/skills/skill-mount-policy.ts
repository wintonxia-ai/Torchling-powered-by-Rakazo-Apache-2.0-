/** Shared by the skill center and by both server-side management paths. */
export type SkillDisplayLane = "official" | "enterprise" | "custom" | "trained";
export type SkillDisplayBadge = "官方" | "企业" | "自建" | "自训练";
export type SkillBusinessTag =
  | "reporting"
  | "org-platform"
  | "office-writing"
  | "research"
  | "engineering"
  | "design"
  | "qa"
  | "enterprise-norm"
  | "role-restricted"
  | "general";

export type SkillDisplayInput = {
  id?: string | null;
  slug?: string | null;
  name?: string | null;
  source?: string | null;
  organization?: boolean | null;
  sourceKind?: string | null;
  category?: string | null;
  restrictedRoleOnly?: boolean;
};

export type SkillDisplaySeed = {
  id: string;
  slug?: string;
  name: string;
  description: string;
  lane: "official" | "enterprise";
  tag: SkillBusinessTag;
};

const LANE_BADGE: Record<SkillDisplayLane, SkillDisplayBadge> = {
  official: "官方",
  enterprise: "企业",
  custom: "自建",
  trained: "自训练",
};

export function skillDisplayBadge(lane: SkillDisplayLane): SkillDisplayBadge {
  return LANE_BADGE[lane];
}

export type SkillSourceLane = SkillDisplayLane;

const POLICY_BADGES = {
  main_assistant: "主助手自带",
  admin_only: "管理员专属",
  private_space: "私人空间共享",
  org_skill: "组织技能",
  role_restricted: "限定岗位",
  free_select: "自由选配",
} as const;

export type SkillMountPolicy = keyof typeof POLICY_BADGES;
export type SkillMountPolicyBadge = (typeof POLICY_BADGES)[SkillMountPolicy];

export type SkillGovernanceMeta = {
  sourceLane: SkillSourceLane;
  sourceBadge: SkillDisplayBadge;
  mountPolicy: SkillMountPolicy;
  mountPolicyBadge: SkillMountPolicyBadge;
  consumesSlot: boolean;
  hiddenInCatalog?: boolean;
  canonicalTarget?: string;
  orgPackHint?: string;
};

const evolution = "builtin:org:evolution-regression-loop";
const review = "builtin:torchling:dual-bot-red-blue-review";
const handoff = "builtin:org:multi-seat-handoff-acceptance";

export const ORG_SKILL_PACKS: readonly SkillDisplaySeed[] = Object.freeze([
  {
    id: evolution,
    name: "进化观察与独立评测",
    description: "进化组织专属，进化官归因并提案，评测官独立回归。",
    lane: "official",
    tag: "org-platform",
  },
  {
    id: review,
    name: "双助手正向执行 × 反向审查（红蓝对抗）",
    description: "蓝方执行并提交成果，红方独立审查并提出反证。",
    lane: "enterprise",
    tag: "qa",
  },
  {
    id: "builtin:org:bid-dissection-audit",
    name: "招投标文件拆解与防废标核查",
    description: "招标拆解席 × 方案应答席 × 废标红队席",
    lane: "enterprise",
    tag: "enterprise-norm",
  },
  {
    id: "builtin:org:contract-diff-redline",
    name: "新旧合同逐条找茬对比",
    description: "逐条比对席 × 法务商业风控席 × 谈判策略席",
    lane: "enterprise",
    tag: "enterprise-norm",
  },
  {
    id: "builtin:org:finance-expense-audit",
    name: "财务报销、发票与预算异常初审",
    description: "票据核验席 × 预算对照席 × 合规复核席",
    lane: "enterprise",
    tag: "enterprise-norm",
  },
]);

// Kept out of discovery and grants. Old event IDs still need their original labels and versions.
export const RETIRED_ORG_SKILL_PACKS: readonly SkillDisplaySeed[] = Object.freeze([
  {
    id: handoff,
    name: "多席任务交接与成果验收",
    description: "交付席提交证据，接收席核对交接，验收席复核成果。",
    lane: "enterprise",
    tag: "enterprise-norm",
  },
  {
    id: "builtin:org:ppt-outline-deck",
    name: "演示文稿大纲与汇报页生成",
    description: "策划主笔席 × 视觉排版席 × 听众/投资人红队席",
    lane: "enterprise",
    tag: "design",
  },
  {
    id: "builtin:org:sales-visit-review",
    name: "客户拜访与销售跟进复盘",
    description: "信息提炼席 × 商机诊断席 × 跟进策划席",
    lane: "enterprise",
    tag: "enterprise-norm",
  },
  {
    id: "builtin:org:resume-screen-interview",
    name: "招聘简历快筛与实操面试题生成",
    description: "岗位匹配席 × 实操出题席 × 反偏见复核席",
    lane: "enterprise",
    tag: "enterprise-norm",
  },
]);

const BY_ID: Record<string, { lane: "official" | "enterprise"; tag: SkillBusinessTag }> = {
  "builtin:torchling:guide": { lane: "official", tag: "office-writing" },
  "builtin:Rakazo": { lane: "official", tag: "office-writing" },
  "builtin:office:sales-visit-review": { lane: "official", tag: "reporting" },
  "builtin:office:resume-screen-interview": { lane: "official", tag: "research" },
  "builtin:office:ppt-publication-deck": { lane: "official", tag: "reporting" },
  "builtin:office:meeting-minutes": { lane: "official", tag: "reporting" },
  "builtin:office:email-draft": { lane: "official", tag: "office-writing" },
  "builtin:office:status-report": { lane: "official", tag: "reporting" },
  "builtin:office:task-breakdown": { lane: "official", tag: "office-writing" },
  "builtin:office:research-verify": { lane: "official", tag: "research" },
  "builtin:office:table-reconcile": { lane: "official", tag: "research" },
  "builtin:torchling:humanizer-zh": { lane: "official", tag: "office-writing" },
  "builtin:office:copywriting-dual": { lane: "official", tag: "office-writing" },
  "builtin:office:help-guide-writer": { lane: "official", tag: "office-writing" },
  "builtin:office:live-meeting": { lane: "official", tag: "reporting" },
  "builtin:office:compliance-review": { lane: "enterprise", tag: "enterprise-norm" },
  "builtin:office:plan-review": { lane: "official", tag: "research" },
  "builtin:Interrogate": { lane: "official", tag: "research" },
  "builtin:torchling:owner-plain-briefing": { lane: "official", tag: "reporting" },
  "builtin:torchling:expert-panel-debate": { lane: "official", tag: "org-platform" },
  "builtin:evolution:diagnose-propose": { lane: "official", tag: "org-platform" },
  "builtin:evolution:independent-eval": { lane: "official", tag: "org-platform" },
  "platform:gov:create-ai-org": { lane: "official", tag: "org-platform" },
  "platform:gov:recruit-org-bot": { lane: "official", tag: "org-platform" },
  "platform:gov:design-position-six": { lane: "official", tag: "org-platform" },
  "platform:gov:internal-workflow": { lane: "official", tag: "org-platform" },
  "platform:gov:skill-authoring": { lane: "official", tag: "org-platform" },
  "platform:gov:structured-decision": { lane: "official", tag: "org-platform" },
  "platform:gov:router": { lane: "official", tag: "org-platform" },
  "platform:gov:org-creator": { lane: "official", tag: "org-platform" },
  "torchling-org-creator": { lane: "official", tag: "org-platform" },
  "torchling-bot-creator": { lane: "official", tag: "org-platform" },
  "torchling-skill-creator": { lane: "official", tag: "org-platform" },
  "torchling-routine-orchestrator": { lane: "official", tag: "org-platform" },
  "torchling/skill-engineering": { lane: "enterprise", tag: "engineering" },
  "SK-001": { lane: "official", tag: "office-writing" },
  "SK-002": { lane: "official", tag: "office-writing" },
  "SK-003": { lane: "official", tag: "research" },
  "SK-004": { lane: "official", tag: "office-writing" },
  "SK-005": { lane: "official", tag: "research" },
  "SK-201": { lane: "official", tag: "org-platform" },
  "SK-202": { lane: "official", tag: "org-platform" },
  "builtin:torchling:engineering-standard": { lane: "enterprise", tag: "engineering" },
  "builtin:torchling:ui-craft-standard": { lane: "enterprise", tag: "design" },
  "builtin:torchling:qa-five-gate-testing": { lane: "enterprise", tag: "qa" },
  "builtin:torchling:security-compliance-audit": { lane: "enterprise", tag: "engineering" },
  "builtin:torchling:quote-contract-quick-audit": { lane: "official", tag: "research" },
  "builtin:office:qa-checklist": { lane: "enterprise", tag: "qa" },
  "builtin:office:sculta-3d-parametric-cad": { lane: "enterprise", tag: "role-restricted" },
  "builtin:enterprise-norm-designer": { lane: "enterprise", tag: "enterprise-norm" },
  "platform:gov:charter-and-standards": { lane: "enterprise", tag: "enterprise-norm" },
  "builtin:harness:engineering-gate": { lane: "enterprise", tag: "engineering" },
  "builtin:harness:qa-evidence": { lane: "enterprise", tag: "qa" },
  "builtin:harness:ui-craft": { lane: "enterprise", tag: "design" },
  "SK-101": { lane: "enterprise", tag: "enterprise-norm" },
  "SK-102": { lane: "enterprise", tag: "enterprise-norm" },
  "SK-103": { lane: "enterprise", tag: "enterprise-norm" },
  "SK-104": { lane: "enterprise", tag: "enterprise-norm" },
  "SK-105": { lane: "enterprise", tag: "enterprise-norm" },
  "SK-301": { lane: "enterprise", tag: "design" },
  "SK-302": { lane: "enterprise", tag: "design" },
  "SK-303": { lane: "enterprise", tag: "engineering" },
  "SK-304": { lane: "enterprise", tag: "qa" },
  "SK-305": { lane: "enterprise", tag: "engineering" },
  "SK-601": { lane: "enterprise", tag: "engineering" },
  "SK-602": { lane: "enterprise", tag: "engineering" },
  "SK-603": { lane: "enterprise", tag: "engineering" },
  "SK-604": { lane: "enterprise", tag: "engineering" },
  "SK-701": { lane: "enterprise", tag: "role-restricted" },
  "SK-702": { lane: "enterprise", tag: "role-restricted" },
};

const ID_BY_SLUG = new Map([
  ["requirement-clarification", "SK-001"],
  ["task-planning", "SK-002"],
  ["research-evidence", "SK-003"],
  ["document-writing", "SK-004"],
  ["data-analysis", "SK-005"],
  ["team-composition", "SK-201"],
  ["role-adjustment", "SK-202"],
  ["task-creation", "SK-101"],
  ["task-progress", "SK-102"],
  ["task-handoff", "SK-103"],
  ["delivery-acceptance", "SK-104"],
  ["exception-coordination", "SK-105"],
  ["product-requirements", "SK-301"],
  ["prototype-review", "SK-302"],
  ["software-development", "SK-303"],
  ["software-testing", "SK-304"],
  ["openhands-work-order-handoff", "SK-305"],
  ["engineering-contract", "SK-601"],
  ["repository-binding", "SK-602"],
  ["engineering-evidence", "SK-603"],
  ["engineering-recovery", "SK-604"],
  ["local-hd-image-generation", "SK-701"],
  ["image-to-3d-model", "SK-702"],
  ["torchling-enterprise-norm-designer", "builtin:enterprise-norm-designer"],
]);
const knownIds = new Map(
  [...Object.keys(BY_ID), ...ORG_SKILL_PACKS.map((pack) => pack.id)].map((id) => [
    id.toLowerCase(),
    id,
  ]),
);
function knownId(raw?: string | null) {
  const key = raw?.trim().toLowerCase();
  if (!key) return;
  return (
    knownIds.get(key) ??
    ID_BY_SLUG.get(key) ??
    (/^(?:builtin:|platform:gov:)/.test(key) ? key : undefined)
  );
}

const REDIRECTS = new Map([
  ["builtin:Rakazo", "builtin:torchling:guide"],
  ["builtin:Interrogate", review],
  ["builtin:office:plan-review", review],
  ["builtin:office:qa-checklist", "builtin:torchling:qa-five-gate-testing"],
  ["builtin:evolution:diagnose-propose", evolution],
  ["builtin:evolution:independent-eval", evolution],
  ["SK-001", "builtin:office:task-breakdown"],
  ["SK-002", "builtin:office:task-breakdown"],
  ["SK-003", "builtin:office:research-verify"],
  ["SK-004", "builtin:torchling:humanizer-zh"],
  ["SK-005", "builtin:office:table-reconcile"],
  ["SK-301", "builtin:office:task-breakdown"],
  ["SK-302", "builtin:torchling:ui-craft-standard"],
  ["SK-304", "builtin:torchling:qa-five-gate-testing"],
  ["platform:gov:org-creator", "platform:gov:create-ai-org"],
  ["torchling-org-creator", "platform:gov:create-ai-org"],
  ["torchling-bot-creator", "platform:gov:recruit-org-bot"],
  ["torchling-skill-creator", "platform:gov:skill-authoring"],
]);

const CANONICAL_LABEL: Record<string, string> = {
  "platform:gov:create-ai-org": "建立 AI 组织",
  "platform:gov:recruit-org-bot": "建立与编入 Bot",
  "platform:gov:skill-authoring": "技能编写与换版迭代",
  "builtin:torchling:guide": "炬灵使用指南",
  "builtin:torchling:qa-five-gate-testing": "独立质量测试与五关验收",
};

/** All workflow drafts remain addressable for historical detail reads. */
export const HIDDEN_SKILL_DRAFT_IDS = Object.freeze([
  "SK-001",
  "SK-002",
  "SK-003",
  "SK-004",
  "SK-005",
  "SK-101",
  "SK-102",
  "SK-103",
  "SK-104",
  "SK-105",
  "SK-201",
  "SK-202",
  "SK-301",
  "SK-302",
  "SK-303",
  "SK-304",
  "SK-305",
  "SK-601",
  "SK-602",
  "SK-603",
  "SK-604",
]);

function fallbackLane(input: SkillDisplayInput): { lane: SkillDisplayLane; tag: SkillBusinessTag } {
  if (input.sourceKind === "trained") return { lane: "trained", tag: "general" };
  if (input.sourceKind === "custom") return { lane: "custom", tag: "general" };
  if (input.source === "user" && input.organization)
    return { lane: "enterprise", tag: "enterprise-norm" };
  if (input.source === "user") return { lane: "custom", tag: "general" };
  const category = input.category?.trim();
  if (category === "common") return { lane: "official", tag: "office-writing" };
  if (category === "dynamic_organization") return { lane: "official", tag: "org-platform" };
  if (category === "software_development") return { lane: "enterprise", tag: "engineering" };
  if (category === "enterprise_workflow") return { lane: "enterprise", tag: "enterprise-norm" };
  if (category === "engineering") return { lane: "enterprise", tag: "engineering" };
  const id = `${input.id ?? ""} ${input.slug ?? ""} ${input.name ?? ""}`.toLowerCase();
  if (
    /enterprise|norm|standard|harness|qa-|engineering|ui-craft|security|comfy|sculta|3d|生图|规范/.test(
      id,
    )
  ) {
    return { lane: "enterprise", tag: "enterprise-norm" };
  }
  if (input.sourceKind === "official") return { lane: "enterprise", tag: "enterprise-norm" };
  if (input.source === "plugin") return { lane: "enterprise", tag: "role-restricted" };
  return { lane: "official", tag: "general" };
}

function mountPolicyFor(
  id: string,
  lane: SkillSourceLane,
  tag: SkillBusinessTag,
): SkillMountPolicy {
  if (
    id === "platform:gov:charter-and-standards" ||
    id === "builtin:enterprise-norm-designer" ||
    id === "torchling/skill-engineering"
  )
    return "admin_only";
  if (
    id.startsWith("platform:gov:") ||
    /^torchling-(?:org|bot|skill)-creator$/.test(id) ||
    id === "torchling-routine-orchestrator"
  )
    return "main_assistant";
  if (id.startsWith("builtin:org:") || id.startsWith("builtin:evolution:") || id === review)
    return "org_skill";
  if (id.startsWith("builtin:harness:") || tag === "role-restricted") return "role_restricted";
  if (lane === "custom" || lane === "trained") return "private_space";
  return "free_select";
}

export function resolveSkillGovernanceMeta(
  input: SkillDisplayInput | string,
): SkillGovernanceMeta & { tag: SkillBusinessTag } {
  const skill = typeof input === "string" ? { id: input } : input;
  const id = knownId(skill.id) ?? knownId(skill.slug) ?? "";
  const canonicalTarget = REDIRECTS.get(id);
  const pack = ORG_SKILL_PACKS.find((item) => item.id === id);
  const retired = RETIRED_ORG_SKILL_PACKS.find((item) => item.id === id);
  const { lane, tag } = pack ?? retired ?? BY_ID[id] ?? fallbackLane(skill);
  const policy = mountPolicyFor(id, lane, tag);
  const mountPolicy =
    skill.restrictedRoleOnly && (policy === "free_select" || policy === "private_space")
      ? "role_restricted"
      : policy;
  const hidden = !!retired || !!canonicalTarget || HIDDEN_SKILL_DRAFT_IDS.includes(id);
  const orgPack =
    pack ??
    (mountPolicy === "org_skill"
      ? ORG_SKILL_PACKS.find((item) => item.id === canonicalTarget)
      : undefined);
  return {
    tag,
    sourceLane: lane,
    sourceBadge: skillDisplayBadge(lane),
    mountPolicy,
    mountPolicyBadge: POLICY_BADGES[mountPolicy],
    consumesSlot:
      mountPolicy === "free_select" ||
      mountPolicy === "private_space" ||
      (mountPolicy === "role_restricted" && !id.startsWith("builtin:harness:")),
    ...(hidden ? { hiddenInCatalog: true } : {}),
    ...(canonicalTarget ? { canonicalTarget } : {}),
    ...(orgPack ? { orgPackHint: orgPack.description } : {}),
  };
}

export function skillMountDenial(
  meta: SkillGovernanceMeta,
  action: string,
  access: { roleAuthorized?: boolean; privateAuthorized?: boolean } = {},
) {
  const deny = (error: string) => ({ code: "MOUNT_POLICY_DENIED" as const, error });
  if (meta.mountPolicy === "org_skill")
    return deny("多 Bot 组织技能随 AI 组织成套加载，不占 5 槽，不支持在单个 Bot 散挂。");
  if (meta.hiddenInCatalog && action === "mount") {
    const replacement =
      ORG_SKILL_PACKS.find((pack) => pack.id === meta.canonicalTarget)?.name ??
      CANONICAL_LABEL[meta.canonicalTarget ?? ""];
    return deny(
      replacement
        ? `该历史技能已归并至「${replacement}」，请在技能中心查看。既有历史绑定不受影响。`
        : "该历史技能已归并，请在技能中心选用新版技能。既有历史绑定不受影响。",
    );
  }
  switch (meta.mountPolicy) {
    case "main_assistant":
      return deny("主助手自带技能为只读原件，不可手动挂载、停用或卸载。");
    case "admin_only":
      return deny("管理员专属技能仅限企业管理员在私人主助手中按需读取，不可挂载到普通业务 Bot。");
    case "role_restricted":
      if (!access.roleAuthorized || !meta.consumesSlot)
        return deny("限定岗位技能仅限企业管理员按岗位授权，终端门禁由本机自动加载。");
      break;
    case "private_space":
      if (!access.privateAuthorized)
        return deny(
          "私人空间技能仅限本人私人助手与本人自建 AI 组织内部共享，禁止挂载到公共或他人 Bot。",
        );
      break;
  }
}
