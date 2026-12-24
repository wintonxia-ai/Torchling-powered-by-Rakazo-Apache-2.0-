import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { request as connect } from "node:http";
import { request as connectTls } from "node:https";
import type { Duplex } from "node:stream";
import { serve } from "@hono/node-server";
import type { OfficeCollabProvider } from "@rakazo/adapters/doc-engine";
import { createOfficeProvider } from "@rakazo/adapters/doc-engine";
import type { CollabEngine, CollabPort, RoomBinding } from "@rakazo/contracts/doc-engine";
import { requireDoc, retireCollabBinding } from "@rakazo/db/doc-engine";
import { Hono } from "hono";
import { assertBinding } from "../../doc-collab/room.js";
import { restore, seedNative, snapshot } from "../../doc-collab/schema.js";
import type { Docs } from "../../routes/torchling-documents/acl-and-tickets.js";
import type { InternalKeys } from "../../routes/torchling-documents/collab-internal.js";
import { collabInternal } from "../../routes/torchling-documents/collab-internal.js";
import type { CollabServices } from "../../routes/torchling-documents/collab-session.js";
import { nativePort } from "../../routes/torchling-documents/native-store.js";
import { officeIds, officeStore } from "../../routes/torchling-documents/office-store.js";

export const yjsPath = "/api/v1/torchling/documents/collab/yjs";
export interface CollabFactories
  extends Pick<
    CollabServices,
    | "seedNative"
    | "validateState"
    | "resolveCredential"
    | "officeIds"
    | "bootstrap"
    | "officeConfig"
    | "native"
  > {
  createNativePort?: (d: Docs) => CollabPort;
  createOfficePort?: (d: Docs, provider: OfficeCollabProvider) => CollabPort;
  mountOfficePrivate?: (app: Hono, d: Docs, provider: OfficeCollabProvider) => void;
  officeProvider?: OfficeCollabProvider;
  upgradeNative?: (request: IncomingMessage, socket: Duplex, head: Buffer) => Promise<boolean>;
  admit: (engine: CollabEngine, bytes: number) => boolean;
}
type Setup = { factories: CollabFactories; keys: InternalKeys; privatePort: number; gate: string };
let configured: Setup | undefined;

// The public root and private Hono listener never share a router. No configured factory means off.
export function configureCollab(setup: Setup | undefined) {
  if (setup)
    requireDoc(
      !configured &&
        Number.isInteger(setup.privatePort) &&
        setup.privatePort > 1023 &&
        setup.privatePort <= 65535,
      "BAD_PRIVATE_LISTENER",
      503,
    );
  configured = setup;
}
export function guardLevel(path: string) {
  try {
    const value = JSON.parse(readFileSync(path, "utf8"));
    const age = Date.now() - value.at;
    if (age >= 0 && age < 15000 && ["open", "hold", "drain", "seal"].includes(value.level))
      return value.level as "open" | "hold" | "drain" | "seal";
  } catch {
    // Missing, stale and partially written samples all close admission.
  }
  return "seal";
}
export function assembleCollab(d: Docs, setup: Setup) {
  const { factories: f, keys, gate } = setup;
  const ports: CollabServices["ports"] = {};
  const app = new Hono();
  app.onError((_e, c) => c.json({ ok: false }, 403));
  if (f.createNativePort) {
    requireDoc(
      keys.yjs && f.seedNative && f.validateState && f.resolveCredential && f.upgradeNative,
      "INCOMPLETE_NATIVE",
      503,
    );
    ports.yjs = f.createNativePort(d);
    requireDoc(ports.yjs.engine === "yjs");
  }
  if (f.createOfficePort) {
    requireDoc(
      keys.office && f.resolveCredential && f.officeProvider && f.mountOfficePrivate,
      "INCOMPLETE_OFFICE",
      503,
    );
    ports.office = f.createOfficePort(d, f.officeProvider);
    requireDoc(ports.office.engine === "office");
    f.mountOfficePrivate(app, d, f.officeProvider);
  }
  if (f.bootstrap)
    for (const port of Object.values(ports)) {
      const revoke = port.revoke;
      port.revoke = async (room, event) => {
        requireDoc(d.org === room.org);
        await retireCollabBinding(d.pool, room, event);
        return revoke(room, event);
      };
    }
  const services: CollabServices = {
    ports,
    officeIds: f.officeIds,
    bootstrap: f.bootstrap,
    officeConfig: f.officeConfig,
    native: f.native,
    seedNative: f.seedNative,
    validateState: f.validateState,
    resolveCredential: f.resolveCredential,
    admit: (engine, bytes) => guardLevel(gate) === "open" && f.admit(engine, bytes),
    freezeWrites: () => guardLevel(gate) === "seal",
  };
  d.collab = services;
  app.route("/", collabInternal(d, services, keys));
  return { app, ports };
}
export function attachCollab(d: Docs, signal: AbortSignal, setup = configured) {
  if (!setup) return;
  const { factories: f, gate } = setup;
  const { app, ports } = assembleCollab(d, setup);
  const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: setup.privatePort });
  signal.addEventListener(
    "abort",
    () => {
      server.close();
      if ("closeAllConnections" in server) server.closeAllConnections();
    },
    { once: true },
  );
  return async (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (
      req.url !== yjsPath ||
      req.headers.origin !== new URL(d.origin).origin ||
      !ports.yjs ||
      !f.upgradeNative ||
      signal.aborted ||
      guardLevel(gate) !== "open" ||
      req.headers.authorization ||
      req.headers["sec-websocket-protocol"]
    )
      return false;
    // Cookie authentication finished at the API. Only a short-lived first-frame proof enters the data plane.
    req.headers = {
      host: req.headers.host,
      origin: req.headers.origin,
      connection: "Upgrade",
      upgrade: "websocket",
      "sec-websocket-key": req.headers["sec-websocket-key"],
      "sec-websocket-version": req.headers["sec-websocket-version"],
    };
    req.rawHeaders = [];
    return f.upgradeNative(req, socket, head);
  };
}

// Fixed server configuration only. Never inherit the browser host, cookies or forwarding headers.
// HTTP is restricted to a local relay. TLS uses the process trust store with hostname verification.
export function nativeTunnel(
  origin: string,
  signal: AbortSignal,
): NonNullable<CollabFactories["upgradeNative"]> {
  const target = new URL(origin);
  requireDoc(
    origin === target.origin &&
      (target.protocol === "https:" ||
        (target.protocol === "http:" && target.hostname === "127.0.0.1")),
    "BAD_NATIVE_ENDPOINT",
    503,
  );
  const request = target.protocol === "https:" ? connectTls : connect;
  return (incoming, socket, head) =>
    new Promise<boolean>((resolve) => {
      const headers = incoming.headers;
      const key = headers["sec-websocket-key"];
      if (
        signal.aborted ||
        socket.destroyed ||
        incoming.url !== yjsPath ||
        !headers.origin ||
        headers.upgrade?.toLowerCase() !== "websocket" ||
        headers["sec-websocket-version"] !== "13" ||
        !key ||
        !/^[A-Za-z0-9+/]{22}==$/.test(key)
      )
        return resolve(false);
      const req = request(new URL(yjsPath, target), {
        agent: false,
        headers: {
          connection: "Upgrade",
          upgrade: "websocket",
          origin: headers.origin,
          "sec-websocket-version": "13",
          "sec-websocket-key": key,
        },
      });
      let peer: Duplex | undefined;
      const cancel = () => {
        req.destroy();
        peer?.destroy();
        socket.destroy();
        resolve(false);
      };
      const timer = setTimeout(cancel, 5000);
      signal.addEventListener("abort", cancel, { once: true });
      socket.once("close", () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        req.destroy();
        peer?.destroy();
        resolve(false);
      });
      socket.once("error", cancel);
      req.once("error", cancel);
      req.once("response", (res) => {
        res.destroy();
        cancel();
      });
      req.once("upgrade", (response, upstream, first) => {
        clearTimeout(timer);
        peer = upstream;
        peer.once("error", cancel);
        peer.once("close", () => socket.destroy());
        const accept = response.headers["sec-websocket-accept"];
        if (
          response.statusCode !== 101 ||
          socket.destroyed ||
          !accept ||
          !/^[A-Za-z0-9+/]{27}=$/.test(accept) ||
          response.headers["sec-websocket-extensions"] ||
          response.headers["sec-websocket-protocol"]
        )
          return cancel();
        socket.write(
          `HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
        );
        if (first.length) socket.write(first);
        if (head.length) peer.write(head);
        socket.pipe(peer).pipe(socket);
        resolve(true);
      });
      req.end();
    });
}

// Explicit opt-in only. The data plane and the isolated Office host redeem different proofs.
export function collabFactories(
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): CollabFactories | undefined {
  if (env.DOC_COLLAB_ENABLED !== "1") return;
  const origin = env.DOC_NATIVE_RPC_URL ?? "";
  const control = env.DOC_COLLAB_CONTROL_KEY ?? "";
  const privateOrigin = new URL(env.DOC_OFFICE_PRIVATE_ORIGIN ?? "");
  const docs = new URL(env.DOC_OFFICE_SERVER_ORIGIN ?? "");
  const host = new URL(env.RAKAZO_DOCUMENT_ORIGIN ?? "");
  const keySecret = Buffer.from(env.DOC_OFFICE_KEY_SECRET ?? "");
  requireDoc(
    keySecret.length >= 32 &&
      control.length >= 32 &&
      control !== env.DOC_NATIVE_RPC_KEY &&
      control !== env.DOC_OFFICE_RPC_KEY &&
      [host, docs, privateOrigin].every(
        (u) => u.protocol === "https:" && u.href === `${u.origin}/`,
      ) &&
      host.origin !== privateOrigin.origin &&
      host.origin !== docs.origin,
    "BAD_COLLAB_SETTINGS",
    503,
  );
  const config = {
    env,
    keySecret,
    fetchImpl,
    hostUrl: new URL("/office-host", host).href,
    callbackUrl: new URL("/callback", privateOrigin).href,
    downloadBaseUrl: privateOrigin.origin,
    commandUrl: new URL("/command", docs).href,
    boundDownload: {
      protocol: "https:" as const,
      hostname: docs.hostname,
      port: docs.port || "443",
      pathPrefix: "/cache/files/",
    },
  };
  const proofs = new Map<string, { engine: CollabEngine; b: RoomBinding }>();
  const verified = new Map<string, RoomBinding>();
  signal.addEventListener(
    "abort",
    () => {
      proofs.clear();
      verified.clear();
    },
    { once: true },
  );
  let office: ReturnType<typeof officeStore>;
  const f: CollabFactories = {
    admit: () => !signal.aborted,
    upgradeNative: nativeTunnel(origin, signal),
    async seedNative(bytes) {
      const doc = seedNative(bytes);
      try {
        const state = snapshot(doc, 0, 1);
        return { update: Buffer.from(state.update), vector: Buffer.from(state.vector) };
      } finally {
        doc.destroy();
      }
    },
    async validateState(state) {
      restore({ ...state, stateSeq: 0, globalEpoch: 1 }).destroy();
    },
    bootstrap(engine, b) {
      requireDoc(!signal.aborted && Date.parse(b.expiresAt) > Date.now());
      for (const [k, v] of proofs)
        if (v.b.ticketId === b.ticketId || Date.parse(v.b.expiresAt) <= Date.now())
          proofs.delete(k);
      for (const [k, v] of verified) if (Date.parse(v.expiresAt) <= Date.now()) verified.delete(k);
      const token = randomBytes(32).toString("base64url");
      proofs.set(token, { engine, b });
      return engine === "office"
        ? { token, origin: host.origin, hostUrl: config.hostUrl }
        : { token };
    },
    async resolveCredential(engine, credential) {
      const proof = proofs.get(credential);
      requireDoc(proof?.engine === engine && Date.parse(proof.b.expiresAt) > Date.now());
      proofs.delete(credential);
      return proof.b;
    },
    createNativePort(d) {
      const port = nativePort(d, async (room, event) => {
        const res = await fetchImpl(new URL("/internal/doc-collab/yjs/freeze", origin), {
          method: "POST",
          headers: { authorization: `Bearer ${control}`, "content-type": "application/json" },
          body: JSON.stringify({ roomId: room.roomId, event }),
          redirect: "error",
          signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
        });
        requireDoc(res.ok, "COLLAB_FREEZE", 503);
      });
      const current = (b: RoomBinding) => {
        const prior = verified.get(b.ticketId);
        requireDoc(prior);
        assertBinding(b, prior);
        return prior;
      };
      f.native = {
        async authenticate(roomId, credential) {
          const b = await f.resolveCredential!("yjs", credential);
          requireDoc(b.roomId === roomId && b.org === d.org);
          await port.verify(b);
          verified.set(b.ticketId, b);
          return { actorType: "human", binding: b, displayName: "协作者", color: "#4263eb" };
        },
        verify: (b) => port.verify(current(b)),
        load: (b) => port.load(current(b)),
        cas: (b, next) => port.cas(current(b), next),
      };
      return port;
    },
    officeProvider: createOfficeProvider(config),
    officeIds: (t, roomId) => officeIds(keySecret, t, roomId),
    createOfficePort(d, provider) {
      requireDoc(new URL(d.origin).origin !== host.origin, "BAD_OFFICE_ORIGIN", 503);
      office = officeStore(d, config, provider);
      f.officeConfig = office.officeConfig;
      return office.port;
    },
    mountOfficePrivate: (app) => office.mount(app),
  };
  return f;
}
