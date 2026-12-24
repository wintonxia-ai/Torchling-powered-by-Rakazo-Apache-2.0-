import type { KeyObject } from "node:crypto";
import { createHash, createHmac, createPrivateKey, randomUUID, sign } from "node:crypto";
import { firstAccountEmailSchema } from "@rakazo/contracts";
import { deadlineSignal } from "../primitives/async.js";
import { readBoundedJsonResponse } from "../primitives/http-response.js";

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
    iss:
      process.env.TORCHLINK_ASSERTION_ISSUER?.trim() ||
      (process.env.NODE_ENV === "production" ? "torchling-prod" : "torchling-local"),
    aud: "torchlink-bff",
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

function segment(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length > 300 ||
    !/^[-a-zA-Z0-9_~:@.]+$/.test(value) ||
    value === "." ||
    value.includes("..")
  )
    throw Error("MAIL_IDENTIFIER");
  return value;
}
function field(v: unknown, max: number) {
  if (typeof v !== "string" || v.length > max) throw Error("MAIL_FIELD");
  return v;
}
function metadata(raw: unknown) {
  if (!raw || typeof raw !== "object") throw Error("MAIL_REF");
  const m = raw as Record<string, unknown>;
  if (!Array.isArray(m.attachmentsMeta) || m.attachmentsMeta.length > 256)
    throw Error("MAIL_ATTACHMENTS");
  return {
    threadId: segment(m.threadId),
    messageId: segment(m.messageId),
    subject: field(m.subject, 4096),
    snippet: field(m.snippet, 2000),
    revision: field(m.revision, 256),
    attachmentsMeta: m.attachmentsMeta.map((v: Record<string, unknown>) => ({
      id: segment(v.id),
      name: field(v.name, 512),
      downloadable: v.downloadable === true,
      sizeBytes: typeof v.sizeBytes === "number" ? v.sizeBytes : undefined,
      sha256: typeof v.sha256 === "string" ? v.sha256 : undefined,
    })),
  };
}
export function mailMessagePath(thread: string, message: string, attachment?: string) {
  const parts = ["mail", "threads", segment(thread), "messages", segment(message)];
  if (attachment !== undefined) parts.push("attachments", segment(attachment), "content");
  return parts.map(encodeURIComponent).join("/");
}
async function fetchMailResource(
  scope: Scope,
  thread: string,
  message: string,
  attachment?: string,
  signal?: AbortSignal,
  range?: string,
) {
  const config = configuration(process.env);
  if (typeof config === "string") throw Error("MAIL_UNAVAILABLE");
  const url = new URL(config.base);
  url.pathname += "/" + mailMessagePath(thread, message, attachment);
  const timeout = AbortSignal.timeout(15000);
  const result = await fetch(url, {
    method: "GET",
    headers: {
      "X-TorchLink-Host-Assertion": issueAssertion(config, scope),
      ...(range ? { Range: range, "Accept-Encoding": "identity" } : {}),
    },
    redirect: "error",
    cache: "no-store",
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  });
  if (result.status !== (range ? 206 : 200)) {
    await result.body?.cancel();
    throw Error(
      range && result.status !== 401 && result.status !== 403
        ? "MAIL_RANGE_UNAVAILABLE"
        : "MAIL_DENIED",
    );
  }
  return result;
}
export function getMailResource(
  scope: Scope,
  thread: string,
  message: string,
  attachment?: string,
  signal?: AbortSignal,
) {
  return fetchMailResource(scope, thread, message, attachment, signal);
}
export function getMailRange(
  scope: Scope,
  thread: string,
  message: string,
  attachment: string,
  start: number,
  end: number,
  signal: AbortSignal,
) {
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start ||
    end - start >= 1048576
  )
    throw Error("MAIL_RANGE_UNAVAILABLE");
  return fetchMailResource(scope, thread, message, attachment, signal, `bytes=${start}-${end}`);
}
export async function liveMail(
  scope: Scope,
  thread: string,
  message: string,
  signal?: AbortSignal,
) {
  const raw = await getMailResource(scope, thread, message, undefined, signal);
  const value = metadata(await readBoundedJsonResponse(raw, 262144));
  if (value.threadId !== thread || value.messageId !== message) throw Error("MAIL_DENIED");
  return {
    ...value,
    source: "external_mail" as const,
    tainted: true as const,
    contentDigest: createHash("sha256").update(JSON.stringify(value)).digest("hex"),
  };
}

type InvitationCall =
  | { operation: "preview"; body: object }
  | { operation: "confirm"; body: object; idempotencyKey: string }
  | { operation: "status"; deliveryId: string };

export class InvitationError extends Error {
  constructor(
    readonly status: number,
    readonly reason?: string,
  ) {
    super("CALENDAR_INVITATION");
  }
}

// No general proxy, cookies, bearer tokens, caller-selected organizer or HS256 fallback.
export async function calendarInvitation(scope: Scope, call: InvitationCall): Promise<unknown> {
  const config = configuration(process.env);
  if (typeof config === "string" || config.signingKey.alg !== "EdDSA")
    throw new InvitationError(503, "unconfigured");
  const url = new URL(config.base);
  url.pathname +=
    "/calendar/invitations/" +
    (call.operation === "status" ? encodeURIComponent(segment(call.deliveryId)) : call.operation);
  if (call.operation === "status") url.searchParams.set("syncReplies", "1");
  const headers = new Headers({ "X-TorchLink-Host-Assertion": issueAssertion(config, scope) });
  if (call.operation !== "status") headers.set("Content-Type", "application/json");
  if (call.operation === "confirm") headers.set("Idempotency-Key", call.idempotencyKey);
  const signal = deadlineSignal(15000);
  const response = await fetch(url, {
    method: call.operation === "status" ? "GET" : "POST",
    headers,
    body: call.operation === "status" ? undefined : JSON.stringify(call.body),
    redirect: "error",
    cache: "no-store",
    signal,
  });
  if (response.status !== 200) {
    if (response.status === 409) {
      const body = await readBoundedJsonResponse<{ reason?: string }>(response, 16384, signal);
      throw new InvitationError(409, body?.reason);
    }
    await response.body?.cancel();
    throw new InvitationError(response.status);
  }
  return readBoundedJsonResponse(response, 262144, signal);
}
