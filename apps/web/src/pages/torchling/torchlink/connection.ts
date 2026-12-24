import { useQuery } from "@tanstack/react-query";
import { useQueryUserId } from "../../../lib/query/query";

export const apiBaseUrl = "/api/v1/torchlink";
export function useConnection(uid: string, spaceId?: string, enabled = true) {
  return useQuery({
    queryKey: ["torchling", uid, "torchlink", spaceId, "status"],
    enabled,
    retry: false,
    // Keep the last successful probe so a Keep-Alive remount does not flash loading.
    gcTime: 300_000,
    staleTime: 15_000,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/v1/torchling/torchlink/status", {
        credentials: "same-origin",
        cache: "no-store",
        signal,
        headers: spaceHeaders(spaceId),
      });
      if (response.status === 401 || response.status === 403)
        throw Object.assign(new Error("邮箱访问已失效"), { status: response.status });
      if (response.status === 404 || response.status === 501) return null;
      if (!response.ok) throw new Error("无法读取连接状态");
      const status: unknown = await response.json();
      if (
        !status ||
        typeof status !== "object" ||
        !("configured" in status) ||
        typeof status.configured !== "boolean"
      )
        throw new Error("无法读取连接状态");
      return status.configured;
    },
  });
}
function spaceHeaders(spaceId?: string): HeadersInit {
  return spaceId ? { "x-rakazo-space-id": spaceId } : {};
}
export function adapterOptions(spaceId?: string, scope?: AbortSignal) {
  return {
    baseUrl: apiBaseUrl,
    fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      if (spaceId) headers.set("x-rakazo-space-id", spaceId);
      // A route change can stop outstanding reads without interrupting a submitted write.
      const readScope = !init?.method || init.method === "GET" ? scope : undefined;
      const signal =
        readScope && init?.signal
          ? AbortSignal.any([readScope, init.signal])
          : (readScope ?? init?.signal);
      return fetch(input, { ...init, headers, signal });
    },
  };
}

type BotBinding = {
  configured: boolean;
  canManage: boolean;
  syncState:
    | "pending_provision"
    | "pending_approval"
    | "dead_letter"
    | "active"
    | "revoking"
    | "revoked"
    | null;
  status: string | null;
  errorCode: string | null;
  hasCertificate: boolean;
  version: number | null;
};
const mailboxPath = (botId: string) =>
  "/api/v1/torchling/torchlink/bots/" + encodeURIComponent(botId);
export function syncing(binding: BotBinding) {
  return (
    binding.syncState !== "dead_letter" &&
    (binding.status === "pending" || binding.status === "in_flight")
  );
}
export function useBotBinding(spaceId: string, botId: string) {
  const uid = useQueryUserId();
  return useQuery({
    queryKey: ["torchling", uid, "torchlink", spaceId, "binding", botId],
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }): Promise<BotBinding> => {
      const response = await fetch(mailboxPath(botId) + "/binding", {
        signal,
        cache: "no-store",
        credentials: "same-origin",
        headers: spaceHeaders(spaceId),
      });
      if (!response.ok) throw new Error("无法读取邮箱状态");
      return response.json();
    },
    refetchInterval: (query) => {
      const data = query.state.data;
      return data?.configured && data.canManage && syncing(data) ? 3000 : false;
    },
  });
}
export async function provisionBotMailbox(spaceId: string, botId: string) {
  const response = await fetch(mailboxPath(botId) + "/provision", {
    method: "POST",
    credentials: "same-origin",
    headers: { ...spaceHeaders(spaceId), "Content-Type": "application/json" },
    body: "{}",
  });
  if (!response.ok) throw new Error("邮箱同步失败，请重试");
}
