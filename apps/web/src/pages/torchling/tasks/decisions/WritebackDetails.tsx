import { Checkbox, FieldLabel, SectionHeading } from "@rakazo/ui-web";
import { CircleCheck, CircleX } from "lucide-react";
import { Notice } from "../../../../components/Notice";
import type { ExternalWriteback } from "./types";

export const stateLabels = {
  pending_decision: "等待本人答复",
  queued: "已入队，等待回写",
  succeeded: "已安全回写",
  rejected: "已驳回，未回写",
  conflict_412: "412 回写冲突",
  dead_letter: "回写失败，已转入死信",
};

export function WritebackState({ data }: { data: ExternalWriteback }) {
  const status = data.writebackStatus;
  if (status === "conflict_412" || status === "dead_letter")
    return (
      <Notice tone="error" className="mb-5 text-destructive">
        <strong className="block mb-1">{stateLabels[status]}</strong>
        {status === "conflict_412"
          ? data.conflictNotice?.trim() ||
            "目标资源版本已变更，已停止自动回写。请核对最新状态后重新决策。"
          : "外部回调投递失败，请人工核查。"}
      </Notice>
    );
  return (
    <p
      role="status"
      className={
        "mb-3 text-body-sm font-medium " +
        (status === "succeeded" ? "text-success" : "text-muted-foreground")
      }
    >
      {stateLabels[status]}
    </p>
  );
}

function Result({ passed }: { passed: boolean }) {
  const Icon = passed ? CircleCheck : CircleX;
  return (
    <span
      className={
        "inline-flex items-center gap-1 text-body-sm " +
        (passed ? "text-success" : "text-destructive")
      }
    >
      <Icon size={16} />
      {passed ? "通过" : "未通过"}
    </span>
  );
}

const risk = { low: "低风险", medium: "中风险", high: "高风险" };
export function WritebackDetails({ data, valid }: { data: ExternalWriteback; valid: boolean }) {
  const { gate, decisionKind, resourceId, ifMatchVersion } = data;
  const grid = decisionKind === "microgrid_control";
  return (
    <div className="mt-5 space-y-5 text-body-sm leading-relaxed">
      <p className="text-muted-foreground">
        {grid ? "微网调控" : decisionKind === "asset_review" ? "资产包审核" : "线索审核"} ·{" "}
        {resourceId} · 基准版本 {ifMatchVersion}
      </p>
      {grid && gate && (
        <>
          <section>
            <SectionHeading>候选调控代码变更</SectionHeading>
            <pre
              dir="ltr"
              className="mt-2 max-h-44 overflow-auto rounded-lg bg-muted p-3 font-mono text-body-sm whitespace-pre-wrap wrap-anywhere"
            >
              {gate.diffUnified}
            </pre>
          </section>
          <section>
            <div className="flex flex-wrap items-center gap-3">
              <SectionHeading>第 1 关 · 静态检查</SectionHeading>
              <Result passed={gate.staticCheck.pass} />
            </div>
            <p className="mt-1 text-muted-foreground">
              {gate.staticCheck.checkId} · {gate.staticCheck.violations.length} 项违规
            </p>
            {gate.staticCheck.violations.map((issue, index) => (
              <p key={`${index}-${issue}`}>{issue}</p>
            ))}
          </section>
          <section>
            <div className="flex flex-wrap items-center gap-3">
              <SectionHeading>第 2 关 · 仿真沙箱</SectionHeading>
              <Result passed={gate.simulation.pass} />
              <strong
                className={
                  gate.simulation.riskLevel === "high"
                    ? "text-destructive"
                    : gate.simulation.riskLevel === "medium"
                      ? "text-warning"
                      : "text-success"
                }
              >
                {risk[gate.simulation.riskLevel]}
              </strong>
            </div>
            <p className="mt-1 text-muted-foreground">{gate.simulation.simId}</p>
            <p className="my-2 whitespace-pre-wrap">{gate.simulation.impactSummary}</p>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {Object.entries(gate.simulation.metrics).map(([name, value]) => (
                <div key={name} className="min-w-0">
                  <dt className="text-muted-foreground">{name}</dt>
                  <dd className="text-body-lg font-medium tabular-nums">
                    {typeof value === "string" ? value : JSON.stringify(value)}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          <p className="text-muted-foreground">
            凭证有效至{" "}
            <time dateTime={gate.expiresAt}>
              {new Date(gate.expiresAt).toLocaleString("zh-CN", { hour12: false })}
            </time>
          </p>
        </>
      )}
      {!valid && data.writebackStatus === "pending_decision" && (
        <Notice tone="warning">验证未通过或凭证已过期，无法批准。请重新验证并发起新决策。</Notice>
      )}
    </div>
  );
}

export function Disclaimer({
  data,
  checked,
  change,
  disabled,
}: {
  data: ExternalWriteback;
  checked: boolean;
  change: (checked: boolean) => void;
  disabled: boolean;
}) {
  return (
    <FieldLabel className="w-full items-start gap-3 text-body-sm font-normal leading-relaxed">
      <Checkbox
        className="mt-0.5 border-muted-foreground/70"
        checked={checked}
        disabled={disabled}
        onCheckedChange={change}
      />
      <span className="min-w-0 max-h-32 overflow-y-auto whitespace-pre-wrap wrap-anywhere">
        {data.disclaimerText?.trim() ||
          "我已知悉平台不提供尽调服务。平台仅提供信息流转，资料真实性和业务风险由审核方独立核实并承担。"}
      </span>
    </FieldLabel>
  );
}
