import { classifySkillDisplay } from "@rakazo/contracts";
import {
  enterpriseNormDesigner,
  governanceSkillCatalog,
  organizationCreator,
} from "@rakazo/contracts/stage-a";

export type SlashSkillInput = {
  id?: string;
  name: string;
  key?: string;
  description?: string;
};

export type SlashSkillDisplay = {
  title: string;
  summary: string;
  /** Keywords kept for `/` filtering (includes hidden internal slug/key so typing `/torch` still matches). */
  searchText: string;
};

type BuiltinPresentation = {
  title: string;
  summary: string;
};

const BUILTIN_BY_ID = new Map<string, BuiltinPresentation>([
  [
    organizationCreator.id,
    {
      title: "AI 组织起草",
      summary: organizationCreator.description,
    },
  ],
  [
    enterpriseNormDesigner.id,
    {
      title: enterpriseNormDesigner.name,
      summary: enterpriseNormDesigner.description,
    },
  ],
  ...governanceSkillCatalog.map((item): [string, BuiltinPresentation] => [
    item.skill,
    {
      title: item.name.replace(/^【平台内置】/, ""),
      summary: item.description || item.shortPurpose,
    },
  ]),
]);

const BUILTIN_BY_SLUG = new Map<string, BuiltinPresentation>([
  [
    organizationCreator.name.toLowerCase(),
    {
      title: "AI 组织起草",
      summary: organizationCreator.description,
    },
  ],
  [
    enterpriseNormDesigner.slug.toLowerCase(),
    {
      title: enterpriseNormDesigner.name,
      summary: enterpriseNormDesigner.description,
    },
  ],
  [
    "torchling-bot-creator",
    {
      title: "创建新 Bot",
      summary: "起草并配置新的 AI Bot 与岗位职责方案。",
    },
  ],
  [
    "torchling-skill-creator",
    {
      title: "技能编写与封装",
      summary: "将操作步骤整理为可复用的标准工作技能。",
    },
  ],
  [
    "torchling-routine-orchestrator",
    {
      title: "例行任务编排",
      summary: "配置按周期自动执行的巡检、提醒与汇报任务。",
    },
  ],
  [
    "torchling/skill-engineering",
    {
      title: "技能规范与工程辅助",
      summary: "协助校验技能结构、适用范围与版本规范。",
    },
  ],
]);

const INTERNAL_SLUG_RE = /^(?:torchling[-_/]|builtin:|platform:|torchrole-)/i;
const HAS_HAN_RE = /\p{Script=Han}/u;

export function isInternalSkillSlug(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (INTERNAL_SLUG_RE.test(trimmed)) return true;
  return !HAS_HAN_RE.test(trimmed) && /^[a-z][a-z0-9]*(?:[-_/:][a-z0-9]+){2,}$/i.test(trimmed);
}

function summarizeText(raw: string | undefined): string {
  const cleaned = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  const firstSentence = cleaned.split(/(?<=[。！？.!?])\s*/u)[0] ?? cleaned;
  return firstSentence.length > 48 ? `${firstSentence.slice(0, 47)}…` : firstSentence;
}

function deriveChineseTitle(description: string | undefined): string {
  const cleaned = (description ?? "").replace(/\s+/g, " ").trim();
  if (!cleaned || !HAS_HAN_RE.test(cleaned)) return "官方技能";
  const clause = cleaned.split(/[，,。！？；;：:]/u)[0]?.trim() ?? "";
  if (clause.length >= 2 && clause.length <= 20) return clause;
  return `${cleaned.slice(0, 18)}…`;
}

export function presentSlashSkill(skill: SlashSkillInput): SlashSkillDisplay {
  const rawName = skill.name.trim();
  const rawKey = skill.key?.trim() ?? "";
  const rawId = skill.id?.trim() ?? "";
  const rawDescription = skill.description?.trim() ?? "";

  const matched =
    (rawId ? BUILTIN_BY_ID.get(rawId) : undefined) ??
    BUILTIN_BY_SLUG.get(rawName.toLowerCase()) ??
    (rawKey ? BUILTIN_BY_SLUG.get(rawKey.toLowerCase()) : undefined);

  let title: string;
  let summary: string;

  if (matched) {
    title = matched.title;
    summary = summarizeText(rawDescription) || matched.summary;
  } else if (isInternalSkillSlug(rawName)) {
    title = deriveChineseTitle(rawDescription);
    summary =
      summarizeText(rawDescription) ||
      `当前岗位已装备的${classifySkillDisplay({ id: rawId, slug: rawKey || rawName }).badge}技能`;
  } else {
    title = rawName || deriveChineseTitle(rawDescription);
    summary = summarizeText(rawDescription) || "当前会话可用的已装备技能";
  }

  const searchText = [title, summary, rawName, rawKey, rawDescription]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return { title, summary, searchText };
}
