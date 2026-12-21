import type { WorkDelegationSummary } from "./types";

const states: Record<string, string> = {
  queued: "排队中，尚未接收",
  accepted: "已接收，待开始",
  running: "运行中",
  returned: "已交回",
  failed: "失败",
  timeout: "超时",
  reconciling: "待核对",
  stopping: "正在停止",
  stopped: "已停止",
};
const roles: Record<string, string> = {
  red: "正方核实",
  blue: "反方核实",
  arbiter: "独立裁决",
  explorer: "分头检查",
  lead: "汇总",
  author: "撰写",
  reviewer: "复核",
  verifier: "验证",
  specialist: "专项执行",
};
function version(value: string) {
  return /^\d{1,10}(?:\.\d{1,10})*$/.test(value) ? "v" + value : "版本待确认";
}
function fee(status: string, value: string | null) {
  if (status !== "settled" || value === null) return "费用待对账";
  return "费用已核清　" + (Number(value) / 1000000).toFixed(6) + " 美元";
}
export function DelegationReceipts({ data }: { data?: WorkDelegationSummary }) {
  if (!data?.items.length) return null;
  return (
    <div className="min-w-0 space-y-2 text-body-sm text-foreground wrap-anywhere">
      <p>{fee(data.costStatus, data.totalCostMicros)}</p>
      <details>
        <summary className="cursor-pointer font-medium">
          成员执行回执（{data.requiredReturned}/{data.requiredTotal} 必需已交回）
        </summary>
        {data.items.map((t) => (
          <article key={t.attemptId} className="space-y-1 py-3">
            {t.roundNo && <p className="font-medium">第 {t.roundNo} 轮</p>}
            <p>
              <strong>{t.memberBotName}</strong>{" "}
              <span className="mx-1 text-muted-foreground">{roles[t.runRole] ?? "协作成员"}</span>{" "}
              {states[t.state] ?? "待核对"}
              {!t.required && "（可选）"}
              {t.dispatchId !== data.dispatchId && "　历次派发"}
            </p>
            {t.acceptedAt && <p>接收　{new Date(t.acceptedAt).toLocaleString()}</p>}
            {t.completedAt && (
              <p>
                <span className="me-2">{t.state === "returned" ? "交回" : "结束"}</span>
                {new Date(t.completedAt).toLocaleString()}
              </p>
            )}
            <p>
              输入 {t.inputRefs.map((r) => version(r.rev)).join("、") || "暂无材料"}　输出{" "}
              {t.outputRefs.map((r) => version(r.rev)).join("、") || "未交回"}
            </p>
            {t.outputSummary && <p className="whitespace-pre-wrap">{t.outputSummary}</p>}
            <p>
              技能读取证据 {t.evidenceRefs.length} 条　{fee(t.usageState, t.costMicros)}
            </p>
            {t.gaps.map((g) => (
              <p key={g}>缺口　{g}</p>
            ))}
            <details>
              <summary className="cursor-pointer text-muted-foreground">回执与版本核验</summary>
              <p>
                <span className="me-3">接收回执　{t.acceptedReceiptId ? "已收录" : "待接收"}</span>
                <span>交回回执　{t.resultReceiptId ? "已收录" : "待交回"}</span>
              </p>
              {(
                [
                  ["输入材料", t.inputRefs],
                  ["交付成果", t.outputRefs],
                  ["技能读取", t.evidenceRefs],
                ] as const
              ).map(([label, refs]) =>
                refs.map((r) => (
                  <p key={label + r.kind + r.id + r.rev}>
                    {r.name &&
                    !r.name.includes(r.id) &&
                    !/[0-9a-f]{64}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i.test(r.name)
                      ? r.name
                      : label}
                    　{version(r.rev)}　
                    {r.verified === true
                      ? "已核验"
                      : r.verified === false
                        ? "核验未通过"
                        : "待核验"}
                  </p>
                )),
              )}
            </details>
          </article>
        ))}
      </details>
    </div>
  );
}
