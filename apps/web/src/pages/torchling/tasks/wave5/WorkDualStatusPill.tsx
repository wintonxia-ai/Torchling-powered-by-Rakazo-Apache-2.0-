import type { Execution, WorkProjection, WorkState } from "../types";
export const businessLabels = {
  open: "进行中",
  pending_review: "待验收",
  returned: "已退回",
  approved: "已通过",
};
const delivery = { ...businessLabels, open: "尚未提交" };
const execution: Record<Execution, string> = {
  not_dispatched: "未派发",
  running: "执行中",
  queued: "排队中",
  completed: "执行成功",
  succeeded: "执行成功",
  success: "执行成功",
  submitted: "已交付",
  unverified: "执行待核实",
  failed: "执行失败",
  conflict: "存在冲突",
  blocked: "受阻",
  disconnected: "断线待核",
  reconciling: "待核对",
  pending_verification: "待核对",
  waiting_input: "等待输入",
  needs_input: "等待输入",
  needs_human: "等待人工决策",
};
export function canDispatch(state?: Execution | null) {
  return (
    !state || ["not_dispatched", "completed", "succeeded", "success", "failed"].includes(state)
  );
}
export function WorkCodes({ work }: { work: WorkProjection }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-label font-semibold tabular-nums">
      {work.taskNo && /^T-\d{3,}$/.test(work.taskNo) && (
        <span className="rounded-lg bg-tone-jade/10 px-2 py-1 text-tone-jade">{work.taskNo}</span>
      )}
      {work.goalRef && /^G-\d{3,}$/.test(work.goalRef.goalNo) && (
        <span className="rounded-lg bg-tone-gold/10 px-2 py-1 text-tone-gold">
          {work.goalRef.goalNo}
        </span>
      )}
    </span>
  );
}
export function WorkDualStatusPill({
  state,
  exec,
  compact = false,
}: {
  state: WorkState;
  exec?: Execution | null;
  compact?: boolean;
}) {
  const label = execution[exec ?? "unverified"] ?? "待核实";
  const status = exec === "needs_human" ? <span className="text-action-fill">{label}</span> : label;
  const tone = {
    approved: "text-success",
    pending_review: "text-tone-gold",
    returned: "text-destructive",
    open: "text-foreground",
  }[state];
  if (compact)
    return (
      <span className="shrink-0 text-caption" title={"执行 " + label + "，交付 " + delivery[state]}>
        {status} · <span className={tone}>{delivery[state]}</span>
      </span>
    );
  return (
    <span className="inline-flex flex-wrap items-start gap-x-5 gap-y-1 text-body-sm max-sm:flex-col">
      <span className="whitespace-nowrap">
        <span className="me-2 text-muted-foreground">执行</span>
        {status}
      </span>
      <span className={"whitespace-nowrap font-medium " + tone}>
        <span className="me-2 font-normal text-muted-foreground">交付</span>
        {delivery[state]}
      </span>
    </span>
  );
}
