import { useContext, useMemo } from "react";
import { useMessageJump } from "../../pages/shell/chat/use-message-jump";
import { useTranscriptView } from "../../pages/shell/chat/use-transcript-view";
import { useComposerActions } from "../../pages/shell/composer/use-composer-actions";
import { useComposerMentions } from "../../pages/shell/composer/use-composer-mentions";
import { useComputerControls } from "../../pages/shell/computers/use-computer";
import { rightPanelStorageKey } from "../../pages/shell/right-panel-state";
import { useRightPanelRestore } from "../../pages/shell/use-right-panel";
import { useRoutineList } from "../../pages/shell/use-routine-list";
import { useShellReadyMarks } from "../../pages/shell/use-shell-ready-marks";
import { MailContext, mailCanUseInSpace } from "../MailKeepAlive";
import { useArtifactActivity } from "../workspace-context";
import { applyTopicBoundaryToSnapshot, useTopicBoundaryStartSeq } from "./clean-topic";
import { DeskContext } from "./target";
import type { WorkbenchConversation } from "./use-workbench-conversation";
import type { WorkbenchSession } from "./use-workbench-session";

export function useWorkbenchComposer(
  sessionState: WorkbenchSession,
  conversation: WorkbenchConversation,
) {
  const {
    groupId,
    rpc,
    userId,
    navigate,
    overlay,
    queries,
    groups,
    bots,
    spaces,
    archivedBots,
    archivedGroups,
    initialBotsLoaded,
    bootstrapMe,
    refreshBots,
    thread,
    panel,
    setPanel,
  } = sessionState.state;
  const {
    searchParams,
    setSearchParams,
    botsRef,
    firstBotDue,
    snapshot,
    rightPanel,
    routeThreadId,
  } = sessionState.sync;
  const { pages, inGroup, active, activeGroup, computerState, read, refreshThread } =
    conversation.state;
  const activeThreadId = conversation.state.activeThreadId ?? active?.threadId;
  const {
    routeChat,
    activeBotId,
    activeGroupId,
    commitComputer,
    flushPendingBrowserNotifications,
    refreshThreadRef,
    refreshGroupThreadRef,
    terminalRunReceipts,
    editingRoutine,
    restoreRoutine,
    startRoutine,
    resetRoutineTarget,
    leaveRoutine,
  } = conversation.sync;
  const desk = useContext(DeskContext);
  const activeSpace = spaces.find((s) => s.id === active?.spaceId);
  const personalPrimary = Boolean(
    desk &&
      !inGroup &&
      !groupId &&
      userId &&
      active?.id &&
      active.spaceId &&
      active.threadId &&
      activeSpace &&
      "personalMainBotId" in activeSpace &&
      activeSpace.personalMainBotId === active.id,
  );
  const topicStartSeq = useTopicBoundaryStartSeq({
    enabled: personalPrimary && !routeThreadId,
    uid: userId,
    spaceId: active?.spaceId,
    botId: active?.id,
    threadId: active?.threadId,
  });
  const visibleSnapshot = useMemo(
    () =>
      personalPrimary &&
      snapshot &&
      !snapshot.groupId &&
      snapshot.threadId === activeThreadId &&
      (!snapshot.botId || snapshot.botId === active?.id)
        ? applyTopicBoundaryToSnapshot(snapshot, topicStartSeq)
        : snapshot,
    [active?.id, activeThreadId, personalPrimary, snapshot, topicStartSeq],
  );
  const { threadRead } = conversation.state;
  // A cached topic may have been archived or revoked since the previous visit.
  const verified =
    !desk?.card ||
    !routeThreadId ||
    routeThreadId === active?.threadId ||
    (threadRead?.status === "ready" &&
      threadRead.botId === active?.id &&
      threadRead.spaceId === desk.spaceId &&
      threadRead.threadId === routeThreadId);
  const view = useTranscriptView({
    snapshot: verified ? visibleSnapshot : null,
    viewedThreadId: activeThreadId,
    inGroup,
    groupId,
    active,
    activeGroup,
    bots,
    archivedBots,
    meId: userId,
  });
  const { activeSnapshot, transcript, composerRunning } = view;
  const { composerMentionTargets, footerLogos, setFooterLogos } = useComposerMentions({
    rpc,
    queries,
    bots,
    groups,
    inGroup,
    groupId,
    integrationsOpen: overlay?.kind === "integrations",
    initialBotsLoaded,
  });
  // Not while the shell is leaving: a roster with nothing anywhere is on its way to onboarding,
  // and a reopened group chat is on its way to that group.
  const showNewBotPrompt =
    initialBotsLoaded &&
    bots.length === 0 &&
    !activeGroup &&
    !routeChat?.groupId &&
    (groups.length > 0 ||
      archivedBots.length > 0 ||
      archivedGroups.length > 0 ||
      spaces.some((space) => space.hasContent) ||
      // Someone who has chatted before, in a new organization: nothing is on its way to them.
      !firstBotDue);
  const shellReady =
    initialBotsLoaded &&
    (inGroup
      ? Boolean(activeGroup && activeSnapshot)
      : bots.length === 0 || Boolean(active && activeSnapshot));

  useShellReadyMarks({
    botsLoaded: initialBotsLoaded,
    active,
    snapshotBotId: snapshot?.botId,
    ready: shellReady,
  });

  const { scrollRequest, clearScrollRequest, jumpToReplyMessage } = useMessageJump({
    rpc,
    queries,
    thread,
    commitComputer,
    transcript,
    active,
    inGroup,
    groupId,
    activeBotId,
    activeGroupId,
    searchParams,
    setSearchParams,
    setPanel,
    setPanelState: rightPanel.setPanelState,
    editRoutine: startRoutine,
    resetRoutineTarget,
  });
  const computerControls = useComputerControls({
    rpc,
    state: computerState,
    panel,
    active,
    bots,
    botsRef,
    activeBotId,
    activeGroupId,
    runStatus: snapshot?.run?.status,
    sandboxProvider: bootstrapMe?.sandboxProvider,
    refreshThread,
    refreshGroupThread: (id) => refreshGroupThreadRef.current(id),
    onSendError: (message) => composer.setSendError(message),
  });
  const { computerBot, openComputer } = computerControls;
  const activity = useArtifactActivity();
  const mail = useContext(MailContext);
  const scopedRpc = useMemo(() => {
    const ref = mail?.reference;
    if (
      !ref ||
      !mail ||
      inGroup ||
      !active ||
      !mailCanUseInSpace(mail, active.spaceId) ||
      activeThreadId !== ref.thread ||
      activeSnapshot?.threadId !== ref.thread ||
      composerRunning
    )
      return rpc;
    const send: typeof rpc.threads.send = async (input, options) => {
      if (input.botId !== active.id || input.groupId) throw Error("邮件引用已切换会话");
      const sent = await rpc.threads.send({ ...input, mailRefId: ref.refId }, options);
      mail.clear();
      return sent;
    };
    const threads = new Proxy(rpc.threads, {
      get: (target, prop) =>
        prop === "send"
          ? send
          : prop === "sendWithRoutines"
            ? async () => {
                throw Error("引用邮件时无法启动自动化");
              }
            : Reflect.get(target, prop),
    });
    return new Proxy(rpc, {
      get: (target, prop) => (prop === "threads" ? threads : Reflect.get(target, prop)),
    });
  }, [rpc, mail, inGroup, active, activeSnapshot?.threadId, activeThreadId, composerRunning]);
  const composer = useComposerActions({
    explicit: desk?.card
      ? { uid: desk.uid, spaceId: desk.spaceId, botId: desk.card.botId }
      : undefined,
    onCreatedArtifact: activity?.uploaded,
    rpc: scopedRpc,
    pageSession: pages.session,
    activeId: active?.id,
    threadId: routeThreadId,
    inGroup,
    groupId,
    activeBotId,
    activeGroupId,
    botsRef,
    bootstrapMe,
    activeSnapshot,
    navigate,
    refreshBots,
    refreshThreadRef,
    refreshGroupThreadRef,
    updateSnapshot: thread.updateSnapshot,
    terminalRunReceipts,
    computerRef: computerState.computerRef,
    commitComputer,
    clearReadBoundary: read.clearReadBoundary,
    flushPendingBrowserNotifications,
  });
  const { sending, sendError, stopRun } = composer;
  const routineList = useRoutineList({
    rpc,
    queries,
    thread,
    active,
    inGroup,
    activeBotId,
    refreshThread,
    startRoutine,
    stopRun,
    setSendError: composer.setSendError,
  });
  function openChatSettings(kind: "bot" | "group", id: string) {
    const destKey =
      userId && bootstrapMe?.spaceId
        ? rightPanelStorageKey(userId, bootstrapMe.spaceId, kind, id)
        : null;
    rightPanel.openPanelInChat(destKey, kind === "bot" ? "settings" : "group-settings", () =>
      navigate(kind === "bot" ? `/app/${id}` : `/app/g/${id}`),
    );
  }

  useRightPanelRestore({
    rightPanel,
    userId,
    spaceId: bootstrapMe?.spaceId,
    inGroup,
    panelTarget: inGroup ? activeGroup?.id : active?.id,
    activeId: active?.id,
    routines: thread.routines,
    routinesBotId: thread.routinesBotId,
    searchParams,
    editingRoutineId: editingRoutine?.id,
    restoreRoutine,
    leaveRoutine,
  });
  return {
    state: {
      view,
      activeSnapshot,
      composerRunning,
      composerMentionTargets,
      footerLogos,
      setFooterLogos,
      showNewBotPrompt,
      shellReady,
      scrollRequest,
      clearScrollRequest,
      jumpToReplyMessage,
      computerControls,
      computerBot,
      openComputer,
      composer,
      sending,
      sendError,
      stopRun,
      routineList,
      openChatSettings,
    },
    sync: {},
  };
}

export type WorkbenchComposer = ReturnType<typeof useWorkbenchComposer>;
