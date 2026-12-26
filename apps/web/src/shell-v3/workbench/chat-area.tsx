import { Trans } from "@lingui/react/macro";
import type { Bot } from "@rakazo/contracts";
import { copyableMessageText } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import { BotAvatar, Button, buttonVariants, toast } from "@rakazo/ui-web";
import { ClipboardPlus, Plus, UsersRound } from "lucide-react";
import type { ComponentProps } from "react";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useLocation } from "react-router-dom";
import { LocalBrowserTopBarControl } from "../../components/local-browser/LocalBrowserTopBarControl";
import { SkillReadScope } from "../../components/messages/SkillReadReceipt";
import { SpecialistDraftHandoffHostContext } from "../../components/messages/SpecialistDraftHandoffCard";
import { appendHandoffDraft } from "../../components/messages/specialist-draft-detector";
import { DeskFiles } from "../../components/rich-preview/ChatFileZone";
import { enterpriseDictation } from "../../lib/calls/dictation";
import {
  composerDraftKey,
  offerComposerText,
  readComposerDraft,
  readComposerDraftBindings,
  replaceComposerDraft,
} from "../../lib/composer/composer-draft";
import { queryClient, useQueryUserId } from "../../lib/query/query";
import { MemberInbox } from "../../pages/role-workbench/member-confirmation";
import { CompanyPrivateChat } from "../../pages/shell/chat/CompanyPrivateChat";
import { ChatColumn } from "../../pages/shell/chat/chat-column";
import { ChatHeader } from "../../pages/shell/chat/chat-header";
import { Transcript } from "../../pages/shell/chat/transcript";
import { ChatComposerArea } from "../../pages/shell/composer/chat-composer-area";
import { GroupPauseBar } from "../../pages/space/GroupRouting";
import { GoalPrompt } from "../../pages/torchling/goals/GoalPrompt";
import { cancelHighlight, useHistoryAction } from "../../pages/torchling/history-jump";
import { ThreadMeetingCard } from "../../pages/torchling/meetings/MeetingPreFlightCard";
import { EvolutionProposalInbox } from "../../stage-a/evolution/EvolutionProposalInbox";
import { DesktopScreen, ManagedDesktop } from "../../stage-a/runtime/ManagedDesktop";
import { sameSession, WaitingForTarget } from "../access-retry";
import { MailContext, mailCanUseInSpace } from "../MailKeepAlive";
import { navigationAccess } from "../navigation-cache";
import { useWorkspace } from "../workspace-context";
import {
  applyTopicBoundaryToSnapshot,
  isMessageWithinTopicBoundary,
  useTopicBoundaryStartSeq,
} from "./clean-topic";
import { VisualChatTools } from "./companion-session";
import { FirstRoutineOfferBanner } from "./FirstRoutineOfferBanner";
import { MailReference, mailMentionTarget } from "./MailReference";
import {
  botThreadTarget,
  clearRememberedThreadId,
  scopedChatPath,
  topicDraftThreadId,
  workbenchChatPath,
  writableNativeSingleChat,
} from "./multi-thread";
import { withOrgCreator } from "./OrgCreator";
import { StreamConnectionBanner } from "./StreamConnectionBanner";
import { createTopicThread, ThreadTabBar, ThreadUnavailableCard } from "./ThreadTabBar";
import type { Card } from "./target";
import { DeskContext } from "./target";
import { useInsight } from "./use-insight";
import type { WorkbenchController } from "./use-workbench-controller";
export type PersonalMainBotTarget = { botId: string; spaceId?: string };

export function resolvePersonalMainBot(
  spaces: WorkbenchController["spaces"] | undefined,
): PersonalMainBotTarget | undefined {
  if (!spaces) return undefined;
  const readTarget = (item: (typeof spaces)[number]): PersonalMainBotTarget | undefined => {
    if (
      !("personalMainBotId" in item) ||
      typeof item.personalMainBotId !== "string" ||
      !item.personalMainBotId
    ) {
      return undefined;
    }
    return {
      botId: item.personalMainBotId,
      spaceId: "id" in item && typeof item.id === "string" ? item.id : undefined,
    };
  };
  for (const item of spaces) {
    if ("kind" in item && item.kind === "private") {
      const target = readTarget(item);
      if (target) return target;
    }
  }
  for (const item of spaces) {
    const target = readTarget(item);
    if (target) return target;
  }
  return undefined;
}

export function openPersonalMainBotChat(input: {
  personalMain: PersonalMainBotTarget;
  activeSpaceId?: string;
  openSpaceChat?: (spaceId: string, path: string) => void;
  openBot: (botId: string) => void;
  navigate?: (path: string) => void;
}): void {
  const { personalMain, activeSpaceId, openSpaceChat, openBot, navigate } = input;
  if (personalMain.spaceId && activeSpaceId !== personalMain.spaceId) {
    const path =
      "/app/" +
      encodeURIComponent(personalMain.botId) +
      "?" +
      new URLSearchParams({ spaceId: personalMain.spaceId });
    if (openSpaceChat) {
      openSpaceChat(personalMain.spaceId, path);
      return;
    }
    navigate?.(path);
    return;
  }
  openBot(personalMain.botId);
}

function assignWorkNow(botId: string, threadId: string | undefined, focus: () => void) {
  const key = composerDraftKey({ botId, threadId });
  if (!readComposerDraft(key)) offerComposerText(key, "请直接说明要交办的任务");
  focus();
}

function AssignWork({ uid, card, focus }: { uid: string; card: Card; focus: () => void }) {
  const board = useInsight<{ available: boolean; spaceId: string }>(
    { uid, bot: card.botId, version: card.lastVisibleActivityAt },
    "tasks",
    { filter: "all", offset: "0" },
  );
  const target = board.data?.data;
  const allowed =
    !board.isError && !board.revoked && target?.available && target.spaceId === card.spaceId;
  if (!allowed) return <AssignLink />;
  return (
    <Button type="button" onClick={focus}>
      <ClipboardPlus className="size-4" />
      交办一项工作
    </Button>
  );
}

function AssignLink({ to }: { to?: string }) {
  return (
    <Link className={buttonVariants({ variant: "default" })} to={to ?? "/w/tasks"}>
      <ClipboardPlus className="size-4" />
      交办一项工作{!to && " · 选择空间"}
    </Link>
  );
}

function PrivateRoutineOffer(props: ComponentProps<typeof FirstRoutineOfferBanner>) {
  const { data, activeSpaceId, denied } = useWorkspace();
  const uid = useQueryUserId();
  const { event } = props;
  if (
    !event ||
    denied ||
    uid !== data.uid ||
    activeSpaceId !== event.spaceId ||
    !data.spaces.some((s) => s.id === event.spaceId && s.kind === "private") ||
    !data.bots.some((b) => b.id === event.botId) ||
    data.publicBots.some((b) => b.id === event.botId) ||
    data.posts?.some((b) => b.id === event.botId)
  )
    return null;
  return <FirstRoutineOfferBanner {...props} />;
}

export function WorkbenchChatArea({
  embedded,
  groupId,
  rpc,
  queries,
  userId,
  setBots,
  spaces,
  bootstrapMe,
  refreshBots,
  chatPreferences,
  enterToSend,
  showToolActivity,
  thread,
  setPanel,
  setModelFocusRequest,
  agentSkills,
  refreshAgentSkills,
  voiceStatus,
  call,
  callBot,
  openCall,
  mobileSidebarOpen,
  setMobileSidebarOpen,
  panelCoversChat,
  inGroup,
  active,
  activeGroup,
  userBubble,
  dialogs,
  speakingMessageId,
  speakMessage,
  callHoldsSpeaker,
  read,
  threadRead,
  routeThreadId,
  activeThreadId,
  streamStatus,
  refreshActiveThread,
  loadOlder,
  loadingOlder,
  addSkillRoutine,
  recordingSkill,
  modelShortcuts,
  chatPanelOpen,
  toggleChatPanel,
  focusComposer,
  registerQuoteShortcut,
  findOpen,
  setFindOpen,
  findInputRef,
  openSettings,
  openImportSetup,
  openAgentImport,
  view,
  activeSnapshot,
  composerRunning,
  composerMentionTargets,
  showNewBotPrompt,
  scrollRequest,
  clearScrollRequest,
  jumpToReplyMessage,
  computerControls,
  composer,
  openChatSettings,
  openBot,
  openSpaceChat,
  navigate,
  replyToMessage,
  quoteMessage,
  markMessageUnread,
  openPeerMessages,
}: WorkbenchController & { embedded: boolean }) {
  const desk = useContext(DeskContext);
  const { pathname } = useLocation();
  const workbenchSpaceId =
    pathname.startsWith("/w/workbench") || desk?.card?.mode === "organization"
      ? desk?.spaceId
      : undefined;
  const navigateThread = (path: string) => navigate?.(scopedChatPath(path, workbenchSpaceId));
  const mail = useContext(MailContext);
  const space = spaces?.find((s) => s.id === active?.spaceId);
  const spaceKind = space && "kind" in space ? space.kind : undefined;
  const peers = space && "peers" in space ? space.peers : undefined;
  const hasSpacePeers = Array.isArray(peers) && peers.length > 0;
  const isSharedOrPublicBot = Boolean(
    active &&
      (spaces?.some((s) => s.privateBotChats && s.bots?.some((b) => b.id === active.id)) ||
        space?.privateBotChats ||
        space?.shared ||
        spaceKind === "project" ||
        spaceKind === "shared"),
  );

  const epoch = navigationAccess().sessionEpoch;
  const viewedThreadId = activeThreadId ?? active?.threadId;
  const matchingThread =
    activeSnapshot && !activeSnapshot.groupId && activeSnapshot.threadId === viewedThreadId;
  const waitingForTarget =
    !!desk?.card &&
    !inGroup &&
    (!active?.threadId ||
      desk.uid !== userId ||
      desk.spaceId !== desk.card.spaceId ||
      !!groupId ||
      desk.card.botId !== active.id ||
      desk.spaceId !== active.spaceId ||
      !matchingThread ||
      activeSnapshot.botId !== active.id);
  const direct = userId && active && !inGroup && !groupId && space;
  const mainTarget = direct && space.personalMainBotId === active.id;
  const personalTarget = Boolean(embedded && mainTarget);
  const currentChat =
    direct && matchingThread && (!activeSnapshot.botId || activeSnapshot.botId === active.id);
  const topicStartSeq = useTopicBoundaryStartSeq({
    enabled: personalTarget && !routeThreadId,
    uid: userId,
    spaceId: active?.spaceId,
    botId: active?.id,
    threadId: active?.threadId,
  });
  const visibleSnapshot = useMemo(
    () =>
      currentChat && personalTarget
        ? applyTopicBoundaryToSnapshot(activeSnapshot, topicStartSeq)
        : activeSnapshot,
    [currentChat, activeSnapshot, personalTarget, topicStartSeq],
  );
  const visibleTranscriptProps = useMemo(() => {
    const base = view?.transcriptProps;
    if (!base || !personalTarget || topicStartSeq <= 0) return base;
    const filteredMessages = base.transcript?.messages.filter((message) =>
      isMessageWithinTopicBoundary(message, topicStartSeq),
    );
    const nextOlderCursor =
      base.olderCursor != null && base.olderCursor <= topicStartSeq ? null : base.olderCursor;
    if (
      filteredMessages?.length === base.transcript?.messages.length &&
      nextOlderCursor === base.olderCursor
    ) {
      return base;
    }
    return {
      ...base,
      olderCursor: nextOlderCursor,
      ...(base.transcript && filteredMessages
        ? { transcript: { ...base.transcript, messages: filteredMessages } }
        : {}),
    };
  }, [personalTarget, topicStartSeq, view?.transcriptProps]);
  const personal = currentChat && mainTarget;
  const lead =
    desk &&
    desk.uid === userId &&
    desk.card?.leader &&
    !desk.card.assignmentId &&
    desk.card.spaceId === space?.id &&
    desk.card.botId === active?.id &&
    !groupId
      ? desk.card
      : undefined;
  const [reading, readTopic] = useState<string>();
  const [newTopicPending, setNewTopicPending] = useState(false);
  const [inlineDesktopBotId, setInlineDesktopBotId] = useState<string | null>(null);
  useEffect(() => {
    setInlineDesktopBotId(null);
  }, [active?.id, active?.spaceId]);
  const handleOpenInlineDesktop = useCallback((botId: string) => {
    setInlineDesktopBotId(botId);
  }, []);
  const personalMain = resolvePersonalMainBot(spaces);
  const personalMainBotId = personalMain?.botId;
  const onHandoffToMainBot = useCallback(
    (draftText: string) => {
      if (!personalMain) return;
      const key = composerDraftKey({ botId: personalMain.botId });
      const existing = readComposerDraft(key);
      replaceComposerDraft(
        key,
        appendHandoffDraft(existing, draftText),
        readComposerDraftBindings(key),
      );
      openPersonalMainBotChat({
        personalMain,
        activeSpaceId: active?.spaceId,
        openSpaceChat,
        openBot,
        navigate,
      });
      focusComposer();
    },
    [active?.spaceId, focusComposer, navigate, openBot, openSpaceChat, personalMain],
  );
  const specialistHandoffHost = useMemo(
    () => ({
      personalMainBotId,
      currentBotId: active?.id,
      onHandoffToMainBot: personalMainBotId ? onHandoffToMainBot : undefined,
    }),
    [active?.id, onHandoffToMainBot, personalMainBotId],
  );
  const personalChat = embedded && currentChat && space.personalMainBotId;
  const inlineComputerEnabled = Boolean(personalChat && !isSharedOrPublicBot);
  const inlineComputerScope = useMemo(
    () =>
      inlineComputerEnabled && active
        ? {
            uid: userId,
            spaceId: active.spaceId,
            botId: active.id,
            onOpenDesktop: handleOpenInlineDesktop,
          }
        : null,
    [active?.id, active?.spaceId, handleOpenInlineDesktop, inlineComputerEnabled, userId],
  );
  const showThreadTabs = writableNativeSingleChat({
    embedded,
    inGroup,
    groupId,
    assignmentId: desk?.card?.assignmentId,
    mode: desk?.card?.mode,
    sharedOrPublic: isSharedOrPublicBot,
  });
  const topicDenied = Boolean(
    routeThreadId &&
      active?.threadId &&
      routeThreadId !== active.threadId &&
      (threadRead?.status === "denied" || threadRead?.status === "failed"),
  );
  const topicArchived =
    !inGroup && visibleSnapshot?.threadId === viewedThreadId && !!visibleSnapshot?.archivedAt;
  const offer = threadRead?.status === "ready" && threadRead.routineOffer;
  const source =
    offer &&
    showThreadTabs &&
    currentChat &&
    !waitingForTarget &&
    !topicArchived &&
    !active.archivedAt &&
    active.parentBotId === null &&
    desk?.card?.mode === "private" &&
    !(desk.card.teamId || desk.card.serviceSpaceId) &&
    offer.botId === active.id &&
    offer.threadId === viewedThreadId &&
    offer.spaceId === active.spaceId &&
    visibleSnapshot?.messages.find(
      (m) =>
        m.role === "user" &&
        m.threadId === offer.threadId &&
        m.runId === offer.payload.runId &&
        (!m.author || m.author.id === userId),
    );
  const prompt = source && copyableMessageText(source);
  async function handleCreateTopic() {
    if (!showThreadTabs || !active?.id || newTopicPending) return;
    setNewTopicPending(true);
    try {
      await createTopicThread(rpc, active.id, active.threadId, navigateThread, focusComposer);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "新建专题会话失败，请稍后重试");
    } finally {
      setNewTopicPending(false);
    }
  }
  const wasComposerRunning = useRef(false);
  useEffect(() => {
    if (wasComposerRunning.current && !composerRunning && userId)
      void queryClient.invalidateQueries({ queryKey: ["torchling", "evolution", userId] });
    wasComposerRunning.current = !!composerRunning;
  }, [composerRunning, userId]);
  function resume() {
    thread.resetHistory();
    clearScrollRequest();
    cancelHighlight(thread.messageScroll.current);
    readTopic(undefined);
    bestEffort(
      "refresh after topic",
      refreshActiveThread().then(() => {
        const el = thread.messageScroll.current;
        if (el) el.scrollTop = el.scrollHeight;
      }),
    );
  }
  useLayoutEffect(() => {
    if (composer.sending && reading) {
      thread.resetHistory();
      clearScrollRequest();
      readTopic(undefined);
    }
  }, [composer.sending, thread, reading, clearScrollRequest]);
  useHistoryAction(
    userId ?? null,
    "thread",
    !inGroup ? activeSnapshot?.threadId : undefined,
    active?.id,
    (action) => {
      if (action.removed) {
        const ids = new Set(action.removed);
        thread.updateSnapshot((s) =>
          s && s.threadId === action.conversation
            ? {
                ...s,
                messages: s.messages
                  .filter((msg) => !ids.has(msg.id))
                  .map((msg) =>
                    msg.replyToMessageId && ids.has(msg.replyToMessageId)
                      ? {
                          ...msg,
                          replyToMessageId: undefined,
                          replyPreview: undefined,
                          replyQuote: undefined,
                          replyQuotes: undefined,
                        }
                      : msg,
                  ),
              }
            : s,
        );
        if (active)
          queryClient.removeQueries({
            queryKey: queries.threads.get.queryKey({
              input: botThreadTarget(active.id, routeThreadId),
            }),
            exact: true,
          });
        resume();
        return;
      }
      readTopic(action.conversation);
      jumpToReplyMessage(action.id);
    },
  );
  const handleBotSaved = useCallback(
    (updated: Bot) =>
      setBots((current) => current.map((bot) => (bot.id === updated.id ? updated : bot))),
    [setBots],
  );
  const composerMentionList = useMemo(
    () =>
      mail && active && mailCanUseInSpace(mail, active.spaceId)
        ? [...composerMentionTargets, mailMentionTarget()]
        : composerMentionTargets,
    [active, composerMentionTargets, mail],
  );
  const composerAgentSkills = useMemo(
    () => (personal ? withOrgCreator(agentSkills) : agentSkills),
    [agentSkills, personal],
  );
  const canMentionMail = Boolean(
    mail &&
      active &&
      (inGroup ? !!activeSnapshot?.threadId : activeSnapshot?.threadId === viewedThreadId) &&
      mailCanUseInSpace(mail, active.spaceId),
  );
  const mailMentionThreadId = inGroup
    ? (activeSnapshot?.threadId ?? active?.threadId)
    : viewedThreadId;
  const handleMailMention = useMemo(
    () =>
      canMentionMail && mail && mailMentionThreadId
        ? () => void mail.pick(mailMentionThreadId)
        : undefined,
    [canMentionMail, mail, mailMentionThreadId],
  );
  return (
    <>
      {!embedded &&
      !inGroup &&
      active &&
      spaces.some((s) => s.privateBotChats && s.bots.some((b) => b.id === active.id)) ? (
        <CompanyPrivateChat
          key={`${userId}:${active.id}`}
          bot={active.id}
          name={active.name}
          openMenu={() => setMobileSidebarOpen(true)}
        />
      ) : (
        <DeskFiles
          active={!inGroup && active?.spaceId ? active : undefined}
          company={
            !!spaces?.some((s) => s.privateBotChats && s.bots.some((b) => b.id === active?.id))
          }
          className={
            embedded
              ? "torch-main-canvas @container/workbench flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden md:[&_[data-testid=chat-header]>div:first-child]:hidden sm:[&_[data-testid=chat-header]]:gap-1.5 sm:[&_[data-testid=chat-header]]:px-3 [&_[data-testid=workbench-bot-identity]]:min-w-0 [&_[data-testid=workbench-bot-identity]]:flex-1 sm:[&_[data-testid=workbench-bot-identity]+div]:max-w-none [&_[data-testid=workbench-bot-identity]+div]:shrink-0 sm:[&_[data-testid=workbench-bot-identity]+div]:gap-1.5 sm:[&_[data-testid=chat-header-secondary-actions]]:gap-1.5 @max-2xl/workbench:[&_[data-testid=workbench-bot-identity]]:gap-1.5 @max-2xl/workbench:[&_[data-testid=workbench-bot-identity]]:px-1 sm:@max-2xl/workbench:[&_[data-testid=workbench-bot-identity]+div]:gap-1 sm:@max-2xl/workbench:[&_[data-testid=chat-header-secondary-actions]]:gap-1 @max-2xl/workbench:[&_[data-testid=workbench-bot-identity]+div_[data-variant=ghost]]:px-1.5 @max-2xl/workbench:[&_[data-testid=workbench-bot-identity]+div_[data-variant=ghost]]:text-label @max-2xl/workbench:[&_[data-testid=workbench-bot-identity]+div_[data-variant=outline]]:px-2 @max-2xl/workbench:[&_[data-testid=workbench-bot-identity]+div_[data-variant=outline]]:text-label @max-2xl/workbench:[&_[data-testid=workbench-bot-identity]+div_[data-variant=floating]]:size-8 @max-2xl/workbench:[&_[data-testid=workbench-bot-identity]+div_a]:size-8 [&_[data-testid=bot-settings-trigger]]:shrink [&_[data-testid=bot-settings-trigger]+div]:shrink-0 @max-md/workbench:[&_[data-testid=message-hover-rail]]:static @max-md/workbench:[&_[data-testid=message-hover-rail]]:translate-y-0 @max-md/workbench:[&_[data-testid=message-hover-actions]_button]:min-h-9 @max-md/workbench:[&_[data-testid=composer-bar]]:gap-y-2 @max-md/workbench:[&_[data-testid=composer-field]]:col-span-full @max-md/workbench:[&_[data-testid=composer-field]]:row-start-1 @max-md/workbench:[&_[data-testid=composer-field]]:px-1.5"
              : "torch-main-canvas flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          }
        >
          {showThreadTabs && active ? (
            <ThreadTabBar
              rpc={rpc}
              botId={active.id}
              homeThreadId={active.threadId}
              routeThreadId={routeThreadId}
              navigate={navigateThread}
              focusComposer={focusComposer}
              activityKey={`${composerRunning ? "1" : "0"}:${visibleSnapshot?.run?.status ?? ""}`}
              onRestored={() => {
                void refreshActiveThread();
                if (active)
                  void queryClient.invalidateQueries({
                    queryKey: queries.threads.get.queryKey({
                      input: botThreadTarget(active.id, routeThreadId),
                    }),
                  });
              }}
            />
          ) : null}
          {embedded &&
            active &&
            !inGroup &&
            visibleSnapshot &&
            visibleSnapshot.threadId === viewedThreadId &&
            userId &&
            visibleSnapshot.messages.length > 0 && (
              <ThreadMeetingCard
                key={viewedThreadId}
                scope={{ uid: userId, space: active.spaceId }}
                thread={viewedThreadId ?? active.threadId}
                message={visibleSnapshot.messages.at(-1)?.id}
              />
            )}
          {embedded && active && !inGroup && (
            <GoalPrompt
              botId={active.id}
              insert={(text) => {
                offerComposerText(
                  composerDraftKey({
                    botId: active.id,
                    threadId: topicDraftThreadId(routeThreadId, active.threadId),
                  }),
                  text,
                );
                focusComposer();
              }}
            />
          )}
          <StreamConnectionBanner store={streamStatus} onReload={refreshActiveThread} />
          <ChatColumn
            drawerOpen={mobileSidebarOpen}
            covered={panelCoversChat}
            findOpen={findOpen}
            findInputRef={findInputRef}
            onCloseFind={() => {
              setFindOpen(false);
              focusComposer();
            }}
            header={
              <ChatHeader
                // ChatHeader also uses the truthiness of this node to identify the embedded layout.
                desktopAction={
                  personalChat ? (
                    <>
                      <ManagedDesktop
                        key={active.id}
                        uid={userId}
                        botId={active.id}
                        spaceId={active.spaceId}
                        chat
                      />
                      <LocalBrowserTopBarControl
                        key={`local-browser:${active.spaceId}`}
                        uid={userId}
                        spaceId={active.spaceId}
                        isPersonalSpace={!isSharedOrPublicBot && !hasSpacePeers}
                      />
                    </>
                  ) : null
                }
                embeddedActions={embedded}
                inGroup={inGroup}
                active={active}
                activeGroup={activeGroup}
                activeSnapshot={visibleSnapshot}
                phoneCallsEnabled={Boolean(bootstrapMe?.phoneCallsEnabled)}
                meetingsEnabled={Boolean(bootstrapMe?.meetingsEnabled)}
                voiceReady={Boolean(voiceStatus?.ready)}
                callUnavailableReason={
                  (voiceStatus?.enterprise || (!voiceStatus && enterpriseDictation())) &&
                  !voiceStatus?.ready
                    ? voiceStatus?.canManage
                      ? "企业暂未启用实时语音服务，请前往语音设置配置朗读服务"
                      : "企业暂未启用实时语音服务，请联系管理员在语音设置中开启"
                    : undefined
                }
                inCall={Boolean(active) && call?.botId === active?.id}
                panelOpen={chatPanelOpen}
                onOpenNavigation={desk?.open ?? (() => setMobileSidebarOpen(true))}
                onTogglePanel={toggleChatPanel}
                onCall={openCall}
              />
            }
            composer={
              topicDenied || topicArchived ? null : waitingForTarget ? (
                <WaitingForTarget
                  key={JSON.stringify([
                    epoch,
                    desk.uid,
                    desk.spaceId,
                    desk.card?.botId,
                    viewedThreadId,
                  ])}
                  refresh={() => {
                    if (desk.uid !== userId || !sameSession(desk.uid, epoch)) return;
                    bestEffort("refresh conversation roster", refreshBots());
                    if (
                      active &&
                      !groupId &&
                      desk.spaceId === active.spaceId &&
                      desk.card?.botId === active.id
                    )
                      bestEffort("verify active conversation", refreshActiveThread());
                  }}
                />
              ) : (
                <>
                  {inGroup && activeGroup?.pauseState && (
                    <GroupPauseBar key={activeGroup.id} group={activeGroup} />
                  )}
                  {userId &&
                    !inGroup &&
                    !groupId &&
                    active &&
                    activeSnapshot?.threadId === active.threadId &&
                    !activeSnapshot.groupId &&
                    (!activeSnapshot.botId || activeSnapshot.botId === active.id) &&
                    space &&
                    (personal ? (
                      <EvolutionProposalInbox
                        view="composer"
                        scopeKind="personal_home"
                        user={userId}
                        space={active.spaceId}
                        leader={active.id}
                        threadId={active.threadId}
                        refresh={refreshBots}
                      />
                    ) : (
                      space.aiLeaderBotId === active.id && (
                        <MemberInbox
                          key={JSON.stringify([userId, active.spaceId, active.id, active.threadId])}
                          user={userId}
                          space={active.spaceId}
                          leader={active.id}
                          threadId={active.threadId}
                          refresh={refreshBots}
                        />
                      )
                    ))}
                  {reading && reading === activeSnapshot?.threadId && (
                    <div className="absolute end-5 top-4 z-20">
                      <Button size="sm" variant="outline" onClick={resume}>
                        回到最新
                      </Button>
                    </div>
                  )}
                  {(voiceStatus?.enterprise || (!voiceStatus && enterpriseDictation())) &&
                  !voiceStatus?.transcribe ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        void queryClient.invalidateQueries({ queryKey: queries.voice.status.key() })
                      }
                    >
                      听写暂不可用，点击重试
                    </Button>
                  ) : null}
                  <div className="relative shrink-0" data-composer-stack="">
                    {showThreadTabs && (composer.sendError || composer.displayedRunError) && (
                      <div
                        data-testid="clean-topic-recovery-bar"
                        className="mx-5 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card/90 px-3 py-1.5 text-label text-muted-foreground"
                      >
                        <span>当前会话可能受阻，可一键新建专题会话继续。</span>
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          data-testid="error-new-topic-trigger"
                          disabled={newTopicPending}
                          onClick={() => void handleCreateTopic()}
                        >
                          新建专题会话
                        </Button>
                      </div>
                    )}
                    {!inGroup &&
                      !groupId &&
                      active &&
                      activeSnapshot?.threadId === viewedThreadId &&
                      !composerRunning &&
                      viewedThreadId && (
                        <MailReference thread={viewedThreadId} space={active.spaceId} />
                      )}
                    {!composerRunning && <VisualChatTools />}
                    <ChatComposerArea
                      composer={composer}
                      inGroup={inGroup}
                      groupId={groupId}
                      active={active}
                      activeGroup={activeGroup}
                      activeSnapshot={visibleSnapshot}
                      draftThreadId={topicDraftThreadId(routeThreadId, active?.threadId)}
                      meId={userId}
                      memberName={view.resolveMemberName}
                      recordingSkill={Boolean(recordingSkill)}
                      running={composerRunning}
                      enterToSend={enterToSend}
                      sendColors={userBubble}
                      allowModelPicker={!isSharedOrPublicBot}
                      allowWorkbenchModes={!isSharedOrPublicBot}
                      modelPicker={
                        !isSharedOrPublicBot && chatPreferences.composerModelPicker
                          ? modelShortcuts.pickerProps
                          : null
                      }
                      onBotSaved={handleBotSaved}
                      phoneCallsEnabled={
                        voiceStatus?.enterprise
                          ? voiceStatus.transcribe === true
                          : bootstrapMe?.phoneCallsEnabled === true
                      }
                      dictationTranscribe={voiceStatus?.transcribe}
                      talkUnavailableReason={
                        (voiceStatus?.enterprise || (!voiceStatus && enterpriseDictation())) &&
                        voiceStatus?.transcribe !== true
                          ? voiceStatus?.canManage
                            ? "企业暂未启用语音转写服务，请前往语音设置检查配置"
                            : "企业暂未启用语音转写服务，请联系管理员在语音设置中开启"
                          : undefined
                      }
                      artifactTarget={view.artifactTarget}
                      mentionTargets={composerMentionList}
                      onMailMention={handleMailMention}
                      agentSkills={composerAgentSkills}
                      onSlashOpen={refreshAgentSkills}
                      openSettings={openSettings}
                      openChatSettings={openChatSettings}
                      setPanel={setPanel}
                      setModelFocusRequest={setModelFocusRequest}
                    />
                  </div>
                </>
              )
            }
          >
            {offer && prompt && (
              <div
                hidden={findOpen || chatPanelOpen}
                className="absolute inset-x-2 top-14 z-10 mx-auto w-fit max-w-[95%] rounded-lg bg-card shadow-sm empty:hidden"
              >
                <PrivateRoutineOffer
                  event={offer}
                  onEnable={() => {
                    toggleChatPanel();
                    return new Promise((resolve) =>
                      addSkillRoutine(prompt.slice(0, 50), prompt, resolve),
                    );
                  }}
                />
              </div>
            )}
            {topicDenied && active ? (
              <ThreadUnavailableCard
                onHome={() => {
                  if (userId) clearRememberedThreadId(userId);
                  navigateThread(workbenchChatPath(active.id));
                }}
              />
            ) : embedded &&
              !inGroup &&
              active &&
              visibleSnapshot?.threadId === viewedThreadId &&
              visibleSnapshot?.messages.length === 0 &&
              !visibleSnapshot.run &&
              !composer.sending &&
              !composerRunning &&
              !composer.transcriptProps.transcript ? (
              <div className="mt-16 flex min-h-0 flex-1 overflow-y-auto px-4 py-5">
                <div className="torch-chat-intro m-auto flex w-full flex-col items-center gap-4 text-center">
                  <BotAvatar
                    size={56}
                    identity={active.id}
                    color={active.color}
                    avatarSet={active.avatarSet}
                  />
                  <strong className="wrap-anywhere text-heading3">和{active.name}开始对话</strong>
                  <nav
                    aria-label="开始协作"
                    className="flex max-w-full flex-wrap justify-center gap-2"
                  >
                    {lead && userId ? (
                      <AssignWork
                        uid={userId}
                        card={lead}
                        focus={() =>
                          assignWorkNow(
                            active.id,
                            topicDraftThreadId(routeThreadId, active.threadId),
                            focusComposer,
                          )
                        }
                      />
                    ) : (
                      <AssignLink />
                    )}
                    <Link className={buttonVariants({ variant: "outline" })} to="/w/messages">
                      <UsersRound className="size-4" />
                      加入团队协作
                    </Link>
                  </nav>
                  <Button type="button" variant="ghost" onClick={focusComposer}>
                    写第一条消息
                  </Button>
                  <div className="flex max-w-full flex-wrap justify-center gap-2">
                    {["整理本周风险清单", "查看待验收任务", "总结今天的空间产物"].map((prompt) => (
                      <Button
                        key={prompt}
                        type="button"
                        variant="outline"
                        size="lg"
                        className="rounded-xl"
                        onClick={() => {
                          offerComposerText(
                            composerDraftKey({
                              botId: active.id,
                              threadId: topicDraftThreadId(routeThreadId, active.threadId),
                            }),
                            prompt,
                          );
                          focusComposer();
                        }}
                      >
                        {prompt}
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
            ) : showNewBotPrompt ? (
              <div className="grid flex-1 place-items-center">
                <Button onClick={() => dialogs.setCreateBotOpen(true)}>
                  <Plus size={16} aria-hidden="true" />
                  <Trans>New bot</Trans>
                </Button>
              </div>
            ) : (
              <SkillReadScope
                user={userId}
                bot={inGroup ? null : active}
                thread={visibleSnapshot?.threadId}
                messages={visibleSnapshot?.messages ?? []}
              >
                <SpecialistDraftHandoffHostContext.Provider value={specialistHandoffHost}>
                  <Transcript
                    key={JSON.stringify([
                      userId,
                      active?.spaceId,
                      active?.id,
                      visibleSnapshot?.threadId,
                      topicStartSeq,
                    ])}
                    meId={userId}
                    spaceId={active?.spaceId ?? desk?.spaceId ?? bootstrapMe?.spaceId}
                    scrollRef={thread.messageScroll}
                    scrollRequest={scrollRequest}
                    onScrollRequestHandled={clearScrollRequest}
                    {...visibleTranscriptProps}
                    {...composer.transcriptProps}
                    markedUnreadMessageId={read.markedUnreadMessageId}
                    showToolActivity={showToolActivity}
                    unreadAfterSeq={read.unreadAfterSeq}
                    loadingOlder={loadingOlder}
                    userBubble={userBubble}
                    onCallBack={
                      bootstrapMe?.phoneCallsEnabled && !inGroup && active
                        ? () => callBot(active)
                        : undefined
                    }
                    onLoadOlder={loadOlder}
                    onOpenBot={openBot}
                    onAnswer={composer.answerMessage}
                    onReply={replyToMessage}
                    onMarkUnread={markMessageUnread}
                    onQuote={quoteMessage}
                    onQuoteShortcutChange={registerQuoteShortcut}
                    onReact={composer.reactToMessage}
                    onJumpToMessage={jumpToReplyMessage}
                    onOpenPeerMessages={openPeerMessages}
                    onRefresh={refreshActiveThread}
                    onBotChanged={refreshBots}
                    onAddRoutine={addSkillRoutine}
                    voiceReady={Boolean(voiceStatus?.ready)}
                    speakingMessageId={speakingMessageId}
                    callHoldsSpeaker={callHoldsSpeaker}
                    onSpeak={speakMessage}
                    onOpenComputer={computerControls.onOpenComputer}
                    onReleaseComputer={computerControls.onReleaseComputer}
                    inlineComputer={inlineComputerScope}
                    onOpenImportSetup={openImportSetup}
                    onOpenAgentImport={openAgentImport}
                    rpc={rpc}
                  />
                </SpecialistDraftHandoffHostContext.Provider>
              </SkillReadScope>
            )}
          </ChatColumn>
        </DeskFiles>
      )}
      {inlineDesktopBotId && active && inlineComputerEnabled && (
        <DesktopScreen
          key={`inline-desktop-${inlineDesktopBotId}`}
          spaceId={active.spaceId}
          botId={inlineDesktopBotId}
          preview
          canControl
          close={() => setInlineDesktopBotId(null)}
        />
      )}
    </>
  );
}
