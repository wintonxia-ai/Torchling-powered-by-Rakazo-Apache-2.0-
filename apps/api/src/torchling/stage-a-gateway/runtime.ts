import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { TLSSocket } from "node:tls";
import type { UserDeviceHub } from "@rakazo/adapters";
import type { TerminalReviewer } from "@rakazo/adapters/stage-a";
import type { AgentProbe, HarnessTarget } from "@rakazo/contracts/stage-a";
import {
  incompatibleRuntime,
  localRuntimeLoopback,
  RuntimePolicySchema,
  runtimePolicy,
  ScopeSchema,
} from "@rakazo/contracts/stage-a";
import type { BootSnapshot } from "@rakazo/core/node/stage-a-boot";
import type { Pool, PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg, createPool, runAsSystem } from "@rakazo/db";
import {
  bindingTransaction,
  disableNode,
  RuntimeFailure,
  runtimeScope,
  supportsTarget,
  tenantKeys,
} from "@rakazo/db/stage-a/runtime";
import { WebSocketServer } from "ws";
import { z } from "zod";
import { attachRuntime } from "../../routes/stage-a/runtime/connect.js";
import type { Deployment } from "../stage-a-composition/registry.js";
import { unauthorized } from "../stage-a-composition/upgrade.js";
import { ApprovalBridge, approvalSigner } from "./approval-bridge.js";
import type { Operations, Peer } from "./authority.js";
import { authority, deviceState, runtimePorts } from "./authority.js";
import { installChat } from "./chat.js";
import { Delivery } from "./delivery.js";
import { connectPath, Gateway } from "./gateway.js";
import { inventoryLog } from "./inventory.js";
import { ReadonlyOperations } from "./operations.js";

export function developmentOrigin(boot: BootSnapshot) {
  const { env } = boot;
  const origin = env.WEB_ORIGIN ?? "";
  return localRuntimeLoopback(
    origin,
    "http",
    boot.profile === "development" &&
      env.NODE_ENV !== "production" &&
      env.STAGE_A_RUNTIME_LOOPBACK === "1" &&
      (env.API_HOST ?? "127.0.0.1") === "127.0.0.1" &&
      !env.STAGE_A_RUNTIME_TLS_CERT &&
      !env.STAGE_A_RUNTIME_TLS_KEY,
  )
    ? origin
    : undefined;
}
export function loopbackRequest(req: IncomingMessage, origin?: string) {
  return (
    !!origin &&
    req.socket.localAddress === "127.0.0.1" &&
    req.socket.remoteAddress === "127.0.0.1" &&
    req.headers.host === new URL(origin).host &&
    !req.headers.forwarded &&
    !req.headers["x-forwarded-for"]
  );
}
export function configureRuntime(
  pool: Pool | undefined,
  prisma: PrismaClient,
  hub: UserDeviceHub | undefined,
  signal: AbortSignal,
  stage?: Deployment,
  admission = runtimePolicy(),
  reviewer?: TerminalReviewer,
) {
  const boot = stage?.boot,
    org = companyWorkspaceOrg();
  if (!org || !pool || !boot) return {};
  const url = boot.env.STAGE_A_RUNTIME_DB_URL;
  const nativeDb = url
    ? createPool(url, { poolMax: 2, applicationName: "runtime-binding" })
    : undefined;
  if (!nativeDb) installChat(prisma, { orgId: org, profileDb: pool }, signal);
  if (
    !hub ||
    (!(boot.env.STAGE_A_RUNTIME_TLS_CERT && boot.env.STAGE_A_RUNTIME_TLS_KEY) &&
      !developmentOrigin(boot))
  ) {
    if (nativeDb) installChat(prisma, { orgId: org, nativeDb, directory: pool }, signal);
    return { nativeDb };
  }
  const native = runtimeService(
    pool,
    org,
    prisma,
    hub,
    signal,
    boot,
    stage?.operations,
    nativeDb,
    admission,
    stage?.execution,
    reviewer,
  );
  if (nativeDb)
    installChat(
      prisma,
      {
        orgId: org,
        nativeDb,
        directory: pool,
        operations: native.operations,
        harness: { pool, env: boot.env },
      },
      signal,
    );
  return { nativeDb, native };
}
export function runtimeService(
  pool: Pool,
  org: string,
  prisma: PrismaClient,
  hub: UserDeviceHub,
  signal: AbortSignal,
  boot: BootSnapshot,
  injected?: Operations,
  nativeDb?: Pool,
  admission = runtimePolicy(),
  execution?: Deployment["execution"],
  reviewer?: TerminalReviewer,
) {
  const policy = RuntimePolicySchema.parse(admission);
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 1048576,
    perMessageDeflate: false,
  });
  const clients = new Map<
    string,
    { gateway: Gateway; peer: Peer; terminate(reason: string): void }
  >();
  const find = (id: string) => clients.get(id);
  const delivery =
    (nativeDb && !injected) ||
    (nativeDb &&
      execution?.enabled &&
      (execution.hosts.length || execution.fullAccessHosts?.length))
      ? new Delivery(nativeDb, find, signal)
      : undefined;
  const watchers = new Set<(userId: string) => void>();
  const changed = (uid: string) => {
    for (const f of watchers) f(uid);
  };
  const operations =
    delivery && nativeDb
      ? new ReadonlyOperations(
          nativeDb,
          pool,
          execution?.hosts ?? [],
          find,
          delivery,
          execution?.fullAccessHosts,
          boot.env.STAGE_A_RUNTIME_LEGACY_READONLY === "1",
          reviewer && execution?.hosts.some((h) => h.write)
            ? new ApprovalBridge(nativeDb, approvalSigner(boot.env), reviewer, changed)
            : undefined,
        )
      : undefined;
  const ops = operations ?? (execution?.enabled ? injected : undefined);
  const admitted = (id: string, agentId?: AgentProbe["agentId"], target?: HarnessTarget) => {
    const facts = find(id)?.gateway.facts();
    return (
      !!facts &&
      (!target ||
        (target.deviceId === id && target.agentId === agentId && supportsTarget(facts, target))) &&
      !!operations?.admitted(id, facts, undefined, agentId)
    );
  };

  const disconnectDevice = (id: string, reason = "device_revoked") => {
    const slot = clients.get(id);
    if (!slot) return;
    delivery?.disable(id);
    clients.delete(id);
    slot.gateway.disconnect();
    slot.terminate(reason);
    changed(slot.peer.userId);
  };
  const disconnectSession = (user: string, previous: string) => {
    for (const { peer } of clients.values())
      if (peer.userId === user && peer.sessionId === previous) disconnectDevice(peer.deviceId);
  };
  const sweep = async (user: string) => {
    const revoked = await bindingSweep(nativeDb, org, user);
    for (const id of revoked) disconnectDevice(id);
    changed(user);
  };
  async function check(peer: Peer) {
    if (!nativeDb) throw Error("missing runtime pool");
    const state = await bindingTransaction(nativeDb, async (db) => {
      await runtimeScope(db, peer.scope);
      const status = await deviceState(db, peer);
      if (status === "expired") await disableNode(db, peer.scope, peer.deviceId);
      return status;
    });
    if (state !== "active" && clients.get(peer.deviceId)?.peer === peer)
      disconnectDevice(peer.deviceId);
  }
  const ports = runtimePorts((id) => clients.get(id), boot, ops);
  ops?.install(ports, signal);
  signal.addEventListener(
    "abort",
    () => {
      for (const { gateway } of clients.values()) gateway.disconnect();
      for (const socket of wss.clients) socket.terminate();
      clients.clear();
      watchers.clear();
      wss.close();
    },
    { once: true },
  );
  async function accept(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const reject = () => unauthorized(socket);
    const fail = () => socket.destroy();
    socket.once("error", fail);
    if (
      signal.aborted ||
      req.url !== connectPath ||
      req.headers.origin !== undefined ||
      req.headers.cookie !== undefined ||
      !req.headers.authorization ||
      req.headers["sec-websocket-protocol"] !== undefined ||
      (!(req.socket instanceof TLSSocket && req.socket.encrypted) &&
        !loopbackRequest(req, developmentOrigin(boot)))
    )
      return reject();
    function refused(status: string, code: string) {
      socket.end(
        "HTTP/1.1 " +
          status +
          "\r\nConnection: close\r\nContent-Length: 0\r\nX-Runtime-Error: " +
          code +
          "\r\nX-Runtime-Protocol: " +
          policy.protocolVersion +
          "\r\nX-Runtime-Min-Version: " +
          policy.minClientVersion +
          "\r\n\r\n",
      );
    }
    const clientVersion = req.headers["x-runtime-version"];
    const protocol = req.headers["x-runtime-protocol"];
    const incompatible = incompatibleRuntime(protocol === "1" ? 1 : null, clientVersion, policy);
    if (incompatible || typeof clientVersion !== "string")
      return refused("426 Upgrade Required", incompatible ?? "protocol_incompatible");
    const config = boot.resolved;
    const source = {
      database: config.dataSource,
      storage: config.storage,
      queue: config.queue,
      model: config.modelConnector,
      keyDomain: config.keyTrustDomain,
    };
    if ((await ports.assertCleanBoot(boot.profile, source, source, signal)) !== true)
      return reject();
    const key = z.uuid().safeParse(req.headers["x-runtime-connection"]);
    const space = req.headers["x-runtime-space"];
    if (!key.success || typeof space !== "string") return reject();
    const device = await hub.authenticate(req.headers.authorization);
    if (!device || !["win32", "linux", "darwin"].includes(device.platform) || !nativeDb)
      return reject();
    const { userId, id: deviceId, name } = device;
    const registered = await runAsSystem("confirm runtime pairing", () =>
      prisma.userDevice.findFirst({
        where: { id: deviceId, userId, revokedAt: null },
        select: { sessionId: true },
      }),
    );
    if (!registered?.sessionId) return reject();
    const scope = ScopeSchema.parse({
      orgId: org,
      spaceId: space,
      userId,
      threadId: key.data,
      botId: "runtime",
      channel: "native",
    });
    const peer: Peer = {
      wss: req.socket instanceof TLSSocket && req.socket.encrypted,
      v: 1,
      userId,
      deviceId,
      installationId: deviceId,
      connectionId: key.data,
      sessionId: registered.sessionId,
      scope,
      capabilities: ["runtime.v1"],
      policy,
      clientVersion,
      name,
    };
    const auth = authority(
      pool,
      peer,
      ops,
      nativeDb,
      () => {
        const slot = clients.get(deviceId);
        return slot?.peer === peer && admitted(deviceId);
      },
      () => changed(userId),
      () => clients.get(deviceId)?.peer === peer,
    );
    if (!(await auth.authenticate(peer)) || socket.destroyed || signal.aborted) return reject();
    // Replace only an authenticated predecessor or a stale slot. Parallel
    // starts cannot displace a healthy connection by guessing a device id.
    const predecessor = clients.get(deviceId);
    if (predecessor) {
      if (
        predecessor.peer.connectionId === key.data ||
        (!predecessor.gateway.expired() &&
          req.headers["x-runtime-replaces"] !== predecessor.peer.connectionId)
      )
        return refused("409 Conflict", "duplicate");
    }
    if (!predecessor && [...clients.values()].filter((c) => c.peer.userId === userId).length >= 8) {
      socket.end(
        "HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\nRetry-After: 30\r\nX-Runtime-Error: ONLINE_LIMIT_REACHED\r\nContent-Length: 0\r\n\r\n",
      );
      return;
    }
    socket.off("error", fail);
    wss.handleUpgrade(req, socket, head, (ws) => {
      const trace = inventoryLog(deviceId);
      let localCode: number | undefined;
      const close = (code: number, reason?: string) => {
        localCode ??= code;
        ws.close(code, reason);
      };
      const terminate = () => {
        localCode ??= 1006;
        ws.terminate();
      };
      const gateway = new Gateway(
        peer,
        auth,
        (f) => {
          if (ws.readyState !== ws.OPEN) throw Error("offline");
          ws.send(JSON.stringify(f));
        },
        Date.now,
        () => admitted(deviceId),
        trace,
      );
      if (predecessor) disconnectDevice(deviceId, "duplicate");
      clients.set(deviceId, {
        peer,
        gateway,
        terminate: (reason) => {
          clearInterval(timer);
          close(reason === "duplicate" ? 4409 : 4403, reason);
        },
      });
      const timer = setInterval(() => {
        if (!gateway.connected()) terminate();
        else void check(peer).catch(terminate);
      }, 15000);
      timer.unref();
      ws.on("error", terminate);
      ws.once("close", (code) => {
        trace({
          event: "close",
          direction:
            localCode !== undefined || signal.aborted
              ? "server"
              : code === 1006
                ? "transport"
                : "peer",
          code: localCode ?? code,
          peerCode: localCode !== undefined && code !== localCode ? code : undefined,
        });
        clearInterval(timer);
        gateway.disconnect();
        if (clients.get(deviceId)?.peer === peer) {
          delivery?.disable(deviceId);
          clients.delete(deviceId);
        }
        changed(userId);
      });
      attachRuntime(
        connectPath,
        true,
        {
          on(event, fn) {
            if (event === "close") {
              ws.on("close", () => fn(""));
              return;
            }
            ws.on("message", (bytes, binary) => {
              if (binary) {
                gateway.disconnect();
                close(1008);
                return;
              }
              const raw = bytes.toString();
              if (Buffer.byteLength(raw) > 262144) {
                try {
                  const kind = JSON.parse(raw)?.kind;
                  if (kind === "inventory" || kind === "inventory_ack") {
                    try {
                      gateway.rejectInventory("inventory_invalid");
                    } catch {
                      close(1009);
                    }
                    return;
                  }
                } catch {
                  close(1008);
                  return;
                }
              }
              fn(raw);
            });
          },
          close,
        },
        gateway,
        () => changed(userId),
      );
    });
  }
  function requestProbe(id: string, requestId: string) {
    const live = clients.get(id);
    if (!live?.gateway.online()) throw new RuntimeFailure("NODE_OFFLINE");
    return live.gateway.requestProbe(requestId);
  }
  return {
    accept,
    loopback: developmentOrigin(boot),
    policy,
    watchers,
    ports,
    changed,
    requestProbe,
    disconnectDevice,
    disconnectSession,
    sweep,
    find,
    admitted,
    operations,
    disable: (id: string) => delivery?.disable(id),
  };
}
export type RuntimeService = ReturnType<typeof runtimeService>;

async function bindingSweep(pool: Pool | undefined, orgId: string, userId: string) {
  if (!pool) return [];
  return bindingTransaction(pool, async (db) => {
    // Home lookup runs before the space is known. Bind the actor first.
    await runtimeScope(db, { orgId, userId, spaceId: "" });
    const {
      rows: [home],
    } = await db.query(
      "SELECT space FROM torchling_governance.personal_workspaces WHERE org=$1 AND uid=$2",
      [orgId, userId],
    );
    if (!home) return [];
    const s = { orgId, userId, spaceId: home.space };
    await runtimeScope(db, s);
    const ids = await db.query<{ id: string }>(
      `SELECT id FROM public.user_devices WHERE "userId"=$1 AND "revokedAt" IS NOT NULL AND kind='computer'`,
      [userId],
    );
    await db.query(
      `UPDATE torchling_governance.a_runtime_nodes SET enabled=false,updated_at=clock_timestamp()
 WHERE org=$1 AND space_id=$2 AND user_id=$3 AND enabled AND device_id=ANY($4::text[])`,
      [...tenantKeys(s), ids.rows.map((d) => d.id)],
    );
    return ids.rows.map((d) => d.id);
  });
}
export function runtimeHooks(live: () => { native?: RuntimeService; nativeDb?: Pool }) {
  return {
    runtimeDb() {
      return live().nativeDb;
    },
    async onDeviceRevoked(user: string, id: string) {
      const { native } = live();
      native?.disconnectDevice(id);
      await native?.sweep(user);
    },
    onSessionReplaced(user: string, sid: string) {
      live().native?.disconnectSession(user, sid);
    },
    onSessionSweep(user: string) {
      return live().native?.sweep(user);
    },
    onPaired(user: string) {
      live().native?.changed(user);
    },
  };
}
