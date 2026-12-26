import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { MessageBlock } from "@rakazo/contracts";
import { APP_USAGE_TODAY, disabledBuiltinToolSet } from "@rakazo/contracts";
import * as core from "@rakazo/core";
import * as db from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { createApprovedEffectReplayQueue } from "../../approvals/approval-effect.js";
import { appendOutsideText, taskPromptIsOutside } from "../../approvals/review-target-sources.js";
import { loadGroupContext } from "../../bots/group-handoff.js";
import { USER_CLOUD_AGENT_KEY_PREFIX } from "../../cloud-agents/cloud-agent-factory.js";
import { diskNoteInstruction, recordComputerDisk } from "../../computers/computer-disk.js";
import { scheduleComputerSleep } from "../../computers/computer-idle.js";
import {
  provisionComputer,
  screenLeaseIdForRun,
  waitForRunComputerLease,
} from "../../computers/computer-lifecycle.js";
import { computerForTurn } from "../../computers/computer-model-settings.js";
import { checkpointRunComputerWorkspace } from "../../computers/computer-workspace.js";
import { sandboxKindCapabilities } from "../../computers/sandbox/sandbox-kind-capabilities.js";
import { teamWorkspaceInstruction } from "../../computers/screens/computer-support.prompt.js";
import { grantedPhones } from "../../devices/registry/paired-phones.js";
import { PHONE_APP_USAGE_TOOL } from "../../devices/tools/phone-app-usage.tool-definition.js";
import { isLocalBrowserTriggerAllowed } from "../../local-browser/local-browser-tools.js";
import { isComfyGatewayConfigured } from "../../media/comfy-gateway-client.js";
import { resolveAuthorizedComfyTools } from "../../media/comfy-skill-tools.js";
import type { RunMediaSources } from "../../media/media-sources.js";
import { approvedModelCreditOffering } from "../../model-credits/offerings.js";
import { resolveDeploymentModel } from "../../models/deployment-model.js";
import {
  memberHoldsUnspentCreditGrant,
  ORGANIZATION_MODEL_CONNECTION_PREFIX,
  selectConfiguredModel,
} from "../../models/model-roles.js";
import {
  PINNED_PROVIDER_NOT_CONNECTED,
  pinnedModelCredentialError,
} from "../../models/model-selection.js";
import { modelAcceptsImageInput, nativeVision } from "../../models/model-vision.js";
import { namedDelegatedSkills } from "../../models/torchling-router/delegated-skill.js";
import { enterpriseScreenForRun } from "../../models/torchling-router/role-model.js";
import { roleTurnMain } from "../../models/torchling-router/route.js";
import { paymentWalletConnected } from "../../payments/payment-wallets.js";
import { backOffRoutineAfterAccountError } from "../../routines/routine-backoff.js";
import { pauseRoutineAfterRepeatedFailures } from "../../routines/routine-failure-pause.js";
import { ROUTINE_MCP_EVENT_NOTE_START } from "../../routines/routine-watch.prompt.js";
import { filterStrategicInitiativeTools } from "../../routines/strategic-initiative.js";
import { isPersonalVaultScope } from "../../secrets/vault/vault-access.js";
import { attachmentText } from "../../storage/attachment-text.js";
import * as threadFiles from "../../storage/thread-artifacts.js";
import {
  currentTurnFilesInstruction,
  recentThreadFilesInstruction,
} from "../../storage/thread-artifacts.prompt.js";
import { backgroundHelpersAllowed } from "../../tasks/background-helpers.js";
import { TASK_CATALOG_GUIDANCE } from "../../tasks/task-catalog.prompt.js";
import { agentConnectionTools, builtinAgentTools } from "../../tools/builtin.tool-definition.js";
import type { RunExecutorServices, RunHold } from "../lifecycle/run-attempt.js";
import { APPROVED_EFFECT_REPLAY_ORDER } from "../lifecycle/run-effects.js";
import { createRunWorkspaceCheckpoint, failRunBeforeTurn } from "../lifecycle/run-lifecycle.js";
import * as selection from "../tools/run-tool-selection.js";
import { historyMyChatsAllowed } from "../tools/run-tools-memory.js";
import type { UserComputerState } from "../tools/run-tools-user-computer.js";
import {
  hasScreenControl,
  USER_COMPUTER_SHELL_TOOL,
  userComputerOwner,
} from "../tools/run-tools-user-computer.js";
import {
  modelCreditBillingEnabled,
  resolvedModelRunFields,
  runtimeFallbackModel,
} from "../turn/run-model.js";
import { runModelBackups, startRunModel } from "../turn/run-model-start.js";
import { RECENT_TURN_IMAGE_TURNS } from "../turn/run-turn-images.js";
import { refreshTakeoverContinuePlan } from "../turn/takeover-resume.js";
import { historyReplaysOutsideContent, historyToolResults } from "../turn/tool-step-calls.js";
import type { ThreadHistory, TurnContext } from "./run-assembly-history.js";
import type { ConnectedRun, RunRecords, SavedTurn } from "./run-assembly-records.js";
import { lazyRunComputer } from "./run-computer.js";
import * as guide from "./run-instructions.prompt.js";
import { runReplyMode } from "./run-replies.prompt.js";
import { createRunTrustLoaders, priorOutsideRead } from "./run-trust.js";

/** Undefined when the run cannot start its model: it was failed instead of starting a turn. */
export async function startTurnModel(
  hold: RunHold,
  parts: { saved: SavedTurn; records: RunRecords },
) {
  const { deps, run, runId, workerId, fence, attempt, secrets: runSecrets } = hold;
  const { pinnedComputerFailure, pinnedComputerModels } = parts.saved;
  const { bot, main, modelChoice, overrideCredential, settings } = parts.records;
  const org = db.companyWorkspaceOrg();
  const runDeployment = !org && deps.deploymentModelConfigured ? resolveDeploymentModel() : null;
  const defaults = {
    settings,
    deployment: runDeployment,
    unspentCreditGrant:
      !org &&
      (await modelCreditBillingEnabled(deps)) &&
      (await memberHoldsUnspentCreditGrant(deps.prisma, run)),
  };
  const runtimeFallback = org ? null : runtimeFallbackModel(deps.runtime);
  const pinError =
    !org &&
    !pinnedComputerModels &&
    run.modelPinned &&
    !(
      (await modelCreditBillingEnabled(deps)) &&
      (modelChoice.modelProvider === runDeployment?.provider ||
        (modelChoice.modelProvider &&
          modelChoice.modelId &&
          approvedModelCreditOffering(modelChoice.modelProvider, modelChoice.modelId)))
    )
      ? pinnedModelCredentialError(modelChoice, overrideCredential)
      : undefined;
  const selected = pinnedComputerModels
    ? {
        provider: pinnedComputerModels.main.provider,
        id: pinnedComputerModels.main.id,
        thinkingLevel: pinnedComputerModels.main.thinkingLevel,
        credential: null,
        connectionId: pinnedComputerModels.main.connectionId,
      }
    : selectConfiguredModel({
        override: org ? null : modelChoice,
        overrideCredential: org ? null : overrideCredential,
        main:
          org && main && !run.modelPinned && !main.manualChatSelection
            ? ((await roleTurnMain(deps, run)) ?? main)
            : main,
        hostedProvider:
          !org && (await modelCreditBillingEnabled(deps))
            ? resolveDeploymentModel().provider
            : undefined,
        defaults,
      });
  const selectedProvider = selected.provider ?? runtimeFallback?.provider;
  const selectedModelId = selected.id ?? runtimeFallback?.id;
  // A missing or refused connection of the user's own fails every scheduled run alike.
  const failRunBeforeModel = async (message: string, accountFailure = false) => {
    const failed = await failRunBeforeTurn(
      deps,
      run,
      bot.name,
      { attemptId: attempt.id, workerId, fence },
      message,
    );
    if (failed && run.trigger === "routine" && run.routineId) {
      const ref = { routineId: run.routineId, userId: run.userId };
      if (accountFailure) await backOffRoutineAfterAccountError(deps, ref);
      // The model setup the user chose cannot start, which only they can change.
      await pauseRoutineAfterRepeatedFailures(deps, {
        ...ref,
        spaceId: run.spaceId,
        botId: run.botId,
      });
    }
  };
  if (pinnedComputerFailure) {
    await failRunBeforeModel(pinnedComputerFailure, true);
    return;
  }
  if (org && !selected.connectionId?.startsWith(ORGANIZATION_MODEL_CONNECTION_PREFIX)) {
    await failRunBeforeModel("企业模型未授权或已停用，请联系管理员检查管理 → 智能权限");
    return;
  }
  if (pinError) {
    await failRunBeforeModel(pinError, pinError === PINNED_PROVIDER_NOT_CONNECTED);
    return;
  }
  if (
    !pinnedComputerModels &&
    run.modelPinned &&
    (selected.provider !== modelChoice.modelProvider || selected.id !== modelChoice.modelId)
  ) {
    await failRunBeforeModel(PINNED_PROVIDER_NOT_CONNECTED, true);
    return;
  }
  const scripted = deps.runtime.describe().capabilities.scripted;
  const registerRunSecrets = (values: string[]) => runSecrets.push(...values);
  const backups = runModelBackups(
    deps,
    run,
    defaults,
    scripted,
    registerRunSecrets,
    Boolean(db.companyWorkspaceOrg()) ||
      (pinnedComputerModels?.main.connectionId ?? selected.connectionId)?.startsWith(
        ORGANIZATION_MODEL_CONNECTION_PREFIX,
      ),
  );
  const started = await startRunModel(
    deps,
    run,
    {
      provider: selectedProvider,
      id: selectedModelId,
      credential: selected.credential,
      connectionId: selected.connectionId,
      adminSettings: settings,
      thinkingLevel: selected.thinkingLevel,
    },
    pinnedComputerModels?.main,
    backups,
    registerRunSecrets,
  );
  if (started.failure) {
    await failRunBeforeModel(started.failure.message, started.failure.accountFailure);
    return;
  }
  const {
    provider: runModelProvider,
    id: runModelId,
    credential,
    thinkingLevel,
    resolved,
  } = started.start;
  if (nativeVision(runModelProvider, runModelId)) resolved.acceptsImages = true;
  runSecrets.push(...resolved.redact);
  // An unpinned run records its model for billing without pinning the next turn.
  if (!run.modelPinned) {
    await deps.prisma.run.updateMany({
      where: { id: runId, status: "running", leaseOwner: workerId, leaseFence: fence },
      data: { modelProvider: runModelProvider, modelId: runModelId },
    });
  }
  return { scripted, backups, runModelProvider, runModelId, credential, thinkingLevel, resolved };
}

export type StartedTurnModel = NonNullable<Awaited<ReturnType<typeof startTurnModel>>>;

export async function prepareRunComputer(
  hold: RunHold,
  parts: {
    records: RunRecords;
    connected: ConnectedRun;
    turnContext: TurnContext;
    model: StartedTurnModel;
  },
) {
  const { deps, run, runId, computerUse } = hold;
  const { bot } = parts.records;
  const { context, runAbortController } = parts.connected;
  const { currentTurnMessage, history, historyMessages, turnBlocks } = parts.turnContext;
  const { resolved, runModelId, runModelProvider } = parts.model;
  let storedComputer = bot.computer;
  if (
    db.companyWorkspaceOrg() &&
    run.userId === bot.userId &&
    typeof deps.prisma.spaceSettingOverride?.findUnique === "function"
  ) {
    const managed = await db.managedDesktop(deps.prisma, run, bot.id);
    if (managed?.enabled) {
      storedComputer =
        (await db.resolveManagedDesktopComputer(deps.prisma, run, bot.id, bot.computer)) ??
        bot.computer;
    }
  }
  if (!storedComputer) throw new Error("Bot has no computer");
  const computerMode = db.parseComputerMode(storedComputer.scope);
  const artifacts = deps.artifacts;
  const recentFilesInput = {
    context,
    computerMode,
    skipMessageId: currentTurnMessage?.id,
    maxTurns: RECENT_TURN_IMAGE_TURNS,
  };
  // Files from earlier messages that history tools surfaced this run.
  const earlierFiles = threadFiles.createEarlierFileQueue();
  const runComputer = lazyRunComputer(
    async () => {
      if (!hold.computerLease) {
        hold.computerLease = await waitForRunComputerLease(
          deps.prisma,
          {
            computerId: storedComputer.id,
            botId: bot.id,
            runId,
            workerId: hold.workerId,
            runFence: hold.fence,
          },
          context.signal,
          deps.realtime,
        );
        context.screenLeaseId = screenLeaseIdForRun(hold.computerLease, runId, hold.fence);
      }
      getLogger().info("computer.requested");
      const computer = await provisionComputer(deps, storedComputer.id, context, "bot");
      earlierFiles.computerStarted();
      computerUse.screenRelease = { computer, context, keepWarm: false };
      recordComputerDisk(deps, storedComputer.id, computer, context);
      scheduleComputerSleep(deps.jobs, storedComputer.id);
      // Copy earlier files lazily and idempotently. Each copy handles its own failure.
      if (artifacts) {
        await threadFiles.materializeRecentThreadFiles(
          { ...deps, artifacts },
          history,
          historyMessages,
          {
            ...recentFilesInput,
            computer: async () => computer,
          },
        );
      }
      return computer;
    },
    () => runAbortController?.abort(),
  );
  const computerKind =
    (await deps.sandbox.provisionKind?.(storedComputer.homeKey)) ?? storedComputer.kind;
  const workspaceCheckpoint = createRunWorkspaceCheckpoint(
    async () => {
      if (!runComputer.ready) return;
      await checkpointRunComputerWorkspace(deps, storedComputer, runComputer.ready, context);
    },
    { id: storedComputer.id, kind: computerKind },
    context.signal,
  );
  const pendingTurnFiles: MessageBlock[][] = [turnBlocks ?? []];
  let copyingTurnFiles = Promise.resolve();
  // Serialize copies before each tool, including attachments received while a boot is in flight.
  const getRunComputer = async (reason: "tool" | "takeover" | "script", tool?: string) => {
    if (computerUse.reason === "none") {
      computerUse.reason = reason;
      computerUse.tool = tool && selection.BUILTIN_AGENT_TOOL_NAMES.has(tool) ? tool : undefined;
    }
    return getLogger().withContext(
      {
        reason: computerUse.reason,
        tool: computerUse.tool,
        trigger: run.trigger,
        "run.id": runId,
        "computer.id": storedComputer.id,
      },
      async () => {
        const computer = await runComputer.get();
        copyingTurnFiles = copyingTurnFiles
          .catch(() => getLogger().warn("computer.previous_transfer_failed"))
          .then(async () => {
            while (artifacts && pendingTurnFiles.length) {
              const files = await threadFiles.materializeCurrentTurnFiles(
                { ...deps, artifacts },
                pendingTurnFiles[0],
                {
                  context,
                  computer: async () => computer,
                  computerMode,
                  markWorkspaceDirty: workspaceCheckpoint.markDirty,
                },
              );
              workspaceCheckpoint.markFiles(files);
              pendingTurnFiles.shift();
            }
            const earlier = earlierFiles.take();
            if (artifacts && earlier.length) {
              earlierFiles.copiedTo(
                earlier,
                // Saved with the run's checkpoint, so a resumed attempt still has them.
                await threadFiles.materializeEarlierFiles({ ...deps, artifacts }, earlier, {
                  context,
                  computer: async () => computer,
                  computerMode,
                  markWorkspaceDirty: workspaceCheckpoint.markDirty,
                }),
              );
            }
          });
        await copyingTurnFiles;
        return computer;
      },
    );
  };
  let currentTurnFiles: Awaited<ReturnType<typeof threadFiles.listCurrentTurnFiles>> = [];
  let recentThreadFiles: Awaited<ReturnType<typeof threadFiles.listRecentThreadFiles>> = [];
  try {
    if (artifacts) {
      currentTurnFiles = await threadFiles.listCurrentTurnFiles(deps, turnBlocks, context);
      recentThreadFiles = await threadFiles.listRecentThreadFiles(
        deps,
        history,
        historyMessages,
        recentFilesInput,
      );
    }
  } catch (error) {
    await workspaceCheckpoint
      .flush()
      .catch(() => getLogger().warn("computer.checkpoint_flush_failed"));
    throw error;
  }
  const fileText = await attachmentText(
    deps,
    { ...context, threadId: run.threadId, messageId: currentTurnMessage?.id },
    turnBlocks,
  );
  const attachedFilesPrompt = [
    fileText,
    currentTurnFilesInstruction(currentTurnFiles),
    recentThreadFilesInstruction(recentThreadFiles),
  ]
    .filter(Boolean)
    .join("\n\n");
  const eligible =
    !sandboxKindCapabilities(computerKind).runsOnUserMachine &&
    deps.sandbox.describe().capabilities.graphical;
  const enterprise = db.companyWorkspaceOrg();
  const screen =
    enterprise && eligible && !parts.model.scripted
      ? await enterpriseScreenForRun(
          deps,
          run,
          { provider: runModelProvider, id: runModelId, ...resolvedModelRunFields(resolved) },
          (values) => hold.secrets.push(...values),
        )
      : undefined;
  const graphical = eligible && (!enterprise || screen?.graphical === true);
  const modelSeesImages =
    (!enterprise || resolved.acceptsImages !== false) &&
    modelAcceptsImageInput(runModelProvider, runModelId, resolved.acceptsImages);
  return {
    storedComputer,
    computerMode,
    earlierFiles,
    runComputer,
    computerKind,
    workspaceCheckpoint,
    pendingTurnFiles,
    getRunComputer,
    currentTurnFiles,
    attachedFilesPrompt,
    screen,
    graphical,
    modelSeesImages,
  };
}

export type PreparedRunComputer = Awaited<ReturnType<typeof prepareRunComputer>>;

export async function resolveRunCapabilities(
  services: RunExecutorServices,
  hold: RunHold,
  parts: {
    saved: SavedTurn;
    records: RunRecords;
    connected: ConnectedRun;
    thread: ThreadHistory;
    model: StartedTurnModel;
    computer: PreparedRunComputer;
  },
) {
  const { browser } = services;
  const { deps, run, runId } = hold;
  const { checkpointModelResolver, pinnedComputerModels, storedTurnCheckpoint } = parts.saved;
  const { bot, messagingChannelRun, nonOwnerChatRun, conversationRun, conversationThread, origin } =
    parts.records;
  const { cloudAgentPromise } = parts.connected;
  const { people } = parts.thread;
  const { credential, resolved, runModelId, runModelProvider, thinkingLevel } = parts.model;
  const { screen, modelSeesImages } = parts.computer;
  const graphical =
    parts.computer.graphical && (!screen || !storedTurnCheckpoint || !!pinnedComputerModels);
  const groupContext = conversationThread.groupId
    ? await loadGroupContext(
        deps.prisma,
        conversationThread.groupId,
        { id: bot.id, name: bot.name },
        Boolean(people),
      )
    : undefined;
  const hasMessagingIdentity = deps.messaging ? await deps.messaging.hasIdentity(bot.id) : false;
  const paymentWallet = deps.paymentWallet;
  const paymentWalletEnabled = paymentWallet
    ? await paymentWalletConnected(
        {
          prisma: deps.prisma,
          secretStore: deps.secretStore,
          jobs: deps.jobs,
          paymentWallet,
        },
        run.userId,
      )
    : false;
  // Only a turn in the app can carry a request to connect one.
  const chatApps =
    ["user", "follow_up"].includes(conversationRun.trigger) &&
    !messagingChannelRun &&
    !nonOwnerChatRun
      ? [...new Set(deps.messaging?.chatApps?.() ?? [])]
      : [];
  const messagingContext =
    [
      hasMessagingIdentity ? core.messagingDmSurfaceNote() : null,
      chatApps.length > 0
        ? core.chatAppConnectNote(chatApps, !bot.disabledBuiltinTools?.includes("connect_app"))
        : null,
      messagingChannelRun
        ? core.messagingChannelPrivacyBlock()
        : nonOwnerChatRun
          ? core.nonOwnerChatPrivacyBlock()
          : null,
    ]
      .filter(Boolean)
      .join("\n\n") || undefined;
  if (hold.takeover.heldForTakeover) {
    const held = await deps.prisma.run.findUnique({
      where: { id: runId },
      select: { status: true, checkpoint: true },
    });
    if (held) {
      hold.takeover = refreshTakeoverContinuePlan(hold.takeover, held);
    }
  }
  const { heldForTakeover } = hold.takeover;
  const mainRunModel: AgentRunRequest["model"] = pinnedComputerModels?.main ?? {
    provider: runModelProvider,
    id: runModelId,
    ...(credential ? { connectionId: credential.id } : {}),
    ...resolvedModelRunFields(resolved, thinkingLevel),
  };
  const computerModel = await computerForTurn(hold, parts.saved, mainRunModel, graphical, screen);
  const sourceMessage =
    (run.trigger === "user" || run.trigger === "follow_up") && run.sourceMessageId
      ? await deps.prisma.message.findUnique({
          where: { id: run.sourceMessageId },
          select: {
            id: true,
            clientNonce: true,
            seq: true,
            role: true,
            blocks: true,
            threadId: true,
          },
        })
      : null;
  // Calls carry no schema flag: the sending client encodes them in the clientNonce.
  const sourceClientNonce = core.isAppConnectionFollowUp(run)
    ? null
    : (sourceMessage?.clientNonce ?? null);
  // A follow-up can be queued by a bot (group handoffs); only the user's own counts.
  const ownerStartedRun = core.isOwnerStartedRun(
    conversationRun.trigger,
    (origin?.sourceMessage ?? sourceMessage)?.role === "user",
    nonOwnerChatRun,
  );
  // A hang-up run has no source message: its own nonce carries the call it closes.
  const callEndRun = run.trigger === "call_end";
  const callClientNonceForRun = callEndRun ? run.clientNonce : sourceClientNonce;
  const voiceCall = callEndRun || core.isCallClientNonce(sourceClientNonce);
  const acceptsImages =
    deps.runtime.describe().capabilities.scripted ||
    modelSeesImages ||
    Boolean(computerModel || checkpointModelResolver);
  const graphicalToolsAllowed = graphical && acceptsImages && !heldForTakeover;
  const pageBrowserAllowed = graphical && browser.describe().capabilities.page && !heldForTakeover;
  const disabledBuiltinTools = disabledBuiltinToolSet(bot.disabledBuiltinTools);
  const replyMode = runReplyMode(run.trigger, bot.replyMode, disabledBuiltinTools);
  const emailName = deps.inboundEmailDomain
    ? await deps.prisma.botEmailAddress.findUnique({
        where: { botId: bot.id },
        select: { name: true },
      })
    : null;
  const botEmail = emailName ? `${emailName.name}@${deps.inboundEmailDomain}` : null;
  // Inbox access requires an owner run outside groups and channels.
  const emailInbox =
    Boolean(botEmail) &&
    run.userId === bot.userId &&
    run.trigger !== "bot_message" &&
    !conversationThread.groupId &&
    !nonOwnerChatRun;
  const userComputerOwnerId = userComputerOwner({
    trigger: conversationRun.trigger,
    sourceRole: (origin?.sourceMessage ?? sourceMessage)?.role,
    messagingChannelRun: nonOwnerChatRun,
    runUserId: run.userId,
    botUserId: bot.userId,
    ownerComputerRoutine: parts.records.ownerComputerRoutine,
  });
  let userComputer: UserComputerState;
  let userComputerShell = false;
  let userComputerScreen = false;
  let userComputerConnected: boolean | undefined;
  if (
    userComputerOwnerId &&
    deps.userDevices &&
    !disabledBuiltinTools.has(USER_COMPUTER_SHELL_TOOL)
  ) {
    // Paired devices keep cached prompts stable. Each tool call rechecks availability.
    const computers = await bestEffort(
      "list the user's paired computers",
      deps.userDevices.list(userComputerOwnerId),
    );
    if (computers?.length) {
      userComputerShell = computers.some((computer) => !computer.screenOnly);
      userComputerScreen = computers.some((computer) => hasScreenControl(computer.platform));
      if (userComputerShell || userComputerScreen) {
        userComputer = "paired";
        userComputerConnected = computers.some((computer) => computer.connected);
      }
    } else if (computers) userComputer = "unpaired";
  }
  // Offered by the grant, like a paired computer: each call checks the phone again.
  const phoneAppUsage = Boolean(
    userComputerOwnerId &&
      !disabledBuiltinTools.has(PHONE_APP_USAGE_TOOL) &&
      (
        await bestEffort(
          "list the user's granted phones",
          grantedPhones(deps.prisma, userComputerOwnerId, APP_USAGE_TODAY),
        )
      )?.length,
  );
  const localBrowserEnabled = Boolean(
    deps.localBrowser &&
      isLocalBrowserTriggerAllowed({
        trigger: conversationRun.trigger,
        ownerStartedRun,
        sourceRole: (origin?.sourceMessage ?? sourceMessage)?.role,
        runUserId: run.userId,
        botUserId: bot.userId,
        groupId: conversationThread.groupId,
        externalConversationId: conversationThread.externalConversationId,
        messagingChannelRun: nonOwnerChatRun,
        ownerComputerRoutine: parts.records.ownerComputerRoutine,
      }) &&
      (await isPersonalVaultScope(deps.prisma, {
        userId: run.userId,
        spaceId: run.spaceId,
        botId: bot.id,
      })),
  );
  const cloudAgent = await cloudAgentPromise;
  // Revocation blocks new instructions, but existing owned agents still need cleanup.
  const cloudAgentCleanupEnabled = Boolean(
    !cloudAgent &&
      deps.userCloudAgents &&
      (await deps.prisma.cloudAgent
        .findFirst({
          where: {
            spaceId: run.spaceId,
            userId: run.userId,
            providerKey: { startsWith: USER_CLOUD_AGENT_KEY_PREFIX },
          },
          select: { id: true },
        })
        .catch((error: unknown) => {
          getLogger().warn("cloud_agent.cleanup_lookup_failed", { error });
          return null;
        })),
  );
  return {
    groupContext,
    hasMessagingIdentity,
    paymentWalletEnabled,
    messagingContext,
    mainRunModel,
    computerModel,
    sourceMessage,
    ownerStartedRun,
    callEndRun,
    callClientNonceForRun,
    voiceCall,
    acceptsImages,
    graphicalToolsAllowed,
    pageBrowserAllowed,
    disabledBuiltinTools,
    replyMode,
    emailName,
    botEmail,
    emailInbox,
    userComputerOwnerId,
    userComputer,
    userComputerShell,
    userComputerScreen,
    userComputerConnected,
    phoneAppUsage,
    localBrowserEnabled,
    cloudAgent,
    cloudAgentCleanupEnabled,
  };
}

export type RunCapabilities = Awaited<ReturnType<typeof resolveRunCapabilities>>;

export async function selectRunTools(
  services: RunExecutorServices,
  hold: RunHold,
  parts: {
    saved: SavedTurn;
    records: RunRecords;
    connected: ConnectedRun;
    turnContext: TurnContext;
    capabilities: RunCapabilities;
    meetingTranscriptsAvailable?: boolean;
    media: RunMediaSources;
  },
) {
  const { contextStrategy, paidServices } = services;
  const { deps, run, runId } = hold;
  const { checkpointLoadError, turnCheckpoint } = parts.saved;
  const {
    bot,
    channelId,
    conversationRun,
    nonOwnerChatRun,
    sourceBlocks,
    task,
    conversationThread,
    unknownChannelSourceId,
    ownerComputerRoutine,
  } = parts.records;
  const { connectedPlugins, semanticMemory } = parts.connected;
  const { discovered, groupReplyOptional, history, semanticMemoryEnabled } = parts.turnContext;
  const {
    cloudAgent,
    cloudAgentCleanupEnabled,
    disabledBuiltinTools,
    emailInbox,
    emailName,
    graphicalToolsAllowed,
    hasMessagingIdentity,
    ownerStartedRun,
    pageBrowserAllowed,
    paymentWalletEnabled,
    phoneAppUsage,
    localBrowserEnabled,
    sourceMessage,
    userComputerScreen,
    userComputerShell,
    voiceCall,
  } = parts.capabilities;
  const myChatsAllowed = historyMyChatsAllowed(
    conversationRun,
    parts.records.origin?.sourceMessage ?? sourceMessage,
    nonOwnerChatRun ||
      Boolean(
        channelId ||
          conversationThread.externalConversationId ||
          (sourceMessage && db.mayBeChannelMessage(sourceMessage)),
      ),
  );
  // Expose room or Space members except for routines on the owner’s computer.
  const teammateRows =
    conversationThread.groupId || ownerComputerRoutine
      ? []
      : await deps.prisma.bot.findMany({
          where: {
            spaceId: run.spaceId,
            archivedAt: null,
            id: { not: bot.id },
            threads: { some: { isHome: true } },
          },
          select: { id: true, name: true, description: true, ...db.homeThreadSelect({ id: true }) },
          orderBy: { createdAt: "asc" },
          take: guide.BOT_DIRECTORY_LIMIT,
        });
  const teammates = teammateRows.flatMap(({ id, name, description, threads }) =>
    db.homeThreadOf({ threads }) ? [{ id, name, description }] : [],
  );
  const otherGroups = await deps.prisma.chatGroup.findMany({
    where: {
      spaceId: run.spaceId,
      archivedAt: null,
      thread: { isNot: null },
      members: { some: { botId: bot.id } },
      ...(conversationThread.groupId ? { id: { not: conversationThread.groupId } } : {}),
    },
    select: { id: true },
    take: 1,
  });
  const org = db.companyWorkspaceOrg();
  const workOrderBound = await selection.hasBoundOrder(hold, parts.records, org);
  const inherited =
    org && parts.records.topicThread && sourceMessage?.threadId === run.threadId
      ? await priorOutsideRead(
          deps.prisma,
          org,
          run,
          parts.turnContext.firstReplaySeq,
          sourceMessage.seq,
          parts.records.excludedMessageIds,
        )
      : undefined;
  const replaysOutsideContent = !!inherited || historyReplaysOutsideContent(history);
  const comfyAuth =
    isComfyGatewayConfigured() &&
    deps.artifacts &&
    ownerStartedRun &&
    run.trigger === "user" &&
    !ownerComputerRoutine &&
    !conversationThread.groupId &&
    !conversationThread.externalConversationId &&
    !nonOwnerChatRun &&
    !replaysOutsideContent
      ? await resolveAuthorizedComfyTools(deps.prisma, run)
      : { generate2d: false, imageTo3d: false, bindings: {} };
  const hasThreadAttachments =
    Boolean(sourceBlocks?.some((b) => b.kind === "file")) ||
    Boolean(parts.turnContext.turnBlocks?.some((b) => b.kind === "file")) ||
    parts.turnContext.historyMessages.some((m) => m.blocks.some((b) => b.kind === "file"));
  const builtins = [
    ...(await selection.selectNativeTools(hold, parts.records, ownerStartedRun, workOrderBound)),
    ...(ownerStartedRun &&
    !ownerComputerRoutine &&
    !conversationThread.groupId &&
    !conversationThread.externalConversationId
      ? await selection.selectStorageTools(deps.prisma, run, {
          hasAttachments: hasThreadAttachments,
        })
      : []),
    ...selection
      .selectBuiltinToolsForRun({
        workOrderBound,
        phoneCallsEnabled:
          deps.phoneCallsEnabled &&
          run.userId === bot.userId &&
          !conversationThread.externalConversationId &&
          Boolean(
            org
              ? await db.companyVoiceInfo(deps.prisma, run)
              : await deps.prisma.userVoiceCredential.findFirst({
                  where: { userId: run.userId },
                  select: { id: true },
                }),
          ),
        historyRetrievalEnabled: contextStrategy !== "current" && !unknownChannelSourceId,
        historyMyChats: myChatsAllowed,
        ownPromptOnly: ownerComputerRoutine,
        meetingTranscriptsAvailable: parts.meetingTranscriptsAvailable,
        graphicalToolsAllowed,
        pageBrowserAllowed,
        groupId: conversationThread.groupId,
        trigger: run.trigger,
        semanticMemoryEnabled,
        semanticMemoryForgets: Boolean(semanticMemory?.forget),
        semanticMemoryReflects: Boolean(semanticMemory?.reflect),
        mediaImagesEnabled: Boolean(deps.artifacts && parts.media.image),
        mediaVideoEnabled: Boolean(deps.artifacts && parts.media.video),
        comfyGenerate2dEnabled: comfyAuth.generate2d,
        comfyImageTo3dEnabled: comfyAuth.imageTo3d,
        localBrowserEnabled,
        paidServicesEnabled: Boolean(paidServices),
        cloudAgentEnabled: Boolean(cloudAgent),
        cloudAgentCleanupEnabled,
        paymentWalletEnabled,
        messagingChannelRun: nonOwnerChatRun,
        voiceCall,
        // Every member already got a message that names nobody, so a handoff only repeats it.
        disabledBuiltinTools: groupReplyOptional
          ? [...(bot.disabledBuiltinTools ?? []), "handoff_to_bot"]
          : bot.disabledBuiltinTools,
        fleetManagement: bot.fleetManagement,
        hasTeammates: teammates.length > 0,
        hasGroups: otherGroups.length > 0,
        followUpFromUser: sourceMessage?.role === "user",
        userComputer: userComputerShell,
        userComputerScreen,
        phoneAppUsage,
        emailInbox,
        emailClaimable: Boolean(deps.inboundEmailDomain) && !emailName && run.userId === bot.userId,
        emailSend: Boolean(deps.email),
      })
      .filter(
        (tool) =>
          tool.name !== "run_subagent" || backgroundHelpersAllowed({ trigger: run.trigger }),
      ),
    // Only creator runs on chat-linked bots may use cross-owner agent connections.
    ...(run.userId === bot.userId &&
    !ownerComputerRoutine &&
    selection.offersAgentConnectionTools({
      hasMessagingIdentity,
      crossSpaceCommunication: bot.crossSpaceCommunication === true,
      trigger: run.trigger,
    })
      ? agentConnectionTools.filter((tool) => !disabledBuiltinTools.has(tool.name))
      : []),
  ];
  const strategicBuiltins = filterStrategicInitiativeTools(builtins, {
    trigger: run.trigger,
    clientNonce: run.clientNonce,
  });
  // Keep connector and MCP results away from owner-only computers.
  const exposedConnectorTools = ownerComputerRoutine
    ? []
    : discovered.filter(
        (tool) =>
          !selection.isNativeTool(tool.name) &&
          !builtinAgentTools.some((builtin) => builtin.name === tool.name),
      );
  const strategicConnectorTools = filterStrategicInitiativeTools(exposedConnectorTools, {
    trigger: run.trigger,
    clientNonce: run.clientNonce,
  });
  const connectorTools = new Map(strategicConnectorTools.map((tool) => [tool.name, tool] as const));
  const trustLoaders = createRunTrustLoaders(deps, {
    inheritedMail: inherited === "external_mail",
    run,
    runId,
    botId: bot.id,
    taskPrompt: task.prompt,
    ownerStartedRun,
    messagingChannelRun: nonOwnerChatRun,
    sourceMessage,
    ownerChatMessageBlocks: nonOwnerChatRun ? undefined : sourceBlocks,
    connectedPlugins,
  });
  // Outbound destinations this run may reach without asking. See outboundSiteGate and
  // connectorReadRequiresApproval; approvals from earlier attempts are read back from effects.
  const searchResultUrls = new Set<string>();
  // The task keeps the event note from when the run fired, even if the routine changes later.
  const hasMcpEventInput =
    run.trigger === "routine" && task.prompt.includes(ROUTINE_MCP_EVENT_NOTE_START);
  const initiallyTainted =
    run.trigger === core.BACKGROUND_HELPER_TRIGGER ||
    run.trigger === core.HELPER_RESULT_TRIGGER ||
    !ownerStartedRun ||
    hasMcpEventInput ||
    Boolean(turnCheckpoint) ||
    Boolean(checkpointLoadError) ||
    replaysOutsideContent;
  // What Auto Review checks a call's targets against: a run someone else started carries their
  // words in its task, and replayed history the results earlier turns read.
  const initialOutsideText = [
    ...(taskPromptIsOutside(run, ownerStartedRun) ? [task.prompt] : []),
    ...historyToolResults(history),
  ].reduce<string>(appendOutsideText, "");
  const personalChat =
    deps.projectDraftTool &&
    org &&
    ownerStartedRun &&
    run.trigger === "user" &&
    !conversationThread.groupId &&
    !conversationThread.externalConversationId
      ? (
          await deps.prisma.$queryRaw<
            { main: boolean }[]
          >`SELECT (h.main_bot=b.id) AS main FROM torchling_governance.private_skill_workspaces h
      JOIN public.bots b ON b."userId"=h.uid AND b."spaceId"=h.space AND b."archivedAt" IS NULL
      JOIN public.threads t ON t."botId"=b.id AND t."spaceId"=h.space AND t."userId"=h.uid
      JOIN public.spaces s ON s.id=h.space AND s."deletingAt" IS NULL AND s."pausedAt" IS NULL
      JOIN public.member m ON m."organizationId"=h.org AND m."userId"=h.uid
      JOIN public."user" u ON u.id=h.uid AND u."deactivatedAt" IS NULL
      WHERE h.org=${org} AND h.uid=${run.userId} AND h.space=${run.spaceId} AND b.id=${bot.id} AND t.id=${run.threadId}`
        )[0]
      : undefined;
  const assignedSkill =
    org &&
    deps.projectDraftTool &&
    run.trigger === "bot_message" &&
    !conversationThread.groupId &&
    !conversationThread.externalConversationId &&
    (await namedDelegatedSkills(deps.prisma, org, run)).length > 0;
  const tools = deps.projectDraftTool
    ? strategicBuiltins.filter(
        (tool) =>
          !tool.route &&
          (selection.isNativeTool(tool.name) ||
            selection.storageNames.has(tool.name) ||
            tool.name === "project_draft_append" ||
            (workOrderBound && tool.name === "work_request_decision") ||
            (personalChat?.main && tool.name === "message_bot") ||
            (personalChat && db.isTrainingTool(tool.name)) ||
            (assignedSkill && tool.name === "skill_read")),
      )
    : run.trigger === "created"
      ? strategicBuiltins
      : [...strategicBuiltins, ...strategicConnectorTools];
  // Reasons come from the bot's own settings, not the handoff_to_bot entry added above.
  const unavailableToolReasons = selection.unavailableBuiltinToolReasons(
    {
      groupId: conversationThread.groupId,
      trigger: run.trigger,
      disabledBuiltinTools: bot.disabledBuiltinTools,
    },
    tools,
  );
  const taskCatalogInstruction = tools.some((tool) => tool.name === "task_catalog")
    ? TASK_CATALOG_GUIDANCE
    : undefined;
  const approvedEffects = await deps.prisma.externalEffect.findMany({
    where: { runId, status: "approved" },
    orderBy: APPROVED_EFFECT_REPLAY_ORDER,
    select: { kind: true, request: true, idempotencyKey: true },
  });
  const approvedEffectReplays = createApprovedEffectReplayQueue(approvedEffects);
  return {
    workOrderBound,
    teammates,
    myChatsAllowed,
    strategicBuiltins,
    connectorTools,
    trustLoaders,
    searchResultUrls,
    initiallyTainted,
    replaysOutsideContent,
    initialOutsideText,
    tools,
    unavailableToolReasons,
    taskCatalogInstruction,
    approvedEffects,
    approvedEffectReplays,
  };
}

export type SelectedRunTools = Awaited<ReturnType<typeof selectRunTools>>;

export async function loadComputerInstructions(
  hold: RunHold,
  parts: {
    records: RunRecords;
    connected: ConnectedRun;
    computer: PreparedRunComputer;
    capabilities: RunCapabilities;
    tools: SelectedRunTools;
  },
) {
  const { deps } = hold;
  const { heldForTakeover } = hold.takeover;
  const { bot } = parts.records;
  const { context } = parts.connected;
  const { computerKind, computerMode, graphical, storedComputer } = parts.computer;
  const { disabledBuiltinTools, graphicalToolsAllowed } = parts.capabilities;
  const { tools } = parts.tools;
  const baseComputerInstruction = guide.persistentComputerInstruction({
    heldForTakeover,
    graphicalToolsAllowed,
    graphical,
    disabled: disabledBuiltinTools,
  });
  const offeredToolNames = new Set(tools.map((tool) => tool.name));
  const dockerToolInstruction = guide.dockerComputerToolInstruction(
    computerKind,
    disabledBuiltinTools,
    offeredToolNames,
  );
  const hostEnvironment = sandboxKindCapabilities(computerKind).nativeShell
    ? await deps.sandbox
        .environment?.(
          {
            id: storedComputer.providerRef ?? storedComputer.id,
            botId: storedComputer.homeKey,
            kind: computerKind,
            providerRef: storedComputer.providerRef ?? "",
          },
          {
            ...context,
            signal: core.deadlineSignal(2000, context.signal),
          },
        )
        .catch(() => {
          getLogger().warn("computer.environment_unavailable");
          return undefined;
        })
    : undefined;
  const hostInstruction = hostEnvironment
    ? guide.hostComputerInstruction(computerKind, hostEnvironment)
    : undefined;
  const computerInstruction = [
    guide.COMPUTER_USE_INSTRUCTION,
    hostInstruction
      ? `${baseComputerInstruction} ${hostInstruction}`
      : dockerToolInstruction
        ? `${baseComputerInstruction} ${dockerToolInstruction}`
        : baseComputerInstruction,
    diskNoteInstruction(storedComputer),
  ]
    .filter(Boolean)
    .join(" ");
  const workspaceInstruction =
    computerMode === "team"
      ? teamWorkspaceInstruction(bot.id)
      : guide.PRIVATE_WORKSPACE_INSTRUCTION;
  return { hostEnvironment, computerInstruction, workspaceInstruction };
}

export type ComputerInstructions = Awaited<ReturnType<typeof loadComputerInstructions>>;
