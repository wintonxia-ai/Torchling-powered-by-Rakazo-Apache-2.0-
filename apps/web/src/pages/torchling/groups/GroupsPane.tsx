import { Button, FieldError, Input, SectionHeading } from "@rakazo/ui-web";
import { Badge } from "@rakazo/ui-web/components/ui/badge";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ListPlus, RotateCcw, Send, UserPlus, Users } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { FileButton, ResumableUploadBar } from "../../../components/doc-host/ResumableUploadBar";
import { RichEmojiPicker } from "../../../components/rich-preview/RichEmojiPicker";
import { FileCard } from "../../../components/rich-preview/RichFilePreviewModal";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { useSave } from "../../../lib/query/query";
import { authorizedList, keepScopedData } from "../../../shell-v3/navigation-cache";
import {
  resolveVisualMentions,
  useVisualComposer,
  VisualLauncher,
  VisualMessage,
  VisualReturn,
} from "../../../shell-v3/workbench/companion-session";
import {
  useSplitDocState,
  useWorkbenchDocPane,
  WorkbenchRightPaneHost,
} from "../../../shell-v3/workbench/doc-pane-context";
import { useWorkspaceOptional } from "../../../shell-v3/workspace-context";
import { LinkedRecall } from "../../../stage-a/live/Origins";
import { useLiveRefresh } from "../../../stage-a/live/transport";
import { Dictate, MessageTools, ReplyPreview } from "../../shell/chat/MessageTools";
import {
  bubble,
  ConversationPanel,
  Identity,
  Timestamp,
  useConversationPanel,
} from "../ConversationPanel";
import { parseLiveMeetingCard, useLiveMeetingsEnabled } from "../live-meetings/client";
import { GroupLiveMeetingButton, GroupMeetingCard } from "../live-meetings/GroupMeetingCard";
import type { GroupLink, WorkCardRef } from "../tasks/types";
import { DynamicWorkCard, taskUrl } from "../tasks/wave5/DynamicWorkCard";
import {
  acceptInvite,
  candidates,
  createGroup,
  declineInvite,
  getGroup,
  getMessage,
  getMessages,
  listGroups,
  revokeMessage,
  sendMessage,
  setBotsPaused,
  setCursor,
} from "./api";
import { DiscussionReply } from "./DiscussionReply";
import { CandidateList, InviteDialog } from "./InviteDialog";
import { useLiveGroup, useLogPosition } from "./live";
import { MemberPanel } from "./MemberPanel";
import type { Created, Invitation, InviteInput, Mention, Message } from "./types";

function memberBadge(kind: "human" | "bot") {
  return (
    <Badge variant={kind === "human" ? "sky" : "violet"}>{kind === "human" ? "同事" : "Bot"}</Badge>
  );
}

function buildTaskLink(spaceId: string, threadId: string, messageId: string): string {
  const q = new URLSearchParams({ mode: "create", spaceId, threadId, messageId });
  return `/w/tasks/list?${q.toString()}`;
}

function rid(): string {
  return crypto.randomUUID();
}

export function GroupsPane({
  uid,
  spaceId: groupSpaceId,
  embedded = false,
  actions,
}: {
  uid: string;
  spaceId?: string | null;
  embedded?: boolean;
  actions?: ReactNode;
}) {
  const [params, set] = useSearchParams();
  const activeGroupId = params.get("group") || "";
  const spaceId = groupSpaceId ?? params.get("spaceId") ?? "";
  const highlightMessageId = params.get("messageId") || "";
  const [search, setSearch] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const membersPanel = useConversationPanel(embedded);
  const [revoking, confirm] = useState<string | null>(null);
  const [replyTo, reply] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [mentions, setMentions] = useState<Mention[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const liveMeetingsEnabled = useLiveMeetingsEnabled(spaceId);

  useLiveRefresh(() => listQuery.isEnabled && listQuery.refetch({ cancelRefetch: false }));
  const listQuery = useQuery({
    queryKey: ["torchling", "groups", uid, spaceId],
    ...authorizedList,
    placeholderData: keepScopedData(uid, spaceId),
    queryFn: listGroups,
  });

  useLiveRefresh(
    () => detailQuery.isEnabled && detailQuery.refetch({ cancelRefetch: false }),
    () => {
      setDraft("");
      setMentions([]);
      setMentionQuery(null);
      reply(null);
      confirm(null);
      setShowInvite(false);
      setShowCreate(false);
    },
  );
  const detailQuery = useQuery({
    queryKey: ["torchling", "group", uid, spaceId, activeGroupId],
    enabled: !!activeGroupId,
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: "always",
    queryFn: () => getGroup(activeGroupId),
  });

  const messagesQuery = useInfiniteQuery({
    queryKey: ["torchling", "group-messages", uid, spaceId, activeGroupId],
    enabled: !!activeGroupId,
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: "always",
    initialPageParam: null as number | null,
    queryFn: ({ pageParam, signal }) =>
      pageParam === null
        ? getMessages(activeGroupId, undefined, signal)
        : getMessages(activeGroupId, { beforeSeq: pageParam }, signal),
    refetchInterval: (q) =>
      q.state.data?.pages.some((p) =>
        p.items.some((m) => m.replies?.some((r) => r.state === "queued" || r.state === "running")),
      )
        ? 2000
        : false,
    getNextPageParam: (page, _pages, before) =>
      page.nextBeforeSeq !== null && (before === null || page.nextBeforeSeq < before)
        ? page.nextBeforeSeq
        : undefined,
  });

  const groups = listQuery.data?.items ?? [];
  const invitations = listQuery.data?.invitations ?? [];
  const detail =
    !detailQuery.isError &&
    detailQuery.data?.group.groupId === activeGroupId &&
    detailQuery.data.me.id === uid &&
    (!spaceId || detailQuery.data.space.id === spaceId)
      ? detailQuery.data
      : undefined;
  const effectiveSpaceId = detail?.space.id ?? spaceId;
  const workspace = useWorkspaceOptional();
  const archivedAiOrg = !!workspace?.data.spaces.some(
    (s) => s.id === (detail?.space.id ?? spaceId) && s.kind === "ai-organization",
  );
  const permissions =
    archivedAiOrg && detail?.permissions
      ? {
          ...detail.permissions,
          canSend: false,
          canInviteHuman: false,
          canManage: false,
          canSetRole: false,
          canLeave: false,
          canPause: false,
        }
      : detail?.permissions;
  const loaded = useMemo(() => {
    const messages = new Map<string, Message>();
    if (!messagesQuery.isError)
      for (const page of messagesQuery.data?.pages ?? [])
        for (const msg of page.items)
          if (msg.threadId === detail?.group.threadId) messages.set(msg.messageId, msg);
    return messages;
  }, [detail, messagesQuery.data, messagesQuery.isError]);
  const source = useQuery({
    queryKey: ["torchling", "group-source", uid, spaceId, activeGroupId, highlightMessageId],
    enabled:
      !!detail &&
      messagesQuery.isSuccess &&
      !!highlightMessageId &&
      !loaded.has(highlightMessageId),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: "always",
    queryFn: () => getMessage(activeGroupId, highlightMessageId),
  });
  const original =
    !source.isError &&
    !source.isFetching &&
    source.data?.threadId === detail?.group.threadId &&
    source.data?.messageId === highlightMessageId
      ? source.data
      : undefined;
  const messages = useMemo(() => {
    const values = Array.from(loaded.values());
    if (original && !loaded.has(original.messageId) && !messagesQuery.isError)
      values.push(original);
    return values.sort((a, b) => a.seq - b.seq);
  }, [loaded, original, messagesQuery.isError]);
  const filtered = useMemo(
    () =>
      groups.filter((g) => g.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())),
    [groups, search],
  );

  const memberCandidates = useMemo(() => {
    if (!detail) return [];
    return detail.members.map((m) => ({
      participantId: m.participantId,
      name: m.name,
      kind: m.kind,
    }));
  }, [detail]);

  const visibleMentionCandidates = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLocaleLowerCase();
    return memberCandidates.filter((c) => c.name.toLocaleLowerCase().includes(q));
  }, [memberCandidates, mentionQuery]);

  useLiveGroup(uid, spaceId, activeGroupId, detail?.group.threadId, messagesQuery.isSuccess);
  const { log, onScroll, jump, unseen } = useLogPosition(
    detail?.group.threadId,
    messages.at(-1)?.seq,
    highlightMessageId,
    messages.some((m) => m.messageId === highlightMessageId),
  );

  const mayWithdraw =
    detail?.group.active === true &&
    permissions?.canSend === true &&
    (detail.group.role === "owner" ||
      (detail.group.role === "admin" && permissions.canManage === true));
  const confirmedId =
    mayWithdraw && messages.some((m) => m.messageId === revoking && m.canRevoke === true)
      ? revoking
      : null;
  const currentQuote = messages.find((m) => m.messageId === replyTo);
  const stale = [
    ["torchling", "groups", uid, spaceId],
    ["torchling", "group", uid, spaceId, activeGroupId],
  ];
  const preferences = useSave<{ pinned?: boolean; muted?: boolean }>({
    save: (data) => setCursor(activeGroupId, data),
    stale,
    failed: "群设置未保存，请重试",
  });
  const revoke = useSave<string>({
    save: (id) => revokeMessage(activeGroupId, id),
    stale: [
      ...stale,
      ["torchling", "group-messages", uid, spaceId, activeGroupId],
      ["torchling", "group-source", uid, spaceId, activeGroupId],
      ["torchling", "search", uid],
    ],
    onSaved: (_, id) => {
      confirm(null);
      if (replyTo === id) reply(null);
    },
    onFailed: () => {
      confirm(null);
      void messagesQuery.refetch();
      void detailQuery.refetch();
    },
    failed: "撤回失败，请检查群权限或刷新重试",
  });

  const pause = useSave<boolean, unknown>({
    save: (paused) => setBotsPaused(activeGroupId, paused),
    stale: [
      ["torchling", "group", uid, spaceId, activeGroupId],
      ["torchling", "group-messages", uid, spaceId, activeGroupId],
    ],
    failed: "无法更改 Bot 状态，请刷新后重试。",
  });
  const botCount = mentions.filter((m) =>
    memberCandidates.some((c) => c.participantId === m.participantId && c.kind === "bot"),
  ).length;
  const mentionLimit = detail?.botMentionLimit ?? 3;
  const hasBotMention = botCount > 0;
  const pane = useWorkbenchDocPane();
  const split = useSplitDocState();
  const address = useMemo(
    () => resolveVisualMentions(draft, memberCandidates, mentions),
    [draft, memberCandidates, mentions],
  );
  const visual = useVisualComposer({
    bot: address.bot,
    human: address.human,
    replyId: currentQuote?.visualCard?.sessionId,
  });
  const blocked = (hasBotMention || visual.consume) && !!detail?.botsPaused;
  const sendSave = useSave<{ body: string; mentions: Mention[] }, unknown>({
    save: ({ body, mentions: m }) =>
      sendMessage(activeGroupId, {
        requestId: rid(),
        body,
        replyTo: currentQuote?.messageId,
        mentions: m.length > 0 ? m : undefined,
      }),
    stale: [
      ["torchling", "group-messages", uid, spaceId, activeGroupId],
      ["torchling", "search", uid],
      ["torchling", "groups", uid, spaceId],
    ],
    onSaved: () => {
      setDraft("");
      reply(null);
      setMentions([]);
      setMentionQuery(null);
    },
    failed: "发送失败，请重试。",
  });

  const hasContent = visual.consume
    ? visual.active || address.prompt.length > 0
    : draft.trim().length > 0;
  const sendDisabled = !hasContent || blocked || sendSave.pending;
  const handleSend = useCallback(() => {
    if (sendDisabled) return;
    if (visual.consume) {
      void visual.submit(address.prompt).then((ok) => {
        if (!ok) return;
        setDraft((d) => (d === draft ? "" : d));
        reply(null);
        setMentions([]);
        setMentionQuery(null);
      });
      return;
    }
    sendSave.run({ body: draft.trim(), mentions });
  }, [draft, mentions, sendSave, sendDisabled, visual, address.prompt]);

  const handleInput = useCallback(
    (value: string) => {
      setDraft(value);
      setMentions((items) =>
        items.filter((m) =>
          memberCandidates.some(
            (c) => c.participantId === m.participantId && value.includes(`@${c.name}`),
          ),
        ),
      );
      const atIndex = value.lastIndexOf("@");
      if (atIndex >= 0) {
        const after = value.slice(atIndex + 1);
        if (!after.includes(" ") && after.length <= 20) {
          setMentionQuery(after);
          return;
        }
      }
      setMentionQuery(null);
    },
    [memberCandidates],
  );

  const insertMention = useCallback(
    (c: { participantId: string; name: string }) => {
      const atIndex = draft.lastIndexOf("@");
      if (atIndex < 0) return;
      const before = draft.slice(0, atIndex);
      const after = draft.slice(atIndex + 1 + (mentionQuery?.length ?? 0));
      setDraft(`${before}@${c.name} ${after}`);
      setMentions((prev) =>
        prev.some((m) => m.participantId === c.participantId)
          ? prev
          : [...prev, { participantId: c.participantId, intent: "mention" as const }],
      );
      setMentionQuery(null);
      inputRef.current?.focus();
    },
    [draft, mentionQuery],
  );

  const goGroup = useCallback(
    (gid: string) => {
      const next: Record<string, string> = {};
      next.group = gid;
      if (spaceId) next.spaceId = spaceId;
      set(next);
    },
    [set, spaceId],
  );

  const empty = !activeGroupId && listQuery.isSuccess && !groups.length;
  return (
    <>
      {(!embedded || !activeGroupId) && (
        <aside
          aria-label="群列表"
          className={`${activeGroupId ? "hidden md:flex" : "flex"} w-full min-w-0 flex-col border-r p-3 ${empty ? "flex-1" : "shrink-0 md:w-72"}`}
        >
          {!empty && (
            <div className="mb-3 flex items-center gap-2">
              <Input
                aria-label="搜索群"
                placeholder="搜索群"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <Button size="sm" aria-label="创建群" onClick={() => setShowCreate(true)}>
                创建
              </Button>
            </div>
          )}
          {invitations.length > 0 && (
            <section aria-label="待处理邀请" className="mb-3">
              <SectionHeading variant="label">待处理邀请</SectionHeading>
              {invitations.map((inv) => (
                <InvitationRow key={inv.inviteId} inv={inv} uid={uid} spaceId={spaceId} />
              ))}
            </section>
          )}
          <div className="overflow-y-auto">
            {filtered.map((g) => (
              <button
                type="button"
                key={g.groupId}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-body-sm hover:bg-muted${activeGroupId === g.groupId ? " bg-accent" : ""}`}
                aria-pressed={activeGroupId === g.groupId}
                onClick={() => goGroup(g.groupId)}
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-full border bg-card">
                  <Users className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{g.name}</span>
                  {!g.active && (
                    <span className="block text-caption text-muted-foreground">已离群</span>
                  )}
                </span>
                {g.unread > 0 && (
                  <span className="ml-auto shrink-0 rounded-full bg-primary px-1.5 text-caption text-primary-foreground">
                    {g.unread}
                  </span>
                )}
              </button>
            ))}
            {empty ? (
              <div className="flex flex-col items-center gap-3 py-8">
                <p className="text-body-sm text-muted-foreground">暂无群</p>
                <Button size="sm" onClick={() => setShowCreate(true)}>
                  创建群
                </Button>
              </div>
            ) : (
              filtered.length === 0 && (
                <p role="status" className="p-3 text-body-sm text-muted-foreground">
                  {listQuery.isPending
                    ? "正在读取群列表…"
                    : listQuery.isError
                      ? "群列表暂时不可用"
                      : "没有匹配的群"}
                </p>
              )
            )}
          </div>
        </aside>
      )}

      <section
        className={`${activeGroupId ? "flex" : empty ? "hidden" : "hidden md:flex"} torch-main-canvas min-w-0 flex-1 flex-col`}
      >
        {detail ? (
          <>
            <header className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
              <Button
                className="md:hidden"
                variant="ghost"
                size="sm"
                aria-label="返回群列表"
                onClick={() => goGroup("")}
              >
                <ChevronLeft />
              </Button>
              <SectionHeading as="h2" variant="heading">
                {detail.group.name}
                {detail.group.dissolved ? "（已解散，只读）" : ""}
              </SectionHeading>
              <Badge variant="jade">{detail.members.length} 成员</Badge>
              {detail.pending
                ?.filter((inv) => inv.state === "pending")
                .map((inv) => (
                  <Badge key={inv.inviteId} variant="sky">
                    {inv.target.name} 待接受
                  </Badge>
                ))}
              {permissions?.canPause && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pause.pending}
                  onClick={() => pause.run(!detail.botsPaused)}
                >
                  {detail.botsPaused ? "恢复 Bot" : "暂停 Bot"}
                </Button>
              )}
              {detail.botsPaused && <Badge variant="secondary">Bot 已暂停</Badge>}
              {actions}
              {detail.group.cursor && (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={preferences.pending}
                    onClick={() => preferences.run({ pinned: !detail.group.cursor?.pinned })}
                  >
                    {detail.group.cursor.pinned ? "取消置顶" : "置顶"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={preferences.pending}
                    onClick={() => preferences.run({ muted: !detail.group.cursor?.muted })}
                  >
                    {detail.group.cursor.muted ? "恢复通知" : "静音"}
                  </Button>
                </>
              )}
              <TorchlingModal
                title="撤回此消息？"
                open={Boolean(confirmedId)}
                size="sm"
                busy={revoke.pending}
                onClose={() => confirm(null)}
                footer={
                  <>
                    <Button
                      variant="outline"
                      disabled={revoke.pending}
                      onClick={() => confirm(null)}
                    >
                      取消
                    </Button>
                    <Button
                      variant="destructive"
                      disabled={revoke.pending || !confirmedId}
                      onClick={() => {
                        if (confirmedId) revoke.run(confirmedId);
                      }}
                    >
                      确认撤回
                    </Button>
                  </>
                }
              >
                <p className="text-body-sm text-muted-foreground">
                  撤回后，群成员将无法查看原文，引用也会失效。
                </p>
              </TorchlingModal>
              {liveMeetingsEnabled && detail.group.active && !detailQuery.isError && (
                <GroupLiveMeetingButton
                  spaceId={effectiveSpaceId || spaceId}
                  groupId={activeGroupId}
                />
              )}
              {detail.group.active && !detailQuery.isError && (
                <Button
                  size="sm"
                  variant="outline"
                  className="ml-auto"
                  onClick={() => setShowInvite(true)}
                >
                  <UserPlus className="mr-1 size-3" />
                  {permissions?.canInviteHuman ? "邀请" : "邀请 Bot"}
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                aria-label="群聊设置"
                title="群成员与群聊设置"
                aria-expanded={!split && membersPanel.open}
                onClick={() => {
                  if (split) pane?.closeDoc();
                  membersPanel.setOpen(!!split || !membersPanel.open);
                }}
              >
                <Users className="size-4" />
                群聊设置
              </Button>
            </header>
            <div className="flex min-h-0 flex-1">
              <ResumableUploadBar
                key={activeGroupId}
                target={{
                  ownerKind: "group_chat",
                  ownerObjectId: activeGroupId,
                  space: effectiveSpaceId,
                  actor: uid,
                }}
                label={detail.group.name}
                enabled={!!permissions?.canSend && !messagesQuery.isError}
                reply={currentQuote?.messageId}
                onUploaded={() => {
                  reply(null);
                  void messagesQuery.refetch();
                  void listQuery.refetch();
                }}
              >
                <div
                  ref={log}
                  onScroll={onScroll}
                  role="log"
                  aria-label="消息列表"
                  className="flex-1 overflow-y-auto p-4"
                >
                  {messagesQuery.isError && (
                    <p role="alert">
                      无法读取群消息，请确认群权限。
                      <Button variant="outline" onClick={() => void messagesQuery.refetch()}>
                        重试
                      </Button>
                    </p>
                  )}
                  {highlightMessageId &&
                    !loaded.has(highlightMessageId) &&
                    !original &&
                    source.isError && <p role="status">原消息已不可用或无权查看</p>}
                  {messagesQuery.hasNextPage && !messagesQuery.isError && (
                    <div className="mb-3 text-center">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={messagesQuery.isFetching}
                        onClick={() => void messagesQuery.fetchNextPage({ cancelRefetch: false })}
                      >
                        {messagesQuery.isFetchingNextPage ? "加载中…" : "加载更早消息"}
                      </Button>
                    </div>
                  )}
                  {messages.map((msg) => (
                    <MessageRow
                      key={msg.messageId}
                      groupId={activeGroupId}
                      msg={msg}
                      retryScope={
                        permissions?.canSend && !detail.botsPaused && msg.mine
                          ? [uid, spaceId]
                          : undefined
                      }
                      reply={() => {
                        reply(msg.messageId);
                        inputRef.current?.focus();
                      }}
                      revoke={
                        mayWithdraw && msg.canRevoke === true
                          ? () => confirm(msg.messageId)
                          : undefined
                      }
                      spaceId={effectiveSpaceId}
                      threadId={detail.group.threadId}
                      canConvert={!!permissions?.canSend}
                      highlighted={msg.messageId === highlightMessageId}
                    />
                  ))}
                  {messagesQuery.isSuccess && messages.length === 0 && (
                    <p className="text-body-sm text-muted-foreground">
                      {permissions?.canSend ? "暂无消息，发送第一条吧" : "暂无可读消息"}
                    </p>
                  )}
                </div>
                {unseen && (
                  <Button variant="outline" size="sm" className="mx-auto" onClick={jump}>
                    有新消息，回到最新
                  </Button>
                )}
                {permissions?.canSend && !messagesQuery.isError && (
                  <div className="torch-card-elevated relative m-3 rounded-2xl p-3">
                    {visibleMentionCandidates.length > 0 && (
                      <div
                        role="listbox"
                        aria-label="提及候选"
                        className="absolute bottom-full left-3 right-3 mb-1 max-h-48 overflow-y-auto rounded-lg border bg-popover shadow-md"
                      >
                        {visibleMentionCandidates.map((c) => (
                          <button
                            type="button"
                            key={c.participantId}
                            role="option"
                            className="flex w-full items-center gap-2 px-3 py-2 text-body-sm hover:bg-muted disabled:opacity-50"
                            disabled={
                              c.kind === "bot" && (detail.botsPaused || botCount >= mentionLimit)
                            }
                            aria-disabled={
                              c.kind === "bot" && (detail.botsPaused || botCount >= mentionLimit)
                            }
                            onClick={() => insertMention(c)}
                          >
                            <span>{c.name}</span>
                            {memberBadge(c.kind)}
                          </button>
                        ))}
                      </div>
                    )}
                    {blocked && (
                      <p role="status" className="mb-2 text-caption text-muted-foreground">
                        Bot 已暂停，请移除 Bot 提及后再发送。
                      </p>
                    )}
                    {mentions.length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1">
                        {hasBotMention && (
                          <span className="text-caption text-muted-foreground">
                            每条消息最多提及 {mentionLimit} 个 Bot，各回复一次。正式立项请转任务。
                          </span>
                        )}
                        {mentions.map((m) => (
                          <span
                            key={m.participantId}
                            className="rounded-full bg-secondary px-2 py-0.5 text-caption"
                          >
                            @
                            {memberCandidates.find((c) => c.participantId === m.participantId)
                              ?.name ?? "成员"}
                          </span>
                        ))}
                      </div>
                    )}
                    {currentQuote && (
                      <ReplyPreview
                        body={currentQuote.body.slice(0, 120)}
                        cancel={() => reply(null)}
                      />
                    )}
                    <VisualReturn />
                    {visual.tray}
                    <div className="flex gap-2">
                      {!detail.botsPaused ? <VisualLauncher /> : null}
                      <FileButton />
                      <RichEmojiPicker
                        input={inputRef}
                        value={draft}
                        change={handleInput}
                        disabled={sendSave.pending}
                      />
                      <Dictate
                        disabled={sendSave.pending}
                        insert={(text) => setDraft((d) => (d + text).slice(0, 8000))}
                      />
                      <textarea
                        disabled={sendSave.pending}
                        maxLength={8000}
                        ref={inputRef}
                        data-work-thread={detail.group.threadId}
                        data-work-uid={uid}
                        data-work-group={activeGroupId}
                        className="min-h-16 min-w-0 flex-1 resize-none rounded-lg bg-transparent px-2 py-2 text-body"
                        placeholder="输入消息，@ 提及成员…"
                        value={draft}
                        onChange={(e) => handleInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            handleSend();
                          }
                        }}
                      />
                      <Button aria-label="发送" disabled={sendDisabled} onClick={handleSend}>
                        <Send className="size-4" />
                      </Button>
                    </div>
                  </div>
                )}
              </ResumableUploadBar>
              <WorkbenchRightPaneHost>
                {permissions && detail && !split && (
                  <ConversationPanel panel={membersPanel} title="群成员">
                    <MemberPanel
                      key={`${detail.group.groupId}:${detail.group.version}`}
                      group={detail.group}
                      members={detail.members}
                      permissions={permissions}
                      meId={detail.me.id}
                      groupId={detail.group.groupId}
                      uid={uid}
                      spaceId={effectiveSpaceId}
                    />
                  </ConversationPanel>
                )}
              </WorkbenchRightPaneHost>
            </div>
          </>
        ) : (
          <div className="p-5 text-muted-foreground">
            {activeGroupId ? (
              <>
                <Button variant="ghost" onClick={() => goGroup("")}>
                  返回群列表
                </Button>
                {detailQuery.isPending ? "正在核实成员权限…" : "此群已不可用或访问权限已失效"}
              </>
            ) : filtered.length ? (
              "选择一个群查看消息"
            ) : null}
          </div>
        )}
      </section>

      {showCreate && (
        <CreateGroupDialog
          uid={uid}
          spaceId={spaceId}
          onClose={() => setShowCreate(false)}
          onCreated={(group) => {
            setShowCreate(false);
            goGroup(group.groupId);
          }}
        />
      )}
      {showInvite && detail?.group.active && !detailQuery.isError && (
        <InviteDialog
          key={detail.group.groupId + String(detail.permissions.canInviteHuman)}
          canInviteHuman={detail.permissions.canInviteHuman === true}
          groupId={detail.group.groupId}
          groupName={detail.group.name}
          existingMembers={detail.members}
          pending={detail.pending}
          uid={uid}
          spaceId={spaceId}
          onClose={() => setShowInvite(false)}
          onInvited={() => setShowInvite(false)}
        />
      )}
    </>
  );
}

function MessageRow({
  retryScope,
  groupId,
  reply,
  revoke,
  msg,
  spaceId,
  threadId,
  canConvert,
  highlighted,
}: {
  retryScope?: readonly [string, string];
  msg: Message & {
    docId?: string;
    revisionId?: string;
    file?: { docId?: string; revisionId?: string };
    workCard?: WorkCardRef;
    linkedWork?: GroupLink;
  };
  groupId: string;
  reply: () => void;
  revoke?: () => void;
  spaceId: string;
  threadId: string;
  canConvert: boolean;
  highlighted: boolean;
}) {
  const meetingCard = String(msg.author.kind) === "system" ? parseLiveMeetingCard(msg.body) : null;
  return (
    <div
      id={`msg-${msg.messageId}`}
      className={
        "group/tools mb-5 flex gap-3 " +
        (msg.mine ? "flex-row-reverse " : "") +
        (highlighted ? "rounded-xl bg-accent/50 p-2 ring-1 ring-tone-gold/50" : "")
      }
    >
      <Identity name={msg.author.name} bot={msg.author.kind === "bot"} />
      <div
        className={
          "flex min-w-0 flex-col gap-1 " +
          (msg.visualCard ? "w-full max-w-[480px] " : "max-w-4/5 lg:max-w-[68%] ") +
          (msg.mine ? "items-end" : "items-start")
        }
      >
        <div className="flex items-center gap-2">
          <span className="truncate font-medium text-body-sm">{msg.author.name}</span>
          {memberBadge(msg.author.kind)}
        </div>
        {msg.replyTo && <ReplyPreview body={msg.quote} />}
        {msg.visualCard ? (
          <VisualMessage card={msg.visualCard} />
        ) : msg.file ? (
          <FileCard
            {...msg.file}
            docId={msg.file.docId ?? msg.docId}
            revisionId={msg.file.revisionId ?? msg.revisionId}
            name={msg.body}
            space={spaceId}
            url={
              "/api/torchling/groups/" +
              encodeURIComponent(groupId) +
              "/files?file=" +
              encodeURIComponent(msg.messageId)
            }
          />
        ) : meetingCard ? (
          <GroupMeetingCard card={meetingCard} spaceId={spaceId} />
        ) : (
          <p className={bubble(msg.mine)}>{msg.body}</p>
        )}
        {msg.replies?.map((r) => (
          <DiscussionReply
            key={r.id}
            reply={r}
            groupId={groupId}
            messageId={msg.messageId}
            retryScope={retryScope}
          />
        ))}
        {msg.workCard?.threadId === threadId &&
          msg.workCard.groupId === groupId &&
          msg.workCard.spaceId === spaceId &&
          msg.workCard.messageId === msg.messageId &&
          msg.workCard.hostKind === "managed_group" && <DynamicWorkCard card={msg.workCard} />}
        <div className="flex flex-wrap items-center gap-2">
          <Timestamp date={msg.createdAt} />
          {msg.mine && <LinkedRecall message={msg.messageId} thread={threadId} />}
          <MessageTools
            target={{ id: msg.messageId, body: msg.body }}
            reply={canConvert ? reply : undefined}
          >
            {msg.linkedWork && /^T-\d{3,}$/.test(msg.linkedWork.linkedTaskNo) ? (
              <Link
                className="inline-flex min-h-9 items-center text-tone-jade"
                to={taskUrl(msg.linkedWork.linkedSpaceId, msg.linkedWork.linkedWorkId)}
              >
                查看原单 {msg.linkedWork.linkedTaskNo}
              </Link>
            ) : (
              canConvert &&
              !msg.workCard && (
                <Link
                  className="inline-flex items-center gap-1 rounded-lg bg-tone-jade/10 px-2.5 py-1 text-label text-tone-jade focus-visible:ring-2 focus-visible:ring-ring"
                  to={buildTaskLink(spaceId, threadId, msg.messageId)}
                >
                  <ListPlus className="size-3" />
                  转任务
                </Link>
              )
            )}
            {revoke && (
              <Button type="button" variant="ghost" size="xs" onClick={revoke}>
                <RotateCcw />
                撤回
              </Button>
            )}
          </MessageTools>
        </div>
      </div>
    </div>
  );
}

export function InvitationRow({
  inv,
  uid,
  spaceId,
}: {
  inv: Invitation;
  uid: string;
  spaceId: string;
}) {
  const [, navigate] = useSearchParams();
  const acceptSave = useSave<void, unknown>({
    save: () => acceptInvite(inv.inviteId),
    stale: [["torchling", "groups", uid, spaceId]],
    onSaved: () => navigate({ spaceId, group: inv.groupId }),
    failed: "接受邀请失败。",
  });
  const declineSave = useSave<void, unknown>({
    save: () => declineInvite(inv.inviteId),
    stale: [["torchling", "groups", uid, spaceId]],
    failed: "拒绝邀请失败。",
  });
  const busy = acceptSave.pending || declineSave.pending;
  return (
    <div className="mb-1 rounded-lg border p-2 text-caption">
      <p className="font-medium">{inv.groupName}</p>
      <p className="text-muted-foreground">{inv.inviter.name} 邀请你</p>
      <div className="mt-1 flex gap-1">
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => acceptSave.run()}>
          接受
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => declineSave.run()}>
          拒绝
        </Button>
      </div>
    </div>
  );
}

export function CreateGroupDialog({
  uid,
  spaceId,
  onClose,
  onCreated,
}: {
  uid: string;
  spaceId: string;
  onClose: () => void;
  onCreated: (group: Created) => void;
}) {
  const choices = useQuery({
    queryKey: ["torchling", "group-candidates", uid, spaceId],
    enabled: !!spaceId,
    queryFn: () => candidates(spaceId),
    retry: false,
    gcTime: 0,
  });
  const candidateKind = choices.data?.spaceKind;
  const data = useWorkspaceOptional()?.data;
  const me = data?.people.find((p) => p.id === uid);
  const identity =
    me && "externalBot" in me ? me.externalBot : data?.bots.find((bot) => bot.isMain);
  const mainBotId = data ? data.uid === uid && identity?.id : choices.data?.mainBotId;
  const [selected, select] = useState<InviteInput[]>([]);
  const toggle = (kind: InviteInput["kind"], targetId: string) =>
    select((prev) => {
      const next = prev.filter((x) => x.kind !== kind || x.targetId !== targetId);
      return next.length === prev.length ? [...prev, { kind, targetId }] : next;
    });
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const receipt = useRef<{ key: string; requestId: string } | null>(null);
  const createSave = useSave<void, Created>({
    save: () => {
      const key = JSON.stringify([uid, spaceId, name, selected]);
      if (receipt.current?.key !== key) receipt.current = { key, requestId: rid() };
      return createGroup({
        requestId: receipt.current.requestId,
        createSpaceId: spaceId,
        name: name.trim(),
        ...(selected.length ? { invitees: selected } : {}),
      });
    },
    stale: [["torchling", "groups", uid, spaceId]],
    onSaved: onCreated,
    onFailed: (err) => setFormError(err.message),
    failed: "创建群失败。",
  });
  return (
    <TorchlingModal
      title="创建群"
      size="lg"
      initialFocus={nameRef}
      busy={createSave.pending}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={createSave.pending}>
            取消
          </Button>
          <Button
            onClick={() => createSave.run()}
            disabled={!spaceId || !name.trim() || createSave.pending}
          >
            {createSave.pending ? "创建中…" : "创建"}
          </Button>
        </>
      }
    >
      <div className="mb-3">
        <span className="mb-1 block text-body-sm text-muted-foreground">群名称</span>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="输入群名称"
          aria-label="群名称"
          ref={nameRef}
        />
      </div>
      {choices.isError ? (
        <FieldError>成员列表加载失败，可先建群后邀请。</FieldError>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          {(
            [
              "同事",
              candidateKind === "project" ? "项目助手与公共岗" : "已批准公共岗",
              "我的私人 Bot",
            ] as const
          ).map((label, i) => {
            const kind = i === 0 ? "human" : "bot";
            const bots = choices.data?.bots ?? [];
            const middle =
              candidateKind === "project"
                ? [
                    ...bots
                      .filter((b) => b.botKind === "project")
                      .map((b) => ({ ...b, sub: "本项目助手" })),
                    ...bots
                      .filter((b) => b.botKind === "public")
                      .map((b) => ({ ...b, sub: "公共岗" })),
                  ]
                : bots.filter((b) => b.botKind === "public");
            return (
              <CandidateList
                key={label}
                label={label}
                memberIds={new Set()}
                candidates={
                  (i === 0
                    ? choices.data?.humans
                    : i === 1
                      ? middle
                      : bots.filter((b) => b.botKind === "private" && b.id === mainBotId)) ?? []
                }
                selectedId={selected.filter((x) => x.kind === kind).map((x) => x.targetId)}
                onSelect={(id) => toggle(kind, id)}
                emptyText={choices.isLoading ? "加载中…" : "暂无可选成员"}
              />
            );
          })}
        </div>
      )}
      {candidateKind === "shared" && (
        <p className="mt-3 text-caption text-muted-foreground">
          群聊用于与同事协作，建议邀请同事加入。
        </p>
      )}
      <p className="mt-3 text-caption text-muted-foreground">
        同事接受邀请后加入。选中的私人 Bot 将分享给本群，可随时收回。
      </p>
      {formError && <FieldError>{formError}</FieldError>}
    </TorchlingModal>
  );
}
