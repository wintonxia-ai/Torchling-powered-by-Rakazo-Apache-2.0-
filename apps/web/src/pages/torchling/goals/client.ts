import type { GoalCommand, GoalDetail, GoalDirectory, GoalDraft } from "@rakazo/contracts";
import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { useQuery } from "@tanstack/react-query";
import { recheckSessionOnUnauthorized } from "../../../lib/query/rpc";
import {
  authorizedList,
  keepScopedData,
  navigationKey,
  reportNavigationStatus,
} from "../../../shell-v3/navigation-cache";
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
  if (response.status === 401 || response.status === 403) reportNavigationStatus(response.status);
  if (!response.ok && (response.status === 503 || response.status === 409)) {
    const detail = await response.json().catch(() => null);
    throw Object.assign(
      Error(
        detail?.error || (response.status === 503 ? "目标审查服务未就绪" : "目标已变化，请刷新。"),
      ),
      { status: response.status },
    );
  }
  if (!response.ok)
    throw Object.assign(
      Error(
        response.status === 401
          ? "登录已过期，请重新登录。"
          : response.status === 422
            ? "意图审查未通过，请修改目标和达成条件。"
            : response.status === 409
              ? "目标已更新或工作单已挂接，请刷新。"
              : response.status === 403
                ? "无权访问当前空间或跟进 Bot。"
                : response.status === 404
                  ? "目标或工作单不可用。"
                  : "目标请求失败，请检查输入并重试。",
      ),
      { status: response.status },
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
  if (response.status === 401 || response.status === 403) reportNavigationStatus(response.status);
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
export type GoalsOverview = {
  uid?: string;
  visibleSpaces: { id: string; name: string; kind?: string }[];
  bots?: { id: string; name: string }[];
  goals: (GoalPage["goals"][number] & {
    spaceId?: string;
    spaceName?: string;
    botName?: string;
  })[];
  counts?: { total: number; active: number; paused: number; achieved: number };
  degraded?: boolean;
};

function goalRequestStatus(error: unknown) {
  if (error && typeof error === "object" && "status" in error && typeof error.status === "number")
    return error.status;
  return undefined;
}

function isAuthFailure(error: unknown) {
  const status = goalRequestStatus(error);
  if (status === 401 || status === 403) return true;
  return error instanceof Error && /无权|登录已过期/.test(error.message);
}

async function loadSpaceBots(spaces: { id: string; name: string }[], signal: AbortSignal) {
  const pages = await Promise.all(
    spaces.map(async (space) => {
      try {
        const page = await requestGoal<GoalPage>(space.id, null, undefined, signal);
        return page;
      } catch (error) {
        if (isAuthFailure(error)) throw error;
        return null;
      }
    }),
  );
  return pages.flatMap((page) => page?.bots ?? []);
}

async function fetchGoalsOverview(signal: AbortSignal) {
  const limit = deadlineSignal(20000, signal);
  const response = await fetch("/api/torchling/goals/overview", {
    method: "GET",
    cache: "no-store",
    mode: "same-origin",
    redirect: "error",
    signal: limit,
    headers: { "content-type": "application/json" },
  });
  if (response.status === 401) recheckSessionOnUnauthorized(401);
  if (response.status === 401 || response.status === 403) {
    reportNavigationStatus(response.status);
    throw Object.assign(
      Error(response.status === 401 ? "登录已过期，请重新登录。" : "无权访问目标列表。"),
      { status: response.status },
    );
  }
  if (response.status === 404) return null;
  if (!response.ok) throw Error("目标总览暂不可用，请稍后重试。");
  return readBoundedJsonResponse<GoalsOverview>(response, 4 * 1024 * 1024, limit);
}

export function useGoalsOverview() {
  const { data, activeSpaceId } = useWorkspace();
  const uid = data.uid;
  const spaces = (data.spaces ?? []).map((space) => ({ id: space.id, name: space.name }));
  return useQuery({
    queryKey: ["torchling", "goals-overview", uid, navigationKey(uid, activeSpaceId)],
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: "always" as const,
    enabled: !!uid,
    queryFn: async ({ signal }) => {
      const overview = await fetchGoalsOverview(signal);
      if (overview) {
        if (overview.uid && overview.uid !== uid) throw Error("账号已变化");
        const bots = overview.bots?.length
          ? overview.bots
          : await loadSpaceBots(
              overview.visibleSpaces.length ? overview.visibleSpaces : spaces,
              signal,
            );
        return {
          ...overview,
          bots,
          goals: overview.goals.map((goal) => ({
            ...goal,
            botName: goal.botName ?? bots.find((bot) => bot.id === goal.botId)?.name,
          })),
        };
      }
      const targets = spaces.length
        ? spaces
        : activeSpaceId
          ? [{ id: activeSpaceId, name: "当前空间" }]
          : [];
      const pages = await Promise.all(
        targets.map(async (space) => {
          try {
            const page = await requestGoal<GoalPage>(space.id, null, undefined, signal);
            return { space, page };
          } catch (error) {
            if (isAuthFailure(error)) throw error;
            return null;
          }
        }),
      );
      const bots = pages.flatMap((entry) => entry?.page.bots ?? []);
      const goals = pages.flatMap((entry) =>
        entry
          ? entry.page.goals.map((goal) => ({
              ...goal,
              spaceId: entry.page.spaceId,
              spaceName: entry.space.name,
              botName: entry.page.bots.find((bot) => bot.id === goal.botId)?.name,
            }))
          : [],
      );
      return {
        uid,
        degraded: true,
        visibleSpaces: pages.flatMap((entry) =>
          entry ? [{ id: entry.page.spaceId, name: entry.space.name, kind: entry.page.kind }] : [],
        ),
        bots,
        goals,
        counts: {
          total: goals.length,
          active: goals.filter((goal) => goal.status === "active").length,
          paused: goals.filter((goal) => goal.status === "paused").length,
          achieved: goals.filter((goal) => goal.status === "achieved").length,
        },
      } satisfies GoalsOverview;
    },
  });
}

export function useGoals(id?: string, spaceOverride?: string) {
  const { data, activeSpaceId } = useWorkspace();
  const space = spaceOverride || activeSpaceId || "";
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
