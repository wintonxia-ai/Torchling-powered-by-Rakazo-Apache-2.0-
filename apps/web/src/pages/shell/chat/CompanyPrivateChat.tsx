import {
  Badge,
  BotAvatar,
  Button,
  Empty,
  EmptyDescription,
  EmptyMedia,
  EmptyTitle,
  Input,
  SectionHeading,
  Textarea,
  toast,
} from "@rakazo/ui-web";
import { replaceEqualDeep, useQueryClient } from "@tanstack/react-query";
import { FolderOpen, MessageCircle } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Notice } from "../../../components/Notice";
import { ChatFileZone } from "../../../components/rich-preview/ChatFileZone";
import { usePreviewTarget } from "../../../components/rich-preview/preview-ai";

import { useQueryUserId, useSave } from "../../../lib/query/query";
import { selectedSpaceId, withSpaceHeaders } from "../../../lib/query/rpc";
import { useBoundSpaceId } from "../../../lib/query/space-rpc";
import { errorText } from "../../../lib/query/user-error";
import { useEventListener } from "../../../lib/use-event-listener";
import { sanitizePublicBotText } from "../../../shell-v3/workbench/public-bot-details";
import { useWorkspaceHome } from "../../../shell-v3/workspace-context";
import { delayed, Messages } from "../../../stage-a/live/Messages";
import { useLiveRefresh, useTurnText } from "../../../stage-a/live/transport";
import { GoalPrompt } from "../../torchling/goals/GoalPrompt";
import { PublicLedger } from "../../torchling/ledger/PublicLedger";
import { useTurnJump } from "../../torchling/use-turn-jump";
import { useQuickBar } from "../composer-v4/useQuickBar";
import { BotSharedFiles } from "./BotSharedFiles";
import type { ReplyTarget } from "./MessageTools";
import { Dictate, ReplyPreview } from "./MessageTools";
import type { PublicGuide } from "./PublicBotGuide";
import { PublicBotGuide } from "./PublicBotGuide";
import type { HistoryPage, ServiceTopic, Turn } from "./private-chat/history";
import { AccessDenied, ChatUnavailable, history, RoleChanged } from "./private-chat/history";
import { useMessageScroll } from "./private-chat/use-message-scroll";
import type { Receipt } from "./private-chat/use-private-send";
import { usePrivateSend } from "./private-chat/use-private-send";
import { QuoteSelectionOverlay } from "./quote-selection-button";

type ReadGrant = { reviewer: boolean; readOnly: boolean; canSend: boolean };
type ReviewTarget = ReadGrant & { id: string; name: string };
const readOnly = (row: ReadGrant) =>
  row.reviewer === true && row.readOnly === true && row.canSend === false;

type AuditProps = { url: string; bot: string };
function Review({ url, bot }: AuditProps) {
  const space = useBoundSpaceId();
  const [people, setPeople] = useState<ReviewTarget[]>();
  const [id, setId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [turns, setTurns] = useState<Turn[]>();
  const [more, setMore] = useState(false);
  const pending = useRef<AbortController | null>(null);

  function clearResult() {
    setTurns(undefined);
    setMore(false);
  }
  function clearReview() {
    setPeople([]);
    setId("");
    setReason("");
    clearResult();
    setError("查阅权限已失效或会话不可用，请关闭后重新核实。");
  }
  async function inspect<T>(path: string, signal: AbortSignal, body?: object): Promise<T> {
    const response = await fetch(`${url}/${path}`, {
      method: body ? "POST" : "GET",
      cache: "no-store",
      signal,
      headers: withSpaceHeaders(body ? { "Content-Type": "application/json" } : undefined, space),
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw Error("无法查阅");
    const data: T & ReadGrant & { bot: string } = await response.json();
    signal.throwIfAborted();
    if (!readOnly(data) || data.bot !== bot) throw Error("查阅权限未确认");
    return data;
  }

  useEffect(() => {
    const ac = new AbortController();
    pending.current = ac;
    void inspect<{ conversations: ReviewTarget[] }>("directory", ac.signal)
      .then(({ conversations }) => {
        if (!ac.signal.aborted) setPeople(conversations.filter(readOnly));
      })
      .catch(() => {
        if (!ac.signal.aborted) clearReview();
      });
    return () => pending.current?.abort();
  }, [url, space, bot]);

  const review = useSave<boolean, Turn[]>({
    save: async (older) => {
      if (!id || !reason.trim() || !people?.some((p) => p.id === id))
        throw Error("请先填写查阅原因");
      const before = older ? turns?.[0]?.id : undefined;
      const ac = new AbortController();
      pending.current?.abort();
      pending.current = ac;
      const result = await inspect<{ turns: Turn[]; conversation: string }>("review", ac.signal, {
        conversation: id,
        reason: reason.trim(),
        before,
      });
      if (result.conversation !== id) throw Error("会话不匹配");
      // A grant may be withdrawn while the audited read is in flight.
      const detail = await inspect<{ conversation: { id: string } }>(
        `directory/${encodeURIComponent(id)}`,
        ac.signal,
      );
      if (detail.conversation.id !== id) throw Error("会话不匹配");
      return result.turns;
    },
    onSaved: (items, older) => {
      setTurns(older && turns ? [...items, ...turns] : items);
      setMore(items.length === 60);
    },
    onFailed: clearReview,
  });
  const busy = !people || review.pending;
  return (
    <section className="torch-card-elevated space-y-3 p-4">
      <SectionHeading>会话查阅（只读）</SectionHeading>
      {error && <Notice tone="error">{error}</Notice>}
      <fieldset aria-label="选择会话" className="flex max-h-36 flex-wrap gap-2 overflow-y-auto">
        {people?.map((person) => (
          <Button
            key={person.id}
            size="sm"
            variant={person.id === id ? "secondary" : "outline"}
            aria-pressed={person.id === id}
            disabled={busy}
            onClick={() => {
              setId(person.id);
              setReason("");
              clearResult();
            }}
          >
            {person.name}
          </Button>
        ))}
        {!people?.length && !error && !busy && <p>暂无可查阅的会话</p>}
      </fieldset>
      {id && (
        <Input
          aria-label="查看原因"
          placeholder="填写查看原因，系统将记录本次查阅"
          value={reason}
          disabled={busy}
          maxLength={180}
          onChange={(e) => {
            setReason(e.target.value);
            clearResult();
          }}
        />
      )}
      <Button size="sm" disabled={busy || !id || !reason.trim()} onClick={() => review.run(false)}>
        记录原因并查看
      </Button>
      {busy ? (
        <p role="status">正在核实查阅权限…</p>
      ) : (
        turns && (
          <>
            {more && (
              <Button size="sm" variant="outline" onClick={() => review.run(true)}>
                更早的记录
              </Button>
            )}
            {turns.length ? <Messages turns={turns} /> : <p>暂无消息</p>}
          </>
        )
      )}
    </section>
  );
}
type ChatProps = {
  threadId?: string;
  threadTabs?: (topics: ServiceTopic[]) => ReactNode;
  hasPreview?: boolean;
  retired?: boolean;
  onAccess?: (bot: string, allowed: boolean, retiredHistory?: boolean) => void;
  onMeta?: (meta: { bot: string; guide: PublicGuide | null; turns: Turn[] }) => void;
  projectId?: string;
  goalContext?: boolean;
  headerActions?: ReactNode;
  bot: string;
  name: string;
  openMenu: () => void;
};
export function CompanyPrivateChat(props: ChatProps) {
  const uid = useQueryUserId();
  const space = useBoundSpaceId();
  return (
    <ChatSession
      key={JSON.stringify([uid, space, props.projectId, props.bot, props.threadId])}
      {...props}
      uid={uid}
    />
  );
}

function reconcile(previous: HistoryPage, next: HistoryPage) {
  if (!next.canSend || previous.conversationId !== next.conversationId) return next;
  const old = new Map(previous.turns.map((t) => [t.id, t]));
  return {
    ...next,
    turns: next.turns.map((t) => {
      const prior = old.get(t.id);
      return t.state === "pending" && prior && prior.state !== "pending" ? prior : t;
    }),
  };
}
type AuthorizedChat = { data: HistoryPage; signal: AbortSignal };
type ChatFailure = AccessDenied | ChatUnavailable;

function ChatSession({ uid, onAccess, ...props }: ChatProps & { uid: string | null }) {
  const url = `/api/v1/torchling/company-bots/${encodeURIComponent(props.bot)}/private-chat`;
  const client = useQueryClient();
  const [page, setPage] = useState<AuthorizedChat | ChatFailure | "loading">("loading");
  const [checking, setChecking] = useState(false);
  const current = useRef<AbortController | null>(null);
  const background = useRef<AbortController | null>(null);
  const stop = useCallback(
    (error: ChatFailure) => {
      current.current?.abort();
      background.current?.abort();
      setChecking(false);
      setPage(error);
      onAccess?.(props.bot, false);
      if (uid) void client.resetQueries({ queryKey: ["torchling", "service-previews", uid] });
      if (uid && error instanceof AccessDenied)
        void client.invalidateQueries({ queryKey: ["torchling", "directory", uid], exact: true });
    },
    [client, uid, onAccess, props.bot],
  );
  // Event and post-send reads share the current grant. A focus or identity recheck
  // aborts that grant, including any in-flight background operation.
  const sync = useCallback(async () => {
    const grant = current.current;
    if (!grant || grant.signal.aborted) return;
    background.current?.abort();
    const request = new AbortController();
    background.current = request;
    const signal = AbortSignal.any([grant.signal, request.signal]);
    try {
      const next = await history(url, signal, props.projectId, props.threadId);
      if (signal.aborted) return;
      onAccess?.(
        props.bot,
        true,
        next.readOnlyReason === "retired" ? next.turns.length > 0 : undefined,
      );
      setPage((previous) => {
        if (previous === "loading" || previous instanceof Error || previous.signal !== grant.signal)
          return previous;
        const data = replaceEqualDeep(previous.data, reconcile(previous.data, next));
        return previous.data === data ? previous : { ...previous, data };
      });
    } catch (error) {
      if (!signal.aborted)
        stop(
          error instanceof AccessDenied || error instanceof ChatUnavailable
            ? error
            : new ChatUnavailable("无法读取私聊，请重试。"),
        );
    }
  }, [url, stop, props.projectId, onAccess, props.bot, props.threadId]);
  const refresh = useCallback(() => {
    // Each operation belongs to the history check that authorized it.
    current.current?.abort();
    setChecking(true);
    const ac = new AbortController();
    current.current = ac;
    void history(url, ac.signal, props.projectId, props.threadId).then(
      (data) => {
        if (ac.signal.aborted) return;
        setChecking(false);
        setPage({ data, signal: ac.signal });
        onAccess?.(
          props.bot,
          true,
          data.readOnlyReason === "retired" ? data.turns.length > 0 : undefined,
        );
      },
      (error: unknown) => {
        if (ac.signal.aborted) return;
        stop(
          error instanceof AccessDenied || error instanceof ChatUnavailable
            ? error
            : new ChatUnavailable("无法读取私聊，请重试。"),
        );
      },
    );
  }, [url, stop, props.projectId, onAccess, props.bot, props.threadId]);
  useLayoutEffect(() => {
    refresh();
    return () => current.current?.abort();
  }, [refresh]);
  // A vanished personal preview can indicate that the post was withdrawn.
  // Re-authorize the open chat before painting its old transcript again.
  const hadPreview = useRef(props.hasPreview);
  useLayoutEffect(() => {
    if (
      hadPreview.current &&
      !props.hasPreview &&
      !document.hidden &&
      !current.current?.signal.aborted
    )
      refresh();
    hadPreview.current = props.hasPreview;
  }, [props.hasPreview, refresh]);
  useEventListener(window, "online", refresh);
  useEventListener(window, "focus", refresh);
  useEventListener(document, "visibilitychange", () => {
    if (!document.hidden) refresh();
  });
  useEventListener(window, "pageshow", (event) => {
    if (event.persisted) refresh();
  });
  if (page === "loading")
    return (
      <p role="status" className="p-5 text-body-sm text-muted-foreground">
        正在读取岗位介绍…
      </p>
    );
  if (page instanceof AccessDenied)
    return (
      <main className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5">
        <p role="alert">{page.message}</p>
        <Button className="md:hidden" variant="ghost" size="sm" onClick={props.openMenu}>
          空间
        </Button>
        <Button variant="outline" size="sm" onClick={refresh}>
          重新检查
        </Button>
        {!checking && page.reviewer && <AuditEntry url={url} bot={props.bot} />}
      </main>
    );
  // A pending check hides the current session. A failed check drops all
  // private state, including the draft, pagination and file subscriptions.
  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col torch-main-canvas">
      {checking && (
        <p role="status" className="p-5 text-body-sm text-muted-foreground">
          正在核对会话权限…
        </p>
      )}
      <div className={checking ? "hidden" : "contents"} hidden={checking} inert={checking}>
        {page instanceof ChatUnavailable ? (
          <>
            <ChatHeader {...props} />
            <div className="mx-auto w-full max-w-3xl flex-1 p-4">
              <Notice tone="warning">
                {page.message}
                <Button variant="outline" size="sm" onClick={refresh}>
                  重试
                </Button>
              </Notice>
            </div>
            <div className={composerClass}>
              <Input aria-label="私聊消息" disabled placeholder="等待确认会话权限" />
              <Button disabled>发送</Button>
            </div>
          </>
        ) : (
          <ActiveChat
            key={page.data.readOnlyReason ?? "active"}
            receipt={(r) => {
              if (!r?.turn || r.bot !== props.bot || r.uid !== uid || page.signal.aborted) return;
              background.current?.abort();
              setPage((prev) => {
                if (
                  prev === "loading" ||
                  prev instanceof Error ||
                  prev.signal !== page.signal ||
                  !prev.data.canSend ||
                  (prev.data.conversationId && prev.data.conversationId !== r.conversationId) ||
                  prev.data.turns.some((t) => t.id === r.turn.id)
                )
                  return prev;
                return {
                  ...prev,
                  data: {
                    ...prev.data,
                    conversationId: r.conversationId,
                    turns: [...prev.data.turns, r.turn],
                  },
                };
              });
            }}
            {...props}
            url={url}
            page={page.data}
            signal={page.signal}
            refresh={refresh}
            sync={sync}
            stop={stop}
          />
        )}
      </div>
    </main>
  );
}

const composerClass =
  "mx-auto mb-3 flex w-[calc(100%-2rem)] max-w-3xl items-center gap-2 rounded-2xl border border-input bg-card p-2 shadow-md focus-within:border-tone-jade/50 focus-within:ring-2 focus-within:ring-tone-jade/15";

function ChatHeader({
  bot,
  name,
  openMenu,
  headerActions,
  guide,
  representative,
  projectId,
  children,
  tabs,
}: ChatProps & {
  guide?: PublicGuide | null;
  representative?: boolean;
  projectId?: string;
  children?: ReactNode;
  tabs?: ReactNode;
}) {
  return (
    <header className="max-h-[45%] shrink-0 overflow-y-auto border-b bg-dialog/90">
      <div className="mx-auto flex w-full max-w-4xl flex-wrap items-center gap-2 px-4 py-3 sm:gap-3">
        <Button className="md:hidden" variant="ghost" size="sm" onClick={openMenu}>
          空间
        </Button>
        {(guide || projectId) && (
          <BotAvatar
            color={guide?.color ?? "teal"}
            avatarSet={guide?.avatarSet ?? "rakazo"}
            identity={bot}
            size={32}
          />
        )}
        <SectionHeading as="h2" variant="title" className="min-w-0 break-words">
          {name}
        </SectionHeading>
        <Badge variant="violet" className="me-auto">
          {projectId ? "项目助手" : representative ? "岗位对话" : "私聊"}
        </Badge>
        {children}
        {headerActions}
      </div>
      {tabs}
    </header>
  );
}

function AuditEntry({ url, bot }: AuditProps) {
  const [review, setReview] = useState(false);
  useEventListener(window, "pagehide", () => setReview(false));
  useEventListener(window, "focus", () => setReview(false));
  useEventListener(document, "visibilitychange", () => {
    if (document.hidden) setReview(false);
  });
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setReview(!review)}>
        {review ? "关闭会话查阅" : "会话查阅"}
      </Button>
      {review && <Review url={url} bot={bot} />}
    </>
  );
}

function SharedLedger({ uid, bot }: { uid: string; bot: string }) {
  const home = useWorkspaceHome();
  return home ? <PublicLedger ctx={{ uid, home, bot }} /> : null;
}
function ActiveChat({
  threadId,
  threadTabs,
  receipt,
  retired,
  projectId,
  goalContext,
  bot,
  name,
  openMenu,
  headerActions,
  onMeta,
  url,
  page,
  refresh,
  sync,
  signal,
  stop,
}: ChatProps & {
  url: string;
  page: HistoryPage;
  refresh: () => void;
  sync: () => Promise<void>;
  receipt: (value: Receipt) => void;
  signal: AbortSignal;
  stop: (error: ChatFailure) => void;
}) {
  const { turns, reviewer, representative } = page;
  const insights = useQueryClient();
  const actor = useQueryUserId();
  const last = turns.at(-1);
  const latestState = last?.state;
  useEffect(() => {
    if (!actor) return;
    void insights.invalidateQueries({ queryKey: ["torchling", "insights", actor, bot] });
    void insights.invalidateQueries({ queryKey: ["torchling", "service-previews", actor] });
  }, [actor, bot, insights, last?.id, latestState]);
  const refreshIfCurrent = () => {
    if (!signal.aborted) refresh();
  };
  const restriction =
    page.readOnlyReason === "revoked"
      ? "当前岗位已撤权，仅可查阅历史对话。"
      : (retired && !page.readOnlyReason) || page.readOnlyReason === "retired"
        ? "当前岗位已卸任，仅可查阅历史对话。"
        : page.readOnlyReason === "suspended"
          ? "当前岗位已暂停，仅可查阅历史对话。"
          : undefined;
  const [guide, setGuide] = useState(page.guide);
  useEffect(() => setGuide(page.guide), [page.guide]);
  const [showGuide, setShowGuide] = useState(!headerActions);
  const [panel, setPanel] = useState<"chat" | "files">("chat");
  const composer = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!showGuide && panel === "chat") composer.current?.focus();
  }, [showGuide, panel]);
  const [older, setOlder] = useState<Turn[]>([]);
  const [more, setMore] = useState(true);
  const [reply, setReply] = useState<ReplyTarget>();
  const [text, setText] = useState("");
  const [nonce, setNonce] = useState(() => crypto.randomUUID());
  const [removed, hide] = useState<string[]>([]);
  const all = useMemo(
    () =>
      Array.from(
        new Map(
          [...older, ...turns]
            .filter((t) => !removed.includes(t.id))
            .map((t) => [
              t.id,
              t.replyTo && removed.includes(t.replyTo) ? { ...t, quote: null } : t,
            ]),
        ).values(),
      ),
    [older, turns, removed],
  );
  const scroll = useMessageScroll(all, panel === "chat" && !(guide && showGuide));
  useEffect(() => {
    onMeta?.({ bot, guide: guide ?? null, turns: all });
  }, [all, bot, guide, onMeta]);
  const { viewport, content, onScroll, paused, beforePrepend } = scroll;
  const latest = useTurnJump<Turn>({
    uid: actor,
    channel: "service",
    conversation: page.conversationId,
    bot,
    scroll,
    load: async (jump, before) => {
      const r = await history(
        url + (before ? `?before=${encodeURIComponent(before)}` : ""),
        AbortSignal.any([jump, signal]),
        projectId,
        threadId,
      );
      if (r.conversationId !== page.conversationId) throw new AccessDenied();
      return { turns: r.turns, before: r.turns.length === 60 ? r.turns[0]?.id : undefined };
    },
    show: (rows) => {
      setPanel("chat");
      setShowGuide(false);
      setOlder((old) =>
        [...rows, ...old.filter((t) => !rows.some((r) => r.id === t.id))].sort(
          (x, y) => x.id.length - y.id.length || x.id.localeCompare(y.id),
        ),
      );
    },
    remove: (ids) => {
      hide((old) => [...old, ...ids]);
      setReply(undefined);
      void sync();
    },
    fail: (error) => handleFailure(error instanceof Error ? error : Error(), "无法定位消息"),
  });
  function handleFailure(error: Error, fallback: string) {
    if (signal.aborted) return;
    if (error instanceof RoleChanged || error.cause instanceof RoleChanged) return void sync();
    // Consent errors are wrapped by ensureAiDataConsent. They cannot deny the chat.
    if (error instanceof AccessDenied || error instanceof ChatUnavailable) stop(error);
    else if (error.cause instanceof ChatUnavailable) stop(error.cause);
    // The frame already explains access failures. Only ordinary errors need a toast.
    else toast.error(errorText(error, fallback));
  }
  const earlier = useSave<string, HistoryPage>({
    save: (before) =>
      history(`${url}?before=${encodeURIComponent(before)}`, signal, projectId, threadId),
    onFailed: (error) => handleFailure(error, "无法读取更早消息"),
    onSaved: (r) => {
      if (signal.aborted) return;
      beforePrepend();
      setOlder([...r.turns, ...all]);
      setMore(r.turns.length === 60);
    },
  });
  const picker = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [pending, setPending] = useState<{ id: string; file: File }[]>([]);
  const uploaded = useRef(new Set<string>());
  const uploadLock = useRef(false);
  function append(files: FileList | readonly File[]) {
    if (signal.aborted || busy || !page.canUpload || !files.length) return false;
    const added = Array.from(files);
    if (pending.length + added.length > 8 || added.some((f) => !f.size || f.size > 50 * 1048576)) {
      toast.error("最多 8 个附件，每个不超过 50 MB，不能是空文件。");
      return false;
    }
    setPending([...pending, ...added.map((file) => ({ id: crypto.randomUUID(), file }))]);
    setNonce(crypto.randomUUID());
    return true;
  }
  async function sendWithFiles(value: string) {
    if (uploadLock.current || signal.aborted) return;
    uploadLock.current = true;
    setUploading(true);
    try {
      for (const { id, file } of pending) {
        if (!page.canUpload) throw Error("当前岗位未开放附件上传");
        if (uploaded.current.has(id)) continue;
        const result = await fetch(`${url}/uploads`, {
          method: "POST",
          headers: withSpaceHeaders(
            {
              "Content-Type": "application/octet-stream",
              "x-file-name": encodeURIComponent(file.name),
              "x-request-id": id,
            },
            projectId,
          ),
          body: file,
          signal,
        });
        if (!result.ok) throw Error("上传失败，附件保留在草稿中，可重新发送。");
        uploaded.current.add(id);
      }
      if (pending.length)
        void insights.invalidateQueries({ queryKey: ["torchling", "chat-files"] });
      if (!signal.aborted) await send.run({ nonce, text: value });
    } catch (error) {
      if (!signal.aborted) toast.error(error instanceof Error ? error.message : "发送失败");
    } finally {
      uploadLock.current = false;
      setUploading(false);
    }
  }
  const send = usePrivateSend({
    url,
    threadId,
    signal,
    reply,
    projectId,
    onFailed: (error) => handleFailure(error, "发送未确认，可重试"),
    onSaved: (r, input) => {
      if (signal.aborted) return;
      receipt(r);
      latest();
      if (!input.regenerate) {
        setPending([]);
        uploaded.current.clear();
        setText("");
        setReply(undefined);
        setNonce(crypto.randomUUID());
      }
      void sync();
    },
  });
  const busy = uploading || earlier.pending || send.pending;
  const bound = useBoundSpaceId();
  const draftSpace = projectId ?? bound ?? selectedSpaceId();
  usePreviewTarget(
    actor,
    draftSpace,
    !restriction && !busy && page.canUpload && page.canSend && !signal.aborted
      ? (page.conversationId ?? undefined)
      : undefined,
    `${name}（私聊）`,
    (file) => !uploadLock.current && append([file]),
  );
  const quick = useQuickBar({
    botId: restriction ? undefined : bot,
    name,
    text,
    channel: "service",
    conversation: page.conversationId,
    field: composer,
    pick: page.canUpload ? () => picker.current?.click() : undefined,
    files: pending.map((p) => p.file),
    change: (s) => {
      setText(s);
      setNonce(crypto.randomUUID());
    },
    disabled: busy,
  });
  const streaming =
    !restriction && panel === "chat" ? turns.find((t) => t.state === "pending")?.id : undefined;
  const partial = useTurnText(page.conversationId, streaming, sync, projectId);
  useEffect(() => {
    if (!streaming || signal.aborted) return;
    let count = 0,
      closed = false,
      timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      if (closed || signal.aborted || count >= 16) return;
      timer = setTimeout(
        async () => {
          await sync();
          schedule();
        },
        Math.min(1000 * 2 ** count++, 10000),
      );
    };
    schedule();
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [streaming, signal, sync]);
  const syncing = useRef(false);
  useLiveRefresh(
    async () => {
      if (syncing.current || signal.aborted) return;
      syncing.current = true;
      try {
        await sync();
      } finally {
        syncing.current = false;
      }
    },
    () => stop(new AccessDenied()),
  );
  if (guide && showGuide)
    return (
      <div className="min-h-0 flex-1 overflow-y-auto bg-background">
        <PublicBotGuide
          bot={bot}
          name={name}
          guide={restriction ? { ...guide, canEdit: false } : guide}
          hasHistory={turns.length > 0}
          readOnly={restriction}
          onFiles={() => {
            setPanel("files");
            setShowGuide(false);
          }}
          onChat={(draft) => {
            setPanel("chat");
            if (draft) {
              setText(draft);
              setNonce(crypto.randomUUID());
            }
            setShowGuide(false);
          }}
          onSave={async (fields, revision) => {
            const result = await fetch(`${url}/guide`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...fields, revision }),
              signal,
            });
            // Losing edit rights alone does not revoke membership. Recheck the chat.
            if ([401, 403, 404].includes(result.status)) refreshIfCurrent();
            if (!result.ok)
              throw new Error(
                result.status === 409
                  ? "介绍已被更新，请刷新后重新编辑。"
                  : "保存失败，请确认岗位管理权限后重试。",
              );
            const saved = await result.json();
            if (!signal.aborted) setGuide({ ...guide, ...fields, revision: saved.revision });
          }}
        />
      </div>
    );
  return (
    <>
      <ChatHeader
        bot={bot}
        name={name}
        openMenu={openMenu}
        headerActions={headerActions}
        guide={guide}
        representative={representative}
        projectId={projectId}
        tabs={
          guide &&
          !projectId && (
            <nav
              aria-label="岗位工作区"
              className="mx-auto flex max-w-4xl gap-1 overflow-x-auto px-4 pb-2"
            >
              {(
                [
                  ["chat", "对话", MessageCircle],
                  ["files", "共享文件", FolderOpen],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  aria-pressed={panel === id}
                  type="button"
                  onClick={() => setPanel(id)}
                  className={
                    "inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 text-body-sm focus-visible:outline-tone-jade " +
                    (panel === id
                      ? "bg-accent font-medium text-tone-jade ring-1 ring-inset ring-tone-jade/25"
                      : "text-muted-foreground hover:bg-muted")
                  }
                >
                  <Icon size={15} />
                  {label}
                </button>
              ))}
            </nav>
          )
        }
      >
        {guide && (
          <Button variant="outline" size="sm" onClick={() => setShowGuide(true)}>
            岗位介绍
          </Button>
        )}
      </ChatHeader>
      {!restriction && panel === "chat" && threadTabs?.(page.topics ?? [])}
      {!restriction && goalContext && panel === "chat" && (
        <GoalPrompt
          botId={bot}
          insert={(draft) => {
            setText((old) => [old, draft].filter(Boolean).join("\n").slice(0, 8000));
            setNonce(crypto.randomUUID());
            composer.current?.focus();
          }}
        />
      )}
      {panel === "files" && guide ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!restriction && !projectId && actor && <SharedLedger key={bot} bot={bot} uid={actor} />}
          <BotSharedFiles
            url={`${url}/files`}
            canEdit={!restriction && guide.canEdit}
            canManageReaders={!restriction && guide.canManageReaders}
            onDenied={refreshIfCurrent}
          />
        </div>
      ) : (
        <ChatFileZone
          draftOnly
          available={!restriction && page.canUpload === true}
          url={`${url}/uploads`}
          space={projectId}
          previewSpace={draftSpace ?? undefined}
          target={name}
        >
          <div
            ref={viewport}
            role="log"
            aria-label="私聊记录"
            onScroll={onScroll}
            className="mx-auto min-h-0 w-full max-w-3xl flex-1 overflow-x-hidden overflow-y-auto px-4 py-4 [overflow-anchor:none]"
          >
            <div ref={content} className="space-y-4">
              {reviewer && <AuditEntry url={url} bot={bot} />}
              {more && all.length >= 60 && (
                <Button disabled={busy} onClick={() => earlier.run(all[0]!.id)}>
                  更早消息
                </Button>
              )}
              {!restriction && all.length === 0 && (
                <Empty className="mx-auto my-6 max-w-md border-solid bg-card/80 sm:my-12">
                  {guide ? (
                    <BotAvatar
                      color={guide.color}
                      avatarSet={guide.avatarSet}
                      identity={bot}
                      size={48}
                    />
                  ) : (
                    <EmptyMedia variant="icon">
                      <MessageCircle />
                    </EmptyMedia>
                  )}
                  <EmptyTitle className="wrap-anywhere">和{name}开始对话</EmptyTitle>
                  <EmptyDescription className="wrap-anywhere">
                    {sanitizePublicBotText(guide?.description) ||
                      "说说你想完成的事、已有的材料和希望得到的结果。"}
                  </EmptyDescription>
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => composer.current?.focus()}
                    >
                      写第一条消息
                    </Button>
                    {guide && (
                      <Button variant="outline" size="sm" onClick={() => setPanel("files")}>
                        <FolderOpen size={15} />
                        查看共享文件
                      </Button>
                    )}
                  </div>
                </Empty>
              )}
              <Messages
                turns={all}
                regenerate={
                  restriction || busy || !page.canSend
                    ? undefined
                    : (turn) => {
                        if (!signal.aborted)
                          void send.run({
                            nonce: crypto.randomUUID(),
                            text: turn.text,
                            regenerate: turn.id,
                          });
                      }
                }
                live={
                  !restriction && page.conversationId
                    ? {
                        conversation: page.conversationId,
                        stream: streaming,
                        partial,
                        edit: async (id) => {
                          const current = await history(url, signal, projectId, threadId).catch(
                            (error: Error) => {
                              handleFailure(error, "无法核对原消息");
                              throw error;
                            },
                          );
                          signal.throwIfAborted();
                          const original = current.turns.find((t) => t.id === id);
                          if (
                            !original ||
                            current.conversationId !== page.conversationId ||
                            !current.canSend
                          )
                            throw Error("原消息不可读");
                          setText(original.text);
                          setReply({ id, body: original.text });
                          setNonce(crypto.randomUUID());
                          composer.current?.focus();
                        },
                      }
                    : undefined
                }
                inactive={!!restriction}
                reply={
                  restriction
                    ? undefined
                    : (target) => {
                        setReply(target);
                        setNonce(crypto.randomUUID());
                        composer.current?.focus();
                      }
                }
              />
            </div>
          </div>
          <QuoteSelectionOverlay
            containerRef={viewport}
            enabled={!restriction && panel === "chat" && !(guide && showGuide)}
            contentVersion={all}
            onQuote={({ messageId, text: quote }) => {
              const isAnswer = messageId.endsWith(":answer");
              const turnId = messageId.replace(/:(?:answer|user)$/, "");
              setReply({ id: turnId, body: quote, answer: isAnswer });
              setNonce(crypto.randomUUID());
              composer.current?.focus();
            }}
          />
          {!restriction && turns.some(delayed) && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              className="mx-auto mb-2"
              onClick={refreshIfCurrent}
            >
              刷新回复
            </Button>
          )}
          {paused && (
            <Button size="sm" variant="outline" className="mx-auto mb-2" onClick={latest}>
              回到最新
            </Button>
          )}
          {restriction && (
            <p role="status" className="border-t bg-muted p-4 text-center text-body-sm">
              {restriction}
            </p>
          )}
          {!restriction && (
            <form
              className={`${composerClass} relative @container/reply flex-wrap`}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes("Files")) e.preventDefault();
              }}
              onDrop={(e) => {
                if (e.dataTransfer.files.length) {
                  e.preventDefault();
                  append(e.dataTransfer.files);
                }
              }}
              onPaste={(e) => {
                if (e.clipboardData.files.length) {
                  e.preventDefault();
                  append(e.clipboardData.files);
                }
              }}
              onSubmit={(e) => {
                e.preventDefault();
                if (!signal.aborted && !busy && (text.trim() || pending.length))
                  void quick.submit(sendWithFiles);
              }}
            >
              {send.notice}
              {reply && (
                <div className="w-full">
                  <ReplyPreview
                    body={reply.body.slice(0, 120)}
                    cancel={() => {
                      setReply(undefined);
                      setNonce(crypto.randomUUID());
                    }}
                  />
                </div>
              )}
              {quick.info}
              {quick.toolbar}
              <input
                hidden
                ref={picker}
                type="file"
                multiple
                onChange={(e) => {
                  if (e.target.files) append(e.target.files);
                  e.target.value = "";
                }}
              />
              {pending.length > 0 && (
                <div className="order-first flex w-full min-w-0 flex-wrap gap-1">
                  {pending.map(({ id, file }) => (
                    <Button
                      key={id}
                      className="max-w-full"
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={`移除 ${file.name}`}
                      disabled={busy}
                      onClick={() => {
                        setPending(pending.filter((x) => x.id !== id));
                        setNonce(crypto.randomUUID());
                      }}
                    >
                      <span className="truncate">{file.name}</span> ×
                    </Button>
                  ))}
                  <span className="text-caption text-muted-foreground">
                    发送时上传至会话文件，未读取正文。
                  </span>
                </div>
              )}
              <Dictate
                disabled={busy || signal.aborted}
                insert={(value) => {
                  setText((old) => (old + value).slice(0, 8000));
                  setNonce(crypto.randomUUID());
                }}
              />
              <Textarea
                rows={1}
                className="min-h-9 max-h-32 min-w-0 flex-1 resize-none overflow-auto border-0 bg-transparent shadow-none max-lg:order-first max-lg:basis-full"
                onKeyDown={(event) => {
                  if (quick.keyDown(event)) return;
                  if (
                    event.key !== "Enter" ||
                    event.shiftKey ||
                    event.nativeEvent.isComposing ||
                    event.keyCode === 229 ||
                    event.defaultPrevented
                  )
                    return;
                  event.preventDefault();
                  if (!event.repeat && !busy && (text.trim() || pending.length))
                    event.currentTarget.form?.requestSubmit();
                }}
                ref={composer}
                aria-label="私聊消息"
                placeholder={quick.placeholder ?? "给 Bot 发消息"}
                maxLength={8000}
                disabled={busy}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setNonce(crypto.randomUUID());
                }}
              />
              {quick.ring}
              <Button
                className="torch-btn-gold rounded-full px-5"
                type="submit"
                disabled={quick.busy || busy || (!text.trim() && !pending.length)}
              >
                发送
              </Button>
            </form>
          )}
        </ChatFileZone>
      )}
    </>
  );
}
