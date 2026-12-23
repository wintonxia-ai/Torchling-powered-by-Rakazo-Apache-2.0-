import type { DebugRecord, PersonalitySixDims } from "@rakazo/contracts/stage-a/dto";
import { PersonalitySixDimsSchema, PresetNameSchema } from "@rakazo/contracts/stage-a/dto";
import { Button, SectionHeading } from "@rakazo/ui-web";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { useId, useState } from "react";
import { Notice } from "../../components/Notice";

const labels = {
  exploration: "探索性",
  focus: "专注性",
  action: "行动性",
  verification: "求证性",
  caution: "审慎性",
  collaboration: "协作性",
} as const;
const axes = Object.keys(labels) as (keyof PersonalitySixDims)[];
type Preset = {
  name: (typeof PresetNameSchema.options)[number];
  dims: PersonalitySixDims;
  source: NonNullable<DebugRecord["metrics"]["active"]>["primary"];
};
export function validateMode(input: unknown) {
  const result = PersonalitySixDimsSchema.safeParse(input);
  if (!result.success)
    throw Error(
      `${[
        ...new Set(
          result.error.issues.map(
            (issue) => labels[issue.path[0] as keyof PersonalitySixDims] ?? "工作模式",
          ),
        ),
      ].join("、")} 只接受 0、25、50、75、100`,
    );
  return result.data;
}
export function ModeEditor({
  value,
  presets,
  onChange,
}: {
  value: PersonalitySixDims;
  presets: readonly Preset[];
  onChange: (dims: PersonalitySixDims, source: Preset["source"] | null) => void;
  phase?: "phase1" | "M2";
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const checked = PersonalitySixDimsSchema.safeParse(value);
  if (!checked.success)
    return (
      <Notice tone="error">
        请核对原有档位，未修改配置。
        {checked.error.issues.map((i) => labels[i.path[0] as keyof PersonalitySixDims]).join("、")}
      </Notice>
    );
  const options = PresetNameSchema.options.map((name) => presets.find((p) => p.name === name));
  if (
    presets.length !== 4 ||
    options.some(
      (p) =>
        !p?.source.id ||
        !/^\d+$/.test(p.source.rev) ||
        !/^[a-f0-9]{64}$/.test(p.source.digest) ||
        !PersonalitySixDimsSchema.safeParse(p.dims).success,
    )
  )
    return <Notice tone="error">工作模式版本不完整，已保留原配置。</Notice>;
  const selected = options.find((p) => p && axes.every((axis) => p.dims[axis] === value[axis]));
  function update(next: unknown, source: Preset["source"] | null) {
    try {
      const dims = validateMode(next);
      setError("");
      onChange(dims, source);
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法更新档位");
    }
  }
  return (
    <section className="space-y-3" aria-label="工作模式">
      <SectionHeading>工作模式</SectionHeading>
      {!selected && (
        <p className="text-body-sm text-muted-foreground">
          当前档位 · {axes.map((axis) => `${labels[axis]} ${value[axis]}`).join(" / ")}
        </p>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {options.map(
          (p) =>
            p && (
              <Button
                type="button"
                key={p.name}
                aria-pressed={selected === p}
                className="aria-pressed:border-action-fill aria-pressed:bg-action-fill/10 aria-pressed:text-action-fill"
                variant="outline"
                onClick={() => update(p.dims, p.source)}
              >
                {selected === p && <Check className="size-4" aria-hidden="true" />}
                {p.name}
              </Button>
            ),
        )}
      </div>
      <p className="text-body-sm text-muted-foreground">
        六个维度都会指导每轮回复，审慎性还控制额外的风险核对。所有设置都须遵守安全规则和岗位边界。
      </p>
      <Button
        type="button"
        variant="ghost"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded((v) => !v)}
      >
        {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
        高级策略（6 维滑块）
      </Button>
      {expanded && (
        <div id={id} className="space-y-3">
          {axes.map((axis) => (
            <label className="block text-body-sm" key={axis}>
              {labels[axis]}　{value[axis]}
              <input
                className="block w-full accent-primary"
                aria-label={labels[axis]}
                type="range"
                min={0}
                max={100}
                step={25}
                value={value[axis]}
                onChange={(event) =>
                  update({ ...value, [axis]: event.currentTarget.valueAsNumber }, null)
                }
              />
            </label>
          ))}
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </section>
  );
}
