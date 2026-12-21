import type { Bot, BotAvatarSet, Me, Space } from "@rakazo/contracts";
import type { connectedAppMarks } from "@rakazo/core";
import type { RefObject } from "react";
import { CapabilityCenter } from "../../components/capability-center/capability-center";
import type { CapabilitySection } from "../../components/capability-center/sections";
import { isCapabilitySection } from "../../components/capability-center/sections";
import { lazyOverlay } from "../../components/ErrorBoundary";
import { invalidateVoiceConsent } from "../../lib/calls/voice-consent";
import { lazyComponent } from "../../lib/platform/preload-recovery";
import type { SpaceQueries } from "../../lib/query/query";
import { queryClient } from "../../lib/query/query";
import type { createSpaceRpc, RpcClient } from "../../lib/query/rpc";
import { FALLBACK_BOT_COLOR } from "./chat/chat-shared";
import type { ShellOverlay } from "./shell-overlay-url";

const CollaborationDialog = lazyOverlay(() =>
  import("../settings/CollaborationDialog").then((module) => module.CollaborationDialog),
);
const SettingsOverlay = lazyOverlay(() =>
  import("../settings/SettingsOverlay").then((module) => module.SettingsOverlay),
);
const PeerMessagesOverlay = lazyOverlay(() =>
  import("../settings/PeerMessagesOverlay").then((module) => module.PeerMessagesOverlay),
);
const PluginsPanel = lazyComponent(() =>
  import("../plugins/PluginsOverlay").then((module) => module.PluginsPanel),
);
const SkillsPanel = lazyComponent(() =>
  import("../../components/integrations/skills-dialog").then((module) => module.SkillsPanel),
);
const BotTemplatesPanel = lazyComponent(() =>
  import("../../components/bot-templates/bot-templates-dialog").then(
    (module) => module.BotTemplatesPanel,
  ),
);
const AiOrganizations = lazyComponent(() =>
  import("../role-workbench/ai-organizations").then((m) => m.AiOrganizations),
);
const WorkflowManager = lazyComponent(() =>
  import("../workflows/workflow-manager").then((m) => m.WorkflowManager),
);
const RoleLibrary = lazyComponent(() =>
  import("../role-workbench/private-roles").then((m) => m.RoleLibrary),
);
const StandardsReader = lazyComponent(() =>
  import("../role-workbench/private-roles").then((m) => m.StandardsReader),
);
const RoleWorkbenchPanel = lazyComponent(() =>
  import("../role-workbench/role-workbench-panel").then((module) => module.RoleWorkbenchPanel),
);
const AgentImportDialog = lazyOverlay(() =>
  import("./bots/agent-import-dialog").then((module) => module.AgentImportDialog),
);
const McpServersOverlay = lazyOverlay(() =>
  import("../integrations/McpServersOverlay").then((module) => module.McpServersOverlay),
);

/** The integrations, skills, bot templates, import and MCP overlays the URL opens. */
export function AppOverlays({
  overlay,
  setOverlay,
  activeBotId,
  bots,
  openTeamChat,
  refreshTeamSpaces,
  stdioEnabled,
  messagingEnabled,
  onConnectedAppsChange,
  onOpenBot,
}: {
  overlay: ShellOverlay;
  setOverlay: (next: ShellOverlay) => void;
  activeBotId: string | undefined;
  bots: Bot[];
  openTeamChat: (space: string, bot: string) => void;
  refreshTeamSpaces: () => Promise<void>;
  stdioEnabled: boolean;
  /** Messaging settings can be opened; a link there is shown only then. */
  messagingEnabled: boolean;
  onConnectedAppsChange: (apps: ReturnType<typeof connectedAppMarks>) => void;
  onOpenBot: (bot: Bot) => void;
}) {
  const center = overlay && isCapabilitySection(overlay.kind) ? overlay.kind : null;
  const specifiedBot = overlay && "botId" in overlay ? overlay.botId : undefined;
  const selectSection = (kind: CapabilitySection) =>
    setOverlay(specifiedBot ? { kind, botId: specifiedBot } : { kind });
  return (
    <>
      {overlay?.kind === "collaboration" && (
        <CollaborationDialog onClose={() => setOverlay(null)} />
      )}
      {center && (
        <CapabilityCenter
          section={center}
          onSectionChange={selectSection}
          onClose={() => setOverlay(null)}
        >
          {center === "ai-organizations" && (
            <AiOrganizations openChat={openTeamChat} refreshSpaces={refreshTeamSpaces} />
          )}
          {center === "integrations" && (
            <PluginsPanel
              activeBotId={activeBotId}
              onConnectedAppsChange={onConnectedAppsChange}
              onOpenMcp={() => setOverlay({ kind: "mcp" })}
              onOpenMessaging={
                messagingEnabled
                  ? () => setOverlay({ kind: "settings", section: "messaging", spaceId: null })
                  : undefined
              }
            />
          )}
          {center === "enterprise-rules" && <StandardsReader />}
          {center === "role-library" && (
            <RoleLibrary
              bots={bots}
              botId={specifiedBot ?? activeBotId}
              creating={overlay?.kind === "role-library" && !!overlay.createTemplate}
              onCreate={(botId) =>
                setOverlay({ kind: "role-library", botId, createTemplate: true })
              }
              onClose={() => selectSection("role-library")}
            />
          )}
          {center === "workflows" && (
            <WorkflowManager
              bots={bots}
              draftId={overlay?.kind === "workflows" ? overlay.draftId : undefined}
            />
          )}
          {center === "skills" && (
            <SkillsPanel
              bots={bots}
              activeBotId={activeBotId}
              openChat={(bot) => {
                setOverlay(null);
                onOpenBot(bot);
              }}
            />
          )}
          {center === "templates" && (
            <BotTemplatesPanel
              onOpenBot={(bot) => {
                setOverlay(null);
                onOpenBot(bot);
              }}
            />
          )}
          {center === "role-workbench" && (
            <RoleWorkbenchPanel
              bots={bots}
              botId={specifiedBot ?? activeBotId}
              onSelectBot={(botId) => setOverlay({ kind: "role-workbench", botId })}
            />
          )}
        </CapabilityCenter>
      )}
      {overlay?.kind === "import" ? (
        <AgentImportDialog
          onClose={() => setOverlay(null)}
          onCreated={(bot) => {
            setOverlay(null);
            onOpenBot(bot);
          }}
        />
      ) : null}
      {overlay?.kind === "mcp" ? (
        <McpServersOverlay
          editServerId={overlay.serverId}
          stdioEnabled={stdioEnabled}
          onClose={() => setOverlay(null)}
        />
      ) : null}
    </>
  );
}

/** Settings, opened from the URL, and a bot's conversation with another bot. */
export function SettingsOverlays({
  rpc,
  queries,
  overlay,
  setOverlay,
  settingsSpace,
  showSettings,
  spaces,
  renameSpace,
  removeSpace,
  leftSpace,
  refreshSpaces,
  alive,
  user,
  refetchSession,
  bootstrapMe,
  setBootstrapMe,
  messagingEnabled,
  peerConversation,
  setPeerConversation,
  active,
  peerBot,
  openNewSpace,
  onOpenBot,
}: {
  rpc: ReturnType<typeof createSpaceRpc>;
  queries: SpaceQueries;
  overlay: ShellOverlay;
  setOverlay: (next: ShellOverlay) => void;
  settingsSpace: Space | null;
  showSettings: boolean;
  spaces: Space[];
  renameSpace: (spaceId: string, name: string, client: RpcClient) => Promise<void>;
  removeSpace: (spaceId: string) => Promise<void>;
  leftSpace: (spaceId: string, activeSpaceId: string) => Promise<void>;
  refreshSpaces: () => Promise<void>;
  alive: RefObject<boolean>;
  user: { name?: string | null; email?: string } | undefined;
  refetchSession: () => Promise<unknown>;
  bootstrapMe: Me | null | undefined;
  setBootstrapMe: (update: (prev: Me | null | undefined) => Me | null | undefined) => void;
  messagingEnabled: boolean;
  peerConversation: { peerBotId: string; peerBotName: string } | null;
  setPeerConversation: (peer: null) => void;
  active: Bot | undefined;
  peerBot: (botId: string) => { color: string; avatarSet?: BotAvatarSet } | undefined;
  openNewSpace: () => void;
  onOpenBot: (bot: Bot) => void;
}) {
  const voiceStatusKey = queries.voice.status.queryKey();
  return (
    <>
      {overlay?.kind === "settings" && showSettings ? (
        <SettingsOverlay
          shellRpc={rpc}
          space={settingsSpace}
          spaces={spaces}
          onRenameSpace={renameSpace}
          onDeleteSpace={async (spaceId) => {
            await removeSpace(spaceId);
            if (alive.current) setOverlay(null);
          }}
          onLeftSpace={(spaceId, activeSpaceId) => {
            setOverlay(null);
            void leftSpace(spaceId, activeSpaceId);
          }}
          onOpenSpace={(spaceId) => setOverlay({ ...overlay, section: "space", spaceId })}
          onNewSpace={() => {
            setOverlay(null);
            openNewSpace();
          }}
          name={user?.name ?? ""}
          onNameSaved={async () => {
            await refetchSession();
          }}
          email={user?.email}
          section={overlay.section}
          onSectionChange={(section) => setOverlay({ ...overlay, section })}
          billingEnabled={bootstrapMe?.billingEnabled === true}
          sandboxProvider={bootstrapMe?.sandboxProvider}
          computerSettingsEnabled={bootstrapMe?.computerSettingsEnabled === true}
          onSandboxProviderChange={(sandboxProvider) =>
            setBootstrapMe((prev) => (prev ? { ...prev, sandboxProvider } : prev))
          }
          messagingEnabled={messagingEnabled}
          paymentWalletProvider={bootstrapMe?.paymentWalletProvider ?? null}
          timezone={bootstrapMe?.timezone ?? null}
          onTimezoneChange={async (timezone, client) => {
            const nextMe = await client.preferences.update({ timezone });
            setBootstrapMe((prev) => (prev ? { ...prev, timezone: nextMe.timezone } : nextMe));
          }}
          botAvatarSet={bootstrapMe?.botAvatarSet}
          onBotAvatarSetChange={async (botAvatarSet) => {
            const nextMe = await rpc.preferences.update({ botAvatarSet });
            setBootstrapMe((prev) =>
              prev ? { ...prev, botAvatarSet: nextMe.botAvatarSet } : nextMe,
            );
            // Unpinned bots were restyled with it. The save already succeeded, so a failed
            // refresh only waits for the roster's next re-read.
            void refreshSpaces().catch(() => undefined);
          }}
          onAccountImported={refreshSpaces}
          onImportAgent={() => setOverlay({ kind: "import" })}
          onOpenBot={onOpenBot}
          onVoiceStatusMaybeChanged={async () => {
            invalidateVoiceConsent();
            try {
              queryClient.setQueryData(voiceStatusKey, await rpc.voice.status());
            } catch {
              // Prefer reopening Voice settings over starting a call with stale readiness.
              void queryClient.resetQueries({ queryKey: voiceStatusKey });
            }
          }}
          onClose={() => setOverlay(null)}
        />
      ) : null}
      {peerConversation && active ? (
        <PeerMessagesOverlay
          botId={active.id}
          botName={active.name}
          botColor={active.color}
          botAvatarSet={active.avatarSet}
          peerBotId={peerConversation.peerBotId}
          peerBotName={peerConversation.peerBotName}
          peerBotColor={peerBot(peerConversation.peerBotId)?.color ?? FALLBACK_BOT_COLOR}
          peerBotAvatarSet={peerBot(peerConversation.peerBotId)?.avatarSet}
          onClose={() => setPeerConversation(null)}
        />
      ) : null}
    </>
  );
}
