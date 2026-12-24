import type { Bot, BotAvatarSet } from "@rakazo/contracts";
import { BOT_NAME_MAX_LENGTH, parseBotAvatarValue } from "@rakazo/contracts";
import { Button, FieldError, Input } from "@rakazo/ui-web";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, Pencil } from "lucide-react";
import type { ReactNode } from "react";
import { Suspense, useEffect, useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ErrorBoundary, SectionLoadFailed } from "../../components/ErrorBoundary";
import { lazyComponent } from "../../lib/platform/preload-recovery";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { AvatarStudioPopover } from "../../pages/shell/bots/avatar-studio-popover";
import { DescriptionGroup } from "../../pages/shell/bots/bot-settings-sections";
import { InstructionSettings } from "../../pages/shell/bots/instruction-settings";
import type { Directory } from "../directory";
import { archivePrivateBot } from "../navigation-cache";
import { useWorkspace } from "../workspace-context";
import type { Card, Roster } from "./target";
import { readWorkbench } from "./target";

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

type ProfileProps = { bot: Identity } & (
  | { assignment: string; onSaved?: never }
  | { assignment?: never; onSaved: (updated: Bot) => void }
);

export function ProfileIdentity({ bot, assignment, onSaved }: ProfileProps) {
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
  return (
    <>
      <AvatarStudioPopover
        value={look.color}
        avatarSet={look.avatarSet ?? bot.avatarSet}
        identity={bot.id}
        size={56}
        disabled={save.pending && !!save.input && "name" in save.input}
        onChange={(color, avatarSet) => queue({ color, avatarSet: avatarSet ?? look.avatarSet })}
      />
      {draft === undefined ? (
        <Button
          variant="ghost"
          className="max-w-full text-heading3 font-semibold"
          aria-label={`修改 Bot 名称，当前为${bot.name}`}
          disabled={save.pending}
          onClick={() => setDraft(bot.name)}
        >
          <span className="truncate" title={bot.name}>
            {bot.name}
          </span>
          <Pencil aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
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
      )}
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

const KnowledgeSection = lazyComponent(() =>
  import("../../pages/space/KnowledgeSection").then((m) => m.KnowledgeSection),
);

function ProfileEntry({ title, children }: { title: string; children: ReactNode }) {
  const [visited, visit] = useState(false);
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open) visit(true);
      }}
    >
      <summary className="cursor-pointer rounded-lg px-3 py-2.5 text-body-sm font-medium hover:bg-accent focus-visible:outline-ring">
        {title}
      </summary>
      {visited && (
        <div className="min-w-0 px-3 pb-3">
          <ErrorBoundary fallback={<SectionLoadFailed />}>
            <Suspense fallback={<p role="status">正在读取…</p>}>{children}</Suspense>
          </ErrorBoundary>
        </div>
      )}
    </details>
  );
}

export function PrivateProfile({ bot, onSaved }: { bot: Bot; onSaved: (updated: Bot) => void }) {
  const ids = useId();
  const queries = useSpaceQueries();
  const [draft, setDraft] = useState<string>();
  const card = useSave({
    save: (description: string, rpc) => rpc.bots.update({ botId: bot.id, description }),
    stale: [queries.bots.list.key(), queries.bots.get.queryKey({ input: { botId: bot.id } })],
    failed: "对外邮箱与简介保存失败",
    onSaved: (updated, value) => {
      setDraft((current) => (current?.trim() === value ? undefined : current));
      onSaved(updated);
    },
  });
  const description = draft ?? bot.description;
  const dirty = description.trim() !== bot.description;
  return (
    <div className="divide-y rounded-xl border bg-card/80">
      <ProfileEntry title="补充指令与沟通偏好（选填）">
        <InstructionSettings bot={bot} profile />
      </ProfileEntry>
      <ProfileEntry title="对外邮箱与简介">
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
                    ? "对外邮箱与简介已保存"
                    : undefined
            }
          />
        </fieldset>
      </ProfileEntry>
      <ProfileEntry title="长期记忆">
        <KnowledgeSection botId={bot.id} profile />
      </ProfileEntry>
    </div>
  );
}
