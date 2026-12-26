import { useQuery } from "@tanstack/react-query";
import type { Dispatch, SetStateAction } from "react";
import { useContext, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { authClient } from "../../lib/auth/auth";
import { toolActivityPreference } from "../../lib/chat/tool-activity-preference";
import { composerEnterToSendPreference } from "../../lib/composer/composer-enter-to-send-pref";
import { usePreloadRecoveryState } from "../../lib/platform/preload-recovery";
import { botsSidebarDensityPreference } from "../../lib/preferences/bots-sidebar-density-pref";
import { chatPreferencesQuery, useChatPreferences } from "../../lib/preferences/chat-preferences";
import { fetchMainBot, mainBotKey } from "../../lib/query/main-bot";
import type { SpaceQueries } from "../../lib/query/query";
import { spaceQueries } from "../../lib/query/query";
import type { RpcClient } from "../../lib/query/rpc";
import { createSpaceRpc, selectedSpaceId } from "../../lib/query/rpc";
import type { ThreadState } from "../../pages/shell/chat/use-thread-state";
import { useThreadState } from "../../pages/shell/chat/use-thread-state";
import { useChatSnooze } from "../../pages/shell/sidebar/use-chat-snooze";
import { useSidebarExpansion } from "../../pages/shell/sidebar/use-sidebar-expansion";
import { useSidebarSearch } from "../../pages/shell/sidebar/use-sidebar-search";
import { useSnoozeClock } from "../../pages/shell/sidebar/use-snooze-clock";
import type { SpaceRoster } from "../../pages/shell/sidebar/use-space-roster";
import { useSpaceRoster, useSpaceRosterSeed } from "../../pages/shell/sidebar/use-space-roster";
import type { RightPanel } from "../../pages/shell/use-right-panel";
import { useRightPanel } from "../../pages/shell/use-right-panel";
import { useShellNavigation } from "../../pages/shell/use-shell-navigation";
import { useShellStatus } from "../../pages/shell/use-shell-status";
import { useKeepAliveActive, useKeepAliveRouteSnapshot } from "../KeepAliveHost";
import { DeskContext } from "./target";

type Navigation = ReturnType<typeof useShellNavigation>;
type Status = ReturnType<typeof useShellStatus>;
type PeerConversation = { peerBotId: string; peerBotName: string };

// Reuse each owner's types. Keeping the RPC and query clients named also
// prevents declarations from expanding the entire application contract.
type SessionState = Pick<Navigation, "navigate" | "alive" | "overlay" | "setOverlay"> &
  Pick<
    SpaceRoster,
    | "groups"
    | "setGroups"
    | "bots"
    | "setBots"
    | "botSections"
    | "spaces"
    | "archivedBots"
    | "archivedGroups"
    | "initialBotsLoaded"
    | "initialLoadFailed"
    | "bootstrapMe"
    | "setBootstrapMe"
    | "refreshBots"
  > &
  Pick<RightPanel, "panel" | "setPanel" | "modelFocusRequest" | "setModelFocusRequest"> &
  Pick<Status, "agentSkills" | "refreshAgentSkills" | "voiceStatus"> &
  ReturnType<typeof useSidebarExpansion> & {
    groupId: string | undefined;
    shellSpaceId: ReturnType<typeof selectedSpaceId>;
    rpc: RpcClient;
    session: ReturnType<typeof authClient.useSession>;
    userId: string | undefined;
    createMenuOpen: boolean;
    setCreateMenuOpen: Dispatch<SetStateAction<boolean>>;
    queries: SpaceQueries;
    roster: SpaceRoster;
    mainBotId: Awaited<ReturnType<typeof fetchMainBot>> | undefined;
    snoozeNow: ReturnType<typeof useSnoozeClock>;
    snooze: ReturnType<typeof useChatSnooze>;
    search: ReturnType<typeof useSidebarSearch>;
    chatPreferences: ReturnType<typeof useChatPreferences>;
    enterToSend: ReturnType<typeof composerEnterToSendPreference.use>;
    showToolActivity: ReturnType<typeof toolActivityPreference.use>;
    thread: ThreadState;
    routeThreadId: string | undefined;
    botsSidebarDensity: ReturnType<typeof botsSidebarDensityPreference.use>;
    peerConversation: PeerConversation | null;
    setPeerConversation: Dispatch<SetStateAction<PeerConversation | null>>;
    messagingSurfaceEnabled: Status["messagingEnabled"];
  };

type SessionSync = Pick<
  Navigation,
  | "navigationRevision"
  | "overlayRevision"
  | "searchParams"
  | "setSearchParams"
  | "searchParamsRef"
  | "redirectKeepingOverlay"
> &
  Pick<SpaceRoster, "groupsRef" | "botsRef" | "setSpaces" | "firstBotDue"> &
  ReturnType<typeof useSpaceRosterSeed> &
  Pick<Status, "messagingProviders"> & {
    botId: string | undefined;
    routeThreadId: string | undefined;
    me: Awaited<ReturnType<RpcClient["me"]>> | undefined;
    snapshot: ThreadState["snapshot"];
    rightPanel: RightPanel;
  };

export type WorkbenchSession = { state: SessionState; sync: SessionSync };

export function useWorkbenchSession(): WorkbenchSession {
  const slotActive = useKeepAliveActive();
  const routeSnapshot = useKeepAliveRouteSnapshot();
  const livePath = useParams();
  const {
    botId: routeBot,
    groupId,
    threadId: routeThreadId,
  } = slotActive ? livePath : routeSnapshot.pathParams;
  const desk = useContext(DeskContext);
  const botId = desk?.card?.botId ?? routeBot;
  const shellSpaceId = desk?.spaceId ?? selectedSpaceId();
  const rpc = useMemo(() => desk?.rpc ?? createSpaceRpc(shellSpaceId), [desk?.rpc, shellSpaceId]);
  const session = authClient.useSession();
  const userId = session.data?.user.id;
  // Held from the first render, so Cmd/Ctrl+N works before the sidebar has data.
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const { seed, startChat } = useSpaceRosterSeed(
    userId ?? null,
    shellSpaceId,
    botId,
    groupId,
    !!desk,
  );
  const {
    navigate,
    navigationRevision,
    overlayRevision,
    alive,
    searchParams,
    setSearchParams,
    searchParamsRef,
    redirectKeepingOverlay,
    overlay,
    setOverlay,
  } = useShellNavigation();
  const queries = spaceQueries(userId ?? null, shellSpaceId);
  const roster = useSpaceRoster({ rpc, seed, navigate, redirectKeepingOverlay });
  const {
    groups,
    setGroups,
    groupsRef,
    bots,
    setBots,
    botsRef,
    botSections,
    spaces,
    setSpaces,
    firstBotDue,
    archivedBots,
    archivedGroups,
    initialBotsLoaded,
    initialLoadFailed,
    bootstrapMe,
    setBootstrapMe,
    refreshBots,
  } = roster;
  const { data: mainBotId } = useQuery({
    queryKey: mainBotKey(userId ?? ""),
    queryFn: ({ signal }) => fetchMainBot(userId ?? "", signal),
    enabled:
      import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1" &&
      Boolean(userId && bootstrapMe?.userId === userId),
    retry: false,
  });
  const snoozeNow = useSnoozeClock([
    ...bots,
    ...groups,
    ...spaces.flatMap((space) => [...space.bots, ...space.groups]),
  ]);
  const snooze = useChatSnooze({
    rpc,
    openSpaceId: bootstrapMe?.spaceId,
    setBots,
    setGroups,
    setSpaces,
    refreshBots,
  });
  const { collapsedSidebarSections, toggleSidebarSection } = useSidebarExpansion(userId);
  const search = useSidebarSearch({ rpc, navigate });
  const { data: me } = useQuery({
    ...chatPreferencesQuery(queries, userId),
    placeholderData: bootstrapMe && bootstrapMe.userId === userId ? bootstrapMe : undefined,
  });
  const chatPreferences = useChatPreferences(me?.chatPreferences);
  const enterToSend = composerEnterToSendPreference.use();
  const showToolActivity = toolActivityPreference.use();
  const thread = useThreadState(chatPreferences.streamReplies);
  const { snapshot } = thread;
  const botsSidebarDensity = botsSidebarDensityPreference.use();
  const rightPanel = useRightPanel({ searchParams, setSearchParams });
  const { panel, setPanel, modelFocusRequest, setModelFocusRequest } = rightPanel;
  const [peerConversation, setPeerConversation] = usePreloadRecoveryState<PeerConversation | null>(
    "peerConversation",
    null,
  );
  const {
    agentSkills,
    refreshAgentSkills,
    messagingEnabled: messagingSurfaceEnabled,
    messagingProviders,
    voiceStatus,
  } = useShellStatus(queries, Boolean(session.data?.user));
  return {
    state: {
      groupId,
      shellSpaceId,
      rpc,
      session,
      userId,
      createMenuOpen,
      setCreateMenuOpen,
      navigate,
      alive,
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
      archivedBots,
      archivedGroups,
      initialBotsLoaded,
      initialLoadFailed,
      bootstrapMe,
      setBootstrapMe,
      refreshBots,
      mainBotId,
      snoozeNow,
      snooze,
      collapsedSidebarSections,
      toggleSidebarSection,
      search,
      chatPreferences,
      enterToSend,
      showToolActivity,
      thread,
      routeThreadId,
      botsSidebarDensity,
      panel,
      setPanel,
      modelFocusRequest,
      setModelFocusRequest,
      peerConversation,
      setPeerConversation,
      agentSkills,
      refreshAgentSkills,
      messagingSurfaceEnabled,
      voiceStatus,
    },
    sync: {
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
      setSpaces,
      firstBotDue,
      me,
      snapshot,
      rightPanel,
      messagingProviders,
    },
  };
}
