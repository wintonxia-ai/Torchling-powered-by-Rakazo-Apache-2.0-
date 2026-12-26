import type {
  AgentSkillCatalogEntry,
  SkillBusinessTag,
  SkillDisplayClass,
  SkillDisplayLane,
  SkillMountPolicy,
  TorchSkillCatalog,
  TorchSkillDetail,
  TorchSkillSummary,
} from "@rakazo/contracts";
import { classifySkillDisplay, SKILL_DISPLAY_SEED, stripBuiltinSkillName } from "@rakazo/contracts";
import type { LucideIcon } from "lucide-react";
import {
  Building2,
  Code2,
  FileText,
  Lock,
  Palette,
  PenLine,
  Scale,
  Search,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

export type SkillSourceFilter = "all" | SkillDisplayLane;
export type SkillPolicyFilter =
  | "all"
  | Extract<SkillMountPolicy, "main_assistant" | "org_skill" | "role_restricted" | "free_select">;
export type SkillRowDensity = "comfortable" | "compact";

export type SkillCenterItem = {
  id: string;
  name: string;
  description: string;
  slug?: string;
  version?: string;
  catalog?: TorchSkillSummary;
  agent?: AgentSkillCatalogEntry & { content?: string };
  meta: SkillDisplayClass;
};

export const SOURCE_FILTERS: readonly { id: SkillSourceFilter; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "official", label: "官方" },
  { id: "enterprise", label: "企业" },
  { id: "custom", label: "自建" },
  { id: "trained", label: "自训练" },
];

export const POLICY_FILTERS: readonly { id: SkillPolicyFilter; label: string }[] = [
  { id: "all", label: "全部层级" },
  { id: "main_assistant", label: "主助手自带" },
  { id: "org_skill", label: "组织技能" },
  { id: "role_restricted", label: "限定岗位" },
  { id: "free_select", label: "自由选配" },
];

const TAG_ICON: Record<SkillBusinessTag, LucideIcon> = {
  reporting: FileText,
  "org-platform": Building2,
  "office-writing": PenLine,
  research: Search,
  engineering: Code2,
  design: Palette,
  qa: ShieldCheck,
  "enterprise-norm": Scale,
  "role-restricted": Lock,
  general: Sparkles,
};

export function skillTagIcon(tag: SkillBusinessTag): LucideIcon {
  return TAG_ICON[tag];
}

export function policyDotClass(policy: SkillMountPolicy): string {
  if (policy === "main_assistant") return "bg-tone-gold";
  if (policy === "org_skill") return "bg-tone-sky";
  if (policy === "role_restricted") return "bg-tone-violet";
  if (policy === "admin_only") return "bg-warning";
  if (policy === "private_space") return "bg-muted-foreground";
  return "bg-tone-jade";
}

export function policyBadgeVariant(
  policy: SkillMountPolicy,
): "gold" | "sky" | "violet" | "jade" | "warning" | "secondary" {
  if (policy === "main_assistant") return "gold";
  if (policy === "org_skill") return "sky";
  if (policy === "role_restricted") return "violet";
  if (policy === "admin_only") return "warning";
  if (policy === "private_space") return "secondary";
  return "jade";
}

export function skillExamplePhrase(
  item: SkillCenterItem,
  detail?: TorchSkillDetail | null,
): string {
  const sample = detail?.item?.cases[0]?.input?.trim();
  if (sample) return sample;
  return `请用「${item.name}」帮我：${item.description}`;
}

export function skillPrimaryAction(
  item: SkillCenterItem,
  detail?: TorchSkillDetail | null,
): { label: string; kind: "experience" | "org" | "mount" | "remove" | "role" | "review" } {
  if (
    detail?.canReview &&
    (item.catalog?.state === "submitted" || item.meta.mountPolicy === "admin_only")
  )
    return { label: "审核并启用", kind: "review" };
  switch (item.meta.mountPolicy) {
    case "main_assistant":
      return { label: "去主助手直接体验", kind: "experience" };
    case "org_skill":
      return { label: "给 AI 组织成套启用", kind: "org" };
    case "role_restricted":
      return { label: "申请开通岗位权限", kind: "role" };
    case "admin_only":
      return { label: "审核并启用", kind: "review" };
    default:
      if (
        detail?.privateSpace &&
        detail.activeVersion === item.catalog?.version &&
        detail.installed
      )
        return { label: "从私人工作台移除", kind: "remove" };
      return { label: "装给我的助手", kind: "mount" };
  }
}

export function skillSeatSteps(item: SkillCenterItem): string[] {
  if (item.meta.mountPolicy !== "org_skill") return [];
  const hint = item.meta.orgPackHint ?? item.description;
  const seats = hint
    .split(/[×xX、，,]/)
    .map((part) => part.replace(/席$/, "").trim())
    .filter(Boolean);
  if (seats.length >= 2) return seats.slice(0, 3);
  return ["提出需求席", "协作执行席", "验收复核席"].slice(0, 3);
}

export function skillBoundaryText(item: SkillCenterItem): string {
  switch (item.meta.mountPolicy) {
    case "main_assistant":
      return "主助手自带技能为只读原件，不可手动挂载、停用或卸载。治理变更须本人确认。";
    case "org_skill":
      return "多 Bot 组织技能随 AI 组织成套加载，不占 5 槽，不支持在单个 Bot 散挂。";
    case "role_restricted":
      return "限定岗位技能仅限企业管理员按岗位授权，终端门禁由本机自动加载。";
    case "admin_only":
      return "管理员专属技能仅限企业管理员在私人主助手中按需读取，不可挂载到普通业务 Bot。";
    case "private_space":
      return "私人空间技能仅限本人私人助手与本人自建 AI 组织内部共享。";
    default:
      return "在授权范围内由助手按任务选择。请勿提交密钥、证件号或其他敏感原文。";
  }
}

export function skillMountedScope(item: SkillCenterItem, detail?: TorchSkillDetail | null): string {
  if (item.meta.mountPolicy === "main_assistant") return "已随主助手自带，无需另行装配。";
  if (item.meta.mountPolicy === "org_skill") return "随已启用的 AI 组织成套加载。";
  if (detail?.installed || item.catalog?.installed) return "已装配到当前私人工作台。";
  if (detail?.loads?.length) {
    const bots = [...new Set(detail.loads.map((load) => load.bot))];
    return `最近读取该技能的助手：${bots.join("、")}。`;
  }
  return "尚未装配。可按治理层级启用或申请权限。";
}

const OFFICE_SEARCH_ALIASES: Record<string, string> = {
  "ppt-publication-deck": "ppt pptx slides deck 幻灯片",
  "email-draft": "email mail smtp inbox 邮件",
  "meeting-minutes": "meeting minutes notes 纪要",
  "status-report": "weekly monthly report 周报 月报",
  "table-reconcile": "excel sheet spreadsheet csv 表格",
};

function officeSearchAliases(item: SkillCenterItem) {
  const keys = [item.slug, item.id].filter(Boolean) as string[];
  return keys
    .flatMap((key) =>
      Object.entries(OFFICE_SEARCH_ALIASES)
        .filter(([slug]) => key === slug || key.endsWith(`:${slug}`) || key.includes(slug))
        .map(([, aliases]) => aliases),
    )
    .join(" ");
}

function matchesQuery(item: SkillCenterItem, query: string) {
  if (!query) return true;
  return [
    item.name,
    item.description,
    item.slug,
    item.id,
    officeSearchAliases(item),
    item.meta.tagLabel,
    item.meta.badge,
    item.meta.mountPolicyBadge,
  ]
    .join(" ")
    .toLowerCase()
    .includes(query);
}

function pushUnique(map: Map<string, SkillCenterItem>, item: SkillCenterItem) {
  if (item.meta.hiddenInCatalog) return;
  if (!map.has(item.id)) map.set(item.id, item);
}

export function collectSkillCenterItems(input: {
  catalog?: TorchSkillCatalog | null;
  agents?: readonly AgentSkillCatalogEntry[] | null;
  trained?: readonly { skill: string; name: string }[] | null;
}): SkillCenterItem[] {
  const map = new Map<string, SkillCenterItem>();
  const latest = new Map<string, TorchSkillSummary>();
  for (const item of input.catalog?.items ?? [])
    if (!latest.has(item.id)) latest.set(item.id, item);
  for (const item of latest.values()) {
    const meta = classifySkillDisplay({
      ...item,
      source: "builtin",
      restrictedRoleOnly: item.mountPolicy === "role_restricted",
    });
    pushUnique(map, {
      id: item.id,
      name: stripBuiltinSkillName(item.name),
      description: item.description,
      slug: item.slug,
      version: item.version,
      catalog: item,
      meta,
    });
  }
  for (const seed of SKILL_DISPLAY_SEED) {
    const meta = classifySkillDisplay(seed);
    pushUnique(map, {
      id: seed.id,
      name: seed.name,
      description: seed.description,
      slug: seed.slug,
      meta,
    });
  }
  for (const agent of input.agents ?? []) {
    if (agent.source === "plugin") continue;
    const trained = input.trained?.some((row) => row.skill === agent.id);
    const meta = classifySkillDisplay({
      id: agent.id,
      name: agent.name,
      source: agent.source,
      organization: agent.organization,
      sourceKind: trained ? "trained" : undefined,
    });
    const name = agent.source === "user" ? agent.name : stripBuiltinSkillName(agent.name);
    pushUnique(map, {
      id: agent.id,
      name,
      description: agent.description,
      agent,
      meta,
    });
  }
  for (const row of input.trained ?? []) {
    const meta = classifySkillDisplay({ id: row.skill, name: row.name, sourceKind: "trained" });
    pushUnique(map, {
      id: row.skill,
      name: row.name,
      description: "在对话中训练保存的个人技能。",
      meta,
    });
  }
  return [...map.values()];
}

export function filterSkillCenterItems(
  items: readonly SkillCenterItem[],
  source: SkillSourceFilter,
  policy: SkillPolicyFilter,
  query: string,
): SkillCenterItem[] {
  const search = query.trim().toLowerCase();
  return items.filter((item) => {
    if (source !== "all" && item.meta.lane !== source) return false;
    if (policy !== "all" && item.meta.mountPolicy !== policy) return false;
    return matchesQuery(item, search);
  });
}

export function countBySource(
  items: readonly SkillCenterItem[],
): Record<SkillSourceFilter, number> {
  return {
    all: items.length,
    official: items.filter((item) => item.meta.lane === "official").length,
    enterprise: items.filter((item) => item.meta.lane === "enterprise").length,
    custom: items.filter((item) => item.meta.lane === "custom").length,
    trained: items.filter((item) => item.meta.lane === "trained").length,
  };
}
