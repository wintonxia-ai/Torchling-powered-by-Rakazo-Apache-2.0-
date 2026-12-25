import type { Bot, BotAvatarSet } from "@rakazo/contracts";
import { BOT_NAME_MAX_LENGTH, parseBotAvatarValue } from "@rakazo/contracts";
import { defaultPosition, supplementalInstructions } from "@rakazo/core";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldError,
  Input,
} from "@rakazo/ui-web";
import { useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Briefcase,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Pencil,
  Sparkles,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { AvatarStudioPopover } from "../../pages/shell/bots/avatar-studio-popover";
import { DescriptionGroup } from "../../pages/shell/bots/bot-settings-sections";
import { InstructionSettings } from "../../pages/shell/bots/instruction-settings";
import type { Directory } from "../directory";
import { archivePrivateBot } from "../navigation-cache";
import { useWorkspace } from "../workspace-context";
import type { Card, Roster } from "./target";
import { readWorkbench } from "./target";
import type { Focus } from "./use-insight";
import { useInsight } from "./use-insight";

type Look = { color: string; avatarSet?: BotAvatarSet };
type Identity = Pick<Bot, "spaceId" | "id" | "name" | "color" | "avatarSet">;
type Edit = { name: string } | Look;

function useProfileDirectory(bot: Identity) {
  const {
    data: { uid },
  } = useWorkspace();
  const client = useQueryClient();
  const queries = useSpaceQueries();
  return (edit: Edit) => {
    const roster = ["torchling", "workbench", uid];
    const directory = ["torchling", "directory", uid];
    const update = (card: Card) => {
      if (card.botId !== bot.id || card.spaceId !== bot.spaceId) return card;
      if ("name" in edit) return { ...card, name: edit.name };
      const value = parseBotAvatarValue(edit.color);
      return {
        ...card,
        color: edit.color,
        avatarSet: edit.avatarSet ?? card.avatarSet,
        avatarUrl: value.kind === "image" ? value.imageUrl : null,
        shape: value.kind === "shape" ? value.shapeIndex : null,
      };
    };
    // Ignore reads started before the mutation committed. Publish the result
    // immediately, then reconcile other fields through authorized reads.
    for (const queryKey of [roster, directory])
      void client.cancelQueries({ queryKey, exact: true });
    client.setQueryData<Roster>(
      roster,
      (old) =>
        old && {
          ...old,
          personal: old.personal.map(update),
          supervision: old.supervision.map(update),
          organizations: old.organizations.map((team) => ({
            ...team,
            bots: team.bots.map(update),
          })),
        },
    );
    client.setQueryData<Directory>(directory, (old) => {
      if (!old) return old;
      if (!("name" in edit)) return old;
      const rename = <T extends { id: string }>(item: T) =>
        item.id === bot.id ? { ...item, name: edit.name } : item;
      return { ...old, bots: old.bots.map(rename), publicBots: old.publicBots.map(rename) };
    });
    for (const queryKey of [
      roster,
      directory,
      ["org-studio", uid, bot.spaceId, "roster"],
      queries.bots.list.key(),
      queries.bots.get.queryKey({ input: { botId: bot.id } }),
    ]) {
      void client.invalidateQueries({ queryKey });
    }
  };
}

type ProfileProps = {
  bot: Identity;
  /** Inline living-card layout places avatar left, name+meta center, actions right. */
  layout?: "stacked" | "inline";
  meta?: ReactNode;
  actions?: ReactNode;
} & (
  | { assignment: string; onSaved?: never }
  | { assignment?: never; onSaved: (updated: Bot) => void }
);

export function ProfileIdentity({
  bot,
  assignment,
  onSaved,
  layout = "stacked",
  meta,
  actions,
}: ProfileProps) {
  const {
    data: { uid },
  } = useWorkspace();
  const publish = useProfileDirectory(bot);
  const [draft, setDraft] = useState<string>();
  const [queued, queue] = useState<Look>();
  const errorId = useId();
  const save = useSave({
    save: async (edit: Edit, rpc) => {
      if (assignment === undefined) return rpc.bots.update({ botId: bot.id, ...edit });
      const result = await readWorkbench<{
        uid: string;
        assignmentId: string;
        botId: string;
        spaceId: string;
      }>(uid, `/supervision/${encodeURIComponent(assignment)}?profile=1`, undefined, {
        botId: bot.id,
        spaceId: bot.spaceId,
        ...edit,
      });
      if (
        result.assignmentId !== assignment ||
        result.botId !== bot.id ||
        result.spaceId !== bot.spaceId
      )
        throw Error("岗位授权已变更");
    },
    failed: "Bot 档案保存失败",
    onSaved: (updated, edit) => {
      if (updated) onSaved?.(updated);
      publish(edit);
      if ("name" in edit) setDraft(undefined);
    },
  });
  // The studio emits on each pick. Preserve the latest selection while the
  // previous write finishes, including a set change followed by a color.
  const look = queued ?? (save.pending && save.input && "color" in save.input ? save.input : bot);
  useEffect(() => {
    if (queued && !save.pending) {
      queue(undefined);
      save.run(queued);
    }
  }, [queued, save]);
  const name = draft?.trim() ?? "";
  const error = !name
    ? "请输入 Bot 名称"
    : name.length > BOT_NAME_MAX_LENGTH
      ? `名称不能超过 ${BOT_NAME_MAX_LENGTH} 个字符`
      : undefined;
  function commit() {
    if (error || save.pending) return;
    if (name === bot.name) setDraft(undefined);
    else save.run({ name });
  }
  const avatar = (
    <AvatarStudioPopover
      value={look.color}
      avatarSet={look.avatarSet ?? bot.avatarSet}
      identity={bot.id}
      size={56}
      alwaysShowEditBadge
      disabled={save.pending && !!save.input && "name" in save.input}
      onChange={(color, avatarSet) => queue({ color, avatarSet: avatarSet ?? look.avatarSet })}
    />
  );
  const nameControl =
    draft === undefined ? (
      <Button
        variant="ghost"
        className={
          layout === "inline"
            ? "-ms-1.5 h-auto min-w-0 max-w-full shrink justify-start gap-1.5 px-1.5 py-0.5 text-left text-heading3 font-semibold leading-snug whitespace-normal"
            : "h-auto min-w-0 max-w-full shrink text-heading3 font-semibold leading-snug whitespace-normal"
        }
        aria-label={`修改 Bot 名称，当前为${bot.name}`}
        disabled={save.pending}
        onClick={() => setDraft(bot.name)}
      >
        <span
          data-testid="living-card-bot-name"
          className="min-w-0 line-clamp-2 break-words text-left"
          title={bot.name}
        >
          {bot.name}
        </span>
        <Pencil
          aria-hidden="true"
          className="mt-0.5 size-3.5 shrink-0 self-start text-muted-foreground"
        />
      </Button>
    ) : (
      <div className="w-full min-w-0">
        <Input
          aria-label="Bot 名称"
          autoFocus
          value={draft}
          readOnly={save.pending}
          aria-invalid={!!error}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => setDraft(event.target.value)}
          onFocus={(event) => event.target.select()}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || save.pending) return;
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setDraft(undefined);
            } else if (event.key === "Enter") {
              event.preventDefault();
              commit();
            }
          }}
        />
        {error && (
          <FieldError id={errorId} className="mt-1">
            {error}
          </FieldError>
        )}
      </div>
    );
  if (layout === "inline") {
    return (
      <div className="flex w-full items-start gap-3">
        <div className="shrink-0">{avatar}</div>
        <div className="min-w-0 flex-1 space-y-1.5 text-left">
          <div className="min-w-0">{nameControl}</div>
          {(meta || actions) && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              {meta ? <div className="min-w-0">{meta}</div> : null}
              {actions ? <div className="ms-auto shrink-0 whitespace-nowrap">{actions}</div> : null}
            </div>
          )}
        </div>
      </div>
    );
  }
  return (
    <>
      {avatar}
      {nameControl}
    </>
  );
}

export function ArchivePrivateBot({ bot }: { bot: Bot }) {
  const { data } = useWorkspace();
  const navigate = useNavigate();
  const [confirm, ask] = useState(false);
  const client = useQueryClient();
  const archive = useSave({
    save: (_, rpc) => {
      const origin = window.location.href;
      return archivePrivateBot(
        client,
        data.uid,
        bot.spaceId,
        bot.id,
        () => rpc.bots.archive({ botId: bot.id }),
        (next) => {
          const search = new URLSearchParams({ spaceId: bot.spaceId });
          if (window.location.href === origin)
            navigate(
              next ? `/app/${encodeURIComponent(next)}?${search}` : `/w/workbench?${search}`,
              {
                replace: true,
              },
            );
        },
      );
    },
    failed: "归档失败，请刷新档案后重试",
    closesScreen: true,
  });
  return (
    <div className="border-t pt-4">
      <Button variant="destructive-secondary" className="w-full" onClick={() => ask(true)}>
        <Archive data-icon="inline-start" />
        归档私人 Bot
      </Button>
      {confirm && (
        <ConfirmDialog
          title="归档私人 Bot？"
          confirmLabel="确认归档"
          busy={archive.pending}
          onCancel={() => ask(false)}
          onConfirm={() => archive.run()}
          description={
            <span className="wrap-anywhere">
              「{bot.name}」将从工作台移除，正在执行的任务会停止，定时任务会暂停。历史对话会保留。
            </span>
          }
        />
      )}
    </div>
  );
}

/**
 * High-recognition rounded card summarizing the Bot's working persona (instructions & bio).
 * Clicking opens the clean BotSettingsDialog when editable; read-only views cannot write.
 */
export function BotPersonaCard({
  bot,
  editable,
  onOpenSettings,
}: {
  bot: Bot;
  editable: boolean;
  onOpenSettings?: () => void;
}) {
  const customInstructions = supplementalInstructions(bot.instructions).trim();
  const summarySource = customInstructions || bot.description?.trim() || "";
  const updatedLabel = bot.updatedAt
    ? `更新于 ${new Date(bot.updatedAt).toLocaleDateString("zh-CN")}`
    : null;
  const content = (
    <div className="flex w-full items-center justify-between gap-2.5 text-left">
      <div className="flex min-w-0 items-start gap-2.5">
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-tone-violet/15 text-tone-violet">
          <Sparkles aria-hidden className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate font-semibold text-foreground">工作人设</span>
            {!editable && (
              <Badge variant="outline" className="text-caption">
                只读
              </Badge>
            )}
          </div>
          <p className="mt-0.5 line-clamp-2 text-caption text-muted-foreground">
            {summarySource ||
              (editable ? "点击查看所属岗位、补充个人偏好与对外简介" : "暂未设置额外工作人设")}
          </p>
          {updatedLabel && (
            <p className="mt-1 text-caption text-muted-foreground/80">{updatedLabel}</p>
          )}
        </div>
      </div>
      {editable && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
    </div>
  );

  if (editable && onOpenSettings) {
    return (
      <section aria-label="工作人设" data-testid="bot-persona-card">
        <button
          type="button"
          data-testid="bot-persona-open"
          onClick={onOpenSettings}
          className="w-full cursor-pointer rounded-2xl border bg-card/85 px-4 py-3.5 text-body-sm shadow-xs transition-colors hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-ring"
        >
          {content}
        </button>
      </section>
    );
  }

  return (
    <section
      aria-label="工作人设"
      data-testid="bot-persona-card"
      className="rounded-2xl border bg-card/85 px-4 py-3.5 text-body-sm shadow-xs"
    >
      {content}
    </section>
  );
}

type PositionInsight = {
  roles?: {
    name: string;
    roleId?: string;
    revision?: number;
    fields: (string | null)[];
  }[];
};

const D2_POSITION_SECTIONS = [
  { index: 0, label: "岗位定位" },
  { index: 1, label: "核心职责" },
  { index: 2, label: "边界与禁区" },
  { index: 3, label: "交付与验收标准" },
] as const;

function fallbackPositionRole(bot: Bot, isMain: boolean) {
  const position = defaultPosition(isMain ? "ROLE-001" : undefined);
  return {
    name: isMain ? "私人主助手 · 标准岗位" : `${bot.name} · 通用协助岗位`,
    fields: [
      isMain ? position.positioning : `${bot.name} · ${position.positioning}`,
      position.responsibilities.join("\n"),
      position.boundaries.join("\n"),
      position.acceptanceCriteria.join("\n"),
    ],
  };
}

function plainDutySummary(
  positioning: string | null | undefined,
  responsibilities: string | null | undefined,
  fallback?: string,
) {
  const text = positioning?.trim() ?? "";
  if (text) {
    const parts = text.split(/\s*·\s*/u);
    if (parts.length > 1) {
      const rest = parts.slice(1).join(" · ").trim();
      if (rest) return rest;
    }
    return text;
  }
  const firstDuty = responsibilities
    ?.split(/\r?\n/u)
    .map((line) => line.replace(/^[-•]\s*/u, "").trim())
    .find(Boolean);
  return firstDuty || fallback?.trim() || "按所属岗位职责与安全边界协助处理工作。";
}

function BotPositionSection({
  bot,
  focus,
  isMain,
  canManagePosition,
  onCloseDialog,
}: {
  bot: Bot;
  focus?: Focus;
  isMain: boolean;
  canManagePosition: boolean;
  onCloseDialog: () => void;
}) {
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState(false);
  const insight = useInsight<PositionInsight>(
    focus ?? { uid: "", bot: bot.id },
    "context",
    undefined,
    Boolean(focus),
  );
  const liveRole = insight.data?.data?.roles?.[0];
  const role =
    liveRole && Array.isArray(liveRole.fields) && liveRole.fields.some((field) => field?.trim())
      ? liveRole
      : fallbackPositionRole(bot, isMain);
  const summary = plainDutySummary(role.fields[0], role.fields[1], bot.description);

  return (
    <section
      aria-label="所属岗位"
      data-testid="bot-settings-position-card"
      className="space-y-3 rounded-xl border bg-muted/35 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-tone-jade/15 text-tone-jade">
            <Briefcase aria-hidden className="size-4" />
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-body-sm font-semibold text-foreground">所属岗位</h3>
              <Badge variant="outline" className="text-caption">
                只读
              </Badge>
            </div>
            <p data-testid="bot-position-name" className="text-body-sm font-medium text-foreground">
              {role.name}
            </p>
            <p
              data-testid="bot-position-summary"
              className="text-caption leading-relaxed text-muted-foreground"
            >
              {summary}
            </p>
          </div>
        </div>
        {canManagePosition && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-testid="bot-position-manage-button"
            className="shrink-0 gap-1 whitespace-nowrap"
            onClick={() => {
              onCloseDialog();
              navigate(`/w/org/ai-orgs/bots/${encodeURIComponent(bot.id)}?panel=positions`);
            }}
          >
            去岗位管理调整
            <ExternalLink aria-hidden className="size-3" />
          </Button>
        )}
      </div>

      <div className="border-t border-border/60 pt-2">
        <button
          type="button"
          data-testid="bot-position-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md py-1 text-left text-label font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span>{expanded ? "收起岗位职责" : "查看完整岗位职责"}</span>
          <ChevronDown
            aria-hidden
            className={`size-4 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`}
          />
        </button>
        {expanded && (
          <div className="mt-2.5 space-y-3 border-t border-border/50 pt-2.5">
            <dl data-testid="bot-position-details" className="space-y-2.5 text-label">
              {D2_POSITION_SECTIONS.map(({ index, label }) => (
                <div key={label} className="space-y-0.5">
                  <dt className="font-medium text-foreground">{label}</dt>
                  <dd className="whitespace-pre-wrap wrap-anywhere leading-relaxed text-muted-foreground">
                    {role.fields[index]?.trim() || "暂未配置"}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="text-caption text-muted-foreground/85">
              岗位职责与安全红线由所属岗位层统一生效，个人设置中仅支持查看，不可删改。
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * Clean modal dialog splitting read-only D2 position duties (upper) from personal D3
 * communication preferences (lower, blank by default) and external bio, preserving all RPC guards.
 */
export function BotSettingsDialog({
  bot,
  open,
  editable,
  focus,
  isMain = false,
  canManagePosition = false,
  onOpenChange,
  onSaved,
}: {
  bot: Bot;
  open: boolean;
  editable: boolean;
  focus?: Focus;
  isMain?: boolean;
  canManagePosition?: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (updated: Bot) => void;
}) {
  const ids = useId();
  const queries = useSpaceQueries();
  const [draft, setDraft] = useState<string>();
  const card = useSave({
    save: (description: string, rpc) => rpc.bots.update({ botId: bot.id, description }),
    stale: [queries.bots.list.key(), queries.bots.get.queryKey({ input: { botId: bot.id } })],
    failed: "对外简介保存失败",
    onSaved: (updated, value) => {
      setDraft((current) => (current?.trim() === value ? undefined : current));
      onSaved(updated);
    },
  });
  if (!editable) return null;
  const description = draft ?? bot.description;
  const dirty = description.trim() !== bot.description;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="bot-settings-dialog"
        className="max-h-[85dvh] w-[min(92vw,580px)] overflow-y-auto rounded-2xl p-6 sm:max-w-[580px]"
      >
        <DialogHeader>
          <DialogTitle>「{bot.name}」工作人设与设置</DialogTitle>
          <DialogDescription>
            上方展示所属岗位职责（只读），下方可按需补充你对它的专属沟通偏好与对外简介，修改会自动同步保存。
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-5 py-2">
          {open && (
            <BotPositionSection
              bot={bot}
              focus={focus}
              isMain={isMain}
              canManagePosition={canManagePosition}
              onCloseDialog={() => onOpenChange(false)}
            />
          )}
          <section
            data-testid="bot-settings-preference-section"
            className="space-y-2 rounded-xl border bg-card/70 p-4"
          >
            <p className="text-caption text-muted-foreground">
              仅作为你对这位同事的个人补充偏好生效，不会覆盖企业规范或岗位安全边界。
            </p>
            <InstructionSettings bot={bot} profile onSaved={onSaved} />
          </section>
          <section className="space-y-2 rounded-xl border bg-card/70 p-4">
            <h3 className="text-body-sm font-semibold text-foreground">对外邮箱与简介</h3>
            <fieldset disabled={card.pending} className="min-w-0">
              <DescriptionGroup
                profile
                ids={ids}
                description={description}
                onDescriptionChange={setDraft}
                onCommit={() => {
                  if (dirty) card.run(description.trim());
                }}
                feedback={
                  card.pending
                    ? "正在保存…"
                    : dirty
                      ? "有未保存的修改"
                      : card.input !== undefined && !card.error
                        ? "对外简介已保存"
                        : undefined
                }
              />
            </fieldset>
          </section>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            完成
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
