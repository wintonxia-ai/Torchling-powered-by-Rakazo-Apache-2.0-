import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useQueryUserId } from "../../../lib/query/query";
import { recheckSessionOnUnauthorized } from "../../../lib/query/rpc";
import { useLiveRefresh } from "../../../stage-a/live/transport";

export type Policy = {
  mode: string;
  ask: string[];
  never: string[];
  connectors: string[];
  revision: number;
};
export type Terminal = Omit<Policy, "connectors"> & {
  binding: string;
  host: string;
  target: string;
  pending: {
    attempt: string;
    workId: string;
    title: string;
    objective: string;
    revision: number;
    expiresAt: string;
  }[];
  recent?: { decision: "approved" | "rejected"; workId: string; attempt: string } | null;
};
export type OrgSettings = {
  kind: "shared";
  spaceId: string;
  companyName: string;
  canManage: boolean;
  devices: string[];
  connectors: string[];
  policy: Policy;
};
export type Catalog = {
  kind: string;
  spaceId: string;
  threadId?: string;
  conversationId?: string;
  canEdit: boolean;
  connectors: string[];
  policy: Policy;
  terminal: Terminal | null;
  mentions: { id: string; name: string; kind: string }[];
  skills: { id: string; version: string; name: string; key: string; description?: string }[];
};
export const modeName: Record<string, string> = {
  ask_first: "帮我批准",
  auto_review: "自动审核",
  inherit_auto_review: "自动审核",
  terminal_run_all: "全部运行",
  run_all: "全部运行",
};
export async function api<T>(
  path: string,
  data?: unknown,
  method = data ? "POST" : "GET",
  signal?: AbortSignal,
  spaceId?: string,
): Promise<T> {
  const res = await fetch(`/api/v1/torchling/${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(spaceId ? { "x-rakazo-space-id": spaceId } : {}),
    },
    cache: "no-store",
    mode: "same-origin",
    redirect: "error",
    body: data ? JSON.stringify(data) : undefined,
    signal,
  });
  if (res.status === 401) recheckSessionOnUnauthorized(401);
  const result = await res.json();
  if (!res.ok) throw Error(result.error || "请求失败，请刷新后重试");
  return result;
}
export function usePolicy<T extends Catalog | OrgSettings = Catalog>(path: string, enabled = true) {
  const uid = useQueryUserId();
  const cache = useQueryClient();
  const key = ["composer-v4", uid, path];
  useLiveRefresh(
    () => query.isEnabled && query.refetch({ cancelRefetch: false }),
    undefined,
    "execution",
  );
  const query = useQuery({
    queryKey: key,
    enabled: !!uid && enabled,
    queryFn: ({ signal }) => api<T>(path, undefined, "GET", signal),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: "always",
  });
  const mutation = useMutation({
    mutationFn: (value: object) => api(path, value, "PUT"),
    onSuccess: () => cache.invalidateQueries({ queryKey: ["composer-v4", uid] }),
    onError: () => void query.refetch(),
  });
  return {
    query,
    save: mutation.mutate,
    saving: mutation.isPending,
    error: mutation.error?.message,
  };
}
