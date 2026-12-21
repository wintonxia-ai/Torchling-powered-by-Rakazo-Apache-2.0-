import { Button, SectionHeading } from "@rakazo/ui-web";
import { ListRestart } from "lucide-react";
import { useRef, useState } from "react";
import { Notice } from "../../../../components/Notice";
import { TorchlingModal } from "../../../../components/TorchlingModal";
import { useSave } from "../../../../lib/query/query";
import type { MoveChoice, ProposedDate } from "../../connected/wave5/schedule-work-api";
import {
  displayCode,
  displayText,
  useRequestId,
  WaveError,
  waveRequest,
  workScheduleKey,
} from "../../connected/wave5/schedule-work-api";
import { ReplanSetup } from "./ReplanSetup";

const stateNames = {
  awaiting_confirmations: "等待各方确认",
  ready: "确认齐备",
  running: "正在分步提交",
  partially_committed_pending_recovery: "部分已提交，待恢复",
  committed: "全部已提交",
  compensated: "已补偿",
  cancelled: "已取消",
};
const stepNames = {
  pending: "待提交",
  committed: "已提交",
  failed: "待处理",
  unknown_reconciling: "回执未知，待查账",
  compensated: "已补偿",
};
const kinds = { task: "任务", goal: "目标期限", milestone: "里程碑" };
export type ReplanTarget = {
  spaceId: string;
  objectType: keyof typeof kinds;
  objectId: string;
  baseDateVersion: number;
  requiredAuthorityVersion: number;
  canConfirm?: boolean;
  spaceName?: string;
  displayCode?: string;
  beforeLabel?: string;
  afterLabel?: string;
};
type Step = {
  stepNo: number;
  targetSpaceId: string;
  objectType: keyof typeof kinds;
  objectId: string;
  state: keyof typeof stepNames;
  receiptId?: string | null;
  localReceiptLookupKey?: string;
  beforeDateVersion?: number;
  afterDateVersion?: number;
};
type Vote = {
  spaceId: string;
  confirmedObjectType: string;
  confirmedObjectId: string;
  authorityVersion: number;
  requestId: string;
  confirmedAt: string;
};
export type Replan = {
  planId: string;
  planVersion: number;
  planDigest: string;
  state: keyof typeof stateNames;
  requiredTargets: ReplanTarget[];
  confirmations: Vote[];
  steps: Step[];
  canRecover?: boolean;
  planToken?: string;
};
export type ReplanProps = {
  enabled: boolean;
  canPlan?: boolean;
  spaceId: string;
  uid: string;
  workId: string;
  plan?: Replan;
  proposal?: {
    coordinatorUserId?: string;
    targets: (Omit<
      ReplanTarget,
      "objectType" | "objectId" | "baseDateVersion" | "requiredAuthorityVersion"
    > & {
      move: {
        objectId: string;
        objectType: ReplanTarget["objectType"];
        fieldKind: "due_date" | "goal_due" | "exec_block" | "milestone_date";
        baseDateVersion: number;
        after: ProposedDate;
      };
      choice: MoveChoice;
    })[];
  };
  refresh?: () => void;
};
function signed(plan: Replan, target: ReplanTarget) {
  return plan.confirmations.some(
    (c) =>
      c.spaceId === target.spaceId &&
      c.confirmedObjectType === target.objectType &&
      c.confirmedObjectId === target.objectId &&
      c.authorityVersion === target.requiredAuthorityVersion &&
      c.authorityVersion > 0 &&
      !!c.requestId &&
      !!c.confirmedAt,
  );
}
export function allSigned(plan: Replan) {
  return (
    plan.requiredTargets.length > 0 &&
    new Set(plan.requiredTargets.map((t) => t.objectId)).size === plan.requiredTargets.length &&
    plan.requiredTargets.every((t) => signed(plan, t)) &&
    plan.steps.every((s) =>
      plan.requiredTargets.some(
        (t) =>
          s.targetSpaceId === t.spaceId &&
          s.objectType === t.objectType &&
          s.objectId === t.objectId,
      ),
    )
  );
}
export function nextRecovery(plan: Replan) {
  if (
    !allSigned(plan) ||
    !plan.canRecover ||
    ![
      "partially_committed_pending_recovery",
      "ready",
      "awaiting_confirmations",
      "running",
    ].includes(plan.state)
  )
    return;
  const remaining = [...plan.steps]
    .sort((a, b) => a.stepNo - b.stepNo)
    .filter(
      (s) =>
        Number.isSafeInteger(s.stepNo) &&
        s.stepNo > 0 &&
        s.state !== "committed" &&
        s.state !== "compensated" &&
        !s.receiptId,
    );
  return remaining.find((s) => s.state === "unknown_reconciling") ?? remaining[0];
}
type Action =
  | { kind: "preview" }
  | { kind: "confirm"; target: ReplanTarget }
  | { kind: "recover"; step: Step };
function authoritative(result: Replan, previous?: Replan) {
  if (
    !Array.isArray(result.confirmations) ||
    !Array.isArray(result.steps) ||
    !Array.isArray(result.requiredTargets) ||
    result.requiredTargets.some(
      (t) =>
        !Number.isSafeInteger(t.baseDateVersion) ||
        t.baseDateVersion < 1 ||
        !Number.isSafeInteger(t.requiredAuthorityVersion) ||
        t.requiredAuthorityVersion < 1,
    ) ||
    !result.state ||
    typeof result.canRecover !== "boolean" ||
    !result.planDigest ||
    result.steps.some((s) => !Number.isSafeInteger(s.stepNo) || s.stepNo < 1) ||
    new Set(result.steps.map((s) => s.stepNo)).size !== result.steps.length ||
    (previous &&
      (previous.planId !== result.planId ||
        previous.planVersion !== result.planVersion ||
        previous.planDigest !== result.planDigest ||
        previous.requiredTargets.length !== result.requiredTargets.length ||
        !previous.requiredTargets.every((t) =>
          result.requiredTargets.some(
            (n) =>
              n.objectId === t.objectId &&
              n.spaceId === t.spaceId &&
              n.objectType === t.objectType &&
              n.baseDateVersion === t.baseDateVersion &&
              n.requiredAuthorityVersion === t.requiredAuthorityVersion,
          ),
        )))
  )
    throw new WaveError(409, "方案或权限已变化，请重新核对。");
  return {
    ...result,
    planToken: result.planToken ?? previous?.planToken,
    requiredTargets: result.requiredTargets.map((t) => {
      const old = previous?.requiredTargets.find(
        (r) => r.objectId === t.objectId && r.spaceId === t.spaceId,
      );
      return {
        ...t,
        spaceName: t.spaceName ?? old?.spaceName,
        displayCode: t.displayCode ?? old?.displayCode,
        beforeLabel: t.beforeLabel ?? old?.beforeLabel,
        afterLabel: t.afterLabel ?? old?.afterLabel,
      };
    }),
  };
}
export async function previewReplan(
  spaceId: string,
  proposal: NonNullable<ReplanProps["proposal"]>,
) {
  const targets = proposal.targets.map(({ spaceId, move, choice }) => ({ spaceId, move, choice }));
  if (
    new Set(targets.map((t) => t.spaceId)).size < 2 ||
    !targets.some((t) => t.spaceId === spaceId)
  )
    throw Error("请选择当前空间及另一个空间的工作。");
  const result = await waveRequest<Replan & { dbWrites: number }>("replans/preview", spaceId, {
    targets,
    coordinatorUserId: proposal.coordinatorUserId,
  });
  if (
    result.dbWrites !== 0 ||
    !result.planId ||
    !result.planToken ||
    !result.planDigest ||
    !result.planVersion ||
    result.requiredTargets?.length !== targets.length ||
    new Set(result.requiredTargets.map((t) => t.objectId)).size !== targets.length
  )
    throw new WaveError(409, "请重新预演。");
  const requiredTargets = result.requiredTargets.map((t) => {
    const row = proposal.targets.find(
      (v) =>
        v.spaceId === t.spaceId &&
        v.move.objectType === t.objectType &&
        v.move.objectId === t.objectId &&
        v.move.baseDateVersion === t.baseDateVersion,
    );
    if (!row) throw new WaveError(409, "预演对象或授权版本已变化。");
    return {
      spaceName: row.spaceName,
      displayCode: row.displayCode,
      beforeLabel: row.beforeLabel,
      afterLabel: row.afterLabel,
      ...t,
    };
  });
  return authoritative({ ...result, requiredTargets });
}
export async function confirmReplan(
  plan: Replan,
  t: ReplanTarget,
  requestId: string,
): Promise<Replan> {
  if (
    !plan.planToken ||
    plan.state !== "awaiting_confirmations" ||
    !t.canConfirm ||
    signed(plan, t) ||
    !plan.requiredTargets.includes(t)
  )
    throw Error("此项无需确认或无确认权限。");
  const reply = authoritative(
    await waveRequest<Replan>("replans/confirm", t.spaceId, {
      planToken: plan.planToken,
      objectId: t.objectId,
      requestId,
    }),
    plan,
  );
  if (!signed(reply, t)) throw new WaveError(409, "未取得对应版本的确认凭据。");
  return reply;
}
export async function recoverReplan(plan: Replan, spaceId: string, step: Step): Promise<Replan> {
  if (!step || nextRecovery(plan) !== step) throw Error("请先核对各方确认和提交回执。");
  const { planId, planVersion } = plan;
  const result = await waveRequest<Replan>(
    `replans/${encodeURIComponent(planId)}/recover`,
    spaceId,
    { planVersion, stepNo: step.stepNo },
  );
  if (
    result.planId !== planId ||
    result.planVersion !== planVersion ||
    (result.planDigest && result.planDigest !== plan.planDigest) ||
    !Array.isArray(result.steps) ||
    !result.steps.length ||
    plan.steps.some(
      (s) =>
        s.state === "committed" &&
        !result.steps.some(
          (x) =>
            x.stepNo === s.stepNo &&
            x.state === "committed" &&
            x.receiptId === s.receiptId &&
            x.beforeDateVersion === s.beforeDateVersion &&
            x.afterDateVersion === s.afterDateVersion &&
            x.objectId === s.objectId &&
            x.targetSpaceId === s.targetSpaceId,
        ),
    ) ||
    result.steps.some(
      (s) =>
        !plan.requiredTargets.some(
          (t) =>
            t.objectId === s.objectId &&
            t.spaceId === s.targetSpaceId &&
            t.objectType === s.objectType,
        ),
    )
  )
    throw new WaveError(409, "方案或回执已变化，请重新核对。");
  return authoritative(result, plan);
}
export function CrossDomainReplanDialog(props: ReplanProps) {
  if (
    !props.enabled ||
    !props.uid ||
    !props.spaceId ||
    !props.workId ||
    (!props.proposal && !props.plan && !props.canPlan)
  )
    return null;
  return (
    <ReplanLauncher
      {...props}
      key={JSON.stringify([props.uid, props.spaceId, props.workId, props.plan, props.proposal])}
    />
  );
}
function ReplanLauncher({ uid, spaceId, workId, plan: original, proposal, refresh }: ReplanProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, show] = useState(false);
  const [plan, set] = useState(original);
  const requestId = useRequestId();
  const [blocked, block] = useState(false);
  const save = useSave({
    save: async (action: Action) => {
      if (blocked) throw Error("权限或方案已变化，请重新读取。");
      if (action.kind === "preview") {
        if (!proposal?.targets.length) throw Error("请先选择要调整的对象。");
        return previewReplan(spaceId, proposal);
      }
      if (!plan) throw Error("请先预演。");
      if (action.kind === "confirm") {
        const t = action.target;
        return confirmReplan(
          plan,
          t,
          requestId([
            uid,
            plan.planId,
            plan.planVersion,
            plan.planDigest,
            t.spaceId,
            t.objectType,
            t.objectId,
            t.baseDateVersion,
            t.requiredAuthorityVersion,
          ]),
        );
      }
      return recoverReplan(plan, spaceId, action.step);
    },
    failed: "未能更新重排方案，请先查账。",
    stale: (action) =>
      action.kind === "preview" ? [] : [workScheduleKey, ["torchling", "goals", uid]],
    onSaved: (next, action) => {
      set(next);
      if (action.kind !== "preview") refresh?.();
    },
    onFailed: (e) => {
      if (e instanceof WaveError && [401, 403, 404, 409].includes(e.status)) {
        set(undefined);
        block(true);
        refresh?.();
      }
    },
  });
  const next = plan && nextRecovery(plan);
  const partial = plan?.state === "partially_committed_pending_recovery";
  return (
    <>
      <details className="text-body-sm">
        <summary className="cursor-pointer py-1 text-muted-foreground">更多操作</summary>
        <Button variant="ghost" size="sm" ref={trigger} onClick={() => show(true)}>
          <ListRestart />
          跨域重排
        </Button>
        <p className="text-muted-foreground">
          调整所选任务、目标期限或里程碑的排期，可先预演影响。
        </p>
      </details>
      {open && (
        <TorchlingModal
          title="跨域重排"
          returnFocus={trigger}
          onClose={() => show(false)}
          busy={save.pending}
          subtitle={
            plan
              ? `第 ${plan.planVersion} 版 · ${stateNames[plan.state]}`
              : "预演任务、目标期限或里程碑的排期变化"
          }
          footer={
            <>
              <Button variant="ghost" disabled={save.pending} onClick={() => show(false)}>
                关闭
              </Button>
              {!plan && !blocked && proposal && (
                <Button disabled={save.pending} onClick={() => save.run({ kind: "preview" })}>
                  预演重排
                </Button>
              )}
              {next && (
                <Button
                  disabled={save.pending}
                  onClick={() => save.run({ kind: "recover", step: next })}
                >
                  {next.state === "unknown_reconciling" ? "查账并续办" : "提交"}第 {next.stepNo} 步
                </Button>
              )}
            </>
          }
        >
          {!blocked && !plan && !proposal && (
            <ReplanSetup
              preview={previewReplan}
              uid={uid}
              spaceId={spaceId}
              workId={workId}
              onPreview={set}
            />
          )}
          {blocked ? (
            <Notice tone="warning">方案或权限已变化，请重新读取任务并核对影响。</Notice>
          ) : plan ? (
            <div className="space-y-5 wrap-anywhere text-body-sm">
              {partial && (
                <Notice tone="warning">
                  已提交的步骤保留原回执。先核对未知步骤，再继续未提交的工作。
                </Notice>
              )}
              <section>
                <SectionHeading variant="title">各方确认</SectionHeading>
                <ul className="divide-y">
                  {plan.requiredTargets.map((target, i) => {
                    const confirmed = signed(plan, target);
                    return (
                      <li
                        key={JSON.stringify([target.spaceId, target.objectType, target.objectId])}
                        className="flex flex-wrap items-center justify-between gap-2 py-3"
                      >
                        <div className="min-w-0">
                          <p className="font-medium">
                            {displayText(target.spaceName) || `确认项 ${i + 1}`} ·{" "}
                            {kinds[target.objectType]} {displayCode(target.displayCode)}
                          </p>
                          {target.beforeLabel && target.afterLabel && (
                            <p>
                              {displayText(target.beforeLabel)} → {displayText(target.afterLabel)}
                            </p>
                          )}
                          <p className="text-label text-muted-foreground">
                            授权第 {target.requiredAuthorityVersion} 版
                          </p>
                        </div>
                        {confirmed ? (
                          <span className="text-primary">已确认</span>
                        ) : plan.planToken &&
                          target.canConfirm &&
                          plan.state === "awaiting_confirmations" ? (
                          <Button
                            variant="outline"
                            disabled={save.pending}
                            onClick={() => save.run({ kind: "confirm", target })}
                          >
                            确认此项
                          </Button>
                        ) : (
                          <span>等待确认</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
              {!allSigned(plan) && <p>确认尚未齐备，不能继续提交。</p>}
              {plan.steps.length > 0 && (
                <section>
                  <SectionHeading variant="title">提交记录</SectionHeading>
                  {plan.steps.map((s) => (
                    <div
                      key={s.stepNo}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <span>
                        第 {s.stepNo} 步 · {kinds[s.objectType]}
                      </span>
                      <span>{stepNames[s.state]}</span>
                      {s.receiptId && (
                        <details className="w-full text-label text-muted-foreground">
                          <summary className="cursor-pointer">查看本地回执</summary>
                          {s.beforeDateVersion && s.afterDateVersion
                            ? "日期第 " +
                              s.beforeDateVersion +
                              " 版 → 第 " +
                              s.afterDateVersion +
                              " 版"
                            : "已记录本次提交"}
                        </details>
                      )}
                    </div>
                  ))}
                </section>
              )}
              <p className="text-label text-muted-foreground">目标期限需要独立确认。</p>
            </div>
          ) : (
            proposal && <p>本次涉及 {proposal.targets.length} 项调整。预演只核对影响。</p>
          )}
        </TorchlingModal>
      )}
    </>
  );
}
