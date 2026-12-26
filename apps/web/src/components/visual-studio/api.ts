import type {
  VisualIterateRequest,
  VisualReferenceItem,
  VisualSession,
} from "@rakazo/contracts/visual-studio";
import {
  VisualApproveRequestSchema,
  VisualCreateSessionRequestSchema,
  VisualIdSchema,
  VisualIterateRequestSchema,
  VisualReferenceItemSchema,
  VisualSessionSchema,
} from "@rakazo/contracts/visual-studio";

export const VISUAL_STUDIO_API_BASE = "/api/v1/torchling/visual-studio";

export function visualStudioSessionQueryKey(sessionId: string) {
  return ["visual-studio", "session", sessionId] as const;
}

export type VisualVersionStamp = {
  currentRoundNo: number;
  stateVersion: number;
};

export function isMonotonicVisualUpdate(
  prev: VisualVersionStamp,
  next: VisualVersionStamp,
): boolean {
  if (next.currentRoundNo !== prev.currentRoundNo) {
    return next.currentRoundNo > prev.currentRoundNo;
  }
  return next.stateVersion >= prev.stateVersion;
}

export function mergeMonotonicVisualSession(
  prev: VisualSession | null | undefined,
  next: VisualSession,
): VisualSession {
  if (!prev || prev.sessionId !== next.sessionId) return next;
  return isMonotonicVisualUpdate(prev, next) ? next : prev;
}

export class VisualStudioApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly payload: unknown;

  constructor(message: string, status: number, code?: string, payload?: unknown) {
    super(message);
    this.name = "VisualStudioApiError";
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

export type VisualStudioClientOptions = {
  spaceId: string;
  fetchImpl?: typeof fetch;
};

function headers(spaceId: string, write: boolean): HeadersInit {
  return {
    "x-rakazo-space-id": spaceId,
    ...(write
      ? { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }
      : {}),
  };
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function fail(res: Response, data: unknown): never {
  const body = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const code = typeof body.code === "string" ? body.code : undefined;
  const message =
    typeof body.error === "string"
      ? body.error
      : typeof body.message === "string"
        ? body.message
        : "视觉工作台请求失败";
  throw new VisualStudioApiError(message, res.status, code, data);
}

async function request(
  options: VisualStudioClientOptions,
  path: string,
  init: RequestInit,
): Promise<unknown> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const res = await fetchImpl(`${VISUAL_STUDIO_API_BASE}${path}`, {
    credentials: "same-origin",
    cache: "no-store",
    ...init,
  });
  const data = await readJson(res);
  if (!res.ok) fail(res, data);
  return data;
}

export async function createVisualSession(
  options: VisualStudioClientOptions,
  body: unknown,
): Promise<VisualSession> {
  const parsed = VisualCreateSessionRequestSchema.parse(body);
  const data = await request(options, "/sessions", {
    method: "POST",
    headers: headers(options.spaceId, true),
    body: JSON.stringify(parsed),
  });
  return VisualSessionSchema.parse(data);
}

export async function getVisualSession(
  options: VisualStudioClientOptions,
  sessionId: string,
): Promise<VisualSession> {
  const sid = VisualIdSchema.parse(sessionId);
  const data = await request(options, `/sessions/${sid}`, {
    method: "GET",
    headers: headers(options.spaceId, false),
  });
  return VisualSessionSchema.parse(data);
}

function parseReferenceSearch(data: unknown): VisualReferenceItem[] {
  if (Array.isArray(data)) return VisualReferenceItemSchema.array().parse(data);
  if (data && typeof data === "object") {
    const body = data as { items?: unknown; references?: unknown };
    if (Array.isArray(body.items)) return VisualReferenceItemSchema.array().parse(body.items);
    if (Array.isArray(body.references)) {
      return VisualReferenceItemSchema.array().parse(body.references);
    }
  }
  return [];
}

export async function searchVisualReferences(
  options: VisualStudioClientOptions,
  sessionId: string,
  query: string,
): Promise<VisualReferenceItem[]> {
  const sid = VisualIdSchema.parse(sessionId);
  const data = await request(options, "/references/search", {
    method: "POST",
    headers: headers(options.spaceId, true),
    body: JSON.stringify({ sessionId: sid, query }),
  });
  return parseReferenceSearch(data);
}

export async function iterateVisualSession(
  options: VisualStudioClientOptions,
  sessionId: string,
  body: VisualIterateRequest,
): Promise<VisualSession> {
  const sid = VisualIdSchema.parse(sessionId);
  const parsed = VisualIterateRequestSchema.parse(body);
  const data = await request(options, `/sessions/${sid}/iterate`, {
    method: "POST",
    headers: headers(options.spaceId, true),
    body: JSON.stringify(parsed),
  });
  return VisualSessionSchema.parse(data);
}

export type VisualApproveSuccess = {
  session: VisualSession;
  approvedRoundNo: number;
  finalEntryId?: string;
  finalDocAssetId?: string;
};

export async function approveVisualSession(
  options: VisualStudioClientOptions,
  sessionId: string,
  body: unknown,
): Promise<VisualApproveSuccess> {
  const sid = VisualIdSchema.parse(sessionId);
  const parsed = VisualApproveRequestSchema.parse(body);
  const data = await request(options, `/sessions/${sid}/approve`, {
    method: "POST",
    headers: headers(options.spaceId, true),
    body: JSON.stringify(parsed),
  });
  const session = VisualSessionSchema.parse(data);
  if (session.status !== "approved") {
    throw new VisualStudioApiError("审批未完成", 409, "NOT_APPROVED", data);
  }
  const approvedRoundNo = session.approvedRoundNo ?? parsed.targetRoundNo;
  if (session.finalEntryId) {
    return { session, approvedRoundNo, finalEntryId: session.finalEntryId };
  }
  if (session.finalDocAssetId) {
    return { session, approvedRoundNo, finalDocAssetId: session.finalDocAssetId };
  }
  throw new VisualStudioApiError("审批回执缺少微盘资产", 502, "MISSING_ASSET", data);
}

export function visualDraftPreviewUrl(sessionId: string, draftId: string): string {
  const sid = VisualIdSchema.parse(sessionId);
  const did = VisualIdSchema.parse(draftId);
  return `${VISUAL_STUDIO_API_BASE}/sessions/${sid}/drafts/${did}/preview`;
}
