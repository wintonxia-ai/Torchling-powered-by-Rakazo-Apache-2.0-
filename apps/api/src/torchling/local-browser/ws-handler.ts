import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import type {
  WsAuthFrame,
  WsPingFrame,
  WsPongFrame,
  WsResultFrame,
  WsRevokeFrame,
  WsStateSyncFrame,
} from "./protocol.js";
import {
  LOCAL_BROWSER_AUTH_TIMEOUT_MS,
  LOCAL_BROWSER_HEARTBEAT_SEC,
  LOCAL_BROWSER_WS_MAX_PAYLOAD,
  LOCAL_BROWSER_WS_PATH,
  parseAllowedExtensionIds,
  resolveAllowedExtensionOrigin,
} from "./protocol.js";
import type { LocalBrowserRelayRegistry } from "./relay-registry.js";

export interface LocalBrowserWsHandlerOptions {
  relay: LocalBrowserRelayRegistry;
  /** Optional explicit allowlist override; defaults to LOCAL_BROWSER_ALLOWED_EXTENSION_IDS env. */
  allowedExtensionIds?: ReadonlySet<string> | null;
  authTimeoutMs?: number;
  heartbeatMs?: number;
  now?: () => number;
}

function rejectUpgrade(socket: Duplex, statusLine: string): void {
  if (socket.destroyed || socket.writableEnded) return;
  socket.once("error", () => socket.destroy());
  socket.end(`HTTP/1.1 ${statusLine}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

export function createLocalBrowserWsHandler(options: LocalBrowserWsHandlerOptions) {
  const { relay } = options;
  const authTimeoutMs = options.authTimeoutMs ?? LOCAL_BROWSER_AUTH_TIMEOUT_MS;
  const heartbeatMs = options.heartbeatMs ?? LOCAL_BROWSER_HEARTBEAT_SEC * 1000;
  const now = options.now ?? (() => Date.now());

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: LOCAL_BROWSER_WS_MAX_PAYLOAD,
    perMessageDeflate: false,
  });

  const handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): boolean => {
    const rawUrl = req.url ?? "";

    // Reject query strings explicitly with 400 Bad Request (RT-15 / Caddy invariant).
    if (rawUrl.includes("?")) {
      rejectUpgrade(socket, "400 Bad Request");
      return true;
    }

    if (req.method !== "GET" || rawUrl !== LOCAL_BROWSER_WS_PATH) {
      rejectUpgrade(socket, "404 Not Found");
      return true;
    }

    // Extension WS connections must never carry browser cookies.
    if (req.headers.cookie) {
      rejectUpgrade(socket, "400 Bad Request");
      return true;
    }

    const allowedIds =
      options.allowedExtensionIds !== undefined
        ? options.allowedExtensionIds
        : parseAllowedExtensionIds();
    const extensionId = resolveAllowedExtensionOrigin(req.headers.origin, allowedIds);
    if (!extensionId) {
      rejectUpgrade(socket, "403 Forbidden");
      return true;
    }

    socket.once("error", () => socket.destroy());

    wss.handleUpgrade(req, socket, head, (ws) => {
      let authenticatedSessionId: string | null = null;
      let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

      const authTimer = setTimeout(() => {
        if (!authenticatedSessionId && ws.readyState === WebSocket.OPEN) {
          ws.close(1008, "auth_timeout");
        }
      }, authTimeoutMs);
      authTimer.unref?.();

      const cleanup = () => {
        clearTimeout(authTimer);
        if (heartbeatTimer) {
          clearInterval(heartbeatTimer);
          heartbeatTimer = null;
        }
        if (authenticatedSessionId) {
          relay.detachWebSocket(authenticatedSessionId, ws);
        }
      };

      ws.once("error", () => {
        cleanup();
        ws.terminate();
      });

      ws.once("close", cleanup);

      ws.on("message", (raw, isBinary) => {
        if (isBinary) {
          ws.close(1003, "binary_not_allowed");
          return;
        }
        let frame: Record<string, unknown>;
        try {
          const parsed = JSON.parse(raw.toString("utf8"));
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            ws.close(1008, "invalid_frame");
            return;
          }
          frame = parsed as Record<string, unknown>;
        } catch {
          ws.close(1008, "invalid_json");
          return;
        }

        if (!authenticatedSessionId) {
          if (
            frame.type !== "auth" ||
            typeof frame.sessionId !== "string" ||
            typeof frame.timestamp !== "number" ||
            typeof frame.nonce !== "string" ||
            typeof frame.proof !== "string"
          ) {
            ws.close(1008, "auth_required");
            return;
          }
          clearTimeout(authTimer);
          const result = relay.authenticateWebSocket(
            ws,
            frame as unknown as WsAuthFrame,
            extensionId,
          );
          if (!result.ok) {
            ws.close(result.closeCode, result.closeReason);
            return;
          }
          authenticatedSessionId = result.sessionId;
          ws.send(JSON.stringify(result.authOk));

          heartbeatTimer = setInterval(() => {
            if (ws.readyState !== WebSocket.OPEN) return;
            const ping: WsPingFrame = { type: "ping", ts: now() };
            ws.send(JSON.stringify(ping));
          }, heartbeatMs);
          heartbeatTimer.unref?.();
          return;
        }

        switch (frame.type) {
          case "ping": {
            relay.handleHeartbeat(authenticatedSessionId);
            const pong: WsPongFrame = {
              type: "pong",
              ts: typeof frame.ts === "number" ? frame.ts : now(),
            };
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify(pong));
            }
            break;
          }

          case "pong": {
            relay.handleHeartbeat(authenticatedSessionId);
            break;
          }

          case "state_sync": {
            relay.handleStateSync(authenticatedSessionId, frame as unknown as WsStateSyncFrame);
            break;
          }

          case "result": {
            relay.handleResult(authenticatedSessionId, frame as unknown as WsResultFrame);
            break;
          }

          case "revoke": {
            const revoke = frame as unknown as WsRevokeFrame;
            relay.handleWsRevoke(
              authenticatedSessionId,
              typeof revoke.reason === "string" ? revoke.reason : "extension_emergency_stop",
            );
            break;
          }

          default:
            break;
        }
      });
    });

    return true;
  };

  const close = () => {
    for (const client of wss.clients) {
      client.terminate();
    }
    wss.close();
  };

  return { handleUpgrade, close, wss };
}
