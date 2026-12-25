import { ChatMarkdown } from "@rakazo/chat-ui/web";
import {
  BotAvatar,
  Button,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  toast,
} from "@rakazo/ui-web";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Menu, PanelRight, Send } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Notice } from "../../components/Notice";
import { ChatFileZone } from "../../components/rich-preview/ChatFileZone";
import { FileButton } from "../../components/rich-preview/FileDropOverlay";
import { formatQuotedPrompt } from "../../lib/chat/quote-selection";
import { useReplyProfile } from "../../lib/models/reply-model";
import { ReplyPreview } from "../../pages/shell/chat/MessageTools";
import { useMessageScroll } from "../../pages/shell/chat/private-chat/use-message-scroll";
import { QuoteSelectionOverlay } from "../../pages/shell/chat/quote-selection-button";
import { DocumentMentionPicker } from "../../pages/shell/composer/DocumentMentionPicker";
import { checkDocuments } from "../../pages/shell/composer/document-mentions";
import { useQuickBar } from "../../pages/shell/composer-v4/useQuickBar";
import { useTurnJump } from "../../pages/torchling/use-turn-jump";
import { useLiveRefresh } from "../../stage-a/live/transport";
import {
  navigationAccess,
  navigationKey,
  navigationSignal,
  verifyAccess,
} from "../navigation-cache";
import { useWorkspace } from "../workspace-context";
import { Divider, detailStyle } from "./columns";
import { ContextPanel, PeerPanel } from "./insight-panels";
import { supervisionMessageCount } from "./loaded-messages";
import { ProfileIdentity } from "./private-profile";
import type { Card } from "./target";
import { AccessLost, readWorkbench } from "./target";

type Turn = {
  id: string;
  createdAt: string;
  prompt: string;
  answer: string | null;
  state: "done" | "failed" | "running";
};
type Conversation = {
  uid: string;
  assignmentId: string;
  botId: string;
  spaceId: string;
  more: boolean;
  turns: Turn[];
  profile: { description: string; modelId: string | null; createdAt: string };
};
export function Supervision({
  card,
  uid,
  assignment,
  drafts,
  openMenu,
  revoke,
  refresh,
}: {
  card: Card;
  uid: string;
  assignment: string;
  drafts: Map<string, string>;
  openMenu: () => void;
  revoke: (id: string) => void;
  refresh: () => void;
}) {
  const { data: directory } = useWorkspace();
  const epoch = navigationAccess().sessionEpoch;
  const path = `/supervision/${encodeURIComponent(assignment)}`;
  const [lost, setLost] = useState(false);
  const [text, setText] = useState(drafts.get(assignment) ?? "");
  const [quotedText, setQuotedText] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const quick = useQuickBar({
    botId: card.botId,
    name: card.name,
    text,
    field,
    channel: "supervision",
    conversation: assignment,
    change: (s) => {
      drafts.set(assignment, s);
      setText(s);
    },
  });
  const [removed, hide] = useState<string[]>([]);
  const [drawer, showDrawer] = useState(false);
  const [older, setOlder] = useState<Turn[]>([]);
  const [hasOlder, setHasOlder] = useState<boolean>();
  const lastSeen = useRef("");
  const fetchChat = async (signal?: AbortSignal, before?: string, body?: unknown) => {
    const data = await readWorkbench<Conversation>(
      uid,
      path + (before ? `?before=${encodeURIComponent(before)}` : ""),
      navigationSignal(signal),
      body,
    );
    if (navigationAccess().sessionEpoch !== epoch) throw new DOMException("Expired", "AbortError");
    if (
      data.assignmentId !== assignment ||
      data.spaceId !== card.spaceId ||
      data.botId !== card.botId
    )
      throw new AccessLost();
    return data;
  };
  useLiveRefresh(() => history.isEnabled && history.refetch({ cancelRefetch: false }));
  const history = useQuery({
    queryKey: [
      "torchling",
      "supervision",
      uid,
      assignment,
      card.botId,
      navigationKey(uid, card.spaceId),
    ],
    ...verifyAccess,
    refetchOnWindowFocus: "always",
    queryFn: ({ signal }) => fetchChat(signal),
  });
  const model = useReplyProfile(
    card.botId,
    card.business && card.business !== card.spaceId ? null : card.spaceId,
    history.data?.profile.modelId,
    !!history.data && !lost,
  );
  const latest = useRef<Turn[]>([]);
  useLayoutEffect(() => {
    const page = history.data?.turns;
    if (!page?.length) return;
    // Keep the boundary when a new reply pushes the oldest visible turn off page one.
    const live = new Set(page.map((t) => t.id));
    const overflow = latest.current.filter((t) => !live.has(t.id));
    if (overflow.length) setOlder((old) => [...old, ...overflow]);
    latest.current = page;
  }, [history.data]);
  const previous = useMutation({
    mutationFn: (before: string) => fetchChat(undefined, before),
    onError: (error) => {
      if (navigationAccess().sessionEpoch !== epoch) return;
      if (error instanceof AccessLost) revoke(assignment);
    },
    onSuccess: (data) => {
      if (navigationAccess().sessionEpoch !== epoch) return;
      setOlder((old) => [...data.turns, ...old]);
      setHasOlder(data.more);
    },
  });
  const send = useMutation({
    mutationKey: ["supervision", uid, assignment],
    mutationFn: (value: string) =>
      fetchChat(undefined, undefined, { text: value, nonce: crypto.randomUUID() }),
    onSuccess: (_, value) => {
      if (navigationAccess().sessionEpoch !== epoch) return;
      toLatest();
      if (drafts.get(assignment) === value) drafts.delete(assignment);
      setText("");
      setQuotedText(null);
      void history.refetch();
      refresh();
    },
    onError: (error) => {
      if (navigationAccess().sessionEpoch !== epoch) return;
      if (error instanceof AccessLost) revoke(assignment);
      else void history.refetch();
    },
  });
  const denied = [history.error, send.error, previous.error].some(
    (error) => error instanceof AccessLost,
  );
  useLayoutEffect(() => {
    if (denied) revoke(assignment);
  }, [denied, assignment, revoke]);
  const last = history.data?.turns.at(-1);
  useEffect(() => {
    if (
      !last?.answer ||
      denied ||
      lastSeen.current === last.id ||
      document.visibilityState === "hidden"
    )
      return;
    const controller = new AbortController();
    void readWorkbench<{ uid: string }>(uid, path, controller.signal, { seen: last.id }).then(
      () => {
        lastSeen.current = last.id;
        refresh();
      },
      (error) => {
        if (error instanceof AccessLost) revoke(assignment);
      },
    );
    return () => controller.abort();
  }, [last, uid, path, assignment, denied, refresh, revoke]);
  const scroll = useMessageScroll(history.data?.turns);
  const toLatest = useTurnJump<Turn>({
    uid,
    channel: "supervision",
    conversation: assignment,
    bot: card.botId,
    scroll,
    load: async (signal, before) => {
      const page = await fetchChat(signal, before);
      return { turns: page.turns, before: page.more ? page.turns[0]?.createdAt : undefined };
    },
    show: (rows) => setOlder((old) => [...old, ...rows]),
    remove: (ids) => {
      hide((old) => [...old, ...ids]);
      void history.refetch();
      refresh();
    },
    fail: (e) => {
      if (e instanceof AccessLost) revoke(assignment);
      else toast.error("无法定位消息");
    },
  });
  if (denied) return null;
  const data = history.isSuccess && history.isFetchedAfterMount ? history.data : undefined;
  if (!data)
    return (
      <p role="status" className="m-auto">
        {history.isError ? (
          <Button onClick={() => void history.refetch()}>重试读取会话</Button>
        ) : (
          "正在读取会话…"
        )}
      </p>
    );
  const turns = [
    ...new Map(
      [...older, ...data.turns]
        .filter((t) => !removed.includes(t.id))
        .map((turn) => [turn.id, turn]),
    ).values(),
  ];
  const loaded =
    card.mode === "supervision"
      ? supervisionMessageCount(uid, card, history.isError ? "failed" : "ready", { ...data, turns })
      : null;
  const avatar = (size: number) => (
    <BotAvatar size={size} identity={card.botId} color={card.color} avatarSet={card.avatarSet} />
  );
  const busy = send.isPending || last?.state === "running";
  const title = card.mode === "supervision" ? "督导" : "协作";
  const focus = { uid, bot: card.botId, assignment, version: last?.id + String(last?.state) };
  const canInspect = card.mode !== "supervision" || (card.canInspect === true && !lost);
  const tabs = (
    <Tabs key={String(canInspect)} defaultValue="profile">
      <TabsList variant="line" className="w-full">
        <TabsTrigger value="profile">档案</TabsTrigger>
        {canInspect && <TabsTrigger value="context">上下文</TabsTrigger>}
        <TabsTrigger value="peers">跨 Bot 对话</TabsTrigger>
      </TabsList>
      <TabsContent
        value="profile"
        className="torch-card-elevated mt-4 flex flex-col items-center gap-3 rounded-2xl p-5 text-center text-body-sm"
      >
        {directory.uid === uid &&
        directory.admin &&
        card.mode === "supervision" &&
        card.assignmentId === assignment &&
        canInspect &&
        !history.isError ? (
          <ProfileIdentity
            key={assignment}
            bot={{
              id: card.botId,
              spaceId: card.spaceId,
              name: card.name,
              color: card.color,
              avatarSet: card.avatarSet,
            }}
            assignment={assignment}
          />
        ) : (
          <>
            {avatar(56)}
            <strong className="wrap-anywhere text-heading3">{card.name}</strong>
          </>
        )}
        <span>
          {card.label}
          <span className="ms-2">{title}</span>
        </span>
        {data.profile.description && <p className="wrap-anywhere">{data.profile.description}</p>}
        <p className="wrap-anywhere">模型　{model.label}</p>
        {loaded !== null && <p>已载消息　{loaded}</p>}
        <p>创建于 {new Date(data.profile.createdAt).toLocaleDateString("zh-CN")}</p>
      </TabsContent>
      <TabsContent value="context" className="mt-4 space-y-2 wrap-anywhere text-body-sm">
        {canInspect && (
          <ContextPanel
            onJump={() => showDrawer(false)}
            focus={{ ...focus, restricted: card.mode === "supervision" }}
            onDenied={() => {
              setLost(true);
              refresh();
            }}
          />
        )}
      </TabsContent>
      <TabsContent value="peers" className="mt-4 text-body-sm text-muted-foreground">
        <PeerPanel focus={focus} />
      </TabsContent>
    </Tabs>
  );
  const mentionTarget =
    card.mode === "supervision"
      ? { uid, spaceId: card.spaceId, botId: card.botId, assignmentId: assignment }
      : undefined;
  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <ChatFileZone
        target={card.name}
        url={
          "/api/v1/torchling/desk-files/" +
          encodeURIComponent(card.botId) +
          "?assignment=" +
          encodeURIComponent(assignment)
        }
      >
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
          <header className="flex shrink-0 items-center gap-2 border-b px-3 py-3">
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden"
              aria-label="打开会话目录"
              onClick={openMenu}
            >
              <Menu />
            </Button>
            {avatar(30)}
            <strong className="truncate text-body-lg">{card.name}</strong>
            <span className="shrink-0 text-label text-tone-jade">{title}</span>
            <Sheet open={drawer} onOpenChange={showDrawer}>
              <SheetTrigger
                render={
                  <Button
                    className="ms-auto xl:hidden"
                    aria-label="打开工作台详情"
                    variant="ghost"
                    size="icon"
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
          </header>
          <div
            ref={scroll.viewport}
            onScroll={scroll.onScroll}
            className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-5 text-body-sm"
            data-testid="supervision-flow"
          >
            <div ref={scroll.content} className="space-y-5">
              {(hasOlder ?? data.more) && turns[0] && (
                <Button
                  disabled={previous.isPending}
                  variant="outline"
                  onClick={() => previous.mutate(turns[0]?.createdAt ?? "")}
                >
                  更早记录
                </Button>
              )}
              {!turns.length && (
                <div className="mx-auto mt-16 flex max-w-sm flex-col items-center gap-3 rounded-2xl border bg-card p-6">
                  {avatar(56)}
                  <strong>
                    和{card.name}开始{title}对话
                  </strong>
                </div>
              )}
              {turns.map((t) => (
                <article
                  key={t.id}
                  data-turn-id={t.id}
                  className="mx-auto max-w-3xl space-y-3 wrap-anywhere whitespace-pre-wrap"
                >
                  <p
                    data-history-bubble=""
                    data-quote-message-id={`${t.id}:prompt`}
                    className="ms-auto w-fit max-w-4/5 rounded-2xl bg-tone-jade/10 px-4 py-3"
                  >
                    {t.prompt}
                  </p>
                  <div
                    data-quote-message-id={t.answer ? `${t.id}:answer` : undefined}
                    className="me-auto w-fit rounded-2xl bg-card px-4 py-3"
                  >
                    {t.answer ? (
                      <ChatMarkdown>{t.answer}</ChatMarkdown>
                    ) : t.state === "failed" ? (
                      "答复未完成，请核对任务进度。"
                    ) : (
                      "正在答复…"
                    )}
                  </div>
                </article>
              ))}
            </div>
          </div>
          <QuoteSelectionOverlay
            containerRef={scroll.viewport}
            enabled={!send.isPending}
            contentVersion={turns}
            onQuote={({ text: quote }) => {
              setQuotedText(quote);
              field.current?.focus();
            }}
          />
          {scroll.paused && (
            <Button size="sm" variant="outline" className="mx-auto" onClick={toLatest}>
              回到最新
            </Button>
          )}
          <form
            className="shrink-0 p-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim() && !busy) {
                const quote = quotedText;
                void quick.submit(async (s) => {
                  const finalText = quote ? formatQuotedPrompt(quote, s, 12000) : s;
                  if (finalText.includes("[@文档 ")) {
                    try {
                      await checkDocuments(finalText, mentionTarget);
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : "文档引用校验失败");
                      return;
                    }
                  }
                  send.mutate(finalText);
                });
              }
            }}
          >
            {(send.isError || history.isError || previous.isError) && (
              <Notice tone="error" className="mb-2 max-h-[10dvh] overflow-auto">
                会话请求失败，请重试
              </Notice>
            )}
            {quick.info}
            <div
              data-testid="composer-bar"
              className="mx-auto flex max-w-3xl flex-wrap items-center gap-2 rounded-2xl border bg-card p-2"
            >
              {quotedText && (
                <div className="basis-full">
                  <ReplyPreview body={quotedText} cancel={() => setQuotedText(null)} />
                </div>
              )}
              <div
                className="basis-full px-1 text-caption wrap-anywhere"
                aria-disabled="true"
                title="公共/项目共享服务 Bot 固定继承管理员与组织配置"
              >
                {model.label} <span className="ms-1 text-muted-foreground">仅管理员可配</span>
              </div>
              {mentionTarget ? (
                <DocumentMentionPicker
                  toolbar={quick.toolbar}
                  mention={quick.documentMention}
                  draftKey={`supervision:${assignment}:${card.botId}`}
                  draft={text}
                  target={mentionTarget}
                  change={(next, at) => {
                    drafts.set(assignment, next);
                    setText(next);
                    requestAnimationFrame(() => {
                      field.current?.focus();
                      field.current?.setSelectionRange(at, at);
                    });
                  }}
                  disabled={send.isPending || quick.busy}
                />
              ) : (
                quick.toolbar
              )}
              <FileButton />
              <Textarea
                ref={field}
                placeholder={quick.placeholder}
                aria-label={`${title}消息`}
                className="max-h-[20dvh] min-h-10 min-w-0 flex-1 resize-none border-0 max-sm:order-first max-sm:w-full max-sm:flex-none"
                rows={2}
                value={text}
                disabled={send.isPending}
                maxLength={12000}
                onKeyDown={(e) => {
                  if (quick.keyDown(e)) return;
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
                onChange={(e) => {
                  drafts.set(assignment, e.target.value);
                  setText(e.target.value);
                }}
              />
              {quick.ring}
              <Button
                aria-label="发送"
                type="submit"
                size="icon"
                className="disabled:pointer-events-auto"
                disabled={!text.trim() || busy}
              >
                <Send />
              </Button>
            </div>
          </form>
        </main>
      </ChatFileZone>
      <Divider side="right" />
      <aside aria-label="工作台详情" className={detailStyle}>
        {tabs}
      </aside>
    </div>
  );
}
