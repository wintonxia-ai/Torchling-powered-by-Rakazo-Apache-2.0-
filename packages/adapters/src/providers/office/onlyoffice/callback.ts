import type { OfficeCallback } from "@rakazo/contracts/doc-engine";
import { inspectContent } from "../../../doc-engine/content-inspector.js";
import type { OfficeJwtSecrets } from "./jwt.js";
import { bearerToken, officePayloadMatches, verifyOfficeJwt } from "./jwt.js";

export type OfficeBoundOrigin = {
  protocol: "http:" | "https:";
  hostname: string;
  port: string;
};

export type OfficeBoundTarget = OfficeBoundOrigin & {
  pathPrefix: string;
  acceptedOrigins?: readonly OfficeBoundOrigin[];
};

export type OfficeCallbackBody = {
  status?: unknown;
  key?: unknown;
  url?: unknown;
  users?: unknown;
  actions?: unknown;
  userdata?: unknown;
  forcesavetype?: unknown;
  token?: unknown;
};

function asStringArray(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.length > 0);
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("OFFICE_CALLBACK");
  return value as Record<string, unknown>;
}

function stripCallbackBody(raw: Record<string, unknown>) {
  const body = { ...raw };
  const bodyToken = typeof body.token === "string" ? body.token : undefined;
  delete body.token;
  return { body, bodyToken };
}

async function verifyDocsOutboxToken(
  token: string,
  secrets: OfficeJwtSecrets,
  expected: Record<string, unknown>,
  now?: number,
) {
  return verifyOfficeJwt("outbox", token, secrets, expected, now, false);
}

function stripCallbackTokenClaims(claims: Record<string, unknown>) {
  const normalized = { ...claims };
  if (normalized.operation !== undefined) {
    if (normalized.operation !== "callback") throw new Error("OFFICE_JWT_PAYLOAD");
    delete normalized.operation;
  }
  delete normalized.token;
  return normalized;
}

async function readSignedOfficeBody(request: Request, secrets: OfficeJwtSecrets, now?: number) {
  const headerToken = bearerToken(request.headers.get("authorization"));
  const raw = asRecord(await request.clone().json());
  const { body, bodyToken } = stripCallbackBody(raw);
  const token = headerToken ?? bodyToken;
  if (!token) throw new Error("OFFICE_JWT");
  const rawHeaderClaims = await verifyDocsOutboxToken(token, secrets, body, now);
  if (
    headerToken &&
    bodyToken &&
    typeof rawHeaderClaims.token === "string" &&
    rawHeaderClaims.token !== bodyToken
  )
    throw new Error("OFFICE_JWT_PAYLOAD");
  const headerClaims = stripCallbackTokenClaims(rawHeaderClaims);
  if (!officePayloadMatches(body, headerClaims)) throw new Error("OFFICE_JWT_PAYLOAD");
  if (bodyToken) {
    const bodyClaims = stripCallbackTokenClaims(
      await verifyDocsOutboxToken(bodyToken, secrets, body, now),
    );
    if (
      !officePayloadMatches(body, bodyClaims) ||
      !officePayloadMatches(headerClaims, bodyClaims) ||
      !officePayloadMatches(bodyClaims, headerClaims)
    )
      throw new Error("OFFICE_JWT_PAYLOAD");
  }
  return body;
}

export function parseOfficeCallbackBody(body: OfficeCallbackBody): OfficeCallback {
  const documentKey = typeof body.key === "string" ? body.key : "";
  if (!documentKey) throw new Error("OFFICE_CALLBACK");
  const participantIds = asStringArray(body.users);
  const status = body.status;
  if (status === 1) return { kind: "presence", documentKey, participantIds };
  if (status === 4) return { kind: "closed", documentKey, participantIds };
  if (status === 3) return { kind: "save_failed", documentKey, participantIds };
  if (status === 7) return { kind: "snapshot_failed", documentKey, participantIds };
  if (status === 6) {
    const downloadUrl = typeof body.url === "string" ? body.url : "";
    const requestId = typeof body.userdata === "string" ? body.userdata : "";
    if (!downloadUrl || !requestId) throw new Error("OFFICE_CALLBACK");
    return { kind: "snapshot", documentKey, participantIds, requestId, downloadUrl };
  }
  if (status === 2) {
    const downloadUrl = typeof body.url === "string" ? body.url : "";
    if (!downloadUrl) throw new Error("OFFICE_CALLBACK");
    return { kind: "final", documentKey, participantIds, downloadUrl };
  }
  throw new Error("OFFICE_CALLBACK_STATUS");
}

export async function readOfficeCallback(
  request: Request,
  secrets: OfficeJwtSecrets,
  now?: number,
) {
  const body = await readSignedOfficeBody(request, secrets, now);
  return parseOfficeCallbackBody(body as OfficeCallbackBody);
}

export async function verifyOfficeDownloadRequest(
  request: Request,
  downloadId: string,
  secrets: OfficeJwtSecrets,
  now?: number,
) {
  const url = new URL(request.url);
  const token = bearerToken(request.headers.get("authorization"));
  if (!token) throw new Error("OFFICE_JWT");
  const claims = await verifyOfficeJwt("outbox", token, secrets, { url: url.href }, now, false);
  if (typeof claims.url === "string" && claims.url !== url.href)
    throw new Error("OFFICE_JWT_PAYLOAD");
  const pathId = decodeURIComponent(url.pathname.split("/").pop() ?? "");
  if (pathId !== downloadId) throw new Error("OFFICE_DOWNLOAD");
}

function pathHasDotDot(pathname: string) {
  const variants = [pathname];
  try {
    variants.push(decodeURIComponent(pathname));
  } catch {
    return true;
  }
  return variants.some((value) =>
    value.split(/[\\/]/).some((segment) => {
      const lowered = segment.toLowerCase();
      return segment === ".." || lowered === "%2e%2e" || lowered === ".%2e" || lowered === "%2e.";
    }),
  );
}

function normalizePrefix(prefix: string) {
  if (!prefix || prefix === "/") return "/";
  return prefix.endsWith("/") ? prefix.slice(0, -1) : prefix;
}

function pathUnderPrefix(pathname: string, prefix: string) {
  const bound = normalizePrefix(prefix);
  if (bound === "/") return pathname.startsWith("/");
  return pathname === bound || pathname.startsWith(`${bound}/`);
}

const CLOUD_METADATA_HOSTS = new Set([
  "169.254.169.254",
  "metadata.google.internal",
  "metadata.goog",
]);

function effectivePort(protocol: string, port: string) {
  return port || (protocol === "https:" ? "443" : "80");
}

function isMetadataHost(hostname: string) {
  return CLOUD_METADATA_HOSTS.has(hostname.toLowerCase());
}

function originMatches(url: URL, target: OfficeBoundOrigin) {
  return (
    url.protocol === target.protocol &&
    url.hostname === target.hostname &&
    effectivePort(url.protocol, url.port) === effectivePort(target.protocol, target.port)
  );
}

export function assertBoundDownloadUrl(raw: string, bound: OfficeBoundTarget) {
  if (isMetadataHost(bound.hostname)) throw new Error("OFFICE_DOWNLOAD_TARGET");
  if (pathHasDotDot(raw)) throw new Error("OFFICE_DOWNLOAD_TARGET");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("OFFICE_DOWNLOAD_TARGET");
  }
  if (pathHasDotDot(url.pathname)) throw new Error("OFFICE_DOWNLOAD_TARGET");
  if (url.username || url.password || url.hash) throw new Error("OFFICE_DOWNLOAD_TARGET");
  if (!pathUnderPrefix(url.pathname, bound.pathPrefix)) throw new Error("OFFICE_DOWNLOAD_TARGET");
  if (isMetadataHost(url.hostname)) throw new Error("OFFICE_DOWNLOAD_TARGET");
  const direct = originMatches(url, bound);
  const publicAlias =
    !direct &&
    (bound.acceptedOrigins ?? []).some(
      (allowed) =>
        !isMetadataHost(allowed.hostname) &&
        !allowed.hostname.toLowerCase().endsWith(".internal") &&
        originMatches(url, allowed),
    );
  if (!direct && !publicAlias) throw new Error("OFFICE_DOWNLOAD_TARGET");
  const boundPort = effectivePort(bound.protocol, bound.port);
  const defaultPort = bound.protocol === "https:" ? "443" : "80";
  const hostPort = boundPort === defaultPort ? bound.hostname : `${bound.hostname}:${boundPort}`;
  const target = new URL(`${bound.protocol}//${hostPort}`);
  target.pathname = url.pathname;
  target.search = url.search;
  return target;
}

async function readLimitedBody(response: Response, maxBytes: number) {
  const declared = response.headers.get("content-length");
  if (declared != null && declared !== "") {
    const length = Number(declared);
    if (!Number.isInteger(length) || length < 1 || length > maxBytes)
      throw new Error("OFFICE_DOWNLOAD");
  }
  if (!response.body) throw new Error("OFFICE_DOWNLOAD");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("OFFICE_DOWNLOAD");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (total < 1) throw new Error("OFFICE_DOWNLOAD");
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

export async function pullBoundOfficeFile(input: {
  url: string;
  bound: OfficeBoundTarget;
  fileName: string;
  mime: string;
  timeoutMs?: number;
  maxBytes?: number;
  fetchImpl?: typeof fetch;
}) {
  const target = assertBoundDownloadUrl(input.url, input.bound);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? 15000);
  try {
    const response = await (input.fetchImpl ?? fetch)(target, {
      method: "GET",
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error("OFFICE_DOWNLOAD");
    const bytes = await readLimitedBody(response, input.maxBytes ?? 536870912);
    const inspected = inspectContent(input.fileName, bytes);
    if (inspected.mime !== input.mime) throw new Error("MAGIC_MISMATCH");
    return bytes;
  } finally {
    clearTimeout(timer);
  }
}
