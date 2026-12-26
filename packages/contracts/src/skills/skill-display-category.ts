/** Single display taxonomy for skill center, pickers and badges. IDs stay unchanged. */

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

export type SkillDisplayClass = {
  lane: SkillDisplayLane;
  badge: SkillDisplayBadge;
  tag: SkillBusinessTag;
  tagLabel: string;
};

export type SkillDisplayInput = {
  id?: string | null;
  slug?: string | null;
  name?: string | null;
  source?: string | null;
  organization?: boolean | null;
  sourceKind?: string | null;
  category?: string | null;
};

export type SkillDisplaySeed = {
  id: string;
  slug?: string;
  name: string;
  description: string;
  lane: "official" | "enterprise";
  tag: SkillBusinessTag;
};

const TAG_LABEL: Record<SkillBusinessTag, string> = {
  reporting: "汇报沟通",
  "org-platform": "组织与平台",
  "office-writing": "办公写作",
  research: "调研分析",
  engineering: "开发规范",
  design: "设计规范",
  qa: "测试规范",
  "enterprise-norm": "企业规范",
  "role-restricted": "岗位受限",
  general: "通用工作",
};

const LANE_BADGE: Record<SkillDisplayLane, SkillDisplayBadge> = {
  official: "官方",
  enterprise: "企业",
  custom: "自建",
  trained: "自训练",
};

export const OFFICIAL_BUSINESS_TAGS: readonly SkillBusinessTag[] = [
  "reporting",
  "org-platform",
  "office-writing",
  "research",
];

export const ENTERPRISE_BUSINESS_TAGS: readonly SkillBusinessTag[] = [
  "engineering",
  "design",
  "qa",
  "enterprise-norm",
  "role-restricted",
];

function classified(lane: SkillDisplayLane, tag: SkillBusinessTag): SkillDisplayClass {
  return { lane, badge: LANE_BADGE[lane], tag, tagLabel: TAG_LABEL[tag] };
}

const BY_ID: Record<string, { lane: "official" | "enterprise"; tag: SkillBusinessTag }> = {
  "builtin:torchling:guide": { lane: "official", tag: "office-writing" },
  "builtin:Rakazo": { lane: "official", tag: "office-writing" },
  "builtin:office:meeting-minutes": { lane: "official", tag: "reporting" },
  "builtin:office:email-draft": { lane: "official", tag: "office-writing" },
  "builtin:office:status-report": { lane: "official", tag: "reporting" },
  "builtin:office:task-breakdown": { lane: "official", tag: "office-writing" },
  "builtin:office:research-verify": { lane: "official", tag: "research" },
  "builtin:office:table-reconcile": { lane: "official", tag: "research" },
  "builtin:torchling:humanizer-zh": { lane: "official", tag: "office-writing" },
  "builtin:office:copywriting-dual": { lane: "official", tag: "office-writing" },
  "builtin:office:help-guide-writer": { lane: "official", tag: "office-writing" },
  "builtin:office:compliance-review": { lane: "official", tag: "office-writing" },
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
  "builtin:torchling:dual-bot-red-blue-review": { lane: "enterprise", tag: "qa" },
  "builtin:torchling:engineering-standard": { lane: "enterprise", tag: "engineering" },
  "builtin:torchling:ui-craft-standard": { lane: "enterprise", tag: "design" },
  "builtin:torchling:qa-five-gate-testing": { lane: "enterprise", tag: "qa" },
  "builtin:torchling:security-compliance-audit": { lane: "enterprise", tag: "engineering" },
  "builtin:torchling:quote-contract-quick-audit": { lane: "enterprise", tag: "enterprise-norm" },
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

const BY_SLUG: Record<string, { lane: "official" | "enterprise"; tag: SkillBusinessTag }> = {
  "requirement-clarification": { lane: "official", tag: "office-writing" },
  "task-planning": { lane: "official", tag: "office-writing" },
  "research-evidence": { lane: "official", tag: "research" },
  "document-writing": { lane: "official", tag: "office-writing" },
  "data-analysis": { lane: "official", tag: "research" },
  "team-composition": { lane: "official", tag: "org-platform" },
  "role-adjustment": { lane: "official", tag: "org-platform" },
  "torchling-org-creator": { lane: "official", tag: "org-platform" },
  "torchling-bot-creator": { lane: "official", tag: "org-platform" },
  "torchling-skill-creator": { lane: "official", tag: "org-platform" },
  "torchling-routine-orchestrator": { lane: "official", tag: "org-platform" },
  "torchling/skill-engineering": { lane: "enterprise", tag: "engineering" },
  "task-creation": { lane: "enterprise", tag: "enterprise-norm" },
  "task-progress": { lane: "enterprise", tag: "enterprise-norm" },
  "task-handoff": { lane: "enterprise", tag: "enterprise-norm" },
  "delivery-acceptance": { lane: "enterprise", tag: "enterprise-norm" },
  "exception-coordination": { lane: "enterprise", tag: "enterprise-norm" },
  "product-requirements": { lane: "enterprise", tag: "design" },
  "prototype-review": { lane: "enterprise", tag: "design" },
  "software-development": { lane: "enterprise", tag: "engineering" },
  "software-testing": { lane: "enterprise", tag: "qa" },
  "openhands-work-order-handoff": { lane: "enterprise", tag: "engineering" },
  "engineering-contract": { lane: "enterprise", tag: "engineering" },
  "repository-binding": { lane: "enterprise", tag: "engineering" },
  "engineering-evidence": { lane: "enterprise", tag: "engineering" },
  "engineering-recovery": { lane: "enterprise", tag: "engineering" },
  "local-hd-image-generation": { lane: "enterprise", tag: "role-restricted" },
  "image-to-3d-model": { lane: "enterprise", tag: "role-restricted" },
  "torchling-enterprise-norm-designer": { lane: "enterprise", tag: "enterprise-norm" },
};

/** Skills that may be missing from the agent-skill list but must still appear in the center. */
export const SKILL_DISPLAY_SEED: readonly SkillDisplaySeed[] = Object.freeze([
  {
    id: "platform:gov:create-ai-org",
    name: "建立 AI 组织",
    description: "明确组织目标、初始纲领和成员分工。",
    lane: "official",
    tag: "org-platform",
  },
  {
    id: "platform:gov:recruit-org-bot",
    name: "建立与编入 Bot",
    description: "建立 Bot 或编入已有 Bot，核对权限和费用。",
    lane: "official",
    tag: "org-platform",
  },
  {
    id: "platform:gov:design-position-six",
    name: "设计岗位六栏",
    description: "明确岗位职责、边界、验收标准和技能要求。",
    lane: "official",
    tag: "org-platform",
  },
  {
    id: "platform:gov:internal-workflow",
    name: "内部工作流规划与优化",
    description: "优化内部工作流，明确节点负责人和交接条件。",
    lane: "official",
    tag: "org-platform",
  },
  {
    id: "platform:gov:skill-authoring",
    name: "技能编写与换版迭代",
    description: "编写或更新技能，核对适用范围和授权。",
    lane: "official",
    tag: "org-platform",
  },
  {
    id: "platform:gov:structured-decision",
    name: "结构化决策呈报",
    description: "遇关键分歧、风险取舍或人工拍板节点时，提交结构化决策供负责人一键拍板。",
    lane: "official",
    tag: "org-platform",
  },
  {
    id: "platform:gov:org-creator",
    slug: "torchling-org-creator",
    name: "AI 组织起草",
    description: "在私人主 Bot 起草 AI 组织、成员和流程方案，须本人确认。",
    lane: "official",
    tag: "org-platform",
  },
  {
    id: "torchling-bot-creator",
    name: "创建新 Bot",
    description: "起草并配置新的 AI Bot 与岗位职责方案。",
    lane: "official",
    tag: "org-platform",
  },
  {
    id: "torchling-skill-creator",
    name: "技能编写与封装",
    description: "将操作步骤整理为可复用的标准工作技能。",
    lane: "official",
    tag: "org-platform",
  },
  {
    id: "torchling-routine-orchestrator",
    name: "例行任务编排",
    description: "配置按周期自动执行的巡检、提醒与汇报任务。",
    lane: "official",
    tag: "org-platform",
  },
  {
    id: "builtin:evolution:diagnose-propose",
    name: "进化官 · 归因与改进提案",
    description: "从可复现错题定位原因，提出一项可验证、可回滚的修改。",
    lane: "official",
    tag: "org-platform",
  },
  {
    id: "builtin:evolution:independent-eval",
    name: "进化评测官 · 独立回归",
    description: "只读比较原版和候选版，记录回归证据与未验证项。",
    lane: "official",
    tag: "org-platform",
  },
  {
    id: "builtin:enterprise-norm-designer",
    slug: "torchling-enterprise-norm-designer",
    name: "企业规范设计技能",
    description: "管理员在私人主 Bot 设计企业规范并提交确认卡。",
    lane: "enterprise",
    tag: "enterprise-norm",
  },
  {
    id: "platform:gov:charter-and-standards",
    name: "起草与调整企业规范与组织纲领",
    description: "按权限调整组织纲领或调整企业规范。",
    lane: "enterprise",
    tag: "enterprise-norm",
  },
  {
    id: "builtin:harness:engineering-gate",
    name: "工程执行门禁",
    description: "核对授权范围、变更与回退证据。",
    lane: "enterprise",
    tag: "engineering",
  },
  {
    id: "builtin:harness:qa-evidence",
    name: "独立验收取证",
    description: "锁定预期并逐项核验实测证据。",
    lane: "enterprise",
    tag: "qa",
  },
  {
    id: "builtin:harness:ui-craft",
    name: "界面与交互复核",
    description: "核对多宽度布局与键盘交互。",
    lane: "enterprise",
    tag: "design",
  },
  {
    id: "builtin:office:sculta-3d-parametric-cad",
    name: "3D 参数化建模",
    description: "设备与场站草模、装配检查和多格式导出。",
    lane: "enterprise",
    tag: "role-restricted",
  },
]);

export function skillBusinessTagLabel(tag: SkillBusinessTag): string {
  return TAG_LABEL[tag];
}

export function skillDisplayBadge(lane: SkillDisplayLane): SkillDisplayBadge {
  return LANE_BADGE[lane];
}

function lookupMapped(id?: string | null, slug?: string | null) {
  const key = id?.trim();
  if (key && BY_ID[key]) return BY_ID[key];
  const slugKey = slug?.trim().toLowerCase();
  if (slugKey && BY_SLUG[slugKey]) return BY_SLUG[slugKey];
  if (key && BY_SLUG[key.toLowerCase()]) return BY_SLUG[key.toLowerCase()];
  return undefined;
}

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

export function classifySkillDisplay(input: SkillDisplayInput): SkillDisplayClass {
  if (input.sourceKind === "trained") return classified("trained", "general");
  if (input.source === "user" && !input.organization && input.sourceKind !== "official") {
    return classified("custom", "general");
  }
  if (input.source === "user" && input.organization) {
    return classified("enterprise", "enterprise-norm");
  }
  const mapped = lookupMapped(input.id, input.slug);
  if (mapped) return classified(mapped.lane, mapped.tag);
  const fallback = fallbackLane(input);
  return classified(fallback.lane, fallback.tag);
}

export function matchesSkillDisplayLane(input: SkillDisplayInput, lane: SkillDisplayLane): boolean {
  return classifySkillDisplay(input).lane === lane;
}

export function stripBuiltinSkillName(name: string): string {
  return name.replace(/^【平台内置】/, "").trim();
}
