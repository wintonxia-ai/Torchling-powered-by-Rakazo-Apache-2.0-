import type { KeyObject } from "node:crypto";
import { createHmac, createPrivateKey, randomUUID, sign } from "node:crypto";
import { firstAccountEmailSchema } from "@rakazo/contracts";

type SigningKey = { alg: "HS256"; secret: string } | { alg: "EdDSA"; key: KeyObject; kid?: string };
export type Settings = { base: URL; signingKey: SigningKey; ttl: number };
export type Scope = {
  userId: string;
  email?: string;
  org: string;
  spaceId: string;
  role: "owner" | "admin" | "member";
};

function upstream(input?: string) {
  if (!input || !/^https?:\/\//i.test(input)) return;
  try {
    const url = new URL(input);
    if (url.username || url.password || url.search || url.hash || input.includes("\\")) return;
    const path = url.pathname.replace(/\/+$/, "");
    url.pathname = path.endsWith("/api/v1") ? path : path + "/api/v1";
    return url;
  } catch {
    return;
  }
}

function signingKey(env: NodeJS.ProcessEnv): SigningKey | undefined {
  const pem = env.TORCHLINK_HOST_ASSERTION_PRIVATE_KEY_PEM?.trim();
  if (pem) {
    // A broken asymmetric configuration must never silently switch algorithms.
    if (!pem.startsWith("-----BEGIN PRIVATE KEY-----")) return;
    try {
      const key = createPrivateKey({
        key: pem.replaceAll("\\n", "\n"),
        format: "pem",
        type: "pkcs8",
      });
      if (key.asymmetricKeyType !== "ed25519") return;
      return { alg: "EdDSA", key, kid: env.TORCHLINK_HOST_ASSERTION_KID?.trim() || undefined };
    } catch {
      return;
    }
  }
  const secret = env.TORCHLINK_HOST_ASSERTION_SECRET?.trim();
  if (secret && Buffer.byteLength(secret) >= 32) return { alg: "HS256", secret };
}

export function configuration(
  env: Readonly<NodeJS.ProcessEnv>,
): Settings | "MISSING_UPSTREAM_URL" | "MISSING_SIGNING_KEY" {
  const base = upstream(env.TORCHLINK_BFF_BASE_URL?.trim());
  if (!base) return "MISSING_UPSTREAM_URL";
  const key = signingKey(env);
  if (!key) return "MISSING_SIGNING_KEY";
  const ttl = Number(env.TORCHLINK_HOST_ASSERTION_TTL_SECONDS);
  return { base, signingKey: key, ttl: Number.isInteger(ttl) && ttl > 0 ? Math.min(ttl, 60) : 45 };
}

function encode(data: object) {
  return Buffer.from(JSON.stringify(data)).toString("base64url");
}

function assertionEmail(email?: string) {
  // Reject controls before the account schema trims surrounding whitespace.
  if (!email || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(email)) return;
  return firstAccountEmailSchema.safeParse(email).data;
}

export function issueAssertion({ signingKey: key, ttl }: Settings, scope: Scope) {
  const iat = Math.floor(Date.now() / 1000);
  const header = encode({
    typ: "JWT",
    alg: key.alg,
    kid: key.alg === "EdDSA" ? key.kid : undefined,
  });
  const claims = encode({
    sub: scope.userId,
    email: assertionEmail(scope.email),
    tenantId: scope.org,
    legalEntityId: "le_default_" + scope.org,
    projectId: "space:" + scope.spaceId,
    // Only organization membership matters. No host role maps to ops_admin.
    roles: [scope.role === "owner" || scope.role === "admin" ? "manager" : "operator"],
    iat,
    exp: iat + ttl,
    jti: randomUUID(),
  });
  const input = header + "." + claims;
  const signature =
    key.alg === "EdDSA"
      ? sign(null, Buffer.from(input), key.key)
      : createHmac("sha256", key.secret).update(input).digest();
  return input + "." + signature.toString("base64url");
}
