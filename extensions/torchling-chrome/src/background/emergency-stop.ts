import { buildRevokeSelfProof } from "../protocol/crypto.ts";
import type {
  ChromeApiLike,
  LocalBrowserError,
  RevokeSelfRequest,
  WebSocketLike,
  WsRevokeFrame,
} from "../protocol/types.ts";
import { LOCAL_BROWSER_ERROR_CODES } from "../protocol/types.ts";
import type { SecurityGate } from "./security-gate.ts";
import type { SessionStore } from "./session-store.ts";

export interface EmergencyStopDeps {
  chromeApi: ChromeApiLike;
  store: SessionStore;
  securityGate: SecurityGate;
  getWebSocket: () => WebSocketLike | null;
  clearWebSocket: () => void;
  abortInFlightCommands: (error: LocalBrowserError) => number;
  fetchFn: typeof fetch;
  now?: () => number;
}

export interface EmergencyStopReport {
  elapsedMs: number;
  reason: string;
  revokedSessionId: string | null;
  abortedCommandCount: number;
  abortedTabId: number | null;
  wsClosed: boolean;
  revokeSelfSent: boolean;
  removedOrigins: string[];
  badgeUpdated: boolean;
}

/**
 * 100ms atomic red emergency stop pipeline.
 * Runs all teardown actions concurrently so no slow channel can block local key
 * wipe, permission revocation, or tab abort.
 */
export async function executeEmergencyStop(
  deps: EmergencyStopDeps,
  reason = "emergency_stop",
): Promise<EmergencyStopReport> {
  const nowFn = deps.now ?? (() => Date.now());
  const startedAt = nowFn();

  // 1. Capture live state before synchronous wipe
  const sessionId = deps.store.getSessionId();
  const keys = deps.store.getKeys();
  const kAuth = keys?.kAuth ?? null;
  const serverBaseUrl = deps.store.getServerBaseUrl();
  const controlledTabId = deps.store.getControlledTabId();
  const allowedOrigins = deps.store.getAllowedOrigins();
  const ws = deps.getWebSocket();

  // 2. Synchronously flip emergency-stopped state, revoke sessionId, clear nonces,
  //    and reject every in-flight command promise with E_EMERGENCY_STOPPED.
  deps.store.setEmergencyStopped(true);
  deps.store.markSessionRevoked(sessionId);
  deps.store.setConnected(false);
  deps.store.setPendingWriteConfirm(false);
  deps.securityGate.clearNonces();
  deps.clearWebSocket();

  const stopError: LocalBrowserError = {
    code: LOCAL_BROWSER_ERROR_CODES.EMERGENCY_STOPPED,
    message: `Emergency stop triggered (${reason})`,
  };
  const abortedCommandCount = deps.abortInFlightCommands(stopError);

  // Pre-compute revoke-self HMAC proof before wiping key memory
  const timestamp = nowFn();
  const revokeProofPromise =
    sessionId && kAuth ? buildRevokeSelfProof(kAuth, sessionId, timestamp) : Promise.resolve(null);

  // 3. Fire all cleanup steps concurrently
  let wsClosed = false;
  let revokeSelfSent = false;
  let badgeUpdated = false;

  const abortTabTask = async (): Promise<void> => {
    if (controlledTabId === null) {
      return;
    }
    await deps.chromeApi.tabs.sendMessage(controlledTabId, {
      type: "TORCHLING_ABORT_NOW",
      reason,
    });
  };

  const closeWsTask = async (): Promise<void> => {
    if (!ws) {
      return;
    }
    if (sessionId && ws.readyState === 1) {
      const revokeFrame: WsRevokeFrame = {
        type: "revoke",
        sessionId,
        reason,
        ts: timestamp,
      };
      ws.send(JSON.stringify(revokeFrame));
    }
    ws.close(4000, "emergency_stop");
    wsClosed = true;
  };

  const revokeSelfTask = async (): Promise<void> => {
    const proof = await revokeProofPromise;
    if (!sessionId || !proof) {
      return;
    }
    const body: RevokeSelfRequest = {
      sessionId,
      timestamp,
      reason: "extension_emergency_stop",
    };
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 80);
    try {
      await deps.fetchFn(`${serverBaseUrl}/api/v1/torchling/local-browser/revoke-self`, {
        method: "POST",
        credentials: "omit",
        keepalive: true,
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "X-Local-Browser-Session": sessionId,
          "X-Local-Browser-Proof": proof,
        },
        body: JSON.stringify(body),
      });
      revokeSelfSent = true;
    } finally {
      clearTimeout(timeoutId);
    }
  };

  const clearStoreTask = async (): Promise<void> => {
    // Wait for proof derivation (takes < 0.3ms) so key bytes aren't zeroed mid-HMAC
    await revokeProofPromise;
    await deps.store.clearAllSessionData(true);
  };

  const removePermissionsTask = async (): Promise<void> => {
    if (allowedOrigins.length === 0) {
      return;
    }
    const originPatterns = allowedOrigins.map((origin) => `${origin}/*`);
    await deps.chromeApi.permissions.remove({ origins: originPatterns });
  };

  const updateBadgeTask = async (): Promise<void> => {
    await Promise.all([
      deps.chromeApi.action.setBadgeText({ text: "停" }),
      deps.chromeApi.action.setBadgeBackgroundColor({ color: "#6b7280" }),
      deps.chromeApi.action.setTitle({ title: "Torchling 本机协同（已断连）" }),
    ]);
    badgeUpdated = true;
  };

  await Promise.allSettled([
    abortTabTask(),
    closeWsTask(),
    revokeSelfTask(),
    clearStoreTask(),
    removePermissionsTask(),
    updateBadgeTask(),
  ]);

  const elapsedMs = Math.max(0, nowFn() - startedAt);
  return {
    elapsedMs,
    reason,
    revokedSessionId: sessionId,
    abortedCommandCount,
    abortedTabId: controlledTabId,
    wsClosed,
    revokeSelfSent,
    removedOrigins: allowedOrigins,
    badgeUpdated,
  };
}
