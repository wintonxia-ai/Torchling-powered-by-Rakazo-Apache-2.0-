import { useTimeout } from "@rakazo/chat-ui/hooks";
import { TOOL_REPLY_FAILURE } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import { useRef, useState } from "react";
import { Notice } from "../../../components/Notice";
import type { DirectRunReceipt } from "../../../lib/query/thread-events";

export const RUN_RECEIPT_STALL_TIMEOUT_MS = 30_000;

export function RunReceipt({
  receipt,
  pendingAccepted,
  onRefresh,
  onRetry,
  onStop,
}: {
  receipt?: DirectRunReceipt;
  pendingAccepted?: boolean;
  onRefresh: () => Promise<void>;
  onRetry?: (runId: string) => void;
  onStop?: () => void | Promise<void>;
}) {
  const failed = receipt?.status === "failed";
  const progress = JSON.stringify([
    receipt?.key,
    receipt?.status,
    receipt?.progress,
    pendingAccepted,
  ]);
  const [stalledAt, setStalledAt] = useState<string>();
  useTimeout(
    () => setStalledAt(progress),
    failed || pendingAccepted === false ? null : RUN_RECEIPT_STALL_TIMEOUT_MS,
    progress,
  );
  const stalled = stalledAt === progress;
  const checking = useRef(false);
  const [check, setCheck] = useState<"loading" | "failed" | "idle">("idle");
  const stopping = useRef(false);
  const [stoppingNow, setStoppingNow] = useState(false);
  const [stopFailedAt, setStopFailedAt] = useState<string>();
  async function refresh() {
    if (checking.current) return;
    checking.current = true;
    setCheck("loading");
    try {
      await onRefresh();
      setCheck("idle");
    } catch {
      setCheck("failed");
    } finally {
      checking.current = false;
    }
  }
  async function stop() {
    if (!onStop || stopping.current) return;
    stopping.current = true;
    setStoppingNow(true);
    setStopFailedAt(undefined);
    try {
      await onStop();
    } catch {
      setStopFailedAt(progress);
    } finally {
      stopping.current = false;
      setStoppingNow(false);
    }
  }
  const message =
    pendingAccepted === false
      ? "发送中"
      : pendingAccepted
        ? "已发送，等待处理"
        : receipt?.status === "queued"
          ? "排队中"
          : "正在生成";
  return (
    <div className="mt-1 flex flex-wrap items-center justify-end gap-2 text-body-sm text-muted-foreground">
      {failed ? (
        <Notice tone="warning">
          {receipt.tool
            ? `${TOOL_REPLY_FAILURE}为避免重复执行工具，请先检查状态。`
            : receipt.retryable
              ? "本次回复未完成，模型服务暂时不可用。"
              : "本次回复未完成，请检查状态。若问题持续，请联系企业管理员。"}
        </Notice>
      ) : (
        <span role="status">{stalled ? "仍在等待 ·" : message}</span>
      )}
      {check === "failed" && <span role="status">暂时无法读取状态，请稍后再试。</span>}
      {stopFailedAt === progress && <span role="status">暂时无法停止，请检查状态或稍后再试。</span>}
      {(failed || stalled) && (
        <Button size="sm" variant="ghost" disabled={check === "loading"} onClick={refresh}>
          {check === "loading" ? "检查中…" : "检查状态"}
        </Button>
      )}
      {!failed && stalled && onStop && (
        <Button size="sm" variant="outline" disabled={stoppingNow} onClick={stop}>
          {stoppingNow ? "停止中…" : "停止当前生成"}
        </Button>
      )}
      {failed && receipt.retryable && !receipt.tool && onRetry && (
        <Button size="sm" variant="outline" onClick={() => onRetry(receipt.runId)}>
          重新生成
        </Button>
      )}
    </div>
  );
}
