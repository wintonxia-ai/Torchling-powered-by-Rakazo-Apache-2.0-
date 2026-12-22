import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import type { QueryKey } from "@tanstack/react-query";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useQueryUserId } from "../../../../lib/query/query";
import { recheckSessionOnUnauthorized, selectedSpaceId } from "../../../../lib/query/rpc";
import { useBoundSpaceId } from "../../../../lib/query/space-rpc";
import { useLiveRefresh } from "../../../../stage-a/live/transport";
import { WorkApiError } from "../api";
import { answerBody, decisionFailure } from "./external-answer";
import type { DecisionAnswer, DecisionPage, WorkDecisionRecord } from "./types";

const endpoint = "/api/v1/torchling/work-decisions";
type Filters = {
  status: "open" | "all";
  mine: boolean;
  spaces: string[];
  workItemId?: string;
  threadId?: string;
  ids?: string[];
};

async function request<T>(suffix: string, init: RequestInit): Promise<T> {
  const signal = deadlineSignal(20_000, init.signal ?? undefined);
  const response = await fetch(endpoint + suffix, {
    credentials: "same-origin",
    cache: "no-store",
    mode: "same-origin",
    redirect: "error",
    ...init,
    signal,
  });
  if (!response.ok) {
    if (response.status === 404 && suffix.startsWith("?"))
      throw new WorkApiError("任务服务暂不可用，请重试或联系管理员", 404);
    if (response.status === 401) recheckSessionOnUnauthorized(401);
    const data = await readBoundedJsonResponse<{ code?: unknown }>(
      response,
      16 * 1024,
      signal,
    ).catch(() => null);
    const code = typeof data?.code === "string" ? data.code : undefined;
    throw decisionFailure(
      response.status,
      code === "IDENTITY_CONFIRMATION_REQUIRED" && response.status !== 403 ? undefined : code,
    );
  }
  return readBoundedJsonResponse<T>(response, 4 * 1024 * 1024, signal);
}

export async function listWorkDecisions(
  filters: Filters,
  signal: AbortSignal,
  scope = selectedSpaceId(),
) {
  const { status, mine, spaces, workItemId, threadId, ids } = filters;
  const params = new URLSearchParams({ status, mine: String(mine) });
  if (threadId) params.set("threadId", threadId);
  for (const id of ids ?? []) params.append("messageId", id);
  if (workItemId) params.set("workItemId", workItemId);
  for (const space of spaces) params.append("spaceId", space);
  const spaceId = scope || spaces[0];
  if (!spaceId || /[,\s]/u.test(spaceId)) throw decisionFailure(400, "INVALID_SPACE_HEADER");
  const headers = { "X-Rakazo-Space-Id": spaceId };
  const items = new Map<string, WorkDecisionRecord>();
  const seen = new Set<string>();
  for (;;) {
    const page = await request<DecisionPage>(`?${params}`, { signal, headers });
    signal.throwIfAborted();
    if (!page.ok || !Array.isArray(page.items)) throw new WorkApiError("无法读取决策。", 502);
    for (const item of page.items) {
      if (
        (spaces.length && !spaces.includes(item.spaceId)) ||
        (workItemId && item.workItemId !== workItemId) ||
        (threadId &&
          (item.source.threadId !== threadId || !ids?.includes(item.source.messageId))) ||
        (status === "open" && item.status !== "open") ||
        (mine && !item.canAnswer)
      )
        continue;
      items.set(item.decisionId, item);
    }
    if (!page.nextCursor) return [...items.values()];
    if (seen.has(page.nextCursor) || !page.items.length)
      throw new WorkApiError("分页未推进。", 409);
    seen.add(page.nextCursor);
    params.set("cursor", page.nextCursor);
  }
}

export async function answerWorkDecision(
  decision: WorkDecisionRecord,
  answer: DecisionAnswer,
  idempotencyKey = crypto.randomUUID(),
) {
  if (
    !decision.spaceId ||
    /[,\s]/u.test(decision.spaceId) ||
    !decision.canAnswer ||
    decision.status !== "open"
  )
    throw new WorkApiError("无法提交此决策。", 403);
  const body = JSON.stringify(answerBody(decision, answer));
  if (new TextEncoder().encode(body).length > 16384) throw decisionFailure(413, "BODY_TOO_LARGE");
  const result = await request<{ ok: boolean; replayed: boolean; decision: WorkDecisionRecord }>(
    `/${encodeURIComponent(decision.decisionId)}/answer`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-rakazo-space-id": decision.spaceId,
        "Idempotency-Key": idempotencyKey,
      },
      body,
    },
  );
  if (!result.ok) throw new WorkApiError("提交未完成。", 502);
  return result;
}

export function useExternalDetail(record: WorkDecisionRecord) {
  const uid = useQueryUserId();
  const client = useQueryClient();
  const { spaceId, decisionId, version } = record;
  const key = ["torchling", uid, "work-decision-detail", spaceId, decisionId, version];
  const query = useQuery({
    queryKey: key,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: "always",
    initialData: record,
    queryFn: async ({ signal }) => {
      if (!spaceId || /[,\s]/u.test(spaceId)) throw decisionFailure(400, "INVALID_SPACE_HEADER");
      const result = await request<{ ok: boolean; decision: WorkDecisionRecord }>(
        `/${encodeURIComponent(decisionId)}`,
        {
          signal,
          headers: { "X-Rakazo-Space-Id": spaceId },
        },
      );
      const item = result.decision;
      if (
        !result.ok ||
        !item?.externalWriteback ||
        item.spaceId !== spaceId ||
        item.decisionId !== decisionId ||
        item.version < version
      )
        throw decisionFailure(409, "VERSION_CONFLICT");
      return item;
    },
  });
  useLiveRefresh(
    () => client.invalidateQueries({ queryKey: key, exact: true }),
    () => client.removeQueries({ queryKey: key, exact: true }),
    "execution",
  );
  return query;
}

function useDecisions(
  queryKey: QueryKey,
  enabled: boolean,
  read: (signal: AbortSignal) => Promise<WorkDecisionRecord[]>,
) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey,
    enabled,
    refetchOnWindowFocus: "always",
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) => read(signal),
  });
  const filter = { queryKey, exact: true };
  useLiveRefresh(
    () => client.invalidateQueries(filter),
    () => {
      void client.cancelQueries(filter);
      client.setQueryData(queryKey, []);
    },
    "execution",
  );
  return {
    items: !enabled || query.isError ? [] : (query.data ?? []),
    error: query.error,
    reload: query.refetch,
    loading: query.isLoading,
    fetching: query.isFetching,
  };
}

export function useWorkDecisions(filters: Filters, enabled = true) {
  const uid = useQueryUserId();
  const scope = useBoundSpaceId() ?? selectedSpaceId();
  return useDecisions(
    ["torchling", uid, "work-decisions", scope, filters],
    !!uid && enabled,
    (signal) => listWorkDecisions(filters, signal, scope),
  );
}

export function useThreadDecisions(spaceId: string, threadId: string, ids: string[]) {
  const uid = useQueryUserId();
  return useDecisions(
    ["torchling", uid, "work-decisions-thread", spaceId, threadId, ids],
    !!(uid && spaceId && threadId && ids.length),
    async (signal) => {
      const records: WorkDecisionRecord[] = [];
      for (let start = 0; start < ids.length; start += 40) {
        records.push(
          ...(await listWorkDecisions(
            {
              status: "all",
              mine: false,
              spaces: [spaceId],
              threadId,
              ids: ids.slice(start, start + 40),
            },
            signal,
            spaceId,
          )),
        );
      }
      return records;
    },
  );
}
