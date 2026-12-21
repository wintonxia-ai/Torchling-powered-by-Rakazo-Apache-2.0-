export type CompactionSource = "manual" | "auto";
export function topicLabel(
  state: "excluded" | "active" | "compressed",
  source?: CompactionSource | null,
) {
  if (state === "excluded") return "已从上下文排除";
  if (source === "manual") return "主动已压缩";
  return source === "auto" || state === "compressed" ? "默认已压缩" : "活跃上下文";
}
export function TopicStatus({
  state,
  source,
}: {
  state: "excluded" | "active" | "compressed";
  source?: CompactionSource | null;
}) {
  return (
    <span
      className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-caption font-medium"
      data-compaction-source={state === "excluded" ? undefined : source}
    >
      {topicLabel(state, source)}
    </span>
  );
}

export function MeterSource({ measured }: { measured: boolean }) {
  return (
    <span
      className="rounded bg-muted px-1.5 py-0.5 text-caption"
      data-meter={measured ? "model_usage" : "estimated"}
    >
      {measured ? "上轮厂商实测" : "输入估算"}
    </span>
  );
}
