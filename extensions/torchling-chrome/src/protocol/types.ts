export const LOCAL_BROWSER_ERROR_CODES = {
  PAIR_INVALID_OR_EXPIRED: "E_PAIR_INVALID_OR_EXPIRED",
  PAIR_RATE_LIMITED: "E_PAIR_RATE_LIMITED",
  SPACE_FORBIDDEN: "E_SPACE_FORBIDDEN",
  EXTENSION_OFFLINE: "E_EXTENSION_OFFLINE",
  ENVELOPE_INVALID_SIG: "E_ENVELOPE_INVALID_SIG",
  ENVELOPE_EXPIRED: "E_ENVELOPE_EXPIRED",
  NONCE_REPLAY: "E_NONCE_REPLAY",
  ORIGIN_NOT_ALLOWED: "E_ORIGIN_NOT_ALLOWED",
  HARD_DENYLIST: "E_HARD_DENYLIST",
  REDIRECT_ABORTED: "E_REDIRECT_ABORTED",
  WRITE_CONFIRM_DENIED: "E_WRITE_CONFIRM_DENIED",
  BLIND_FILL_ORIGIN_MISMATCH: "E_BLIND_FILL_ORIGIN_MISMATCH",
  EMERGENCY_STOPPED: "E_EMERGENCY_STOPPED",
} as const;

export type LocalBrowserErrorCode =
  (typeof LOCAL_BROWSER_ERROR_CODES)[keyof typeof LOCAL_BROWSER_ERROR_CODES];

export interface LocalBrowserError {
  code: LocalBrowserErrorCode;
  message: string;
}

export type LocalBrowserAction =
  | "local_browser_snapshot"
  | "local_browser_act"
  | "local_browser_blind_fill";

export interface CommandEnvelope {
  sessionId: string;
  callId: string;
  nonce: string;
  issuedAt: number;
  expiresAt: number;
  origin: string;
  action: LocalBrowserAction;
  argsHash: string;
  signature: string;
}

export type UnsignedCommandEnvelope = Omit<CommandEnvelope, "argsHash" | "signature">;

export interface SnapshotPayload {
  query?: string;
  maxElements?: number;
}

export type ActStepKind = "click" | "fill" | "type" | "scroll" | "navigate";

export interface ActStep {
  kind: ActStepKind;
  ref?: string;
  text?: string;
  url?: string;
  direction?: "up" | "down";
  amount?: number;
}

export interface ActPayload {
  actions: ActStep[];
}

export interface BlindFillPayload {
  ref: string;
  expectedOrigin: string;
  fieldKind: "password" | "username";
  hidden?: boolean;
  ciphertext: string;
  iv: string;
  tag?: string;
}

export interface SnapshotElement {
  ref: string;
  tag: string;
  role: string;
  type?: string;
  label: string;
  placeholder?: string;
  text?: string;
  value?: string;
  disabled?: boolean;
}

export interface SnapshotResultData {
  origin: string;
  url: string;
  title: string;
  elements: SnapshotElement[];
}

export interface ActResultData {
  origin: string;
  completedSteps: number;
  url: string;
}

export interface BlindFillResultData {
  ok: true;
  filled: true;
  ref: string;
  maskedPreview: "••••••";
}

export interface PairExchangeRequest {
  code: string;
  extensionId: string;
  extensionVersion: string;
  clientPubKeyJwk: JsonWebKey;
}

export interface PairExchangeResponse {
  sessionId: string;
  serverPubKeyJwk: JsonWebKey;
  expiresAt: string;
  hardExpiresAt: string;
  heartbeatSec: number;
}

export interface RevokeSelfRequest {
  sessionId: string;
  timestamp: number;
  reason: "extension_emergency_stop" | "browser_unload";
}

export interface WsAuthFrame {
  type: "auth";
  sessionId: string;
  timestamp: number;
  nonce: string;
  proof: string;
}

export interface WsAuthOkFrame {
  type: "auth_ok";
  sessionId: string;
  heartbeatSec: number;
  expiresAt: string;
}

export interface WsPingFrame {
  type: "ping";
  ts: number;
}

export interface WsPongFrame {
  type: "pong";
  ts: number;
}

export interface WsCommandFrame {
  type: "command";
  envelope: CommandEnvelope;
  payload: unknown;
}

export interface WsStateSyncFrame {
  type: "state_sync";
  sessionId: string;
  activeOrigin: string | null;
  allowedOrigins: string[];
  pendingWriteConfirm: boolean;
  ts: number;
  signature: string;
}

export interface WsResultFrame {
  type: "result";
  sessionId: string;
  callId: string;
  ok: boolean;
  origin: string | null;
  data?: unknown;
  error?: LocalBrowserError;
  ts: number;
  signature: string;
}

export interface WsRevokeFrame {
  type: "revoke";
  sessionId: string;
  reason: string;
  ts: number;
}

export type WsIncomingFrame =
  | WsAuthOkFrame
  | WsPingFrame
  | WsPongFrame
  | WsCommandFrame
  | WsRevokeFrame;

export type WsOutgoingFrame =
  | WsAuthFrame
  | WsPingFrame
  | WsPongFrame
  | WsStateSyncFrame
  | WsResultFrame
  | WsRevokeFrame;

export interface DerivedSessionKeys {
  kAuth: CryptoKey;
  kCmd: CryptoKey;
  kRes: CryptoKey;
  kFill: CryptoKey;
  rawAuth: Uint8Array;
  rawCmd: Uint8Array;
  rawRes: Uint8Array;
  rawFill: Uint8Array;
}

export interface SerializedSessionKeys {
  kAuth: string;
  kCmd: string;
  kRes: string;
  kFill: string;
}

export interface PopupStatusResponse {
  connected: boolean;
  emergencyStopped: boolean;
  serverBaseUrl: string;
  sessionId: string | null;
  activeOrigin: string | null;
  allowedOrigins: string[];
  pendingWriteConfirm: boolean;
  expiresAt: string | null;
  hardExpiresAt: string | null;
  lastError: string | null;
}

export type PopupToSwMessage =
  | { type: "POPUP_GET_STATUS" }
  | { type: "POPUP_PAIR"; serverBaseUrl: string; code: string }
  | { type: "POPUP_ALLOW_ORIGIN"; origin: string }
  | { type: "POPUP_REMOVE_ORIGIN"; origin: string }
  | { type: "POPUP_EMERGENCY_STOP"; reason?: string }
  | { type: "CONTENT_EMERGENCY_STOP" }
  | { type: "CONTENT_PAUSE_CONTROL" };

export type SwToContentMessage =
  | { type: "TORCHLING_SHOW_OVERLAY"; origin: string }
  | { type: "TORCHLING_ABORT_NOW"; reason: string }
  | { type: "TORCHLING_SNAPSHOT"; expectedOrigin: string; payload: SnapshotPayload }
  | { type: "TORCHLING_INSPECT_ACT"; expectedOrigin: string; payload: ActPayload }
  | {
      type: "TORCHLING_CONFIRM_WRITE";
      origin: string;
      actionSummary: string;
      targetLabel: string;
      isHighRisk: boolean;
      timeoutMs: number;
    }
  | { type: "TORCHLING_ACT"; expectedOrigin: string; payload: ActPayload }
  | {
      type: "TORCHLING_BLIND_FILL";
      sessionId: string;
      callId: string;
      payload: BlindFillPayload;
      kFillRawBase64Url: string;
    };

export interface ChromeTabLike {
  id?: number;
  url?: string;
  active?: boolean;
  windowId?: number;
  status?: string;
}

export interface ChromeWindowLike {
  id?: number;
  state?: string;
  focused?: boolean;
}

export interface ChromeMessageSenderLike {
  id?: string;
  tab?: ChromeTabLike;
}

export interface ChromeApiLike {
  runtime: {
    id: string;
    getManifest(): { version: string };
    onMessage: {
      addListener(
        listener: (
          message: unknown,
          sender: ChromeMessageSenderLike,
          sendResponse: (response?: unknown) => void,
        ) => boolean | undefined,
      ): void;
    };
    sendMessage(message: unknown): Promise<unknown>;
  };
  storage: {
    session: {
      get(keys?: string | string[] | null): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      clear(): Promise<void>;
    };
  };
  tabs: {
    query(queryInfo: { active?: boolean; currentWindow?: boolean }): Promise<ChromeTabLike[]>;
    get(tabId: number): Promise<ChromeTabLike>;
    sendMessage(tabId: number, message: unknown): Promise<unknown>;
    onUpdated: {
      addListener(
        listener: (
          tabId: number,
          changeInfo: { url?: string; status?: string },
          tab: ChromeTabLike,
        ) => void,
      ): void;
    };
    onRemoved?: {
      addListener(listener: (tabId: number) => void): void;
    };
  };
  windows?: {
    get(windowId: number): Promise<ChromeWindowLike>;
  };
  scripting: {
    executeScript(injection: { target: { tabId: number }; files: string[] }): Promise<unknown>;
  };
  permissions: {
    request(permissions: { origins: string[] }): Promise<boolean>;
    remove(permissions: { origins: string[] }): Promise<boolean>;
    contains?(permissions: { origins: string[] }): Promise<boolean>;
  };
  action: {
    setBadgeText(details: { text: string }): Promise<void>;
    setBadgeBackgroundColor(details: { color: string }): Promise<void>;
    setTitle(details: { title: string }): Promise<void>;
  };
  commands: {
    onCommand: {
      addListener(listener: (command: string) => void): void;
    };
  };
}

export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  addEventListener(
    type: "close",
    listener: (event: { code: number; reason: string }) => void,
  ): void;
  addEventListener(type: "error", listener: (event: unknown) => void): void;
}
