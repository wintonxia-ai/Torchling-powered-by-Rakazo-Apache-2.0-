import { MeterSource } from "../../pages/shell/composer-v4/TopicStatus";

export type WindowReading = {
  usageSource: "model_usage" | "estimated";
  totalWindow: number;
  outputReserve: number;
  maxTokens: number;
  usedTokens: number;
  remainingTokens: number;
  threshold: number;
};

export function WindowDetails({ data }: { data: WindowReading }) {
  const fields = [
    ["总窗口", data.totalWindow],
    ["输出预留", data.outputReserve],
    ["可用输入 W", data.maxTokens],
    ["已用 U", data.usedTokens],
    ["余量", data.remainingTokens],
  ] as const;
  if (
    fields.some(([, value]) => !Number.isSafeInteger(value) || value < 0) ||
    data.maxTokens <= 0 ||
    data.totalWindow - data.outputReserve !== data.maxTokens ||
    data.remainingTokens !== Math.max(0, data.maxTokens - data.usedTokens) ||
    !(data.threshold > 0 && data.threshold <= 1)
  )
    return <p role="status">窗口数据待更新</p>;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <MeterSource measured={data.usageSource === "model_usage"} />
        <span className="text-caption">单位 Token</span>
      </div>
      <dl className="space-y-1">
        {fields.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-2">
            <dt>{label}</dt>
            <dd className="font-medium tabular-nums text-popover-foreground">
              {value.toLocaleString("zh-CN")}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-caption">
        输入占用达到{" "}
        {data.threshold.toLocaleString("zh-CN", { style: "percent", maximumFractionDigits: 4 })}{" "}
        时自动压缩
      </p>
    </div>
  );
}
