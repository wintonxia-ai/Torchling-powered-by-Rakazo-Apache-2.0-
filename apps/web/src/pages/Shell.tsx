import { DEFAULT_NEW_BOT_AVATAR_SET } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import type { Ref } from "react";
import { Suspense, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CallCard } from "../components/call/CallCard";
import { IncomingCall } from "../components/call/IncomingCall";
import { ReadOnlyCatalog } from "../components/capability-center/catalog-access";
import { ComputerUpdateProgress } from "../components/computers/ComputerUpdateProgress";
import { PageLoading } from "../components/PageLoading";
import { PageViewHost } from "../components/pages/PageViewHost";
import { MessageSharing } from "../lib/pages/message-sharing";
import { PagesProvider } from "../lib/pages/pages";
import { desktopBridge } from "../lib/platform/desktop";
import { SpaceRpcProvider } from "../lib/query/space-rpc";
import { InboundOriginProvider } from "../lib/routines/inbound-url";
import { WorkbenchChatArea } from "../shell-v3/workbench/chat-area";
import { CompanionSession } from "../shell-v3/workbench/companion-session";
import { Workbench } from "../shell-v3/workbench/desk";
import {
  WorkbenchDocPaneProvider,
  WorkbenchRightPaneHost,
} from "../shell-v3/workbench/doc-pane-context";
import { LegacySidebar } from "../shell-v3/workbench/legacy-sidebar";
import { WorkbenchDetails } from "../shell-v3/workbench/read-only-details";
import { DeskContext } from "../shell-v3/workbench/target";
import { useWorkbenchController } from "../shell-v3/workbench/use-workbench-controller";
import { ComputerOverlay } from "./shell/computers/computer-overlay";
import { ComputerPanel } from "./shell/computers/computer-panel";
import { HostComputerPrompt } from "./shell/host-computer-prompt";
import { KeyboardShortcutsDialog } from "./shell/keyboard-shortcuts-dialog";
import { ShellDialogs } from "./shell/shell-dialogs";
import { AppOverlays, SettingsOverlays } from "./shell/shell-overlays";
import { isApplePlatform } from "./shell/shell-shortcuts";
import { ShellSidePanel } from "./shell/side-panel";
import { BotsSidebarLayout } from "./shell/sidebar/sidebar-layout";
import { useSidebarScroll } from "./shell/sidebar/use-sidebar-scroll";
import { useSpaceEpoch } from "./shell/space-switch";
import { TimezonePrompt, withSavedTimezone } from "./shell/timezone-prompt";
import { ReadOnlyWorkbench } from "./shell/use-shell-shortcut-actions";
export function ShellPage({ embedded = false }: { embedded?: boolean } = {}) {
  if (embedded) return <Workbench renderChat={() => <LocalChat embedded />} />;
  return <LocalChat embedded={false} />;
}
function LocalChat({ embedded }: { embedded: boolean }) {
  // Reset the Space's shell while keeping the scroll position of the shared roster.
  const spaceEpoch = useSpaceEpoch();
  const desk = useContext(DeskContext);
  const sidebarScrollRef = useSidebarScroll();
  return (
    <ReadOnlyWorkbench.Provider value={embedded}>
      <SpaceShell
        embedded={embedded}
        key={JSON.stringify([spaceEpoch, desk?.uid, desk?.spaceId, desk?.card?.botId])}
        sidebarScrollRef={sidebarScrollRef}
      />
    </ReadOnlyWorkbench.Provider>
  );
}

function SpaceShell({
  sidebarScrollRef,
  embedded,
}: {
  sidebarScrollRef: Ref<HTMLDivElement>;
  embedded: boolean;
}) {
  const desk = useContext(DeskContext);
  const state = useWorkbenchController(sidebarScrollRef);
  const {
    shellSpaceId,
    rpc,
    session,
    userId,
    navigate,
    alive,
    overlay,
    setOverlay,
    queries,
    groups,
    setGroups,
    bots,
    setBots,
    spaces,
    initialBotsLoaded,
    initialLoadFailed,
    bootstrapMe,
    setBootstrapMe,
    refreshBots,
    chatPreferences,
    thread,
    panel,
    setPanel,
    modelFocusRequest,
    peerConversation,
    setPeerConversation,
    messagingSurfaceEnabled,
    voiceStatus,
    setMobileSidebarOpen,
    swipeHandlers,
    setPanelCoversChat,
    setPanelOverlays,
    pages,
    sidebar,
    inGroup,
    active,
    activeGroup,
    computerState,
    computerOpen,
    setComputerOpen,
    dialogs,
    refreshThread,
    refreshGroupThread,
    routineEditorProps,
    deleteRoutineDialogProps,
    recordingSkill,
    shortcutsOpen,
    setShortcutsOpen,
    settingsSpaceId,
    settingsSpace,
    openSettings,
    openSpaceChat,
    view,
    composerRunning,
    setFooterLogos,
    shellReady,
    computerControls,
    computerBot,
    openComputer,
    composer,
    sending,
    sendError,
    stopRun,
    routineList,
    openBot,
    teachBusy,
    stopTeaching,
    refreshActiveTeaching,
    controls,
    activeProject,
    paletteActions,
    renameSpace,
    removeSpace,
    leftSpace,
    openCreatedBot,
    createBot,
    openPeerMessages,
  } = state;
  const embeddedBot = embedded && !inGroup ? active : undefined;
  const viewedThreadId = state.activeThreadId ?? embeddedBot?.threadId;
  const [params] = useSearchParams();
  const [routinesFor, setRoutinesFor] = useState<string>();
  // useMessageJump consumes the link once this bot's list arrives. A saved legacy
  // settings panel alone must never open the embedded workbench's drawer.
  useEffect(() => {
    const target = params.get("routineBot");
    if (
      embeddedBot &&
      params.get("routine") &&
      (!target || target === embeddedBot.id) &&
      thread.routinesBotId === embeddedBot.id
    ) {
      setRoutinesFor(embeddedBot.id);
    } else if (!panel) {
      setRoutinesFor(undefined);
    }
  }, [embeddedBot?.id, params, thread.routinesBotId, panel]);
  const detailsRoutineList = useMemo(
    () =>
      embeddedBot
        ? {
            ...routineList,
            onCreate: () => {
              setRoutinesFor(embeddedBot.id);
              routineList.onCreate();
            },
            onEdit: (routine: (typeof routineList.routines)[number]) => {
              setRoutinesFor(embeddedBot.id);
              routineList.onEdit(routine);
            },
            onOpenAll: () => {
              setRoutinesFor(embeddedBot.id);
              setPanel("routines");
            },
          }
        : undefined,
    [embeddedBot?.id, routineList, setPanel],
  );
  const handleDetailsProfileSaved = useCallback(
    (updated: (typeof bots)[number]) =>
      setBots((current) =>
        current.map((bot) =>
          bot.id === updated.id && bot.spaceId === updated.spaceId ? updated : bot,
        ),
      ),
    [setBots],
  );
  // The legacy editor returns to settings on Back or a stale link.
  const routinesOpen = Boolean(
    embeddedBot &&
      routinesFor === embeddedBot.id &&
      (panel === "routines" || panel === "routine" || panel === "settings"),
  );
  if (
    desk &&
    (initialLoadFailed ||
      (initialBotsLoaded &&
        desk.card &&
        (desk.card.botId !== active?.id ||
          desk.spaceId !== active?.spaceId ||
          desk.uid !== userId)))
  )
    return (
      <p role="alert" className="m-auto">
        当前会话已不可用
      </p>
    );
  const docPaneScopeKey = JSON.stringify([shellSpaceId, viewedThreadId, activeGroup?.id, userId]);
  const shell = (
    <BotsSidebarLayout
      userId={userId}
      collapsed={sidebar.collapsed}
      onCollapsedChange={sidebar.setCollapsedPref}
      onPreviewCollapsedChange={sidebar.setCollapsed}
      computerOpen={embedded || computerOpen}
      data-testid={embedded ? "workbench-conversation" : "shell-root"}
      data-ready={shellReady}
      className="relative flex h-full min-h-0 min-w-0 overflow-hidden bg-background text-foreground/90 [&[data-resizing-sidebar]_*[data-slot=sidebar-gap]]:transition-none [&[data-resizing-sidebar]_*[data-slot=sidebar-container]]:transition-none"
      {...swipeHandlers}
    >
      <ComputerUpdateProgress
        onCompleted={() => {
          if (active) void refreshThread(active.id);
        }}
      />
      {!embedded && bootstrapMe !== undefined ? (
        <HostComputerPrompt initialMe={bootstrapMe ?? undefined} onMeUpdated={setBootstrapMe} />
      ) : null}
      {userId && bootstrapMe ? (
        <TimezonePrompt
          key={userId}
          userId={userId}
          timezone={bootstrapMe.timezone}
          onSaved={(me, adopted) => setBootstrapMe((prev) => withSavedTimezone(prev, me, adopted))}
        />
      ) : null}
      {!embedded && <LegacySidebar {...state} />}
      <WorkbenchChatArea
        {...state}
        embedded={embedded}
        chatPanelOpen={embeddedBot ? routinesOpen : state.chatPanelOpen}
        toggleChatPanel={() => {
          if (!embeddedBot) return state.toggleChatPanel();
          setRoutinesFor(embeddedBot.id);
          setPanel(routinesOpen ? null : "routines");
          return true;
        }}
      />
      {embeddedBot && !routinesOpen ? (
        <WorkbenchRightPaneHost>
          <WorkbenchDetails
            key={embeddedBot.id}
            bot={embeddedBot}
            activeThreadId={viewedThreadId}
            read={state.threadRead}
            snapshot={state.activeSnapshot}
            computer={computerState?.computer}
            computerRpc={rpc.computer}
            computerSetRpc={rpc.bots.setComputer}
            voiceStatus={voiceStatus}
            voiceRpc={rpc.voice}
            memoryRpc={rpc.memory}
            routinesRpc={rpc.routines}
            routineList={detailsRoutineList}
            onOpenComputer={computerControls?.onOpenComputer}
            peers={bots}
            openPeer={openPeerMessages}
            onProfileSaved={handleDetailsProfileSaved}
          />
        </WorkbenchRightPaneHost>
      ) : null}
      <PageViewHost />
      <CallCard onSettings={() => openSettings("voice")} />
      <IncomingCall
        bots={bootstrapMe?.phoneCallsEnabled ? bots : []}
        transcribe={voiceStatus ? Boolean(voiceStatus.transcribe) : undefined}
        onAnswered={(botId) => navigate(`/app/${botId}`)}
      />

      {embedded && inGroup && !routinesOpen ? (
        <WorkbenchRightPaneHost>{null}</WorkbenchRightPaneHost>
      ) : null}
      {(!embedded || inGroup || routinesOpen) && (
        <ShellSidePanel
          rpc={rpc}
          routinesOnly={routinesOpen}
          panel={routinesOpen && panel === "settings" ? "routines" : panel}
          setPanel={setPanel}
          active={active}
          activeGroup={activeGroup}
          bots={bots}
          groups={groups}
          setBots={setBots}
          setGroups={setGroups}
          navigate={navigate}
          refreshBots={refreshBots}
          refreshGroupThread={refreshGroupThread}
          discardChatAttachments={composer.discardThreadAttachments}
          onCoversChat={setPanelCoversChat}
          onOverlays={setPanelOverlays}
          computerOpen={computerOpen}
          computerPanel={
            active ? (
              <ComputerPanel
                {...computerControls.panelProps(active)}
                sandboxProvider={bootstrapMe?.sandboxProvider}
                onRecovered={(sandboxProvider) => {
                  setBootstrapMe((prev) => (prev ? { ...prev, sandboxProvider } : prev));
                  computerControls.holdComputerRecovery();
                }}
                onOpenComputerSettings={
                  bootstrapMe?.computerSettingsEnabled === true
                    ? () => openSettings("computer")
                    : undefined
                }
              />
            ) : null
          }
          routineList={
            routinesOpen ? { ...routineList, onDelete: state.requestRoutineDelete } : routineList
          }
          routineEditorProps={routineEditorProps}
          openBot={openBot}
          modelFocusRequest={modelFocusRequest}
          onClearBot={(bot) => dialogs.setClearTarget({ kind: "bot", chat: bot })}
        />
      )}

      <Suspense fallback={null}>
        <ShellDialogs
          dialogs={dialogs}
          rpc={rpc}
          bots={bots}
          activeId={active?.id}
          activeGroupId={activeGroup?.id}
          alive={alive}
          navigate={navigate}
          setPanel={setPanel}
          refreshBots={refreshBots}
          closeMobileSidebar={() => setMobileSidebarOpen(false)}
          createBot={createBot}
          botAvatarSet={bootstrapMe?.botAvatarSet ?? DEFAULT_NEW_BOT_AVATAR_SET}
          discardChatAttachments={composer.discardThreadAttachments}
          clearOpenThread={thread.clearOpenThread}
          deleteRoutineDialogProps={deleteRoutineDialogProps}
          paletteActions={paletteActions}
        />
        <ReadOnlyCatalog.Provider value={embedded || !controls.canManage}>
          <AppOverlays
            overlay={overlay}
            setOverlay={setOverlay}
            activeBotId={inGroup ? undefined : active?.id}
            bots={bots}
            refreshTeamSpaces={() => refreshBots()}
            openTeamChat={(space, bot) => {
              setOverlay(null);
              openSpaceChat(space, `/app/${encodeURIComponent(bot)}`);
            }}
            stdioEnabled={bootstrapMe?.mcpStdioEnabled === true}
            messagingEnabled={messagingSurfaceEnabled}
            onConnectedAppsChange={setFooterLogos}
            onOpenBot={(bot) => {
              openCreatedBot(bot);
              void bestEffort("refresh bots after opening one", refreshBots());
            }}
          />
        </ReadOnlyCatalog.Provider>
      </Suspense>

      <Suspense fallback={null}>
        <SettingsOverlays
          rpc={rpc}
          queries={queries}
          overlay={overlay}
          setOverlay={setOverlay}
          settingsSpace={settingsSpace}
          showSettings={!embedded && (settingsSpaceId === null || Boolean(settingsSpace))}
          spaces={spaces}
          renameSpace={renameSpace}
          removeSpace={removeSpace}
          leftSpace={leftSpace}
          refreshSpaces={() => refreshBots()}
          alive={alive}
          user={session.data?.user}
          refetchSession={() => session.refetch({ query: { disableCookieCache: true } })}
          bootstrapMe={bootstrapMe}
          setBootstrapMe={setBootstrapMe}
          messagingEnabled={messagingSurfaceEnabled}
          peerConversation={peerConversation}
          setPeerConversation={setPeerConversation}
          active={active}
          peerBot={view.resolveBot}
          openNewSpace={() => dialogs.setNewSpaceOpen(true)}
        />
      </Suspense>

      <KeyboardShortcutsDialog
        open={shortcutsOpen}
        onOpenChange={setShortcutsOpen}
        host={{ desktop: Boolean(desktopBridge()), apple: isApplePlatform() }}
        dictation={Boolean(bootstrapMe?.phoneCallsEnabled)}
        modelPicker={chatPreferences.composerModelPicker}
      />

      {computerOpen && computerBot ? (
        <ComputerOverlay
          {...computerControls.screenProps}
          bot={computerBot}
          computerViewport={computerState.computerViewport}
          recordingSkill={recordingSkill}
          teachBusy={teachBusy}
          hasControl={computerControls.hasControl}
          composerRunning={composerRunning}
          sending={sending}
          sendError={sendError}
          onStopTeaching={stopTeaching}
          onStopRun={() => void stopRun()}
          onRelease={computerControls.releaseComputer}
          onTakeControl={() => void openComputer(computerBot.id, true)}
          onStart={() => void openComputer(computerBot.id)}
          onRefreshTeaching={refreshActiveTeaching}
          onClose={() => setComputerOpen(false)}
        />
      ) : null}
    </BotsSidebarLayout>
  );

  // Render nothing until the first bot list lands so the chat chrome does not flash a bot-less state.
  return (
    <SpaceRpcProvider spaceId={shellSpaceId}>
      {initialBotsLoaded || initialLoadFailed ? (
        <InboundOriginProvider value={bootstrapMe?.inboundOrigin}>
          <MessageSharing.Provider
            value={controls.canManage && import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1"}
          >
            <PagesProvider value={pages}>
              <WorkbenchDocPaneProvider
                enabled={Boolean(embedded && (embeddedBot || inGroup) && !routinesOpen)}
                scopeKey={docPaneScopeKey}
              >
                <CompanionSession
                  orgId={embeddedBot && !routinesOpen ? desk?.visualStudioOrg : undefined}
                  hybrid={desk?.visualStudioHybrid}
                  userId={userId}
                  spaceId={embeddedBot?.spaceId}
                  botId={embeddedBot?.id}
                  scopeId={viewedThreadId}
                  refresh={() => {
                    if (embeddedBot) void refreshThread(embeddedBot.id);
                  }}
                >
                  {activeProject && !embedded ? (
                    <div className="flex h-full min-h-0 flex-col">
                      <header
                        data-testid="project-identity"
                        className="flex items-center justify-between border-b px-5 py-2"
                      >
                        <span>
                          {activeProject.name}{" "}
                          <span className="text-muted-foreground">
                            {activeProject.canRename ? "空间管理者" : "空间成员"}
                          </span>
                        </span>
                        <button
                          type="button"
                          className="text-body-sm hover:underline"
                          onClick={() => navigate("/app")}
                        >
                          返回私人工作台
                        </button>
                      </header>
                      <div className="min-h-0 flex-1">{shell}</div>
                    </div>
                  ) : (
                    shell
                  )}
                </CompanionSession>
              </WorkbenchDocPaneProvider>
            </PagesProvider>
          </MessageSharing.Provider>
        </InboundOriginProvider>
      ) : embedded ? (
        <PageLoading screen="workbench" />
      ) : (
        <PageLoading />
      )}
    </SpaceRpcProvider>
  );
}
