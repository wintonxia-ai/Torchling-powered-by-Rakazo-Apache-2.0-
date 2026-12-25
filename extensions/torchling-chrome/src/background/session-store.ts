import {
  deserializeSessionKeys,
  serializeSessionKeys,
  wipeSessionKeys,
} from "../protocol/crypto.ts";
import { checkHardDenylist, isServerBaseUrlAllowed } from "../protocol/denylist.ts";
import type {
  ChromeApiLike,
  DerivedSessionKeys,
  PopupStatusResponse,
  SerializedSessionKeys,
} from "../protocol/types.ts";
import { LOCAL_BROWSER_ERROR_CODES } from "../protocol/types.ts";

const STORAGE_KEY = "torchling_local_browser_session_v1";
export const DEFAULT_SERVER_BASE_URL = "https://torchling.com";

interface PersistedSessionSnapshot {
  serverBaseUrl: string;
  sessionId: string | null;
  serializedKeys: SerializedSessionKeys | null;
  allowedOrigins: string[];
  confirmedWriteOrigins: string[];
  revokedSessionIds: string[];
  expiresAt: string | null;
  hardExpiresAt: string | null;
  heartbeatSec: number;
  emergencyStopped: boolean;
}

/**
 * Memory + chrome.storage.session only store.
 * Strictly zero persistent storage (never uses storage.local, storage.sync,
 * cookies, localStorage, or indexedDB). Whitelist defaults to an empty Set.
 */
export class SessionStore {
  private readonly chromeApi: ChromeApiLike;
  private serverBaseUrl = DEFAULT_SERVER_BASE_URL;
  private sessionId: string | null = null;
  private keys: DerivedSessionKeys | null = null;
  private connected = false;
  private emergencyStopped = false;
  private readonly revokedSessionIds = new Set<string>();
  private readonly allowedOrigins = new Set<string>();
  private readonly confirmedWriteOrigins = new Set<string>();
  private controlledTabId: number | null = null;
  private activeOrigin: string | null = null;
  private pendingWriteConfirm = false;
  private expiresAt: string | null = null;
  private hardExpiresAt: string | null = null;
  private heartbeatSec = 20;
  private lastError: string | null = null;

  constructor(chromeApi: ChromeApiLike) {
    this.chromeApi = chromeApi;
  }

  async hydrate(): Promise<void> {
    try {
      const data = await this.chromeApi.storage.session.get(STORAGE_KEY);
      const snapshot = data[STORAGE_KEY] as PersistedSessionSnapshot | undefined;
      if (!snapshot || typeof snapshot !== "object") {
        return;
      }
      if (
        typeof snapshot.serverBaseUrl === "string" &&
        isServerBaseUrlAllowed(snapshot.serverBaseUrl)
      ) {
        this.serverBaseUrl = snapshot.serverBaseUrl.replace(/\/+$/, "");
      }
      this.emergencyStopped = Boolean(snapshot.emergencyStopped);
      this.revokedSessionIds.clear();
      if (Array.isArray(snapshot.revokedSessionIds)) {
        for (const id of snapshot.revokedSessionIds) {
          if (typeof id === "string" && id) {
            this.revokedSessionIds.add(id);
          }
        }
      }

      if (
        this.emergencyStopped ||
        !snapshot.sessionId ||
        this.revokedSessionIds.has(snapshot.sessionId)
      ) {
        return;
      }

      this.sessionId = snapshot.sessionId;
      this.expiresAt = typeof snapshot.expiresAt === "string" ? snapshot.expiresAt : null;
      this.hardExpiresAt =
        typeof snapshot.hardExpiresAt === "string" ? snapshot.hardExpiresAt : null;
      this.heartbeatSec = typeof snapshot.heartbeatSec === "number" ? snapshot.heartbeatSec : 20;

      if (snapshot.serializedKeys) {
        this.keys = await deserializeSessionKeys(snapshot.serializedKeys);
      }

      this.allowedOrigins.clear();
      if (Array.isArray(snapshot.allowedOrigins)) {
        for (const origin of snapshot.allowedOrigins) {
          const check = checkHardDenylist(origin);
          if (check.allowed) {
            this.allowedOrigins.add(check.origin);
          }
        }
      }

      this.confirmedWriteOrigins.clear();
      if (Array.isArray(snapshot.confirmedWriteOrigins)) {
        for (const origin of snapshot.confirmedWriteOrigins) {
          if (this.allowedOrigins.has(origin)) {
            this.confirmedWriteOrigins.add(origin);
          }
        }
      }
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : "Failed to hydrate session store";
    }
  }

  private async persist(): Promise<void> {
    const snapshot: PersistedSessionSnapshot = {
      serverBaseUrl: this.serverBaseUrl,
      sessionId: this.sessionId,
      serializedKeys: this.keys ? serializeSessionKeys(this.keys) : null,
      allowedOrigins: [...this.allowedOrigins],
      confirmedWriteOrigins: [...this.confirmedWriteOrigins],
      revokedSessionIds: [...this.revokedSessionIds],
      expiresAt: this.expiresAt,
      hardExpiresAt: this.hardExpiresAt,
      heartbeatSec: this.heartbeatSec,
      emergencyStopped: this.emergencyStopped,
    };
    await this.chromeApi.storage.session.set({ [STORAGE_KEY]: snapshot });
  }

  getServerBaseUrl(): string {
    return this.serverBaseUrl;
  }

  async setServerBaseUrl(url: string): Promise<void> {
    const check = checkHardDenylist(url);
    if (!check.allowed) {
      throw new Error(check.reason);
    }
    this.serverBaseUrl = check.origin;
    await this.persist();
  }

  async startSession(params: {
    serverBaseUrl: string;
    sessionId: string;
    keys: DerivedSessionKeys;
    expiresAt: string;
    hardExpiresAt: string;
    heartbeatSec: number;
  }): Promise<void> {
    if (this.revokedSessionIds.has(params.sessionId)) {
      throw new Error(LOCAL_BROWSER_ERROR_CODES.EMERGENCY_STOPPED);
    }
    wipeSessionKeys(this.keys);
    this.serverBaseUrl = params.serverBaseUrl.replace(/\/+$/, "");
    this.sessionId = params.sessionId;
    this.keys = params.keys;
    this.expiresAt = params.expiresAt;
    this.hardExpiresAt = params.hardExpiresAt;
    this.heartbeatSec = params.heartbeatSec;
    this.emergencyStopped = false;
    this.connected = false;
    this.confirmedWriteOrigins.clear();
    this.controlledTabId = null;
    this.activeOrigin = null;
    this.pendingWriteConfirm = false;
    this.lastError = null;
    await this.persist();
  }

  getSessionId(): string | null {
    return this.sessionId;
  }

  getKeys(): DerivedSessionKeys | null {
    return this.keys;
  }

  isConnected(): boolean {
    return this.connected;
  }

  setConnected(connected: boolean): void {
    this.connected = connected;
  }

  isEmergencyStopped(): boolean {
    return this.emergencyStopped;
  }

  setEmergencyStopped(stopped: boolean): void {
    this.emergencyStopped = stopped;
  }

  markSessionRevoked(sessionId: string | null): void {
    if (sessionId) {
      this.revokedSessionIds.add(sessionId);
    }
  }

  isSessionRevoked(sessionId: string): boolean {
    return this.revokedSessionIds.has(sessionId);
  }

  getHeartbeatSec(): number {
    return this.heartbeatSec;
  }

  getControlledTabId(): number | null {
    return this.controlledTabId;
  }

  setControlledTab(tabId: number | null, origin: string | null): void {
    this.controlledTabId = tabId;
    this.activeOrigin = origin;
  }

  getActiveOrigin(): string | null {
    return this.activeOrigin;
  }

  isPendingWriteConfirm(): boolean {
    return this.pendingWriteConfirm;
  }

  setPendingWriteConfirm(pending: boolean): void {
    this.pendingWriteConfirm = pending;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  setLastError(error: string | null): void {
    this.lastError = error;
  }

  getAllowedOrigins(): string[] {
    return [...this.allowedOrigins];
  }

  isOriginAllowed(origin: string): boolean {
    return this.allowedOrigins.has(origin);
  }

  async addAllowedOrigin(
    rawOriginOrUrl: string,
  ): Promise<
    | { ok: true; origin: string }
    | { ok: false; code: typeof LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST; message: string }
  > {
    const check = checkHardDenylist(rawOriginOrUrl);
    if (!check.allowed) {
      return {
        ok: false,
        code: LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST,
        message: check.reason,
      };
    }
    this.allowedOrigins.add(check.origin);
    await this.persist();
    return { ok: true, origin: check.origin };
  }

  async removeAllowedOrigin(origin: string): Promise<void> {
    this.allowedOrigins.delete(origin);
    this.confirmedWriteOrigins.delete(origin);
    if (this.activeOrigin === origin) {
      this.controlledTabId = null;
      this.activeOrigin = null;
    }
    await this.persist();
  }

  isWriteOriginConfirmed(origin: string): boolean {
    return this.confirmedWriteOrigins.has(origin);
  }

  async confirmWriteOrigin(origin: string): Promise<void> {
    this.confirmedWriteOrigins.add(origin);
    await this.persist();
  }

  /**
   * Synchronously wipes all in-memory cryptographic material and session whitelist,
   * and clears chrome.storage.session. Keeps revokedSessionIds in memory so a
   * stopped session can never be replayed or reconnected.
   */
  async clearAllSessionData(preserveEmergencyFlag = true): Promise<void> {
    if (this.sessionId) {
      this.revokedSessionIds.add(this.sessionId);
    }
    wipeSessionKeys(this.keys);
    this.keys = null;
    this.sessionId = null;
    this.connected = false;
    this.allowedOrigins.clear();
    this.confirmedWriteOrigins.clear();
    this.controlledTabId = null;
    this.activeOrigin = null;
    this.pendingWriteConfirm = false;
    this.expiresAt = null;
    this.hardExpiresAt = null;
    this.emergencyStopped = preserveEmergencyFlag;
    await this.chromeApi.storage.session.clear();
  }

  getPopupStatus(): PopupStatusResponse {
    return {
      connected: this.connected,
      emergencyStopped: this.emergencyStopped,
      serverBaseUrl: this.serverBaseUrl,
      sessionId: this.sessionId,
      activeOrigin: this.activeOrigin,
      allowedOrigins: this.getAllowedOrigins(),
      pendingWriteConfirm: this.pendingWriteConfirm,
      expiresAt: this.expiresAt,
      hardExpiresAt: this.hardExpiresAt,
      lastError: this.lastError,
    };
  }
}
