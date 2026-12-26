import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage as RequestStream } from "node:http";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { Hocuspocus, IncomingMessage, MessageType } from "@hocuspocus/server";
import type { AclRevokedEvent } from "@rakazo/contracts/doc-engine";
import { WebSocket, WebSocketServer } from "ws";
import * as Y from "yjs";
import { z } from "zod";
import type { BotApi } from "./ai-editor.js";
import { createAiEditor } from "./ai-editor.js";
import type { Member, NativeApi } from "./room.js";
import { assertBinding, NativeRoom } from "./room.js";
import { limits } from "./schema.js";

export const yjsPath = "/api/v1/torchling/documents/collab/yjs";
export const internalPath = "/internal/doc-collab/yjs";
// Aligned with client flushDelay (40ms => <= 25 sustained update frames/s) while
// absorbing short dual-tab / IME bursts without relaxing maxFrameBytes DoS bounds.
export const PEER_RATE_WINDOW_MS = 1000;
export const PEER_MAX_UPDATES_PER_WINDOW = 120;
export const PEER_MAX_FRAMES_PER_WINDOW = 240;
export const PEER_MAX_QUEUED_FRAMES = 240;
type Peer = {
  socket: WebSocket;
  roomId?: string;
  clientId?: number;
  member?: Member;
  closed: boolean;
  frames: number;
  bytes: number;
  updates: number;
  since: number;
  buffered: number;
  queued: number;
  initialSync?: boolean;
  expiry?: NodeJS.Timeout;
  heartbeat?: NodeJS.Timeout;
  notify?: (message: string) => void;
};
type Context = { peer: Peer };
const roomName = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
function requireFrame(ok: unknown): asserts ok {
  if (!ok) throw new Error("COLLAB_REJECTED");
}
function alive(p: Peer) {
  return !p.closed && p.socket.readyState === WebSocket.OPEN;
}
function stop(p: Peer, event?: AclRevokedEvent) {
  if (p.closed) return;
  p.closed = true;
  clearTimeout(p.expiry);
  clearInterval(p.heartbeat);
  if (event) p.notify?.(JSON.stringify(event));
  p.socket.close(1008, "session ended");
}
function message(bytes: Uint8Array) {
  requireFrame(bytes.length && bytes.length <= limits.maxFrameBytes);
  const input = new IncomingMessage(bytes);
  const name = input.readVarString();
  requireFrame(roomName.test(name));
  return { input, name, type: input.readVarUint() };
}
function done(input: IncomingMessage, bytes: Uint8Array) {
  requireFrame(input.decoder.pos === bytes.length);
}
function position(value: unknown, doc: Y.Doc) {
  requireFrame(value && typeof value === "object");
  const relative = Y.createRelativePositionFromJSON(value);
  const absolute = Y.createAbsolutePositionFromRelativePosition(relative, doc);
  requireFrame(absolute);
  return Y.relativePositionToJSON(relative);
}
const identifier = z.string().trim().min(1).max(160);
const botStart = z.strictObject({
  run: z.strictObject({
    org: identifier,
    docId: z.uuid(),
    roomId: z.uuid(),
    userId: identifier,
    botId: identifier,
    runId: identifier,
    workId: z.uuid(),
    attemptId: z.uuid(),
  }),
  selection: z.strictObject({
    blockId: identifier,
    start: z.int().nonnegative(),
    end: z.int().nonnegative(),
    original: z.string().max(100000),
  }),
});
const botChunk = z.strictObject({
  text: z.string().min(1).max(100000),
  flush: z.boolean().optional(),
});

// One authenticated NDJSON stream retains one anchor. No bearer or ticket fields
// are accepted from the caller. Only an explicit flush can attempt a direct edit.
async function runBot(req: RequestStream, rooms: Map<string, NativeRoom>, api: BotApi) {
  requireFrame(req.headers["content-type"] === "application/x-ndjson");
  let editor: ReturnType<typeof createAiEditor> | undefined;
  let batches = 0,
    lines = 0,
    bytes = 0;
  req.on("data", (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes > limits.maxFrameBytes) req.destroy();
  });
  const input = createInterface({ input: req, crlfDelay: Infinity });
  try {
    for await (const line of input) {
      requireFrame(
        ++lines <= 201 && bytes <= limits.maxFrameBytes && (!req.destroyed || req.complete),
      );
      if (!editor) {
        const { run, selection } = botStart.parse(JSON.parse(line));
        const room = rooms.get(run.roomId);
        requireFrame(room);
        requireFrame(room.matches(run));
        editor = createAiEditor(room, api, run, selection);
      } else {
        const chunk = botChunk.parse(JSON.parse(line));
        await editor.append(chunk.text);
        if (chunk.flush && (await editor.flush()) === "committed") batches++;
      }
    }
    requireFrame(lines >= 2 && req.complete && bytes <= limits.maxFrameBytes);
    return { batches };
  } finally {
    input.close();
  }
}
export function createNativeServer(
  api: NativeApi,
  options: { origin: string; controlKey?: string; bots?: BotApi },
) {
  const rooms = new Map<string, NativeRoom>();
  const peers = new Set<Peer>();
  function drop(roomId: string, event?: AclRevokedEvent) {
    for (const p of peers) if (p.roomId === roomId) stop(p, event);
  }
  function freeze(roomId: string, event?: AclRevokedEvent & { targetUserId?: string }) {
    const targeted =
      event?.kind !== "refresh" && event?.newUserAclEpoch != null && event.targetUserId;
    let rotate = !targeted;
    for (const peer of peers) {
      if (peer.roomId !== roomId) continue;
      const b = peer.member?.binding;
      if (!b) {
        stop(peer);
        continue;
      }
      const changed = event && event.newGlobalAclEpoch > b.globalEpoch;
      if (changed) rotate = true;
      if (targeted && b.userId !== targeted && !changed) continue;
      if (!event) {
        stop(peer);
        continue;
      }
      const topic = ["doc.acl", b.org, b.docId, b.userId, b.sessionId].join(":");
      const notice = {
        type: event.type,
        docId: b.docId,
        topic,
        newGlobalAclEpoch: event.newGlobalAclEpoch,
      };
      stop(
        peer,
        targeted && b.userId !== targeted
          ? {
              ...notice,
              kind: "refresh",
              clientDirective: "freeze_readonly_and_reissue_read_ticket",
            }
          : ({
              ...notice,
              kind: event.kind,
              clientDirective: event.clientDirective,
              newUserAclEpoch: event.newUserAclEpoch,
            } as AclRevokedEvent),
      );
    }
    if (rotate) rooms.get(roomId)?.freeze();
  }
  function roomFor(name: string, doc: Y.Doc) {
    const room = rooms.get(name);
    requireFrame(room && room.document === doc);
    return room;
  }
  const hp = new Hocuspocus<Context>({
    quiet: true,
    authenticationTimeout: 5000,
    maxPendingDocuments: 1,
    maxUnauthenticatedQueueMessages: 4,
    maxUnauthenticatedQueueSize: 16384,
    async onAuthenticate({
      documentName,
      token,
      connectionConfig,
      requestHeaders,
      requestParameters,
      context: { peer },
    }) {
      requireFrame(
        requestHeaders.get("origin") === options.origin &&
          !requestParameters.size &&
          token &&
          token.length <= 2048 &&
          documentName === peer.roomId,
      );
      const member = await api.authenticate(documentName, token).catch(() => {
        throw new Error("AUTH_REFUSED");
      });
      const { binding } = member;
      requireFrame(
        member.actorType === "human" &&
          binding.roomId === documentName &&
          typeof member.displayName === "string" &&
          member.displayName.length > 0 &&
          member.displayName.length <= 80 &&
          /^#[\da-f]{6}$/i.test(member.color),
      );
      assertBinding(await api.verify(binding), binding);
      requireFrame(
        alive(peer) &&
          Array.from(peers).filter((p) => !p.closed && p.roomId === documentName && p.member)
            .length < limits.maxParticipants,
      );
      for (const other of peers) {
        const current = other.member?.binding;
        if (!other.closed && current?.roomId === documentName)
          requireFrame(
            current.org === binding.org &&
              current.docId === binding.docId &&
              current.globalEpoch === binding.globalEpoch &&
              current.baseRevisionId === binding.baseRevisionId &&
              current.baseEtag === binding.baseEtag,
          );
      }
      peer.member = member;
      connectionConfig.readOnly = binding.derivedPerm !== "edit";
      peer.expiry = setTimeout(
        () => stop(peer),
        Math.max(0, Date.parse(binding.expiresAt) - Date.now()),
      );
      let checking = false;
      peer.heartbeat = setInterval(async () => {
        if (checking) {
          stop(peer);
          return;
        }
        checking = true;
        try {
          assertBinding(await api.verify(binding), binding);
        } catch {
          stop(peer);
        } finally {
          checking = false;
        }
      }, 5000);
    },
    async onLoadDocument({ documentName, document, context: { peer } }) {
      const binding = peer.member!.binding;
      const state = await api.load(binding);
      requireFrame(alive(peer));
      const room = new NativeRoom(api, binding, state, document, () => drop(documentName));
      rooms.set(documentName, room);
      document.once("destroy", () => {
        if (rooms.get(documentName) === room) rooms.delete(documentName);
      });
    },
    async connected({ context: { peer }, connection }) {
      peer.notify = (payload) => connection.sendStateless(payload);
      if (!alive(peer)) connection.close();
    },
    async beforeHandleMessage({ context: { peer }, document, documentName, connection, update }) {
      try {
        if (!alive(peer) && message(update).type === MessageType.CLOSE) return;
        requireFrame(alive(peer) && peer.member);
        const { binding } = peer.member;
        const room = roomFor(documentName, document);
        const { input, name, type } = message(update);
        requireFrame(name === documentName);
        if (type === MessageType.Sync || type === MessageType.SyncReply) {
          const step = input.readVarUint(),
            data = input.readVarUint8Array();
          done(input, update);
          if (step === 2) {
            requireFrame(
              peer.initialSync &&
                !connection.readOnly &&
                ++peer.updates <= PEER_MAX_UPDATES_PER_WINDOW,
            );
            const stateSeq = await room.update(binding, data, () => alive(peer), {
              source: "connection",
              connection,
            });
            requireFrame(alive(peer));
            connection.sendStateless(JSON.stringify({ type: "persisted", stateSeq }));
            return;
          }
          // A fresh client has no offline state. Never merge a reconnect handshake.
          if (step === 0) {
            requireFrame(!peer.initialSync && data.length === 1 && data[0] === 0);
            peer.initialSync = true;
          } else
            requireFrame(
              peer.initialSync &&
                step === 1 &&
                Y.snapshotContainsUpdate(Y.snapshot(document), data),
            );
        } else if (type === MessageType.Awareness) {
          const data = input.readVarUint8Array();
          done(input, update);
          requireFrame(data.length <= limits.maxAwarenessBytes);
          const state = new IncomingMessage(data);
          requireFrame(state.readVarUint() === 1);
          const id = state.readVarUint();
          requireFrame(
            id <= 0xffffffff &&
              id !== document.clientID &&
              (peer.clientId === undefined || id === peer.clientId),
          );
          for (const other of peers)
            if (other !== peer && other.roomId === name) requireFrame(other.clientId !== id);
          peer.clientId = id;
          state.readVarUint();
          state.readVarString();
          done(state, data);
        } else {
          requireFrame(type === MessageType.QueryAwareness || type === MessageType.CLOSE);
          done(input, update);
        }
        await room.verify(binding);
        requireFrame(alive(peer));
      } catch {
        stop(peer);
        throw new Error("COLLAB_REJECTED");
      } finally {
        peer.buffered -= update.length;
        peer.queued--;
      }
    },
    async beforeHandleAwareness({ context, states, removedClients, document }) {
      const peer = context?.peer;
      requireFrame(peer?.member && alive(peer));
      for (const id of removedClients) requireFrame(peer.clientId === id);
      for (const [id, state] of states) {
        requireFrame(peer.clientId === id);
        const { displayName: name, color } = peer.member;
        const cursor = state.cursor;
        states.set(id, {
          user: { name, color },
          cursor: cursor
            ? {
                anchor: position(cursor.anchor, document),
                head: position(cursor.head, document),
              }
            : null,
        });
      }
    },
    async onDisconnect({ context }) {
      stop(context.peer);
    },
  });

  const http = createServer(async (req, res) => {
    const key = options.controlKey;
    const supplied = Buffer.from(req.headers.authorization ?? "");
    const expected = Buffer.from(`Bearer ${key}`);
    if (
      req.method !== "POST" ||
      (req.url !== `${internalPath}/freeze` && req.url !== `${internalPath}/ai`) ||
      !key ||
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    ) {
      res.writeHead(403).end();
      return;
    }
    try {
      if (req.url === `${internalPath}/ai`) {
        requireFrame(options.bots);
        const result = await runBot(req, rooms, options.bots);
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
        return;
      }
      let payload = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        payload += chunk;
        requireFrame(payload.length <= 4096);
      }
      const { roomId, event } = JSON.parse(payload);
      requireFrame(roomName.test(roomId) && (!event || event.type === "acl.revoked"));
      freeze(roomId, event);
      res.writeHead(204).end();
    } catch {
      res.writeHead(400).end();
    }
  });
  const ws = new WebSocketServer({
    noServer: true,
    maxPayload: limits.maxFrameBytes,
    perMessageDeflate: false,
  });
  http.on("upgrade", (req, socket, head) => {
    if (
      req.url !== yjsPath ||
      req.headers.origin !== options.origin ||
      req.headers["sec-websocket-protocol"]
    ) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    ws.handleUpgrade(req, socket, head, (socket) => {
      const peer: Peer = {
        socket,
        closed: false,
        frames: 0,
        updates: 0,
        bytes: 0,
        since: Date.now(),
        buffered: 0,
        queued: 0,
      };
      peers.add(peer);
      const client = hp.handleConnection(
        socket,
        new Request(options.origin + yjsPath, { headers: { origin: options.origin } }),
        { peer },
      );
      socket.on("error", () => stop(peer));
      socket.on("close", () => {
        stop(peer);
        peers.delete(peer);
        client.handleClose();
      });
      socket.on("message", (data, binary) => {
        try {
          requireFrame(alive(peer) && binary && Buffer.isBuffer(data));
          const { input, name, type } = message(data);
          if (!peer.roomId) {
            requireFrame(
              type === MessageType.Auth && input.readVarUint() === 0 && data.length <= 4096,
            );
            peer.roomId = name;
          } else {
            requireFrame(peer.roomId === name && type !== MessageType.Auth);
            if (Date.now() - peer.since >= PEER_RATE_WINDOW_MS) {
              peer.frames = peer.bytes = peer.updates = 0;
              peer.since = Date.now();
            }
            peer.bytes += data.length;
            peer.buffered += data.length;
            requireFrame(
              ++peer.queued <= PEER_MAX_QUEUED_FRAMES &&
                ++peer.frames <= PEER_MAX_FRAMES_PER_WINDOW &&
                peer.bytes <= 2 * limits.maxFrameBytes &&
                peer.buffered <= 2 * limits.maxFrameBytes,
            );
          }
          client.handleMessage(data);
        } catch {
          stop(peer);
        }
      });
    });
  });
  return {
    http,
    freeze,
    room: (id: string) => rooms.get(id),
    async destroy() {
      http.close();
      for (const peer of peers) {
        stop(peer);
        peer.socket.terminate();
      }
      ws.close();
      await hp.destroy();
    },
  };
}
