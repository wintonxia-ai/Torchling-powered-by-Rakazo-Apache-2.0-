import type { Bot, ThreadMessage, ThreadSnapshot } from "@rakazo/contracts";
import { skipToken, useQuery } from "@tanstack/react-query";
import { isPendingSendMessage } from "../../../lib/composer/pending-send";
import { queryClient } from "../../../lib/query/query";

type Target = Pick<Bot, "spaceId" | "id" | "threadId">;
type Phase = "待确认" | "发送中" | "同步中" | "发送失败" | "同步失败" | "已取消";
type Delivery = { nonce: string; phase: Phase; seq?: number };

function deliveryKey(uid: string, bot: Target) {
  return ["torchling", "thread-delivery", uid, bot.spaceId, bot.id, bot.threadId] as const;
}

// Keep receipts separate from the transcript. A late refresh cannot settle a newer send.
export function trackDelivery(uid: string, bot: Target, nonce: string) {
  const key = deliveryKey(uid, bot);
  queryClient.setQueryData<Delivery>(key, { nonce, phase: "待确认" });
  return (phase: Phase | null, seq?: number) =>
    queryClient.setQueryData<Delivery | null>(key, (current) =>
      current?.nonce === nonce ? (phase ? { nonce, phase, seq } : null) : current,
    );
}

export function includesReceipt(bot: Target, snapshot: ThreadSnapshot, seq: number) {
  return (
    !snapshot.groupId &&
    (!snapshot.botId || snapshot.botId === bot.id) &&
    snapshot.threadId === bot.threadId &&
    snapshot.messages.some(
      (m) =>
        m.threadId === bot.threadId &&
        m.role === "user" &&
        m.seq === seq &&
        !isPendingSendMessage(m),
    )
  );
}

export function messageCount(messages: ThreadMessage[], state?: Delivery) {
  const stored = messages.filter((m) => !m.id || !isPendingSendMessage(m));
  if (
    !state ||
    (state.seq !== undefined && stored.some((m) => m.seq === state.seq && m.role === "user"))
  )
    return String(stored.length);
  return stored.length ? `${stored.length} · ${state.phase}` : state.phase;
}

export function useMessageCount(
  uid: string,
  bot: Target,
  messages: ThreadMessage[],
  enabled: boolean,
) {
  const { data } = useQuery<Delivery>(
    { queryKey: deliveryKey(uid, bot), queryFn: skipToken },
    queryClient,
  );
  return messageCount(messages, enabled ? data : undefined);
}
