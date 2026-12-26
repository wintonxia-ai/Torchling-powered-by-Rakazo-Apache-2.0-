import type {
  SkillBusinessTag,
  SkillDisplayBadge,
  SkillDisplayInput,
  SkillDisplayLane,
  SkillDisplaySeed,
  SkillGovernanceMeta,
} from "./skill-mount-policy.js";
import { ORG_SKILL_PACKS, resolveSkillGovernanceMeta } from "./skill-mount-policy.js";

export * from "./skill-mount-policy.js";

export type SkillDisplayClass = SkillGovernanceMeta & {
  lane: SkillDisplayLane;
  badge: SkillDisplayBadge;
  tag: SkillBusinessTag;
  tagLabel: string;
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

/** Skills that may be missing from the agent-skill list but must still appear in the center. */
export const SKILL_DISPLAY_SEED: readonly SkillDisplaySeed[] = Object.freeze([
  ...ORG_SKILL_PACKS,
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

export function classifySkillDisplay(input: SkillDisplayInput): SkillDisplayClass {
  const meta = resolveSkillGovernanceMeta(input);
  return { ...meta, lane: meta.sourceLane, badge: meta.sourceBadge, tagLabel: TAG_LABEL[meta.tag] };
}

export function matchesSkillDisplayLane(input: SkillDisplayInput, lane: SkillDisplayLane): boolean {
  return classifySkillDisplay(input).lane === lane;
}

export function stripBuiltinSkillName(name: string): string {
  return name.replace(/^【平台内置】/, "").trim();
}
