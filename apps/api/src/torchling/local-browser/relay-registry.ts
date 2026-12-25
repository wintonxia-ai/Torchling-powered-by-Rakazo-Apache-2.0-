import type { KeyObject, JsonWebKey as NodeJsonWebKey } from "node:crypto";
import { createHmac, randomBytes, randomInt, randomUUID } from "node:crypto";
import type {
  BlindFillPayload,
  DerivedServerSessionKeys,
  LocalBrowserDispatchRequest,
  LocalBrowserDispatchResult,
  LocalBrowserError,
  LocalBrowserGateway,
  LocalBrowserStatusResponse,
  PairCreateResponse,
  PairExchangeResponse,
  WsAuthFrame,
  WsAuthOkFrame,
  WsCommandFrame,
  WsResultFrame,
  WsRevokeFrame,
  WsStateSyncFrame,
} from "./protocol.js";
import {
  deriveServerSessionKeys,
  encryptBlindFillSecret,
  generateServerEcdhKeyPair,
  isValidP256PublicJwk,
  LOCAL_BROWSER_DEFAULT_TIMEOUT_MS,
  LOCAL_BROWSER_ERROR_CODES,
  LOCAL_BROWSER_HARD_TTL_MS,
  LOCAL_BROWSER_HEARTBEAT_SEC,
  LOCAL_BROWSER_MAX_CLOCK_SKEW_MS,
  LOCAL_BROWSER_MAX_ENVELOPE_WINDOW_MS,
  LOCAL_BROWSER_MAX_PAIR_FAILURES,
  LOCAL_BROWSER_PAIR_RATE_LIMIT,
  LOCAL_BROWSER_PAIR_RATE_WINDOW_MS,
  LOCAL_BROWSER_PAIR_TTL_MS,
  LOCAL_BROWSER_REVOKE_SELF_SKEW_MS,
  LOCAL_BROWSER_SLIDING_TTL_MS,
  LOCAL_BROWSER_WS_PATH,
  signCommandEnvelope,
  verifyResultFrame,
  verifyRevokeSelfProof,
  verifyStateSyncFrame,
  verifyWsAuthProof,
  wipeServerSessionKeys,
} from "./protocol.js";

const MAX_PENDING_PAIRS = 2_000;
const MAX_RATE_LIMIT_SLOTS = 10_000;
const AUTH_NONCE_TTL_MS = 60_000;
const SWEEP_INTERVAL_MS = 60_000;

export interface RelaySocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

interface PendingPair {
  codeHash: string;
  userId: string;
  spaceId: string;
  webSessionId: string;
  issuerIp: string | null;
  serverEcdhPrivateKey: KeyObject;
  serverEcdhPublicJwk: NodeJsonWebKey;
  issuedAt: number;
  expiresAt: number;
  failedAttempts: number;
}

interface RateLimitBucket {
  times: number[];
  pending: number;
}

interface ActiveLocalBrowserSession {
  sessionId: string;
  userId: string;
  spaceId: string;
  webSessionId: string;
  extensionId: string;
  extensionVersion: string;
  keys: DerivedServerSessionKeys;
  ws: RelaySocketLike | null;
  wsConnected: boolean;
  createdAt: number;
  connectedAt: number | null;
  lastActivityAt: number;
  expiresAt: number;
  hardExpiresAt: number;
  activeOrigin: string | null;
  allowedOrigins: string[];
  pendingWriteConfirm: boolean;
}

interface InFlightCall {
  callId: string;
  sessionId: string;
  userId: string;
  resolve: (result: LocalBrowserDispatchResult) => void;
  timer: ReturnType<typeof setTimeout>;
  cleanupAbort?: () => void;
}

interface EmergencyStopMarker {
  sessionId: string;
  spaceId: string;
  revokedAt: number;
}

export interface LocalBrowserRelayOptions {
  now?: () => number;
  /** Optional read-only check against existing public.session before dispatching a tool call. */
  verifyWebSession?: (userId: string, webSessionId: string) => Promise<boolean>;
  /** Disable background sweep timer (useful in deterministic unit tests). */
  disableSweepTimer?: boolean;
}

export type CreatePairCodeResult =
  | { ok: true; data: PairCreateResponse }
  | {
      ok: false;
      status: 429;
      code: "E_PAIR_RATE_LIMITED";
      message: string;
      retryAfterSeconds: number;
    };

export type ExchangePairCodeResult =
  | { ok: true; data: PairExchangeResponse }
  | {
      ok: false;
      status: 400 | 401 | 429;
      code: "E_PAIR_INVALID_OR_EXPIRED" | "E_PAIR_RATE_LIMITED";
      message: string;
      retryAfterSeconds?: number;
    };

export type AuthenticateSocketResult =
  | { ok: true; sessionId: string; authOk: WsAuthOkFrame }
  | {
      ok: false;
      closeCode: number;
      closeReason: string;
      code:
        | "E_EMERGENCY_STOPPED"
        | "E_ENVELOPE_INVALID_SIG"
        | "E_ENVELOPE_EXPIRED"
        | "E_NONCE_REPLAY";
    };

export type RevokeSelfResult =
  | { ok: true; sessionId: string }
  | { ok: false; status: 400 | 401; code: string; message: string };

/**
 * Strict 0-SQL single-replica in-memory relay registry for Torchling Local Chrome Extension.
 * Holds ephemeral pairing tickets, rate-limit windows, ECDH-derived session keys,
 * active WSS links, revoked session IDs, and transient in-flight call promises.
 * Never writes DOM, form values, or secrets to disk or database.
 */
export class LocalBrowserRelayRegistry implements LocalBrowserGateway {
  private readonly now: () => number;
  private readonly verifyWebSession?: (userId: string, webSessionId: string) => Promise<boolean>;
  private readonly ephemeralSalt = randomBytes(32);

  private readonly pendingPairs = new Map<string, PendingPair>();
  private readonly pendingPairByUser = new Map<string, string>();
  private readonly pairRateLimit = new Map<string, RateLimitBucket>();
  private readonly activeSessions = new Map<string, ActiveLocalBrowserSession>();
  private readonly sessionIdByUser = new Map<string, string>();
  private readonly revokedSessions = new Map<string, number>();
  private readonly emergencyStoppedByUser = new Map<string, EmergencyStopMarker>();
  private readonly authNonces = new Map<string, number>();
  private readonly inFlightCalls = new Map<string, InFlightCall>();
  private sweepTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: LocalBrowserRelayOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.verifyWebSession = options.verifyWebSession;
    if (!options.disableSweepTimer) {
      this.sweepTimer = setInterval(() => this.sweepExpired(), SWEEP_INTERVAL_MS);
      this.sweepTimer.unref();
    }
  }

  private hashCode(code: string): string {
    return createHmac("sha256", this.ephemeralSalt).update(code, "utf8").digest("hex");
  }

  private checkAndRecordRateLimit(
    key: string,
    recordAttempt: boolean,
  ): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
    const currentMs = this.now();
    let bucket = this.pairRateLimit.get(key);
    if (bucket) {
      bucket.times = bucket.times.filter((t) => currentMs - t < LOCAL_BROWSER_PAIR_RATE_WINDOW_MS);
      // Touch for LRU ordering
      this.pairRateLimit.delete(key);
      this.pairRateLimit.set(key, bucket);
    } else {
      if (this.pairRateLimit.size >= MAX_RATE_LIMIT_SLOTS) {
        const oldestKey = this.pairRateLimit.keys().next().value;
        if (oldestKey !== undefined) this.pairRateLimit.delete(oldestKey);
      }
      bucket = { times: [], pending: 0 };
      this.pairRateLimit.set(key, bucket);
    }

    if (bucket.times.length + bucket.pending >= LOCAL_BROWSER_PAIR_RATE_LIMIT) {
      const oldest = bucket.times[0] ?? currentMs;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + LOCAL_BROWSER_PAIR_RATE_WINDOW_MS - currentMs) / 1000),
      );
      return { allowed: false, retryAfterSeconds };
    }

    if (recordAttempt) {
      bucket.times.push(currentMs);
    }
    return { allowed: true };
  }

  private removePendingPair(codeHash: string): void {
    const existing = this.pendingPairs.get(codeHash);
    if (!existing) return;
    this.pendingPairs.delete(codeHash);
    if (this.pendingPairByUser.get(existing.userId) === codeHash) {
      this.pendingPairByUser.delete(existing.userId);
    }
  }

  private sweepExpired(): void {
    const currentMs = this.now();
    for (const [hash, pair] of this.pendingPairs) {
      if (currentMs >= pair.expiresAt) {
        this.removePendingPair(hash);
      }
    }
    for (const [key, bucket] of this.pairRateLimit) {
      bucket.times = bucket.times.filter((t) => currentMs - t < LOCAL_BROWSER_PAIR_RATE_WINDOW_MS);
      if (bucket.pending === 0 && bucket.times.length === 0) {
        this.pairRateLimit.delete(key);
      }
    }
    for (const [sessionId, session] of this.activeSessions) {
      if (currentMs >= session.expiresAt || currentMs >= session.hardExpiresAt) {
        this.expireSession(sessionId, "session_expired");
      }
    }
    for (const [sessionId, revokedAt] of this.revokedSessions) {
      if (currentMs - revokedAt >= LOCAL_BROWSER_HARD_TTL_MS) {
        this.revokedSessions.delete(sessionId);
      }
    }
    for (const [userId, marker] of this.emergencyStoppedByUser) {
      if (currentMs - marker.revokedAt >= LOCAL_BROWSER_HARD_TTL_MS) {
        this.emergencyStoppedByUser.delete(userId);
      }
    }
    for (const [nonceKey, seenAt] of this.authNonces) {
      if (currentMs - seenAt >= AUTH_NONCE_TTL_MS) {
        this.authNonces.delete(nonceKey);
      }
    }
  }

  private expireSession(sessionId: string, reason: string): void {
    const session = this.activeSessions.get(sessionId);
    if (!session) return;
    this.activeSessions.delete(sessionId);
    if (this.sessionIdByUser.get(session.userId) === sessionId) {
      this.sessionIdByUser.delete(session.userId);
    }
    this.abortInFlightForSession(sessionId, {
      code: LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
      message: `Local browser session expired (${reason})`,
    });
    if (session.ws) {
      try {
        session.ws.close(4001, reason);
      } catch {
        // ignore close errors
      }
      session.ws = null;
      session.wsConnected = false;
    }
    wipeServerSessionKeys(session.keys);
  }

  private abortInFlightForSession(sessionId: string, error: LocalBrowserError): number {
    let count = 0;
    for (const [callId, entry] of this.inFlightCalls) {
      if (entry.sessionId !== sessionId) continue;
      clearTimeout(entry.timer);
      entry.cleanupAbort?.();
      this.inFlightCalls.delete(callId);
      entry.resolve({ ok: false, error });
      count += 1;
    }
    return count;
  }

  createPairCode(input: {
    userId: string;
    spaceId: string;
    webSessionId: string;
    clientIp?: string | null;
  }): CreatePairCodeResult {
    this.sweepExpired();
    const rate = this.checkAndRecordRateLimit(`pair:user:${input.userId}`, true);
    if (!rate.allowed) {
      return {
        ok: false,
        status: 429,
        code: LOCAL_BROWSER_ERROR_CODES.PAIR_RATE_LIMITED,
        message: "配对码生成过于频繁，请 1 分钟后再试。",
        retryAfterSeconds: rate.retryAfterSeconds,
      };
    }

    // Overwrite and burn any previous pending code for this user (max 1 pending per user).
    const previousHash = this.pendingPairByUser.get(input.userId);
    if (previousHash) {
      this.removePendingPair(previousHash);
    }

    // Enforce global cap of 2,000 pending pairs.
    if (this.pendingPairs.size >= MAX_PENDING_PAIRS) {
      const oldestHash = this.pendingPairs.keys().next().value;
      if (oldestHash !== undefined) {
        this.removePendingPair(oldestHash);
      }
    }

    let code = "";
    let codeHash = "";
    for (let attempt = 0; attempt < 8; attempt += 1) {
      code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      codeHash = this.hashCode(code);
      if (!this.pendingPairs.has(codeHash)) break;
    }

    const { privateKey, publicKeyJwk } = generateServerEcdhKeyPair();
    const issuedAt = this.now();
    const expiresAt = issuedAt + LOCAL_BROWSER_PAIR_TTL_MS;

    const record: PendingPair = {
      codeHash,
      userId: input.userId,
      spaceId: input.spaceId,
      webSessionId: input.webSessionId,
      issuerIp: input.clientIp?.trim() || null,
      serverEcdhPrivateKey: privateKey,
      serverEcdhPublicJwk: publicKeyJwk,
      issuedAt,
      expiresAt,
      failedAttempts: 0,
    };

    this.pendingPairs.set(codeHash, record);
    this.pendingPairByUser.set(input.userId, codeHash);

    return {
      ok: true,
      data: {
        code,
        expiresAt: new Date(expiresAt).toISOString(),
        expiresInSec: Math.round(LOCAL_BROWSER_PAIR_TTL_MS / 1000),
        wsPath: LOCAL_BROWSER_WS_PATH,
      },
    };
  }

  exchangePairCode(input: {
    code: string;
    extensionId: string;
    extensionVersion: string;
    clientPubKeyJwk: NodeJsonWebKey;
    clientIp?: string | null;
  }): ExchangePairCodeResult {
    this.sweepExpired();
    const ipKey = `exchange:ip:${input.clientIp?.trim() || "unknown"}`;
    const rate = this.checkAndRecordRateLimit(ipKey, true);
    if (!rate.allowed) {
      return {
        ok: false,
        status: 429,
        code: LOCAL_BROWSER_ERROR_CODES.PAIR_RATE_LIMITED,
        message: "配对尝试过于频繁，请 1 分钟后再试。",
        retryAfterSeconds: rate.retryAfterSeconds,
      };
    }

    const normalizedCode = input.code.trim();
    const normalizedIp = input.clientIp?.trim() || null;

    const failInvalid = (): ExchangePairCodeResult => ({
      ok: false,
      status: 400,
      code: LOCAL_BROWSER_ERROR_CODES.PAIR_INVALID_OR_EXPIRED,
      message: "配对码无效、已过期或已失效，请在 Web 端重新生成。",
    });

    if (!/^\d{6}$/.test(normalizedCode) || !isValidP256PublicJwk(input.clientPubKeyJwk)) {
      this.recordFailedCodeAttempt(normalizedIp);
      return failInvalid();
    }

    const codeHash = this.hashCode(normalizedCode);
    const pending = this.pendingPairs.get(codeHash);
    const currentMs = this.now();

    if (!pending || currentMs >= pending.expiresAt) {
      if (pending) this.removePendingPair(codeHash);
      this.recordFailedCodeAttempt(normalizedIp);
      return failInvalid();
    }

    // Consume one-time pairing code immediately (burn on first valid exchange).
    this.removePendingPair(codeHash);

    const sessionId = `lbs_${randomUUID().replace(/-/g, "")}`;
    let keys: DerivedServerSessionKeys;
    try {
      keys = deriveServerSessionKeys(
        pending.serverEcdhPrivateKey,
        input.clientPubKeyJwk,
        sessionId,
      );
    } catch {
      return failInvalid();
    }

    // Phase 1 invariant: max 1 active session per userId. Auto-revoke previous session.
    const previousSessionId = this.sessionIdByUser.get(pending.userId);
    if (previousSessionId) {
      this.revokeSession(previousSessionId, "replaced_by_new_pair", false);
    }

    // Clear prior emergency-stop block now that the user explicitly paired a new session.
    this.emergencyStoppedByUser.delete(pending.userId);

    const createdAt = currentMs;
    const expiresAt = createdAt + LOCAL_BROWSER_SLIDING_TTL_MS;
    const hardExpiresAt = createdAt + LOCAL_BROWSER_HARD_TTL_MS;

    const session: ActiveLocalBrowserSession = {
      sessionId,
      userId: pending.userId,
      spaceId: pending.spaceId,
      webSessionId: pending.webSessionId,
      extensionId: input.extensionId,
      extensionVersion: input.extensionVersion,
      keys,
      ws: null,
      wsConnected: false,
      createdAt,
      connectedAt: null,
      lastActivityAt: createdAt,
      expiresAt,
      hardExpiresAt,
      activeOrigin: null,
      allowedOrigins: [],
      pendingWriteConfirm: false,
    };

    this.activeSessions.set(sessionId, session);
    this.sessionIdByUser.set(pending.userId, sessionId);

    return {
      ok: true,
      data: {
        sessionId,
        serverPubKeyJwk: pending.serverEcdhPublicJwk,
        expiresAt: new Date(expiresAt).toISOString(),
        hardExpiresAt: new Date(hardExpiresAt).toISOString(),
        heartbeatSec: LOCAL_BROWSER_HEARTBEAT_SEC,
      },
    };
  }

  /**
   * Tracks wrong pairing-code attempts against matching pending pairs (3 strikes burns the code).
   * Scoped by issuerIp when present to prevent cross-user DoS while still burning on 3 wrong tries.
   */
  private recordFailedCodeAttempt(clientIp: string | null): void {
    for (const [hash, pair] of [...this.pendingPairs.entries()]) {
      const sameOriginHost =
        pair.issuerIp === null || clientIp === null || pair.issuerIp === clientIp;
      if (!sameOriginHost) continue;
      pair.failedAttempts += 1;
      if (pair.failedAttempts >= LOCAL_BROWSER_MAX_PAIR_FAILURES) {
        this.removePendingPair(hash);
      }
    }
  }

  authenticateWebSocket(
    ws: RelaySocketLike,
    frame: WsAuthFrame,
    extensionId: string,
  ): AuthenticateSocketResult {
    this.sweepExpired();
    const { sessionId, timestamp, nonce, proof } = frame;

    if (this.revokedSessions.has(sessionId)) {
      return {
        ok: false,
        closeCode: 4403,
        closeReason: LOCAL_BROWSER_ERROR_CODES.EMERGENCY_STOPPED,
        code: LOCAL_BROWSER_ERROR_CODES.EMERGENCY_STOPPED,
      };
    }

    const session = this.activeSessions.get(sessionId);
    if (!session || session.extensionId !== extensionId) {
      return {
        ok: false,
        closeCode: 1008,
        closeReason: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG,
        code: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG,
      };
    }

    const currentMs = this.now();
    if (currentMs >= session.expiresAt || currentMs >= session.hardExpiresAt) {
      this.expireSession(sessionId, "session_expired");
      return {
        ok: false,
        closeCode: 1008,
        closeReason: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_EXPIRED,
        code: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_EXPIRED,
      };
    }

    if (
      !Number.isFinite(timestamp) ||
      Math.abs(currentMs - timestamp) > LOCAL_BROWSER_MAX_CLOCK_SKEW_MS
    ) {
      return {
        ok: false,
        closeCode: 1008,
        closeReason: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_EXPIRED,
        code: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_EXPIRED,
      };
    }

    if (!nonce || typeof nonce !== "string" || nonce.length < 16 || nonce.length > 128) {
      return {
        ok: false,
        closeCode: 1008,
        closeReason: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG,
        code: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG,
      };
    }

    const nonceKey = `${sessionId}:${nonce}`;
    if (this.authNonces.has(nonceKey)) {
      return {
        ok: false,
        closeCode: 1008,
        closeReason: LOCAL_BROWSER_ERROR_CODES.NONCE_REPLAY,
        code: LOCAL_BROWSER_ERROR_CODES.NONCE_REPLAY,
      };
    }

    if (!verifyWsAuthProof(session.keys.kAuth, sessionId, timestamp, nonce, proof)) {
      return {
        ok: false,
        closeCode: 1008,
        closeReason: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG,
        code: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG,
      };
    }

    this.authNonces.set(nonceKey, currentMs);

    // Replace any stale socket attached to this same session.
    if (session.ws && session.ws !== ws) {
      try {
        session.ws.close(1000, "replaced");
      } catch {
        // ignore
      }
    }

    session.ws = ws;
    session.wsConnected = true;
    session.connectedAt ??= currentMs;
    this.touchSession(session, currentMs);

    return {
      ok: true,
      sessionId,
      authOk: {
        type: "auth_ok",
        sessionId,
        heartbeatSec: LOCAL_BROWSER_HEARTBEAT_SEC,
        expiresAt: new Date(session.expiresAt).toISOString(),
      },
    };
  }

  private touchSession(session: ActiveLocalBrowserSession, currentMs = this.now()): void {
    session.lastActivityAt = currentMs;
    session.expiresAt = Math.min(currentMs + LOCAL_BROWSER_SLIDING_TTL_MS, session.hardExpiresAt);
  }

  detachWebSocket(sessionId: string, ws: RelaySocketLike): void {
    const session = this.activeSessions.get(sessionId);
    if (!session || session.ws !== ws) return;
    session.ws = null;
    session.wsConnected = false;
    this.abortInFlightForSession(sessionId, {
      code: LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
      message: "本机 Chrome 扩展连接已断开。",
    });
  }

  handleHeartbeat(sessionId: string): void {
    const session = this.activeSessions.get(sessionId);
    if (!session) return;
    this.touchSession(session);
  }

  handleStateSync(sessionId: string, frame: WsStateSyncFrame): boolean {
    const session = this.activeSessions.get(sessionId);
    if (!session || frame.sessionId !== sessionId) return false;
    if (!verifyStateSyncFrame(session.keys.kRes, frame)) return false;
    session.activeOrigin = typeof frame.activeOrigin === "string" ? frame.activeOrigin : null;
    session.allowedOrigins = Array.isArray(frame.allowedOrigins)
      ? frame.allowedOrigins.filter((item): item is string => typeof item === "string").slice(0, 64)
      : [];
    session.pendingWriteConfirm = Boolean(frame.pendingWriteConfirm);
    this.touchSession(session);
    return true;
  }

  handleResult(sessionId: string, frame: WsResultFrame): boolean {
    const session = this.activeSessions.get(sessionId);
    if (!session || frame.sessionId !== sessionId) return false;
    if (!verifyResultFrame(session.keys.kRes, frame)) return false;

    this.touchSession(session);
    const pending = this.inFlightCalls.get(frame.callId);
    if (!pending || pending.sessionId !== sessionId) return false;

    clearTimeout(pending.timer);
    pending.cleanupAbort?.();
    this.inFlightCalls.delete(frame.callId);

    if (frame.ok) {
      pending.resolve({
        ok: true,
        sessionId,
        callId: frame.callId,
        origin: typeof frame.origin === "string" ? frame.origin : null,
        data: frame.data,
      });
    } else {
      pending.resolve({
        ok: false,
        error: frame.error ?? {
          code: LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
          message: "Local browser extension returned an error",
        },
      });
    }
    return true;
  }

  handleWsRevoke(sessionId: string, reason = "extension_emergency_stop"): void {
    this.revokeSession(sessionId, reason, true);
  }

  revokeSelf(input: {
    sessionId: string;
    timestamp: number;
    proof: string;
    extensionId: string;
    reason?: string;
  }): RevokeSelfResult {
    this.sweepExpired();
    const currentMs = this.now();
    if (
      !Number.isFinite(input.timestamp) ||
      Math.abs(currentMs - input.timestamp) > LOCAL_BROWSER_REVOKE_SELF_SKEW_MS
    ) {
      return {
        ok: false,
        status: 400,
        code: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_EXPIRED,
        message: "Revoke timestamp outside allowed skew window",
      };
    }

    const session = this.activeSessions.get(input.sessionId);
    if (!session || session.extensionId !== input.extensionId) {
      return {
        ok: false,
        status: 401,
        code: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG,
        message: "Invalid session or extension identity",
      };
    }

    if (!verifyRevokeSelfProof(session.keys.kAuth, input.sessionId, input.timestamp, input.proof)) {
      return {
        ok: false,
        status: 401,
        code: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG,
        message: "Invalid revoke proof",
      };
    }

    this.revokeSession(input.sessionId, input.reason ?? "extension_emergency_stop", true);
    return { ok: true, sessionId: input.sessionId };
  }

  revokeSession(
    sessionId: string,
    reason = "user_emergency_stop",
    markEmergencyStop = true,
  ): boolean {
    const currentMs = this.now();
    const session = this.activeSessions.get(sessionId);
    this.revokedSessions.set(sessionId, currentMs);

    if (!session) return false;

    this.activeSessions.delete(sessionId);
    if (this.sessionIdByUser.get(session.userId) === sessionId) {
      this.sessionIdByUser.delete(session.userId);
    }

    if (markEmergencyStop) {
      this.emergencyStoppedByUser.set(session.userId, {
        sessionId,
        spaceId: session.spaceId,
        revokedAt: currentMs,
      });
    }

    // Abort all in-flight calls immediately with E_EMERGENCY_STOPPED.
    this.abortInFlightForSession(sessionId, {
      code: LOCAL_BROWSER_ERROR_CODES.EMERGENCY_STOPPED,
      message: `本机 Chrome 会话已触发急停吊销（${reason}）。`,
    });

    // Notify extension over WSS and close socket with 4403.
    const ws = session.ws;
    session.ws = null;
    session.wsConnected = false;
    if (ws) {
      try {
        if (ws.readyState === 1) {
          const frame: WsRevokeFrame = {
            type: "revoke",
            sessionId,
            reason,
            ts: currentMs,
          };
          ws.send(JSON.stringify(frame));
        }
      } catch {
        // ignore send errors during teardown
      }
      try {
        ws.close(4403, "revoked");
      } catch {
        // ignore close errors during teardown
      }
    }

    wipeServerSessionKeys(session.keys);
    return true;
  }

  revokeForUserSpace(
    userId: string,
    spaceId: string,
    sessionId?: string,
    reason = "user_emergency_stop",
  ): string | null {
    this.sweepExpired();
    if (sessionId) {
      const target = this.activeSessions.get(sessionId);
      if (target && target.userId === userId && target.spaceId === spaceId) {
        this.revokeSession(sessionId, reason, true);
        return sessionId;
      }
      if (this.revokedSessions.has(sessionId)) {
        return sessionId;
      }
      return null;
    }

    const activeId = this.sessionIdByUser.get(userId);
    if (!activeId) return null;
    const session = this.activeSessions.get(activeId);
    if (!session || session.spaceId !== spaceId) return null;
    this.revokeSession(activeId, reason, true);
    return activeId;
  }

  revokeByWebSession(userId: string, webSessionId: string, reason = "web_session_ended"): void {
    const activeId = this.sessionIdByUser.get(userId);
    if (activeId) {
      const session = this.activeSessions.get(activeId);
      if (session && session.webSessionId === webSessionId) {
        this.revokeSession(activeId, reason, true);
      }
    }
    const pendingHash = this.pendingPairByUser.get(userId);
    if (pendingHash) {
      const pending = this.pendingPairs.get(pendingHash);
      if (pending && pending.webSessionId === webSessionId) {
        this.removePendingPair(pendingHash);
      }
    }
  }

  revokeByUser(userId: string, reason = "user_revoked"): void {
    const activeId = this.sessionIdByUser.get(userId);
    if (activeId) {
      this.revokeSession(activeId, reason, true);
    }
    const pendingHash = this.pendingPairByUser.get(userId);
    if (pendingHash) {
      this.removePendingPair(pendingHash);
    }
  }

  isSessionRevoked(sessionId: string): boolean {
    return this.revokedSessions.has(sessionId);
  }

  getStatus(scope: { userId: string; spaceId: string }): LocalBrowserStatusResponse {
    this.sweepExpired();
    const sessionId = this.sessionIdByUser.get(scope.userId);
    if (!sessionId) {
      return {
        connected: false,
        activeOrigin: null,
        allowedOrigins: [],
        pendingWriteConfirm: false,
      };
    }
    const session = this.activeSessions.get(sessionId);
    if (!session || session.spaceId !== scope.spaceId) {
      return {
        connected: false,
        activeOrigin: null,
        allowedOrigins: [],
        pendingWriteConfirm: false,
      };
    }
    const connected = Boolean(session.wsConnected && session.ws && session.ws.readyState === 1);
    return {
      connected,
      sessionId: session.sessionId,
      extensionVersion: session.extensionVersion,
      activeOrigin: session.activeOrigin,
      allowedOrigins: [...session.allowedOrigins],
      pendingWriteConfirm: session.pendingWriteConfirm,
      connectedAt: session.connectedAt ? new Date(session.connectedAt).toISOString() : undefined,
      expiresAt: new Date(session.expiresAt).toISOString(),
    };
  }

  async dispatch(
    request: LocalBrowserDispatchRequest,
    signal?: AbortSignal,
  ): Promise<LocalBrowserDispatchResult> {
    this.sweepExpired();

    if (request.sessionId && this.revokedSessions.has(request.sessionId)) {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.EMERGENCY_STOPPED,
          message: "该本机 Chrome 会话已急停吊销，请重新配对。",
        },
      };
    }

    const activeId = request.sessionId ?? this.sessionIdByUser.get(request.userId);
    const session = activeId ? this.activeSessions.get(activeId) : undefined;

    if (!session) {
      const stopped = this.emergencyStoppedByUser.get(request.userId);
      if (stopped && stopped.spaceId === request.spaceId) {
        return {
          ok: false,
          error: {
            code: LOCAL_BROWSER_ERROR_CODES.EMERGENCY_STOPPED,
            message: "本机 Chrome 会话已急停吊销，请重新配对后再使用。",
          },
        };
      }
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
          message: "本机 Chrome 扩展未连接。",
        },
      };
    }

    // Strict session ownership binding: userId + spaceId must match.
    if (session.userId !== request.userId || session.spaceId !== request.spaceId) {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN,
          message: "本机 Chrome 会话归属与当前个人空间不匹配。",
        },
      };
    }

    const currentMs = this.now();
    if (currentMs >= session.expiresAt || currentMs >= session.hardExpiresAt) {
      this.expireSession(session.sessionId, "session_expired");
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
          message: "本机 Chrome 会话已过期，请重新配对。",
        },
      };
    }

    // Verify underlying Web session is still active (reads existing public.session, 0 new SQL).
    if (this.verifyWebSession) {
      const stillSignedIn = await this.verifyWebSession(session.userId, session.webSessionId).catch(
        () => false,
      );
      if (!stillSignedIn) {
        this.revokeSession(session.sessionId, "web_session_expired", true);
        return {
          ok: false,
          error: {
            code: LOCAL_BROWSER_ERROR_CODES.EMERGENCY_STOPPED,
            message: "Web 登录态已失效，本机 Chrome 会话已自动吊销。",
          },
        };
      }
    }

    if (!session.wsConnected || !session.ws || session.ws.readyState !== 1) {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
          message: "本机 Chrome 扩展当前离线或 WSS 已断开。",
        },
      };
    }

    if (signal?.aborted) {
      return {
        ok: false,
        error: {
          code: LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
          message: "本机 Chrome 调用已取消。",
        },
      };
    }

    const callId = `call_${randomUUID().replace(/-/g, "")}`;
    const issuedAt = this.now();
    const expiresAt = issuedAt + LOCAL_BROWSER_MAX_ENVELOPE_WINDOW_MS;
    const nonce = randomBytes(16).toString("hex");

    let targetOrigin: string;
    let wirePayload: unknown;

    if (request.action === "local_browser_blind_fill") {
      if (!request.blindFill) {
        return {
          ok: false,
          error: {
            code: LOCAL_BROWSER_ERROR_CODES.BLIND_FILL_ORIGIN_MISMATCH,
            message: "Missing blind fill payload",
          },
        };
      }
      targetOrigin = request.blindFill.expectedOrigin;
      const encrypted = encryptBlindFillSecret(session.keys.kFill, request.blindFill.plaintext, {
        sessionId: session.sessionId,
        callId,
        expectedOrigin: targetOrigin,
        ref: request.blindFill.ref,
      });
      const blindFillPayload: BlindFillPayload = {
        ref: request.blindFill.ref,
        expectedOrigin: targetOrigin,
        fieldKind: request.blindFill.fieldKind,
        hidden: request.blindFill.hidden,
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        tag: encrypted.tag,
      };
      wirePayload = blindFillPayload;
    } else if (request.action === "local_browser_snapshot") {
      targetOrigin = request.origin ?? "*";
      wirePayload = request.payload ?? {};
    } else {
      targetOrigin = request.origin ?? session.activeOrigin ?? "";
      if (!targetOrigin) {
        return {
          ok: false,
          error: {
            code: LOCAL_BROWSER_ERROR_CODES.ORIGIN_NOT_ALLOWED,
            message: "当前未授权任何活动站点，请先在 Chrome 扩展中授权当前站点。",
          },
        };
      }
      wirePayload = request.payload ?? {};
    }

    const envelope = signCommandEnvelope(
      session.keys.kCmd,
      {
        sessionId: session.sessionId,
        callId,
        nonce,
        issuedAt,
        expiresAt,
        origin: targetOrigin,
        action: request.action,
      },
      wirePayload,
    );

    const frame: WsCommandFrame = {
      type: "command",
      envelope,
      payload: wirePayload,
    };

    const timeoutMs = request.timeoutMs ?? LOCAL_BROWSER_DEFAULT_TIMEOUT_MS;

    return new Promise<LocalBrowserDispatchResult>((resolve) => {
      const timer = setTimeout(() => {
        const entry = this.inFlightCalls.get(callId);
        if (!entry) return;
        entry.cleanupAbort?.();
        this.inFlightCalls.delete(callId);
        resolve({
          ok: false,
          error: {
            code: LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
            message: "本机 Chrome 扩展响应超时。",
          },
        });
      }, timeoutMs);
      timer.unref?.();

      let cleanupAbort: (() => void) | undefined;
      if (signal) {
        const onAbort = () => {
          const entry = this.inFlightCalls.get(callId);
          if (!entry) return;
          clearTimeout(entry.timer);
          this.inFlightCalls.delete(callId);
          resolve({
            ok: false,
            error: {
              code: LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
              message: "本机 Chrome 调用已中止。",
            },
          });
        };
        signal.addEventListener("abort", onAbort, { once: true });
        cleanupAbort = () => signal.removeEventListener("abort", onAbort);
      }

      this.inFlightCalls.set(callId, {
        callId,
        sessionId: session.sessionId,
        userId: session.userId,
        resolve,
        timer,
        cleanupAbort,
      });

      try {
        session.ws!.send(JSON.stringify(frame));
        this.touchSession(session, issuedAt);
      } catch {
        clearTimeout(timer);
        cleanupAbort?.();
        this.inFlightCalls.delete(callId);
        resolve({
          ok: false,
          error: {
            code: LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
            message: "发送指令至本机 Chrome 扩展失败。",
          },
        });
      }
    });
  }

  dispose(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    for (const sessionId of [...this.activeSessions.keys()]) {
      this.expireSession(sessionId, "server_shutdown");
    }
    this.pendingPairs.clear();
    this.pendingPairByUser.clear();
    this.pairRateLimit.clear();
    this.revokedSessions.clear();
    this.emergencyStoppedByUser.clear();
    this.authNonces.clear();
  }
}
