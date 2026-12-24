import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import type { z } from "zod";
import { currentGrant } from "../live/transport";
import {
  confirmBody,
  confirmed,
  historyPage,
  pendingPage,
  previewSchema,
  problem,
  recordSchema,
  rejectBody,
  rejected,
} from "./schemas";

const root = "/api/v1/torchling/stage-a/evolution-proposals";
export type Target = {
  user: string;
  space: string;
  scopeKind?: "ai_org" | "personal_home";
  teamId?: string | null;
  leader?: string;
  threadId?: string;
};
export function scopeKey({ user, space, scopeKind }: Target) {
  return [
    "torchling",
    "evolution",
    user,
    space,
    ...(scopeKind === "personal_home" ? [scopeKind] : []),
  ];
}
export class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
  ) {
    super(
      code === "ENTERPRISE_ADMIN_REQUIRED"
        ? "仅企业管理员可处理企业规范。"
        : code === "ACCESS_REVOKED"
          ? "权限已撤销，相关提案已失效。"
          : status === 410
            ? "提案已过期，请重新提案。"
            : status === 409
              ? code === "ALREADY_DECIDED"
                ? "提案已有决定，正在刷新记录。"
                : "版本或权限已变化，请核对后重新提案。"
              : status === 400
                ? code === "SCOPE_EXPANSION_UNCONFIRMED"
                  ? "扩大技能可用范围前，请先勾选独立核准确认。"
                  : "请核对提案内容和确认选项。"
                : code === "FEATURE_DISABLED"
                  ? "进化提案已关停，仅可查看历史。"
                  : status === 403 || status === 401
                    ? "当前无权查看此组织的提案。"
                    : "暂时无法读取提案。",
    );
  }
  get scopedDenial() {
    return (
      this.status === 403 &&
      (this.code === "ACCESS_REVOKED" || this.code === "ENTERPRISE_ADMIN_REQUIRED")
    );
  }
  get denied() {
    return this.status === 401 || this.status === 403;
  }
}
async function request<T>(
  schema: z.ZodType<T>,
  space: string,
  suffix: string,
  cancel?: AbortSignal,
  body?: object,
) {
  if (!space.trim()) throw new Refusal(403);
  const grant = currentGrant();
  const signal = deadlineSignal(30000, cancel ? AbortSignal.any([grant, cancel]) : grant);
  const response = await fetch(root + suffix, {
    signal,
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    mode: "same-origin",
    redirect: "error",
    cache: "no-store",
    headers: {
      "x-rakazo-space-id": space,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  signal.throwIfAborted();
  if (!response.ok) {
    let code: string | undefined;
    try {
      const parsed = problem.safeParse(
        await readBoundedJsonResponse<unknown>(response, 65536, signal),
      );
      if (parsed.success) code = parsed.data.code;
    } catch {
      signal.throwIfAborted();
    }
    throw new Refusal(response.status, code);
  }
  const data = await readBoundedJsonResponse<unknown>(response, 4 * 1024 * 1024, signal);
  signal.throwIfAborted();
  return schema.parse(data);
}
function paging(cursor?: string) {
  return { limit: "10", ...(cursor ? { cursor } : {}) };
}
export async function list(
  { space, teamId, leader, threadId, scopeKind }: Target,
  cursor?: string,
  signal?: AbortSignal,
) {
  const personal = scopeKind === "personal_home";
  if (personal ? teamId != null || !leader || !threadId : !teamId && !(leader && threadId))
    throw new Refusal(403);
  const params = new URLSearchParams({
    ...(personal ? { scopeKind } : {}),
    spaceId: space,
    ...(teamId ? { teamId } : {}),
    ...(leader && threadId ? { leader, threadId } : {}),
    ...paging(cursor),
  });
  const data = await request(pendingPage, space, "?" + params, signal);
  if (
    (data.scopeKind ?? "ai_org") !== (scopeKind ?? "ai_org") ||
    (teamId && data.teamId !== teamId)
  )
    throw new Refusal(403);
  return data;
}
export async function history(
  space: string,
  teamId: string | null,
  cursor?: string,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({
    ...(teamId === null ? { scopeKind: "personal_home", spaceId: space } : { teamId }),
    ...paging(cursor),
  });
  const data = await request(historyPage, space, "/history?" + params, signal);
  if (data.teamId !== teamId) throw new Refusal(403);
  return data;
}
const path = (id: string, action: string) => "/" + encodeURIComponent(id) + "/" + action;
export async function record(space: string, id: string, signal?: AbortSignal) {
  const data = await request(recordSchema, space, path(id, "record"), signal);
  if (data.id !== id) throw new Refusal(409);
  return data;
}
export async function preview(space: string, id: string, signal?: AbortSignal) {
  const data = await request(previewSchema, space, path(id, "preview"), signal);
  if (data.id !== id) throw new Refusal(409);
  return data;
}
const tickets = new Map<string, string>();
export function bindMetaClick(requestId: string, token?: string) {
  if (!token) return;
  tickets.set(requestId, token);
  return requestId;
}
export function confirm(
  space: string,
  id: string,
  input: z.infer<typeof confirmBody>,
  signal?: AbortSignal,
) {
  const metaToken = tickets.get(input.requestId);
  tickets.delete(input.requestId);
  return request(
    confirmed,
    space,
    path(id, "confirm"),
    signal,
    confirmBody.parse(metaToken ? { ...input, metaToken } : input),
  );
}
export function reject(
  space: string,
  id: string,
  input: z.infer<typeof rejectBody>,
  signal?: AbortSignal,
) {
  return request(rejected, space, path(id, "reject"), signal, rejectBody.parse(input));
}
