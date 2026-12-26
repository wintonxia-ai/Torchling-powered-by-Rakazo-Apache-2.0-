import type { JobPublisher, JobQueueOrder, JobWorkerHost } from "@rakazo/adapter-kit";
import {
  apnsVoipConfig,
  CodexCatalogCache,
  closeServerFoundation,
  configuredBotEmailProvider,
  configuredEmailProvider,
  configuredMessaging,
  contentKeyProviderFromEnv,
  createAgentHomeStore,
  createArtifactStore,
  createCloudAgentConnection,
  createConnectorRuntime,
  createDeadJobPruner,
  createLifecycleEmailSender,
  createMediaGenerationProvider,
  createMeetingServices,
  createPaymentWalletProvider,
  createPostgresReconciliationLeadership,
  createPushDelivery,
  createReservedGraphileJobWorkerHost,
  createRoutineRetryNoticeReconciler,
  createRunReconciler,
  createRunRuntime,
  createRunSandbox,
  createTicketChangeNotifier,
  drainRuns,
  emailProviderConfigFromEnv,
  GraphileJobPublisher,
  homeStorageSweeper,
  InMemoryJobQueue,
  liveModelCatalogEnabled,
  machineCleanupRecords,
  messagingEnvFromProcess,
  openAiCompatAllowPublicHosts,
  PiAgentRuntime,
  PostgresRealtimeFanout,
  probeLocalService,
  RUN_DRAIN_MS,
  RunJobPublisher,
  RunStarter,
  RunWorkerHost,
  resolvePiSessionRoot,
  resolveSandboxProvider,
  runRuntimeEnvFromProcess,
  ScriptedAgentRuntime,
  SpaceMemoryProviderResolver,
  sandboxProviderOptionsFromEnv,
  shutdownPiTelemetry,
  startServerFoundation,
  torchlingWorkCompletion,
  UserDevices,
  userDeviceForwardSecret,
  withHostComputerScreen,
  withRunWorker,
} from "@rakazo/adapters";
import {
  externalReviewInstructions,
  externalSigner,
  jsonCompletion,
  runExternalReviews,
} from "@rakazo/adapters/external-ai-org";
import { mountPhaseOne, phaseOneRuntime, streamChannel } from "@rakazo/adapters/stage-a";
import {
  createVisualStudioCleanupHandler,
  createVisualStudioUpstream,
  visualStudioConfig,
} from "@rakazo/adapters/visual-studio";
import { emailCopyAvailable } from "@rakazo/auth/email-copy";
import { LIFECYCLE_EMAIL_KINDS } from "@rakazo/contracts";
import { abortableDelay, parseEnvFlag, retry } from "@rakazo/core";
import {
  MAX_SANDBOX_COMMAND_TIMEOUT_MS,
  sandboxCommandTimeoutExceedsMax,
} from "@rakazo/core/node/sandbox-command";
import { resolveEncryptionKey, resolveSupervisorToken } from "@rakazo/core/node/secrets-guard";
import { stopOnShutdownSignals } from "@rakazo/core/node/shutdown-signals";
import type { BootSnapshot } from "@rakazo/core/node/stage-a-boot";
import { signedLocalServices } from "@rakazo/core/node/stage-a-boot";
import { configuration } from "@rakazo/core/node/torchlink-assertion";
import {
  companyWorkspaceOrg,
  createBoardEvents,
  createDb,
  createPool,
  databaseCapacityBackoffMs,
  databaseOutage,
  parsePositiveInteger,
  runAsSystem,
} from "@rakazo/db";
import { listenLive, privateLive, readable } from "@rakazo/db/stage-a";
import { chatDraftService } from "@rakazo/db/torchling-bot-drafts";
import { bestEffort, SERVICE_NAMES } from "@rakazo/logging";
import { watchEventLoopStalls } from "@rakazo/logging/event-loop";
import { MarkdownMemoryStore } from "@rakazo/memory";
import { runPrivateChats } from "../company-private-chat.js";
import { relayEngineering } from "../delegation-returns.js";
import { sendEngineering } from "../engineering-dispatch.js";
import { runExternalJobs } from "../external-async-jobs.js";
import { runExternalCallbacks } from "../external-callback-outbox.js";
import { startWorkerHealth } from "../health.js";
import { runDraftWorker } from "../project-draft-worker.js";
import { runEventDelivery } from "../schedule-event-delivery.js";
import { runSkillCases } from "../skill-case-runner.js";
import { runTorchLinkOutbox } from "../torchlink-outbox.js";
import { dispatchRoutineWorkflows } from "../workflow-routines.js";
import { runWorkflows } from "../workflow-runner.js";
import { graphileConnections, leaseTracker, workerBudget } from "./lease.js";

export async function start(
  { env: source, policies }: BootSnapshot,
  createRootLogger: (
    service: string,
    env: NodeJS.ProcessEnv,
  ) => Promise<import("@rakazo/logging").Logger>,
) {
  const logger = await createRootLogger(SERVICE_NAMES.worker, source);

  async function main() {
    const stopStallWatch = watchEventLoopStalls("worker.event_loop_stalled");
    const databaseUrl = source.DATABASE_URL;
    if (!databaseUrl) throw new Error("DATABASE_URL is required");
    if (sandboxCommandTimeoutExceedsMax(source))
      logger.warn("SANDBOX_COMMAND_TIMEOUT_MS is above the maximum; using the maximum", {
        maximumMs: MAX_SANDBOX_COMMAND_TIMEOUT_MS,
      });
    const poolMax = parsePositiveInteger(source.DB_POOL_MAX, 8);
    const chat =
      !!companyWorkspaceOrg() &&
      (source.AGENT_RUNTIME === "scripted" || source.AGENT_RUNTIME === "pi");
    const budget = workerBudget(poolMax, source.WAKEUP_DRIVER !== "memory", chat);
    const maintenanceConcurrency = Math.min(
      parsePositiveInteger(source.GRAPHILE_MAINTENANCE_CONCURRENCY, 4),
      budget.queries,
    );
    const maintenanceLocalQueueSize = Math.max(
      maintenanceConcurrency,
      parsePositiveInteger(source.GRAPHILE_MAINTENANCE_LOCAL_QUEUE_SIZE, maintenanceConcurrency),
    );
    const maintenancePollInterval = parsePositiveInteger(source.GRAPHILE_MAINTENANCE_POLL_MS, 2000);
    const residentPool = createPool(databaseUrl, {
      poolMax: budget.resident,
      applicationName: "rakazo-worker-resident",
    });
    const leasePool = budget.leases
      ? createPool(databaseUrl, {
          poolMax: budget.leases,
          applicationName: "rakazo-worker-dm",
        })
      : undefined;
    const created = createDb(databaseUrl, {
      poolMax: budget.queries,
      applicationName: "rakazo-worker",
      keyProvider: contentKeyProviderFromEnv(),
    });
    const { pool } = created;
    const foundation = await startServerFoundation({
      prisma: created.prisma,
      realtime: new PostgresRealtimeFanout({
        connectionString: source.REALTIME_DATABASE_URL ?? databaseUrl,
        publisher: pool,
      }),
      encryptionKey: resolveEncryptionKey(source),
    });
    const { prisma, realtime, secrets, analytics, events } = foundation;
    // Fail at boot rather than on the first catalog read, which would fail a run.
    liveModelCatalogEnabled(source);
    const env = runRuntimeEnvFromProcess(source);
    // Read per request by model connections; refuse a bad value at boot like the API does.
    openAiCompatAllowPublicHosts();
    const boardEvents = createBoardEvents(realtime);
    const stageA = companyWorkspaceOrg() ? mountPhaseOne(pool) : undefined;
    const runtime =
      source.AGENT_RUNTIME === "scripted"
        ? new ScriptedAgentRuntime()
        : new PiAgentRuntime({ stageA, sessionRoot: resolvePiSessionRoot(env.dataDir) });
    const sandboxProvider = resolveSandboxProvider(source);
    const sandboxOptions = sandboxProviderOptionsFromEnv(source);
    const memoryProviders = new SpaceMemoryProviderResolver(prisma, secrets);
    const home = createAgentHomeStore(env.dataDir, prisma, source, env.workspaceSaveLimits);
    void home.removeStaleStaging().catch((error) => logger.error("home staging cleanup", error));
    const artifacts = createArtifactStore(env.dataDir, prisma);
    const shutdown = new AbortController();
    const localEmbedding = signedLocalServices(source)?.embedding;
    const localOrg = companyWorkspaceOrg();
    if (localEmbedding && localOrg) {
      const check = async () => {
        const state = await probeLocalService(localEmbedding, localEmbedding.token);
        if (!shutdown.signal.aborted)
          await prisma.$executeRaw`INSERT INTO torchling_governance.org_rerank_health(org,state) VALUES (${localOrg},${state}) ON CONFLICT(org) DO UPDATE SET state=excluded.state,checked_at=clock_timestamp()`;
      };
      const report = () => void bestEffort("verify local memory reranking", check());
      report();
      const timer = setInterval(report, 30000);
      timer.unref();
      shutdown.signal.addEventListener("abort", () => clearInterval(timer), { once: true });
    }
    const inMemoryJobs = source.WAKEUP_DRIVER === "memory" ? new InMemoryJobQueue() : undefined;
    // A stop lets the runs this worker is executing end their turn before they are handed back.
    // Only where the deployment says a stopping worker is left alone that long: one killed
    // within seconds would leave a run mid-turn waiting for its lease to expire.
    const runDrain = drainRuns(
      shutdown.signal,
      source.RUN_DRAIN_ENABLED === "true" ? RUN_DRAIN_MS : 0,
    );
    const runs = new RunStarter(realtime, { signal: shutdown.signal });
    const jobs: JobPublisher & JobQueueOrder =
      inMemoryJobs ?? new RunJobPublisher(prisma, new GraphileJobPublisher(pool, prisma), runs);
    foundation.useJobs(jobs);
    const connectors = createConnectorRuntime(env, { prisma, secrets, events, jobs });
    const sandbox = await createRunSandbox(sandboxProvider, {
      ...sandboxOptions,
      supervisorUrl: source.SANDBOX_SUPERVISOR_URL ?? "http://127.0.0.1:7091",
      supervisorToken: sandboxProvider === "docker" ? resolveSupervisorToken(source) : undefined,
      dataDir: env.dataDir,
      prisma,
      secrets,
      unreferencedMachines: machineCleanupRecords(jobs),
    });
    const { messaging, installations: messagingInstallations } = configuredMessaging({
      prisma,
      secrets,
      jobs,
      env: {
        ...messagingEnvFromProcess(source),
        slackClientId: source.SLACK_CLIENT_ID?.trim() || undefined,
        slackClientSecret: source.SLACK_CLIENT_SECRET?.trim() || undefined,
      },
      deploymentModelConfigured: env.deploymentModelConfigured,
      openSignup: source.MESSAGING_OPEN_SIGNUP === "true",
      // Never poll inbound here: the API process owns the inbound sink.
      pollInboundMessages: false,
    });
    const ticketChanges = createTicketChangeNotifier({
      boardEvents,
      jobs,
      prisma,
    });
    // One provider instance so emulator launches and polls share the same Map.
    const cloudAgent = createCloudAgentConnection();
    const paymentWallet = await createPaymentWalletProvider();
    const mediaGeneration = createMediaGenerationProvider();
    // Shared with the reconciler so a stuck wait uses the same push path as a finish notice.
    const { notifications, workActivities } = await createPushDelivery({
      prisma,
      jobs,
      encryptionKey: env.encryptionKey,
      expoAccessToken: source.EXPO_ACCESS_TOKEN,
      apnsVoip: apnsVoipConfig(source),
    });
    foundation.useWorkActivities(workActivities);
    const email = configuredBotEmailProvider({
      smtpUrl: source.BOT_EMAIL_SMTP_URL?.trim() || undefined,
      domain: source.INBOUND_EMAIL_DOMAIN?.trim() || undefined,
    });
    // Account mail, for the lifecycle mails the queue holds. A job whose mail has no copy here, or
    // with no account mail at all, is dropped. Read only when some lifecycle mail has copy, so
    // incomplete mail settings never stop a worker that sends none.
    const lifecycleEmailKinds = LIFECYCLE_EMAIL_KINDS.filter((kind) => emailCopyAvailable(kind));
    const accountEmail =
      lifecycleEmailKinds.length > 0
        ? configuredEmailProvider(emailProviderConfigFromEnv(source))
        : undefined;
    const lifecycleEmail = accountEmail
      ? createLifecycleEmailSender({
          kinds: lifecycleEmailKinds,
          prisma,
          email: accountEmail,
          jobs,
          analytics,
        })
      : undefined;
    const {
      provider: meetingProvider,
      meetings,
      calendar: meetingCalendar,
    } = await createMeetingServices({
      prisma,
      jobs,
      events,
      webOrigin: env.webOrigin,
    });
    const upstream = createVisualStudioUpstream(visualStudioConfig(source));
    const { executor, jobHandlers, messagingDelivery, teamChat } = createRunRuntime(
      env,
      connectors,
      {
        onNativeRunCompleted: torchlingWorkCompletion(pool, prisma),
        projectDraftTool:
          source.NODE_ENV === "test" && source.TORCHLING_ISOLATED_DRAFTS === "1"
            ? chatDraftService(pool)
            : undefined,
        analytics,
        pageRevisionRuntime: new PiAgentRuntime(),
        mediaGeneration,
        visualStudioCleanup: upstream
          ? createVisualStudioCleanupHandler({ pool, jobs, upstream })
          : undefined,
        meetingWork: meetingProvider && meetings.work.bind(meetings),
        meetingCalendarSync:
          meetingCalendar && (({ connectionId }) => meetingCalendar.sync(connectionId)),
        prisma,
        runtime,
        // Live per-account Codex catalog; never refreshes or writes credentials.
        codexCatalog: new CodexCatalogCache(),
        sandbox,
        memory: new MarkdownMemoryStore(prisma),
        localEmbedding,
        memoryProviders,
        home,
        artifacts,
        secretStore: secrets,
        notifications,
        jobs,
        events,
        onTicketChange: ticketChanges,
        email,
        lifecycleEmail,
        messaging,
        isMessagingInstallationActive: messagingInstallations
          ? (id: string) => messagingInstallations.isActive(id)
          : undefined,
        cloudAgent,
        // Device sockets live in an API process; the worker forwards to whichever one holds it.
        userDevices: withHostComputerScreen(
          parseEnvFlag("USER_DEVICES_ENABLED", source.USER_DEVICES_ENABLED, true)
            ? new UserDevices({
                prisma,
                forwardSecret: userDeviceForwardSecret(env.encryptionKey),
              })
            : undefined,
          {
            prisma,
            sandboxKind: sandboxProvider,
            url: sandboxOptions.hostComputerUrl,
            token: sandboxOptions.hostComputerToken,
          },
        ),
        paymentWallet,
        realtime,
        stoppingSignal: shutdown.signal,
        shutdownSignal: runDrain.signal,
      },
    );

    const jobHost: JobWorkerHost =
      inMemoryJobs ??
      withRunWorker(
        new RunWorkerHost(prisma, realtime, runs, { pool }),
        createReservedGraphileJobWorkerHost(graphileConnections(pool, residentPool), {
          maintenanceConcurrency,
          maintenanceLocalQueueSize,
          maintenancePollInterval,
          concurrency: parsePositiveInteger(source.GRAPHILE_WORKER_CONCURRENCY, 4),
        }),
      );

    const reconciler = createRunReconciler(
      {
        prisma,
        secretStore: secrets,
        jobs,
        events,
        notifications,
        cloudAgent,
        userCloudAgents: connectors.userCloudAgents,
        paymentWallet,
        mediaGeneration,
      },
      {
        leadership: createPostgresReconciliationLeadership(residentPool),
        reconcileRoutineRetryNotices: inMemoryJobs
          ? undefined
          : createRoutineRetryNoticeReconciler(pool, (runId) =>
              executor.notifyRoutineRetryAttemptsExhausted(runId),
            ),
        reconcileHomeStorage: homeStorageSweeper(home),
        reconcileDeadJobs: inMemoryJobs ? undefined : createDeadJobPruner(pool),
      },
      { messagingDelivery, teamChat },
    );
    let stopHealth: (() => Promise<void>) | undefined;
    let externalWorker: Promise<void> | undefined;
    let externalReviews: Promise<void> | undefined;
    let torchLinkWorker: Promise<void> | undefined;
    let eventDelivery: Promise<void> | undefined;
    let draftWorker: Promise<void> | undefined;
    let routineWorkflowWorker: Promise<void> | undefined;
    let engineeringWorker: Promise<void> | undefined;
    let skillCaseWorker: Promise<void> | undefined;
    let workflowWorker: Promise<void> | undefined;
    let privateChatWorker: Promise<void> | undefined;
    let stopping = false;
    let stopped: Promise<void> | undefined;
    const stop = () =>
      (stopped ??= (async () => {
        stopping = true;
        shutdown.abort();
        stopStallWatch();
        try {
          await stopHealth?.();
          await torchLinkWorker;
          await externalWorker;
          await externalReviews;
          await eventDelivery;
          await draftWorker;
          await privateChatWorker;
          await workflowWorker;
          await skillCaseWorker;
          await engineeringWorker;
          await routineWorkflowWorker;
          await reconciler.stop();
          await jobHost.stop();
          await email?.drain?.();
          await accountEmail?.drain?.();
          await closeServerFoundation(foundation, { jobs, connectors });
          // Once the job hosts have stopped, only work they gave up on can still hold a
          // connection, such as Graphile's listener whose UNLISTEN never answered, so the
          // wait is bounded; the process exits right after.
          await Promise.race([
            Promise.all([
              bestEffort("close database pool", pool.end()),
              bestEffort("close resident connections", residentPool.end()),
              bestEffort("close private chat leases", leasePool?.end()),
            ]),
            abortableDelay(10_000),
          ]);
        } finally {
          await analytics?.flush();
          await shutdownPiTelemetry();
          await logger.flush({ timeoutMs: 2_000 });
        }
      })());
    const stopNow = () => {
      runDrain.end();
      return stop();
    };
    // Exit rather than wait on a hung job that was handed back, which another worker now retries.
    // process.exitCode keeps a crash that arrives while draining from exiting as a clean stop.
    stopOnShutdownSignals(() =>
      stop().then(
        () => process.exit(),
        async (error) => {
          logger.error("worker shutdown failed", error);
          await logger.flush({ timeoutMs: 2_000 });
          process.exit(1);
        },
      ),
    );
    // graphile-worker fires completeJob()/failJobs() without awaiting them. When the
    // database is unavailable (53300, a saturated pool's checkout timeout, read-only
    // during a failover) that rejection is unhandled. Exiting on 53300 is a crash loop:
    // Docker restarts the process before Postgres has reaped the old backends. Exiting
    // on a checkout timeout aborts every active run over one transient stall. Stay up on
    // those rejections only, logged once per outage — do not resume after
    // uncaughtException (Node leaves the process in an undefined state).
    process.on("uncaughtException", (error) => {
      logger.error("uncaughtException", error);
      process.exitCode = 1;
      void stopNow().finally(() => process.exit(1));
    });
    process.on("unhandledRejection", (reason) => {
      if (databaseOutage.failed(reason, "job queue")) return;
      logger.error("unhandledRejection", reason);
      process.exitCode = 1;
      void stopNow().finally(() => process.exit(1));
    });

    // Direct runs may already be active while the scheduler waits for the database: out of
    // capacity, read-only or unreachable. Keep retrying without exiting, logging the outage
    // once; the handlers above drain them on shutdown.
    if (stopping) return;
    try {
      await retry(
        async () => {
          if (!stopping) await jobHost.start(jobHandlers);
        },
        {
          attempts: Number.POSITIVE_INFINITY,
          signal: shutdown.signal,
          delayMs: (attempt) => databaseCapacityBackoffMs(attempt),
          retryable: (error) =>
            !stopping &&
            databaseOutage.failed(error, "worker start", { fromDatabaseConnection: true }),
        },
      );
    } catch (error) {
      if (stopping) return;
      await stopNow();
      throw error;
    }
    if (stopping) return;
    databaseOutage.succeeded();
    const torchLink = configuration(source);
    const org = source.TORCHLING_COMPANY_WORKSPACE_ORG?.trim();
    if (org && source.EXTERNAL_AI_JOBS_ENABLED === "1") {
      const connection = source.EXTERNAL_AI_WORKER_DATABASE_URL;
      try {
        const signer = externalSigner(source);
        if (!connection || !signer || poolMax < 6) throw Error("external configuration");
        // One listener plus one shared transaction slot. Never borrow the internal application login.
        const external = createPool(connection, {
          poolMax: 2,
          applicationName: "external-ai-jobs",
        });
        const warn = () => logger.warn("External AI queue retry");
        externalWorker = Promise.allSettled([
          runExternalJobs(external, org, signer, shutdown.signal, warn),
          runExternalCallbacks(
            external,
            org,
            signer,
            shutdown.signal,
            ({ key, status, message }) => logger.warn(message, { key, status }),
            warn,
          ),
        ])
          .then(() => external.end())
          .catch(warn);
      } catch {
        logger.warn(
          "External AI jobs disabled: check dedicated login, pool budget and signing key",
        );
      }
    }
    if (org && source.EXTERNAL_AI_REVIEWS_ENABLED === "1") {
      const {
        EXTERNAL_AI_COMPLETION_URL: url,
        EXTERNAL_AI_COMPLETION_MODEL: model,
        EXTERNAL_AI_COMPLETION_TOKEN: token,
      } = source;
      try {
        if (!url || !model || !token || poolMax < 8 || inMemoryJobs)
          throw Error("review configuration");
        externalReviews = runExternalReviews(
          pool,
          org,
          jsonCompletion(url, model, token, externalReviewInstructions),
          shutdown.signal,
          maintenancePollInterval,
          () => logger.warn("External review queue retry"),
        ).catch(() => logger.warn("External reviewer stopped"));
      } catch {
        logger.warn(
          "External reviews disabled: check Graphile, pool budget and completion configuration",
        );
      }
    }
    if (!org || typeof torchLink === "string" || torchLink.signingKey.alg !== "EdDSA") {
      logger.info("TorchLink outbox disabled");
    } else {
      const dedicated = source.TORCHLINK_OUTBOX_DATABASE_URL
        ? createPool(source.TORCHLINK_OUTBOX_DATABASE_URL, {
            poolMax: 1,
            applicationName: "torchlink-outbox",
          })
        : undefined;
      torchLinkWorker = runTorchLinkOutbox(
        dedicated ?? pool,
        org,
        torchLink,
        shutdown.signal,
        parsePositiveInteger(source.TORCHLINK_OUTBOX_POLL_MS, 3000),
        logger,
      ).finally(() => dedicated?.end());
    }
    if (source.NODE_ENV === "test" && source.TORCHLING_ISOLATED_DRAFTS === "1")
      draftWorker = runDraftWorker(pool, shutdown.signal, (error) =>
        logger.error("project draft worker retry", error),
      );
    if (localOrg)
      eventDelivery = runEventDelivery(pool, localOrg, shutdown.signal, () =>
        logger.warn("Calendar reminder retry"),
      );
    if (leasePool) {
      const run = phaseOneRuntime(
        {
          pool,
          org: companyWorkspaceOrg()!,
          signal: shutdown.signal,
          key: resolveEncryptionKey(source),
          policies,
        },
        source.STAGE_A_BILLING_URL,
      );
      routineWorkflowWorker = run(() =>
        dispatchRoutineWorkflows(prisma, shutdown.signal, () =>
          logger.warn("Routine workflow dispatch retry"),
        ),
      );
      engineeringWorker = Promise.all([
        sendEngineering(pool, shutdown.signal, () => logger.warn("Engineering gateway retry")),
        relayEngineering(prisma, companyWorkspaceOrg()!, shutdown.signal, () =>
          logger.warn("Engineering delegation return retry"),
        ),
      ]).then(() => undefined);
      const companyModels = {
        prisma,
        secretStore: secrets,
        mcpAllowPrivateEndpoint: env.mcpAllowPrivateEndpoint,
      };
      skillCaseWorker = run(() =>
        runSkillCases(runtime, companyModels, shutdown.signal, () =>
          logger.warn("Skill case worker retry"),
        ),
      );
      workflowWorker = run(() =>
        runWorkflows(pool, runtime, companyModels, shutdown.signal, () =>
          logger.warn("Workflow worker retry"),
        ),
      );
      const admission = new AbortController();
      const listener = await listenLive(
        residentPool,
        () => {},
        () => admission.abort(),
      );
      const streaming = streamChannel(realtime, resolveEncryptionKey(source));
      const live = privateLive(pool, {
        ...leaseTracker(),
        watch: listener.watch,
        publish: streaming.publish,
        readable,
      });
      privateChatWorker = run(() =>
        Promise.all(
          Array.from({ length: budget.leases }, () =>
            runPrivateChats(
              pool,
              runtime,
              {
                ...companyModels,
                live,
                leasePool,
                diagnostic: (fields) => logger.warn("Private chat turn failed", fields),
              },
              AbortSignal.any([admission.signal, shutdown.signal]),
              () => logger.warn("Private chat worker retry"),
            ),
          ),
        ).then(() => undefined),
      ).finally(listener.close);
    }
    reconciler.start();
    // Docker restarts an exited worker but not an unhealthy one. A runner that stays down while the
    // database answers gets a fresh process; during an outage the runner relaunches by itself, and
    // a restarted worker would only fail its startup against the same database.
    stopHealth = startWorkerHealth(
      {
        reconciled: reconciler.lastCompletedAt,
        jobsDownSince: () => jobHost.jobsDownSince?.(),
      },
      (downMs) => {
        if (databaseOutage.unavailable || stopping) return;
        logger.error("job runner stayed down; exiting", undefined, { "jobs.down_ms": downMs });
        process.exitCode = 1;
        void stopNow().finally(() => process.exit(1));
      },
    );

    logger.info("worker ready", { degraded: secrets.describe().capabilities.degraded ?? false });
  }

  // The worker only does cross-tenant work: job dispatch, reconcilers, leadership and
  // realtime, all keyed by ids rather than a signed-in user. This is its one
  // row-level security bypass; jobs re-enter it explicitly (see wakeup.ts).
  runAsSystem("worker process", main).catch(async (error) => {
    logger.error("worker startup failed", error);
    await logger.flush({ timeoutMs: 2_000 });
    // jobHost.start retries 53300 without bound above, so a saturated Postgres at
    // that step does not reach here. Other startup failures still exit.
    process.exit(1);
  });
}
