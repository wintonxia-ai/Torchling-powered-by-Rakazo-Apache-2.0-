import type { GoalCommand, GoalDetail, GoalDirectory, GoalDraft } from "@rakazo/contracts";
import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { useQuery } from "@tanstack/react-query";
import { recheckSessionOnUnauthorized } from "../../../lib/query/rpc";
import { authorizedList, keepScopedData } from "../../../shell-v3/navigation-cache";
import { useWorkspace } from "../../../shell-v3/workspace-context";

import { assertSpace } from "../connected/wave5/schedule-work-api";
import type { GoalFields } from "./wave5/goal-v2-api";
export type GoalRow = GoalDetail & GoalFields;
export type GoalPage = Omit<GoalDirectory, "goals"> & {
  goals: (GoalDirectory["goals"][number] & GoalFields)[];
};
export type GoalWrite =
  | Exclude<GoalCommand, { action: "split" }>
  | (Extract<GoalCommand, { action: "split" }> & { reviewerId: string; criteria: string });
// The server preserves all criteria, bindings and evidence on a metadata-only edit.
export function goalDraftCommand(
  draft: GoalDraft,
  id: string,
  goal?: Pick<GoalRow, "id" | "revision">,
): GoalWrite {
  return goal
    ? { action: "edit", id: goal.id, revision: goal.revision, draft }
    : { action: "create", id, draft };
}
export function usableCriterion(value: string) {
  const clean = value.normalize("NFKC").replace(/[\s\u200b-\u200d\ufeff]/gu, "");
  return (
    /[\p{L}]/u.test(clean) &&
    !/^(?:无|暂无|待定|待补齐|待确认|稍后补充|同上|默认|待补充|tbd|todo|n\/?a|null|none)$/i.test(
      clean,
    )
  );
}
// Both entry points submit the same explicit draft through the server's
// reviewGoal/checkEntry gate (03 create, 07 edit). No inferred metrics.
export function checkGoalDraft(draft: GoalDraft) {
  return (
    !!draft.botId &&
    !!draft.title.trim() &&
    !!draft.vision.trim() &&
    usableCriterion(draft.metric) &&
    draft.metric.length <= 1000
  );
}
export async function requestGoal<T>(
  space: string,
  id: string | null,
  command?: GoalWrite,
  signal?: AbortSignal,
) {
  assertSpace(space);
  if (command?.action === "transition" && command.status === "achieved")
    throw Error("请先核对目标达成条件。");
  if (command && "draft" in command && !checkGoalDraft(command.draft))
    throw Error("请补充目标、跟进 Bot 和可核验的达成条件。");
  if (command && "spaceId" in command && command.spaceId !== space)
    throw Error("空间不一致，请重新选择。");
  const limit = deadlineSignal(20000, signal);
  const response = await fetch(`/api/torchling/goals${id ? `/${encodeURIComponent(id)}` : ""}`, {
    method: command ? "POST" : "GET",
    body: command ? JSON.stringify(command) : undefined,
    cache: "no-store",
    mode: "same-origin",
    redirect: "error",
    signal: limit,
    headers: { "content-type": "application/json", "x-rakazo-space-id": space },
  });
  if (response.status === 401) recheckSessionOnUnauthorized(401);
  if (!response.ok && (response.status === 503 || response.status === 409)) {
    const detail = await response.json().catch(() => null);
    throw Error(
      detail?.error || (response.status === 503 ? "目标审查服务未就绪" : "目标已变化，请刷新。"),
    );
  }
  if (!response.ok)
    throw Error(
      response.status === 422
        ? "意图审查未通过，请修改目标和达成条件。"
        : response.status === 409
          ? "目标已更新或工作单已挂接，请刷新。"
          : response.status === 403
            ? "无权访问当前空间或跟进 Bot。"
            : response.status === 404
              ? "目标或工作单不可用。"
              : "目标请求失败，请检查输入并重试。",
    );
  return readBoundedJsonResponse<T>(response, 4 * 1024 * 1024, limit);
}
export async function deleteGoal(space: string, id: string, signal?: AbortSignal) {
  assertSpace(space);
  const limit = deadlineSignal(20000, signal);
  const response = await fetch(`/api/torchling/goals/${encodeURIComponent(id)}`, {
    method: "DELETE",
    body: JSON.stringify({ spaceId: space }),
    cache: "no-store",
    mode: "same-origin",
    redirect: "error",
    signal: limit,
    headers: { "content-type": "application/json", "x-rakazo-space-id": space },
  });
  if (response.status === 401) recheckSessionOnUnauthorized(401);
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    throw Error(
      detail?.error ||
        (response.status === 403
          ? "只有目标创建者可以删除该目标。"
          : response.status === 404
            ? "目标不存在或已删除。"
            : "删除目标失败，请稍后重试。"),
    );
  }
  return readBoundedJsonResponse<{ ok: true; id: string; deleted: boolean }>(
    response,
    1024 * 1024,
    limit,
  );
}
export function useGoals(id?: string) {
  const { data, activeSpaceId } = useWorkspace();
  const space = activeSpaceId ?? "";
  const key = ["torchling", "goals", data.uid, space];
  const list = useQuery({
    ...authorizedList,
    placeholderData: keepScopedData(data.uid, space),
    refetchOnWindowFocus: "always" as const,
    queryKey: [...key, "list"],
    enabled: !!space,
    queryFn: async ({ signal }) => {
      const page = await requestGoal<GoalPage>(space, null, undefined, signal);
      if (page.spaceId !== space) throw Error("空间已变更");
      return page;
    },
  });
  const detail = useQuery({
    ...authorizedList,
    refetchOnWindowFocus: "always" as const,
    queryKey: [...key, "detail", id],
    enabled: !!space && !!id,
    queryFn: async ({ signal }) => {
      const row = await requestGoal<GoalRow>(space, id ?? null, undefined, signal);
      if (row.id !== id || (row.spaceId && row.spaceId !== space))
        throw Error("目标已变化，请重选。");
      return row;
    },
  });
  return { key, space, list, detail };
}
