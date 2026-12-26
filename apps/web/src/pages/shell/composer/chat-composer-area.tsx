import { Trans, useLingui } from "@lingui/react/macro";
import type {
  AgentSkillCatalogEntry,
  Bot,
  Group,
  ThreadMessage,
  ThreadSnapshot,
} from "@rakazo/contracts";
import { messageAuthorName } from "@rakazo/core";
import { toast } from "@rakazo/ui-web";
import { useIsMutating } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { memo, useCallback, useMemo } from "react";
import { Notice } from "../../../components/Notice";
import { usePreviewTarget } from "../../../components/rich-preview/preview-ai";
import { composerDraftKey } from "../../../lib/composer/composer-draft";
import { enterpriseUI } from "../../../lib/enterprise";
import type { ArtifactTarget } from "../../../lib/pages/artifact-open";
import { useEnterpriseAdmin } from "../../../shell-v3/enterprise-access";
import { EnterpriseModelPicker } from "../chat/EnterpriseModelPicker";
import type { Panel } from "../right-panel-state";
import type { SettingsSection } from "../shell-overlay-url";
import { Composer } from "./composer";
import { ComposerHarnessPicker } from "./composer-harness-picker";
import { ComposerModelPicker } from "./composer-model-picker";
import type { useComposerActions } from "./use-composer-actions";

type ComposerProps = ComponentProps<typeof Composer>;

/** The open chat's composer, under the transcript, with the teaching notice above it. */
export const ChatComposerArea = memo(function ChatComposerArea({
  composer,
  inGroup,
  groupId,
  active,
  activeGroup,
  activeSnapshot,
  draftThreadId,
  meId,
  memberName,
  recordingSkill,
  running,
  enterToSend,
  sendColors,
  allowModelPicker = true,
  allowWorkbenchModes,
  modelPicker,
  onBotSaved,
  phoneCallsEnabled,
  dictationTranscribe,
  talkUnavailableReason,
  artifactTarget,
  mentionTargets,
  onMailMention,
  agentSkills,
  onSlashOpen,
  openSettings,
  openChatSettings,
  setPanel,
  setModelFocusRequest,
}: {
  composer: ReturnType<typeof useComposerActions>;
  inGroup: boolean;
  groupId: string | undefined;
  active: Bot | undefined;
  activeGroup: Group | undefined;
  activeSnapshot: ThreadSnapshot | null;
  draftThreadId?: string;
  meId: string | undefined;
  memberName: (botId: string | undefined) => string | undefined;
  recordingSkill: boolean;
  running: boolean;
  enterToSend: boolean;
  sendColors: ComposerProps["sendColors"];
  /** False for public service Bots and shared project space Bots. */
  allowModelPicker?: boolean;
  /** False for public service Bots and shared project space Bots. */
  allowWorkbenchModes?: boolean;
  /** The model picker's keyboard state, or null when the composer shows no model. */
  modelPicker: Omit<
    ComponentProps<typeof ComposerModelPicker>,
    "bot" | "disabled" | "onSaved" | "onConnect"
  > | null;
  onBotSaved: (bot: Bot) => void;
  phoneCallsEnabled: boolean;
  dictationTranscribe: boolean | undefined;
  talkUnavailableReason?: string;
  artifactTarget: ArtifactTarget;
  mentionTargets: ComposerProps["mentionTargets"];
  onMailMention?: ComposerProps["onMailMention"];
  agentSkills: AgentSkillCatalogEntry[];
  onSlashOpen: () => void;
  openSettings: (section: SettingsSection) => void;
  openChatSettings: (kind: "bot" | "group", id: string) => void;
  setPanel: (panel: Panel) => void;
  setModelFocusRequest: (request: number) => void;
}) {
  const { t } = useLingui();
  const enterprise = enterpriseUI();
  const admin = useEnterpriseAdmin(meId ?? null);
  const switching = useIsMutating({ mutationKey: ["save-bot-model", active?.id] }) > 0;
  const explain = useCallback(
    () => toast.info("请联系企业管理员在「管理 → 智能权限」中核查模型配置。"),
    [],
  );
  usePreviewTarget(
    meId,
    active?.spaceId,
    !inGroup && !recordingSkill && !composer.sending && !switching ? active?.id : undefined,
    active?.name,
    (file) => composer.onAttachmentPick([file]),
  );
  const authorOf = useCallback(
    (message: ThreadMessage) =>
      messageAuthorName(message, meId, (botId) => memberName(botId) ?? active?.name, {
        you: t`You`,
        bot: t`Bot`,
      }),
    [active?.name, meId, memberName, t],
  );
  const quoteActions = useMemo(
    () => ({
      authorOf,
      remove: composer.removeQuote,
      comment: composer.setQuoteComment,
    }),
    [authorOf, composer.removeQuote, composer.setQuoteComment],
  );
  const handleOpenModels = useCallback(() => {
    if (enterprise) return explain();
    // A group's failed run belongs to one member; change that bot's model.
    const failedBotId = inGroup && composer.displayedRunError ? activeSnapshot?.run?.botId : null;
    if (active && !inGroup) {
      setPanel("settings");
      setModelFocusRequest(Date.now());
    } else if (failedBotId) {
      openChatSettings("bot", failedBotId);
      setModelFocusRequest(Date.now());
    } else openSettings("models");
  }, [
    active,
    activeSnapshot?.run?.botId,
    composer.displayedRunError,
    enterprise,
    explain,
    inGroup,
    openChatSettings,
    openSettings,
    setModelFocusRequest,
    setPanel,
  ]);
  const handleOpenConnections = useCallback(() => {
    if (enterprise) explain();
    else openSettings("models");
  }, [enterprise, explain, openSettings]);
  const handleSlashAction = useCallback(
    (action: "chat-settings" | "settings-general" | "settings-usage") => {
      if (action === "chat-settings") {
        setPanel(inGroup ? "group-settings" : "settings");
        return;
      }
      if (action === "settings-general") {
        openSettings("general");
        return;
      }
      if (action === "settings-usage") {
        openSettings("usage");
      }
    },
    [inGroup, openSettings, setPanel],
  );
  const modelPickerNode = useMemo(
    () =>
      !allowModelPicker ? undefined : enterprise && admin && active && !inGroup ? (
        <EnterpriseModelPicker
          disabled={recordingSkill || composer.sending}
          key={active.id}
          bot={active.id}
        />
      ) : !enterprise && modelPicker && active && !inGroup ? (
        <ComposerModelPicker
          bot={active}
          disabled={recordingSkill}
          {...modelPicker}
          onConnect={() => openSettings("models")}
          onSaved={onBotSaved}
        />
      ) : undefined,
    [
      active,
      admin,
      allowModelPicker,
      composer.sending,
      enterprise,
      inGroup,
      modelPicker,
      onBotSaved,
      openSettings,
      recordingSkill,
    ],
  );
  const harnessPickerNode = useMemo(
    () =>
      active && !inGroup && meId ? (
        <ComposerHarnessPicker
          uid={meId}
          botId={active.id}
          spaceId={active.spaceId}
          disabled={recordingSkill || composer.sending || switching}
        />
      ) : undefined,
    [active?.id, active?.spaceId, composer.sending, inGroup, meId, recordingSkill, switching],
  );
  if (!active && !activeGroup) return null;
  const { replyTarget } = composer;
  const replyTargetName = replyTarget ? authorOf(replyTarget) : undefined;
  const topicThreadId =
    draftThreadId ??
    (!inGroup && activeSnapshot?.threadId && activeSnapshot.threadId !== active?.threadId
      ? activeSnapshot.threadId
      : undefined);
  const chatKey = inGroup
    ? `group:${groupId}`
    : composerDraftKey({ botId: active?.id ?? "", threadId: topicThreadId });
  return (
    // Let messages continue behind the composer's rounded top corners.
    <div className="@container/reply pointer-events-none relative z-30 -mt-7 shrink-0 [&_[data-testid=composer-bar]]:rounded-2xl [&_[data-testid=composer-bar]]:border-input [&_[data-testid=composer-bar]]:bg-card [&_[data-testid=composer-bar]]:shadow-md [&_[data-testid=composer-bar]:focus-within]:border-tone-jade/55 [&_[data-testid=composer-bar]:focus-within]:ring-2 [&_[data-testid=composer-bar]:focus-within]:ring-tone-jade/15">
      {recordingSkill ? (
        <Notice
          tone="warning"
          className="pointer-events-auto mx-5 mb-2 max-h-[10dvh] overflow-y-auto"
        >
          <Trans>Teaching in progress. Stop teaching before sending a new message.</Trans>
        </Notice>
      ) : null}
      <Composer
        key={chatKey}
        draftKey={chatKey}
        enterToSend={enterToSend}
        sendColors={enterprise ? undefined : sendColors}
        allowWorkbenchModes={allowWorkbenchModes}
        modelPicker={modelPickerNode}
        harnessPicker={harnessPickerNode}
        activeName={inGroup ? (activeGroup?.name ?? activeSnapshot?.groupName) : active?.name}
        running={running}
        disabled={recordingSkill || switching}
        pendingAttachments={composer.activePendingAttachments}
        attachmentNotice={composer.attachmentNotice}
        sendError={composer.sendError}
        imageConfirmation={composer.imageConfirmation}
        onDraftEdited={composer.clearImageConfirmation}
        onOpenModels={handleOpenModels}
        onOpenConnections={handleOpenConnections}
        runError={composer.displayedRunError}
        runErrorId={composer.displayedRunErrorId}
        onRunErrorPresented={composer.handleRunErrorPresented}
        onDismissError={composer.dismissComposerError}
        onRetryRun={composer.retryRun}
        sending={composer.sending}
        fileInputRef={composer.fileInputRef}
        onAttachmentPick={composer.onAttachmentPick}
        onRemoveAttachment={composer.removeAttachment}
        onSend={composer.sendMessage}
        onStop={composer.stopRun}
        phoneCallsEnabled={phoneCallsEnabled}
        dictationTranscribe={dictationTranscribe}
        talkUnavailableReason={talkUnavailableReason}
        artifactTarget={artifactTarget}
        replyTarget={replyTarget}
        replyQuotes={composer.replyQuotes}
        quoteActions={quoteActions}
        replyTargetName={replyTargetName}
        onClearReply={composer.clearReply}
        mentionTargets={mentionTargets}
        onMailMention={onMailMention}
        agentSkills={agentSkills}
        onSlashOpen={onSlashOpen}
        onSlashAction={handleSlashAction}
      />
    </div>
  );
});
