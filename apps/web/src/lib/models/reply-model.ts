import { useQuery } from "@tanstack/react-query";
import { useQueryUserId } from "../query/query";
import { withSpaceHeaders } from "../query/rpc";
import type { RouterModel } from "./torchling-router";

export type ReplyCatalog = {
  models: (RouterModel & { position: number })[];
  selected: string | null;
  editable?: boolean;
  inheritedReason?: string | null;
  visionBridgeAvailable?: boolean;
  canSendImages?: boolean;
};
export const workspacePath = "/api/v1/torchling/workspaces";

export function replyCatalog(user: string | null, bot: string, target: string | null) {
  return {
    queryKey: ["enterprise-chat-model", user, bot, target],
    refetchOnMount: "always" as const,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<ReplyCatalog> => {
      const r = await fetch(workspacePath + "?view=models&bot=" + encodeURIComponent(bot), {
        cache: "no-store",
        headers: withSpaceHeaders(undefined, target),
        signal,
      });
      if (!r.ok) throw Error("无法读取企业模型");
      return r.json();
    },
  };
}

export function modelProfile(catalog: ReplyCatalog | undefined, explicit?: string | null) {
  if (catalog?.selected) {
    const choice = catalog.models.find((m) => m.id === catalog.selected);
    return { label: choice?.modelId || choice?.label || "已选模型不可用", routing: "已指定" };
  }
  if (explicit?.trim()) return { label: explicit, routing: "已指定" };
  const first = catalog?.models.find((m) => m.position === 0);
  const name = first?.modelId || first?.label;
  return {
    label: name ? "默认继承（" + name + "）" : catalog ? "平台未配置默认模型" : "默认模型暂不可用",
    routing: "自动",
  };
}

export function useReplyProfile(
  bot: string,
  target: string | null,
  explicit?: string | null,
  allowed = true,
) {
  const user = useQueryUserId();
  const enabled = !!user && allowed && !!bot;
  const list = useQuery({ ...replyCatalog(user, bot, target), enabled, retry: false });
  if (enabled && list.isPending && !explicit) return { label: "正在读取模型…", routing: "加载中" };
  return modelProfile(enabled && !list.isError ? list.data : undefined, explicit);
}
