import type {
  CommandEnvelope,
  DerivedSessionKeys,
  SerializedSessionKeys,
  UnsignedCommandEnvelope,
  WsStateSyncFrame,
} from "./types.ts";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export const HKDF_INFO = {
  AUTH: "torchling:local-browser:v1:auth",
  CMD: "torchling:local-browser:v1:cmd",
  RES: "torchling:local-browser:v1:res",
  FILL: "torchling:local-browser:v1:fill",
} as const;

function getSubtle(): SubtleCrypto {
  return globalThis.crypto.subtle;
}

export function utf8Encode(value: string): Uint8Array<ArrayBuffer> {
  return textEncoder.encode(value) as Uint8Array<ArrayBuffer>;
}

export function utf8Decode(bytes: Uint8Array): string {
  return textDecoder.decode(bytes);
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new Error("Invalid hex string");
  }
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return globalThis.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(padLen);
  const binary = globalThis.atob(padded);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function randomHex(byteLength = 16): string {
  const bytes = new Uint8Array(new ArrayBuffer(byteLength));
  globalThis.crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export function randomBytes(byteLength: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(byteLength));
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

/**
 * Constant-time equality comparison over byte arrays.
 */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i += 1) {
    const byteA = i < a.length ? a[i]! : 0;
    const byteB = i < b.length ? b[i]! : 0;
    diff |= byteA ^ byteB;
  }
  return diff === 0;
}

export function constantTimeEqualAscii(a: string, b: string): boolean {
  return constantTimeEqual(utf8Encode(a), utf8Encode(b));
}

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
    if (item === undefined) {
      continue;
    }
    entries.push(`${JSON.stringify(key)}:${canonicalJson(item)}`);
  }
  return `{${entries.join(",")}}`;
}

export async function sha256Hex(input: string | Uint8Array<ArrayBuffer>): Promise<string> {
  const data = typeof input === "string" ? utf8Encode(input) : input;
  const digest = await getSubtle().digest("SHA-256", data);
  return bytesToHex(new Uint8Array(digest));
}

export interface EphemeralEcdhKeyPair {
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  publicKeyJwk: JsonWebKey;
}

export async function generateEcdhKeyPair(): Promise<EphemeralEcdhKeyPair> {
  const pair = await getSubtle().generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ]);
  const publicKeyJwk = await getSubtle().exportKey("jwk", pair.publicKey);
  return {
    privateKey: pair.privateKey,
    publicKey: pair.publicKey,
    publicKeyJwk,
  };
}

async function importHmacKey(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return getSubtle().importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

async function importAesGcmKey(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return getSubtle().importKey("raw", raw, { name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
}

async function hkdfDerive256(
  baseKey: CryptoKey,
  salt: Uint8Array<ArrayBuffer>,
  info: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const bits = await getSubtle().deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt,
      info: utf8Encode(info),
    },
    baseKey,
    256,
  );
  return new Uint8Array(bits);
}

export async function deriveSessionKeys(
  localPrivateKey: CryptoKey,
  peerPublicKeyJwk: JsonWebKey,
  sessionId: string,
): Promise<DerivedSessionKeys> {
  const subtle = getSubtle();
  const peerPublicKey = await subtle.importKey(
    "jwk",
    peerPublicKeyJwk,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const sharedBits = await subtle.deriveBits(
    { name: "ECDH", public: peerPublicKey },
    localPrivateKey,
    256,
  );
  const sharedBytes = new Uint8Array(sharedBits);
  try {
    const baseKey = await subtle.importKey("raw", sharedBytes, "HKDF", false, ["deriveBits"]);
    const salt = utf8Encode(sessionId);
    const [rawAuth, rawCmd, rawRes, rawFill] = await Promise.all([
      hkdfDerive256(baseKey, salt, HKDF_INFO.AUTH),
      hkdfDerive256(baseKey, salt, HKDF_INFO.CMD),
      hkdfDerive256(baseKey, salt, HKDF_INFO.RES),
      hkdfDerive256(baseKey, salt, HKDF_INFO.FILL),
    ]);
    const [kAuth, kCmd, kRes, kFill] = await Promise.all([
      importHmacKey(rawAuth),
      importHmacKey(rawCmd),
      importHmacKey(rawRes),
      importAesGcmKey(rawFill),
    ]);
    return { kAuth, kCmd, kRes, kFill, rawAuth, rawCmd, rawRes, rawFill };
  } finally {
    sharedBytes.fill(0);
  }
}

export function serializeSessionKeys(keys: DerivedSessionKeys): SerializedSessionKeys {
  return {
    kAuth: bytesToBase64Url(keys.rawAuth),
    kCmd: bytesToBase64Url(keys.rawCmd),
    kRes: bytesToBase64Url(keys.rawRes),
    kFill: bytesToBase64Url(keys.rawFill),
  };
}

export async function deserializeSessionKeys(
  serialized: SerializedSessionKeys,
): Promise<DerivedSessionKeys> {
  const rawAuth = base64UrlToBytes(serialized.kAuth);
  const rawCmd = base64UrlToBytes(serialized.kCmd);
  const rawRes = base64UrlToBytes(serialized.kRes);
  const rawFill = base64UrlToBytes(serialized.kFill);
  const [kAuth, kCmd, kRes, kFill] = await Promise.all([
    importHmacKey(rawAuth),
    importHmacKey(rawCmd),
    importHmacKey(rawRes),
    importAesGcmKey(rawFill),
  ]);
  return { kAuth, kCmd, kRes, kFill, rawAuth, rawCmd, rawRes, rawFill };
}

export function wipeSessionKeys(keys: DerivedSessionKeys | null): void {
  if (!keys) {
    return;
  }
  keys.rawAuth.fill(0);
  keys.rawCmd.fill(0);
  keys.rawRes.fill(0);
  keys.rawFill.fill(0);
}

export async function signHmacBase64Url(key: CryptoKey, message: string): Promise<string> {
  const sig = await getSubtle().sign("HMAC", key, utf8Encode(message));
  return bytesToBase64Url(new Uint8Array(sig));
}

export async function verifyHmacBase64Url(
  key: CryptoKey,
  message: string,
  signatureBase64Url: string,
): Promise<boolean> {
  if (!signatureBase64Url || typeof signatureBase64Url !== "string") {
    return false;
  }
  let providedBytes: Uint8Array;
  try {
    providedBytes = base64UrlToBytes(signatureBase64Url);
  } catch {
    return false;
  }
  const expectedSig = new Uint8Array(await getSubtle().sign("HMAC", key, utf8Encode(message)));
  return constantTimeEqual(expectedSig, providedBytes);
}

export async function buildWsAuthProof(
  kAuth: CryptoKey,
  sessionId: string,
  timestamp: number,
  nonce: string,
): Promise<string> {
  return signHmacBase64Url(kAuth, `ws-auth:${sessionId}:${timestamp}:${nonce}`);
}

export async function buildRevokeSelfProof(
  kAuth: CryptoKey,
  sessionId: string,
  timestamp: number,
): Promise<string> {
  return signHmacBase64Url(kAuth, `revoke:${sessionId}:${timestamp}`);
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

export async function signCommandEnvelope(
  kCmd: CryptoKey,
  unsigned: UnsignedCommandEnvelope,
  payload: unknown,
): Promise<CommandEnvelope> {
  const argsHash = await sha256Hex(canonicalJson(payload));
  const signingString = canonicalEnvelopeSigningString({ ...unsigned, argsHash });
  const signature = await signHmacBase64Url(kCmd, signingString);
  return {
    ...unsigned,
    argsHash,
    signature,
  };
}

export async function verifyCommandEnvelope(
  kCmd: CryptoKey,
  envelope: CommandEnvelope,
  payload: unknown,
): Promise<boolean> {
  if (
    !envelope ||
    typeof envelope.argsHash !== "string" ||
    typeof envelope.signature !== "string"
  ) {
    return false;
  }
  const expectedArgsHash = await sha256Hex(canonicalJson(payload));
  if (!constantTimeEqualAscii(expectedArgsHash, envelope.argsHash)) {
    return false;
  }
  const signingString = canonicalEnvelopeSigningString(envelope);
  return verifyHmacBase64Url(kCmd, signingString, envelope.signature);
}

export function canonicalStateSigningString(frame: Omit<WsStateSyncFrame, "signature">): string {
  const sortedOrigins = [...frame.allowedOrigins].sort().join(",");
  return `state:${frame.sessionId}:${frame.activeOrigin ?? ""}:${sortedOrigins}:${
    frame.pendingWriteConfirm ? "1" : "0"
  }:${frame.ts}`;
}

export async function signStateSyncFrame(
  kRes: CryptoKey,
  frame: Omit<WsStateSyncFrame, "signature">,
): Promise<WsStateSyncFrame> {
  const signature = await signHmacBase64Url(kRes, canonicalStateSigningString(frame));
  return {
    ...frame,
    signature,
  };
}

export async function signResultFramePayload(
  kRes: CryptoKey,
  params: {
    sessionId: string;
    callId: string;
    ok: boolean;
    dataOrError: unknown;
  },
): Promise<string> {
  const bodyHash = await sha256Hex(canonicalJson(params.dataOrError));
  return signHmacBase64Url(
    kRes,
    `${params.sessionId}:${params.callId}:${String(params.ok)}:${bodyHash}`,
  );
}

export interface BlindFillAadContext {
  sessionId: string;
  callId: string;
  expectedOrigin: string;
  ref: string;
}

export function buildBlindFillAad(ctx: BlindFillAadContext): Uint8Array<ArrayBuffer> {
  return utf8Encode(`${ctx.sessionId}|${ctx.callId}|${ctx.expectedOrigin}|${ctx.ref}`);
}

export interface EncryptedBlindFillCipher {
  ciphertext: string;
  iv: string;
  tag: string;
}

export async function encryptBlindFillSecret(
  kFill: CryptoKey,
  plaintext: string,
  aadContext: BlindFillAadContext,
): Promise<EncryptedBlindFillCipher> {
  const iv = randomBytes(12);
  const additionalData = buildBlindFillAad(aadContext);
  const encryptedBuf = await getSubtle().encrypt(
    { name: "AES-GCM", iv, additionalData, tagLength: 128 },
    kFill,
    utf8Encode(plaintext),
  );
  const full = new Uint8Array(encryptedBuf);
  const cipherLen = full.length - 16;
  const ciphertext = full.subarray(0, cipherLen);
  const tag = full.subarray(cipherLen);
  return {
    ciphertext: bytesToBase64Url(ciphertext),
    iv: bytesToBase64Url(iv),
    tag: bytesToBase64Url(tag),
  };
}

export async function decryptBlindFillSecret(
  kFillOrRawBase64Url: CryptoKey | string,
  cipher: { ciphertext: string; iv: string; tag?: string },
  aadContext: BlindFillAadContext,
): Promise<Uint8Array<ArrayBuffer>> {
  let rawKeyBytes: Uint8Array<ArrayBuffer> | null = null;
  let aesKey: CryptoKey;
  if (typeof kFillOrRawBase64Url === "string") {
    rawKeyBytes = base64UrlToBytes(kFillOrRawBase64Url);
    aesKey = await importAesGcmKey(rawKeyBytes);
  } else {
    aesKey = kFillOrRawBase64Url;
  }

  try {
    const iv = base64UrlToBytes(cipher.iv);
    if (iv.length !== 12) {
      throw new Error("Invalid AES-GCM IV length");
    }
    const ctBytes = base64UrlToBytes(cipher.ciphertext);
    let combined: Uint8Array<ArrayBuffer>;
    if (cipher.tag) {
      const tagBytes = base64UrlToBytes(cipher.tag);
      if (tagBytes.length !== 16) {
        throw new Error("Invalid AES-GCM tag length");
      }
      combined = new Uint8Array(new ArrayBuffer(ctBytes.length + tagBytes.length));
      combined.set(ctBytes, 0);
      combined.set(tagBytes, ctBytes.length);
    } else {
      combined = ctBytes;
    }

    const additionalData = buildBlindFillAad(aadContext);
    const plainBuf = await getSubtle().decrypt(
      { name: "AES-GCM", iv, additionalData, tagLength: 128 },
      aesKey,
      combined,
    );
    return new Uint8Array(plainBuf);
  } finally {
    if (rawKeyBytes) {
      rawKeyBytes.fill(0);
    }
  }
}
