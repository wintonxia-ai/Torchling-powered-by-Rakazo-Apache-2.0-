import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { recheckSessionOnUnauthorized } from "../../lib/query/rpc";

export const LOCAL_BROWSER_STATUS_PATH = "/api/v1/torchling/local-browser/status";
export const LOCAL_BROWSER_PAIR_PATH = "/api/v1/torchling/local-browser/pair";
export const LOCAL_BROWSER_REVOKE_PATH = "/api/v1/torchling/local-browser/revoke";

const REQUEST_TIMEOUT_MS = 10_000;
const STATUS_STALE_TIME_MS = 10_000;
const CONNECTED_POLL_INTERVAL_MS = 15_000;
const MAX_RESPONSE_BYTES = 64 * 1024;

export interface LocalBrowserStatus {
  /** False when the E2 relay endpoint is not deployed/enabled or unreachable. */
  available: boolean;
  connected: boolean;
  sessionId?: string;
  extensionVersion?: string;
  activeOrigin: string | null;
  allowedOrigins: string[];
  pendingWriteConfirm: boolean;
  connectedAt?: string;
  expiresAt?: string;
}

export interface LocalBrowserPairTicket {
  pairCode: string;
  expiresAt: string;
  ttlSeconds: number;
  wsPath?: string;
}

export interface LocalBrowserRevokeResult {
  revoked: boolean;
  revokedSessionId: string | null;
}

export class LocalBrowserClientError extends Error {
  readonly code?: string;
  readonly status?: number;
  readonly retryAfterSeconds?: number;
  readonly unavailable: boolean;

  constructor(
    message: string,
    options?: {
      code?: string;
      status?: number;
      retryAfterSeconds?: number;
      unavailable?: boolean;
    },
  ) {
    super(message);
    this.name = "LocalBrowserClientError";
    this.code = options?.code;
    this.status = options?.status;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.unavailable = options?.unavailable ?? false;
  }
}

export const DISCONNECTED_UNAVAILABLE_STATUS: LocalBrowserStatus = {
  available: false,
  connected: false,
  activeOrigin: null,
  allowedOrigins: [],
  pendingWriteConfirm: false,
};

export const DISCONNECTED_AVAILABLE_STATUS: LocalBrowserStatus = {
  available: true,
  connected: false,
  activeOrigin: null,
  allowedOrigins: [],
  pendingWriteConfirm: false,
};

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHORIZED: "请先登录炬灵后再操作",
  FORBIDDEN: "本机 Chrome 协同仅限个人私有空间使用",
  E_SPACE_FORBIDDEN: "本机 Chrome 协同仅限个人私有空间使用",
  E_PAIR_RATE_LIMITED: "操作过于频繁，请 1 分钟后再试",
  E_PAIR_INVALID_OR_EXPIRED: "配对码无效或已过期，请重新生成",
  E_EXTENSION_OFFLINE: "本机 Chrome 扩展当前未连接",
  E_EMERGENCY_STOPPED: "当前会话已触发急停并吊销，请重新配对",
};

const statusResponseSchema = z.object({
  connected: z.boolean(),
  sessionId: z.string().min(1).optional(),
  extensionVersion: z.string().min(1).optional(),
  activeOrigin: z.string().nullable().optional(),
  allowedOrigins: z.array(z.string()).optional(),
  pendingWriteConfirm: z.boolean().optional(),
  connectedAt: z.string().optional(),
  expiresAt: z.string().optional(),
});

const pairResponseSchema = z
  .object({
    pairCode: z.string().min(4).max(16).optional(),
    code: z.string().min(4).max(16).optional(),
    expiresAt: z.string().min(1),
    ttlSeconds: z.number().int().positive().max(300).optional(),
    expiresInSec: z.number().int().positive().max(300).optional(),
    wsPath: z.string().min(1).optional(),
  })
  .refine((value) => Boolean(value.pairCode ?? value.code), {
    message: "Missing pairing code",
  });

const revokeResponseSchema = z.object({
  revoked: z.boolean().optional(),
  revokedSessionId: z.string().nullable().optional(),
});

const errorPayloadSchema = z.object({
  code: z.string().optional(),
  error: z.string().optional(),
  retryAfterSeconds: z.number().int().positive().optional(),
});

function isJsonContentType(response: Response): boolean {
  const contentType = response.headers.get("content-type") ?? "";
  return contentType.toLowerCase().includes("application/json");
}

async function safeReadJson(response: Response, signal: AbortSignal): Promise<unknown | null> {
  if (!isJsonContentType(response)) return null;
  try {
    return await readBoundedJsonResponse<unknown>(response, MAX_RESPONSE_BYTES, signal);
  } catch {
    return null;
  }
}

function parseRetryAfterHeader(response: Response): number | undefined {
  const raw = response.headers.get("retry-after");
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function buildFriendlyError(
  status: number,
  rawPayload: unknown,
  retryAfterHeader?: number,
): LocalBrowserClientError {
  const parsed = errorPayloadSchema.safeParse(rawPayload);
  const code = parsed.success ? (parsed.data.code ?? parsed.data.error) : undefined;
  const retryAfterSeconds =
    (parsed.success ? parsed.data.retryAfterSeconds : undefined) ?? retryAfterHeader;

  if (status === 401) {
    recheckSessionOnUnauthorized(401);
    return new LocalBrowserClientError(ERROR_MESSAGES.UNAUTHORIZED ?? "请先登录炬灵后再操作", {
      code: code ?? "UNAUTHORIZED",
      status,
    });
  }
  if (status === 403) {
    return new LocalBrowserClientError(
      ERROR_MESSAGES.E_SPACE_FORBIDDEN ?? "本机 Chrome 协同仅限个人私有空间使用",
      {
        code: code ?? "E_SPACE_FORBIDDEN",
        status,
      },
    );
  }
  if (status === 404 || status === 501 || status === 502 || status === 503) {
    return new LocalBrowserClientError("本机 Chrome 扩展中继服务尚未启用，请联系管理员或稍后再试", {
      code: code ?? "E_SERVICE_UNAVAILABLE",
      status,
      unavailable: true,
    });
  }
  if (status === 429 || code === "E_PAIR_RATE_LIMITED") {
    const base = ERROR_MESSAGES.E_PAIR_RATE_LIMITED ?? "操作过于频繁，请 1 分钟后再试";
    const message = retryAfterSeconds ? `${base}（${retryAfterSeconds} 秒后重试）` : base;
    return new LocalBrowserClientError(message, {
      code: "E_PAIR_RATE_LIMITED",
      status,
      retryAfterSeconds,
    });
  }
  if (code && Object.hasOwn(ERROR_MESSAGES, code)) {
    return new LocalBrowserClientError(ERROR_MESSAGES[code]!, { code, status });
  }
  return new LocalBrowserClientError("本机 Chrome 服务暂不可用，请稍后重试", {
    code,
    status,
  });
}

function buildHeaders(spaceId?: string, hasBody = false): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Cache-Control": "no-store",
  };
  if (hasBody) headers["Content-Type"] = "application/json";
  if (spaceId) headers["x-rakazo-space-id"] = spaceId;
  return headers;
}

export function localBrowserStatusQueryKey(uid?: string | null, spaceId?: string | null) {
  return ["torchling", "local-browser-status", uid ?? "", spaceId ?? ""] as const;
}

export function formatPairCode(code: string): string {
  const clean = code.replace(/\s+/g, "");
  if (clean.length === 6) return `${clean.slice(0, 3)} ${clean.slice(3)}`;
  return clean;
}

export function formatRemainingDuration(remainingMs: number): string {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return "已过期";
  const totalSeconds = Math.ceil(remainingMs / 1000);
  if (totalSeconds < 60) return `剩余 ${totalSeconds} 秒`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) return `剩余 ${totalMinutes} 分钟`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0 ? `剩余 ${hours} 小时 ${minutes} 分钟` : `剩余 ${hours} 小时`;
}

export async function getLocalBrowserStatus(
  input: { spaceId: string },
  options?: { signal?: AbortSignal },
): Promise<LocalBrowserStatus> {
  const limit = deadlineSignal(REQUEST_TIMEOUT_MS, options?.signal);
  try {
    const response = await fetch(LOCAL_BROWSER_STATUS_PATH, {
      method: "GET",
      cache: "no-store",
      credentials: "include",
      mode: "same-origin",
      redirect: "error",
      signal: limit,
      headers: buildHeaders(input.spaceId, false),
    });

    if (response.status === 401) {
      recheckSessionOnUnauthorized(401);
      return DISCONNECTED_UNAVAILABLE_STATUS;
    }
    if (
      response.status === 403 ||
      response.status === 404 ||
      response.status === 501 ||
      response.status === 502 ||
      response.status === 503 ||
      !response.ok
    ) {
      return DISCONNECTED_UNAVAILABLE_STATUS;
    }

    const raw = await safeReadJson(response, limit);
    const parsed = statusResponseSchema.safeParse(raw);
    if (!parsed.success) return DISCONNECTED_UNAVAILABLE_STATUS;

    const data = parsed.data;
    return {
      available: true,
      connected: data.connected,
      sessionId: data.sessionId,
      extensionVersion: data.extensionVersion,
      activeOrigin: data.activeOrigin ?? null,
      allowedOrigins: data.allowedOrigins ?? [],
      pendingWriteConfirm: data.pendingWriteConfirm ?? false,
      connectedAt: data.connectedAt,
      expiresAt: data.expiresAt,
    };
  } catch {
    return DISCONNECTED_UNAVAILABLE_STATUS;
  }
}

export async function createLocalBrowserPairCode(
  input: { spaceId: string },
  options?: { signal?: AbortSignal },
): Promise<LocalBrowserPairTicket> {
  const limit = deadlineSignal(REQUEST_TIMEOUT_MS, options?.signal);
  let response: Response;
  try {
    response = await fetch(LOCAL_BROWSER_PAIR_PATH, {
      method: "POST",
      cache: "no-store",
      credentials: "include",
      mode: "same-origin",
      redirect: "error",
      signal: limit,
      headers: buildHeaders(input.spaceId, true),
      body: JSON.stringify({ spaceId: input.spaceId }),
    });
  } catch {
    throw new LocalBrowserClientError("网络连接异常，无法生成配对码，请稍后重试", {
      code: "E_NETWORK",
    });
  }

  const raw = await safeReadJson(response, limit);
  if (!response.ok) {
    throw buildFriendlyError(response.status, raw, parseRetryAfterHeader(response));
  }

  const parsed = pairResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new LocalBrowserClientError("服务端返回数据格式异常，请稍后重试", {
      code: "E_INVALID_RESPONSE",
      status: response.status,
    });
  }

  const data = parsed.data;
  const pairCode = (data.pairCode ?? data.code ?? "").trim();
  const ttlSeconds = data.ttlSeconds ?? data.expiresInSec ?? 60;
  return {
    pairCode,
    expiresAt: data.expiresAt,
    ttlSeconds,
    wsPath: data.wsPath,
  };
}

export async function revokeLocalBrowserSession(
  input: { spaceId: string; sessionId?: string; reason?: string },
  options?: { signal?: AbortSignal },
): Promise<LocalBrowserRevokeResult> {
  const limit = deadlineSignal(REQUEST_TIMEOUT_MS, options?.signal);
  let response: Response;
  try {
    response = await fetch(LOCAL_BROWSER_REVOKE_PATH, {
      method: "POST",
      cache: "no-store",
      credentials: "include",
      mode: "same-origin",
      redirect: "error",
      signal: limit,
      headers: buildHeaders(input.spaceId, true),
      body: JSON.stringify({
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        reason: input.reason ?? "emergency_stop",
      }),
    });
  } catch {
    throw new LocalBrowserClientError(
      "网络连接异常，断连请求未确认，请检查网络或使用 Alt+Shift+X 急停",
      {
        code: "E_NETWORK",
      },
    );
  }

  if (response.status === 204) {
    return { revoked: true, revokedSessionId: input.sessionId ?? null };
  }

  const raw = await safeReadJson(response, limit);
  if (!response.ok) {
    throw buildFriendlyError(response.status, raw, parseRetryAfterHeader(response));
  }

  const parsed = revokeResponseSchema.safeParse(raw);
  if (!parsed.success) {
    return { revoked: true, revokedSessionId: input.sessionId ?? null };
  }
  return {
    revoked: parsed.data.revoked ?? true,
    revokedSessionId: parsed.data.revokedSessionId ?? input.sessionId ?? null,
  };
}

export function getFriendlyLocalBrowserError(error: unknown, fallback: string): string {
  if (error instanceof LocalBrowserClientError) return error.message;
  return fallback;
}

export function useLocalBrowserStatus({
  uid,
  spaceId,
  enabled = true,
}: {
  uid?: string | null;
  spaceId?: string | null;
  enabled?: boolean;
}) {
  const active = Boolean(enabled && uid && spaceId);
  return useQuery<LocalBrowserStatus>({
    queryKey: localBrowserStatusQueryKey(uid, spaceId),
    enabled: active,
    retry: false,
    staleTime: STATUS_STALE_TIME_MS,
    refetchOnWindowFocus: false,
    refetchInterval: (query) => (query.state.data?.connected ? CONNECTED_POLL_INTERVAL_MS : false),
    queryFn: ({ signal }) => getLocalBrowserStatus({ spaceId: spaceId ?? "" }, { signal }),
  });
}

export function useRevokeLocalBrowser({
  uid,
  spaceId,
}: {
  uid?: string | null;
  spaceId?: string | null;
}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input?: { sessionId?: string; reason?: string }) =>
      revokeLocalBrowserSession({
        spaceId: spaceId ?? "",
        sessionId: input?.sessionId,
        reason: input?.reason ?? "emergency_stop",
      }),
    onSuccess: () => {
      if (uid && spaceId) {
        const key = localBrowserStatusQueryKey(uid, spaceId);
        queryClient.setQueryData<LocalBrowserStatus>(key, DISCONNECTED_AVAILABLE_STATUS);
        void queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
}
