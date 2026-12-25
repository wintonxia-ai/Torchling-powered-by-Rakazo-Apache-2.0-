import type { KeyObject, JsonWebKey as NodeJsonWebKey } from "node:crypto";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export const LOCAL_BROWSER_WS_PATH = "/api/v1/torchling/local-browser/ws";
export const LOCAL_BROWSER_HTTP_PREFIX = "/api/v1/torchling/local-browser";
export const LOCAL_BROWSER_INTERNAL_DISPATCH_PATH = "/internal/local-browser/dispatch";
export const LOCAL_BROWSER_FORWARD_PURPOSE = "torchling:local-browser-forward:v1";

export const LOCAL_BROWSER_HEARTBEAT_SEC = 20;
export const LOCAL_BROWSER_PAIR_TTL_MS = 60_000;
export const LOCAL_BROWSER_MAX_PAIR_FAILURES = 3;
export const LOCAL_BROWSER_PAIR_RATE_WINDOW_MS = 60_000;
export const LOCAL_BROWSER_PAIR_RATE_LIMIT = 5;
export const LOCAL_BROWSER_SLIDING_TTL_MS = 2 * 60 * 60 * 1000;
export const LOCAL_BROWSER_HARD_TTL_MS = 8 * 60 * 60 * 1000;
export const LOCAL_BROWSER_AUTH_TIMEOUT_MS = 5_000;
export const LOCAL_BROWSER_MAX_ENVELOPE_WINDOW_MS = 30_000;
export const LOCAL_BROWSER_MAX_CLOCK_SKEW_MS = 15_000;
export const LOCAL_BROWSER_REVOKE_SELF_SKEW_MS = 30_000;
export const LOCAL_BROWSER_WS_MAX_PAYLOAD = 512 * 1024;
export const LOCAL_BROWSER_HTTP_MAX_BODY = 4 * 1024;
export const LOCAL_BROWSER_DISPATCH_MAX_BODY = 512 * 1024;
export const LOCAL_BROWSER_DEFAULT_TIMEOUT_MS = 30_000;
export const LOCAL_BROWSER_WRITE_TIMEOUT_MS = 60_000;

export const LOCAL_BROWSER_EXTENSION_ORIGIN_RE = /^chrome-extension:\/\/([a-p]{32})$/;
export const LOCAL_BROWSER_EXTENSION_ID_RE = /^[a-p]{32}$/;

export const HKDF_INFO = {
  AUTH: "torchling:local-browser:v1:auth",
  CMD: "torchling:local-browser:v1:cmd",
  RES: "torchling:local-browser:v1:res",
  FILL: "torchling:local-browser:v1:fill",
} as const;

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
  tag: string;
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

export interface PairCreateResponse {
  code: string;
  expiresAt: string;
  expiresInSec: number;
  wsPath: string;
}

export interface PairExchangeRequest {
  code: string;
  extensionId: string;
  extensionVersion: string;
  clientPubKeyJwk: NodeJsonWebKey;
}

export interface PairExchangeResponse {
  sessionId: string;
  serverPubKeyJwk: NodeJsonWebKey;
  expiresAt: string;
  hardExpiresAt: string;
  heartbeatSec: number;
}

export interface LocalBrowserStatusResponse {
  connected: boolean;
  sessionId?: string;
  extensionVersion?: string;
  activeOrigin: string | null;
  allowedOrigins: string[];
  pendingWriteConfirm: boolean;
  connectedAt?: string;
  expiresAt?: string;
}

export interface RevokeResponse {
  revoked: true;
  revokedSessionId: string | null;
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

export interface DerivedServerSessionKeys {
  kAuth: Buffer;
  kCmd: Buffer;
  kRes: Buffer;
  kFill: Buffer;
}

export interface BlindFillAadContext {
  sessionId: string;
  callId: string;
  expectedOrigin: string;
  ref: string;
}

export interface EncryptedBlindFillCipher {
  ciphertext: string;
  iv: string;
  tag: string;
}

export interface BlindFillDispatchInput {
  ref: string;
  expectedOrigin: string;
  fieldKind: "password" | "username";
  hidden: boolean;
  plaintext: string;
}

export interface LocalBrowserDispatchRequest {
  userId: string;
  spaceId: string;
  sessionId?: string;
  action: LocalBrowserAction;
  origin?: string;
  payload?: unknown;
  blindFill?: BlindFillDispatchInput;
  timeoutMs?: number;
}

export type LocalBrowserDispatchResult =
  | {
      ok: true;
      sessionId: string;
      callId: string;
      origin: string | null;
      data: unknown;
    }
  | {
      ok: false;
      error: LocalBrowserError;
    };

export interface LocalBrowserGateway {
  getStatus(scope: {
    userId: string;
    spaceId: string;
  }): LocalBrowserStatusResponse | Promise<LocalBrowserStatusResponse>;
  dispatch(
    request: LocalBrowserDispatchRequest,
    signal?: AbortSignal,
  ): Promise<LocalBrowserDispatchResult>;
}

/**
 * Deterministic canonical JSON serialization matching the MV3 Chrome extension (E1).
 * Keys are lexicographically sorted; undefined object properties are omitted;
 * undefined array items serialize as null.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const parts = value.map((item) => (item === undefined ? "null" : canonicalJson(item)));
    return `[${parts.join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const entries: string[] = [];
  for (const key of keys) {
    const item = record[key];
    if (item === undefined) continue;
    entries.push(`${JSON.stringify(key)}:${canonicalJson(item)}`);
  }
  return `{${entries.join(",")}}`;
}

export function sha256Hex(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function constantTimeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function generateServerEcdhKeyPair(): {
  privateKey: KeyObject;
  publicKeyJwk: NodeJsonWebKey;
} {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const exported = publicKey.export({ format: "jwk" });
  const publicKeyJwk: NodeJsonWebKey = {
    kty: exported.kty,
    crv: exported.crv,
    x: exported.x,
    y: exported.y,
    ext: true,
  };
  return { privateKey, publicKeyJwk };
}

export function isValidP256PublicJwk(jwk: unknown): jwk is NodeJsonWebKey {
  if (!jwk || typeof jwk !== "object" || Array.isArray(jwk)) return false;
  const candidate = jwk as Record<string, unknown>;
  if (candidate.kty !== "EC" || candidate.crv !== "P-256") return false;
  if (typeof candidate.x !== "string" || typeof candidate.y !== "string") return false;
  if (!candidate.x || !candidate.y) return false;
  // Never accept a private key JWK from the client.
  if ("d" in candidate && candidate.d !== undefined) return false;
  return true;
}

export function deriveServerSessionKeys(
  localPrivateKey: KeyObject,
  peerPublicKeyJwk: NodeJsonWebKey,
  sessionId: string,
): DerivedServerSessionKeys {
  if (!isValidP256PublicJwk(peerPublicKeyJwk)) {
    throw new Error("Invalid ECDH P-256 public JWK");
  }
  const peerPublicKey = createPublicKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: peerPublicKeyJwk.x,
      y: peerPublicKeyJwk.y,
    },
    format: "jwk",
  });
  const sharedSecret = diffieHellman({
    privateKey: localPrivateKey,
    publicKey: peerPublicKey,
  });
  try {
    const salt = Buffer.from(sessionId, "utf8");
    const kAuth = Buffer.from(hkdfSync("sha256", sharedSecret, salt, HKDF_INFO.AUTH, 32));
    const kCmd = Buffer.from(hkdfSync("sha256", sharedSecret, salt, HKDF_INFO.CMD, 32));
    const kRes = Buffer.from(hkdfSync("sha256", sharedSecret, salt, HKDF_INFO.RES, 32));
    const kFill = Buffer.from(hkdfSync("sha256", sharedSecret, salt, HKDF_INFO.FILL, 32));
    return { kAuth, kCmd, kRes, kFill };
  } finally {
    sharedSecret.fill(0);
  }
}

/**
 * Helper for tests/tools holding a JWK private key to derive the matching session keys.
 */
export function deriveSessionKeysFromPrivateJwk(
  privateJwk: NodeJsonWebKey,
  peerPublicKeyJwk: NodeJsonWebKey,
  sessionId: string,
): DerivedServerSessionKeys {
  const privateKey = createPrivateKey({ key: privateJwk, format: "jwk" });
  return deriveServerSessionKeys(privateKey, peerPublicKeyJwk, sessionId);
}

export function wipeServerSessionKeys(keys: DerivedServerSessionKeys | null | undefined): void {
  if (!keys) return;
  keys.kAuth.fill(0);
  keys.kCmd.fill(0);
  keys.kRes.fill(0);
  keys.kFill.fill(0);
}

export function signHmacBase64Url(key: Buffer, message: string): string {
  return createHmac("sha256", key).update(message, "utf8").digest("base64url");
}

export function verifyHmacBase64Url(
  key: Buffer,
  message: string,
  signatureBase64Url: string,
): boolean {
  if (!signatureBase64Url || typeof signatureBase64Url !== "string") return false;
  let provided: Buffer;
  try {
    provided = Buffer.from(signatureBase64Url, "base64url");
  } catch {
    return false;
  }
  if (provided.length !== 32) return false;
  const expected = createHmac("sha256", key).update(message, "utf8").digest();
  return constantTimeEqualBytes(expected, provided);
}

export function buildWsAuthProof(
  kAuth: Buffer,
  sessionId: string,
  timestamp: number,
  nonce: string,
): string {
  return signHmacBase64Url(kAuth, `ws-auth:${sessionId}:${timestamp}:${nonce}`);
}

export function verifyWsAuthProof(
  kAuth: Buffer,
  sessionId: string,
  timestamp: number,
  nonce: string,
  proof: string,
): boolean {
  return verifyHmacBase64Url(kAuth, `ws-auth:${sessionId}:${timestamp}:${nonce}`, proof);
}

export function buildRevokeSelfProof(kAuth: Buffer, sessionId: string, timestamp: number): string {
  return signHmacBase64Url(kAuth, `revoke:${sessionId}:${timestamp}`);
}

export function verifyRevokeSelfProof(
  kAuth: Buffer,
  sessionId: string,
  timestamp: number,
  proof: string,
): boolean {
  return verifyHmacBase64Url(kAuth, `revoke:${sessionId}:${timestamp}`, proof);
}

export function canonicalEnvelopeSigningString(
  envelope: Pick<
    CommandEnvelope,
    "sessionId" | "callId" | "nonce" | "issuedAt" | "expiresAt" | "origin" | "action" | "argsHash"
  >,
): string {
  return [
    envelope.sessionId,
    envelope.callId,
    envelope.nonce,
    String(envelope.issuedAt),
    String(envelope.expiresAt),
    envelope.origin,
    envelope.action,
    envelope.argsHash,
  ].join("|");
}

export function signCommandEnvelope(
  kCmd: Buffer,
  unsigned: UnsignedCommandEnvelope,
  payload: unknown,
): CommandEnvelope {
  const argsHash = sha256Hex(canonicalJson(payload));
  const signingString = canonicalEnvelopeSigningString({ ...unsigned, argsHash });
  const signature = signHmacBase64Url(kCmd, signingString);
  return {
    ...unsigned,
    argsHash,
    signature,
  };
}

export function verifyCommandEnvelope(
  kCmd: Buffer,
  envelope: CommandEnvelope,
  payload: unknown,
): boolean {
  if (
    !envelope ||
    typeof envelope.argsHash !== "string" ||
    typeof envelope.signature !== "string"
  ) {
    return false;
  }
  const expectedArgsHash = sha256Hex(canonicalJson(payload));
  if (!constantTimeEqualStrings(expectedArgsHash, envelope.argsHash)) return false;
  return verifyHmacBase64Url(kCmd, canonicalEnvelopeSigningString(envelope), envelope.signature);
}

export function canonicalStateSigningString(frame: Omit<WsStateSyncFrame, "signature">): string {
  const sortedOrigins = [...frame.allowedOrigins].sort().join(",");
  return `state:${frame.sessionId}:${frame.activeOrigin ?? ""}:${sortedOrigins}:${
    frame.pendingWriteConfirm ? "1" : "0"
  }:${frame.ts}`;
}

export function signStateSyncFrame(
  kRes: Buffer,
  frame: Omit<WsStateSyncFrame, "signature">,
): WsStateSyncFrame {
  return {
    ...frame,
    signature: signHmacBase64Url(kRes, canonicalStateSigningString(frame)),
  };
}

export function verifyStateSyncFrame(kRes: Buffer, frame: WsStateSyncFrame): boolean {
  if (!frame || typeof frame.signature !== "string") return false;
  const { signature, ...unsigned } = frame;
  return verifyHmacBase64Url(kRes, canonicalStateSigningString(unsigned), signature);
}

export function signResultFramePayload(
  kRes: Buffer,
  params: { sessionId: string; callId: string; ok: boolean; dataOrError: unknown },
): string {
  const bodyHash = sha256Hex(canonicalJson(params.dataOrError));
  return signHmacBase64Url(
    kRes,
    `${params.sessionId}:${params.callId}:${String(params.ok)}:${bodyHash}`,
  );
}

export function verifyResultFrame(kRes: Buffer, frame: WsResultFrame): boolean {
  if (!frame || typeof frame.signature !== "string") return false;
  const dataOrError = frame.ok ? frame.data : frame.error;
  const bodyHash = sha256Hex(canonicalJson(dataOrError));
  const message = `${frame.sessionId}:${frame.callId}:${String(frame.ok)}:${bodyHash}`;
  return verifyHmacBase64Url(kRes, message, frame.signature);
}

export function buildBlindFillAad(ctx: BlindFillAadContext): Buffer {
  return Buffer.from(`${ctx.sessionId}|${ctx.callId}|${ctx.expectedOrigin}|${ctx.ref}`, "utf8");
}

export function encryptBlindFillSecret(
  kFill: Buffer,
  plaintext: string,
  aadContext: BlindFillAadContext,
): EncryptedBlindFillCipher {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", kFill, iv, { authTagLength: 16 });
  cipher.setAAD(buildBlindFillAad(aadContext));
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString("base64url"),
    iv: iv.toString("base64url"),
    tag: tag.toString("base64url"),
  };
}

export function decryptBlindFillSecret(
  kFill: Buffer,
  cipherPayload: EncryptedBlindFillCipher,
  aadContext: BlindFillAadContext,
): Buffer {
  const iv = Buffer.from(cipherPayload.iv, "base64url");
  if (iv.length !== 12) {
    throw new Error("Invalid AES-GCM IV length");
  }
  const tag = Buffer.from(cipherPayload.tag, "base64url");
  if (tag.length !== 16) {
    throw new Error("Invalid AES-GCM tag length");
  }
  const ciphertext = Buffer.from(cipherPayload.ciphertext, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", kFill, iv, { authTagLength: 16 });
  decipher.setAAD(buildBlindFillAad(aadContext));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function localBrowserForwardSecret(encryptionKey: string): string {
  return createHmac("sha256", encryptionKey).update(LOCAL_BROWSER_FORWARD_PURPOSE).digest("hex");
}

export function validLocalBrowserForwardSecret(
  expectedSecret: string,
  authorizationHeader: string | undefined,
): boolean {
  if (!expectedSecret || !authorizationHeader) return false;
  if (!authorizationHeader.startsWith("Bearer ")) return false;
  const token = authorizationHeader.slice("Bearer ".length).trim();
  if (!token) return false;
  return constantTimeEqualStrings(expectedSecret, token);
}

export function parseAllowedExtensionIds(
  raw: string | undefined = process.env.LOCAL_BROWSER_ALLOWED_EXTENSION_IDS,
): Set<string> | null {
  if (!raw?.trim()) return null;
  const ids = raw
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => LOCAL_BROWSER_EXTENSION_ID_RE.test(entry));
  return ids.length > 0 ? new Set(ids) : new Set<string>();
}

/**
 * Validates that an HTTP/WS Origin header belongs to a Chrome extension (32-char [a-p] ID)
 * and, when LOCAL_BROWSER_ALLOWED_EXTENSION_IDS is configured, matches the allowlist.
 * Returns the 32-char extensionId on success, or null on rejection.
 */
export function resolveAllowedExtensionOrigin(
  origin: string | undefined,
  allowedIds: ReadonlySet<string> | null = parseAllowedExtensionIds(),
): string | null {
  if (!origin) return null;
  const match = LOCAL_BROWSER_EXTENSION_ORIGIN_RE.exec(origin);
  if (!match) return null;
  const extensionId = match[1]!;
  if (allowedIds !== null && !allowedIds.has(extensionId)) return null;
  return extensionId;
}
