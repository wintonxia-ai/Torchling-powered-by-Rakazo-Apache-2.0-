// Test-only mirror of TorchLink-Web e0f82fbd apps/bff/src/auth/host-assertion.ts.
import crypto from "node:crypto";
import { z } from "zod";

export const HOST_ASSERTION_HEADER = "x-torchlink-host-assertion";
export const HOST_ASSERTION_MAX_TTL_SECONDS = 60;
export const HOST_ASSERTION_CLOCK_SKEW_SECONDS = 5;

export const ALLOWED_HOST_ASSERTION_ROLES = ["manager", "operator", "ops_admin"] as const;
export type HostAssertionRole = (typeof ALLOWED_HOST_ASSERTION_ROLES)[number];

const HostAssertionHeaderSchema = z.object({
  alg: z.enum(["HS256", "EdDSA"]),
  typ: z.string().optional(),
});

const HostAssertionClaimsSchema = z.object({
  sub: z.string().trim().min(1),
  tenantId: z.string().trim().min(1),
  legalEntityId: z.string().trim().min(1),
  projectId: z.string().trim().min(1),
  roles: z.array(z.enum(ALLOWED_HOST_ASSERTION_ROLES)).min(1),
  iat: z.number().int().finite(),
  exp: z.number().int().finite(),
  jti: z.string().trim().min(1),
  name: z.string().trim().min(1).optional(),
  title: z.string().trim().min(1).optional(),
  orgName: z.string().trim().min(1).optional(),
  mailboxId: z.string().trim().min(1).optional(),
  mailboxAddress: z.string().trim().min(3).optional(),
  email: z.string().trim().min(3).optional(),
});

export type HostAssertionClaims = z.infer<typeof HostAssertionClaimsSchema>;

export interface HostAssertionVerificationConfig {
  /** HS256 shared secret (from BFF_HOST_ASSERTION_SECRET) */
  hostAssertionSecret?: string;
  /** Ed25519 PEM public key (from BFF_HOST_ASSERTION_PUBLIC_KEY_PEM) */
  hostAssertionPublicKeyPem?: string;
}

export type HostAssertionVerifyResult =
  | { ok: true; claims: HostAssertionClaims }
  | {
      ok: false;
      status: 401 | 503;
      code: "401_UNAUTHENTICATED" | "HTTP_ERROR";
      reason:
        | "not_configured"
        | "malformed_jwt"
        | "unsupported_alg"
        | "invalid_signature"
        | "invalid_claims"
        | "ttl_exceeded"
        | "outside_time_window"
        | "jti_replayed";
      message: string;
    };

/**
 * Single-use JTI anti-replay cache with automatic expired-entry cleanup.
 */
export class HostAssertionReplayCache {
  private readonly entries = new Map<string, number>();

  private prune(nowMs: number): void {
    for (const [jti, expiresAtMs] of this.entries.entries()) {
      if (expiresAtMs <= nowMs) {
        this.entries.delete(jti);
      }
    }
  }

  /**
   * Records `jti` if not yet seen; returns false on replay.
   */
  consume(jti: string, expiresAtMs: number, nowMs = Date.now()): boolean {
    this.prune(nowMs);
    if (this.entries.has(jti)) {
      return false;
    }
    this.entries.set(jti, expiresAtMs);
    return true;
  }

  get size(): number {
    return this.entries.size;
  }
}

function base64UrlDecodeToBuffer(segment: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) return null;
  try {
    return Buffer.from(segment, "base64url");
  } catch {
    return null;
  }
}

function base64UrlDecodeJson(segment: string): unknown | null {
  const buf = base64UrlDecodeToBuffer(segment);
  if (!buf) return null;
  try {
    return JSON.parse(buf.toString("utf8")) as unknown;
  } catch {
    return null;
  }
}

/**
 * Verifies a server-to-server signed `X-TorchLink-Host-Assertion` JWT.
 * Security invariants:
 * - Fail-closed (503) if neither HS256 secret nor Ed25519 public key is configured
 * - Strict algorithm allowlist: HS256 | EdDSA only (rejects alg=none or arbitrary algorithms)
 * - Cryptographic signature verified via node:crypto BEFORE trusting any claims
 * - Hard TTL ceiling: exp - iat <= 60s
 * - Time window: now in [iat - 5, exp + 5]
 * - Single-use jti replay protection (second use immediately returns 401)
 */
export function verifyHostAssertionJwt(
  rawToken: string,
  config: HostAssertionVerificationConfig,
  replayCache: HostAssertionReplayCache,
  nowMs = Date.now(),
): HostAssertionVerifyResult {
  const secret = config.hostAssertionSecret?.trim() || "";
  const publicKeyPem = config.hostAssertionPublicKeyPem?.trim() || "";

  if (!secret && !publicKeyPem) {
    return {
      ok: false,
      status: 503,
      code: "HTTP_ERROR",
      reason: "not_configured",
      message: "宿主 SSO 断言验签密钥未配置（fail-closed 已拒绝断言请求）",
    };
  }

  const trimmed = rawToken.trim();
  const parts = trimmed.split(".");
  if (parts.length !== 3 || parts.some((p) => p.length === 0)) {
    return {
      ok: false,
      status: 401,
      code: "401_UNAUTHENTICATED",
      reason: "malformed_jwt",
      message: "宿主 SSO 断言 JWT 格式无效",
    };
  }

  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
  const headerRaw = base64UrlDecodeJson(headerB64);
  const headerParsed = HostAssertionHeaderSchema.safeParse(headerRaw);
  if (!headerParsed.success) {
    return {
      ok: false,
      status: 401,
      code: "401_UNAUTHENTICATED",
      reason: "unsupported_alg",
      message: "宿主 SSO 断言签名算法不受支持（仅允许 HS256 或 EdDSA）",
    };
  }

  const sigBuf = base64UrlDecodeToBuffer(sigB64);
  if (!sigBuf || sigBuf.length === 0) {
    return {
      ok: false,
      status: 401,
      code: "401_UNAUTHENTICATED",
      reason: "invalid_signature",
      message: "宿主 SSO 断言签名解码失败",
    };
  }

  const signingInput = `${headerB64}.${payloadB64}`;
  const alg = headerParsed.data.alg;

  if (alg === "HS256") {
    if (!secret) {
      return {
        ok: false,
        status: 401,
        code: "401_UNAUTHENTICATED",
        reason: "invalid_signature",
        message: "未配置 HS256 验签密钥，已拒绝 HS256 宿主断言",
      };
    }
    const expectedSig = crypto.createHmac("sha256", secret).update(signingInput, "utf8").digest();
    if (sigBuf.length !== expectedSig.length || !crypto.timingSafeEqual(sigBuf, expectedSig)) {
      return {
        ok: false,
        status: 401,
        code: "401_UNAUTHENTICATED",
        reason: "invalid_signature",
        message: "宿主 SSO 断言 HS256 签名校验失败",
      };
    }
  } else {
    if (!publicKeyPem) {
      return {
        ok: false,
        status: 401,
        code: "401_UNAUTHENTICATED",
        reason: "invalid_signature",
        message: "未配置 Ed25519 验签公钥，已拒绝 EdDSA 宿主断言",
      };
    }
    let verified = false;
    try {
      verified = crypto.verify(null, Buffer.from(signingInput, "utf8"), publicKeyPem, sigBuf);
    } catch {
      verified = false;
    }
    if (!verified) {
      return {
        ok: false,
        status: 401,
        code: "401_UNAUTHENTICATED",
        reason: "invalid_signature",
        message: "宿主 SSO 断言 Ed25519 签名校验失败",
      };
    }
  }

  const payloadRaw = base64UrlDecodeJson(payloadB64);
  const claimsParsed = HostAssertionClaimsSchema.safeParse(payloadRaw);
  if (!claimsParsed.success) {
    return {
      ok: false,
      status: 401,
      code: "401_UNAUTHENTICATED",
      reason: "invalid_claims",
      message: "宿主 SSO 断言缺少必选身份/三元作用域字段或包含非白名单角色",
    };
  }

  const claims = claimsParsed.data;
  const ttlSeconds = claims.exp - claims.iat;
  if (ttlSeconds <= 0 || ttlSeconds > HOST_ASSERTION_MAX_TTL_SECONDS) {
    return {
      ok: false,
      status: 401,
      code: "401_UNAUTHENTICATED",
      reason: "ttl_exceeded",
      message: `宿主 SSO 断言有效期必须在 1–${HOST_ASSERTION_MAX_TTL_SECONDS} 秒内（当前 ${ttlSeconds} 秒）`,
    };
  }

  const nowSec = Math.floor(nowMs / 1000);
  if (
    nowSec < claims.iat - HOST_ASSERTION_CLOCK_SKEW_SECONDS ||
    nowSec > claims.exp + HOST_ASSERTION_CLOCK_SKEW_SECONDS
  ) {
    return {
      ok: false,
      status: 401,
      code: "401_UNAUTHENTICATED",
      reason: "outside_time_window",
      message: "宿主 SSO 断言已过期或签发时间超出允许时钟偏差窗口",
    };
  }

  const replayExpiresAtMs = (claims.exp + HOST_ASSERTION_CLOCK_SKEW_SECONDS + 10) * 1000;
  if (!replayCache.consume(claims.jti, replayExpiresAtMs, nowMs)) {
    return {
      ok: false,
      status: 401,
      code: "401_UNAUTHENTICATED",
      reason: "jti_replayed",
      message: "宿主 SSO 断言 jti 已使用（单次防重放拦截）",
    };
  }

  return { ok: true, claims };
}
