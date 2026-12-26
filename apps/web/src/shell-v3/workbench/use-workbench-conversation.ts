import { chatWoke } from "@rakazo/core";
import { useIsMobile } from "@rakazo/ui-web/hooks/use-mobile";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePagesForChat } from "../../lib/pages/pages";
import { queryClient } from "../../lib/query/query";
import { selectedSpaceId } from "../../lib/query/rpc";
import { useRailSpaceSwitch } from "../../pages/shell/app-rail";
import { useChatRead } from "../../pages/shell/chat/use-chat-read";
import { useReadAloud } from "../../pages/shell/chat/use-read-aloud";
import { useThreadSync } from "../../pages/shell/chat/use-thread-sync";
import { useComposerModelShortcuts } from "../../pages/shell/composer/use-composer-model-shortcuts";
import { useComputerState } from "../../pages/shell/computers/use-computer";
import { useShellDialogs } from "../../pages/shell/shell-dialogs";
import { useMobileSidebar } from "../../pages/shell/sidebar/use-mobile-sidebar";
import { useSidebarView } from "../../pages/shell/sidebar/use-sidebar-view";
import { useSpaceBootstrap } from "../../pages/shell/sidebar/use-space-roster";
import { useActiveChat } from "../../pages/shell/use-active-chat";
import { useBotCall } from "../../pages/shell/use-bot-call";
import { useBrowserNotifications } from "../../pages/shell/use-browser-notifications";
import { useReportedUiLocale } from "../../pages/shell/use-reported-ui-locale";
import { useRoutineEditor } from "../../pages/shell/use-routine-editor";
import { chatAlertRoute } from "../../pages/shell/use-shell-navigation";
import { useShellSettings } from "../../pages/shell/use-shell-settings";
import { useShellShortcutActions } from "../../pages/shell/use-shell-shortcut-actions";
import { useOpenSpaceChat } from "../../pages/shell/use-space-switch";
import { useKeepAliveActive } from "../KeepAliveHost";
import { DeskContext } from "./target";
import type { WorkbenchSession } from "./use-workbench-session";

export function useWorkbenchConversation(sessionState: WorkbenchSession) {
  const {
    groupId,
    shellSpaceId,
    rpc,
    userId,
    setCreateMenuOpen,
    navigate,
    overlay,
    setOverlay,
    queries,
    roster,
    groups,
    setGroups,
    bots,
    setBots,
    botSections,
    spaces,
    initialBotsLoaded,
    bootstrapMe,
    refreshBots,
    snoozeNow,
    search,
    chatPreferences,
    thread,
    panel,
    setPanel,
    voiceStatus,
  } = sessionState.state;
  const {
    botId,
    routeThreadId,
    seed,
    startChat,
    navigationRevision,
    overlayRevision,
    searchParams,
    setSearchParams,
    searchParamsRef,
    redirectKeepingOverlay,
    groupsRef,
    botsRef,
    me,
    snapshot,
    messagingProviders,
  } = sessionState.sync;
  const { call, callBot, openCall } = useBotCall({
    phoneCallsEnabled: Boolean(bootstrapMe?.phoneCallsEnabled),
    voiceStatus,
    openVoiceSettings: () => openSettings("voice"),
  });
  const { mobileSidebarOpen, setMobileSidebarOpen, swipeHandlers } = useMobileSidebar();
  const desk = useContext(DeskContext);
  useLayoutEffect(() => {
    if (desk && mobileSidebarOpen) {
      desk.open();
      setMobileSidebarOpen(false);
    }
  }, [desk, mobileSidebarOpen, setMobileSidebarOpen]);
  const isMobileSidebar = useIsMobile();
  const [panelCoversChat, setPanelCoversChat] = useState(false);
  const [panelOverlays, setPanelOverlays] = useState(false);
  const pages = usePagesForChat();
  const sidebar = useSidebarView({
    userId,
    isMobile: isMobileSidebar,
    bootstrapMe,
    spaces,
    bots,
    groups,
    botSections,
    searchQuery: search.query,
    now: snoozeNow,
  });
  const { inGroup, routeChat, active, activeGroup, activeBotId, activeGroupId, userBubble } =
    useActiveChat({ botId, groupId, startChat, bots, groups, now: snoozeNow });
  const selectBot = useCallback(
    (id: string) => {
      setMobileSidebarOpen(false);
      navigate(`/app/${id}`);
    },
    [navigate, setMobileSidebarOpen],
  );
  const computerState = useComputerState({ rpc, panel, activeId: active?.id, activeBotId });
  const { computerOpen, setComputerOpen, commitComputer } = computerState;
  const slotActive = useKeepAliveActive();
  useReportedUiLocale(rpc, slotActive ? bootstrapMe?.locale : undefined);
  const dialogs = useShellDialogs();
  const openSpaceChatRef = useRef<(spaceId: string, path: string) => void>(() => {});
  const rosterSignals = useSpaceBootstrap({
    roster,
    thread,
    commitComputer,
    userId,
    shellSpaceId,
    seed,
    startChat,
    botId,
    groupId,
    chat: groupId ? { groupId } : active ? { botId: active.id } : undefined,
    navigate,
    redirectKeepingOverlay,
    openSpaceChat: openSpaceChatRef,
  });
  const { notifyBrowserForEvent, flushPendingBrowserNotifications } = useBrowserNotifications(
    bots,
    botsRef,
    {
      rpc,
      activeBotId,
      activeGroupId,
      notificationSounds: me?.chatPreferences?.notificationSounds,
      openChat: (alert) => {
        setMobileSidebarOpen(false);
        navigate(chatAlertRoute(alert));
      },
      meId: userId,
      groupsRef,
      roster: rosterSignals,
    },
  );
  const { speakingMessageId, speakMessage, callHoldsSpeaker } = useReadAloud({
    active,
    snapshot,
    callBotId: call?.botId,
    activeBotId,
    openVoiceSettings: () => openSettings("voice"),
  });
  const activeThreadId = routeThreadId ?? active?.threadId;
  const read = useChatRead({
    rpc,
    active,
    groupId,
    activeGroup,
    setBots,
    setGroups,
    threadId: routeThreadId,
  });
  // A chat that wakes while it is open is already seen: read it, which ends the snooze.
  const openChatWoke = active
    ? chatWoke(active, snoozeNow)
    : activeGroup
      ? chatWoke(activeGroup, snoozeNow)
      : false;
  useEffect(() => {
    if (!openChatWoke) return;
    if (groupId) read.markGroupReadOnReply(groupId);
    else if (active) read.markBotReadIfVisible(active.id);
  }, [openChatWoke]);
  const {
    threadRead,
    streamStatus,
    refreshThread,
    refreshGroupThread,
    refreshThreadRef,
    refreshGroupThreadRef,
    refreshActiveThread,
    loadOlder,
    loadingOlder,
    terminalRunReceipts,
  } = useThreadSync({
    rpc,
    queries,
    thread,
    computerState,
    seed,
    active,
    inGroup,
    groupId,
    activeGroup,
    activeBotId,
    activeGroupId,
    botsRef,
    searchParamsRef,
    refreshBots,
    notifyBrowserForEvent,
    markBotReadIfVisible: read.markBotReadIfVisible,
    markGroupReadOnReply: read.markGroupReadOnReply,
    meId: userId,
    routeThreadId,
  });
  const {
    editorProps: routineEditorProps,
    deleteDialogProps: deleteRoutineDialogProps,
    requestRoutineDelete,
    editingRoutine,
    restoreRoutine,
    startRoutine,
    resetRoutineTarget,
    leaveRoutine,
    addSkillRoutine,
  } = useRoutineEditor({
    rpc,
    active,
    activeBotId,
    timezone: bootstrapMe?.timezone,
    inboundOrigin: bootstrapMe?.inboundOrigin,
    onDeleted: (target) =>
      thread.setRoutines((current) => current.filter((r) => r.id !== target.id)),
    setBots,
    refreshThread,
    openGroup: (id) => navigate(`/app/g/${id}`),
    setPanel,
    messageProviders: messagingProviders,
  });
  // Until this visit's read lands, a bot shows the skills it had last time.
  const activeTaughtSkills = !active
    ? []
    : thread.taughtSkillsBotId === active.id
      ? thread.taughtSkills
      : (queryClient.getQueryData(queries.skills.list.queryKey({ input: { botId: active.id } })) ??
        []);
  const recordingSkill = activeTaughtSkills.find((skill) => skill.status === "recording") ?? null;
  const modelShortcuts = useComposerModelShortcuts({
    botId: inGroup ? undefined : active?.id,
    enabled: chatPreferences.composerModelPicker && !recordingSkill,
  });
  const {
    chatPanelOpen,
    toggleChatPanel,
    focusComposer,
    registerQuoteShortcut,
    shortcutsOpen,
    setShortcutsOpen,
    findOpen,
    setFindOpen,
    findInputRef,
  } = useShellShortcutActions({
    botId,
    groupId,
    active,
    activeGroup,
    bots,
    botSections,
    snoozeNow,
    navigate,
    selectBot,
    setCommandPaletteOpen: dialogs.setCommandPaletteOpen,
    setCreateMenuOpen,
    setOverlay,
    panel,
    setPanel,
    panelOverlays,
    computerOpen,
    isMobileSidebar,
    mobileSidebarOpen,
    setMobileSidebarOpen,
    sidebarCollapsed: sidebar.collapsed,
    setSidebarCollapsed: sidebar.setCollapsedPref,
    openSidebarSearch: () => search.setSearchOpen(true),
    modelShortcuts,
    refreshThread,
  });
  const {
    settingsSpaceId,
    settingsSpace,
    openSettings,
    openSpaceSettings,
    openImportSetup,
    openAgentImport,
  } = useShellSettings({
    overlay,
    setOverlay,
    searchParams,
    setSearchParams,
    spaces,
    currentSpaceId: desk?.spaceId ?? selectedSpaceId() ?? bootstrapMe?.spaceId ?? null,
    initialBotsLoaded,
    refreshActiveThread,
  });

  const switchToSpaceChat = useOpenSpaceChat({
    bootstrapSpaceId: bootstrapMe?.spaceId,
    userId,
    navigate,
    navigationRevision,
    overlayRevision,
    closeMobileSidebar: () => setMobileSidebarOpen(false),
    beginSpaceSwitch: roster.beginSpaceSwitch,
  });
  const openSpaceChat = useCallback(
    (spaceId: string, path: string) => {
      const shared = spaces.find((s) => s.id === spaceId && s.privateBotChats);
      const bot = shared?.bots.find((b) => path === `/app/${b.id}`);
      if (import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1" && bot) {
        navigate(`/app/public/${encodeURIComponent(bot.id)}`);
        return;
      }
      switchToSpaceChat(spaceId, path);
    },
    [spaces, navigate, switchToSpaceChat],
  );
  useLayoutEffect(() => {
    openSpaceChatRef.current = openSpaceChat;
  }, [openSpaceChat]);
  useRailSpaceSwitch(openSpaceChat);
  return {
    state: {
      call,
      callBot,
      openCall,
      mobileSidebarOpen,
      setMobileSidebarOpen,
      swipeHandlers,
      isMobileSidebar,
      panelCoversChat,
      setPanelCoversChat,
      setPanelOverlays,
      pages,
      sidebar,
      inGroup,
      active,
      activeThreadId,
      activeGroup,
      userBubble,
      computerState,
      computerOpen,
      setComputerOpen,
      dialogs,
      speakingMessageId,
      speakMessage,
      callHoldsSpeaker,
      read,
      threadRead,
      streamStatus,
      refreshThread,
      refreshGroupThread,
      refreshActiveThread,
      loadOlder,
      loadingOlder,
      routineEditorProps,
      deleteRoutineDialogProps,
      requestRoutineDelete,
      addSkillRoutine,
      recordingSkill,
      modelShortcuts,
      chatPanelOpen,
      toggleChatPanel,
      focusComposer,
      registerQuoteShortcut,
      shortcutsOpen,
      setShortcutsOpen,
      findOpen,
      setFindOpen,
      findInputRef,
      settingsSpaceId,
      settingsSpace,
      openSettings,
      openSpaceSettings,
      openImportSetup,
      openAgentImport,
      openSpaceChat,
    },
    sync: {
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
    },
  };
}

export type WorkbenchConversation = ReturnType<typeof useWorkbenchConversation>;
