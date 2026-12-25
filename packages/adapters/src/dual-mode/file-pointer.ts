import type { KeyObject } from "node:crypto";
import { createHash, createHmac, randomUUID, sign, timingSafeEqual, verify } from "node:crypto";
import { lookup } from "node:dns/promises";
import {
  ipVersion,
  isCloudMetadataAddress,
  isCloudMetadataHost,
  isInternalHostname,
  isNonPublicAddress,
  normalizeHost,
} from "@rakazo/contracts";
import type { FilePointer, FileRefKind } from "@rakazo/contracts/dual-mode";
import {
  FILE_POINTER_BYTE_LIMITS,
  FILE_POINTER_MAX_TTL_MS,
  FILE_REF_KINDS,
  isStrictHttpsUrl,
  validateFilePointer,
} from "@rakazo/contracts/dual-mode";
import { ResponseTooLargeError } from "@rakazo/core";
import type { Dispatcher } from "undici";
import type { ResolvedAddress, ResolveHostname } from "../network/network-address.js";
import { egressRefused } from "../network/network-address.js";
import { createCheckedProxyDispatcher } from "../network/proxy-dispatcher.js";
import { fetchPairedWithDispatcher } from "../network/undici-fetch.js";
import { isBlockedHostname, readBodyCapped, withAbort } from "../web/web-ssrf.js";

const TOKEN_PREFIX = "dmfp1";
const MAX_TOKEN_LENGTH = 4096;
const DEFAULT_FILE_POINTER_PATH = "/api/v1/dual-mode/file-pointers";
const DEFAULT_FETCH_TIMEOUT_MS = 15_000;
const DEFAULT_USER_AGENT = "Torchling-DualMode-FilePointer/1.0";
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const UUID_V4_RE =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const MIN_HMAC_SECRET_BYTES = 32;

export type DualModeFilePointerErrorCode =
  | "FILE_POINTER_INVALID"
  | "FILE_POINTER_EGRESS_REFUSED"
  | "FILE_POINTER_REDIRECT_FORBIDDEN"
  | "FILE_POINTER_TOO_LARGE"
  | "FILE_POINTER_DIGEST_MISMATCH"
  | "FILE_POINTER_FETCH_FAILED"
  | "FILE_POINTER_TOKEN_INVALID"
  | "FILE_POINTER_TOKEN_EXPIRED";

export class DualModeFilePointerError extends Error {
  override readonly name = "DualModeFilePointerError";

  constructor(
    readonly code: DualModeFilePointerErrorCode,
    message: string,
    readonly options?: {
      readonly status?: number;
      readonly issues?: readonly string[];
      readonly cause?: unknown;
    },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
  }

  get status(): number | undefined {
    return this.options?.status;
  }

  get issues(): readonly string[] | undefined {
    return this.options?.issues;
  }
}

export type FilePointerTokenSigner =
  | {
      readonly alg: "EdDSA";
      readonly kid: string;
      readonly privateKey: KeyObject;
    }
  | {
      readonly alg: "HS256";
      readonly kid?: string;
      readonly secret: string | Uint8Array;
    };

export type FilePointerTokenVerifier =
  | {
      readonly alg: "EdDSA";
      readonly publicKeyForKid: (kid: string) => KeyObject | undefined;
    }
  | {
      readonly alg: "HS256";
      readonly secret: string | Uint8Array;
      readonly expectedKid?: string;
    };

export type FilePointerSourceKind = "artifact" | "doc_asset";

export interface FilePointerTokenClaims {
  readonly v: 1;
  readonly jti: string;
  readonly sourceKind: FilePointerSourceKind;
  readonly resourceId: string;
  readonly revisionId?: string;
  readonly orgId?: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly aclEpoch: number;
  readonly refKind: FileRefKind;
  readonly sha256: string;
  readonly mime: string;
  readonly bytes: number;
  readonly iatMs: number;
  readonly expMs: number;
}

export interface IssueFilePointerInput {
  readonly sourceKind: FilePointerSourceKind;
  readonly resourceId: string;
  readonly revisionId?: string;
  readonly orgId?: string;
  readonly spaceId: string;
  readonly userId: string;
  readonly aclEpoch: number;
  readonly refKind: FileRefKind;
  readonly sha256: string;
  readonly mime: string;
  readonly bytes: number;
  readonly ttlMs?: number;
  readonly downloadOrigin: string;
  readonly pathPrefix?: string;
  readonly nowMs?: number;
}

export interface IssuedFilePointer {
  readonly pointer: FilePointer;
  readonly token: string;
  readonly claims: FilePointerTokenClaims;
}

export interface FetchVerifiedFilePointerOptions {
  readonly fetch?: typeof globalThis.fetch;
  readonly resolveHostname?: ResolveHostname;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly nowMs?: number;
  readonly userAgent?: string;
  readonly allowedPorts?: readonly number[];
  readonly cleanup?: () => Promise<void>;
  readonly destroy?: () => void | Promise<void>;
}

export interface VerifiedFilePointerContent {
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly mime: string;
  readonly contentType: string | null;
  readonly refKind: FileRefKind;
}

interface FilePointerTokenHeader {
  readonly alg: "EdDSA" | "HS256";
  readonly typ: "DMFP";
  readonly kid?: string;
}

const defaultResolveHostname: ResolveHostname = (hostname) =>
  lookup(hostname, { all: true, verbatim: true });

function isFileRefKind(value: unknown): value is FileRefKind {
  return typeof value === "string" && (FILE_REF_KINDS as readonly string[]).includes(value);
}

function encodeBase64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function decodeBase64UrlJson(segment: string): unknown {
  if (!BASE64URL_RE.test(segment)) {
    throw new DualModeFilePointerError("FILE_POINTER_TOKEN_INVALID", "Malformed token encoding", {
      status: 403,
    });
  }
  try {
    return JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
  } catch {
    throw new DualModeFilePointerError("FILE_POINTER_TOKEN_INVALID", "Malformed token payload", {
      status: 403,
    });
  }
}

function hmacKeyBytes(secret: string | Uint8Array): Uint8Array {
  const bytes = typeof secret === "string" ? Buffer.from(secret, "utf8") : secret;
  if (bytes.byteLength < MIN_HMAC_SECRET_BYTES) {
    throw new DualModeFilePointerError(
      "FILE_POINTER_INVALID",
      `HMAC signing secret must be at least ${MIN_HMAC_SECRET_BYTES} bytes`,
    );
  }
  return bytes;
}

function normalizePathPrefix(pathPrefix: string | undefined): string {
  const raw = (pathPrefix ?? DEFAULT_FILE_POINTER_PATH).trim();
  if (!raw.startsWith("/") || raw.includes("?") || raw.includes("#") || /\s/.test(raw)) {
    throw new DualModeFilePointerError("FILE_POINTER_INVALID", "Invalid download pathPrefix");
  }
  return raw.replace(/\/+$/, "");
}

/**
 * Redacts signed download tokens from URLs or paths before logging.
 */
export function redactFilePointerPath(path: string): string {
  return path.replace(/(\/file-pointers\/)dmfp1\.[^/?#\s]+/g, "$1[REDACTED_FILE_POINTER_TOKEN]");
}

/**
 * Strict URL validation for Dual-Mode `file_pointer.download_url`:
 * HTTPS only, non-empty hostname, no credentials, no fragment (`#`).
 */
export function assertValidFilePointerUrl(rawUrl: string): URL {
  if (typeof rawUrl !== "string" || rawUrl.length === 0 || !isStrictHttpsUrl(rawUrl)) {
    throw new DualModeFilePointerError(
      "FILE_POINTER_INVALID",
      "download_url must be a valid https:// URL with a non-empty hostname",
      { status: 400 },
    );
  }
  if (rawUrl.includes("#")) {
    throw new DualModeFilePointerError(
      "FILE_POINTER_INVALID",
      "download_url must not contain a fragment",
      { status: 400 },
    );
  }
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new DualModeFilePointerError("FILE_POINTER_INVALID", "download_url is invalid", {
      status: 400,
    });
  }
  if (url.protocol !== "https:" || url.hostname.length === 0) {
    throw new DualModeFilePointerError(
      "FILE_POINTER_INVALID",
      "download_url must use https:// with a non-empty hostname",
      { status: 400 },
    );
  }
  if (url.username || url.password) {
    throw new DualModeFilePointerError(
      "FILE_POINTER_INVALID",
      "download_url must not contain credentials",
      { status: 400 },
    );
  }
  if (url.hash) {
    throw new DualModeFilePointerError(
      "FILE_POINTER_INVALID",
      "download_url must not contain a fragment",
      { status: 400 },
    );
  }
  return url;
}

/**
 * Constant-time SHA-256 verification against a 64-char lowercase hex digest.
 */
export function verifyBytesSha256(bytes: Uint8Array, expectedSha256: string): boolean {
  if (!SHA256_HEX_RE.test(expectedSha256)) return false;
  const actual = createHash("sha256").update(bytes).digest();
  const expected = Buffer.from(expectedSha256, "hex");
  if (actual.byteLength !== expected.byteLength) return false;
  return timingSafeEqual(actual, expected);
}

function assertValidClaimsStructure(
  claims: FilePointerTokenClaims,
  nowMs?: number,
): FilePointerTokenClaims {
  if (claims.v !== 1) {
    throw new DualModeFilePointerError("FILE_POINTER_TOKEN_INVALID", "Unsupported token version", {
      status: 403,
    });
  }
  if (!UUID_V4_RE.test(claims.jti)) {
    throw new DualModeFilePointerError("FILE_POINTER_TOKEN_INVALID", "Invalid token jti", {
      status: 403,
    });
  }
  if (claims.sourceKind !== "artifact" && claims.sourceKind !== "doc_asset") {
    throw new DualModeFilePointerError("FILE_POINTER_TOKEN_INVALID", "Invalid token sourceKind", {
      status: 403,
    });
  }
  if (
    typeof claims.resourceId !== "string" ||
    claims.resourceId.length === 0 ||
    typeof claims.spaceId !== "string" ||
    claims.spaceId.length === 0 ||
    typeof claims.userId !== "string" ||
    claims.userId.length === 0
  ) {
    throw new DualModeFilePointerError(
      "FILE_POINTER_TOKEN_INVALID",
      "Missing required token identity claims",
      { status: 403 },
    );
  }
  if (!Number.isSafeInteger(claims.aclEpoch) || claims.aclEpoch < 1) {
    throw new DualModeFilePointerError("FILE_POINTER_TOKEN_INVALID", "Invalid token aclEpoch", {
      status: 403,
    });
  }
  if (!isFileRefKind(claims.refKind)) {
    throw new DualModeFilePointerError("FILE_POINTER_INVALID", "Unsupported ref_kind", {
      status: 400,
    });
  }
  if (!SHA256_HEX_RE.test(claims.sha256)) {
    throw new DualModeFilePointerError("FILE_POINTER_INVALID", "sha256 must be 64 lowercase hex", {
      status: 400,
    });
  }
  if (typeof claims.mime !== "string" || claims.mime.length < 3 || claims.mime.length > 128) {
    throw new DualModeFilePointerError("FILE_POINTER_INVALID", "Invalid mime type", {
      status: 400,
    });
  }
  const maxBytes = FILE_POINTER_BYTE_LIMITS[claims.refKind];
  if (!Number.isSafeInteger(claims.bytes) || claims.bytes < 1 || claims.bytes > maxBytes) {
    throw new DualModeFilePointerError(
      "FILE_POINTER_INVALID",
      `bytes must be between 1 and ${maxBytes} for ${claims.refKind}`,
      { status: 400 },
    );
  }
  if (
    !Number.isSafeInteger(claims.iatMs) ||
    !Number.isSafeInteger(claims.expMs) ||
    claims.iatMs <= 0 ||
    claims.expMs <= claims.iatMs ||
    claims.expMs - claims.iatMs > FILE_POINTER_MAX_TTL_MS
  ) {
    throw new DualModeFilePointerError(
      "FILE_POINTER_INVALID",
      "Token TTL must be > 0 and <= 15 minutes (900s)",
      { status: 400 },
    );
  }
  if (nowMs !== undefined && claims.expMs <= nowMs) {
    throw new DualModeFilePointerError("FILE_POINTER_TOKEN_EXPIRED", "File pointer token expired", {
      status: 403,
    });
  }
  return claims;
}

/**
 * Signs a short-lived Dual-Mode file pointer download token using Ed25519 (`EdDSA`) or HMAC-SHA256 (`HS256`).
 */
export function signFilePointerToken(
  claims: FilePointerTokenClaims,
  signer: FilePointerTokenSigner,
): string {
  assertValidClaimsStructure(claims);
  const header: FilePointerTokenHeader =
    signer.alg === "EdDSA"
      ? { alg: "EdDSA", typ: "DMFP", kid: signer.kid }
      : { alg: "HS256", typ: "DMFP", ...(signer.kid ? { kid: signer.kid } : {}) };
  if (signer.alg === "EdDSA") {
    if (!signer.kid || signer.privateKey.asymmetricKeyType !== "ed25519") {
      throw new DualModeFilePointerError(
        "FILE_POINTER_INVALID",
        "EdDSA signer requires a non-empty kid and an ed25519 private key",
      );
    }
  }
  const headerSeg = encodeBase64UrlJson(header);
  const payloadSeg = encodeBase64UrlJson(claims);
  const signingInput = `${TOKEN_PREFIX}.${headerSeg}.${payloadSeg}`;
  const sig =
    signer.alg === "EdDSA"
      ? sign(null, Buffer.from(signingInput, "utf8"), signer.privateKey).toString("base64url")
      : createHmac("sha256", hmacKeyBytes(signer.secret))
          .update(signingInput, "utf8")
          .digest("base64url");
  return `${signingInput}.${sig}`;
}

/**
 * Verifies a Dual-Mode file pointer download token's signature, algorithm binding, TTL cap, and expiration.
 */
export function verifyFilePointerToken(
  token: string,
  verifier: FilePointerTokenVerifier,
  nowMs = Date.now(),
): FilePointerTokenClaims {
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    throw new DualModeFilePointerError("FILE_POINTER_TOKEN_INVALID", "Invalid token length", {
      status: 403,
    });
  }
  const parts = token.split(".");
  if (parts.length !== 4) {
    throw new DualModeFilePointerError("FILE_POINTER_TOKEN_INVALID", "Invalid token format", {
      status: 403,
    });
  }
  const [prefix, headerSeg, payloadSeg, sigSeg] = parts;
  if (
    prefix !== TOKEN_PREFIX ||
    !headerSeg ||
    !payloadSeg ||
    !sigSeg ||
    !BASE64URL_RE.test(sigSeg)
  ) {
    throw new DualModeFilePointerError("FILE_POINTER_TOKEN_INVALID", "Invalid token structure", {
      status: 403,
    });
  }
  const rawHeader = decodeBase64UrlJson(headerSeg);
  if (!rawHeader || typeof rawHeader !== "object" || Array.isArray(rawHeader)) {
    throw new DualModeFilePointerError("FILE_POINTER_TOKEN_INVALID", "Invalid token header", {
      status: 403,
    });
  }
  const header = rawHeader as Partial<FilePointerTokenHeader>;
  if (header.typ !== "DMFP" || header.alg !== verifier.alg) {
    throw new DualModeFilePointerError("FILE_POINTER_TOKEN_INVALID", "Token algorithm mismatch", {
      status: 403,
    });
  }

  const signingInput = `${TOKEN_PREFIX}.${headerSeg}.${payloadSeg}`;
  if (verifier.alg === "EdDSA") {
    if (typeof header.kid !== "string" || header.kid.length === 0) {
      throw new DualModeFilePointerError("FILE_POINTER_TOKEN_INVALID", "Missing token kid", {
        status: 403,
      });
    }
    const publicKey = verifier.publicKeyForKid(header.kid);
    if (publicKey?.asymmetricKeyType !== "ed25519") {
      throw new DualModeFilePointerError("FILE_POINTER_TOKEN_INVALID", "Unknown signing key", {
        status: 403,
      });
    }
    let valid = false;
    try {
      const sigBytes = Buffer.from(sigSeg, "base64url");
      valid =
        sigBytes.byteLength === 64 &&
        verify(null, Buffer.from(signingInput, "utf8"), publicKey, sigBytes);
    } catch {
      valid = false;
    }
    if (!valid) {
      throw new DualModeFilePointerError("FILE_POINTER_TOKEN_INVALID", "Invalid token signature", {
        status: 403,
      });
    }
  } else {
    if (verifier.expectedKid !== undefined && header.kid !== verifier.expectedKid) {
      throw new DualModeFilePointerError("FILE_POINTER_TOKEN_INVALID", "Unexpected token kid", {
        status: 403,
      });
    }
    const expectedSig = createHmac("sha256", hmacKeyBytes(verifier.secret))
      .update(signingInput, "utf8")
      .digest();
    const actualSig = Buffer.from(sigSeg, "base64url");
    if (
      actualSig.byteLength !== expectedSig.byteLength ||
      !timingSafeEqual(actualSig, expectedSig)
    ) {
      throw new DualModeFilePointerError("FILE_POINTER_TOKEN_INVALID", "Invalid token signature", {
        status: 403,
      });
    }
  }

  const rawClaims = decodeBase64UrlJson(payloadSeg);
  if (!rawClaims || typeof rawClaims !== "object" || Array.isArray(rawClaims)) {
    throw new DualModeFilePointerError("FILE_POINTER_TOKEN_INVALID", "Invalid token claims", {
      status: 403,
    });
  }
  return assertValidClaimsStructure(rawClaims as FilePointerTokenClaims, nowMs);
}

/**
 * Issues a signed `FilePointer` after enforcing `ref_kind` byte limits, TTL <= 15min,
 * 64-hex `sha256`, strict `https://` origin without credentials/fragments, and `allow_redirects: false`.
 */
export function issueFilePointer(
  input: IssueFilePointerInput,
  signer: FilePointerTokenSigner,
): IssuedFilePointer {
  const nowMs = input.nowMs ?? Date.now();
  const ttlMs = input.ttlMs ?? FILE_POINTER_MAX_TTL_MS;
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0 || ttlMs > FILE_POINTER_MAX_TTL_MS) {
    throw new DualModeFilePointerError(
      "FILE_POINTER_INVALID",
      `ttlMs must be > 0 and <= ${FILE_POINTER_MAX_TTL_MS} (15 minutes)`,
      { status: 400 },
    );
  }
  if (!isFileRefKind(input.refKind)) {
    throw new DualModeFilePointerError("FILE_POINTER_INVALID", "Unsupported ref_kind", {
      status: 400,
    });
  }
  const byteLimit = FILE_POINTER_BYTE_LIMITS[input.refKind];
  if (!Number.isSafeInteger(input.bytes) || input.bytes <= 0 || input.bytes > byteLimit) {
    throw new DualModeFilePointerError(
      "FILE_POINTER_INVALID",
      `bytes exceeds ${input.refKind} limit (${byteLimit} bytes)`,
      { status: 400 },
    );
  }
  if (!SHA256_HEX_RE.test(input.sha256)) {
    throw new DualModeFilePointerError(
      "FILE_POINTER_INVALID",
      "sha256 must be a 64-character lowercase hex string",
      { status: 400 },
    );
  }
  const originUrl = assertValidFilePointerUrl(input.downloadOrigin);
  if (originUrl.search) {
    throw new DualModeFilePointerError(
      "FILE_POINTER_INVALID",
      "downloadOrigin must not contain query parameters",
      { status: 400 },
    );
  }
  const pathPrefix = normalizePathPrefix(input.pathPrefix);
  const claims: FilePointerTokenClaims = {
    v: 1,
    jti: randomUUID(),
    sourceKind: input.sourceKind,
    resourceId: input.resourceId,
    ...(input.revisionId ? { revisionId: input.revisionId } : {}),
    ...(input.orgId ? { orgId: input.orgId } : {}),
    spaceId: input.spaceId,
    userId: input.userId,
    aclEpoch: input.aclEpoch,
    refKind: input.refKind,
    sha256: input.sha256,
    mime: input.mime,
    bytes: input.bytes,
    iatMs: nowMs,
    expMs: nowMs + ttlMs,
  };
  const token = signFilePointerToken(claims, signer);
  const downloadUrl = `${originUrl.origin}${pathPrefix}/${token}`;
  assertValidFilePointerUrl(downloadUrl);

  const pointer: FilePointer = {
    download_url: downloadUrl,
    sha256: input.sha256,
    mime: input.mime,
    bytes: input.bytes,
    issued_at: new Date(claims.iatMs).toISOString(),
    expires_at: new Date(claims.expMs).toISOString(),
    allow_redirects: false,
    ref_kind: input.refKind,
  };
  const checked = validateFilePointer(pointer, nowMs);
  if (!checked.ok) {
    throw new DualModeFilePointerError("FILE_POINTER_INVALID", checked.issues.join("; "), {
      status: 400,
      issues: checked.issues,
    });
  }
  return { pointer: checked.value, token, claims };
}

export interface FilePointerIssuerConfig {
  readonly signer: FilePointerTokenSigner;
  readonly downloadOrigin: string;
  readonly pathPrefix?: string;
  readonly defaultTtlMs?: number;
}

export function createFilePointerIssuer(config: FilePointerIssuerConfig) {
  return {
    issue(
      input: Omit<IssueFilePointerInput, "downloadOrigin" | "pathPrefix" | "ttlMs"> & {
        readonly ttlMs?: number;
      },
    ): IssuedFilePointer {
      return issueFilePointer(
        {
          ...input,
          downloadOrigin: config.downloadOrigin,
          pathPrefix: config.pathPrefix,
          ttlMs: input.ttlMs ?? config.defaultTtlMs,
        },
        config.signer,
      );
    },
  };
}

function isBlockedFilePointerHostname(hostname: string): boolean {
  const unbracketed = hostname.replace(/^\[|\]$/g, "");
  const normalized = normalizeHost(unbracketed);
  if (
    isBlockedHostname(unbracketed) ||
    isInternalHostname(normalized) ||
    isCloudMetadataHost(normalized) ||
    isCloudMetadataAddress(unbracketed)
  ) {
    return true;
  }
  return ipVersion(normalized) !== 0 && isNonPublicAddress(normalized);
}

function assertPublicFilePointerAddresses(addresses: ResolvedAddress[]): void {
  if (
    addresses.length === 0 ||
    addresses.some(
      (entry) => isNonPublicAddress(entry.address) || isCloudMetadataAddress(entry.address),
    )
  ) {
    throw new DualModeFilePointerError(
      "FILE_POINTER_EGRESS_REFUSED",
      "File pointer URL resolves to a private, loopback, link-local, or metadata address",
    );
  }
}

function assertPublicFilePointerDestination(addresses: ResolvedAddress[], hostname: string): void {
  if (isBlockedFilePointerHostname(hostname)) {
    throw new DualModeFilePointerError(
      "FILE_POINTER_EGRESS_REFUSED",
      "File pointer URL targets a private or internal host",
    );
  }
  assertPublicFilePointerAddresses(addresses);
}

/**
 * Validates that a `file_pointer` download URL is strict HTTPS and resolves exclusively to public IPs.
 */
export async function assertSafeFilePointerDestination(
  rawUrl: string,
  resolve: ResolveHostname = defaultResolveHostname,
  signal?: AbortSignal,
  allowedPorts: readonly number[] = [443],
): Promise<{ url: URL; addresses: ResolvedAddress[] }> {
  const url = assertValidFilePointerUrl(rawUrl);
  const port = Number(url.port || 443);
  if (allowedPorts.length > 0 && !allowedPorts.includes(port)) {
    throw new DualModeFilePointerError(
      "FILE_POINTER_INVALID",
      `File pointer port ${port} is not allowed`,
      { status: 400 },
    );
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (isBlockedFilePointerHostname(hostname)) {
    throw egressRefused(
      hostname,
      new DualModeFilePointerError(
        "FILE_POINTER_EGRESS_REFUSED",
        "File pointer URL targets a private, loopback, link-local, or internal host",
      ),
    );
  }
  const addresses = await withAbort(resolve(hostname), signal);
  try {
    assertPublicFilePointerAddresses(addresses);
  } catch (error) {
    throw egressRefused(hostname, error);
  }
  return { url, addresses };
}

function combineSignals(...signals: Array<AbortSignal | undefined>): AbortSignal {
  const active = signals.filter((signal): signal is AbortSignal => Boolean(signal));
  if (active.length === 0) return new AbortController().signal;
  if (active.length === 1) return active[0]!;
  return AbortSignal.any(active);
}

async function cancelResponseBody(response: Response, signal: AbortSignal): Promise<void> {
  const cancel = response.body?.cancel() ?? Promise.resolve();
  await withAbort(
    cancel.catch(() => undefined),
    signal,
  ).catch(() => undefined);
}

function isRedirectFetchError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const message = current instanceof Error ? current.message : String(current);
    if (/redirect/i.test(message)) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Safely fetches and verifies a `file_pointer`:
 * 1. Runs frozen `@rakazo/contracts/dual-mode` `validateFilePointer`;
 * 2. Enforces strict `https://` without credentials/fragments and blocks SSRF (loopback, RFC1918,
 *    cloud metadata `169.254.169.254`, IPv6-mapped, `.local`, `.internal`, and DNS rebinding);
 * 3. Forces `redirect: "error"` and explicitly rejects any `300 <= status < 400`;
 * 4. Streams up to the exact `ref_kind` / declared byte limit without buffering overflow;
 * 5. Verifies the actual payload SHA-256 in constant time against `pointer.sha256`.
 */
export async function fetchVerifiedFilePointer(
  pointerInput: unknown,
  options: FetchVerifiedFilePointerOptions = {},
): Promise<VerifiedFilePointerContent> {
  const nowMs = options.nowMs ?? Date.now();
  const validated = validateFilePointer(pointerInput, nowMs);
  if (!validated.ok) {
    throw new DualModeFilePointerError("FILE_POINTER_INVALID", validated.issues.join("; "), {
      status: 400,
      issues: validated.issues,
    });
  }
  const pointer = validated.value;
  if (pointer.allow_redirects !== false) {
    throw new DualModeFilePointerError("FILE_POINTER_INVALID", "allow_redirects must be false", {
      status: 400,
    });
  }

  const resolve = options.resolveHostname ?? defaultResolveHostname;
  const timeoutMs = options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const signal = combineSignals(options.signal, AbortSignal.timeout(timeoutMs));
  const baseFetch = fetchPairedWithDispatcher(options.fetch);
  const dispatcher = createCheckedProxyDispatcher(resolve, assertPublicFilePointerDestination);
  const cleanup =
    options.cleanup ??
    (() =>
      dispatcher.close().then(
        () => undefined,
        () => undefined,
      ));
  const destroy = options.destroy ?? (() => dispatcher.destroy());

  try {
    const { url } = await assertSafeFilePointerDestination(
      pointer.download_url,
      resolve,
      signal,
      options.allowedPorts ?? [443],
    );

    let response: Response;
    try {
      response = await withAbort(
        baseFetch(url.href, {
          method: "GET",
          redirect: "error",
          signal,
          headers: {
            "user-agent": options.userAgent ?? DEFAULT_USER_AGENT,
          },
          dispatcher,
        } as RequestInit & { dispatcher: Dispatcher }),
        signal,
      );
    } catch (error) {
      if (isRedirectFetchError(error)) {
        throw new DualModeFilePointerError(
          "FILE_POINTER_REDIRECT_FORBIDDEN",
          "Redirects are forbidden when fetching a file_pointer",
          { cause: error },
        );
      }
      throw error;
    }

    if (response.status >= 300 && response.status < 400) {
      await cancelResponseBody(response, signal);
      throw new DualModeFilePointerError(
        "FILE_POINTER_REDIRECT_FORBIDDEN",
        `Unexpected redirect status ${response.status} on file_pointer fetch`,
        { status: response.status },
      );
    }

    if (!response.ok) {
      await cancelResponseBody(response, signal);
      throw new DualModeFilePointerError(
        "FILE_POINTER_FETCH_FAILED",
        `File pointer fetch failed with HTTP ${response.status}`,
        { status: response.status },
      );
    }

    const kindLimit = FILE_POINTER_BYTE_LIMITS[pointer.ref_kind];
    const maxAllowedBytes = Math.min(kindLimit, pointer.bytes);
    const contentLengthHeader = response.headers.get("content-length");
    if (contentLengthHeader !== null) {
      const declaredLength = Number(contentLengthHeader);
      if (Number.isFinite(declaredLength) && declaredLength > maxAllowedBytes) {
        await cancelResponseBody(response, signal);
        throw new DualModeFilePointerError(
          "FILE_POINTER_TOO_LARGE",
          `Declared Content-Length (${declaredLength}) exceeds allowed limit (${maxAllowedBytes})`,
        );
      }
    }

    let body: Uint8Array;
    try {
      body = await readBodyCapped(response, maxAllowedBytes, signal);
    } catch (error) {
      if (error instanceof ResponseTooLargeError) {
        throw new DualModeFilePointerError(
          "FILE_POINTER_TOO_LARGE",
          `Downloaded body exceeds allowed byte limit (${maxAllowedBytes})`,
          { cause: error },
        );
      }
      throw error;
    }

    if (body.byteLength !== pointer.bytes) {
      throw new DualModeFilePointerError(
        body.byteLength > pointer.bytes ? "FILE_POINTER_TOO_LARGE" : "FILE_POINTER_DIGEST_MISMATCH",
        `Downloaded byte count (${body.byteLength}) does not match file_pointer.bytes (${pointer.bytes})`,
      );
    }

    if (!verifyBytesSha256(body, pointer.sha256)) {
      throw new DualModeFilePointerError(
        "FILE_POINTER_DIGEST_MISMATCH",
        "Downloaded file SHA-256 does not match file_pointer.sha256",
      );
    }

    return {
      bytes: body,
      sha256: pointer.sha256,
      mime: pointer.mime,
      contentType: response.headers.get("content-type"),
      refKind: pointer.ref_kind,
    };
  } finally {
    await withAbort(cleanup(), signal).catch(() => undefined);
    if (signal.aborted) {
      try {
        void Promise.resolve(destroy()).catch(() => undefined);
      } catch {
        // Ignore sync destroy errors.
      }
    }
  }
}
