import { Trans, useLingui } from "@lingui/react/macro";
import type { Bot, ComputerStatus, Group, ThreadSnapshot } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import type { QueryClient } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import type { ComponentProps, Dispatch, ReactNode, SetStateAction } from "react";
import { PagesList } from "../../components/pages/PagesList";
import type { createSpaceRpc } from "../../lib/query/rpc";
import { RoutineEditor } from "../routines/RoutineEditor";
import { RoutineList } from "../routines/RoutineList";
import { CreateGroupForm, GroupSettings } from "../space/GroupPanel";
import { BotSettings } from "./bots/bot-panel";
import { ResizableSidePanel } from "./resizable-side-panel";
import type { Panel } from "./right-panel-state";
import { firstThreadRoute } from "./use-shell-navigation";

async function readManagedDesktopEnabled(
  rpc: ReturnType<typeof createSpaceRpc>,
  queryClient: QueryClient,
  botId: string,
): Promise<boolean> {
  if (typeof rpc.computer?.status === "function") {
    try {
      const status = await rpc.computer.status({ botId });
      if (status?.botId === botId && status.managedDesktop !== undefined) {
        return status.managedDesktop.enabled;
      }
    } catch {
      // Fall back to cached status when live probe is unavailable.
    }
  }
  const cached = [
    ...queryClient.getQueriesData<ComputerStatus>({ queryKey: ["workbench-computer-status"] }),
    ...queryClient.getQueriesData<ComputerStatus>({ queryKey: ["managed-desktop"] }),
  ];
  for (const [, data] of cached) {
    if (data?.botId === botId && data.managedDesktop !== undefined) {
      return data.managedDesktop.enabled;
    }
  }
  return false;
}

/** The panel beside the chat: a bot, a routine, a group, or an import. */
export function ShellSidePanel({
  rpc,
  panel,
  setPanel,
  active,
  activeGroup,
  bots,
  groups,
  setBots,
  setGroups,
  navigate,
  refreshBots,
  refreshGroupThread,
  computerOpen,
  computerPanel,
  routineList,
  routinesOnly = false,
  routineEditorProps,
  openBot,
  modelFocusRequest,
  onClearBot,
  discardChatAttachments,
  onCoversChat,
  onOverlays,
}: {
  rpc: ReturnType<typeof createSpaceRpc>;
  panel: Panel;
  setPanel: (panel: Panel) => void;
  active: Bot | undefined;
  activeGroup: Group | undefined;
  bots: Bot[];
  groups: Group[];
  setBots: Dispatch<SetStateAction<Bot[]>>;
  setGroups: Dispatch<SetStateAction<Group[]>>;
  navigate: (path: string, options?: { replace?: boolean }) => void;
  refreshBots: (includeArchived?: boolean) => Promise<void>;
  refreshGroupThread: (groupId: string) => Promise<ThreadSnapshot>;
  computerOpen: boolean;
  computerPanel: ReactNode;
  routineList: Omit<ComponentProps<typeof RoutineList>, "preview">;
  routinesOnly?: boolean;
  routineEditorProps: ComponentProps<typeof RoutineEditor> | null;
  openBot: (botId: string) => void;
  modelFocusRequest: number;
  onClearBot: (bot: Bot) => void;
  /** Drops a deleted chat's pending attachments with their previews. */
  discardChatAttachments: (threadKey: string) => void;
  onCoversChat: (covers: boolean) => void;
  onOverlays: (overlays: boolean) => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const open = Boolean(panel && (active || activeGroup));
  const botView =
    !routinesOnly && (panel === "routines" || panel === "pages" || panel === "settings")
      ? panel
      : null;

  async function createGroup(input: { name: string; botIds: string[] }) {
    const group = await rpc.groups.create(input);
    setGroups((current) =>
      current.some((item) => item.id === group.id) ? current : [group, ...current],
    );
    navigate(`/app/g/${group.id}`);
    setPanel(null);
    await refreshBots().catch(() => undefined);
  }

  return (
    <ResizableSidePanel
      open={open}
      panel={panel ?? "closed"}
      onCoversChat={onCoversChat}
      onOverlays={onOverlays}
      onEscape={
        (panel === "settings" || (routinesOnly && panel === "routines")) && !computerOpen
          ? () => setPanel(null)
          : undefined
      }
    >
      {open ? (
        <div className="rk-scroll h-full w-full overflow-y-auto px-5 pt-3.5 pb-[17px]">
          {!(botView && active) &&
          panel !== "routine" &&
          panel !== "create-group" &&
          panel !== "group-settings" ? (
            <div className="mb-4 flex items-center justify-between">
              {routinesOnly ? (
                <span className="text-body-lg font-medium text-foreground">
                  <Trans>Routines</Trans>
                </span>
              ) : !active && panel !== "settings" ? (
                <span className="text-body text-muted-foreground">
                  <Trans>Group</Trans>
                </span>
              ) : null}
              <div className="ml-auto flex gap-1">
                <Button
                  variant="floating"
                  size="icon"
                  aria-label={t`Close panel`}
                  onClick={() => setPanel(null)}
                >
                  <X className="size-4.5" strokeWidth={1.75} />
                </Button>
              </div>
            </div>
          ) : null}
          {panel === "create-group" ? (
            <CreateGroupForm
              bots={bots}
              onCancel={() => setPanel(null)}
              onCreate={(input) => createGroup(input)}
              onOpenBot={(botId) => {
                setPanel(null);
                openBot(botId);
              }}
            />
          ) : null}
          {panel === "group-settings" && activeGroup ? (
            <GroupSettings
              key={activeGroup.id}
              group={activeGroup}
              bots={bots}
              pages={<PagesList groupId={activeGroup.id} />}
              onSave={async (input) => {
                const updated = await rpc.groups.update({ groupId: activeGroup.id, ...input });
                setGroups((current) =>
                  current.map((group) => (group.id === updated.id ? updated : group)),
                );
                void Promise.all([refreshBots(), refreshGroupThread(activeGroup.id)]).catch(
                  () => undefined,
                );
              }}
              onRemove={async () => {
                await rpc.groups.remove({ groupId: activeGroup.id });
                discardChatAttachments(activeGroup.id);
                const remainingGroups = groups.filter((group) => group.id !== activeGroup.id);
                setGroups(remainingGroups);
                setPanel(null);
                navigate(firstThreadRoute(bots, remainingGroups), { replace: true });
                await refreshBots().catch(() => undefined);
              }}
              onClose={() => setPanel(null)}
              onOpenBot={openBot}
              covered={computerOpen}
            />
          ) : null}
          {routinesOnly && panel === "routines" ? (
            <RoutineList {...routineList} />
          ) : botView && active ? (
            <BotSettings
              key={active.id}
              bot={active}
              view={botView}
              onViewChange={setPanel}
              onClose={() => setPanel(null)}
              computer={computerPanel}
              routines={routineList}
              focusModel={modelFocusRequest}
              onSave={async ({ computerMode, ...patch }) => {
                if (computerMode !== undefined && computerMode !== active.computerMode) {
                  const managedDesktopEnabled = await readManagedDesktopEnabled(
                    rpc,
                    queryClient,
                    active.id,
                  );
                  if (!managedDesktopEnabled || computerMode === "dedicated") {
                    await rpc.bots.setComputer({
                      botId: active.id,
                      mode: computerMode,
                      ...(managedDesktopEnabled && computerMode === "dedicated"
                        ? { managedDesktop: true }
                        : {}),
                    });
                    void queryClient.invalidateQueries({
                      queryKey: ["workbench-computer-status"],
                    });
                    void queryClient.invalidateQueries({
                      queryKey: ["managed-desktop"],
                    });
                  }
                }
                const updated = await rpc.bots.update({ botId: active.id, ...patch });
                setBots((current) => current.map((bot) => (bot.id === updated.id ? updated : bot)));
                // Persistence succeeded; a failed navigation refresh must not undo the tool edit.
                await refreshBots().catch(() => undefined);
              }}
              onExport={async () => {
                const manifest = await rpc.export.bot({ botId: active.id });
                const blob = new Blob([JSON.stringify(manifest, null, 2)], {
                  type: "application/json",
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = `${active.name.toLowerCase().replace(/\s+/g, "-")}-export.json`;
                a.click();
                URL.revokeObjectURL(url);
              }}
              onClear={() => onClearBot(active)}
            />
          ) : null}
          {panel === "routine" && routineEditorProps ? (
            <RoutineEditor {...routineEditorProps} />
          ) : null}
        </div>
      ) : null}
    </ResizableSidePanel>
  );
}
