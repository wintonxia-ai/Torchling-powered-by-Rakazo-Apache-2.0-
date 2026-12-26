import type { BotAvatarSet } from "@rakazo/contracts";
import {
  Badge,
  BotAvatar,
  Button,
  SectionHeading,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@rakazo/ui-web";
import { ChevronDown, History, Settings } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { TorchlingModal } from "../../components/TorchlingModal";
import { useReplyProfile } from "../../lib/models/reply-model";
import type { PublicGuide } from "../../pages/shell/chat/PublicBotGuide";
import type { Turn } from "../../pages/shell/chat/private-chat/history";
import { presentSlashSkill } from "../../pages/shell/composer/slash-skill-display";
import { usePolicy } from "../../pages/torchling/permissions/client";
import { useKeepAliveActive } from "../KeepAliveHost";
import { AccessLost } from "./target";
import type { Focus } from "./use-insight";
import { useInsight } from "./use-insight";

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
    <div
      className="min-w-0 max-w-full space-y-3 overflow-x-hidden"
      data-testid="public-bot-readonly-cards"
    >
      <details
        open
        data-testid="public-bot-duties-card"
        className="group min-w-0 max-w-full overflow-x-hidden rounded-xl border bg-card/85 p-3"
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
        className="min-w-0 max-w-full overflow-x-hidden rounded-xl border bg-card/85 p-3"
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
        className="min-w-0 max-w-full overflow-x-hidden rounded-xl border bg-card/85 p-3"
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
    <section
      aria-label="历史话题"
      data-testid="public-bot-history"
      className="min-w-0 max-w-full space-y-2 overflow-x-hidden pt-1"
    >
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
              <article
                key={turn.id}
                className="min-w-0 max-w-full overflow-x-hidden rounded-xl border bg-card/80 p-2.5 text-label"
              >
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
    <div className="min-w-0 max-w-full space-y-3 wrap-anywhere overflow-x-hidden text-body-sm">
      <PublicBotReadOnlyCards
        duties={duties}
        skills={skills}
        modelLabel={formatPublicModelPolicy(model.label)}
      />
      <PublicBotHistoryList turns={turns} summary={summary} />
    </div>
  );
}

type PublicRuntime = {
  conversationId?: string;
  persona: string | null;
  roles: { name: string; fields: (string | null)[] }[];
  rules: { source: string; version: string }[];
  topics: { id: string; title: string }[];
  audit: { model: string | null };
};

export function PublicBotWorkbenchRail({
  uid,
  bot,
  name,
  projectId,
  badge,
  guide,
  turns,
  summary,
  color,
  avatarSet,
  admin = false,
  onManage,
}: {
  uid: string;
  bot: string;
  name: string;
  projectId?: string;
  badge?: string;
  guide?: PublicGuide | null;
  turns?: readonly Turn[];
  summary?: string;
  color?: string;
  avatarSet?: BotAvatarSet;
  admin?: boolean;
  onManage: () => void;
}) {
  const model = useReplyProfile(bot, projectId ?? null);
  const focus: Focus = { uid, bot, project: projectId, service: true };
  const canReadContext = admin === true;
  const insight = useInsight<PublicRuntime>(focus, "context", undefined, canReadContext);
  const runtime = canReadContext ? insight.data?.data : undefined;
  const standardVersion = runtime?.rules.find((rule) => rule.source === "企业规范")?.version;
  const topics = runtime?.topics?.slice(0, 3) ?? [];
  const roleMeta = (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge variant="violet">{badge ?? (projectId ? "项目助手" : "公共 Bot")}</Badge>
      <span className="inline-flex items-center gap-1 text-caption text-muted-foreground">
        <span aria-hidden className="size-2 rounded-full bg-tone-jade" />
        在线
      </span>
    </div>
  );
  const manageButton = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      data-testid="bot-settings-button"
      onClick={onManage}
      className="shrink-0 gap-1.5 rounded-full px-2.5 text-label font-medium whitespace-nowrap"
    >
      <Settings aria-hidden className="size-3.5" />
      管理
    </Button>
  );
  return (
    <div className="min-w-0 max-w-full space-y-3 overflow-x-hidden text-body-sm">
      <section
        aria-label="岗位名片"
        data-testid="public-bot-living-card"
        className="torch-card-elevated min-w-0 max-w-full space-y-3 overflow-x-hidden rounded-2xl p-4"
      >
        <div className="flex w-full min-w-0 items-start gap-3">
          <div className="shrink-0">
            <BotAvatar
              size={44}
              identity={bot}
              color={guide?.color ?? color ?? "teal"}
              avatarSet={guide?.avatarSet ?? avatarSet ?? "rakazo"}
            />
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="min-w-0">
              <p
                data-testid="public-bot-detail-name"
                className="max-w-full break-words text-body-md font-semibold leading-snug"
                title={name}
              >
                {name}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">{roleMeta}</div>
              <div className="ms-auto shrink-0 whitespace-nowrap">{manageButton}</div>
            </div>
          </div>
        </div>
      </section>
      {topics.length > 0 ? (
        <section
          aria-label="共享摘要"
          data-testid="workbench-ledger-card"
          className="min-w-0 max-w-full space-y-2 overflow-x-hidden rounded-xl border bg-card/85 p-3.5"
        >
          <p className="font-semibold text-foreground">共享摘要</p>
          {topics.map((topic) => (
            <p key={topic.id} className="truncate text-muted-foreground" title={topic.title}>
              {topic.title}
            </p>
          ))}
        </section>
      ) : (
        <PublicBotHistoryList turns={turns} summary={summary} />
      )}
      <dl className="min-w-0 max-w-full divide-y overflow-x-hidden rounded-xl border bg-card/80 px-4 text-body-sm">
        {[
          ["模型", formatPublicModelPolicy(model.label, runtime?.audit.model)],
          ["企业规范", sanitizePublicBotText(standardVersion) || "现行企业规范"],
          ["岗位", projectId ? "项目助手" : "公共 Bot"],
        ].map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 py-2.5">
            <dt className="shrink-0 text-muted-foreground">{label}</dt>
            <dd className="min-w-0 truncate text-end" title={value}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function PublicBotManageDialog({
  uid,
  bot,
  name,
  projectId,
  admin = false,
  guide,
  open,
  onOpenChange,
}: {
  uid: string;
  bot: string;
  name: string;
  projectId?: string;
  admin?: boolean;
  guide?: PublicGuide | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const slotActive = useKeepAliveActive();
  const [tab, setTab] = useState("persona");
  const identity = `${bot}:${projectId ?? ""}`;
  const seen = useRef(identity);
  const model = useReplyProfile(bot, projectId ?? null);
  const composerSkills = usePublicBotComposerSkills(bot, open && slotActive);
  const focus: Focus = { uid, bot, project: projectId, service: true };
  const canReadContext = admin === true;
  const insight = useInsight<PublicRuntime>(
    focus,
    "context",
    undefined,
    canReadContext && open && slotActive,
  );
  const denied = canReadContext && (insight.revoked || insight.error instanceof AccessLost);
  const runtime = canReadContext ? insight.data?.data : undefined;
  const duties = [
    guide?.responsibilities,
    guide?.description,
    guide?.collaboration,
    ...(runtime?.roles ?? []).flatMap((role) => [role.fields[1], role.fields[0]]),
    runtime?.persona,
  ].filter((value): value is string => Boolean(value?.trim()));
  const skills = extractPublicBotSkills({
    composerSkills,
    roleSkillFields: (runtime?.roles ?? []).map((role) => role.fields[4]),
  });
  const standardVersion = runtime?.rules.find((rule) => rule.source === "企业规范")?.version;
  useEffect(() => {
    if (!slotActive && open) onOpenChange(false);
  }, [slotActive, open, onOpenChange]);
  useEffect(() => {
    if (seen.current !== identity) {
      seen.current = identity;
      onOpenChange(false);
    }
  }, [identity, onOpenChange]);
  useEffect(() => {
    if (denied && open) onOpenChange(false);
  }, [denied, open, onOpenChange]);
  const shown = open && slotActive && !denied;
  return (
    <TorchlingModal
      open={shown}
      size="lg"
      title={`管理「${name}」`}
      subtitle="原地查看岗位说明、技能、运行规范与批准记录。"
      testId="bot-settings-dialog"
      onClose={() => onOpenChange(false)}
      footer={
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          完成
        </Button>
      }
    >
      <Tabs value={tab} onValueChange={setTab} className="min-w-0">
        <TabsList variant="line" className="flex w-full min-w-0 flex-wrap">
          <TabsTrigger value="persona">工作人设</TabsTrigger>
          <TabsTrigger value="skills">技能与权限</TabsTrigger>
          <TabsTrigger value="approvals">批准与变更记录</TabsTrigger>
          <TabsTrigger value="runtime">运行与规范</TabsTrigger>
        </TabsList>
        <TabsContent value="persona" className="mt-4 min-w-0 space-y-3">
          <PublicBotReadOnlyCards
            duties={[...new Set(duties)]}
            skills={skills}
            modelLabel={formatPublicModelPolicy(model.label, runtime?.audit.model)}
            standardVersion={standardVersion}
          />
        </TabsContent>
        <TabsContent value="skills" className="mt-4 min-w-0">
          <section
            data-testid="public-bot-skills-card"
            className="min-w-0 rounded-xl border bg-card/85 p-3"
          >
            <SectionHeading variant="label" className="mb-2 text-foreground">
              已开通能力 / 技能
            </SectionHeading>
            {skills.length > 0 ? (
              <ul className="flex flex-wrap gap-1.5">
                {skills.map((skill) => (
                  <li
                    key={skill}
                    className="rounded-full border bg-muted/60 px-2.5 py-0.5 text-caption"
                  >
                    {skill}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-label text-muted-foreground">日常问答与岗位咨询</p>
            )}
          </section>
        </TabsContent>
        <TabsContent value="approvals" className="mt-4 min-w-0 space-y-3">
          <p className="text-body-sm text-muted-foreground">
            助手提议建组织、改规则或申请高敏操作后的审批记录会留在这里，支持随时回滚
          </p>
          <p className="text-body-sm text-muted-foreground">暂无批准或变更记录</p>
        </TabsContent>
        <TabsContent value="runtime" className="mt-4 min-w-0 space-y-3">
          <section className="space-y-1 rounded-xl border bg-card/70 p-4">
            <SectionHeading variant="label">当前生效企业规范版本</SectionHeading>
            <p className="text-tone-jade">
              {sanitizePublicBotText(standardVersion) || "现行企业规范"}
            </p>
          </section>
          <section className="space-y-1 rounded-xl border bg-card/70 p-4">
            <SectionHeading variant="label">当前模型</SectionHeading>
            <p>{formatPublicModelPolicy(model.label, runtime?.audit.model)}</p>
          </section>
          {admin && runtime?.persona ? (
            <details
              data-testid="admin-tech-diagnostics"
              className="rounded-xl border border-dashed bg-muted/30 p-3"
            >
              <summary className="cursor-pointer text-label font-medium text-muted-foreground">
                技术诊断（仅管理员）
              </summary>
              <p className="mt-3 whitespace-pre-wrap break-words text-body-sm text-muted-foreground">
                {sanitizePublicBotText(runtime.persona) || "暂无补充说明"}
              </p>
            </details>
          ) : null}
        </TabsContent>
      </Tabs>
    </TorchlingModal>
  );
}
