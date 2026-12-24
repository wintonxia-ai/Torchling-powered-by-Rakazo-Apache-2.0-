import type { PolicyTuning } from "@rakazo/contracts/stage-a";
import * as stageA from "@rakazo/contracts/stage-a";
import { Button, Card, Field, FieldGroup, FieldLabel, Input, SectionHeading } from "@rakazo/ui-web";
import { useId, useState } from "react";
import { Notice } from "../../../components/Notice";

const sizes = [5, 10, 20, 50] as const;
export function PolicyCustomizer({
  source,
  busy,
  cancel,
  publish,
}: {
  source: { content: string; version: string; tuning?: PolicyTuning | null };
  busy: boolean;
  cancel: () => void;
  publish: (content: string, tuning: PolicyTuning) => void;
}) {
  const id = useId();
  const [tuning, set] = useState<PolicyTuning>(source.tuning ?? stageA.policyDefaults);
  const [body, edit] = useState(() =>
    source.content
      .split("\n")
      .filter(
        (line) => !source.tuning?.overlays.some((key) => line === stageA.policyOverlays[key][1]),
      )
      .join("\n"),
  );
  const content = [body.trim(), ...tuning.overlays.map((k) => stageA.policyOverlays[k][1])].join(
    "\n",
  );
  const p = stageA.draftPolicy(content, tuning);
  const issues = stageA.checkPolicyDraft(p, stageA);
  const previous = source.tuning ?? stageA.policyDefaults;
  const invalid = !body.trim() || issues.some(stageA.blocksPublication);
  return (
    <Card className="gap-4 p-5">
      <SectionHeading variant="title">定制本企业规范 · {source.version}</SectionHeading>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor={id}>规范底稿</FieldLabel>
          <textarea
            id={id}
            value={body}
            rows={5}
            maxLength={32000}
            disabled={busy}
            className="w-full resize-y rounded-md border bg-background p-3 text-body-sm"
            onChange={(e) => edit(e.target.value)}
          />
        </Field>
        <div className="grid gap-2 sm:grid-cols-2">
          {stageA.policyTuning.shape.overlays.element.options.map((key) => {
            const [label, rule] = stageA.policyOverlays[key],
              active = tuning.overlays.includes(key);
            return (
              <Field key={key}>
                <FieldLabel>
                  <input
                    type="checkbox"
                    checked={active}
                    disabled={busy}
                    onChange={() =>
                      set({
                        ...tuning,
                        overlays: active
                          ? tuning.overlays.filter((k) => k !== key)
                          : [...tuning.overlays, key],
                      })
                    }
                  />
                  {label}
                </FieldLabel>
                {active && <p className="text-caption text-muted-foreground">{rule}</p>}
              </Field>
            );
          })}
        </div>
        <Field>
          <FieldLabel htmlFor={id + "batch"}>批量审批起点 · {tuning.batchThreshold} 项</FieldLabel>
          <Input
            id={id + "batch"}
            disabled={busy}
            type="range"
            min={0}
            max={3}
            step={1}
            value={sizes.indexOf(tuning.batchThreshold)}
            aria-valuetext={tuning.batchThreshold + " 项"}
            onChange={(e) => set({ ...tuning, batchThreshold: sizes[e.target.valueAsNumber]! })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={id + "size"}>大文件审批起点 · {tuning.largeMiB} MiB</FieldLabel>
          <Input
            id={id + "size"}
            disabled={busy}
            type="range"
            min={1}
            max={100}
            step={1}
            value={tuning.largeMiB}
            onChange={(e) => set({ ...tuning, largeMiB: e.target.valueAsNumber })}
          />
        </Field>
      </FieldGroup>
      <p className="text-caption text-muted-foreground">
        平台要求最迟从 5 项和 10 MiB 开始审批。选择更高的起点会触发冲突，无法发布。
      </p>
      <details>
        <summary aria-live="polite">
          Slot 1 摘要 {p.slot1} / 300 字 · {invalid ? "请修正规范" : "预检通过"}
        </summary>
        <p className="text-caption text-muted-foreground">
          批量 {previous.batchThreshold} → {tuning.batchThreshold} 项 · 文件 {previous.largeMiB} →{" "}
          {tuning.largeMiB} MiB
        </p>
        <p className="whitespace-pre-wrap text-body-sm">{p.digest}</p>
      </details>
      {issues.map((i) => (
        <Notice key={i.code + i.field} tone="warning">
          {i.code} · {i.field} {i.hint}
        </Notice>
      ))}
      <div className="flex gap-2">
        <Button disabled={busy || invalid} onClick={() => publish(p.content, tuning)}>
          发布并生效
        </Button>
        <Button variant="ghost" disabled={busy} onClick={cancel}>
          取消
        </Button>
      </div>
    </Card>
  );
}
