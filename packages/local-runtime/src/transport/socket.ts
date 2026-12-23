import { channel } from "node:diagnostics_channel";
import type { LocalRuntimeProtocol, RuntimeDiscovery } from "@rakazo/contracts/stage-a";
import {
  inventoryLifetimeMs,
  LocalRuntimeProtocolSchema,
  localRuntimeLoopback,
} from "@rakazo/contracts/stage-a";
import { runtimeVersion } from "../discovery/probe-agents.js";
import type { Queue } from "../queue/store.js";
import type { Frame } from "./protocol.js";
import { digest, negotiated } from "./protocol.js";
import type { Disconnect } from "./reconnect.js";
import { closed, rejection, tlsFailure } from "./reconnect.js";
export const beatMs = 15000;
type Peer = { connectionId: string; installationId: string; deviceId: string };
type Observation = {
  request?: { headers?: unknown[] };
  response?: { statusCode: number; headers: Buffer[] };
  error?: unknown;
};
// The built-in WebSocket intentionally obscures HTTP failures. Observe just
// this upgrade, retaining only whitelisted status fields, never raw headers.
function observeUpgrade(id: string, set: (failure: Disconnect) => void) {
  const channels = ["undici:request:headers", "undici:request:error"].map((name) => channel(name));
  function observe(data: unknown) {
    const { request, response, error } = data as Observation;
    const headers = request?.headers;
    if (
      !Array.isArray(headers) ||
      !headers.some((h, i) => i % 2 === 0 && h === "x-runtime-connection" && headers[i + 1] === id)
    )
      return;
    if (tlsFailure(error)) {
      set({ reason: "tls_error" });
      return;
    }
    if (!response || response.statusCode === 101) return;
    const field = (key: string) => {
      const index = response.headers.findIndex(
        (h, i) => i % 2 === 0 && h.toString().toLowerCase() === key,
      );
      return index >= 0 ? response.headers[index + 1]?.toString() : undefined;
    };
    set(rejection(response.statusCode, field("x-runtime-error"), field("retry-after")));
  }
  for (const c of channels) c.subscribe(observe);
  return () => {
    for (const c of channels) c.unsubscribe(observe);
  };
}
export function connect(
  origin: string,
  peer: Peer,
  queue: Queue,
  receive: (frame: LocalRuntimeProtocol) => Promise<void>,
  dial: (url: string) => WebSocket = (url) => new WebSocket(url),
  discover?: (signal: AbortSignal) => Promise<RuntimeDiscovery>,
  lost?: (failure: Disconnect) => void,
  ready?: () => void,
) {
  const url = new URL(origin);
  if (
    (url.protocol !== "wss:" &&
      !localRuntimeLoopback(
        origin,
        "ws",
        process.env.TORCHLING_RUNTIME_LOOPBACK === "1" && process.env.NODE_ENV !== "production",
      )) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw Error("WSS origin required");
  let failure: Disconnect | undefined;
  const unwatch = observeUpgrade(peer.connectionId, (info) => {
    failure = info;
  });
  let socket: WebSocket;
  try {
    socket = dial(new URL("/v1/runtime/connect", url).href);
  } catch (e) {
    unwatch();
    throw e;
  }
  let disposed = false,
    online = false;
  let deadline: NodeJS.Timeout;
  const controller = new AbortController();
  function watchdog(phase: "dial" | "challenge" | "probe" | "ready" | "heartbeat") {
    clearTimeout(deadline);
    deadline = setTimeout(
      () => finish({ reason: "network", phase }, true),
      phase === "probe" ? inventoryLifetimeMs : 45000,
    );
  }
  watchdog("dial");
  const { installationId, ...ids } = peer;
  const header = { ...ids, v: 1 as const };
  const send = (frame: LocalRuntimeProtocol) => {
    if (disposed || socket.readyState !== 1 || frame.connectionId !== ids.connectionId)
      throw Error("offline");
    socket.send(JSON.stringify(LocalRuntimeProtocolSchema.parse(frame)));
  };
  let lastDigest: string | undefined;
  let sequence = 0;
  let probing = false;
  let awaitingReady = false;
  async function probe(frame: Frame<"inventory_challenge">) {
    if (!discover || probing || awaitingReady || frame.sequence !== sequence + 1)
      throw Error("unexpected challenge");
    const { challenge, serverNow, probeRequestId } = frame;
    sequence = frame.sequence;
    probing = true;
    watchdog("probe");
    const start = performance.now();
    const base = Date.parse(serverNow);
    const facts = await discover(controller.signal);
    if (disposed) return;
    const { os, runtimeVersion, isolationVerified, agents } = facts;
    const capabilitiesDigest = digest({ os, runtimeVersion, isolationVerified, agents });
    const probeMs = Math.floor(performance.now() - start);
    if (probeMs > inventoryLifetimeMs) return finish({ reason: "network", phase: "probe" }, true);
    const observation = {
      ...header,
      challenge,
      sequence,
      probeMs,
      probeRequestId,
      capabilitiesDigest,
      probedAt: new Date(base + probeMs).toISOString(),
      // Diagnostic only. Local wall time is never used to date or expire an observation.
      clockSkewMs: Date.now() - (base + probeMs),
    };
    probing = false;
    awaitingReady = true;
    if (capabilitiesDigest === lastDigest) send({ ...observation, kind: "inventory_ack" });
    else {
      send({ ...facts, ...observation, kind: "inventory" });
      lastDigest = capabilitiesDigest;
    }
    watchdog("ready");
  }
  let timer: NodeJS.Timeout | undefined;
  let chain = Promise.resolve();
  function finish(info: Disconnect, close = false) {
    if (disposed) return;
    disposed = true;
    online = false;
    unwatch();
    clearTimeout(deadline);
    clearInterval(timer);
    controller.abort();
    if (close && socket.readyState < 2) socket.close(info.phase ? 4408 : undefined);
    socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
    lost?.(info);
  }
  function fail() {
    if (disposed) return;
    failure = { reason: "protocol_incompatible" };
    // Browser WebSocket accepts only 1000 or application codes. A peer
    // implementing the native transport always negotiates discovery.
    socket.close(discover ? 4426 : 1008);
    finish(failure);
  }
  socket.onerror = (event) => {
    if (tlsFailure((event as { error?: unknown }).error)) failure = { reason: "tls_error" };
  };
  socket.onopen = () => {
    unwatch();
    try {
      const cursors = queue.cursors();
      send({ ...header, kind: cursors.length ? "resume" : "hello", installationId, cursors });
      if (discover) {
        watchdog("challenge");
      } else {
        clearTimeout(deadline);
        online = true;
        ready?.();
      }
      timer = setInterval(() => {
        if (socket.readyState === 1) send({ ...header, kind: "heartbeat", active: queue.active() });
      }, beatMs);
    } catch {
      fail();
    }
  };
  socket.onclose = (e) => finish(failure ?? closed(e?.code ?? 1006, e?.reason));
  socket.onmessage = (event) => {
    chain = chain
      .then(async () => {
        if (disposed || typeof event.data !== "string" || Buffer.byteLength(event.data) > 1048576)
          throw Error("invalid frame");
        const frame = LocalRuntimeProtocolSchema.parse(JSON.parse(event.data));
        if (frame.connectionId !== ids.connectionId || frame.deviceId !== ids.deviceId)
          throw Error("wrong connection");
        if (frame.kind === "inventory_rejected") {
          finish({ reason: frame.reason }, true);
          return;
        }
        if (socket.readyState !== 1) return;
        if (frame.kind === "inventory_challenge") {
          void probe(frame).catch(() => fail());
          return;
        }
        if (frame.kind === "ready") {
          if (!discover || !negotiated(frame, runtimeVersion, lastDigest))
            throw Error("incompatible");
          if (probing) throw Error("premature ready");
          awaitingReady = false;
          watchdog("heartbeat");
          if (!online) {
            online = true;
            ready?.();
          }
          return;
        }
        if (!online && frame.kind !== "gap" && frame.kind !== "ack") throw Error("not ready");
        if (frame.kind === "probe_request") {
          throw Error("challenge required");
        }
        await receive(frame);
      })
      .catch(() => fail());
  };
  return {
    send,
    online: () => online && !disposed && socket.readyState === 1,
    close: () => finish({ reason: "stopped" }, true),
  };
}
