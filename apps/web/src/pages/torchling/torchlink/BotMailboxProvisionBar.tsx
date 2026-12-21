import { Button } from "@rakazo/ui-web";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { provisionBotMailbox, syncing, useBotBinding } from "./connection";

export function BotMailboxProvisionBar({
  spaceId,
  botId,
  onSynced,
}: {
  spaceId: string;
  botId: string;
  onSynced: () => void;
}) {
  const binding = useBotBinding(spaceId, botId);
  const submit = useMutation({
    mutationFn: () => provisionBotMailbox(spaceId, botId),
    retry: false,
    onSettled: async () => {
      await binding.refetch();
    },
  });
  const data = binding.data;
  const pending = useRef(false);
  useEffect(() => {
    if (!data?.configured || !data.canManage) return;
    if (submit.isPending || syncing(data)) pending.current = true;
    else if (pending.current) {
      pending.current = false;
      if (data.syncState === "active" || data.syncState === "revoked") onSynced();
    }
  }, [data, submit.isPending, onSynced]);
  if (!data?.configured || !data.canManage) return null;
  if (submit.isPending || syncing(data))
    return (
      <p role="status" className="py-2 text-body-sm text-muted-foreground">
        正在同步对外邮箱…
      </p>
    );
  const retry =
    data.syncState === "dead_letter" ||
    (data.syncState === "revoking" && data.status === "dead_letter");
  const label = retry
    ? "重试同步"
    : data.syncState === "pending_approval"
      ? "审批并激活邮箱"
      : data.syncState === null
        ? "开通对外邮箱"
        : data.syncState === "active" && !data.hasCertificate
          ? "补发邮箱证书"
          : data.syncState === "pending_provision"
            ? "重试同步"
            : null;
  if (!label) return null;
  const message = submit.isError
    ? "邮箱同步失败，请重试"
    : retry
      ? data.errorCode === "CHANNELS_PENDING"
        ? "撤权待确认"
        : data.errorCode === "UPSTREAM_UNAVAILABLE"
          ? "服务暂不可用"
          : "同步未完成"
      : null;
  return (
    <div className="flex items-center gap-2 py-2">
      <Button size="sm" onClick={() => submit.mutate()}>
        {label}
      </Button>
      {message && (
        <span role="status" className="text-body-sm text-muted-foreground">
          {message}
        </span>
      )}
    </div>
  );
}
