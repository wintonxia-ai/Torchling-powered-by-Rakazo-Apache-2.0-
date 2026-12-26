import { ORPCError } from "@orpc/client";
import type { MemoryDocument } from "@rakazo/contracts";
import { initialBotMemory, MEMORY_ARCHIVE_PATH, MEMORY_INDEX_PATH } from "@rakazo/contracts";
import { writeSaved } from "@rakazo/core/query";
import { Badge, Button, Input, Spinner } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Brain, ChevronDown, Plus, Search, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { useSpaceRpc } from "../../lib/query/space-rpc";

export const MEMORY_FACT_MAX_LENGTH = 500;

export interface MemoryFactItem {
  id: string;
  documentId: string;
  lineIndex: number;
  text: string;
  section?: string;
}

export type BotMemoryRpc = Pick<
  ReturnType<typeof useSpaceRpc>["memory"],
  "list" | "update" | "create"
>;

export interface BotMemoryListCardProps {
  botId: string;
  botName: string;
  /** Strictly false in read-only and supervision modes. */
  editable: boolean;
  /** Whether remote memory.list reads are permitted for this view. */
  allowRemoteRead?: boolean;
  /** Whether to prefetch on mount while collapsed so the count shows immediately. */
  loadOnMount?: boolean;
  initialDocuments?: MemoryDocument[];
  memoryRpc?: Partial<BotMemoryRpc>;
  defaultExpanded?: boolean;
}

const NO_DOCS: MemoryDocument[] = [];
const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const HR_RE = /^[-*_]{3,}$/;
const BULLET_PREFIX_RE = /^(?:[-*•+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/;

function isConflict(error: unknown): boolean {
  return error instanceof ORPCError && error.code === "CONFLICT";
}

/**
 * Extracts readable single-line facts/preferences from a Bot's memory documents
 * while preserving exact line indices so forgetting one line never harms other content.
 */
export function parseMemoryFacts(docs: readonly MemoryDocument[]): MemoryFactItem[] {
  const ordered = [...docs]
    .filter((doc) => doc.path !== MEMORY_ARCHIVE_PATH)
    .sort((a, b) => {
      if (a.path === MEMORY_INDEX_PATH) return -1;
      if (b.path === MEMORY_INDEX_PATH) return 1;
      return a.path.localeCompare(b.path);
    });

  const items: MemoryFactItem[] = [];
  for (const doc of ordered) {
    const lines = doc.content.split(/\r?\n/);
    let currentSection: string | undefined;
    let inFence = false;
    for (let index = 0; index < lines.length; index++) {
      const rawLine = lines[index] ?? "";
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith("```")) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      if (HR_RE.test(trimmed)) continue;
      const heading = HEADING_RE.exec(trimmed);
      if (heading) {
        const level = heading[1]?.length ?? 1;
        const label = (heading[2] ?? "").trim();
        currentSection = level >= 2 && label ? label : undefined;
        continue;
      }
      const cleaned = trimmed.replace(BULLET_PREFIX_RE, "").trim();
      if (!cleaned) continue;
      items.push({
        id: `${doc.id}:${index}`,
        documentId: doc.id,
        lineIndex: index,
        text: cleaned,
        section: currentSection,
      });
    }
  }
  return items;
}

/**
 * Appends a single plain-text memo line to MEMORY.md without touching any existing content.
 */
export function appendMemoryFact(
  existingContent: string | null,
  botName: string,
  rawFact: string,
): string {
  const clean = rawFact
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, MEMORY_FACT_MAX_LENGTH);
  if (!clean) return existingContent ?? initialBotMemory(botName);
  if (existingContent === null || !existingContent.trim()) {
    return `${initialBotMemory(botName)}- ${clean}\n`;
  }
  const suffix = existingContent.endsWith("\n") ? "" : "\n";
  return `${existingContent}${suffix}- ${clean}\n`;
}

/**
 * Removes exactly one line by index from a memory document while keeping all surrounding
 * headings, notes, and formatting intact.
 */
export function removeMemoryFactLine(existingContent: string, lineIndex: number): string {
  const hasTrailingNewline = existingContent.endsWith("\n");
  const lines = existingContent.split(/\r?\n/);
  if (lineIndex < 0 || lineIndex >= lines.length) return existingContent;
  lines.splice(lineIndex, 1);
  const compacted: string[] = [];
  let consecutiveBlanks = 0;
  for (const line of lines) {
    if (line.trim() === "") {
      consecutiveBlanks += 1;
      if (consecutiveBlanks <= 1) compacted.push("");
    } else {
      consecutiveBlanks = 0;
      compacted.push(line);
    }
  }
  let joined = compacted.join("\n").replace(/\n+$/, "");
  if (hasTrailingNewline && joined.length > 0) joined += "\n";
  return joined;
}

export function BotMemoryListCard({
  botId,
  botName,
  editable,
  allowRemoteRead = true,
  loadOnMount = true,
  initialDocuments,
  memoryRpc,
  defaultExpanded = false,
}: BotMemoryListCardProps) {
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const spaceRpc = useSpaceRpc();

  const [expanded, setExpanded] = useState(defaultExpanded);
  const [filterText, setFilterText] = useState("");
  const [draft, setDraft] = useState("");
  const [pendingForgetId, setPendingForgetId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const listOptions = queries.memory.list.queryOptions({ input: { botId, scope: "bot" } });
  const shouldFetch =
    allowRemoteRead &&
    (expanded || (loadOnMount && (Boolean(memoryRpc?.list) || initialDocuments === undefined)));
  const listQuery = useQuery({
    ...listOptions,
    queryFn: memoryRpc?.list
      ? ({ signal }) => memoryRpc.list!({ botId, scope: "bot" }, { signal })
      : listOptions.queryFn,
    enabled: shouldFetch,
    initialData: initialDocuments,
    refetchOnMount: shouldFetch ? "always" : false,
    retry: false,
  });

  const docs = listQuery.data ?? initialDocuments ?? NO_DOCS;
  const facts = useMemo(() => parseMemoryFacts(docs), [docs]);
  const needle = filterText.trim().toLowerCase();
  const visibleFacts = useMemo(
    () =>
      needle
        ? facts.filter(
            (item) =>
              item.text.toLowerCase().includes(needle) ||
              (item.section?.toLowerCase().includes(needle) ?? false),
          )
        : facts,
    [facts, needle],
  );

  function updateCachedDocs(updater: (current: MemoryDocument[]) => MemoryDocument[]) {
    return writeSaved(queryClient, listOptions.queryKey, (current) => updater(current ?? []));
  }

  const addMutation = useSave({
    save: async (rawFact: string, rpc) => {
      if (!editable) throw new Error("当前为只读模式");
      const updateCall = memoryRpc?.update ?? rpc.memory.update ?? spaceRpc.memory.update;
      const createCall = memoryRpc?.create ?? rpc.memory.create ?? spaceRpc.memory.create;
      const indexDoc = docs.find((doc) => doc.path === MEMORY_INDEX_PATH);
      if (indexDoc) {
        const nextContent = appendMemoryFact(indexDoc.content, botName, rawFact);
        const updated = await updateCall({
          documentId: indexDoc.id,
          botId,
          content: nextContent,
          expectedRevision: indexDoc.revision,
        });
        await updateCachedDocs((current) =>
          current.map((entry) => (entry.id === updated.id ? updated : entry)),
        );
        return updated;
      }
      const nextContent = appendMemoryFact(null, botName, rawFact);
      const created = await createCall({
        scope: "bot",
        botId,
        path: MEMORY_INDEX_PATH,
        content: nextContent,
      });
      await updateCachedDocs((current) => [
        ...current.filter((entry) => entry.id !== created.id && entry.path !== created.path),
        created,
      ]);
      return created;
    },
    stale: [listOptions.queryKey],
    failed: "保存备忘失败，请稍后重试。",
    onSaved: () => {
      setDraft("");
      setStatusNotice(null);
    },
    onFailed: async (error) => {
      if (isConflict(error)) {
        setStatusNotice("记忆刚有更新，已为您刷新，请重新保存。");
        await listQuery.refetch();
      } else {
        setStatusNotice(null);
      }
    },
  });

  const forgetMutation = useSave({
    save: async (item: MemoryFactItem, rpc) => {
      if (!editable) throw new Error("当前为只读模式");
      const targetDoc = docs.find((doc) => doc.id === item.documentId);
      if (!targetDoc) throw new Error("该条记忆已不存在");
      const updateCall = memoryRpc?.update ?? rpc.memory.update ?? spaceRpc.memory.update;
      const nextContent = removeMemoryFactLine(targetDoc.content, item.lineIndex);
      const updated = await updateCall({
        documentId: targetDoc.id,
        botId,
        content: nextContent,
        expectedRevision: targetDoc.revision,
      });
      await updateCachedDocs((current) =>
        current.map((entry) => (entry.id === updated.id ? updated : entry)),
      );
      return updated;
    },
    stale: [listOptions.queryKey],
    failed: "删除记忆失败，请稍后重试。",
    onSaved: () => {
      setPendingForgetId(null);
      setStatusNotice(null);
    },
    onFailed: async (error) => {
      setPendingForgetId(null);
      if (isConflict(error)) {
        setStatusNotice("记忆刚有更新，已为您刷新，请重试。");
        await listQuery.refetch();
      } else {
        setStatusNotice(null);
      }
    },
  });

  const busy = addMutation.pending || forgetMutation.pending;
  const hasLoadedCount =
    initialDocuments !== undefined ||
    listQuery.isSuccess ||
    (listQuery.isFetched && !listQuery.isError);
  const latestUpdatedAt = useMemo(() => {
    let latest = 0;
    for (const doc of docs) {
      if (doc.path === MEMORY_ARCHIVE_PATH || !doc.updatedAt) continue;
      const ms = Date.parse(doc.updatedAt);
      if (!Number.isNaN(ms) && ms > latest) latest = ms;
    }
    return latest > 0 ? new Date(latest).toLocaleDateString("zh-CN") : null;
  }, [docs]);
  const summarySubtitle =
    !allowRemoteRead && initialDocuments === undefined
      ? "只读视角"
      : listQuery.isPending && !hasLoadedCount && shouldFetch
        ? "正在读取…"
        : !hasLoadedCount && !shouldFetch
          ? "点击查看记忆偏好"
          : facts.length > 0
            ? `已记住 ${facts.length} 条偏好`
            : "暂无备忘";
  const summaryLabel = `长期记忆 · ${summarySubtitle}`;

  const errorMessage =
    statusNotice ??
    (addMutation.error && !isConflict(addMutation.error)
      ? "保存备忘失败，请稍后重试。"
      : forgetMutation.error && !isConflict(forgetMutation.error)
        ? "删除记忆失败，请稍后重试。"
        : listQuery.isError
          ? "读取长期记忆失败，请稍后重试。"
          : null);

  function handleAddSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || busy) return;
    const clean = draft.trim();
    if (!clean) return;
    setStatusNotice(null);
    addMutation.run(clean);
  }

  function handleForget(item: MemoryFactItem) {
    if (!editable || busy) return;
    setStatusNotice(null);
    setPendingForgetId(item.id);
    forgetMutation.run(item);
  }

  return (
    <section
      aria-label="长期记忆"
      data-testid="bot-memory-card"
      className="min-w-0 max-w-full overflow-x-hidden rounded-2xl border bg-card/85 text-body-sm shadow-xs transition-colors"
    >
      <button
        type="button"
        data-testid="bot-memory-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        className="flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-2xl px-4 py-3.5 text-left transition-colors hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-ring"
      >
        <span className="flex min-w-0 items-start gap-2.5">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-tone-gold/15 text-tone-gold">
            <Brain aria-hidden className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span
              data-testid="bot-memory-summary"
              className="block truncate font-semibold text-foreground"
            >
              {summaryLabel}
            </span>
            <span className="mt-0.5 block truncate text-caption text-muted-foreground">
              {facts.length > 0
                ? latestUpdatedAt
                  ? `更新于 ${latestUpdatedAt}`
                  : "记录偏好与常用事实，随时增删"
                : "随手记下偏好或约定，让同事越用越懂你"}
            </span>
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {!editable && (
            <Badge variant="outline" className="text-caption">
              只读
            </Badge>
          )}
          <ChevronDown
            aria-hidden
            className={`size-4 text-muted-foreground transition-transform ${expanded ? "rotate-180" : ""}`}
          />
        </span>
      </button>

      {expanded && (
        <div data-testid="bot-memory-panel" className="space-y-2.5 border-t px-3.5 pt-3 pb-3.5">
          {!allowRemoteRead && initialDocuments === undefined ? (
            <p className="text-label text-muted-foreground">
              当前为只读督导视角，不可编辑长期记忆。
            </p>
          ) : (
            <>
              {(facts.length > 0 || filterText.length > 0) && (
                <div className="relative">
                  <Search
                    aria-hidden
                    className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  />
                  <Input
                    type="search"
                    data-testid="bot-memory-filter"
                    aria-label="筛选记忆"
                    placeholder="筛选记忆…"
                    value={filterText}
                    onChange={(event) => setFilterText(event.target.value)}
                    className="h-8 ps-8 pe-7 text-label"
                  />
                  {filterText && (
                    <button
                      type="button"
                      aria-label="清空筛选"
                      onClick={() => setFilterText("")}
                      className="absolute end-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      <X aria-hidden className="size-3.5" />
                    </button>
                  )}
                </div>
              )}

              {errorMessage && (
                <p role="alert" className="text-label text-destructive">
                  {errorMessage}
                </p>
              )}

              {listQuery.isPending && !hasLoadedCount ? (
                <div className="flex items-center gap-2 py-1 text-label text-muted-foreground">
                  <Spinner aria-hidden className="size-3.5" />
                  <span>正在读取长期记忆…</span>
                </div>
              ) : visibleFacts.length === 0 ? (
                <p className="py-1 text-label text-muted-foreground" role="status">
                  {needle
                    ? "没有找到匹配的备忘。"
                    : editable
                      ? "暂无备忘，可以随手记一条偏好或常用事实。"
                      : "暂未记录任何备忘。"}
                </p>
              ) : (
                <ul data-testid="bot-memory-items" className="space-y-1.5">
                  {visibleFacts.map((item) => {
                    const forgetting = forgetMutation.pending && pendingForgetId === item.id;
                    return (
                      <li
                        key={item.id}
                        data-testid="bot-memory-item"
                        className="group flex items-start justify-between gap-2 rounded-lg bg-muted/50 px-2.5 py-2 text-label leading-relaxed text-foreground"
                      >
                        <div className="min-w-0 flex-1 break-words">
                          {item.section && (
                            <span className="me-1.5 inline-block rounded bg-background/80 px-1.5 py-0.5 text-caption text-muted-foreground">
                              {item.section}
                            </span>
                          )}
                          <span>{item.text}</span>
                        </div>
                        {editable && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            data-testid="bot-memory-forget"
                            aria-label={`忘记：${item.text}`}
                            title="忘记这条记忆"
                            disabled={busy}
                            onClick={() => handleForget(item)}
                            className="h-6 shrink-0 px-1.5 text-caption text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 aria-hidden className="size-3" />
                            <span>{forgetting ? "处理中…" : "忘记"}</span>
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

              {editable && (
                <form
                  onSubmit={handleAddSubmit}
                  data-testid="bot-memory-add-form"
                  className="space-y-1.5 border-t pt-2.5"
                >
                  <label
                    htmlFor={`bot-memory-add-${botId}`}
                    className="block text-caption font-medium text-muted-foreground"
                  >
                    + 记一条备忘
                  </label>
                  <div className="flex items-center gap-1.5">
                    <Input
                      id={`bot-memory-add-${botId}`}
                      data-testid="bot-memory-add-input"
                      aria-label="记一条备忘"
                      placeholder="例如：回复尽量简明扼要"
                      value={draft}
                      maxLength={MEMORY_FACT_MAX_LENGTH}
                      disabled={busy}
                      onChange={(event) => setDraft(event.target.value)}
                      className="h-8 min-w-0 flex-1 text-label"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      variant="secondary"
                      data-testid="bot-memory-add-submit"
                      disabled={busy || !draft.trim()}
                      className="h-8 shrink-0 px-2.5"
                    >
                      <Plus aria-hidden className="size-3.5" />
                      {addMutation.pending ? "保存中…" : "保存"}
                    </Button>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
