import { verify } from "node:crypto";
import type { ClientVerification } from "@rakazo/adapters/external-ai-org";
import { clientVerification } from "@rakazo/adapters/external-ai-org";
import type { ExternalClaims, ExternalClient } from "@rakazo/contracts/external-ai-org";
import {
  confidential,
  ExternalError,
  jwtClaims,
  jwtHeader,
  pageContextBytes,
} from "@rakazo/contracts/external-ai-org";
import type { Pool } from "@rakazo/db";
import type { Access } from "@rakazo/db/external-ai-org";
import { authenticateClient, online } from "@rakazo/db/external-ai-org";
import type { z } from "zod";
import { readBoundedBody } from "../../http/http-body.js";

export const hasInternalHeader = (req: Request) =>
  ["cookie", "x-rakazo-space-id", "x-bot-token", "x-api-key"].some((k) => req.headers.has(k));
export function checkTransport(req: Request) {
  if (hasInternalHeader(req)) throw new ExternalError(403, "FORBIDDEN_INTERNAL_HEADER");
  const url = new URL(req.url);
  if (
    url.protocol !== "https:" &&
    !(
      process.env.NODE_ENV !== "production" &&
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    )
  )
    throw new ExternalError(403, "HTTPS_REQUIRED");
}
export function decodeRequest(
  req: Request,
  now = Math.floor(Date.now() / 1000),
  verification = clientVerification(),
) {
  checkTransport(req);
  const header = req.headers.get("authorization") ?? "";
  const parts =
    header.length <= 32768 ? /^Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)$/i.exec(header) : null;
  const bad = new ExternalError(401, "INVALID_TOKEN");
  if (!parts) throw bad;
  const [, h = "", p = "", s = ""] = parts;
  try {
    const parse = (v: string) => JSON.parse(Buffer.from(v, "base64url").toString("utf8"));
    const meta = jwtHeader.parse(parse(h)),
      claims = jwtClaims.parse(parse(p));
    if (claims.iat > now + 10 || claims.exp <= now - 10) throw bad;
    if (new URL(req.url).pathname.endsWith("/health") && (claims.exp <= now || claims.iat > now))
      throw bad;
    return {
      claims,
      validate(client: ExternalClient) {
        try {
          const key = verification.key(client, meta.kid);
          if (
            !key ||
            claims.iss !== client.clientId ||
            key.asymmetricKeyType !== "ed25519" ||
            !verify(null, Buffer.from(`${h}.${p}`), key, Buffer.from(s, "base64url"))
          )
            throw bad;
        } catch {
          throw bad;
        }
        if (claims.role === "platform_super_admin")
          throw new ExternalError(403, "ROLE_NOT_ALLOWED_EXTERNAL");
        if (confidential(JSON.stringify(claims.allowed_objects), claims.role))
          throw new ExternalError(403, "RESOURCE_OUT_OF_SCOPE");
      },
    };
  } catch {
    throw bad;
  }
}
export type GatewayEnv = { Variables: { access: Access } };
export async function authenticate(
  req: Request,
  orgId: string,
  pool: Pool,
  verification: ClientVerification,
  price: number,
) {
  const { claims, validate } = decodeRequest(req, undefined, verification);
  const scope = { orgId, clientId: claims.iss, extTenantId: claims.tenant, extUserId: claims.sub };
  const client = await authenticateClient(pool, scope, claims, validate, price);
  const a = { scope, claims, client };
  const path = new URL(req.url).pathname;
  if (path.endsWith("/acl/revoke")) {
    requireScope(claims, "acl:revoke");
    if (claims.role === "enterprise_readonly") throw new ExternalError(403, "READ_ONLY");
  } else if (path.endsWith("/health")) {
    requireScope(claims, "external:health:read");
    if (claims.role !== "enterprise_readonly" || claims.scope.length !== 1)
      throw new ExternalError(403, "ROLE_NOT_ALLOWED_EXTERNAL");
  } else {
    requireScope(claims, "companion:chat");
    online(a);
  }
  return a;
}
export function requireScope(claims: ExternalClaims, scope: string) {
  if (!claims.scope.includes(scope)) throw new ExternalError(403, "INSUFFICIENT_SCOPE");
}
export async function jsonBody<T>(req: Request, schema: z.ZodType<T>, allowEmpty = false) {
  const body = await readBoundedBody(req, 512 * 1024);
  if (body === null) throw new ExternalError(413, "BODY_TOO_LARGE");
  let raw: unknown;
  try {
    raw = allowEmpty && body === "" ? {} : JSON.parse(body);
  } catch {
    throw new ExternalError(400, "INVALID_BODY");
  }
  if (
    raw &&
    typeof raw === "object" &&
    "pageContext" in raw &&
    pageContextBytes(raw.pageContext) > 8192
  )
    throw new ExternalError(400, "PAGE_CONTEXT_TOO_LARGE");
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ExternalError(400, "INVALID_BODY");
  return parsed.data;
}
