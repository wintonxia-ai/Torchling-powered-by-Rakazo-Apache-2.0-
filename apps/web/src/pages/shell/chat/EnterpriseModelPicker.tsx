import { toast } from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { TorchlingMark } from "../../../components/models/TorchlingMark";
import type { RouterModel } from "../../../lib/models/torchling-router";
import { useQueryUserId } from "../../../lib/query/query";
import { selectedSpaceId, withSpaceHeaders } from "../../../lib/query/rpc";
import { useBoundSpaceId } from "../../../lib/query/space-rpc";
import { ChatModelPicker } from "./chat-model-picker";

type Catalog = {
  models: (RouterModel & { position: number })[];
  selected: string | null;
};
const path = "/api/v1/torchling/workspaces";
const automatic = "torchling:router";

export function EnterpriseModelPicker({ bot, publicChat = false }: { bot: string; publicChat?: boolean }) {
  const bound = useBoundSpaceId();
  // A public chat uses the caller's home, never the public Bot's storage space.
  const target = publicChat ? null : bound === undefined ? selectedSpaceId() : bound;
  return <ScopedPicker key={JSON.stringify([bot, target])} bot={bot} target={target} />;
}

function ScopedPicker({ bot, target }: { bot: string; target: string | null }) {
  const user = useQueryUserId(),
    client = useQueryClient();
  const key = ["enterprise-chat-model", user, bot, target];
  const [open, setOpen] = useState(false);
  const list = useQuery({
    queryKey: key,
    refetchOnMount: "always",
    queryFn: async ({ signal }): Promise<Catalog> => {
      const r = await fetch(path + "?view=models&bot=" + encodeURIComponent(bot), {
        cache: "no-store",
        headers: withSpaceHeaders(undefined, target),
        signal,
      });
      if (!r.ok) throw Error("无法读取企业模型");
      return r.json();
    },
  });
  const models = list.data?.models ?? [];
  const selected = models.find((m) => m.id === list.data?.selected);
  const unavailable = !!list.data?.selected && !selected;
  const save = useMutation({
    mutationFn: async (connection: string | null): Promise<Catalog> => {
      const r = await fetch(path, {
        method: "POST",
        headers: withSpaceHeaders({ "content-type": "application/json" }, target),
        body: JSON.stringify({ action: "chatModel", bot, connection }),
      });
      if (!r.ok) throw Error("模型列表已变更，请重新选择");
      return r.json();
    },
    onSuccess: async (data) => {
      await client.cancelQueries({ queryKey: key, exact: true });
      client.setQueryData(key, data);
    },
    onError: (e: Error) => {
      toast.error(e.message);
      void list.refetch();
    },
  });
  return (
    <ChatModelPicker
      compact
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void list.refetch();
      }}
      value={list.data?.selected ?? automatic}
      selectedLabel={
        list.isError ? "模型暂不可用" : unavailable ? "请重新选择模型" :
          selected?.label || selected?.modelId || "智能路由"
      }
      disabled={!list.data || save.isPending}
      hint={selected ? "手动答复，已绕过智能路由" : "默认智能路由，手动选择模型可绕过路由"}
      choiceIcon={(choice, className) =>
        choice.key === automatic ? <TorchlingMark className={className} /> : undefined
      }
      choices={[
        { key: automatic, label: "智能路由", providerLabel: "平台默认" },
        ...models.map((m) => ({
          key: m.id,
          label: m.label || m.modelId,
          providerLabel: m.position === 0 ? "主模型" : "备用模型",
          modelId: m.modelId,
        })),
      ]}
      onChange={(key) => save.mutate(key === automatic ? null : key)}
    />
  );
}
