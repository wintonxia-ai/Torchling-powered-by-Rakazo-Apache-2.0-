import type { IncomingMessage } from "node:http";
import { resolve } from "node:path";
import type { Duplex } from "node:stream";
import { localManaged } from "@rakazo/adapters/doc-engine";
import { LOCAL_BROWSER_WS_PATH } from "@rakazo/adapters/local-browser";
import { USER_DEVICE_CONNECT_PATH } from "@rakazo/contracts";
import { docPool } from "@rakazo/db/doc-engine";
import type { Hono } from "hono";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import { statusPath } from "../../routes/stage-a/live/subscription.js";
import {
  chatActor,
  chatBinding,
  identify,
  subscriptionLoss,
} from "../../routes/torchling-documents/acl-and-tickets.js";
import { canSubscribe, mountTorchlingDocuments } from "../../routes/torchling-documents/index.js";
import type { P2Docs } from "../../routes/torchling-documents/resumable-uploads.js";
import { connectPath } from "../stage-a-gateway/gateway.js";
import { attachCad, attachCollab, stopCad, yjsPath } from "./collab-runtime.js";
import type { Mount } from "./status.js";

export const documentPath = "/api/v1/torchling/documents/ws";
export const localBrowserPath = LOCAL_BROWSER_WS_PATH;
const subscription = z.strictObject({
  type: z.literal("subscribe"),
  chat: chatBinding.optional(),
  topic: z.string().max(800),
  ticketId: z.uuid(),
  subscriptionToken: z.string().regex(/^[\w-]{43}$/),
});

// One authenticated subscription per socket. Hold a concurrent revocation until the
// ticket check completes, so a commit between the SELECT and COMMIT cannot get lost.
export function mountDocumentRuntime(
  app: Hono,
  m: Mount,
  status: (req: IncomingMessage, socket: Duplex, head: Buffer) => Promise<boolean>,
  groupKeys?: P2Docs["groupKeys"],
) {
  const server = new WebSocketServer({
    noServer: true,
    maxPayload: 2048,
    perMessageDeflate: false,
  });
  type Deliver = (frame: string) => void;
  const listeners = new Map<string, Set<Deliver>>();
  const rechecks = new Set<() => Promise<void>>();
  const docs: P2Docs = {
    async recheckSubscriptions() {
      await Promise.allSettled(Array.from(rechecks, (check) => check()));
    },
    groupKeys,
    org: m.org,
    origin: m.origin,
    pool: docPool(),
    sourcePool: m.pool,
    artifactStore: m.live.artifacts,
    store: localManaged(resolve(process.env.DATA_DIR ?? "./data", "document-blobs")),
    sessionFor: m.session,
    // A changed source fence invalidates the projection until its owner grants access again.
    authority: async () => null,
    push(topic, event) {
      const frame = JSON.stringify(event);
      for (const send of listeners.get(topic) ?? []) send(frame);
    },
  };
  const native = attachCollab(docs, m.live.signal);
  const cad = attachCad(docs, m.live.signal);
  const stop = mountTorchlingDocuments(app, docs, app, cad);
  const { signal } = m.live;
  signal.addEventListener(
    "abort",
    () => {
      stop();
      for (const ws of server.clients) ws.terminate();
      server.close();
      listeners.clear();
      if (cad) void stopCad().finally(() => docs.pool.end());
      else void docs.pool.end();
    },
    { once: true },
  );
  return async (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (req.url !== documentPath && req.url !== yjsPath) return status(req, socket, head);
    if (
      req.method !== "GET" ||
      signal.aborted ||
      req.headers.origin !== m.origin ||
      !req.headers.cookie
    )
      return false;
    const request = new Request(new URL(documentPath, m.origin), {
      headers: { cookie: req.headers.cookie, origin: m.origin },
    });
    socket.once("error", () => socket.destroy());
    const login = await m.sessions.readSession(request, true);
    if (!login?.user.id || !login.session.id || socket.destroyed || signal.aborted) return false;
    if (req.url === yjsPath) return native ? native(req, socket, head) : false;
    server.handleUpgrade(req, socket, head, (ws) => {
      let started = false;
      let off: (() => void) | undefined;
      let limit = setTimeout(() => ws.close(1008), 5000);
      ws.once("error", () => ws.terminate());
      ws.once("close", () => {
        clearTimeout(limit);
        off?.();
      });
      const subscribe = async (text: string) => {
        const { topic, ticketId, subscriptionToken, chat } = subscription.parse(JSON.parse(text));
        const id = z.uuid().parse(topic.split(":")[2]);
        if (topic !== ["doc.acl", docs.org, id, login.user.id, login.session.id].join(":"))
          return ws.close(1008);
        let authorized = false;
        let pending: string | undefined;
        const send = (frame: string) => {
          if (!authorized) pending ??= frame;
          else if (ws.readyState === WebSocket.OPEN) {
            if (ws.bufferedAmount > 65536) ws.terminate();
            else ws.send(frame);
          }
        };
        const bucket = listeners.get(topic) ?? new Set<Deliver>();
        listeners.set(topic, bucket);
        bucket.add(send);
        off = () => {
          bucket.delete(send);
          if (!bucket.size) listeners.delete(topic);
        };
        let actor = await identify(docs, login.user.id, login.session.id);
        if (chat) {
          const current = await m.sessions.requestSession(request, true, chat.spaceId);
          if (
            current?.sessionId !== actor.sessionId ||
            current.actor.userId !== actor.userId ||
            current.actor.spaceId !== chat.spaceId
          )
            return ws.close(1008);
          actor = await chatActor(docs, actor, id, chat);
        }
        const proof = await canSubscribe(docs, actor, id, ticketId, subscriptionToken);
        if (ws.readyState !== WebSocket.OPEN) return;
        const ttl = proof.expiresAt.getTime() - Date.now();
        if (proof.topic !== topic || !(ttl > 0)) return ws.close(1008);
        clearTimeout(limit);
        limit = setTimeout(() => ws.close(1008), ttl);
        const recheck = async () => {
          if (ws.readyState !== WebSocket.OPEN) return;
          try {
            await canSubscribe(docs, actor, id, ticketId, subscriptionToken);
          } catch {
            try {
              const lost = await subscriptionLoss(docs, actor, id, ticketId, topic);
              if (lost && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(lost));
            } finally {
              ws.close(1008);
            }
          }
        };
        rechecks.add(recheck);
        ws.once("close", () => rechecks.delete(recheck));
        if (!pending) await recheck();
        if (ws.readyState !== WebSocket.OPEN) return;
        authorized = true;
        if (pending) send(pending);
        else send(JSON.stringify({ type: "subscribed", topic, docId: id }));
      };
      ws.on("message", (data, binary) => {
        if (started || binary) return ws.close(1008);
        started = true;
        void subscribe(data.toString()).catch(() => ws.close(1008));
      });
    });
    return true;
  };
}

type Upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => unknown;
export function unauthorized(socket: Duplex) {
  if (socket.destroyed || socket.writableEnded) return;
  socket.once("error", () => socket.destroy());
  socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
}
export function upgrade(
  status: Upgrade | undefined,
  hub: { handleUpgrade: Upgrade } | undefined,
  runtime?: Upgrade,
  localBrowser?: Upgrade,
): Upgrade {
  return (req, socket, head) => {
    if (req.url?.startsWith(`${localBrowserPath}?`)) {
      socket.once("error", () => socket.destroy());
      socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    const route =
      req.url === statusPath || req.url === documentPath || req.url === yjsPath
        ? status
        : req.url === connectPath
          ? runtime
          : req.url === USER_DEVICE_CONNECT_PATH
            ? hub?.handleUpgrade.bind(hub)
            : req.url === localBrowserPath
              ? localBrowser
              : undefined;
    if (
      req.method !== "GET" ||
      ![
        yjsPath,
        documentPath,
        statusPath,
        connectPath,
        USER_DEVICE_CONNECT_PATH,
        localBrowserPath,
      ].includes(req.url ?? "")
    ) {
      socket.once("error", () => socket.destroy());
      socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    if (
      !route ||
      (req.url !== yjsPath &&
        req.url !== documentPath &&
        req.url !== statusPath &&
        req.url !== localBrowserPath &&
        !req.headers.authorization)
    )
      return unauthorized(socket);
    try {
      void Promise.resolve(route(req, socket, head)).then(
        (taken) => {
          if (taken === false) unauthorized(socket);
        },
        () => unauthorized(socket),
      );
    } catch {
      unauthorized(socket);
    }
  };
}
