import { hostname } from "node:os";

export { formatTopicSummary } from "../../runtime/context/history-compaction.prompt.js";
export {
  assembleTopics,
  brief,
  omittedMessages,
  rollingText,
  threadTopics,
  topicCards,
  topicWindow,
  turnHistory,
} from "../../runtime/context/torchling-topics.js";

import type {
  AgentRuntime,
  ArtifactStore,
  BackgroundJobPayloads,
  ConnectorProvider,
  JobPublisher,
  JobQueueOrder,
  ManagedConnectorProvider,
  MessagingSurface,
  SecretStore,
  WorkspaceExportLimits,
} from "@rakazo/adapter-kit";
import { isStrictHttpsUrl } from "@rakazo/contracts/dual-mode";
import {
  attachmentCountFromEnv,
  availableChatApps,
  messagingProviderName,
  phoneCallSettings,
  uploadSizeFromEnv,
} from "@rakazo/core";
import { resolveEncryptionKey } from "@rakazo/core/node/secrets-guard";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  chatHistoryRetentionDays,
  companyWorkspaceOrg,
  createChatHistoryPruner,
  createRetentionPruner,
  createSecurityEventPruner,
  securityEventRetentionDays,
} from "@rakazo/db";
import { cliModelRuntime } from "../../cli-models/runtime.js";
import { reconcileCloudAgents } from "../../cloud-agents/cloud-agent-service.js";
import { createIdleComputerSweeper } from "../../computers/computer-idle.js";
import { reconcileComputerUpdates } from "../../computers/computer-update.js";
import type { DualModeBindingStore } from "../../dual-mode/index.js";
import { createFilePointerIssuer, PrismaDualModeBindingStore } from "../../dual-mode/index.js";
import { createConnectorStack } from "../../integrations/connector-registry.js";
import type { RemoteConnectorDependencies } from "../../integrations/installed-connectors.js";
import { InstalledConnectorProvider } from "../../integrations/installed-connectors.js";
import { IntegrationProviderSettings } from "../../integrations/integration-provider-settings.js";
import { createLocalBrowserForwardClientFromEnv } from "../../local-browser/forward-client.js";
import type { Signer } from "../../mcp/dual-mode-auth.js";
import { externalSigner } from "../../mcp/dual-mode-auth.js";
import { McpEventClient } from "../../mcp/events/event-client.js";
import { McpConnector, mcpStdioOptionsFromEnv } from "../../mcp/mcp-connector.js";
import { McpOAuthBroker } from "../../mcp/mcp-oauth.js";
import { reconcileComfyJobs } from "../../media/comfy-skill-poll.js";
import { reconcileMediaVideos } from "../../media/media-video-poll.js";
import { createMessagingContextLoader } from "../../messaging/messaging-context.js";
import { MessagingDelivery } from "../../messaging/messaging-delivery.js";
import { TeamChat } from "../../messaging/team-chat/team-chat.js";
import { ModelTeamChatEngagementJudge } from "../../messaging/team-chat/team-chat-judge.js";
import { modelCreditUsageLookup } from "../../model-credits/routing.js";
import { createModelCreditReconciler } from "../../models/credits/model-credit-reconciler.js";
import {
  deploymentModelUsageLookup,
  resolveDeploymentModel,
} from "../../models/deployment-model.js";
import { ExpoPushProvider } from "../../notifications/expo-push.js";
import { createPageRevisions } from "../../pages/page-revision.js";
import { reconcilePurchases } from "../../payments/purchase-poll.js";
import { pruneExpiredNativeCalendarRequests } from "../../personal-calendar/native-calendar.js";
import { createWorkerBriefingReconciler } from "../../proactive/briefing-digest.js";
import { reconcileWave5Deadlines } from "../../proactive/wave5-deadline-sweeper.js";
import { T3CodeConnections } from "../../providers/cloud-agent/t3code/t3code-connections.js";
import type { ComposioProvider } from "../../providers/integration/composio/composio-connector.js";
import {
  ComposioConnector,
  isComposioEnabled,
} from "../../providers/integration/composio/composio-connector.js";
import type { DigitalOceanEnvironmentValues } from "../../providers/integration/digitalocean/digitalocean-connector.js";
import {
  DigitalOceanConnector,
  digitalOceanConfigFromEnv,
  isDigitalOceanEnabled,
} from "../../providers/integration/digitalocean/digitalocean-connector.js";
import type { PipedreamEnvironmentValues } from "../../providers/integration/pipedream/pipedream-connector.js";
import {
  isPipedreamEnabled,
  PipedreamConnector,
  pipedreamConfigFromEnv,
} from "../../providers/integration/pipedream/pipedream-connector.js";
import { deleteStrandedEndedRoutines } from "../../routines/routine-end.js";
import { createStrategicInitiativeReconciler } from "../../routines/strategic-initiative.js";
import { localModelsApiKey } from "../../runtime/pi/models/pi-local-provider-id.js";
import type { SecretCleanupDeps } from "../../secrets/secret-cleanup.js";
import { webOriginFromEnv } from "../../server/server-foundation.js";
import { workspaceSaveLimits } from "../../storage/workspace-save-policy.js";
import { taskCallbackRootKey } from "../../tasks/task-callbacks.js";
import { createWebProvider } from "../../web/web-provider-factory.js";
import { auditLogConfig, createAuditLogReconciler } from "../../webhooks/audit-forwarding.js";
import { createRunExecutor } from "../executor/executor.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import { persistHomeCard } from "../lifecycle/run-notifications.js";
import { createBackgroundJobHandlers } from "../wakeups/background-job-handlers.js";
import { createJobReconciler } from "../wakeups/job-reconciler.js";

/**
 * Settings the run runtime reads. The API passes its parsed env, so its test overrides apply;
 * the worker passes `runRuntimeEnvFromProcess`.
 */
export interface RunRuntimeEnv extends PipedreamEnvironmentValues, DigitalOceanEnvironmentValues {
  dataDir: string;
  composioApiKey: string | undefined;
  cursorApiKey: string | undefined;
  deploymentModelKey: string | undefined;
  deploymentModelConfigured: boolean;
  /** The deployment model, which judges ambient team-chat messages unless overridden. */
  defaultProvider: string;
  defaultModel: string;
  teamChatJudgeProvider: string | undefined;
  teamChatJudgeModel: string | undefined;
  mcpStdioEnabled: boolean;
  mcpStdioAllowedCommands: string[];
  mcpStdio: ReturnType<typeof mcpStdioOptionsFromEnv>;
  mcpAllowPrivateEndpoint: boolean;
  phoneCallsEnabled: boolean;
  phoneCallRingSeconds: number;
  phoneCallCooldownMinutes: number;
  maxUploadSizeBytes: number;
  maxAttachmentsPerMessage: number;
  /** What one computer save may copy; read once from `WORKSPACE_SAVE_MAX_GB`. */
  workspaceSaveLimits: WorkspaceExportLimits;
  /** Only names a bot's address to it; the API receives the mail. */
  inboundEmailDomain: string | undefined;
  /** The web app's origin; an ask sent to a chat app links to the bot's chat there. */
  webOrigin: string;
}

/** The worker's reading of the run runtime settings, values and defaults as the worker has them. */
export function runRuntimeEnvFromProcess(source: NodeJS.ProcessEnv): RunRuntimeEnv {
  // Same resolver the API uses, so both processes agree on provider, model and key.
  const deploymentModel = resolveDeploymentModel(source);
  return {
    dataDir: source.DATA_DIR ?? "./data",
    encryptionKey: resolveEncryptionKey(source),
    composioApiKey: source.COMPOSIO_API_KEY,
    cursorApiKey: source.CURSOR_API_KEY,
    deploymentModelKey: deploymentModel.key,
    deploymentModelConfigured: deploymentModel.configured,
    defaultProvider: deploymentModel.provider,
    defaultModel: deploymentModel.model,
    teamChatJudgeProvider: source.TEAM_CHAT_JUDGE_PROVIDER?.trim() || undefined,
    teamChatJudgeModel: source.TEAM_CHAT_JUDGE_MODEL?.trim() || undefined,
    mcpStdioEnabled: source.MCP_STDIO_ENABLED === "true",
    mcpStdioAllowedCommands: (source.MCP_STDIO_ALLOWED_COMMANDS ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
    mcpStdio: mcpStdioOptionsFromEnv(source),
    mcpAllowPrivateEndpoint: source.MCP_ALLOW_PRIVATE_ENDPOINT === "true",
    pipedreamClientId: source.PIPEDREAM_CLIENT_ID,
    pipedreamClientSecret: source.PIPEDREAM_CLIENT_SECRET,
    pipedreamProjectId: source.PIPEDREAM_PROJECT_ID,
    pipedreamEnvironment: source.PIPEDREAM_ENVIRONMENT,
    digitaloceanActionGatewayToken: source.DIGITALOCEAN_ACTION_GATEWAY_TOKEN,
    ...phoneCallSettings(source),
    maxUploadSizeBytes: uploadSizeFromEnv(source),
    maxAttachmentsPerMessage: attachmentCountFromEnv(source),
    workspaceSaveLimits: workspaceSaveLimits(source),
    inboundEmailDomain: source.INBOUND_EMAIL_DOMAIN?.trim().toLowerCase() || undefined,
    webOrigin: webOriginFromEnv(source),
  };
}

/** Test stand-ins the API can put in place of the configured connectors. */
export interface ConnectorRuntimeOverrides {
  network?: RemoteConnectorDependencies;
  composio?: ComposioProvider;
  pipedream?: ManagedConnectorProvider;
  /** Registered beside the configured providers. */
  connectors?: ConnectorProvider[];
  /** Optional Ed25519 signer for Direction B Dual-Mode MCP assertions (undefined when unconfigured). */
  dualModeSigner?: Signer | (() => Signer | undefined);
  /** Optional ACL epoch resolver (defaults to reading `a_doc_revocation_fences`, 0 SQL). */
  resolveAclEpoch?: (context: {
    orgId?: string;
    spaceId: string;
    userId: string;
  }) => number | Promise<number>;
  /** Optional Dual-Mode binding store override (defaults to 0-SQL Prisma external_effects store). */
  dualModeBindingStore?: DualModeBindingStore;
  /** Optional Dual-Mode file_pointer issuer override. */
  dualModeFilePointerIssuer?: ReturnType<typeof createFilePointerIssuer>;
}

function safeDualModeSigner(source: NodeJS.ProcessEnv = process.env): Signer | undefined {
  try {
    return externalSigner(source);
  } catch {
    return undefined;
  }
}

function resolveDefaultOrgId(): string | undefined {
  try {
    return companyWorkspaceOrg()?.trim() || undefined;
  } catch {
    return undefined;
  }
}

function createPrismaAclEpochResolver(prisma: PrismaClient) {
  return async (identity: { orgId?: string; spaceId: string; userId: string }): Promise<number> => {
    const orgId = identity.orgId?.trim() || resolveDefaultOrgId();
    if (!orgId || typeof prisma.$transaction !== "function") return 1;
    try {
      const rows = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.org_id', ${orgId}, true), set_config('app.rls_bypass', 'off', true)`;
        return tx.$queryRaw<Array<{ epoch: string }>>`
          SELECT COALESCE(MAX(fence_seq), 1)::text AS epoch
          FROM torchling_governance.a_doc_revocation_fences
          WHERE org = ${orgId}
            AND ((scope_kind = 'user_all' AND scope_key = ${identity.userId})
              OR (scope_kind = 'space' AND scope_key = ${identity.spaceId}))
        `;
      });
      const parsed = Number(rows[0]?.epoch ?? "1");
      return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : 1;
    } catch {
      // Pre-cutover tenants (42P01) or unit-test Prisma mocks without `a_doc_revocation_fences` default to epoch 1.
      return 1;
    }
  };
}

/** MCP, installed and integration connectors, in the one registry runs use. */
export function createConnectorRuntime(
  env: RunRuntimeEnv,
  deps: {
    prisma: PrismaClient;
    secrets: SecretStore;
    events: ThreadEvents;
    jobs: SecretCleanupDeps["jobs"];
  },
  overrides: ConnectorRuntimeOverrides = {},
) {
  const { prisma, secrets } = deps;
  const { network, composio } = overrides;
  const dualModeSigner = overrides.dualModeSigner ?? safeDualModeSigner(process.env);
  const resolveAclEpoch = overrides.resolveAclEpoch ?? createPrismaAclEpochResolver(prisma);
  const dualModeBindingStore: DualModeBindingStore =
    overrides.dualModeBindingStore ?? new PrismaDualModeBindingStore(prisma);
  const activeFilePointerSigner =
    typeof dualModeSigner === "function" ? dualModeSigner() : dualModeSigner;
  const dualModeFilePointerIssuer =
    overrides.dualModeFilePointerIssuer ??
    (activeFilePointerSigner && isStrictHttpsUrl(env.webOrigin)
      ? createFilePointerIssuer({
          signer: {
            alg: "EdDSA",
            kid: activeFilePointerSigner.kid,
            privateKey: activeFilePointerSigner.key,
          },
          downloadOrigin: env.webOrigin,
        })
      : undefined);
  const mcpOAuth = new McpOAuthBroker(
    prisma,
    secrets,
    network,
    env.mcpAllowPrivateEndpoint,
    deps.jobs,
  );
  const mcp = new McpConnector(
    prisma,
    secrets,
    {
      stdioEnabled: env.mcpStdioEnabled,
      allowedCommands: env.mcpStdioAllowedCommands,
      ...env.mcpStdio,
      network,
      events: deps.events,
      allowPrivateEndpoint: env.mcpAllowPrivateEndpoint,
      dualModeSigner,
      resolveAclEpoch,
    },
    mcpOAuth,
  );
  const mcpEvents = new McpEventClient(
    prisma,
    secrets,
    mcpOAuth,
    network,
    env.mcpAllowPrivateEndpoint,
  );
  const pipedreamConfig = pipedreamConfigFromEnv(env);
  const pipedream =
    overrides.pipedream ??
    (isPipedreamEnabled(pipedreamConfig) ? new PipedreamConnector(pipedreamConfig) : undefined);
  const digitalOceanConfig = digitalOceanConfigFromEnv(env);
  const digitalocean = isDigitalOceanEnabled(digitalOceanConfig)
    ? new DigitalOceanConnector(digitalOceanConfig)
    : undefined;
  const installed = new InstalledConnectorProvider(
    prisma,
    secrets,
    network,
    env.mcpAllowPrivateEndpoint,
    { resolveAclEpoch },
  );
  const integrationSettings = new IntegrationProviderSettings(prisma, secrets, env.encryptionKey, {
    composio:
      composio ??
      (isComposioEnabled(env.composioApiKey)
        ? new ComposioConnector({ apiKey: env.composioApiKey })
        : undefined),
    pipedream,
    digitalocean,
  });
  const stack = createConnectorStack(composio, [
    installed,
    ...integrationSettings
      .providers()
      .filter((provider) => !composio || provider.describe().id !== "composio"),
    mcp,
    ...(overrides.connectors ?? []),
  ]);
  integrationSettings.warmDirectories();
  const userCloudAgents = new T3CodeConnections(prisma, mcpOAuth, {
    ...network,
    allowPrivateEndpoint: env.mcpAllowPrivateEndpoint,
  });
  return {
    mcpOAuth,
    mcp,
    mcpEvents,
    pipedream,
    digitalocean,
    installed,
    integrationSettings,
    stack,
    userCloudAgents,
    dualModeSigner,
    resolveAclEpoch,
    dualModeBindingStore,
    dualModeFilePointerIssuer,
  };
}

export type ConnectorRuntime = ReturnType<typeof createConnectorRuntime>;

type SetByRunRuntime =
  | "connector"
  | "connectors"
  | "mcpEvents"
  | "userCloudAgents"
  | "listConnectedPlugins"
  | "secrets"
  | "mcpAllowPrivateEndpoint"
  | "deploymentModelKey"
  | "deploymentModelConfigured"
  | "dataDir"
  | "phoneCallsEnabled"
  | "phoneCallRingSeconds"
  | "phoneCallCooldownMinutes"
  | "inboundEmailDomain"
  | "maxUploadSizeBytes"
  | "maxAttachmentsPerMessage"
  | "messaging"
  | "messagingDelivery";

/** The run executor and the background job handlers that drive it. */
export function createRunRuntime(
  env: RunRuntimeEnv,
  connectors: ConnectorRuntime,
  deps: Omit<ExecutorDeps, SetByRunRuntime> & {
    /** Also keeps one sender's direct-message settles in order. */
    jobs: JobPublisher & JobQueueOrder;
    artifacts: ArtifactStore;
    pageRevisionRuntime: AgentRuntime;
    messaging?: MessagingSurface;
    /** Whether a connected workspace still has its bot installed. */
    isMessagingInstallationActive?: (installationId: string) => Promise<boolean>;
    /** Answers the lifecycle-mail job where account mail is configured. */
    meetingCalendarSync?: (job: BackgroundJobPayloads["meeting.calendar-sync"]) => Promise<void>;
    visualStudioCleanup?: (
      job: BackgroundJobPayloads["visual_studio.commit_cleanup"],
    ) => Promise<void>;
    meetingWork?: (job: BackgroundJobPayloads["meeting.work"]) => Promise<unknown>;
    lifecycleEmail?: (job: BackgroundJobPayloads["email.lifecycle"]) => Promise<void>;
  },
) {
  const {
    messaging,
    isMessagingInstallationActive,
    lifecycleEmail,
    visualStudioCleanup,
    meetingWork,
    meetingCalendarSync,
    pageRevisionRuntime,
    ...executorDeps
  } = deps;
  const runtime = cliModelRuntime(env, deps.runtime, deps);
  const messagingDelivery = messaging
    ? new MessagingDelivery({
        prisma: deps.prisma,
        messaging,
        events: deps.events,
        jobs: deps.jobs,
        artifacts: deps.artifacts,
        webOrigin: env.webOrigin,
      })
    : undefined;
  const teamChat = messaging
    ? new TeamChat({
        prisma: deps.prisma,
        events: deps.events,
        jobs: deps.jobs,
        isInstallationActive: isMessagingInstallationActive,
        judge: new ModelTeamChatEngagementJudge({
          prisma: deps.prisma,
          runtime,
          secrets: deps.secretStore,
          deploymentProvider: env.defaultProvider,
          deploymentModel: env.defaultModel,
          deploymentModelKey: env.deploymentModelKey,
          allowPrivateEndpoint: env.mcpAllowPrivateEndpoint,
          ...(env.teamChatJudgeProvider && env.teamChatJudgeModel
            ? {
                providerOverride: env.teamChatJudgeProvider,
                modelOverride: env.teamChatJudgeModel,
              }
            : {}),
        }),
      })
    : undefined;
  const executor = createRunExecutor({
    ...executorDeps,
    runtime,
    maxUploadSizeBytes: env.maxUploadSizeBytes,
    maxAttachmentsPerMessage: env.maxAttachmentsPerMessage,
    connector: connectors.stack.connector,
    connectors: connectors.stack.connector,
    mcpEvents: connectors.mcpEvents,
    userCloudAgents: connectors.userCloudAgents,
    listConnectedPlugins: (userId) => connectors.integrationSettings.listConnectedPlugins(userId),
    secrets: [
      env.deploymentModelKey ?? "",
      localModelsApiKey() ?? "",
      env.composioApiKey ?? "",
      env.cursorApiKey ?? "",
      process.env.TYPESAFE_API_KEY ?? "",
    ].filter(Boolean),
    mcpAllowPrivateEndpoint: env.mcpAllowPrivateEndpoint,
    torchlingOrigin: executorDeps.torchlingOrigin ?? env.webOrigin,
    dualModeBindingStore: executorDeps.dualModeBindingStore ?? connectors.dualModeBindingStore,
    dualModeFilePointerIssuer:
      executorDeps.dualModeFilePointerIssuer ?? connectors.dualModeFilePointerIssuer,
    deploymentModelKey: env.deploymentModelKey,
    deploymentModelConfigured: env.deploymentModelConfigured,
    dataDir: env.dataDir,
    phoneCallsEnabled: env.phoneCallsEnabled,
    phoneCallRingSeconds: env.phoneCallRingSeconds,
    phoneCallCooldownMinutes: env.phoneCallCooldownMinutes,
    inboundEmailDomain: env.inboundEmailDomain,
    messaging: messaging
      ? {
          ...createMessagingContextLoader(deps.prisma),
          chatApps: () =>
            availableChatApps(
              messaging.platforms().map((platform) => platform.provider),
              Boolean(isMessagingInstallationActive),
            ).map(messagingProviderName),
        }
      : undefined,
    messagingDelivery,
    web: executorDeps.web ?? createWebProvider(),
    localBrowser:
      executorDeps.localBrowser ?? createLocalBrowserForwardClientFromEnv(env.encryptionKey),
  });
  const pageRevisions = createPageRevisions({
    prisma: deps.prisma,
    events: deps.events,
    jobs: deps.jobs,
    runtime: cliModelRuntime(env, pageRevisionRuntime, deps),
    resolveModel: executor.resolveModel,
  });
  const jobHandlers = createBackgroundJobHandlers({
    pageRevisionWork: pageRevisions.work,
    executor,
    // Decision delivery uses this same client and publisher after the API transaction commits.
    prisma: deps.prisma,
    jobs: deps.jobs,
    sandbox: deps.sandbox,
    home: deps.home,
    artifacts: deps.artifacts,
    events: deps.events,
    // Every container runs node as the same pid, and deploys run old and new side by side.
    workerId: `${hostname()}:${process.pid}`,
    runtime,
    notifications: deps.notifications instanceof ExpoPushProvider ? deps.notifications : undefined,
    secretStore: deps.secretStore,
    memoryProviders: deps.memoryProviders,
    deploymentModelKey: env.deploymentModelKey,
    deploymentModelConfigured: env.deploymentModelConfigured,
    messagingDelivery,
    teamChat,
    connectors: connectors.stack.connector,
    cloudAgent: deps.cloudAgent,
    userCloudAgents: connectors.userCloudAgents,
    paymentWallet: deps.paymentWallet,
    mediaGeneration: deps.mediaGeneration,
    maxUploadSizeBytes: env.maxUploadSizeBytes,
    lifecycleEmail,
    visualStudioCleanup,
    meetingWork,
    meetingCalendarSync,
    taskCallbackRootKey: taskCallbackRootKey(env.encryptionKey),
  });
  return { runtime, executor, jobHandlers, messagingDelivery, teamChat, pageRevisions };
}

type JobReconcilerDeps = Parameters<typeof createJobReconciler>[0];

/** The periodic recovery and cleanup passes; the worker adds the ones that need its pool. */
export function createRunReconciler(
  deps: Pick<
    ExecutorDeps,
    | "prisma"
    | "jobs"
    | "events"
    | "notifications"
    | "billingEnabled"
    | "mediaGeneration"
    | "secretStore"
  > & {
    cloudAgent: NonNullable<ExecutorDeps["cloudAgent"]> | null;
    userCloudAgents?: ExecutorDeps["userCloudAgents"];
    paymentWallet: NonNullable<ExecutorDeps["paymentWallet"]> | null;
  },
  workerOnly: Pick<
    JobReconcilerDeps,
    "leadership" | "reconcileRoutineRetryNotices" | "reconcileHomeStorage" | "reconcileDeadJobs"
  > = {},
  chat: { messagingDelivery?: MessagingDelivery; teamChat?: TeamChat } = {},
) {
  const { prisma, jobs, cloudAgent, paymentWallet, mediaGeneration } = deps;
  const { messagingDelivery, teamChat } = chat;
  const chatHistoryDays = chatHistoryRetentionDays();
  const proactiveOrg = resolveDefaultOrgId();
  let nextDeadlineScan = 0;
  const reconcileBriefingDigests = createWorkerBriefingReconciler(prisma, (tx, card) =>
    persistHomeCard(deps, tx, card, "completion"),
  );
  return createJobReconciler({
    prisma,
    jobs,
    events: deps.events,
    notifications: deps.notifications,
    ...workerOnly,
    reconcileChatDelivery:
      messagingDelivery && teamChat
        ? async () => {
            await messagingDelivery.sweepStalled();
            await teamChat.sweepStalled();
          }
        : undefined,
    reconcileModelCredits: createModelCreditReconciler({
      prisma,
      lookup: deploymentModelUsageLookup(),
      lookupForOffering: (offering) => modelCreditUsageLookup(prisma, deps.secretStore, offering),
    }),
    reconcileBriefingDigests: proactiveOrg
      ? async () => {
          const now = Date.now();
          if (now >= nextDeadlineScan) {
            nextDeadlineScan = now + 30 * 60_000;
            await Promise.all([
              reconcileBriefingDigests(),
              reconcileWave5Deadlines(prisma, proactiveOrg, (tx, card) =>
                persistHomeCard(deps, tx, card, "help"),
              ),
            ]);
            return;
          }
          await reconcileBriefingDigests();
        }
      : undefined,
    reconcileStrategicInitiatives: createStrategicInitiativeReconciler({
      prisma,
      jobs,
      billingEnabled: deps.billingEnabled,
    }),
    reconcileCloudAgents: () =>
      reconcileCloudAgents({ prisma, jobs, cloudAgent, userCloudAgents: deps.userCloudAgents }),
    reconcilePurchases: () => reconcilePurchases({ prisma, jobs, paymentWallet }),
    reconcileMediaVideos: () => reconcileMediaVideos({ prisma, jobs, mediaGeneration }),
    reconcileComfyJobs: () => reconcileComfyJobs({ prisma, jobs, events: deps.events }),
    reconcileComputerUpdates: () => reconcileComputerUpdates({ prisma, jobs, events: deps.events }),
    reconcileSecurityEventRetention: createSecurityEventPruner(
      prisma,
      securityEventRetentionDays(),
    ),
    reconcileAuditLog: createAuditLogReconciler(prisma, auditLogConfig()),
    reconcileChatHistoryRetention:
      chatHistoryDays === null ? undefined : createChatHistoryPruner(prisma, chatHistoryDays),
    reconcileNativeCalendarRetention: createRetentionPruner(
      "native_calendar_requests",
      (now) => pruneExpiredNativeCalendarRequests(prisma, now),
      { intervalMs: 60_000 },
    ),
    reconcileIdleComputers: createIdleComputerSweeper({ prisma, jobs }),
    reconcileEndedRoutines: () => deleteStrandedEndedRoutines({ prisma, events: deps.events }),
  });
}
