import { Button, Checkbox, FieldLabel, toast } from "@rakazo/ui-web";
import { useRef, useState } from "react";
import { Notice } from "../../../../components/Notice";
import { TorchlingModal } from "../../../../components/TorchlingModal";
import { useSave } from "../../../../lib/query/query";
import {
  displayCode,
  displayText,
  WaveError,
  workScheduleKey,
} from "../../connected/wave5/schedule-work-api";
import type { GoalAddress, Manifest, Readiness } from "./goal-v2-api";
import { completeGoal, completionManifest } from "./goal-v2-api";

export function GoalCompletionDialog({
  data,
  address,
  uid,
  refresh,
  disabled,
}: {
  data: Readiness;
  address: GoalAddress;
  uid: string;
  refresh: () => void;
  disabled: boolean;
}) {
  const [frozen, freeze] = useState<{ manifest: Manifest; requestId: string }>();
  const [checked, check] = useState<string[]>([]);
  const trigger = useRef<HTMLButtonElement>(null);
  const current = completionManifest(data);
  const list = frozen?.manifest;
  const stale = !!list && JSON.stringify(current) !== JSON.stringify(list);
  const rows = [
    ...(list?.requiredTasks ?? []).map((t, index) => {
      const info = data.requiredTasks?.find((w) => w.workId === t.workId);
      return {
        key: `t${t.workId}`,
        label: displayCode(info?.taskNo) || `必需任务 ${index + 1}`,
        summary: `本批已批准 · 标准第 ${t.criteriaVersion} 版`,
      };
    }),
    ...(list?.criteriaDecisions ?? []).map((d, index) => ({
      key: `c${d.criterionId}`,
      label:
        displayText(data.criteria.find((c) => c.criterionId === d.criterionId)?.title) ||
        `条件 ${index + 1}`,
      summary: `证据第 ${d.evidenceVersion} 版 · 核验决定第 ${d.decisionVersion} 版`,
    })),
  ];
  const ready =
    !!frozen &&
    !stale &&
    !disabled &&
    rows.length > 0 &&
    rows.every((r) => checked.includes(r.key));
  function close() {
    freeze(undefined);
    check([]);
  }
  const save = useSave({
    save: () => {
      if (!ready || !frozen) throw Error("请重新核对版本。");
      return completeGoal(address, frozen.manifest, frozen.requestId);
    },
    stale: [["torchling", "goals", uid, address.spaceId], workScheduleKey],
    failed: "目标未确认，请重新核对。",
    onSaved: (snapshot) => {
      close();
      toast.success(`目标已达成，已保存第 ${snapshot.goalRevision} 版快照。`);
    },
    onFailed: (e) => {
      if (e instanceof WaveError && [401, 403, 404, 409].includes(e.status)) refresh();
    },
  });
  const conflict = save.error instanceof WaveError && save.error.status === 409;
  return (
    <>
      <Button
        ref={trigger}
        variant="outline"
        disabled={disabled || !current}
        onClick={() => {
          if (current) {
            save.reset();
            freeze({ manifest: current, requestId: crypto.randomUUID() });
          }
        }}
      >
        核对并完成目标
      </Button>
      {list && (
        <TorchlingModal
          title="核对达成条件"
          subtitle={
            "目标第 " +
            list.expectedGoalRevision +
            " 版 · 条件第 " +
            list.expectedCriteriaVersion +
            " 版"
          }
          returnFocus={trigger}
          busy={save.pending}
          onClose={close}
          footer={
            <>
              <Button variant="ghost" disabled={save.pending} onClick={close}>
                取消
              </Button>
              {stale || conflict ? (
                <Button
                  onClick={() => {
                    close();
                    refresh();
                  }}
                >
                  重新核对
                </Button>
              ) : (
                <Button disabled={!ready || save.pending} onClick={() => save.run()}>
                  确认达成并保存快照
                </Button>
              )}
            </>
          }
        >
          {conflict || stale ? (
            <Notice tone="warning">
              {conflict
                ? save.error?.message
                : "任务批次、达成条件或核验版本已变化。请重新检查清单。"}
            </Notice>
          ) : (
            rows.map((row) => (
              <FieldLabel className="flex min-h-10 items-center gap-3 border-b pb-3" key={row.key}>
                <Checkbox
                  checked={checked.includes(row.key)}
                  disabled={save.pending}
                  onCheckedChange={(v) =>
                    check((old) => (v ? [...old, row.key] : old.filter((k) => k !== row.key)))
                  }
                />
                <span className="min-w-0 wrap-anywhere">
                  {row.label}
                  <span className="block text-label text-muted-foreground">{row.summary}</span>
                </span>
              </FieldLabel>
            ))
          )}
        </TorchlingModal>
      )}
    </>
  );
}
