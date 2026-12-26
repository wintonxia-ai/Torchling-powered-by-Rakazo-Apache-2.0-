import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { LookupAddress } from "node:dns";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { ATTACHMENT_MAX_BYTES } from "@rakazo/contracts";
import { Agent } from "undici";
import { z } from "zod";
import type { ComfyOutputFormat, ComfyWorkflowId } from "./comfy-schemas.js";
import { validateComfyArtifactBytes } from "./comfy-schemas.js";

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 90_000;
const SAFE_JOB_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;

export type ComfyGatewayErrorCode =
  | "disabled"
  | "unsafe_gateway_url"
  | "invalid_job_id"
  | "http_error"
  | "queue_full"
  | "unauthorized"
  | "timeout"
  | "invalid_response"
  | "artifact_too_large"
  | "invalid_artifact";

export class ComfyGatewayError extends Error {
  constructor(
    readonly code: ComfyGatewayErrorCode,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ComfyGatewayError";
  }
}

export type ComfyGatewayConfig =
  | {
      enabled: true;
      baseUrl: string;
      keyId: string;
      secret: string;
    }
  | {
      enabled: false;
      reason: "not_configured" | "unsafe_url";
      error?: string;
    };

const BLOCKED_METADATA_HOSTS = new Set([
  "169.254.169.254",
  "169.254.170.2",
  "metadata.google.internal",
  "metadata",
  "metadata.azure.internal",
  "instance-data",
]);

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function isAllowedPrivateIpv4(octets: [number, number, number, number]): boolean {
  const [a, b] = octets;
  // Explicitly reject link-local / cloud metadata (169.254.0.0/16) and unspecified (0.0.0.0/8)
  if (a === 169 && b === 254) return false;
  if (a === 0) return false;
  // Loopback 127.0.0.0/8
  if (a === 127) return true;
  // Tailscale CGNAT 100.64.0.0/10 (100.64.0.0 - 100.127.255.255)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // RFC1918 private networks
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function isAllowedPrivateIpv6(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "::1") return true;
  // Reject link-local fe80::/10 and IPv4-mapped metadata/public addresses
  if (/^fe[89ab][0-9a-f]:/i.test(host)) return false;
  if (host.startsWith("::ffff:")) {
    const mapped = host.slice("::ffff:".length);
    const octets = parseIpv4Octets(mapped);
    return octets !== null && isAllowedPrivateIpv4(octets);
  }
  // ULA fc00::/7 (includes Tailscale fd7a:115c:a1e0::/48)
  return /^f[cd][0-9a-f]{2}:/i.test(host);
}

/**
 * Enforce that the Comfy gateway URL is strictly on loopback, Tailscale private network,
 * or RFC1918 private LAN, and reject cloud metadata / link-local / public internet hosts.
 */
export function assertSafeGatewayUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new ComfyGatewayError("unsafe_gateway_url", "Invalid Comfy gateway URL.");
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new ComfyGatewayError("unsafe_gateway_url", "Comfy gateway URL must use http or https.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new ComfyGatewayError(
      "unsafe_gateway_url",
      "Comfy gateway URL must not contain credentials, query, or hash.",
    );
  }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname || BLOCKED_METADATA_HOSTS.has(hostname)) {
    throw new ComfyGatewayError(
      "unsafe_gateway_url",
      "Comfy gateway URL targets a blocked metadata host.",
    );
  }
  const ipVersion = isIP(hostname);
  if (ipVersion === 4) {
    const octets = parseIpv4Octets(hostname);
    if (!octets || !isAllowedPrivateIpv4(octets)) {
      throw new ComfyGatewayError(
        "unsafe_gateway_url",
        "Comfy gateway URL IPv4 address must be private, Tailscale, or loopback.",
      );
    }
    return url;
  }
  if (ipVersion === 6) {
    if (!isAllowedPrivateIpv6(hostname)) {
      throw new ComfyGatewayError(
        "unsafe_gateway_url",
        "Comfy gateway URL IPv6 address must be loopback or private ULA.",
      );
    }
    return url;
  }
  // Allow localhost and Tailscale MagicDNS (*.ts.net) hostnames only; reject public domains.
  if (
    hostname === "localhost" ||
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.ts\.net$/.test(
      hostname,
    )
  ) {
    return url;
  }
  throw new ComfyGatewayError(
    "unsafe_gateway_url",
    "Comfy gateway hostname must be localhost, a private/Tailscale IP, or a *.ts.net MagicDNS name.",
  );
}

type GatewayLookup = (host: string, options: { all: true }) => Promise<LookupAddress[]>;

export async function assertResolvedPrivateHost(url: URL, lookup: GatewayLookup = dnsLookup) {
  const host = assertSafeGatewayUrl(url.href).hostname.replace(/^\[|\]$/g, "");
  const family = isIP(host);
  const addresses = family ? [{ address: host, family }] : await lookup(host, { all: true });
  if (
    !addresses.length ||
    addresses.some(({ address, family }) => {
      if (!family || isIP(address) !== family) return true;
      const octets = parseIpv4Octets(address);
      return family === 4
        ? !octets || !isAllowedPrivateIpv4(octets)
        : !isAllowedPrivateIpv6(address);
    })
  )
    throw new ComfyGatewayError("unsafe_gateway_url", "Unsafe gateway DNS response.");
  return addresses;
}

// Use only the approved snapshot at connect time. Preserve the original TLS and Host names.
function pinnedDispatcher(addresses: LookupAddress[]) {
  return new Agent({
    connect: {
      lookup(_host, options, callback) {
        const first = addresses[0]!;
        if (options.all) callback(null, addresses);
        else callback(null, first.address, first.family);
      },
    },
  });
}

export function readComfyGatewayConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): ComfyGatewayConfig {
  const rawUrl = env.D6_COMFY_GATEWAY_URL?.trim();
  const keyId = env.D6_COMFY_HMAC_KEY_ID?.trim();
  const secret = env.D6_COMFY_HMAC_SECRET?.trim();
  if (!rawUrl || !keyId || !secret) {
    return { enabled: false, reason: "not_configured" };
  }
  try {
    const safe = assertSafeGatewayUrl(rawUrl);
    return {
      enabled: true,
      baseUrl: safe.href.replace(/\/+$/, ""),
      keyId,
      secret,
    };
  } catch (error) {
    return {
      enabled: false,
      reason: "unsafe_url",
      error: error instanceof Error ? error.message : "Unsafe Comfy gateway URL.",
    };
  }
}

export function isComfyGatewayConfigured(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return readComfyGatewayConfig(env).enabled;
}

export function sha256Hex(body: string | Uint8Array): string {
  return createHash("sha256").update(body).digest("hex");
}

export function buildComfySignaturePayload(input: {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  body: string | Uint8Array;
}): string {
  return `${input.method.toUpperCase()}\n${input.path}\n${input.timestamp}\n${input.nonce}\n${sha256Hex(input.body)}`;
}

export function signComfyRequest(input: {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  body: string | Uint8Array;
  secret: string;
}): string {
  const payload = buildComfySignaturePayload(input);
  return createHmac("sha256", input.secret).update(payload).digest("hex");
}

export function verifyComfySignature(input: {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  body: string | Uint8Array;
  secret: string;
  signature: string;
  nowSeconds?: number;
  maxSkewSeconds?: number;
}): boolean {
  const ts = Number(input.timestamp);
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const skew = input.maxSkewSeconds ?? 60;
  if (!Number.isInteger(ts) || Math.abs(now - ts) > skew) return false;
  if (!/^[a-f0-9]{64}$/i.test(input.signature)) return false;
  const expected = signComfyRequest(input);
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(input.signature.toLowerCase(), "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

const submitResponseSchema = z.object({
  jobId: z.string().regex(SAFE_JOB_ID_RE),
  status: z.enum(["queued", "running", "deferred_gpu_busy"]),
  queuePosition: z.number().int().nonnegative().optional(),
  estimatedSeconds: z.number().nonnegative().optional(),
  message: z.string().max(400).optional(),
});

const jobStatusResponseSchema = z.object({
  jobId: z.string().regex(SAFE_JOB_ID_RE),
  status: z.enum(["queued", "running", "deferred_gpu_busy", "completed", "failed", "cancelled"]),
  queuePosition: z.number().int().nonnegative().optional(),
  progress: z.number().min(0).max(100).optional(),
  message: z.string().max(400).optional(),
  outputFormat: z.enum(["png", "webp", "glb", "stl", "obj"]).optional(),
  mimeType: z.string().max(120).optional(),
  errorCode: z.string().max(80).optional(),
  errorMessage: z.string().max(400).optional(),
});

const cancelResponseSchema = z.object({
  jobId: z.string().regex(SAFE_JOB_ID_RE),
  status: z.enum(["cancelled", "completed", "failed", "not_found"]),
});

export type ComfySubmitJobInput = {
  workflowId: ComfyWorkflowId;
  params: Record<string, string | number | boolean>;
  clientJobId: string;
  spaceId: string;
  sourceImage?: {
    mimeType: "image/png" | "image/jpeg" | "image/webp";
    base64: string;
    sha256: string;
  };
};

export type ComfySubmitJobResponse = z.infer<typeof submitResponseSchema>;
export type ComfyJobStatusResponse = z.infer<typeof jobStatusResponseSchema>;
export type ComfyCancelJobResponse = z.infer<typeof cancelResponseSchema>;
export type ComfyDownloadedArtifact = {
  bytes: Uint8Array;
  mimeType: string;
  format: ComfyOutputFormat;
};

export interface ComfyGatewayClientOptions {
  lookup?: GatewayLookup;
  baseUrl: string;
  keyId: string;
  secret: string;
  fetch?: typeof fetch;
  now?: () => number;
  nonce?: () => string;
  timeoutMs?: number;
  downloadTimeoutMs?: number;
  maxUploadSizeBytes?: number;
}

export interface ComfyGatewayClientLike {
  readonly enabled: boolean;
  submitJob(input: ComfySubmitJobInput, signal?: AbortSignal): Promise<ComfySubmitJobResponse>;
  getJob(jobId: string, signal?: AbortSignal): Promise<ComfyJobStatusResponse>;
  downloadArtifact(
    jobId: string,
    expectedFormat: ComfyOutputFormat,
    options?: { signal?: AbortSignal; maxUploadSizeBytes?: number },
  ): Promise<ComfyDownloadedArtifact>;
  cancelJob(jobId: string, signal?: AbortSignal): Promise<ComfyCancelJobResponse>;
}

export async function readBoundedBytes(response: Response, limit: number): Promise<Uint8Array> {
  const headerLength = response.headers.get("content-length");
  if (headerLength !== null && Number(headerLength) > limit) {
    await response.body?.cancel().catch(() => undefined);
    throw new ComfyGatewayError(
      "artifact_too_large",
      `Artifact content-length exceeds limit (${limit} bytes).`,
    );
  }
  const reader = response.body?.getReader();
  if (!reader) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > limit) {
      throw new ComfyGatewayError(
        "artifact_too_large",
        `Artifact size exceeds limit (${limit} bytes).`,
      );
    }
    return buffer;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        throw new ComfyGatewayError(
          "artifact_too_large",
          `Artifact size exceeds limit (${limit} bytes).`,
        );
      }
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return new Uint8Array(Buffer.concat(chunks, total));
}

function assertSafeJobId(jobId: string): string {
  if (!SAFE_JOB_ID_RE.test(jobId)) {
    throw new ComfyGatewayError("invalid_job_id", "Invalid remote Comfy job ID.");
  }
  return jobId;
}

export class ComfySignedTransport {
  private readonly lookup?: GatewayLookup;
  private readonly baseUrl: string;
  private readonly basePath: string;
  private readonly keyId: string;
  private readonly secret: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly nonce: () => string;
  private readonly timeoutMs: number;
  protected readonly downloadTimeoutMs: number;
  protected readonly maxUploadSizeBytes: number;

  constructor(options: ComfyGatewayClientOptions) {
    const safeUrl = assertSafeGatewayUrl(options.baseUrl);
    if (!options.keyId.trim() || !options.secret.trim()) {
      throw new ComfyGatewayError("disabled", "Comfy gateway HMAC credentials are required.");
    }
    this.baseUrl = safeUrl.href.replace(/\/+$/, "");
    this.basePath = safeUrl.pathname.replace(/\/+$/, "");
    this.keyId = options.keyId.trim();
    this.secret = options.secret.trim();
    this.lookup = options.lookup;
    this.fetchImpl = options.fetch ?? fetch;
    this.now = options.now ?? (() => Date.now());
    this.nonce = options.nonce ?? (() => randomUUID());
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.downloadTimeoutMs = options.downloadTimeoutMs ?? DEFAULT_DOWNLOAD_TIMEOUT_MS;
    this.maxUploadSizeBytes = options.maxUploadSizeBytes ?? ATTACHMENT_MAX_BYTES;
  }

  private signedHeaders(
    method: string,
    fullPath: string,
    body: string | Uint8Array,
    contentType: string,
  ): Record<string, string> {
    const timestamp = String(Math.floor(this.now() / 1000));
    const nonce = this.nonce();
    const signature = signComfyRequest({
      method,
      path: fullPath,
      timestamp,
      nonce,
      body,
      secret: this.secret,
    });
    return {
      "X-TL-Key-Id": this.keyId,
      "X-TL-Timestamp": timestamp,
      "X-TL-Nonce": nonce,
      "X-TL-Signature": signature,
      ...(method === "POST" ? { "Content-Type": contentType } : {}),
    };
  }

  async send(
    method: "GET" | "POST",
    routePath: string,
    body?: string | Uint8Array,
    signal?: AbortSignal,
    timeoutMs = this.timeoutMs,
    contentType = "application/json",
    idempotencyKey?: string,
  ): Promise<Response> {
    signal?.throwIfAborted();
    const fullPath = `${this.basePath}${routePath}`;
    const targetUrl = `${this.baseUrl}${routePath}`;
    if (!/^\/[a-zA-Z0-9_/-]+$/.test(routePath) || (method === "GET" && body !== undefined)) {
      throw new ComfyGatewayError("unsafe_gateway_url", "Invalid gateway path or method.");
    }
    const payload = body instanceof Uint8Array ? new Uint8Array(body) : (body ?? "");
    const url = new URL(targetUrl);
    const addresses = await assertResolvedPrivateHost(url, this.lookup);
    signal?.throwIfAborted();
    const headers = this.signedHeaders(method, fullPath, payload, contentType);
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    let response: Response;
    const dispatcher = isIP(url.hostname.replace(/^\[|\]$/g, ""))
      ? undefined
      : pinnedDispatcher(addresses);
    try {
      const init: RequestInit & { dispatcher?: Agent } = {
        dispatcher,
        method,
        headers,
        ...(method === "POST" ? { body: payload } : {}),
        signal: combinedSignal,
        redirect: "error",
      };
      response = await this.fetchImpl(targetUrl, init);
    } catch (error) {
      if (timeoutSignal.aborted) {
        throw new ComfyGatewayError("timeout", "Comfy gateway request timed out.");
      }
      throw error;
    } finally {
      // Graceful close drains the response body before closing the pinned connection.
      if (dispatcher) void dispatcher.close();
    }
    if (!response.ok) {
      const status = response.status;
      await response.body?.cancel().catch(() => undefined);
      if (status === 401 || status === 403) {
        throw new ComfyGatewayError(
          "unauthorized",
          `Comfy gateway rejected request authentication (${status}).`,
          status,
        );
      }
      if (status === 429) {
        throw new ComfyGatewayError("queue_full", "Comfy gateway queue is full.", status);
      }
      throw new ComfyGatewayError("http_error", `Comfy gateway returned HTTP ${status}.`, status);
    }
    return response;
  }
}
export class ComfyGatewayClient extends ComfySignedTransport implements ComfyGatewayClientLike {
  readonly enabled = true;
  async submitJob(
    input: ComfySubmitJobInput,
    signal?: AbortSignal,
  ): Promise<ComfySubmitJobResponse> {
    const body = JSON.stringify(input);
    const response = await this.send("POST", "/v1/jobs", body, signal);
    const parsed = submitResponseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) {
      throw new ComfyGatewayError("invalid_response", "Invalid submitJob response from gateway.");
    }
    return parsed.data;
  }

  async getJob(jobId: string, signal?: AbortSignal): Promise<ComfyJobStatusResponse> {
    const safeId = assertSafeJobId(jobId);
    const response = await this.send(
      "GET",
      `/v1/jobs/${encodeURIComponent(safeId)}`,
      undefined,
      signal,
    );
    const parsed = jobStatusResponseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) {
      throw new ComfyGatewayError("invalid_response", "Invalid getJob response from gateway.");
    }
    return parsed.data;
  }

  async downloadArtifact(
    jobId: string,
    expectedFormat: ComfyOutputFormat,
    options?: { signal?: AbortSignal; maxUploadSizeBytes?: number },
  ): Promise<ComfyDownloadedArtifact> {
    const safeId = assertSafeJobId(jobId);
    const limit = options?.maxUploadSizeBytes ?? this.maxUploadSizeBytes;
    const response = await this.send(
      "GET",
      `/v1/jobs/${encodeURIComponent(safeId)}/artifact`,
      undefined,
      options?.signal,
      this.downloadTimeoutMs,
    );
    const bytes = await readBoundedBytes(response, limit);
    const check = validateComfyArtifactBytes(
      bytes,
      expectedFormat,
      response.headers.get("content-type"),
      limit,
    );
    if (!check.ok) {
      throw new ComfyGatewayError("invalid_artifact", check.error);
    }
    return { bytes, mimeType: check.mimeType, format: expectedFormat };
  }

  async cancelJob(jobId: string, signal?: AbortSignal): Promise<ComfyCancelJobResponse> {
    const safeId = assertSafeJobId(jobId);
    const response = await this.send(
      "POST",
      `/v1/jobs/${encodeURIComponent(safeId)}/cancel`,
      "{}",
      signal,
    );
    const parsed = cancelResponseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) {
      throw new ComfyGatewayError("invalid_response", "Invalid cancelJob response from gateway.");
    }
    return parsed.data;
  }
}

export function createComfyGatewayClientFromEnv(
  options: {
    env?: Readonly<Record<string, string | undefined>>;
    fetch?: typeof fetch;
    now?: () => number;
    nonce?: () => string;
    timeoutMs?: number;
    downloadTimeoutMs?: number;
    maxUploadSizeBytes?: number;
  } = {},
): ComfyGatewayClient | null {
  const cfg = readComfyGatewayConfig(options.env);
  if (!cfg.enabled) return null;
  return new ComfyGatewayClient({
    baseUrl: cfg.baseUrl,
    keyId: cfg.keyId,
    secret: cfg.secret,
    fetch: options.fetch,
    now: options.now,
    nonce: options.nonce,
    timeoutMs: options.timeoutMs,
    downloadTimeoutMs: options.downloadTimeoutMs,
    maxUploadSizeBytes: options.maxUploadSizeBytes,
  });
}
