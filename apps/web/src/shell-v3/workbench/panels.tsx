import type { Bot, ThreadSnapshot } from "@rakazo/contracts";
import {
  Badge,
  BotAvatar,
  Button,
  Input,
  SectionHeading,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@rakazo/ui-web";
import { ArrowUpRight, Network, PanelRight, Plus } from "lucide-react";
import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useReplyProfile } from "../../lib/models/reply-model";
import { messageCount } from "../../pages/shell/composer/thread-delivery";
import { Slot } from "../Slot";
import { useWorkspace } from "../workspace-context";
import { WorkbenchCreateTask } from "./create-task-modal";
import { previewText } from "./service-previews";
import type { Scope } from "./use-work-sources";
import { useRecentWork } from "./use-work-sources";

const filters = [
  ["", "最近更新"],
  ["mine", "待我处理"],
  ["open", "待处理"],
  ["pending_review", "待验收"],
  ["returned", "退回"],
] as const;
type ShortcutChoice = { scope: Scope; source: string; verify: boolean };
export function TaskShortcuts({
  leadBotId,
  targetSpaceId,
  personal = false,
}: {
  leadBotId?: string;
  targetSpaceId?: string;
  personal?: boolean;
} = {}) {
  const {
    activeSpaceId,
    data: { uid },
  } = useWorkspace();
  const location = useLocation();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const saved = location.state?.taskShortcuts;
  const choice: ShortcutChoice =
    saved &&
    saved.uid === uid &&
    saved.spaceId === activeSpaceId &&
    filters.some(([id]) => id === saved.scope) &&
    typeof saved.source === "string" &&
    typeof saved.verify === "boolean"
      ? saved
      : { scope: "", source: "", verify: false };
  const { scope, source, verify } = choice;
  function choose(next: Partial<ShortcutChoice>) {
    navigate(
      { pathname: location.pathname, search: location.search, hash: location.hash },
      {
        replace: true,
        preventScrollReset: true,
        state: {
          ...location.state,
          taskShortcuts: { uid, spaceId: activeSpaceId, ...choice, ...next },
        },
      },
    );
  }
  const tasks = useRecentWork(scope, verify);
  const rows = tasks.isError || tasks.isFetching ? [] : (tasks.data?.items ?? []);
  const origins = [...new Set(rows.map((row) => row.origin).filter(Boolean))];
  const matches = source ? rows.filter((row) => row.origin === source) : rows;
  const base = `/w/tasks?spaceId=${encodeURIComponent(activeSpaceId ?? "")}`;
  const createSpaceId = targetSpaceId ?? activeSpaceId ?? "";
  const canCreate = Boolean(createSpaceId) && !tasks.isError && !tasks.isFetching;
  const dot = {
    open: "bg-tone-sky",
    pending_review: "bg-tone-gold",
    returned: "bg-destructive",
    approved: "bg-success",
  };
  return (
    <section aria-label="任务快捷入口" className="mt-auto shrink-0 space-y-3 border-t px-3 py-4">
      <div className="flex items-center justify-between">
        <SectionHeading variant="title">{personal ? "私人任务" : "任务"}</SectionHeading>
        {canCreate ? (
          <button
            type="button"
            className="cursor-pointer rounded-lg border bg-card p-1.5 text-tone-gold hover:bg-accent"
            aria-label="创建任务"
            title="新建任务"
            onClick={() => setCreating(true)}
          >
            <Plus className="size-4" />
          </button>
        ) : null}
      </div>
      {canCreate ? (
        <WorkbenchCreateTask
          spaceId={createSpaceId}
          leadBotId={leadBotId}
          open={creating}
          onClose={() => setCreating(false)}
        />
      ) : null}
      <div className="flex flex-wrap gap-1">
        {filters.map(([id, label]) => (
          <Button
            variant="ghost"
            size="xs"
            key={id}
            aria-pressed={scope === id}
            className="rounded-full px-2 aria-pressed:bg-tone-jade/15 aria-pressed:text-tone-jade"
            onClick={() => choose({ scope: id })}
          >
            {label}
          </Button>
        ))}
      </div>
      {scope === "mine" && (
        <p className="text-caption text-muted-foreground">
          我创建的待处理和退回任务，以及指定我验收的当前交付。可用操作以详情为准。
        </p>
      )}
      <fieldset aria-label="任务来源" className="flex flex-wrap items-center gap-1">
        <span className="text-caption text-muted-foreground">来源</span>
        <Button
          size="xs"
          variant="ghost"
          aria-pressed={!source}
          className="rounded-full px-2 aria-pressed:bg-tone-jade/15 aria-pressed:text-tone-jade"
          onClick={() => choose({ source: "", verify: false })}
        >
          全部
        </Button>
        {origins.map((name) => (
          <Button
            key={name}
            variant="ghost"
            size="xs"
            aria-pressed={source === name}
            className="max-w-full rounded-full px-2 aria-pressed:bg-tone-jade/15 aria-pressed:text-tone-jade"
            onClick={() => choose({ source: name })}
          >
            <span className="truncate" title={name}>
              {name}
            </span>
          </Button>
        ))}
        {!verify && rows.some((row) => !row.origin) && (
          <Button
            size="xs"
            variant="outline"
            title="逐项读取未标明来源的授权任务，仅核对可见关联"
            onClick={() => choose({ verify: true })}
          >
            核对群消息来源
          </Button>
        )}
      </fieldset>
      {verify && rows.length > 0 && !origins.length && (
        <p className="text-caption text-muted-foreground">当前范围没有可见的关联来源</p>
      )}
      {tasks.isError ? (
        <p className="text-label text-muted-foreground">
          暂时无法读取任务
          <Button size="xs" variant="ghost" onClick={() => void tasks.refetch()}>
            重试
          </Button>
        </p>
      ) : tasks.isFetching ? (
        <p className="text-label">{verify ? "正在核对来源…" : "正在读取…"}</p>
      ) : matches.length ? (
        matches.slice(0, 3).map((w) => (
          <Link
            className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-body-sm hover:bg-accent"
            key={w.id}
            title={previewText(w.title)}
            onClick={() => tasks.remember(w.id)}
            state={{
              fromWorkbench: { uid, spaceId: activeSpaceId, workId: w.id, entry: location.key },
            }}
            to={`${base}&workId=${encodeURIComponent(w.id)}`}
          >
            <span className={`size-2 shrink-0 rounded-full ${dot[w.state]}`} />
            <span className="truncate">{previewText(w.title)}</span>
          </Link>
        ))
      ) : (
        <p className="text-label text-muted-foreground">
          {source ? "所选来源下暂无匹配任务，可切换至全部来源。" : "当前范围暂无任务"}
        </p>
      )}
      <Link
        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-body-sm font-medium text-tone-jade"
        to={base}
      >
        全部任务
        <ArrowUpRight className="size-3.5" />
      </Link>
    </section>
  );
}

export function WorkbenchList({
  bots,
  active,
  mobileOpen,
  close,
}: {
  bots: Bot[];
  active?: Bot;
  mobileOpen: boolean;
  close: () => void;
}) {
  const { data } = useWorkspace();
  const [search, setSearch] = useState("");
  const match = ({ name }: { name: string }) =>
    name.toLowerCase().includes(search.trim().toLowerCase());
  const personal = data.bots.filter(match).sort((a, b) => Number(b.isMain) - Number(a.isMain));
  const teams = data.spaces.filter((s) => s.kind === "ai-organization" && match(s));
  return (
    <aside
      aria-label="工作台会话"
      className={
        (mobileOpen ? "absolute inset-y-0 start-0 z-30 flex" : "hidden md:flex") +
        " w-[260px] shrink-0 flex-col overflow-y-auto border-r bg-dialog"
      }
    >
      <div className="flex items-center gap-2 p-3">
        <Input
          placeholder="搜索会话"
          aria-label="搜索会话"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {mobileOpen && (
          <Button variant="ghost" size="sm" onClick={close}>
            关闭
          </Button>
        )}
      </div>
      <div className="space-y-3 px-2 pb-4">
        <SectionHeading variant="label" className="px-2">
          个人会话
        </SectionHeading>
        {personal.map((p) => {
          const bot = bots.find((b) => b.id === p.id);
          return (
            <Link
              key={p.id}
              aria-current={active?.id === p.id ? "page" : undefined}
              onClick={close}
              to={`/w/workbench/${encodeURIComponent(p.id)}`}
              className="flex items-center gap-2.5 rounded-xl px-2 py-2.5 hover:bg-muted aria-[current=page]:bg-tone-jade/15 aria-[current=page]:ring-1 aria-[current=page]:ring-tone-jade/25"
            >
              <BotAvatar
                size={36}
                identity={p.id}
                color={bot?.color ?? ""}
                avatarSet={bot?.avatarSet}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <span className="truncate font-medium">{p.name}</span>
                  {bot?.updatedAt && (
                    <time className="ms-auto shrink-0 text-caption text-muted-foreground">
                      {new Date(bot.updatedAt).toLocaleTimeString("zh-CN", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </time>
                  )}
                </div>
                <p className="truncate text-label text-muted-foreground">
                  {p.isMain ? "私人主 Bot" : bot?.preview || "私人 Bot"}
                </p>
              </div>
              {bot?.unread && (
                <span role="img" aria-label="未读" className="size-2 rounded-full bg-primary" />
              )}
            </Link>
          );
        })}
        <SectionHeading variant="label" className="px-2">
          进化组织
        </SectionHeading>
        {teams.map((s) => (
          <Link
            className="flex items-center gap-2 rounded-xl bg-muted/60 px-3 py-2.5 hover:bg-accent"
            key={s.id}
            to={`/w/workbench?spaceId=${encodeURIComponent(s.id)}`}
          >
            <Network className="size-4 text-tone-violet" />
            <span className="truncate">{s.name}</span>
          </Link>
        ))}
      </div>
      <Slot name="workbench.sidebar.bottom">
        <TaskShortcuts />
      </Slot>
    </aside>
  );
}

export function WorkbenchDetails({
  bot,
  snapshot,
  peers,
  openPeer,
  openProfile,
}: {
  bot: Bot;
  snapshot?: ThreadSnapshot | null;
  peers: Bot[];
  openPeer: (peer: { peerBotId: string; peerBotName: string }) => void;
  openProfile: () => void;
}) {
  const { data, activeSpaceId } = useWorkspace();
  const model = useReplyProfile(bot.id, bot.spaceId, bot.modelId, activeSpaceId === bot.spaceId);
  const mine = data.bots.find((b) => b.id === bot.id);
  const current =
    mine && snapshot?.threadId === bot.threadId && (!snapshot.botId || snapshot.botId === bot.id)
      ? snapshot
      : null;
  const recent = useRecentWork();
  const others = mine
    ? peers.filter((p) => p.id !== bot.id && data.bots.some((b) => b.id === p.id))
    : [];
  const messages = current?.messages.filter((m) => m.threadId === bot.threadId) ?? [];
  const countLabel = messageCount(messages);
  const goal = messages
    .findLast((m) => m.role === "user")
    ?.blocks.find((block) => block.kind === "text");
  const attachments = messages.flatMap((m) =>
    m.blocks.flatMap((block) => (block.kind === "file" || block.kind === "image" ? [block] : [])),
  );
  const files = [...new Map(attachments.map((item) => [item.artifactId, item])).values()].slice(-3);
  const related =
    recent.isError || recent.isFetching
      ? []
      : (recent.data?.items.filter((item) => item.leadBot.id === bot.id).slice(0, 3) ?? []);
  const tabs = (
    <Tabs defaultValue="profile">
      <TabsList variant="line" className="w-full">
        <TabsTrigger value="profile">档案</TabsTrigger>
        <TabsTrigger value="context">上下文</TabsTrigger>
        <TabsTrigger value="peers">跨 Bot 对话</TabsTrigger>
      </TabsList>
      <TabsContent value="profile" className="mt-4 space-y-4">
        <div className="torch-card-elevated flex flex-col items-center gap-2 rounded-2xl px-4 py-6 text-center">
          <BotAvatar size={56} identity={bot.id} color={bot.color} avatarSet={bot.avatarSet} />
          <p className="max-w-full truncate text-heading3 font-semibold">{bot.name}</p>
          <Badge variant="violet">
            {mine?.isMain ? "私人主 Bot" : mine ? "私人 Bot" : "组织 Bot"}
          </Badge>
          {bot.description && (
            <p className="line-clamp-4 text-body-sm text-muted-foreground">{bot.description}</p>
          )}
        </div>
        <dl className="divide-y rounded-xl border bg-card/80 px-4 text-body-sm">
          {[
            ["所在空间", data.spaces.find((s) => s.id === activeSpaceId)?.name],
            ["模型", model.label],
            ["创建日期", new Date(bot.createdAt).toLocaleDateString("zh-CN")],
            ["最近更新", bot.updatedAt && new Date(bot.updatedAt).toLocaleString("zh-CN")],
          ].map(
            ([label, value]) =>
              value && (
                <div key={label} className="flex justify-between gap-3 py-2.5">
                  <dt className="shrink-0 text-muted-foreground">{label}</dt>
                  <dd className="truncate" title={value}>
                    {value}
                  </dd>
                </div>
              ),
          )}
        </dl>
        <div className="grid grid-cols-2 gap-2 text-center text-label text-muted-foreground">
          {[
            ["已载消息", current ? countLabel : "未知"],
            ["可见空间", String(data.spaces.length)],
          ].map(([label, count]) => (
            <div className="rounded-xl border bg-card p-2" key={label}>
              <strong className="mb-1 block text-body-lg tabular-nums text-tone-gold">
                {count}
              </strong>
              {label}
            </div>
          ))}
        </div>
        <Button variant="secondary" className="w-full" onClick={openProfile}>
          Bot 档案与电脑
        </Button>
      </TabsContent>
      <TabsContent value="context" className="mt-4 space-y-4 text-body-sm">
        {current ? (
          <>
            <div className="torch-card-elevated space-y-2 rounded-xl p-4">
              <SectionHeading variant="title">当前会话</SectionHeading>
              <p>已加载 {messages.length} 条消息</p>
              <p className="text-label text-muted-foreground">
                {current.olderCursor === null ? "已加载全部历史" : "还有更早消息"}
              </p>
              {goal?.kind === "text" && (
                <p className="line-clamp-4 break-words border-t pt-2">最近提问　{goal.text}</p>
              )}
            </div>
            <SectionHeading variant="label">近期关联任务</SectionHeading>
            {related.length ? (
              related.map((w) => (
                <Link
                  className="block truncate rounded-lg bg-card p-3 hover:text-tone-jade"
                  key={w.id}
                  to={
                    "/w/tasks?" +
                    new URLSearchParams({ spaceId: activeSpaceId ?? "", workId: w.id })
                  }
                >
                  {previewText(w.title)}
                </Link>
              ))
            ) : (
              <p className="text-muted-foreground">
                {recent.isError
                  ? "任务暂不可读"
                  : recent.isFetching
                    ? "正在读取…"
                    : "最近更新的任务中暂无关联项"}
              </p>
            )}
            <SectionHeading variant="label">会话文件</SectionHeading>
            {files.length ? (
              files.map((file) => (
                <Link
                  className="block truncate text-link"
                  key={file.artifactId}
                  to={
                    "/app/artifacts/" +
                    encodeURIComponent(file.artifactId) +
                    "?spaceId=" +
                    encodeURIComponent(activeSpaceId ?? "")
                  }
                >
                  {file.name}
                </Link>
              ))
            ) : (
              <p className="text-muted-foreground">已加载的消息中暂无文件</p>
            )}
          </>
        ) : (
          <p className="text-muted-foreground">仅显示本人 Bot 的当前会话</p>
        )}
      </TabsContent>
      <TabsContent value="peers" className="mt-4 space-y-2">
        {others.length ? (
          others.map((p) => (
            <Button
              key={p.id}
              variant="ghost"
              className="w-full justify-start"
              onClick={() => openPeer({ peerBotId: p.id, peerBotName: p.name })}
            >
              {p.name}
            </Button>
          ))
        ) : (
          <p className="text-body-sm text-muted-foreground">暂无可对话的其他私人 Bot</p>
        )}
      </TabsContent>
    </Tabs>
  );
  return (
    <Slot name="workbench.detail.tabs">
      <aside
        aria-label="工作台详情"
        className="hidden w-[312px] shrink-0 overflow-y-auto border-s bg-dialog p-4 xl:block"
      >
        {tabs}
      </aside>
      <Sheet>
        <SheetTrigger
          render={
            <Button
              aria-label="打开工作台详情"
              title="工作台详情"
              variant="outline"
              size="icon"
              className="shrink-0 self-start rounded-full bg-dialog max-md:mt-2 md:absolute md:end-3 md:top-16 md:z-20 xl:hidden"
            />
          }
        >
          <PanelRight />
        </SheetTrigger>
        <SheetContent className="overflow-y-auto p-4">
          <SheetTitle>工作台详情</SheetTitle>
          {tabs}
        </SheetContent>
      </Sheet>
    </Slot>
  );
}
