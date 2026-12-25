import { toast } from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { TorchlingMark } from "../../../components/models/TorchlingMark";
import type { ReplyCatalog as Catalog } from "../../../lib/models/reply-model";
import { workspacePath as path, replyCatalog } from "../../../lib/models/reply-model";
import { useQueryUserId } from "../../../lib/query/query";
import { selectedSpaceId, withSpaceHeaders } from "../../../lib/query/rpc";
import { useBoundSpaceId } from "../../../lib/query/space-rpc";
import { ChatModelPicker } from "./chat-model-picker";

const automatic = "torchling:router";

export function EnterpriseModelPicker({
  bot,
  publicChat = false,
  projectId,
  disabled,
}: {
  bot: string;
  publicChat?: boolean;
  projectId?: string;
  disabled?: boolean;
}) {
  const bound = useBoundSpaceId();
  if (publicChat || projectId) return null;
  // A public chat uses the caller's home, never the public Bot's storage space.
  const target = bound === undefined ? selectedSpaceId() : bound;
  return (
    <ScopedPicker
      key={JSON.stringify([bot, target])}
      bot={bot}
      target={target}
      disabled={disabled}
    />
  );
}

function ScopedPicker({
  bot,
  target,
  disabled,
}: {
  bot: string;
  target: string | null;
  disabled?: boolean;
}) {
  const user = useQueryUserId(),
    client = useQueryClient();
  const catalog = replyCatalog(user, bot, target);
  const key = catalog.queryKey;
  const [open, setOpen] = useState(false);
  const list = useQuery({ ...catalog, enabled: !!user, retry: false });
  const models = list.data?.models ?? [];
  const selected = models.find((m) => m.id === list.data?.selected);
  const unavailable = !!list.data?.selected && !selected;
  const save = useMutation({
    mutationKey: ["save-bot-model", bot],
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
      void client.invalidateQueries({
        queryKey: ["enterprise-chat-model", user, bot],
        refetchType: "inactive",
      });
    },
    onError: (e: Error) => {
      toast.error(e.message);
      void list.refetch();
    },
  });
  if (list.data?.editable === false) return null;
  const empty = !list.isError && !!list.data && !models.length;
  const reason = empty
    ? "暂无可选模型，需企业管理员配置"
    : list.isError
      ? "模型暂不可用"
      : undefined;
  return (
    <div
      data-testid="bot-model"
      title={reason ?? selected?.label ?? "自动路由 / 默认继承"}
      className="flex max-w-40 items-center rounded-full bg-muted ring-1 ring-inset ring-border @max-[25rem]/reply:max-w-[4.25rem] @max-[25rem]/reply:[&_button]:gap-0.5 @max-[25rem]/reply:[&_button]:px-0.5 @max-[25rem]/reply:[&_button>svg:last-child]:size-2.5 @max-[25rem]/reply:[&_button]:text-caption @max-[25rem]/reply:[&_button>*:first-child]:hidden"
    >
      {reason && (
        <span
          role="status"
          className="absolute bottom-full start-1/2 mb-1 w-max max-w-full -translate-x-1/2 rounded-md border bg-popover px-2 py-1 text-caption text-muted-foreground"
        >
          {reason}
        </span>
      )}
      <ChatModelPicker
        compact
        open={open && !reason && !!list.data}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) void list.refetch();
        }}
        value={list.data?.selected ?? automatic}
        selectedLabel={
          empty
            ? "暂无模型"
            : list.isError
              ? "不可用"
              : unavailable
                ? "请重新选择模型"
                : selected?.label || selected?.modelId || "自动路由"
        }
        disabled={disabled || !!reason || !list.data || save.isPending}
        hint={selected ? "手动答复，已绕过智能路由" : "默认智能路由，手动选择模型可绕过路由"}
        choiceIcon={(choice, className) =>
          choice.key === automatic ? <TorchlingMark className={className} /> : undefined
        }
        choices={[
          { key: automatic, label: "自动路由", providerLabel: "默认继承" },
          ...models.map((m) => ({
            key: m.id,
            label: m.label || m.modelId,
            providerLabel: m.position === 0 ? "主模型" : "备用模型",
            modelId: m.modelId,
          })),
        ]}
        onChange={(key) => {
          const next = key === automatic ? null : key;
          if (!reason && !disabled && !save.isPending && list.data && next !== list.data.selected)
            save.mutate(next);
        }}
      />
    </div>
  );
}
