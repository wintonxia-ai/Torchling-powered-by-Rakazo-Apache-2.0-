import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { meetingRate, yuan } from "../../../../../../packages/contracts/src/ai-meetings/currency";
import type { Meeting, Template } from "../../../../../../packages/contracts/src/ai-meetings/types";
import { useSave } from "../../../lib/query/query";
import { recheckSessionOnUnauthorized } from "../../../lib/query/rpc";
import { authorizedList, keepScopedData, navigationKey } from "../../../shell-v3/navigation-cache";
import { useLiveRefresh } from "../../../stage-a/live/transport";

export type {
  Decision,
  Detail,
  Listing,
  Meeting,
  Preflight,
  Seat,
  Template,
} from "../../../../../../packages/contracts/src/ai-meetings/types";
export { meetingRate };
export type Scope = { uid: string; space: string };
export const titles: Record<Template, string> = {
  expert_panel: "专家并行论证",
  red_blue_review: "红蓝对抗评审",
  blind_vote: "独立盲投",
};
export const status: Record<string, string> = {
  running: "进行中",
  draft: "待开启",
  paused: "已暂停",
  closed: "已结束",
  canceled: "已取消",
  scheduled: "已安排",
  pending_approval: "待拍板",
  advisory_delivered: "已交付建议",
  approved: "已批准",
  rejected: "未批准",
  superseded: "已替代",
  invited: "已邀请",
  submitted: "已提交",
  pending: "待提交",
  absent: "缺席",
  failed: "未完成",
  removed: "已移除",
};
export const roles: Record<string, string> = {
  host: "主持人",
  expert: "专家",
  proposer: "红方",
  challenger: "蓝方",
  voter: "投票人",
  observer: "旁听",
};
export const center = "/w/tasks/meetings";
export function room(m: Meeting) {
  return `${center}/${m.meeting_id}?${new URLSearchParams({ spaceId: m.space_id })}`;
}
export function estimate(cost: number | null, rate = meetingRate) {
  return cost && cost > 0 ? yuan(cost, rate) : "暂无估算";
}
const prefix = "/api/v1/torchling/ai-meetings";
const errors: Record<string, string> = {
  VERSION_CONFLICT: "会议已更新，请刷新后再试",
  FORBIDDEN: "无权执行此操作",
  DOCUMENT_VERSION_STALE: "文档已更新，请先复核",
  ADVISORY_ONLY_MEETING: "本场会议仅提供建议",
  CREDENTIAL_BLOCKED: "请移除凭据后再提交",
  BLIND_REENTRY_FORBIDDEN: "请选择未看过本议题讨论的成员",
  SELF_REVIEW_FORBIDDEN: "产出者不能担任独立评审",
  RECONSIDERATION_REQUIRED: "已有同题决议，请先查看结果",
};
export async function request<T>(
  space: string,
  path: string,
  body?: unknown,
  key?: string,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(prefix + path, {
    method: body ? "POST" : "GET",
    signal,
    headers: {
      "x-rakazo-space-id": space,
      ...(body
        ? { "Content-Type": "application/json", "Idempotency-Key": key ?? crypto.randomUUID() }
        : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    credentials: "same-origin",
    mode: "same-origin",
    redirect: "error",
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw Error(errors[data.code] ?? "无法读取或提交会议，请核对权限和内容");
  return data;
}
export function useMeetingListing<T>(
  { uid, space }: Scope,
  filters: URLSearchParams,
  directory: string[] | undefined,
  enabled: boolean,
) {
  const client = useQueryClient();
  const path = filters.toString();
  const key = [
    "torchling",
    "ai-meetings-overview",
    uid,
    navigationKey(uid, space),
    directory,
    path,
  ];
  const listing = useQuery({
    queryKey: key,
    enabled,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const limit = deadlineSignal(20000, signal);
      const response = await fetch(prefix + (path ? "?" + path : ""), {
        signal: limit,
        headers: directory ? undefined : { "x-rakazo-space-id": space },
        cache: "no-store",
        credentials: "same-origin",
        mode: "same-origin",
        redirect: "error",
      });
      if (response.status === 401) recheckSessionOnUnauthorized(401);
      if (!response.ok) throw Error("无法读取会议");
      const result = await readBoundedJsonResponse<T & { ok?: boolean }>(
        response,
        4 * 1024 * 1024,
        limit,
      );
      if (result.ok === false) throw Error("无法读取会议");
      return result;
    },
  });
  useLiveRefresh(
    () => enabled && listing.refetch(),
    () => client.removeQueries({ queryKey: key }),
  );
  return listing;
}

export function useMeetings<T>({ uid, space }: Scope, path: string) {
  const key = ["torchling", uid, "ai-meetings", space, path];
  const client = useQueryClient();
  const read = useQuery({
    queryKey: key,
    enabled: !!space,
    ...authorizedList,
    placeholderData:
      !path || path.startsWith("?") ? keepScopedData(uid, space) : keepScopedData(uid, space, path),
    queryFn: ({ signal }) => request<T>(space, path, undefined, undefined, signal),
  });
  useLiveRefresh(
    () => read.refetch(),
    () => client.removeQueries({ queryKey: key }),
  );
  return read;
}
export function useMeetingSave<T>(scope: Scope, after?: (response: T) => void) {
  const attempt = useRef<{ data: string; key: string } | null>(null);
  return useSave({
    save: ({ path, body }: { path: string; body: unknown }) => {
      const data = JSON.stringify([scope, path, body]);
      if (data !== attempt.current?.data) attempt.current = { data, key: crypto.randomUUID() };
      return request<T>(scope.space, path, body, attempt.current.key);
    },
    failed: "提交会议失败",
    onSaved: (value) => {
      attempt.current = null;
      after?.(value);
    },
    stale: [
      ["torchling", scope.uid, "ai-meetings", scope.space],
      ["torchling", scope.uid, "work-decisions"],
    ],
  });
}
