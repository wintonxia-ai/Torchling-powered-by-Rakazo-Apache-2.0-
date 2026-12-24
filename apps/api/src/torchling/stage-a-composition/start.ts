import type { Server } from "node:http";
import { createServer } from "node:https";
import { serve } from "@hono/node-server";
import { createIngressProvider, ingressPort } from "@rakazo/adapters";
import { deadlineSignal } from "@rakazo/core";
import { stopOnShutdownSignals } from "@rakazo/core/node/shutdown-signals";
import type { BootSnapshot } from "@rakazo/core/node/stage-a-boot";
import { bestEffort, SERVICE_NAMES } from "@rakazo/logging";
import { watchEventLoopStalls } from "@rakazo/logging/event-loop";
import { createApp } from "../../app.js";
import { loadEnv } from "../../env.js";
import { RUN_DRAIN_SIGNAL, trackConnections } from "../../http/drain.js";
import { inboundOnly } from "../../http/inbound-ingress.js";
import { executionConfig } from "../stage-a-gateway/operations.js";
import { cadFactory } from "./cad-runtime.js";
import type { CadFactory, CollabFactories } from "./collab-runtime.js";
import {
  bindLeaseClient,
  collabFactories,
  configureCad,
  configureCollab,
  stopCad,
} from "./collab-runtime.js";

export async function start(
  boot: BootSnapshot,
  createRootLogger: (
    service: string,
    env: NodeJS.ProcessEnv,
  ) => Promise<import("@rakazo/logging").Logger>,
  collab?: CollabFactories,
  cad?: CadFactory,
) {
  const { env: source, policies } = boot;
  const logger = await createRootLogger(SERVICE_NAMES.api, source);
  const stopStallWatch = watchEventLoopStalls("api.event_loop_stalled");

  try {
    const env = loadEnv(source);
    const collabStop = new AbortController();
    collab ??= collabFactories(source, collabStop.signal);
    const gate = source.DOC_COLLAB_GATE ?? "/run/torchling-collab/guard.json";
    cad ??= cadFactory(source, gate);
    if (cad) configureCad(cad, gate);
    if (collab)
      configureCollab({
        factories: collab,
        privatePort: Number(source.DOC_COLLAB_PRIVATE_PORT),
        keys: { yjs: source.DOC_NATIVE_RPC_KEY, office: source.DOC_OFFICE_RPC_KEY },
        gate,
      });
    const { app, stop, handleUpgrade, prisma } = await createApp({
      startupEnv: env,
      logger,
      stagePolicies: {
        boot,
        policies,
        execution: executionConfig(source),
        billingUrl: source.STAGE_A_BILLING_URL,
      },
    });
    if (cad) await bindLeaseClient(prisma);
    const cert = source.STAGE_A_RUNTIME_TLS_CERT,
      key = source.STAGE_A_RUNTIME_TLS_KEY;
    if (Boolean(cert) !== Boolean(key)) throw Error("incomplete TLS configuration");
    const tls = cert && key ? { createServer, serverOptions: { cert, key } } : {};
    const server = serve(
      { ...tls, fetch: app.fetch, port: env.port, hostname: env.apiHost },
      () => {
        logger.info("api listening", { "http.host": env.apiHost, "http.port": env.port });
      },
    );
    // Desktop apps hold an outbound socket so bots can reach the user's own computer.
    if (handleUpgrade) server.on("upgrade", handleUpgrade);

    // A stop that hands runs back is killed 30 seconds after the signal; leave time for stop().
    const drain = trackConnections(server as Server);
    // Outlive the proxy's 2-minute idle reuse, or a request can hit a socket Node just closed.
    (server as Server).keepAliveTimeout = 125_000;

    // Opt-in: a second port that answers only inbound deliveries, for a public tunnel to forward to.
    const ingress = createIngressProvider();
    let drainIngress: ((graceMs: number) => Promise<void>) | undefined;
    if (ingress) {
      const port = ingressPort();
      const ingressServer = serve(
        { fetch: inboundOnly(app.fetch), port, hostname: env.apiHost },
        () =>
          logger.info("inbound listener", { "http.port": port, provider: ingress.describe().id }),
      );
      drainIngress = trackConnections(ingressServer as Server);
      const upstream = source.INGRESS_UPSTREAM_URL?.trim() || `http://127.0.0.1:${port}`;
      void bestEffort("publish inbound routes", ingress.publish(upstream, deadlineSignal(30_000)));
    }

    let stopped: Promise<void> | undefined;
    const shutdown = (letRunsFinish: boolean) => {
      // Stopping at once claims no new run, even while ordinary requests finish. One without
      // letRunsFinish that arrives while the runs are draining ends the drain at once.
      if (stopped) {
        if (!letRunsFinish) void stop();
        return stopped;
      }
      stopStallWatch();
      collabStop.abort();
      if (collab) configureCollab(undefined);
      stopped = (async () => {
        const connectionsClosed = Promise.all([drain(20_000), drainIngress?.(20_000)]).then(
          () => undefined,
        );
        if (cad) await stopCad();
        await stop({ letRunsFinish, connectionsClosed });
        await logger.flush({ timeoutMs: 2_000 });
      })();
      return stopped;
    };
    stopOnShutdownSignals(() => shutdown(false));
    // Sent only by a deploy that has already started the next API and waits for this one to exit:
    // stop taking requests at once, but let the chat turns running here end first.
    process.on(RUN_DRAIN_SIGNAL, () => void shutdown(true));
  } catch (error) {
    if (cad) await bestEffort("stop CAD after startup failure", stopCad());
    logger.error("api startup failed", error);
    await logger.flush({ timeoutMs: 2_000 });
    process.exit(1);
  }
}
