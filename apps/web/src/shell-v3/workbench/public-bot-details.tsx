import { SectionHeading } from "@rakazo/ui-web";
import { ChevronDown, History } from "lucide-react";
import { useReplyProfile } from "../../lib/models/reply-model";
import type { PublicGuide } from "../../pages/shell/chat/PublicBotGuide";
import type { Turn } from "../../pages/shell/chat/private-chat/history";
import { presentSlashSkill } from "../../pages/shell/composer/slash-skill-display";
import { usePolicy } from "../../pages/torchling/permissions/client";

const DEV_JARGON_PATTERNS: readonly RegExp[] = [
  /生效认知与规范概览/gu,
  /第\s*3\s*层六栏要点/gu,
  /性格走后台调度控制[^。\n]*/gu,
  /日常对话不全文注入[^。\n]*/gu,
  /下轮预组装八层上下文/gu,
  /下轮预组装[^。\n]*/gu,
  /按需\s*skill_read/giu,
  /\bskill_read\b/giu,
  /\b(?:scratchpad_list|task_catalog|RuntimeSnapshot|personalityRevision|six_levels)\b/giu,
  /\b(?:torchrole-[a-z0-9_-]+|torchling-role-[a-z0-9_-]+|platform:gov:[a-z0-9_-]+)\b/giu,
  /\b[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]+)+\b/giu,
  /\b[0-9a-f]{12,64}\b/giu,
  /\d+\s*条认知/gu,
  /排除\s*\d+\s*版/gu,
];

const TECHNICAL_SKILL_RE =
  /^(?:skill_read|torchrole-|torchling-role-|platform:|builtin:|[0-9a-f]{12,64}$)/iu;

/**
 * Strips developer diagnostics, raw dotted event identifiers (e.g. `parking.lease.submitted`),
 * tool names (`skill_read`), and 12+ character hex hashes from user-facing public Bot copy.
 * Always returns plain text (rendered via React text nodes, 0 XSS).
 */
export function sanitizePublicBotText(raw: string | null | undefined): string {
  if (!raw) return "";
  let text = raw;
  for (const pattern of DEV_JARGON_PATTERNS) {
    text = text.replace(pattern, " ");
  }
  return text
    .replace(/[（(]\s*[)）]/gu, "")
    .replace(/[`*_#]+/gu, "")
    .replace(/[ \t\u3000]+/gu, " ")
    .replace(/\s*([，,、；;。！？])\s*/gu, "$1")
    .replace(/([，,、；;])\1+/gu, "$1")
    .replace(/^[，,、；;\s]+|[，,、；;\s]+$/gu, "")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

export function extractPublicBotSkills({
  composerSkills,
  roleSkillFields,
}: {
  composerSkills?: readonly { id?: string; name: string; key?: string; description?: string }[];
  roleSkillFields?: readonly (string | null | undefined)[];
}): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  const push = (raw: string | null | undefined) => {
    if (!raw) return;
    const trimmed = raw.trim();
    if (!trimmed || TECHNICAL_SKILL_RE.test(trimmed)) return;
    const cleaned = sanitizePublicBotText(trimmed);
    if (!cleaned || TECHNICAL_SKILL_RE.test(cleaned)) return;
    if (seen.has(cleaned)) return;
    seen.add(cleaned);
    names.push(cleaned);
  };
  for (const skill of composerSkills ?? []) {
    if (!skill?.name || TECHNICAL_SKILL_RE.test(skill.name.trim())) continue;
    const display = presentSlashSkill(skill);
    push(display.title);
  }
  for (const field of roleSkillFields ?? []) {
    if (!field) continue;
    for (const part of field.split(/[、,，\n]/u)) {
      push(part);
    }
  }
  return names;
}

export function formatPublicModelPolicy(
  profileLabel?: string | null,
  auditModel?: string | null,
): string {
  const raw = (profileLabel?.trim() || auditModel?.trim() || "自动路由").replace(
    /（管理员设定）$/u,
    "",
  );
  if (raw === "正在读取模型…") return "读取中…";
  const cleaned = sanitizePublicBotText(raw) || "自动路由";
  return `${cleaned}（管理员设定）`;
}

export type PublicBotCardsProps = {
  duties: string[];
  skills: string[];
  modelLabel: string;
  standardVersion?: string | null;
};

export function PublicBotReadOnlyCards({
  duties,
  skills,
  modelLabel,
  standardVersion,
}: PublicBotCardsProps) {
  const cleanedDuties = [...new Set(duties.map(sanitizePublicBotText).filter(Boolean))];
  const cleanedVersion = sanitizePublicBotText(standardVersion) || "现行企业规范";
  return (
    <div className="space-y-3" data-testid="public-bot-readonly-cards">
      <details
        open
        data-testid="public-bot-duties-card"
        className="group rounded-xl border bg-card/85 p-3"
      >
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-body-sm font-semibold">
          <span>岗位能帮你做什么</span>
          <ChevronDown
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
          />
        </summary>
        <div className="mt-2 space-y-1.5 text-label leading-relaxed text-muted-foreground">
          {cleanedDuties.length > 0 ? (
            cleanedDuties.map((line) => (
              <p key={line} className="whitespace-pre-wrap break-words">
                {line}
              </p>
            ))
          ) : (
            <p>可协助解答本岗位相关咨询与日常业务问题。</p>
          )}
        </div>
      </details>

      <section
        aria-label="已开通能力 / 技能"
        data-testid="public-bot-skills-card"
        className="rounded-xl border bg-card/85 p-3"
      >
        <SectionHeading variant="label" className="mb-2 text-foreground">
          已开通能力 / 技能
        </SectionHeading>
        {skills.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5">
            {skills.map((skill) => (
              <li
                key={skill}
                className="rounded-full border bg-muted/60 px-2.5 py-0.5 text-caption text-foreground"
              >
                {skill}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-label text-muted-foreground">日常问答与岗位咨询</p>
        )}
      </section>

      <section
        aria-label="运行说明（只读）"
        data-testid="public-bot-runtime-card"
        className="rounded-xl border bg-card/85 p-3"
      >
        <SectionHeading variant="label" className="mb-2 text-foreground">
          运行说明（只读）
        </SectionHeading>
        <dl className="space-y-1.5 text-label">
          <div className="flex items-start justify-between gap-3">
            <dt className="shrink-0 text-muted-foreground">当前模型</dt>
            <dd className="wrap-anywhere text-end text-foreground">{modelLabel}</dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="shrink-0 text-muted-foreground">企业规范</dt>
            <dd className="wrap-anywhere text-end text-foreground">{cleanedVersion}</dd>
          </div>
        </dl>
      </section>
    </div>
  );
}

export function PublicBotHistoryList({
  turns,
  summary,
}: {
  turns?: readonly Turn[];
  summary?: string;
}) {
  const completed = (turns ?? [])
    .filter((turn) => turn.state === "done" && turn.text.trim())
    .slice(-10)
    .reverse();
  const fallbackSummary = sanitizePublicBotText(summary);
  return (
    <section aria-label="历史话题" data-testid="public-bot-history" className="space-y-2 pt-1">
      <div className="flex items-center gap-1.5">
        <History aria-hidden className="size-4 text-tone-gold" />
        <SectionHeading variant="title">历史话题</SectionHeading>
      </div>
      {completed.length > 0 ? (
        <div className="space-y-2">
          {completed.map((turn) => {
            const title =
              sanitizePublicBotText(turn.text.split(/[：。！？\n]/u)[0]?.slice(0, 32)) ||
              "会话记录";
            const preview = sanitizePublicBotText(turn.answer?.slice(0, 100));
            return (
              <article key={turn.id} className="rounded-xl border bg-card/80 p-2.5 text-label">
                <p className="break-words font-medium text-foreground">{title}</p>
                {preview && (
                  <p className="mt-1 line-clamp-2 break-words text-caption text-muted-foreground">
                    {preview}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      ) : fallbackSummary ? (
        <article className="rounded-xl border bg-card/80 p-2.5 text-label">
          <p className="break-words text-muted-foreground">{fallbackSummary}</p>
        </article>
      ) : (
        <p className="text-label text-muted-foreground">首轮问答完成后会在这里归纳话题。</p>
      )}
    </section>
  );
}

export function usePublicBotComposerSkills(bot: string, enabled = true) {
  const v3 = import.meta.env.VITE_TORCHLING_V3 === "1";
  const { query } = usePolicy(
    `bots/${encodeURIComponent(bot)}/composer`,
    Boolean(bot && enabled && v3),
  );
  return query.isError ? undefined : query.data?.skills;
}

export function PublicBotServiceSummary({
  bot,
  projectId,
  guide,
  turns,
  summary,
}: {
  bot: string;
  projectId?: string;
  guide?: PublicGuide | null;
  turns?: readonly Turn[];
  summary?: string;
}) {
  const model = useReplyProfile(bot, projectId ?? null);
  const composerSkills = usePublicBotComposerSkills(bot, true);
  const duties = [guide?.responsibilities, guide?.description, guide?.collaboration].filter(
    (v): v is string => Boolean(v?.trim()),
  );
  const skills = extractPublicBotSkills({ composerSkills });
  return (
    <div className="space-y-3 wrap-anywhere text-body-sm">
      <PublicBotReadOnlyCards
        duties={duties}
        skills={skills}
        modelLabel={formatPublicModelPolicy(model.label)}
      />
      <PublicBotHistoryList turns={turns} summary={summary} />
    </div>
  );
}
