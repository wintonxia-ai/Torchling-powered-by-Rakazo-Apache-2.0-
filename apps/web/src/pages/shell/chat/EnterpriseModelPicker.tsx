import { toast } from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { TorchlingMark } from "../../../components/models/TorchlingMark";
import {
  accountModelLabel,
  callRouter,
  enableModelDescription,
  type RouterModel,
  type AccountModel,
} from "../../../lib/models/torchling-router";
import { useQueryUserId } from "../../../lib/query/query";
import { selectedSpaceId, withSpaceHeaders } from "../../../lib/query/rpc";
import { useBoundSpaceId } from "../../../lib/query/space-rpc";
import { ChatModelPicker } from "./chat-model-picker";

type Catalog = {
  models: RouterModel[];
  selected: string | null;
  modelAdminSpace?: string | null;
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
  const [pending, setPending] = useState<AccountModel | null>(null);
  const list = useQuery({
    queryKey: key,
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
  const space = list.data?.modelAdminSpace;
  const settingsKey = ["torchling-router", user, space];
  const settings = useQuery({
    queryKey: settingsKey,
    queryFn: () => callRouter(space!),
    enabled: !!space && open,
    retry: false,
  });
  const models = list.data?.models ?? [];
  const candidates = space
    ? (settings.data?.candidates ?? []).filter((c) => !models.some((m) => m.id === c.id))
    : [];
  const selected = models.find((m) => m.id === list.data?.selected);

  const save = useMutation({
    mutationFn: async ({
      connection,
      enable,
    }: {
      connection: string | null;
      enable?: boolean;
    }): Promise<Catalog> => {
      if (enable && connection && space) {
        const result = await callRouter(space, { action: "enableModel", model: connection });
        client.setQueryData(settingsKey, result);
        void client.invalidateQueries({ queryKey: ["enterprise-chat-model", user] });
      }
      const r = await fetch(path, {
        method: "POST",
        headers: withSpaceHeaders({ "content-type": "application/json" }, target),
        body: JSON.stringify({ action: "chatModel", bot, connection }),
      });
      if (!r.ok)
        throw Error(enable ? "模型已启用，本对话切换失败，请重新选择" : "切换未完成，请重新选择");
      return r.json();
    },
    onSuccess: async (data) => {
      await client.cancelQueries({ queryKey: key, exact: true });
      client.setQueryData(key, data);
    },
    onSettled: () => setPending(null),
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <>
      <ChatModelPicker
        compact
        open={open}
        onOpenChange={setOpen}
        value={selected?.id ?? automatic}
        selectedLabel={
          list.isError
            ? "模型暂不可用"
            : selected?.label || selected?.modelId || "Torchling 路由模型"
        }
        disabled={!list.data || save.isPending}
        hint="选择本对话的答复模型"
        choiceIcon={(choice, className) =>
          choice.key === automatic ? <TorchlingMark className={className} /> : undefined
        }
        choices={[
          { key: automatic, label: "Torchling 路由模型", providerLabel: "平台默认" },
          ...models.map((m) => ({
            key: m.id,
            label: m.label || m.modelId,
            providerLabel: "企业模型",
            modelId: m.modelId,
            provider: m.provider,
          })),
          ...candidates.map((m) => ({
            key: "account:" + m.id,
            label: accountModelLabel(m, candidates),
            providerLabel: "我的连接 · 待启用",
            modelId: m.modelId,
            provider: m.provider,
          })),
        ]}
        onChange={(key) => {
          const candidate = candidates.find((m) => key === "account:" + m.id);
          if (candidate) setPending(candidate);
          else save.mutate({ connection: key === automatic ? null : key });
        }}
      />
      {pending && (
        <ConfirmDialog
          title={"启用 " + pending.label + " 为企业模型？"}
          description={enableModelDescription}
          variant="default"
          confirmLabel="启用并用于本对话"
          busy={save.isPending}
          onCancel={() => setPending(null)}
          onConfirm={() => save.mutate({ connection: pending.id, enable: true })}
        />
      )}
    </>
  );
}
