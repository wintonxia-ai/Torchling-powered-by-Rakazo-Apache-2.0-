import {
  buildWsAuthProof,
  bytesToBase64Url,
  deriveSessionKeys,
  generateEcdhKeyPair,
  randomHex,
  signResultFramePayload,
  signStateSyncFrame,
} from "../protocol/crypto.ts";
import { checkHardDenylist, isServerBaseUrlAllowed } from "../protocol/denylist.ts";
import type {
  ActPayload,
  BlindFillPayload,
  ChromeApiLike,
  ChromeMessageSenderLike,
  LocalBrowserError,
  PairExchangeRequest,
  PairExchangeResponse,
  PopupToSwMessage,
  SnapshotPayload,
  WebSocketLike,
  WsAuthFrame,
  WsCommandFrame,
  WsIncomingFrame,
  WsPingFrame,
  WsPongFrame,
  WsResultFrame,
} from "../protocol/types.ts";
import { LOCAL_BROWSER_ERROR_CODES } from "../protocol/types.ts";
import type { EmergencyStopReport } from "./emergency-stop.ts";
import { executeEmergencyStop } from "./emergency-stop.ts";
import type { ActiveTabContext } from "./security-gate.ts";
import { normalizeActSteps, SecurityGate } from "./security-gate.ts";
import { SessionStore } from "./session-store.ts";

const WS_PATH = "/api/v1/torchling/local-browser/ws";
const AUTH_TIMEOUT_MS = 5_000;
const WRITE_CONFIRM_TIMEOUT_MS = 60_000;
const MAX_RECONNECT_DELAY_MS = 15_000;

interface InFlightCommand {
  callId: string;
  tabId: number;
  abort: (error: LocalBrowserError) => void;
}

export interface ServiceWorkerOptions {
  chromeApi: ChromeApiLike;
  createWebSocket?: (url: string) => WebSocketLike;
  fetchFn?: typeof fetch;
  now?: () => number;
}

export function buildWsUrl(serverBaseUrl: string): string {
  const parsed = new URL(serverBaseUrl);
  const wsProtocol = parsed.protocol === "http:" ? "ws:" : "wss:";
  const wsUrl = `${wsProtocol}//${parsed.host}${WS_PATH}`;
  // Hard invariant: zero query string permitted on WSS URL
  if (wsUrl.includes("?") || wsUrl.includes("#")) {
    throw new Error("WSS URL must not contain query string or fragment");
  }
  return wsUrl;
}

export class LocalBrowserServiceWorker {
  readonly store: SessionStore;
  readonly securityGate: SecurityGate;
  private readonly chromeApi: ChromeApiLike;
  private readonly createWebSocket: (url: string) => WebSocketLike;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;

  private ws: WebSocketLike | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private authTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private readonly inFlightCommands = new Map<string, InFlightCommand>();

  constructor(options: ServiceWorkerOptions) {
    this.chromeApi = options.chromeApi;
    this.createWebSocket =
      options.createWebSocket ?? ((url: string) => new WebSocket(url) as unknown as WebSocketLike);
    this.fetchFn = options.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
    this.now = options.now ?? (() => Date.now());
    this.store = new SessionStore(this.chromeApi);
    this.securityGate = new SecurityGate(this.store, this.now);
  }

  async init(): Promise<void> {
    this.registerListeners();
    await this.store.hydrate();
    if (this.store.getSessionId() && this.store.getKeys() && !this.store.isEmergencyStopped()) {
      this.connectWebSocket();
    } else {
      await this.updateDisconnectedBadge();
    }
  }

  private registerListeners(): void {
    this.chromeApi.commands.onCommand.addListener((command) => {
      if (command === "emergency-stop") {
        void this.triggerEmergencyStop("shortcut_alt_shift_x");
      }
    });

    this.chromeApi.tabs.onUpdated.addListener((tabId, changeInfo) => {
      if (typeof changeInfo.url === "string") {
        void this.handleTabUrlUpdated(tabId, changeInfo.url);
      }
    });

    this.chromeApi.tabs.onRemoved?.addListener((tabId) => {
      if (this.store.getControlledTabId() === tabId) {
        this.abortCommandsForTab(tabId, {
          code: LOCAL_BROWSER_ERROR_CODES.REDIRECT_ABORTED,
          message: "Controlled tab was closed",
        });
        this.store.setControlledTab(null, null);
        void this.sendStateSync();
      }
    });

    this.chromeApi.runtime.onMessage.addListener((message, sender, sendResponse) => {
      const msg = message as PopupToSwMessage | null;
      if (!msg || typeof msg !== "object" || typeof msg.type !== "string") {
        return undefined;
      }
      void this.handleRuntimeMessage(msg, sender)
        .then((res) => sendResponse(res))
        .catch((err) => {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : "Internal service worker error",
          });
        });
      return true;
    });
  }

  async handleRuntimeMessage(
    msg: PopupToSwMessage,
    sender?: ChromeMessageSenderLike,
  ): Promise<unknown> {
    if (msg.type.startsWith("POPUP_")) {
      if (!sender || sender.id !== this.chromeApi.runtime.id || sender.tab) {
        return {
          ok: false,
          code: LOCAL_BROWSER_ERROR_CODES.SPACE_FORBIDDEN,
          message: "Unauthorized runtime message sender",
        };
      }
    }

    switch (msg.type) {
      case "POPUP_GET_STATUS":
        return { ok: true, status: this.store.getPopupStatus() };

      case "POPUP_PAIR":
        return this.pairWithCode(msg.serverBaseUrl, msg.code);

      case "POPUP_ALLOW_ORIGIN":
        return this.allowOriginForSession(msg.origin);

      case "POPUP_REMOVE_ORIGIN":
        return this.removeOriginFromSession(msg.origin);

      case "POPUP_EMERGENCY_STOP": {
        const report = await this.triggerEmergencyStop(msg.reason ?? "popup_emergency_stop");
        return { ok: true, report, status: this.store.getPopupStatus() };
      }

      case "CONTENT_EMERGENCY_STOP": {
        const report = await this.triggerEmergencyStop("overlay_emergency_stop");
        return { ok: true, report };
      }

      case "CONTENT_PAUSE_CONTROL": {
        const tabId = this.store.getControlledTabId();
        if (tabId !== null) {
          this.abortCommandsForTab(tabId, {
            code: LOCAL_BROWSER_ERROR_CODES.WRITE_CONFIRM_DENIED,
            message: "User paused or took over tab control",
          });
          this.store.setControlledTab(null, null);
          await this.sendStateSync();
        }
        return { ok: true };
      }
    }
  }

  async pairWithCode(
    rawServerBaseUrl: string,
    rawCode: string,
  ): Promise<
    | { ok: true; sessionId: string; status: ReturnType<SessionStore["getPopupStatus"]> }
    | { ok: false; code: string; message: string }
  > {
    const code = rawCode.trim();
    if (!/^\d{6}$/.test(code)) {
      return {
        ok: false,
        code: LOCAL_BROWSER_ERROR_CODES.PAIR_INVALID_OR_EXPIRED,
        message: "请输入 6 位数字配对码",
      };
    }

    const baseUrlCheck = checkHardDenylist(rawServerBaseUrl);
    if (!baseUrlCheck.allowed || !isServerBaseUrlAllowed(rawServerBaseUrl)) {
      return {
        ok: false,
        code: LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST,
        message: "服务端地址不合法（仅允许 https:// 或本机 localhost）",
      };
    }
    const serverBaseUrl = baseUrlCheck.origin;

    const ecdh = await generateEcdhKeyPair();
    const extensionId = this.chromeApi.runtime.id;
    const extensionVersion = this.chromeApi.runtime.getManifest().version;

    const reqBody: PairExchangeRequest = {
      code,
      extensionId,
      extensionVersion,
      clientPubKeyJwk: ecdh.publicKeyJwk,
    };

    let response: Response;
    try {
      response = await this.fetchFn(
        `${serverBaseUrl}/api/v1/torchling/local-browser/pair/exchange`,
        {
          method: "POST",
          credentials: "omit",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(reqBody),
        },
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Network error";
      this.store.setLastError(message);
      return { ok: false, code: LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE, message };
    }

    if (!response.ok) {
      let codeOut: string = LOCAL_BROWSER_ERROR_CODES.PAIR_INVALID_OR_EXPIRED;
      let messageOut = `配对失败（HTTP ${response.status}）`;
      try {
        const errJson = (await response.json()) as {
          code?: string;
          message?: string;
          error?: string;
        };
        if (typeof errJson.code === "string") {
          codeOut = errJson.code;
        }
        const parsedMessage = errJson.message ?? errJson.error;
        if (typeof parsedMessage === "string" && parsedMessage.trim().length > 0) {
          messageOut = parsedMessage;
        }
      } catch {
        // Ignore non-JSON error body
      }
      this.store.setLastError(messageOut);
      return { ok: false, code: codeOut, message: messageOut };
    }

    const pairRes = (await response.json()) as PairExchangeResponse;
    if (!pairRes.sessionId || !pairRes.serverPubKeyJwk) {
      return {
        ok: false,
        code: LOCAL_BROWSER_ERROR_CODES.PAIR_INVALID_OR_EXPIRED,
        message: "服务端配对响应不完整",
      };
    }

    const keys = await deriveSessionKeys(
      ecdh.privateKey,
      pairRes.serverPubKeyJwk,
      pairRes.sessionId,
    );

    this.closeCurrentWebSocket(1000, "re-pair");
    await this.store.startSession({
      serverBaseUrl,
      sessionId: pairRes.sessionId,
      keys,
      expiresAt: pairRes.expiresAt,
      hardExpiresAt: pairRes.hardExpiresAt,
      heartbeatSec: pairRes.heartbeatSec || 20,
    });

    this.reconnectAttempt = 0;
    this.connectWebSocket();

    return {
      ok: true,
      sessionId: pairRes.sessionId,
      status: this.store.getPopupStatus(),
    };
  }

  async allowOriginForSession(
    rawOrigin: string,
  ): Promise<
    | { ok: true; origin: string; status: ReturnType<SessionStore["getPopupStatus"]> }
    | { ok: false; code: string; message: string }
  > {
    const denyCheck = checkHardDenylist(rawOrigin);
    if (!denyCheck.allowed) {
      return { ok: false, code: denyCheck.code, message: denyCheck.reason };
    }

    const added = await this.store.addAllowedOrigin(denyCheck.origin);
    if (!added.ok) {
      return added;
    }

    await this.sendStateSync();
    return {
      ok: true,
      origin: added.origin,
      status: this.store.getPopupStatus(),
    };
  }

  async removeOriginFromSession(
    origin: string,
  ): Promise<{ ok: true; status: ReturnType<SessionStore["getPopupStatus"]> }> {
    await this.store.removeAllowedOrigin(origin);
    try {
      await this.chromeApi.permissions.remove({ origins: [`${origin}/*`] });
    } catch {
      // Permission may already be revoked
    }
    await this.sendStateSync();
    return { ok: true, status: this.store.getPopupStatus() };
  }

  connectWebSocket(): void {
    const sessionId = this.store.getSessionId();
    const keys = this.store.getKeys();
    if (
      !sessionId ||
      !keys ||
      this.store.isEmergencyStopped() ||
      this.store.isSessionRevoked(sessionId)
    ) {
      return;
    }

    this.clearTimers();
    const wsUrl = buildWsUrl(this.store.getServerBaseUrl());
    const ws = this.createWebSocket(wsUrl);
    this.ws = ws;

    ws.addEventListener("open", () => {
      if (this.ws !== ws) {
        return;
      }
      void this.sendAuthFrame(ws, sessionId);
    });

    ws.addEventListener("message", (event) => {
      if (this.ws !== ws) {
        return;
      }
      void this.handleWsMessage(ws, event.data);
    });

    ws.addEventListener("close", (event) => {
      if (this.ws !== ws) {
        return;
      }
      this.handleWsClose(event.code, event.reason);
    });

    ws.addEventListener("error", () => {
      this.store.setLastError("WSS 连接异常");
    });
  }

  private async sendAuthFrame(ws: WebSocketLike, sessionId: string): Promise<void> {
    const keys = this.store.getKeys();
    if (!keys || this.store.isEmergencyStopped() || this.store.isSessionRevoked(sessionId)) {
      ws.close(4000, "emergency_stop");
      return;
    }
    const timestamp = this.now();
    const nonce = randomHex(16);
    const proof = await buildWsAuthProof(keys.kAuth, sessionId, timestamp, nonce);
    const authFrame: WsAuthFrame = {
      type: "auth",
      sessionId,
      timestamp,
      nonce,
      proof,
    };
    ws.send(JSON.stringify(authFrame));

    this.authTimer = setTimeout(() => {
      if (this.ws === ws && !this.store.isConnected()) {
        ws.close(1008, "auth_timeout");
      }
    }, AUTH_TIMEOUT_MS);
  }

  private async handleWsMessage(ws: WebSocketLike, rawData: unknown): Promise<void> {
    if (typeof rawData !== "string") {
      return;
    }
    let frame: WsIncomingFrame;
    try {
      frame = JSON.parse(rawData) as WsIncomingFrame;
    } catch {
      return;
    }

    switch (frame.type) {
      case "auth_ok": {
        if (this.authTimer) {
          clearTimeout(this.authTimer);
          this.authTimer = null;
        }
        this.reconnectAttempt = 0;
        this.store.setConnected(true);
        this.store.setLastError(null);
        this.startHeartbeat(ws, frame.heartbeatSec || this.store.getHeartbeatSec());
        await this.updateConnectedBadge();
        await this.sendStateSync();
        break;
      }

      case "ping": {
        const pong: WsPongFrame = { type: "pong", ts: frame.ts };
        if (ws.readyState === 1) {
          ws.send(JSON.stringify(pong));
        }
        break;
      }

      case "pong":
        break;

      case "revoke": {
        await this.triggerEmergencyStop(`server_revoke:${frame.reason || "revoked"}`);
        break;
      }

      case "command": {
        await this.handleCommandFrame(frame);
        break;
      }
    }
  }

  private startHeartbeat(ws: WebSocketLike, heartbeatSec: number): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
    }
    const intervalMs = Math.max(5_000, heartbeatSec * 1000);
    this.heartbeatTimer = setInterval(() => {
      if (this.ws !== ws || ws.readyState !== 1) {
        return;
      }
      const ping: WsPingFrame = { type: "ping", ts: this.now() };
      ws.send(JSON.stringify(ping));
    }, intervalMs);
  }

  private handleWsClose(code: number, _reason: string): void {
    this.clearTimers();
    this.ws = null;
    this.store.setConnected(false);

    const sessionId = this.store.getSessionId();
    // Never reconnect if emergency stopped, revoked, or server closed with 4000/4403
    if (
      this.store.isEmergencyStopped() ||
      !sessionId ||
      this.store.isSessionRevoked(sessionId) ||
      code === 4000 ||
      code === 4403
    ) {
      void this.updateDisconnectedBadge();
      return;
    }

    this.reconnectAttempt += 1;
    const delayMs = Math.min(1_000 * 2 ** (this.reconnectAttempt - 1), MAX_RECONNECT_DELAY_MS);
    this.reconnectTimer = setTimeout(() => {
      this.connectWebSocket();
    }, delayMs);
  }

  private closeCurrentWebSocket(code: number, reason: string): void {
    this.clearTimers();
    const current = this.ws;
    this.ws = null;
    if (current) {
      try {
        current.close(code, reason);
      } catch {
        // Ignore close errors
      }
    }
  }

  private clearTimers(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.authTimer) {
      clearTimeout(this.authTimer);
      this.authTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private async resolveActiveTabContext(): Promise<ActiveTabContext | null> {
    const tabs = await this.chromeApi.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (!tab || typeof tab.id !== "number" || typeof tab.url !== "string") {
      return null;
    }
    let tabVisible = true;
    if (typeof tab.windowId === "number" && this.chromeApi.windows) {
      try {
        const win = await this.chromeApi.windows.get(tab.windowId);
        if (win.state === "minimized") {
          tabVisible = false;
        }
      } catch {
        // Default visible if window API unavailable
      }
    }
    return {
      tabId: tab.id,
      tabUrl: tab.url,
      tabActive: tab.active !== false,
      tabVisible,
    };
  }

  async handleCommandFrame(frame: WsCommandFrame): Promise<WsResultFrame> {
    const tabContext = await this.resolveActiveTabContext();
    const validation = await this.securityGate.validateCommand(frame, tabContext);

    if (!validation.ok) {
      return this.sendSignedErrorResult(
        frame.envelope?.sessionId ?? this.store.getSessionId() ?? "",
        frame.envelope?.callId ?? "unknown",
        null,
        validation.error,
      );
    }

    const { tabId, tabOrigin } = validation;
    const { sessionId, callId } = frame.envelope;
    this.store.setControlledTab(tabId, tabOrigin);

    let settled = false;
    let rejectInFlight: ((err: LocalBrowserError) => void) | null = null;
    const abortPromise = new Promise<never>((_resolve, reject) => {
      rejectInFlight = (err: LocalBrowserError) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      };
    });

    this.inFlightCommands.set(callId, {
      callId,
      tabId,
      abort: (err) => {
        rejectInFlight?.(err);
      },
    });

    try {
      const data = await Promise.race([
        this.executeValidatedCommand(frame, tabId, tabOrigin),
        abortPromise,
      ]);
      settled = true;
      return await this.sendSignedSuccessResult(sessionId, callId, tabOrigin, data);
    } catch (err) {
      settled = true;
      const lbError: LocalBrowserError =
        err && typeof err === "object" && "code" in err && "message" in err
          ? (err as LocalBrowserError)
          : {
              code: LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
              message: err instanceof Error ? err.message : "Command execution failed",
            };
      return await this.sendSignedErrorResult(sessionId, callId, tabOrigin, lbError);
    } finally {
      this.inFlightCommands.delete(callId);
      if (this.store.isPendingWriteConfirm()) {
        this.store.setPendingWriteConfirm(false);
        void this.sendStateSync();
      }
    }
  }

  private async ensureContentScriptReady(tabId: number, origin: string): Promise<void> {
    try {
      await this.chromeApi.tabs.sendMessage(tabId, {
        type: "TORCHLING_SHOW_OVERLAY",
        origin,
      });
    } catch {
      await this.chromeApi.scripting.executeScript({
        target: { tabId },
        files: ["content-script.js"],
      });
      await this.chromeApi.tabs.sendMessage(tabId, {
        type: "TORCHLING_SHOW_OVERLAY",
        origin,
      });
    }
  }

  private async executeValidatedCommand(
    frame: WsCommandFrame,
    tabId: number,
    tabOrigin: string,
  ): Promise<unknown> {
    const { sessionId, callId, action } = frame.envelope;
    await this.ensureContentScriptReady(tabId, tabOrigin);

    if (action === "local_browser_snapshot") {
      const payload = (frame.payload ?? {}) as SnapshotPayload;
      const res = (await this.chromeApi.tabs.sendMessage(tabId, {
        type: "TORCHLING_SNAPSHOT",
        expectedOrigin: tabOrigin,
        payload,
      })) as { ok: true; data: unknown } | { ok: false; error: LocalBrowserError };
      if (!res?.ok) {
        throw (
          res?.error ?? {
            code: LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
            message: "Snapshot failed",
          }
        );
      }
      return res.data;
    }

    if (action === "local_browser_act") {
      const normalizedPayload: ActPayload = { actions: normalizeActSteps(frame.payload) };
      const inspectRes = (await this.chromeApi.tabs.sendMessage(tabId, {
        type: "TORCHLING_INSPECT_ACT",
        expectedOrigin: tabOrigin,
        payload: normalizedPayload,
      })) as {
        ok: boolean;
        isHighRisk?: boolean;
        targetLabel?: string;
        actionSummary?: string;
        error?: LocalBrowserError;
      };

      if (!inspectRes?.ok) {
        throw (
          inspectRes?.error ?? {
            code: LOCAL_BROWSER_ERROR_CODES.ORIGIN_NOT_ALLOWED,
            message: "Act target inspection failed",
          }
        );
      }

      const needsConfirm =
        !this.store.isWriteOriginConfirmed(tabOrigin) || Boolean(inspectRes.isHighRisk);

      if (needsConfirm) {
        this.store.setPendingWriteConfirm(true);
        await this.sendStateSync();
        const confirmRes = (await this.chromeApi.tabs.sendMessage(tabId, {
          type: "TORCHLING_CONFIRM_WRITE",
          origin: tabOrigin,
          actionSummary: inspectRes.actionSummary ?? "页面写入操作",
          targetLabel: inspectRes.targetLabel ?? "",
          isHighRisk: Boolean(inspectRes.isHighRisk),
          timeoutMs: WRITE_CONFIRM_TIMEOUT_MS,
        })) as { confirmed: boolean; reason?: string };

        this.store.setPendingWriteConfirm(false);
        await this.sendStateSync();

        if (!confirmRes?.confirmed) {
          throw {
            code: LOCAL_BROWSER_ERROR_CODES.WRITE_CONFIRM_DENIED,
            message:
              confirmRes?.reason === "timeout" ? "首次写操作确认超时（60s）" : "用户拒绝本次写操作",
          } satisfies LocalBrowserError;
        }
        await this.store.confirmWriteOrigin(tabOrigin);
      }

      const actRes = (await this.chromeApi.tabs.sendMessage(tabId, {
        type: "TORCHLING_ACT",
        expectedOrigin: tabOrigin,
        payload: normalizedPayload,
      })) as { ok: true; data: unknown } | { ok: false; error: LocalBrowserError };

      if (!actRes?.ok) {
        throw (
          actRes?.error ?? {
            code: LOCAL_BROWSER_ERROR_CODES.ORIGIN_NOT_ALLOWED,
            message: "Act execution failed",
          }
        );
      }
      return actRes.data;
    }

    if (action === "local_browser_blind_fill") {
      const keys = this.store.getKeys();
      if (!keys) {
        throw {
          code: LOCAL_BROWSER_ERROR_CODES.EMERGENCY_STOPPED,
          message: "Session keys unavailable",
        } satisfies LocalBrowserError;
      }
      const payload = frame.payload as BlindFillPayload;
      const kFillRawBase64Url = bytesToBase64Url(keys.rawFill);
      const fillRes = (await this.chromeApi.tabs.sendMessage(tabId, {
        type: "TORCHLING_BLIND_FILL",
        sessionId,
        callId,
        payload,
        kFillRawBase64Url,
      })) as { ok: true; data: unknown } | { ok: false; error: LocalBrowserError };

      if (!fillRes?.ok) {
        throw (
          fillRes?.error ?? {
            code: LOCAL_BROWSER_ERROR_CODES.BLIND_FILL_ORIGIN_MISMATCH,
            message: "Blind fill rejected",
          }
        );
      }
      return fillRes.data;
    }

    throw {
      code: LOCAL_BROWSER_ERROR_CODES.ENVELOPE_INVALID_SIG,
      message: `Unsupported action: ${String(action)}`,
    } satisfies LocalBrowserError;
  }

  async handleTabUrlUpdated(tabId: number, newUrl: string): Promise<void> {
    const check = this.securityGate.checkRedirect(tabId, newUrl);
    if (!check.aborted) {
      return;
    }

    this.abortCommandsForTab(tabId, check.error);
    this.store.setControlledTab(null, null);

    try {
      await this.chromeApi.tabs.sendMessage(tabId, {
        type: "TORCHLING_ABORT_NOW",
        reason: check.error.code,
      });
    } catch {
      // Tab may already be navigating away
    }
    await this.sendStateSync();
  }

  private abortCommandsForTab(tabId: number, error: LocalBrowserError): number {
    let count = 0;
    for (const cmd of this.inFlightCommands.values()) {
      if (cmd.tabId === tabId) {
        cmd.abort(error);
        count += 1;
      }
    }
    return count;
  }

  private abortAllInFlightCommands(error: LocalBrowserError): number {
    let count = 0;
    for (const cmd of this.inFlightCommands.values()) {
      cmd.abort(error);
      count += 1;
    }
    this.inFlightCommands.clear();
    return count;
  }

  async triggerEmergencyStop(reason = "emergency_stop"): Promise<EmergencyStopReport> {
    this.clearTimers();
    return executeEmergencyStop(
      {
        chromeApi: this.chromeApi,
        store: this.store,
        securityGate: this.securityGate,
        getWebSocket: () => this.ws,
        clearWebSocket: () => {
          this.ws = null;
        },
        abortInFlightCommands: (err) => this.abortAllInFlightCommands(err),
        fetchFn: this.fetchFn,
        now: this.now,
      },
      reason,
    );
  }

  async sendStateSync(): Promise<void> {
    const ws = this.ws;
    const sessionId = this.store.getSessionId();
    const keys = this.store.getKeys();
    if (ws?.readyState !== 1 || !sessionId || !keys) {
      return;
    }
    const signed = await signStateSyncFrame(keys.kRes, {
      type: "state_sync",
      sessionId,
      activeOrigin: this.store.getActiveOrigin(),
      allowedOrigins: this.store.getAllowedOrigins(),
      pendingWriteConfirm: this.store.isPendingWriteConfirm(),
      ts: this.now(),
    });
    ws.send(JSON.stringify(signed));
  }

  private async sendSignedSuccessResult(
    sessionId: string,
    callId: string,
    origin: string | null,
    data: unknown,
  ): Promise<WsResultFrame> {
    const keys = this.store.getKeys();
    const signature = keys
      ? await signResultFramePayload(keys.kRes, {
          sessionId,
          callId,
          ok: true,
          dataOrError: data,
        })
      : "";
    const frame: WsResultFrame = {
      type: "result",
      sessionId,
      callId,
      ok: true,
      origin,
      data,
      ts: this.now(),
      signature,
    };
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(frame));
    }
    return frame;
  }

  private async sendSignedErrorResult(
    sessionId: string,
    callId: string,
    origin: string | null,
    error: LocalBrowserError,
  ): Promise<WsResultFrame> {
    const keys = this.store.getKeys();
    const signature = keys
      ? await signResultFramePayload(keys.kRes, {
          sessionId,
          callId,
          ok: false,
          dataOrError: error,
        })
      : "";
    const frame: WsResultFrame = {
      type: "result",
      sessionId,
      callId,
      ok: false,
      origin,
      error,
      ts: this.now(),
      signature,
    };
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(frame));
    }
    return frame;
  }

  private async updateConnectedBadge(): Promise<void> {
    await Promise.all([
      this.chromeApi.action.setBadgeText({ text: "连" }),
      this.chromeApi.action.setBadgeBackgroundColor({ color: "#16a34a" }),
      this.chromeApi.action.setTitle({ title: "Torchling 本机协同（已连接）" }),
    ]);
  }

  private async updateDisconnectedBadge(): Promise<void> {
    await Promise.all([
      this.chromeApi.action.setBadgeText({ text: "" }),
      this.chromeApi.action.setBadgeBackgroundColor({ color: "#6b7280" }),
      this.chromeApi.action.setTitle({ title: "Torchling 本机协同（未连接）" }),
    ]);
  }
}

// Auto-bootstrap when executing inside a Chrome MV3 Service Worker context.
const maybeChrome = (globalThis as unknown as { chrome?: ChromeApiLike }).chrome;
if (maybeChrome?.runtime?.id && maybeChrome.storage?.session && maybeChrome.commands) {
  const sw = new LocalBrowserServiceWorker({ chromeApi: maybeChrome });
  void sw.init();
}
