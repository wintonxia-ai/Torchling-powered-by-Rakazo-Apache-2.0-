import type { Bot } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import type { Ref } from "react";
import { useCallback, useContext } from "react";
import type { RpcClient } from "../../lib/query/rpc";
import type { CreateBotDialogInput } from "../../pages/shell/bots/create-bot-dialog";
import { useTeaching } from "../../pages/shell/bots/use-teaching";
import { useChatMenu } from "../../pages/shell/chat/chat-context-menu";
import { useMessageActions } from "../../pages/shell/chat/use-message-actions";
import { useRosterDrop } from "../../pages/shell/sidebar/use-space-roster";
import { usePaletteActions } from "../../pages/shell/use-palette-actions";
import { useSpaceActions } from "../../pages/shell/use-space-actions";
import { workspaceControls } from "../../pages/shell/workspace-controls";
import { DeskContext } from "./target";
import type { WorkbenchComposer } from "./use-workbench-composer";
import { useWorkbenchComposer } from "./use-workbench-composer";
import type { WorkbenchConversation } from "./use-workbench-conversation";
import { useWorkbenchConversation } from "./use-workbench-conversation";
import type { WorkbenchSession } from "./use-workbench-session";
import { useWorkbenchSession } from "./use-workbench-session";

type Session = WorkbenchSession["state"];
export type WorkbenchController = Session &
  WorkbenchConversation["state"] &
  WorkbenchComposer["state"] &
  ReturnType<typeof useMessageActions> &
  ReturnType<typeof useTeaching> &
  ReturnType<typeof useSpaceActions> & {
    sidebarScrollRef: Ref<HTMLDivElement>;
    rosterDrop: ReturnType<typeof useRosterDrop>;
    controls: ReturnType<typeof workspaceControls>;
    chatMenu: ReturnType<typeof useChatMenu>;
    openBot: (id: string) => ReturnType<Session["navigate"]>;
    openPeerMessages: (peer: NonNullable<Session["peerConversation"]>) => void;
    activeProject: false | Session["spaces"][number] | undefined;
    paletteActions: ReturnType<typeof usePaletteActions>;
    openCreatedBot: (bot: Bot) => void;
    createBot: (input: CreateBotDialogInput, client: RpcClient) => Promise<void>;
  };

export function useWorkbenchController(sidebarScrollRef: Ref<HTMLDivElement>): WorkbenchController {
  const desk = useContext(DeskContext);
  const sessionState = useWorkbenchSession();
  const conversation = useWorkbenchConversation(sessionState);
  const editor = useWorkbenchComposer(sessionState, conversation);
  const {
    groupId,
    shellSpaceId,
    rpc,
    navigate,
    alive,
    setOverlay,
    queries,
    roster,
    groups,
    bots,
    botSections,
    spaces,
    bootstrapMe,
    refreshBots,
    snooze,
    thread,
    panel,
    setPanel,
    setPeerConversation,
    messagingSurfaceEnabled,
  } = sessionState.state;
  const { botsRef, setSpaces } = sessionState.sync;
  const {
    mobileSidebarOpen,
    isMobileSidebar,
    active,
    computerOpen,
    setComputerOpen,
    dialogs,
    read,
    focusComposer,
    setShortcutsOpen,
    openSettings,
  } = conversation.state;
  const { activeBotId, activeGroupId, refreshThreadRef, refreshGroupThreadRef } = conversation.sync;
  const { composer, openChatSettings } = editor.state;
  const rosterDrop = useRosterDrop({
    rpc,
    bots,
    reorderRosterBot: roster.reorderRosterBot,
    refreshBots,
    refreshGroupThread: (id) => refreshGroupThreadRef.current(id),
    activeGroupId,
    setSendError: composer.setSendError,
  });

  const openBot = useCallback((id: string) => navigate(`/app/${id}`), [navigate]);
  const { replyToMessage, quoteMessage, markMessageUnread } = useMessageActions({
    activeId: active?.id,
    groupId,
    replyToMessage: composer.replyToMessage,
    addQuote: composer.addQuote,
    focusComposer,
    quoteBlocked: computerOpen || mobileSidebarOpen || Boolean(isMobileSidebar && panel),
    markBotUnread: read.markBotUnread,
    markGroupUnreadFrom: read.markGroupUnreadFrom,
  });
  const openPeerMessages = useCallback(
    (peer: { peerBotId: string; peerBotName: string }) => {
      setPeerConversation(peer);
    },
    [setPeerConversation],
  );
  const { teachBusy, stopTeaching, refreshActiveTeaching } = useTeaching({
    rpc,
    queries,
    thread,
    activeBotId,
    refreshThreadRef,
    closeComputer: () => setComputerOpen(false),
  });

  const controls = workspaceControls(spaces, shellSpaceId ?? bootstrapMe?.spaceId);
  const activeProject =
    controls.governed &&
    spaces.find(
      (s) =>
        s.id === (shellSpaceId ?? bootstrapMe?.spaceId) && !s.personalVault && !s.privateBotChats,
    );
  const paletteActions = usePaletteActions({
    controls,
    me: bootstrapMe,
    messagingEnabled: messagingSurfaceEnabled,
    onNewBot: () => dialogs.setCreateBotOpen(true),
    onNewGroup: () => setPanel("create-group"),
    onNewSpace: () => dialogs.setNewSpaceOpen(true),
    onShortcuts: () => setShortcutsOpen(true),
    setOverlay,
    openSettings,
  });
  const { renameSpace, removeSpace, leftSpace } = useSpaceActions({
    rpc,
    alive,
    setSpaces,
    refreshBots,
    bootstrapMe,
    closePanel: () => setPanel(null),
  });

  function openCreatedBot(bot: Bot) {
    roster.addCreatedBot(bot);
    if (desk?.openCreatedBot && desk.spaceId === bot.spaceId) desk.openCreatedBot(bot.id);
    else navigate(`/app/${bot.id}`);
    setPanel(null);
  }

  async function createBot(input: CreateBotDialogInput, client: RpcClient) {
    const isFirstBot = botsRef.current.length === 0;
    const bot = await client.bots.create({ ...input, notifyOnFinish: true });
    openCreatedBot(bot);
    dialogs.setCreateBotOpen(false);
    await composer.startFocusPrompt(bot.id, isFirstBot);
    await bestEffort("refresh bots after creating one", refreshBots());
  }

  const chatMenu = useChatMenu({
    conversationOnly: !controls.canManage,
    bots,
    groups,
    rpc,
    sections: botSections,
    spaceId: bootstrapMe?.spaceId,
    refreshBots,
    read,
    snooze,
    dialogs,
    openChatSettings,
    navigate,
  });
  return {
    ...sessionState.state,
    ...conversation.state,
    ...editor.state,
    sidebarScrollRef,
    rosterDrop,
    controls,
    chatMenu,
    openBot,
    replyToMessage,
    quoteMessage,
    markMessageUnread,
    openPeerMessages,
    teachBusy,
    stopTeaching,
    refreshActiveTeaching,
    activeProject,
    paletteActions,
    renameSpace,
    removeSpace,
    leftSpace,
    openCreatedBot,
    createBot,
  };
}
