import type { KeyObject } from "node:crypto";
import { createPublicKey, randomUUID, sign, verify } from "node:crypto";
import type {
  ContractResult,
  DirectionBJwtClaims,
  DirectionBJwtHeader,
  DualModeErrorCode,
} from "@rakazo/contracts/dual-mode";
import {
  DIRECTION_A_AUD,
  DIRECTION_B_AUD,
  DUAL_MODE_ERROR_CODES,
  validateDirectionBJwtClaims,
} from "@rakazo/contracts/dual-mode";
import type { Signer } from "../stage-a/composition/external-https.js";
import { externalSigner } from "../stage-a/external-gates/keys.js";

export type { DirectionBJwtClaims, DirectionBJwtHeader, DualModeErrorCode, Signer };
export { DIRECTION_A_AUD, DIRECTION_B_AUD, externalSigner };

export const DIRECTION_B_DEFAULT_ISSUER = "torchling";
export const DIRECTION_B_DEFAULT_TTL_SECONDS = 60;
export const DIRECTION_B_MAX_TTL_SECONDS = 60;
export const FORBIDDEN_DIRECTION_A_AUDS: ReadonlySet<string> = new Set([
  DIRECTION_A_AUD,
  "nexusone:tools",
]);

const BASE64URL_SEGMENT_RE = /^[A-Za-z0-9_-]+$/;
const ED25519_SIGNATURE_BYTES = 64;
const DUAL_MODE_ERROR_CODE_SET: ReadonlySet<string> = new Set(DUAL_MODE_ERROR_CODES);
const ALLOWED_SIGN_INPUT_KEYS = new Set([
  "sub",
  "botId",
  "orgId",
  "spaceId",
  "scope",
  "aclEpoch",
  "iss",
  "aud",
  "ttlSeconds",
  "nowSeconds",
  "jti",
]);

export interface DirectionBAssertionInput {
  sub: string;
  botId: string;
  orgId: string;
  spaceId: string;
  scope: string;
  aclEpoch: number;
  /** Defaults to `"torchling"`. */
  iss?: string;
  /** Locked to `DIRECTION_B_AUD`; any other value is rejected with `JWT_INVALID`. */
  aud?: string;
  /** Defaults to `60`. Must satisfy `0 < ttlSeconds <= 60`. */
  ttlSeconds?: number;
  /** Defaults to `Math.floor(Date.now() / 1000)`. */
  nowSeconds?: number;
  /** Defaults to `randomUUID()`. Must be a UUIDv4. */
  jti?: string;
}

export interface DirectionBAssertion {
  token: string;
  header: DirectionBJwtHeader;
  claims: DirectionBJwtClaims;
}

export interface VerifiedDirectionBAssertion {
  header: DirectionBJwtHeader;
  claims: DirectionBJwtClaims;
}

export type DirectionBKeySource =
  | KeyObject
  | string
  | ((kid: string) => KeyObject | string | undefined);

export interface VerifyDirectionBAssertionOptions {
  nowSeconds?: number;
  /** Allowed clock skew in seconds. Defaults to `5`. */
  clockSkewSeconds?: number;
  expectedIss?: string;
  /** If provided, must match `DIRECTION_B_AUD` as well. */
  expectedAud?: string;
}

/** Per-request dynamic assertion provider (invoked for every outbound request on the resource origin). */
export type DualModeAssertionProvider = (
  url: URL,
) => Promise<string | Record<string, string>> | string | Record<string, string>;

export class DualModeJwtError extends Error {
  readonly code = "JWT_INVALID" as const;

  constructor(readonly issues: readonly string[]) {
    super(`JWT_INVALID: ${issues.join("; ")}`);
    this.name = "DualModeJwtError";
  }
}

function encodeBase64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function decodeBase64UrlJson(segment: string, label: string): ContractResult<unknown> {
  if (!segment || !BASE64URL_SEGMENT_RE.test(segment)) {
    return { ok: false, code: "JWT_INVALID", issues: [`${label} is not valid base64url`] };
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, code: "JWT_INVALID", issues: [`${label} must decode to a JSON object`] };
    }
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, code: "JWT_INVALID", issues: [`${label} is not valid JSON`] };
  }
}

function resolveEd25519PublicKey(source: DirectionBKeySource, kid: string): KeyObject | undefined {
  const raw = typeof source === "function" ? source(kid) : source;
  if (!raw) return undefined;
  try {
    const key = typeof raw === "string" ? createPublicKey(raw) : raw;
    if (key.asymmetricKeyType !== "ed25519") return undefined;
    return key.type === "private" ? createPublicKey(key) : key;
  } catch {
    return undefined;
  }
}

/**
 * Signs a Direction B Ed25519 assertion JWT using the B1 signing key (`externalSigner`).
 * Self-validates header and claims with `@rakazo/contracts/dual-mode`'s
 * `validateDirectionBJwtClaims` before signing, locking `aud` to `nexusone:dual-mode-mcp:v1`
 * and enforcing `0 < exp - iat <= 60` with a unique UUIDv4 `jti` on every call.
 */
export function signDirectionBAssertion(
  input: DirectionBAssertionInput,
  signer: Signer,
): DirectionBAssertion {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new DualModeJwtError(["assertion input must be an object"]);
  }
  const unexpectedKeys = Object.keys(input).filter((key) => !ALLOWED_SIGN_INPUT_KEYS.has(key));
  if (unexpectedKeys.length > 0) {
    throw new DualModeJwtError(unexpectedKeys.map((key) => `unexpected claim input key: ${key}`));
  }
  if (!signer?.kid || typeof signer.kid !== "string" || !signer.key) {
    throw new DualModeJwtError(["signer with ed25519 private key and non-empty kid is required"]);
  }
  if (signer.key.type !== "private" || signer.key.asymmetricKeyType !== "ed25519") {
    throw new DualModeJwtError(["signer key must be an ed25519 private key"]);
  }

  const aud = input.aud ?? DIRECTION_B_AUD;
  if (FORBIDDEN_DIRECTION_A_AUDS.has(aud) || aud !== DIRECTION_B_AUD) {
    throw new DualModeJwtError([`aud must be ${DIRECTION_B_AUD}; rejected ${aud}`]);
  }

  const iat = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const ttlSeconds = input.ttlSeconds ?? DIRECTION_B_DEFAULT_TTL_SECONDS;
  const exp = iat + ttlSeconds;
  const header: DirectionBJwtHeader = {
    alg: "EdDSA",
    typ: "JWT",
    kid: signer.kid,
  };
  const claims = {
    iat,
    exp,
    iss: input.iss ?? DIRECTION_B_DEFAULT_ISSUER,
    sub: input.sub,
    aud,
    bot_id: input.botId,
    org_id: input.orgId,
    space_id: input.spaceId,
    scope: input.scope,
    acl_epoch: input.aclEpoch,
    jti: input.jti ?? randomUUID(),
  };

  const checked = validateDirectionBJwtClaims({ header, claims });
  if (!checked.ok) {
    throw new DualModeJwtError(checked.issues);
  }

  const signingInput = `${encodeBase64UrlJson(header)}.${encodeBase64UrlJson(checked.value)}`;
  const signature = sign(null, Buffer.from(signingInput, "utf8"), signer.key).toString("base64url");
  return {
    token: `${signingInput}.${signature}`,
    header,
    claims: checked.value,
  };
}

/**
 * Verifies a Direction B Ed25519 assertion JWT (format, strict header/claims contract,
 * Direction B audience lock, `0 < exp - iat <= 60`, active time window, and Ed25519 signature).
 */
export function verifyDirectionBAssertion(
  token: string,
  keySource: DirectionBKeySource,
  options: VerifyDirectionBAssertionOptions = {},
): ContractResult<VerifiedDirectionBAssertion> {
  if (typeof token !== "string" || token.trim() !== token || token.length === 0) {
    return { ok: false, code: "JWT_INVALID", issues: ["token must be a non-empty string"] };
  }
  const parts = token.split(".");
  if (parts.length !== 3) {
    return { ok: false, code: "JWT_INVALID", issues: ["JWT must have exactly 3 segments"] };
  }
  const [headerB64, claimsB64, sigB64] = parts as [string, string, string];
  if (!BASE64URL_SEGMENT_RE.test(sigB64)) {
    return { ok: false, code: "JWT_INVALID", issues: ["signature is not valid base64url"] };
  }

  const headerDecoded = decodeBase64UrlJson(headerB64, "header");
  if (!headerDecoded.ok) return headerDecoded;
  const claimsDecoded = decodeBase64UrlJson(claimsB64, "claims");
  if (!claimsDecoded.ok) return claimsDecoded;

  const claimsObject = claimsDecoded.value as Record<string, unknown>;
  if (typeof claimsObject.aud === "string" && FORBIDDEN_DIRECTION_A_AUDS.has(claimsObject.aud)) {
    return {
      ok: false,
      code: "JWT_INVALID",
      issues: [`Direction A audience ${claimsObject.aud} is forbidden for Direction B`],
    };
  }
  if (options.expectedAud !== undefined && options.expectedAud !== DIRECTION_B_AUD) {
    return {
      ok: false,
      code: "JWT_INVALID",
      issues: [`expectedAud must be ${DIRECTION_B_AUD}`],
    };
  }

  const validated = validateDirectionBJwtClaims({
    header: headerDecoded.value,
    claims: claimsDecoded.value,
  });
  if (!validated.ok) return validated;

  const header = headerDecoded.value as DirectionBJwtHeader;
  const claims = validated.value;
  if (options.expectedIss !== undefined && claims.iss !== options.expectedIss) {
    return {
      ok: false,
      code: "JWT_INVALID",
      issues: [`iss mismatch: expected ${options.expectedIss}`],
    };
  }

  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const skew = Math.max(0, options.clockSkewSeconds ?? 5);
  if (nowSeconds > claims.exp + skew) {
    return { ok: false, code: "JWT_INVALID", issues: ["JWT assertion has expired"] };
  }
  if (claims.iat > nowSeconds + skew) {
    return { ok: false, code: "JWT_INVALID", issues: ["JWT assertion iat is in the future"] };
  }

  const publicKey = resolveEd25519PublicKey(keySource, header.kid);
  if (!publicKey) {
    return {
      ok: false,
      code: "JWT_INVALID",
      issues: [`no valid ed25519 public key found for kid ${header.kid}`],
    };
  }

  const signatureBytes = Buffer.from(sigB64, "base64url");
  if (signatureBytes.length !== ED25519_SIGNATURE_BYTES) {
    return { ok: false, code: "JWT_INVALID", issues: ["invalid Ed25519 signature length"] };
  }

  const verified = verify(
    null,
    Buffer.from(`${headerB64}.${claimsB64}`, "utf8"),
    publicKey,
    signatureBytes,
  );
  if (!verified) {
    return { ok: false, code: "JWT_INVALID", issues: ["Ed25519 signature verification failed"] };
  }

  return { ok: true, value: { header, claims } };
}

/**
 * Creates a per-request dynamic header provider for `McpHeaderPolicy.dynamicHeaders` and
 * `RemoteMcpOptions.assertionProvider`. Every call issues a fresh JWT with a unique UUIDv4 `jti`.
 */
export function createDirectionBAssertionProvider(
  signer: Signer | (() => Signer | undefined),
  resolveInput: (url: URL) => DirectionBAssertionInput | Promise<DirectionBAssertionInput>,
): (url: URL) => Promise<Record<string, string>> {
  return async (url: URL): Promise<Record<string, string>> => {
    const activeSigner = typeof signer === "function" ? signer() : signer;
    if (!activeSigner) {
      throw new DualModeJwtError(["Direction B Ed25519 signer is unavailable"]);
    }
    const input = await resolveInput(url);
    const { token } = signDirectionBAssertion(input, activeSigner);
    return { Authorization: `Bearer ${token}` };
  };
}

/** Normalizes a `DualModeAssertionProvider` result into outbound HTTP headers. */
export async function resolveDualModeAssertionHeaders(
  provider: DualModeAssertionProvider,
  url: URL,
): Promise<Record<string, string>> {
  const provided = await provider(url);
  if (typeof provided === "string") {
    const trimmed = provided.trim();
    if (!trimmed) return {};
    return { Authorization: trimmed.startsWith("Bearer ") ? trimmed : `Bearer ${trimmed}` };
  }
  return provided;
}

export type DualModeMcpErrorClassification =
  | {
      code: "ACL_REVOKED";
      action: "kill_connection";
      killConnection: true;
      rejectThisCallOnly: false;
      httpStatus?: number;
      markdownSummary?: string;
    }
  | {
      code: "SCOPE_DENIED";
      action: "reject_this_call_only";
      killConnection: false;
      rejectThisCallOnly: true;
      httpStatus?: number;
      markdownSummary?: string;
    }
  | {
      code: Exclude<DualModeErrorCode, "ACL_REVOKED" | "SCOPE_DENIED">;
      action: "keep_connection";
      killConnection: false;
      rejectThisCallOnly: true;
      httpStatus?: number;
      markdownSummary?: string;
    };

type StructuredCandidate = {
  code?: unknown;
  http_status?: unknown;
  httpStatus?: unknown;
  kill_connection?: unknown;
  reject_this_call_only?: unknown;
  markdown_summary?: unknown;
};

function asPlainObject(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function toClassification(
  candidate: StructuredCandidate,
  fallbackHttpStatus?: number,
): DualModeMcpErrorClassification | undefined {
  if (typeof candidate.code !== "string" || !DUAL_MODE_ERROR_CODE_SET.has(candidate.code)) {
    return undefined;
  }
  const code = candidate.code as DualModeErrorCode;
  const httpStatus =
    typeof candidate.http_status === "number"
      ? candidate.http_status
      : typeof candidate.httpStatus === "number"
        ? candidate.httpStatus
        : fallbackHttpStatus;
  const markdownSummary =
    typeof candidate.markdown_summary === "string" ? candidate.markdown_summary : undefined;

  if (code === "ACL_REVOKED") {
    return {
      code: "ACL_REVOKED",
      action: "kill_connection",
      killConnection: true,
      rejectThisCallOnly: false,
      ...(httpStatus !== undefined ? { httpStatus } : {}),
      ...(markdownSummary !== undefined ? { markdownSummary } : {}),
    };
  }
  if (code === "SCOPE_DENIED") {
    return {
      code: "SCOPE_DENIED",
      action: "reject_this_call_only",
      killConnection: false,
      rejectThisCallOnly: true,
      ...(httpStatus !== undefined ? { httpStatus } : {}),
      ...(markdownSummary !== undefined ? { markdownSummary } : {}),
    };
  }
  return {
    code,
    action: "keep_connection",
    killConnection: false,
    rejectThisCallOnly: true,
    ...(httpStatus !== undefined ? { httpStatus } : {}),
    ...(markdownSummary !== undefined ? { markdownSummary } : {}),
  };
}

function tryParseJsonFromText(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("{")) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return undefined;
    }
  }
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function classifyStructuredValue(
  value: unknown,
  fallbackHttpStatus: number | undefined,
  depth: number,
): DualModeMcpErrorClassification | undefined {
  if (depth > 4 || value == null) return undefined;
  if (typeof value === "string") {
    const parsed = tryParseJsonFromText(value);
    if (parsed !== undefined) {
      return classifyStructuredValue(parsed, fallbackHttpStatus, depth + 1);
    }
    return undefined;
  }
  const record = asPlainObject(value);
  if (!record) return undefined;

  const direct = toClassification(record, fallbackHttpStatus);
  if (direct) return direct;

  if (record.error !== undefined) {
    const nested = classifyStructuredValue(record.error, fallbackHttpStatus, depth + 1);
    if (nested) return nested;
  }
  if (record.data !== undefined) {
    const nested = classifyStructuredValue(record.data, fallbackHttpStatus, depth + 1);
    if (nested) return nested;
  }
  if (record.structuredContent !== undefined) {
    const nested = classifyStructuredValue(record.structuredContent, fallbackHttpStatus, depth + 1);
    if (nested) return nested;
  }
  if (Array.isArray(record.content)) {
    for (const block of record.content) {
      const text = asPlainObject(block)?.text;
      if (typeof text === "string") {
        const nested = classifyStructuredValue(text, fallbackHttpStatus, depth + 1);
        if (nested) return nested;
      }
    }
  }
  return undefined;
}

/**
 * Classifies a Dual-Mode MCP tool result or thrown transport/protocol error so session caches
 * distinguish `ACL_REVOKED` (`kill_connection: true`) from `SCOPE_DENIED` (`reject_this_call_only: true`).
 */
export function classifyDualModeMcpError(
  errOrResult: unknown,
  depth = 0,
): DualModeMcpErrorClassification | undefined {
  if (depth > 4 || errOrResult == null) return undefined;

  if (errOrResult instanceof Error) {
    const errRecord = errOrResult as Error & {
      code?: unknown;
      status?: unknown;
      http_status?: unknown;
      data?: unknown;
      error?: unknown;
    };
    const httpStatus =
      typeof errRecord.http_status === "number"
        ? errRecord.http_status
        : typeof errRecord.status === "number"
          ? errRecord.status
          : typeof errRecord.code === "number" && errRecord.code >= 400 && errRecord.code < 600
            ? errRecord.code
            : undefined;

    const fromFields =
      classifyStructuredValue(errRecord.error, httpStatus, depth + 1) ??
      classifyStructuredValue(errRecord.data, httpStatus, depth + 1) ??
      toClassification(errRecord, httpStatus) ??
      classifyStructuredValue(errOrResult.message, httpStatus, depth + 1);
    if (fromFields) return fromFields;

    // Fallback for plain HTTP 401/403 transport errors whose body mentions the canonical code.
    if (httpStatus === 401 || httpStatus === 403) {
      if (/\bACL_REVOKED\b/.test(errOrResult.message)) {
        return toClassification({ code: "ACL_REVOKED", http_status: httpStatus });
      }
      if (/\bSCOPE_DENIED\b/.test(errOrResult.message)) {
        return toClassification({ code: "SCOPE_DENIED", http_status: httpStatus });
      }
    }

    if (errOrResult.cause !== undefined) {
      return classifyDualModeMcpError(errOrResult.cause, depth + 1);
    }
    return undefined;
  }

  const record = asPlainObject(errOrResult);
  if (!record) return undefined;

  // Never misclassify a normal non-error MCP tool result whose text happens to discuss error codes.
  const looksLikeToolResult =
    "content" in record || "structuredContent" in record || "isError" in record;
  if (
    looksLikeToolResult &&
    record.isError !== true &&
    record.error === undefined &&
    record.code === undefined
  ) {
    return undefined;
  }

  return classifyStructuredValue(record, undefined, depth);
}
