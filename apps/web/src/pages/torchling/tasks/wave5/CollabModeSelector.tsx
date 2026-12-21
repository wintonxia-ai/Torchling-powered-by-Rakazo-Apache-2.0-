import type { Mechanism } from "../types";

export const modes = {
  single: { name: "单做", summary: "主 Bot 独立完成，交给指定同事验收。" },
  "04": {
    name: "分头找漏",
    summary: "独立检查同一版本，封卷后汇总。只做一轮，缺少必需方向时暂缓交付。",
  },
  "05": {
    name: "双方核实",
    summary: "双方先独立判断，全部锁稿后交换。意见不一致时由独立成员裁决。",
  },
  "06": { name: "写完再评", summary: "作者提交后由独立成员复核，未达标准退回作者修改。" },
};
export function CollabModeSelector({
  value,
  onChange,
  disabled,
}: {
  value: Mechanism;
  onChange: (mode: Mechanism) => void;
  disabled: boolean;
}) {
  return (
    <details className="min-w-0 py-2 text-body-sm sm:col-span-2">
      <summary className="cursor-pointer py-2 font-medium">
        分工详情　<span className="text-tone-jade">{modes[value].name}</span>
      </summary>
      <fieldset disabled={disabled} className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <legend className="sr-only">选择一种协作方式</legend>
        {(Object.keys(modes) as Mechanism[]).map((mode) => (
          <label
            key={mode}
            className="flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-lg bg-muted/40 px-2 py-2 has-checked:bg-accent has-checked:font-semibold has-focus-visible:outline-2 has-focus-visible:outline-ring"
          >
            <input
              type="radio"
              name="collab"
              value={mode}
              checked={mode === value}
              onChange={() => onChange(mode)}
              className="accent-primary"
            />
            {modes[mode].name}
          </label>
        ))}
      </fieldset>
      <p aria-live="polite" className="mt-3 leading-relaxed">
        {modes[value].summary}
      </p>
      {value !== "single" && (
        <p className="mt-1 text-muted-foreground">
          沿用原单预算。达到约定轮次、连续两轮无改善或预算用尽时停止。
        </p>
      )}
    </details>
  );
}
