import { Button } from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Shrink } from "lucide-react";
import { useState } from "react";
import { Notice } from "../../../components/Notice";
import { useQueryUserId } from "../../../lib/query/query";
import { useEventListener } from "../../../lib/use-event-listener";
import type { WindowReading } from "../../../stage-a/intent/WindowDetails";
import { WindowDetails } from "../../../stage-a/intent/WindowDetails";
import { api } from "../../torchling/permissions/client";
import type { CompactionSource } from "./TopicStatus";
import { TopicStatus } from "./TopicStatus";

type Status = WindowReading & {
  model: string;
  totalTokens: number | null;
  compactionSource: CompactionSource | null;
  conversationId: string;
  botId: string;
  channel: string;
  measuredAt: string | null;
  remainingPercent: number;
  activeTurnCount: number;
  compressedSummaryChars: number;
  lastCompactedAt: string | null;
};
type Delta = { before: Status; after: Status; notice?: string };
export function useContextRing(botId: string, conversationId?: string) {
  const uid = useQueryUserId();
  const cache = useQueryClient();
  const [open, setOpen] = useState(false);
  const path = "conversations/" + encodeURIComponent(conversationId ?? "");
  const {
    data: sample,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["composer-context", uid, botId, conversationId],
    enabled: !!conversationId,
    queryFn: ({ signal }) => api<Status>(path + "/context-status", undefined, "GET", signal),
    gcTime: 0,
    retry: false,
  });
  const data =
    !isError && sample?.conversationId === conversationId && sample?.botId === botId
      ? sample
      : undefined;
  const measured = data?.usageSource === "model_usage";
  useEventListener(window as EventTarget, "torchling:context-updated", (event) => {
    const detail = (event as CustomEvent).detail;
    if (conversationId && detail?.conversationId === conversationId && detail.botId === botId)
      void refetch();
  });
  const {
    mutate,
    isPending: busy,
    error,
    data: resultOfThisRun,
  } = useMutation({
    mutationKey: ["compact", uid, botId, conversationId],
    mutationFn: async () => {
      const result = await api<Delta>(path + "/compact", {});

      if (
        result.notice ||
        result.after.compactionSource !== "manual" ||
        result.after.conversationId !== conversationId
      )
        return result;
      await cache.invalidateQueries({
        predicate: (q) => {
          const [prefix, section, actor, bot, path] = q.queryKey;
          if (
            prefix !== "torchling" ||
            section !== "insights" ||
            actor !== uid ||
            bot !== botId ||
            typeof path !== "string" ||
            !path.includes("/context?")
          )
            return false;
          const params = new URLSearchParams(path.split("?")[1]);
          return result.after.channel === "service"
            ? params.get("service") === "1"
            : (params.get("thread") ?? params.get("assignment")) === conversationId;
        },
      });
      window.dispatchEvent(
        new CustomEvent("torchling:context-updated", { detail: { conversationId, botId } }),
      );
      return result;
    },
  });
  function compact() {
    if (!conversationId || busy) return;
    setOpen(true);
    mutate();
  }
  const delta =
    resultOfThisRun?.after.conversationId === conversationId ? resultOfThisRun : undefined;
  const percent = data?.remainingPercent ?? 0;
  const title = data
    ? (measured ? "上下文余量 " : "估算余量 ") + percent + "%"
    : "上下文余量暂不可用";
  const ring = (
    <div className="relative flex shrink-0">
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        className="rounded-full"
        aria-label={title}
        title={title}
        aria-expanded={open}
        onClick={() => {
          if (!open && conversationId) void refetch();
          setOpen(!open);
        }}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className={
            "size-5 " +
            (!data
              ? "text-muted-foreground"
              : percent < 12
                ? "text-destructive"
                : percent < 30
                  ? "text-warning"
                  : "text-tone-jade")
          }
        >
          <circle
            cx="12"
            cy="12"
            r="9"
            strokeWidth="3"
            fill="none"
            stroke="currentColor"
            opacity=".18"
          />
          <circle
            cx="12"
            cy="12"
            r="9"
            strokeWidth="3"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            pathLength="100"
            strokeDasharray={percent + " 100"}
            transform="rotate(-90 12 12)"
          />
        </svg>
      </Button>
      {open && (
        <section
          aria-label="会话上下文"
          className="absolute -right-8 bottom-full z-50 mb-4 max-h-[min(65dvh,32rem)] overflow-y-auto w-72 max-w-[min(80vw,calc(100vw-7rem))] space-y-3 rounded-2xl border bg-popover p-4 text-body-sm text-popover-foreground shadow-lg"
        >
          <div className="flex items-center justify-between">
            <strong>上下文余量</strong>
            <strong className="tabular-nums">{data ? percent + "%" : "暂不可用"}</strong>
          </div>
          {data ? (
            <>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-tone-jade"
                  style={{ width: percent + "%" }}
                />
              </div>
              <div className="space-y-1 text-muted-foreground">
                <WindowDetails data={data} />
                {measured && (
                  <p>
                    {data.model} <span className="ml-2">上轮总用量（含输出）</span>{" "}
                    {data.totalTokens?.toLocaleString()} Token
                  </p>
                )}
                {data.compactionSource && (
                  <TopicStatus state="compressed" source={data.compactionSource} />
                )}
                <p>
                  {data.activeTurnCount} 轮{" "}
                  {data.compressedSummaryChars
                    ? "滚动摘要 " + data.compressedSummaryChars + " 字"
                    : "尚无压缩摘要"}
                </p>
                {data.lastCompactedAt && (
                  <p>上次压缩 {new Date(data.lastCompactedAt).toLocaleString()}</p>
                )}
              </div>
            </>
          ) : (
            <p>
              {isError
                ? "无法读取会话容量"
                : conversationId
                  ? "正在读取…"
                  : "发送首条消息后显示用量"}
            </p>
          )}
          {delta && data && (
            <p role="status">
              {delta.notice ??
                (measured
                  ? "摘要已生效，显示最新一轮实测用量。"
                  : "摘要已保存，下一轮回复后更新实测余量。")}
            </p>
          )}
          {error && <Notice tone="error">{error.message}</Notice>}
          <Button
            type="button"
            className="w-full"
            size="sm"
            disabled={!data || busy}
            onClick={() => void compact()}
          >
            <Shrink size={14} />
            {busy ? "正在生成摘要…" : "立即主动压缩上下文"}
          </Button>
        </section>
      )}
    </div>
  );
  return {
    ring,
    preview: () => {
      setOpen(true);
      if (conversationId) void refetch();
    },
    close: () => setOpen(false),
    refresh: () => {
      if (conversationId) void refetch();
    },
  };
}
