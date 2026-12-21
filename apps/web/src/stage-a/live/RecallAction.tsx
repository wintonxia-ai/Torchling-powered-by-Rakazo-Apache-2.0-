import type { RecallAndStopState } from "@rakazo/contracts/stage-a/dto";
import { RecallAndStopStateSchema } from "@rakazo/contracts/stage-a/dto";
import { Button } from "@rakazo/ui-web";
import { useEffect, useRef, useState } from "react";
import { FailureNotice } from "./FailureNotice";
import { announce, currentGrant, useLiveRefresh } from "./transport";
export type Origin = {
  conversationId: string;
  messageId: string;
  turnId: string;
  expectedRevision: string;
};
export function Outcome({ state: s }: { state: RecallAndStopState }) {
  if (s.state === "active") return null;
  if (s.state === "queuedCancelled") return <p role="status">已撤回，任务没有启动。</p>;
  const receipts = s.receipts ?? [];
  return (
    <div className="space-y-1 text-body-sm" role="status">
      <strong>
        {s.state === "stopping"
          ? "正在停止"
          : s.state === "stopped"
            ? "已停止"
            : s.state === "reconciling"
              ? "还没确认是否停止，已暂停后续操作。"
              : "irreversible" in s && s.irreversible
                ? "操作已完成，无法撤回。"
                : "任务已完成，已保留结果。"}
      </strong>
      {receipts.length > 0 && (
        <details>
          <summary>已完成 {receipts.length} 项，查看回执</summary>
          {receipts.map((r) => (
            <p key={r.id}>
              {r.id.startsWith("mail:") ? "邮件已送达，无法撤回。" : "已保留提交结果。"} 回执 {r.id}
            </p>
          ))}
        </details>
      )}
      {"stoppedBranches" in s && !!s.stoppedBranches?.length && (
        <p>已停止 {s.stoppedBranches.length} 个分支</p>
      )}
      {"pendingRuns" in s && !!s.pendingRuns?.length && (
        <p>另有 {s.pendingRuns.length} 个分支待核对</p>
      )}
    </div>
  );
}
export type PersistedRecall = {
  requestId: string;
  expectedRevision: string;
  dispositionId: string;
  state: string;
};
export function RecallAction({
  origin,
  edit,
  persisted,
}: {
  origin: Origin;
  edit?: () => Promise<void>;
  persisted?: PersistedRecall;
}) {
  const [requestId] = useState(() => persisted?.requestId ?? crypto.randomUUID());
  const [attempted, mark] = useState(!!persisted);
  const [state, set] = useState<RecallAndStopState>({ state: "active" });
  const [busy, wait] = useState(false),
    [error, fail] = useState(false);
  const { messageId, ...body } = origin;
  const sending = useRef(false);
  const deferredRefresh = useRef(false);
  const restore = useRef<() => void>(() => {});
  restore.current = () => {
    if (persisted) void run(true);
  };
  useEffect(() => {
    restore.current();
  }, [persisted]);
  useLiveRefresh(
    () => {
      if (sending.current) deferredRefresh.current = true;
      else if (state.state === "stopping" || state.state === "reconciling") void run(true);
    },
    () => {
      set({ state: "active" });
      fail(false);
      wait(false);
    },
  );
  async function run(lookup: boolean) {
    if (sending.current) return;
    sending.current = true;
    mark(true);
    const signal = currentGrant();
    wait(true);
    fail(false);
    try {
      const r = await fetch(
        "/api/v1/torchling/stage-a/messages/" +
          encodeURIComponent(messageId) +
          (lookup ? "/recall/status" : "/recall"),
        {
          credentials: "same-origin",
          redirect: "error",
          method: "POST",
          signal,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...body, requestId }),
        },
      );
      if (r.status === 403 || r.status === 401) {
        announce("revoked");
        return;
      }
      if (!r.ok) throw Error();
      const result = RecallAndStopStateSchema.parse(await r.json());
      if (
        result.state === "active" ||
        (persisted && result.dispositionId !== persisted.dispositionId)
      )
        throw Error();
      if (!signal.aborted) set(result);
      if (result.state !== "reconciling" && result.state !== "stopping")
        deferredRefresh.current = false;
    } catch {
      if (!signal.aborted) fail(true);
    } finally {
      sending.current = false;
      if (!signal.aborted) wait(false);
      if (deferredRefresh.current && !signal.aborted) {
        deferredRefresh.current = false;
        void run(true);
      }
    }
  }
  return (
    <div className="text-body-sm">
      <Outcome state={state} />
      {error && <FailureNotice reason="unknown" />}
      {(state.state === "active" ||
        state.state === "stopping" ||
        state.state === "reconciling") && (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(attempted)}>
          {!attempted ? "撤回并停止" : "查看状态"}
        </Button>
      )}
      {(state.state === "queuedCancelled" ||
        (state.state === "stopped" && state.locksReleased && state.exitProof.length > 0)) &&
        edit && (
          <Button variant="ghost" size="sm" onClick={() => void edit().catch(() => fail(true))}>
            重新编辑
          </Button>
        )}
    </div>
  );
}
