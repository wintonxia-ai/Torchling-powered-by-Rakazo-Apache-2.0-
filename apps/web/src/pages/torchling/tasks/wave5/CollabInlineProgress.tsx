import { Button, toast } from "@rakazo/ui-web";
import { LockKeyhole } from "lucide-react";
import { useSave } from "../../../../lib/query/query";
import type { BoardSlot, WorkDetailBody } from "../types";
import { modes } from "./CollabModeSelector";
import { collabAction, workMessage } from "./work-overview-api";

export function sealed(work: WorkDetailBody) {
  const p = work.collabProgress;
  const mode = p?.mechanism ?? work.collabMechanism;
  return (
    p?.bodyAccessible === false ||
    ((mode === "04" || mode === "05") &&
      !(p?.sealState === "unsealed" && p.bodyAccessible === true))
  );
}
export function evidenceBlocked(work: WorkDetailBody) {
  const p = work.collabProgress;
  return (
    sealed(work) ||
    p?.independentVerified === false ||
    p?.unresolvedConflict ||
    p?.missingEvidence ||
    ["failed", "conflict"].includes(work.executionState ?? work.execState ?? "")
  );
}

export function CollabInlineProgress({
  work,
  spaceId,
  reload,
}: {
  work: WorkDetailBody;
  spaceId: string;
  reload: () => void;
}) {
  const progress = work.collabProgress;
  const mode = progress?.mechanism ?? work.collabMechanism;
  const closed = sealed(work);
  const dispatchId = progress?.dispatchId ?? work.dispatchId ?? work.delegations?.dispatchId;
  const targetVersion = progress?.targetVersion;
  const action = useSave<BoardSlot | null>({
    save: async (slot) => {
      if (!dispatchId || !progress) throw Error("请刷新分工进度。");
      if (slot)
        return collabAction(spaceId, work.id, "claim", {
          dispatchId,
          slotKey: slot.slotKey,
          boardVersion: slot.boardVersion,
        });
      if (!targetVersion) throw Error("请核对开封版本。");
      return collabAction(spaceId, work.id, "unseal", {
        dispatchId,
        decisionKind: "unseal",
        targetVersion,
      });
    },
    stale: [],
    onSaved: reload,
    onFailed: (e) => {
      toast.error(workMessage(e));
      reload();
    },
  });
  if (!mode || mode === "single" || !modes[mode]) return null;
  const locked = progress?.lockedCount;
  const required = progress?.requiredCount;
  const rounds = mode === "04" ? 1 : progress?.maxRounds;
  const valid =
    locked !== undefined &&
    required !== undefined &&
    required > 0 &&
    locked >= 0 &&
    locked <= required;
  const limit =
    progress &&
    (progress.budgetExhausted ||
      (progress.noImproveStreak ?? 0) >= 2 ||
      (rounds && progress.roundNo >= rounds));
  return (
    <details className="my-3 min-w-0 text-body-sm">
      <summary className="cursor-pointer py-2 font-medium">
        分工详情　<span className="text-tone-jade">{modes[mode].name}</span>
      </summary>
      <div className="grid gap-3 py-2 leading-relaxed">
        <p className="text-muted-foreground">{modes[mode].summary}</p>
        {progress && (
          <div>
            第 {progress.roundNo} 轮{rounds && " · 最多 " + rounds + " 轮"}
            {limit && " · 不再追加轮次"}
          </div>
        )}
        {closed ? (
          <div className="grid gap-2" role="status">
            <strong className="inline-flex items-center gap-2 text-tone-gold">
              <LockKeyhole size={16} />
              封卷锁稿 {valid ? locked + "/" + required : "进度待核实"}
            </strong>
            {valid && (
              <progress
                aria-label="锁稿进度"
                className="h-2 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-primary [&::-moz-progress-bar]:bg-primary"
                max={required}
                value={locked}
              />
            )}
            {mode === "05" && (!valid || locked !== required || required < 2) ? (
              <p>缺独立判断，双方锁稿后才可开封。</p>
            ) : (
              valid &&
              locked === required &&
              progress?.sealState === "locked" &&
              work.allowedActions?.includes("unseal") && (
                <Button
                  disabled={action.pending || !dispatchId || !targetVersion}
                  variant="secondary"
                  onClick={() => action.run(null)}
                >
                  核对并开封
                </Button>
              )
            )}
          </div>
        ) : (
          <>
            {progress?.independentVerified === false && (
              <p role="status">待独立验证，请指派未参与制作或争议的成员。</p>
            )}
            {progress?.unresolvedConflict && <p role="status">争议尚未解决，暂停提交和批准。</p>}
            {progress?.missingEvidence && <p role="status">必需证据尚未齐备。</p>}
            {!!progress?.board?.length && (
              <section aria-label="共享分工板" className="grid gap-2">
                <h4 className="font-medium">共享分工板</h4>
                {progress.board.map((slot) => (
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                    key={slot.slotKey}
                  >
                    <span>{slot.title}</span>
                    <span className="text-muted-foreground">
                      {slot.blockedReason ||
                        slot.ownerName ||
                        (slot.state === "ready"
                          ? "待领取"
                          : slot.state === "recheck"
                            ? "待复验"
                            : "待核对")}
                    </span>
                    {!slot.ownerName &&
                      !slot.blockedReason &&
                      slot.state === "ready" &&
                      slot.canClaim !== false &&
                      work.allowedActions?.includes("claim") && (
                        <Button
                          variant="secondary"
                          disabled={action.pending || !dispatchId || !slot.boardVersion}
                          onClick={() => action.run(slot)}
                        >
                          领取
                        </Button>
                      )}
                  </div>
                ))}
              </section>
            )}
          </>
        )}
      </div>
    </details>
  );
}
