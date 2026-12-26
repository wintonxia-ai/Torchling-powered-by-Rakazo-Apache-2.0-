import type { BotThreadSummary } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import { Button, toast } from "@rakazo/ui-web";
import { Archive, Home, LoaderCircle, Pencil } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { RpcClient } from "../../lib/query/rpc";
import { useEventListener } from "../../lib/use-event-listener";
import { useKeepAliveActive } from "../KeepAliveHost";
import { threadStatusKind, threadTabLabel, workbenchChatPath } from "./multi-thread";

function writeError(error: unknown, fallback: string) {
  toast.error(error instanceof Error && error.message ? error.message : fallback);
}

type TabItem = Pick<
  BotThreadSummary,
  "id" | "isHome" | "title" | "updatedAt" | "status" | "unread" | "archivedAt"
>;
type ThreadSource =
  | { rpc: RpcClient; navigate: (path: string) => void; focusComposer: () => void; service?: never }
  | {
      rpc?: never;
      focusComposer?: never;
      navigate?: never;
      service: { topics: TabItem[]; select: (id?: string) => void; create: () => void };
    };

export function ThreadTabBar({
  rpc,
  service,
  botId,
  homeThreadId,
  routeThreadId,
  navigate,
  focusComposer,
  onRestored,
  activityKey,
}: {
  botId: string;
  homeThreadId?: string;
  routeThreadId?: string;
  onRestored?: () => void;
  activityKey?: string;
} & ThreadSource) {
  const slotActive = useKeepAliveActive();
  const [items, setItems] = useState<BotThreadSummary[]>([]);
  const [creating, setCreating] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyBox, setHistoryBox] = useState<{ top: number; left: number }>();
  const [renaming, setRenaming] = useState<string>();
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const alive = useRef(true);
  const botIdRef = useRef(botId);
  const renameInput = useRef<HTMLInputElement>(null);
  const historyAnchor = useRef<HTMLDivElement>(null);
  const historyPopover = useRef<HTMLDivElement>(null);
  botIdRef.current = botId;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    setItems([]);
    setHistoryOpen(false);
    setRenaming(undefined);
  }, [botId]);
  useEffect(() => {
    if (!slotActive) {
      setHistoryOpen(false);
      setRenaming(undefined);
    }
  }, [slotActive]);
  useEffect(() => {
    if (renaming) renameInput.current?.focus();
  }, [renaming]);
  useEffect(() => {
    if (!slotActive || !rpc) return;
    const started = botId;
    let cancelled = false;
    void bestEffort(
      "list bot threads",
      rpc.threads.list({ botId, includeArchived: true, limit: 100 }).then((result) => {
        if (!cancelled && alive.current && botIdRef.current === started) setItems(result.items);
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [activityKey, botId, routeThreadId, rpc, slotActive]);
  const visible = service?.topics ?? items;
  const home = visible.find((item) => item.isHome);
  const topics = visible
    .filter((item) => !item.isHome && !item.archivedAt)
    .sort((left, right) => (right.updatedAt ?? "").localeCompare(left.updatedAt ?? ""));
  const archived = visible.filter((item) => !item.isHome && item.archivedAt);
  const viewingArchived = archived.find((item) => item.id === routeThreadId);
  const history = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const rows = [...topics, ...archived];
    if (!needle) return rows;
    return rows.filter((item) => threadTabLabel(item).toLowerCase().includes(needle));
  }, [archived, query, topics]);
  const homeId = homeThreadId ?? home?.id;
  const viewingHome = !routeThreadId || routeThreadId === homeId;
  function stillHere(started: string) {
    return alive.current && botIdRef.current === started;
  }
  function select(id?: string) {
    if (service) service.select(id);
    else navigate(workbenchChatPath(botId, id, homeId));
  }
  async function createThread() {
    if (service) return service.create();
    if (creating) return;
    const started = botId;
    setCreating(true);
    try {
      const created = await rpc.threads.create({ botId });
      if (!stillHere(started)) return;
      setItems((current) => [created, ...current.filter((item) => item.id !== created.id)]);
      select(created.id);
      focusComposer();
    } catch (error) {
      if (stillHere(started)) writeError(error, "新建专题会话失败，请稍后重试");
    } finally {
      if (stillHere(started)) setCreating(false);
    }
  }
  async function renameThread(threadId: string, title: string) {
    if (!rpc) return;
    const started = botId;
    try {
      const next = await rpc.threads.rename({ botId, threadId, title });
      if (!stillHere(started)) return;
      setItems((current) => current.map((row) => (row.id === next.id ? next : row)));
    } catch (error) {
      if (stillHere(started)) writeError(error, "重命名失败，请稍后重试");
    }
  }
  async function archiveThread(threadId: string) {
    if (!rpc) return;
    const started = botId;
    try {
      await rpc.threads.archive({ botId, threadId });
      if (!stillHere(started)) return;
      setItems((current) =>
        current.map((row) =>
          row.id === threadId ? { ...row, archivedAt: new Date().toISOString() } : row,
        ),
      );
      select();
    } catch (error) {
      if (stillHere(started)) writeError(error, "归档失败，请稍后重试");
    }
  }
  async function restoreThread(threadId: string) {
    if (!rpc) return;
    const started = botId;
    try {
      const next = await rpc.threads.restore({ botId, threadId });
      if (!stillHere(started)) return;
      setItems((current) => current.map((row) => (row.id === next.id ? next : row)));
      onRestored?.();
    } catch (error) {
      if (stillHere(started)) writeError(error, "恢复失败，请稍后重试");
    }
  }
  function openHistory() {
    const rect = historyAnchor.current?.getBoundingClientRect();
    if (rect) setHistoryBox({ top: rect.bottom + 4, left: Math.max(8, rect.right - 256) });
    setHistoryOpen((open) => !open);
  }
  useEventListener(historyOpen ? document : null, "pointerdown", (event) => {
    const target = event.target as Node | null;
    if (historyPopover.current?.contains(target) || historyAnchor.current?.contains(target)) return;
    setHistoryOpen(false);
  });
  useEventListener(historyOpen ? document : null, "keydown", (event) => {
    if (event.key === "Escape") setHistoryOpen(false);
  });
  return (
    <>
      <div
        data-testid="thread-tab-bar"
        className="relative flex h-9 min-w-0 shrink-0 items-center gap-1 border-b border-border bg-background px-2"
      >
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1.5">
          <button
            type="button"
            data-testid="thread-tab-home"
            aria-current={viewingHome ? "true" : undefined}
            className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-label ${
              viewingHome
                ? "bg-secondary text-foreground"
                : "text-muted-foreground hover:bg-secondary/70"
            }`}
            onClick={() => select()}
          >
            <Home className="size-3.5" aria-hidden />
            主聊天
          </button>
          {topics.map((item) => {
            const active = routeThreadId === item.id;
            const kind = threadStatusKind(item);
            return (
              <div
                key={item.id}
                data-testid={`thread-tab-${item.id}`}
                className={`inline-flex h-7 max-w-40 shrink-0 items-center gap-1 rounded-full px-2 text-label ${
                  active
                    ? "bg-secondary text-foreground"
                    : "text-muted-foreground hover:bg-secondary/70"
                }`}
              >
                {renaming === item.id ? (
                  <input
                    ref={renameInput}
                    aria-label="重命名会话"
                    className="h-6 w-24 rounded border border-input bg-background px-1 text-label"
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onBlur={() => setRenaming(undefined)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        const title = draft.trim();
                        if (title) void renameThread(item.id, title);
                        setRenaming(undefined);
                      }
                      if (event.key === "Escape") setRenaming(undefined);
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="min-w-0 truncate"
                    onClick={() => select(item.id)}
                  >
                    {threadTabLabel(item)}
                  </button>
                )}
                {kind === "waiting" ? (
                  <span
                    className="size-1.5 shrink-0 rounded-full bg-tone-gold"
                    data-status="waiting"
                  />
                ) : kind === "running" ? (
                  <LoaderCircle className="size-3 shrink-0 animate-spin" data-status="running" />
                ) : kind === "unread" ? (
                  <span
                    className="size-1.5 shrink-0 rounded-full bg-tone-jade"
                    data-status="unread"
                  />
                ) : null}
                {active && !service ? (
                  <>
                    <button
                      type="button"
                      aria-label="重命名会话"
                      title="重命名会话"
                      className="inline-flex size-5 shrink-0 items-center justify-center"
                      onClick={() => {
                        setRenaming(item.id);
                        setDraft(item.title ?? "");
                      }}
                    >
                      <Pencil className="size-3" aria-hidden />
                    </button>
                    <button
                      type="button"
                      aria-label="归档会话"
                      title="归档会话"
                      className="inline-flex size-5 shrink-0 items-center justify-center"
                      onClick={() => void archiveThread(item.id)}
                    >
                      <Archive className="size-3" aria-hidden />
                    </button>
                  </>
                ) : null}
              </div>
            );
          })}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-testid="thread-tab-create"
            disabled={creating}
            onClick={() => void createThread()}
          >
            + 新建
          </Button>
          <div className="relative" ref={historyAnchor}>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-testid="thread-tab-history"
              aria-expanded={historyOpen}
              onClick={() => openHistory()}
            >
              历史▾
            </Button>
          </div>
        </div>
      </div>
      {historyOpen && historyBox
        ? createPortal(
            <div
              ref={historyPopover}
              data-testid="thread-tab-history-popover"
              className="fixed z-50 w-64 rounded-lg border border-border bg-popover p-2 text-popover-foreground shadow-md"
              style={{ top: historyBox.top, left: historyBox.left }}
            >
              <input
                aria-label="搜索历史会话"
                className="mb-2 h-7 w-full rounded border border-input bg-background px-2 text-label"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <div className="max-h-56 overflow-y-auto">
                {history.length ? (
                  history.map((item) => (
                    <div key={item.id} className="flex items-center gap-1 py-0.5">
                      <button
                        type="button"
                        className="min-w-0 flex-1 truncate text-left text-label"
                        onClick={() => {
                          select(item.id);
                          setHistoryOpen(false);
                        }}
                      >
                        {threadTabLabel(item)}
                        {item.archivedAt ? " 已归档" : ""}
                      </button>
                      {item.archivedAt ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => void restoreThread(item.id)}
                        >
                          恢复
                        </Button>
                      ) : null}
                    </div>
                  ))
                ) : (
                  <p className="px-1 py-2 text-caption text-muted-foreground">暂无历史会话</p>
                )}
              </div>
            </div>,
            document.body,
          )
        : null}
      {viewingArchived ? (
        <div
          data-testid="thread-archived-banner"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-1.5 text-label text-muted-foreground"
        >
          <span>此会话已归档</span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-testid="thread-archived-restore"
            onClick={() => void restoreThread(viewingArchived.id)}
          >
            恢复继续对话
          </Button>
        </div>
      ) : null}
    </>
  );
}

export function ThreadUnavailableCard({ onHome }: { onHome: () => void }) {
  return (
    <div
      data-testid="thread-unavailable-card"
      className="m-auto flex max-w-md flex-col items-center gap-3 p-6 text-center"
    >
      <p className="text-body-sm">该专题会话不存在或已无权访问</p>
      <Button type="button" data-testid="thread-unavailable-home" onClick={onHome}>
        返回主聊天
      </Button>
    </div>
  );
}

export async function createTopicThread(
  rpc: RpcClient,
  botId: string,
  homeThreadId: string | undefined,
  navigate: (path: string) => void,
  focusComposer: () => void,
) {
  const created = await rpc.threads.create({ botId });
  navigate(workbenchChatPath(botId, created.id, homeThreadId));
  focusComposer();
}
