import { Button, toast } from "@rakazo/ui-web";
import { useRef, useState } from "react";
import { Notice } from "../../../../components/Notice";
import { TorchlingModal } from "../../../../components/TorchlingModal";
import { useSave } from "../../../../lib/query/query";
import { WaveError, workScheduleKey } from "../../connected/wave5/schedule-work-api";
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
  const trigger = useRef<HTMLButtonElement>(null);
  const current = completionManifest(data);
  const list = frozen?.manifest;
  const stale = !!list && JSON.stringify(current) !== JSON.stringify(list);
  const ready = !!frozen && !stale && !disabled;
  function close() {
    freeze(undefined);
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
        确认达成
      </Button>
      {list && (
        <TorchlingModal
          title="确认目标达成"
          subtitle={"目标第 " + list.expectedGoalRevision + " 版"}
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
                  确认达成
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
            <p className="text-body-sm">助手已完成差距核对。确认后将把目标标记为已达成。</p>
          )}
        </TorchlingModal>
      )}
    </>
  );
}
