import { createSecretKey } from "node:crypto";
import { decodeProtectedHeader, jwtVerify, SignJWT } from "jose";

export const OFFICE_JWT_ALG = "HS256";
export const OFFICE_JWT_DIRECTIONS = ["browser", "command", "inbox", "outbox"] as const;
export type OfficeJwtDirection = (typeof OFFICE_JWT_DIRECTIONS)[number];

export type OfficeJwtSecrets = Record<OfficeJwtDirection, Uint8Array>;

const REGISTERED = new Set(["iat", "exp", "nbf", "iss", "aud", "jti"]);
const DEFAULT_TTL_SEC = 300;

function secretKey(secret: Uint8Array) {
  if (secret.byteLength < 32) throw new Error("OFFICE_JWT_SECRET");
  return createSecretKey(secret);
}

function readSecret(env: NodeJS.ProcessEnv, name: string, fallback?: Uint8Array) {
  const value = env[name];
  if (value) {
    if (Buffer.byteLength(value) < 32) throw new Error("OFFICE_JWT_SECRET");
    return Buffer.from(value);
  }
  if (fallback && fallback.byteLength >= 32) return fallback;
  throw new Error("OFFICE_JWT_SECRET");
}

export function officeJwtSecrets(env: NodeJS.ProcessEnv = process.env): OfficeJwtSecrets {
  const shared = env.DOCUMENT_OFFICE_JWT_SECRET
    ? readSecret(env, "DOCUMENT_OFFICE_JWT_SECRET")
    : undefined;
  const inbox = readSecret(env, "DOCUMENT_OFFICE_JWT_INBOX_SECRET", shared);
  const outbox = readSecret(env, "DOCUMENT_OFFICE_JWT_OUTBOX_SECRET", shared);
  return {
    inbox,
    outbox,
    browser: env.DOCUMENT_OFFICE_JWT_BROWSER_SECRET
      ? readSecret(env, "DOCUMENT_OFFICE_JWT_BROWSER_SECRET")
      : inbox,
    command: env.DOCUMENT_OFFICE_JWT_COMMAND_SECRET
      ? readSecret(env, "DOCUMENT_OFFICE_JWT_COMMAND_SECRET")
      : inbox,
  };
}

export async function signOfficeJwt(
  direction: OfficeJwtDirection,
  payload: Record<string, unknown>,
  secrets: OfficeJwtSecrets,
  now = Math.floor(Date.now() / 1000),
  ttlSec = DEFAULT_TTL_SEC,
) {
  if (direction === "inbox") throw new Error("OFFICE_JWT_DIRECTION");
  const body = { ...payload };
  for (const key of REGISTERED) delete body[key];
  return new SignJWT(body)
    .setProtectedHeader({ alg: OFFICE_JWT_ALG, typ: "JWT" })
    .setIssuedAt(now)
    .setNotBefore(now)
    .setExpirationTime(now + ttlSec)
    .sign(secretKey(secrets[direction]));
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("OFFICE_JWT");
  return value as Record<string, unknown>;
}

export function unwrapOfficeJwtPayload(claims: Record<string, unknown>) {
  const nested = claims.payload;
  if (nested && typeof nested === "object" && !Array.isArray(nested))
    return nested as Record<string, unknown>;
  const flat: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(claims)) {
    if (!REGISTERED.has(key)) flat[key] = value;
  }
  return flat;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b) return false;
  if (!a || !b || typeof a !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => Object.hasOwn(right, key) && deepEqual(left[key], right[key]));
}

export function officePayloadMatches(
  signed: Record<string, unknown>,
  actual: Record<string, unknown>,
) {
  const expected = unwrapOfficeJwtPayload(signed);
  for (const [key, value] of Object.entries(actual)) {
    if (REGISTERED.has(key) || key === "token") continue;
    if (!deepEqual(expected[key], value)) return false;
  }
  return true;
}

export async function verifyOfficeJwt(
  direction: OfficeJwtDirection,
  token: string,
  secrets: OfficeJwtSecrets,
  expected: Record<string, unknown>,
  now = Math.floor(Date.now() / 1000),
  requireTime = direction !== "outbox" && direction !== "inbox",
) {
  if (token?.split(".").length !== 3) throw new Error("OFFICE_JWT");
  const header = decodeProtectedHeader(token);
  if (header.alg !== OFFICE_JWT_ALG) throw new Error("OFFICE_JWT_ALG");
  const { payload } = await jwtVerify(token, secretKey(secrets[direction]), {
    algorithms: [OFFICE_JWT_ALG],
    clockTolerance: 5,
    currentDate: new Date(now * 1000),
  });
  const claims = asRecord(payload);
  if (requireTime && (typeof claims.iat !== "number" || typeof claims.exp !== "number"))
    throw new Error("OFFICE_JWT_TIME");
  if (typeof claims.exp === "number" && claims.exp + 5 < now) throw new Error("OFFICE_JWT_TIME");
  if (typeof claims.nbf === "number" && claims.nbf - 5 > now) throw new Error("OFFICE_JWT_TIME");
  if (typeof claims.iat === "number" && claims.iat - 5 > now) throw new Error("OFFICE_JWT_TIME");
  const unwrapped = unwrapOfficeJwtPayload(claims);
  if (!officePayloadMatches(unwrapped, expected)) throw new Error("OFFICE_JWT_PAYLOAD");
  return unwrapped;
}

export function bearerToken(header: string | null | undefined) {
  const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(header ?? "");
  return match?.[1];
}
