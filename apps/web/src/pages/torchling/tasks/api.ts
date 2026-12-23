import {
  deadlineSignal,
  ResponseBodyTooLargeError,
  readBoundedJsonResponse,
  retry,
} from "@rakazo/core";
import { recheckSessionOnUnauthorized } from "../../../lib/query/rpc";
import type {
  CreateInput,
  Detail,
  GroupLink,
  ListResult,
  Options,
  Preview,
  PreviewInput,
  Result,
  ReviewInput,
  SetReviewerInput,
  SubmitInput,
  WorkState,
} from "./types";

// mountTorchlingWork registers this unversioned prefix, including writes.
const base = "/api/torchling/work";

export class WorkApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly linked?: GroupLink,
  ) {
    super(message);
    this.name = "WorkApiError";
  }
}

export class WorkConflictError extends WorkApiError {
  constructor(message = "数据已被其他人修改，请刷新后重试。") {
    super(message, 409, "CONFLICT");
    this.name = "WorkConflictError";
  }
}

let activeSpaceId: string | null = null;

export function setActiveSpaceId(id: string | null) {
  activeSpaceId = id;
}

// Keep the router fallback separate so mounting a deep link never overwrites the active space.
let pageSpaceId: string | null = null;
export function bindTaskPageSpace(id: string | null) {
  pageSpaceId = id;
  return () => {
    pageSpaceId = null;
  };
}

type ReadContext = { spaceId?: string | null; signal?: AbortSignal; global?: boolean };

function buildHeaders(boundSpace?: string | null): Record<string, string> {
  const h: Record<string, string> = { "content-type": "application/json" };
  const params = new URLSearchParams(window.location.search);
  const spaceId =
    boundSpace ?? activeSpaceId ?? pageSpaceId ?? params.get("spaceId") ?? params.get("space");
  if (spaceId) h["x-rakazo-space-id"] = spaceId;
  return h;
}

export async function request<T>(
  path: string,
  init?: RequestInit,
  context?: ReadContext,
): Promise<T> {
  const writing = !!init?.method && init.method !== "GET";
  const space = context?.spaceId;
  // Never derive a write target from the active shell, URL or a previous task.
  if (writing && (!space || space.trim() !== space || /[,\s]/u.test(space) || context?.global))
    throw new WorkApiError("请重新选择一个工作空间。", 400);
  if (writing) {
    const supplied = new Headers(init?.headers).get("x-rakazo-space-id");
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    if (
      (supplied !== null && supplied !== space) ||
      (body?.spaceId !== undefined && body.spaceId !== space) ||
      (body?.draft?.spaceId !== undefined && body.draft.spaceId !== space)
    )
      throw new WorkApiError("任务空间不一致，请重新选择。", 400);
  }
  const headers = buildHeaders(context?.global ? "" : space);
  const signal = deadlineSignal(20_000, context?.signal ?? init?.signal ?? undefined);
  let response: Response;
  try {
    response = await retry(
      () =>
        fetch(base + path, {
          credentials: "include",
          cache: "no-store",
          mode: "same-origin",
          redirect: "error",
          ...init,
          headers,
          signal,
        }),
      {
        attempts: writing ? 1 : 2,
        delayMs: 0,
        signal,
        retryable: (error) => !signal.aborted && error instanceof TypeError,
      },
    );
  } catch (error) {
    if (signal.aborted || error instanceof TypeError)
      throw new WorkApiError("网络连接失败，请检查网络后重试。", 0, "NETWORK_ERROR");
    throw error;
  }
  const { status } = response;
  if (status === 401) {
    recheckSessionOnUnauthorized(401);
    throw new WorkApiError("登录已过期，请重新登录。", 401, "UNAUTHENTICATED");
  }
  if (response.ok) {
    try {
      return await readBoundedJsonResponse<T>(response, 4 * 1024 * 1024, signal);
    } catch (error) {
      if (
        signal.aborted ||
        error instanceof SyntaxError ||
        error instanceof ResponseBodyTooLargeError
      )
        throw new WorkApiError("工作单响应无效，请重新读取。", status, "INVALID_RESPONSE");
      throw error;
    }
  }
  let failure: ({ error?: string; code?: string } & Partial<GroupLink>) | null = null;
  try {
    failure = await readBoundedJsonResponse(response, 64 * 1024, signal);
  } catch (error) {
    if (
      !(
        error instanceof SyntaxError ||
        error instanceof ResponseBodyTooLargeError ||
        signal.aborted
      )
    )
      throw error;
  }
  if (
    status === 409 &&
    failure?.code === "GROUP_ROOT_ALREADY_EXISTS" &&
    typeof failure.linkedWorkId === "string" &&
    typeof failure.linkedSpaceId === "string" &&
    typeof failure.linkedTaskNo === "string" &&
    /^T-\d{3,}$/.test(failure.linkedTaskNo)
  ) {
    const { linkedWorkId, linkedSpaceId, linkedTaskNo } = failure;
    throw new WorkApiError("群消息已转为任务。", 409, failure.code, {
      linkedWorkId,
      linkedSpaceId,
      linkedTaskNo,
    });
  }
  const message =
    typeof failure?.error === "string" && failure.error ? failure.error : "操作失败，请稍后重试。";
  if (
    status === 409 &&
    (!failure?.code || failure.code === "STALE_REVISION" || failure.code === "CONFLICT")
  )
    throw new WorkConflictError(message);
  throw new WorkApiError(
    message,
    status,
    typeof failure?.code === "string" ? failure.code : undefined,
  );
}

function query(params: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

export function getOptions(
  source?: { threadId: string; messageId: string },
  context?: ReadContext,
): Promise<Options> {
  return request<Options>(`/options${query(source ? { ...source } : {})}`, undefined, context);
}

export function previewWork(input: PreviewInput): Promise<Preview> {
  return request<Preview>(
    "/preview",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    { spaceId: input.spaceId },
  );
}

export function createWork(input: CreateInput, quickId?: string): Promise<Result> {
  return request<Result>(
    quickId ? "/quick/" + encodeURIComponent(quickId) + "/convert" : "",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    { spaceId: input.draft.spaceId },
  );
}

export function listWork(
  params?: {
    limit?: number;
    offset?: number;
    collaboration?: "created" | "review" | "joint";
    updated?: "asc" | "desc";
    q?: string;
    state?: WorkState;
  },
  context?: ReadContext,
): Promise<ListResult> {
  return request<ListResult>(query(params ?? {}), undefined, context);
}

export async function getWork(workId: string, context?: ReadContext): Promise<Detail> {
  const data = await request<Detail>("/" + encodeURIComponent(workId), undefined, context);
  context?.signal?.throwIfAborted();
  if (data.work.id !== workId || (context?.spaceId && data.space.id !== context.spaceId))
    throw new WorkApiError("无法读取该工作单。", 404);
  const w = data.work;
  if (w.businessState && w.businessState !== w.state)
    throw new WorkApiError("任务版本已变化，请刷新。", 409);
  w.allowedActions ??= data.allowedActions;
  w.dynamicCard ??= data.dynamicCard;
  w.collabProgress ??= data.collabProgress;
  w.dispatchId ??= data.dispatchId ?? w.delegations?.dispatchId ?? undefined;
  w.collabMechanism ??= data.collabMechanism;
  w.executionState ??= data.executionState;
  w.taskNo ??= data.taskNo;
  w.goalRef ??= data.goalRef;
  w.stepProgress ??= data.stepProgress;
  w.blockedReason ??= data.blockedReason;
  w.nextAction ??= data.nextAction;
  if (w.allowedActions) {
    if (!w.allowedActions.includes("view")) throw new WorkApiError("无法读取该工作单。", 404);
    const p = data.permissions;
    p.canDispatch = !!p.canDispatch && w.allowedActions.includes("dispatch");
    p.canApprove = p.canReview && p.canApprove !== false && w.allowedActions.includes("approve");
    p.canReturn = p.canReview && p.canReturn !== false && w.allowedActions.includes("return");
    p.canReview = p.canApprove || p.canReturn;
    p.canSetReviewer = p.canSetReviewer && w.allowedActions.includes("setReviewer");
    p.canSubmit = p.canSubmit && w.allowedActions.includes("submit");
  }
  // Old receipts can include summaries and evidence names. Do not keep those
  // fields in component state while the current round is sealed.
  const mode = w.collabProgress?.mechanism ?? w.collabMechanism;
  if (
    w.collabProgress?.bodyAccessible === false ||
    ((mode === "04" || mode === "05") &&
      !(w.collabProgress?.sealState === "unsealed" && w.collabProgress.bodyAccessible === true))
  ) {
    delete w.delegations;
    delete w.executionReceipt;
  }
  return data;
}

export function dispatchWork(
  workId: string,
  expectedRevision: number,
  requestId: string,
  spaceId: string,
) {
  return request<{ workId: string; dispatchId: string; revision: number; summary: string }>(
    "/" + encodeURIComponent(workId) + "/dispatch",
    { method: "POST", body: JSON.stringify({ requestId, expectedRevision }) },
    { spaceId },
  );
}

export function submitDelivery(
  workId: string,
  input: SubmitInput,
  spaceId: string,
): Promise<Result> {
  return request<Result>(
    `/${encodeURIComponent(workId)}/submit`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    { spaceId },
  );
}

export function setReviewer(
  workId: string,
  input: SetReviewerInput,
  spaceId: string,
): Promise<Result> {
  return request<Result>(
    `/${encodeURIComponent(workId)}/reviewer`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    { spaceId },
  );
}

export function mayReview(data: Detail, decision: ReviewInput["decision"]) {
  const { permissions: p, work: w } = data;
  return (
    p.canReview &&
    (decision === "approve" ? p.canApprove : p.canReturn) !== false &&
    (!w.allowedActions || w.allowedActions.includes(decision))
  );
}
export function reviewWork(workId: string, input: ReviewInput, spaceId: string): Promise<Result> {
  return request<Result>(
    `/${encodeURIComponent(workId)}/review`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    { spaceId },
  );
}
