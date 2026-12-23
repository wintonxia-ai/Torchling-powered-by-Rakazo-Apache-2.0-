import { useLingui } from "@lingui/react/macro";
import { ChatMarkdown } from "@rakazo/chat-ui/web";
import {
  Badge,
  Button,
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  SectionHeading,
  Textarea,
  toast,
} from "@rakazo/ui-web";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { TargetDocuments } from "../../../components/doc-host/DocumentReferencesDrawer";
import { Notice } from "../../../components/Notice";
import { useSave } from "../../../lib/query/query";
import { useEventListener } from "../../../lib/use-event-listener";
import { WorkActions } from "../../../stage-a/live/Execution";
import { useLiveRefresh } from "../../../stage-a/live/transport";
import {
  dispatchWork,
  getOptions,
  getWork,
  mayReview,
  request,
  reviewWork,
  setReviewer,
  submitDelivery,
  WorkApiError,
  WorkConflictError,
} from "./api";
import { DelegationReceipts } from "./DelegationReceipts";
import { DecisionInlineReceipt } from "./decisions/DecisionInlineReceipt";
import { useWorkDecisions } from "./decisions/decisions-api";
import { QuickDetail } from "./QuickForm";
import { ExecutionPath } from "./review/ExecutionPath";
import { ProjectLeads } from "./review/ProjectLeads";
import { DecisionButtons, ReviewIdentityRows } from "./review/ReviewPanel";
import { stateLabels, stateTone } from "./TaskList";
import type { Decision, Delivery, Detail } from "./types";
import { CollabInlineProgress, evidenceBlocked, sealed } from "./wave5/CollabInlineProgress";
import type { ReplanProps } from "./wave5/CrossDomainReplanDialog";
import { CrossDomainReplanDialog } from "./wave5/CrossDomainReplanDialog";
import type { ExecutionTraceProps } from "./wave5/ExecutionTraceDrawer";
import { ExecutionTraceDrawer } from "./wave5/ExecutionTraceDrawer";
import { canDispatch, WorkCodes, WorkDualStatusPill } from "./wave5/WorkDualStatusPill";
import { WorkSupplementDrawer } from "./wave5/WorkSupplementDrawer";
import type { WorkbenchTarget } from "./workbench-source";
import { discardSource, recordDetailSource } from "./workbench-source";

type TaskProjection = Detail & {
  localExecutionEnabled?: boolean;
  fiveB?: Pick<ExecutionTraceProps, "enabled" | "attempts" | "canRecover"> &
    Pick<ReplanProps, "plan" | "proposal" | "canPlan">;
};

const limits = { summary: 4000, version: 160, evidence: 8000, reason: 1000 };

function fieldError(value: string, label: string, max: number) {
  if (!value.trim()) return `请填写${label}。`;
  if (value.includes("\0") || /\p{Surrogate}/u.test(value)) return `${label}含无效字符。`;
  if (value.trim().length > max) return `${label}不能超过 ${max} 个字符。`;
  return null;
}

const actionLabels: Record<string, string> = {
  create: "创建",
  submit: "提交验收",
  setReviewer: "更换验收人",
  approve: "验收通过",
  return: "退回",
};

import { usePrivateSpaceLabel } from "../../../shell-v3/workspace-context";

function TaskDecisions({
  spaceId,
  workItemId,
  reload,
}: {
  spaceId: string;
  workItemId: string;
  reload: () => void;
}) {
  const query = useWorkDecisions({ status: "all", mine: false, spaces: [spaceId], workItemId });
  const answered = query.items.filter((item) => item.status === "answered");
  if (query.error)
    return (
      <Notice tone="warning">
        决策读取失败。
        <Button variant="ghost" onClick={() => void query.reload()}>
          重试
        </Button>
      </Notice>
    );
  return (
    <>
      {query.items
        .filter((item) => item.status === "open")
        .map((item) => (
          <DecisionInlineReceipt key={item.decisionId} decision={item} reload={reload} />
        ))}
      {answered.length > 0 && (
        <details className="my-2 text-body-sm">
          <summary className="cursor-pointer py-2">历史决策 · {answered.length}</summary>
          {answered.map((item) => (
            <div className="mb-3 wrap-anywhere" key={item.decisionId}>
              <p>{item.question}</p>
              <DecisionInlineReceipt decision={item} />
              {item.customReply && (
                <p className="whitespace-pre-wrap text-muted-foreground">{item.customReply}</p>
              )}
            </div>
          ))}
        </details>
      )}
    </>
  );
}

export function TaskDetail({
  projectId,
  spaceId,
  workId,
  sourceGoal,
  onBack,
  fromWorkbench,
  onChanged,
}: {
  projectId?: string;
  spaceId?: string | null;
  workId: string;
  sourceGoal?: string | null;
  onBack: () => void;
  fromWorkbench?: WorkbenchTarget;
  onChanged: () => void;
}) {
  const { t } = useLingui();
  const client = useQueryClient();
  const [data, setData] = useState<TaskProjection | null>(null);
  const home = usePrivateSpaceLabel();
  const [choices, setChoices] = useState<{ value: string; label: string }[] | null>(null);
  const fetchChoices = useSave<void, Awaited<ReturnType<typeof getOptions>>>({
    save: () => getOptions(undefined, { spaceId: data?.space.id }),
    onSaved: (opts) => {
      if (opts.space.id !== data?.space.id || opts.me.id !== data.me.id) {
        setConflict(true);
        return;
      }
      setChoices(
        opts.reviewers
          .filter((r) => r.id !== data.work.reviewer.id)
          .map((r) => ({ value: r.id, label: r.name })),
      );
    },
    failed: "无法获取候选人",
    stale: [],
  });

  const [conflict, setConflict] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [quick, setQuick] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reason, setReason] = useState("");
  const [lockedWork, setLockedWork] = useState("");
  const [repeat, setRepeat] = useState<string>();
  const [showSubmit, setShowSubmit] = useState(false);
  const [submitSummary, setSubmitSummary] = useState("");
  const [submitVersion, setSubmitVersion] = useState("");
  const [submitEvidence, setSubmitEvidence] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [reasonTouched, touchReason] = useState(false);
  const summaryError = fieldError(submitSummary, t`交付摘要`, limits.summary);
  const versionError = fieldError(submitVersion, t`版本号`, limits.version);
  const evidenceError = fieldError(submitEvidence, t`交付证据`, limits.evidence);
  const reasonError = fieldError(reason, t`退回理由`, limits.reason);
  const submitError = summaryError || versionError || evidenceError;
  const generation = useRef(0);
  const reader = useRef<AbortController | null>(null);
  const requestIds = useRef<Map<string, string>>(new Map());

  function requestIdFor(key: string): string {
    let id = requestIds.current.get(key);
    if (!id) {
      id = crypto.randomUUID();
      requestIds.current.set(key, id);
    }
    return id;
  }
  function clearRequestId(key: string) {
    requestIds.current.delete(key);
  }

  const load = useCallback(async () => {
    const gen = ++generation.current;
    const pending = fromWorkbench && discardSource(client, fromWorkbench);
    setChoices(null);
    setLoading(true);
    setLoadError("");
    setAccessDenied(false);
    try {
      reader.current?.abort();
      reader.current = new AbortController();
      const result = await getWork(workId, { spaceId, signal: reader.current.signal });
      if (gen === generation.current) {
        if (fromWorkbench) recordDetailSource(client, fromWorkbench, pending, result);
        setData(result);
        setConflict(false);
        setReason("");
        touchReason(false);
        setAttempted(false);
        requestIds.current.clear();
      }
    } catch (e) {
      // The calendar shares a stable workId link across both kinds of task.
      if (
        gen === generation.current &&
        spaceId &&
        e instanceof WorkApiError &&
        [403, 404].includes(e.status)
      ) {
        const row = await request<{ item: { workId: string; spaceId: string } }>(
          "/quick/" + encodeURIComponent(workId),
          undefined,
          { spaceId, signal: reader.current?.signal },
        ).catch(() => null);
        if (
          row?.item?.workId === workId &&
          row.item.spaceId === spaceId &&
          gen === generation.current
        ) {
          setQuick(true);
          return;
        }
      }
      if (gen === generation.current) {
        setData(null);
        if (e instanceof WorkApiError && [401, 403, 404].includes(e.status)) {
          setAccessDenied(true);
          setLoadError("工作单不存在或已失去访问权限。");
        } else {
          setLoadError(e instanceof Error ? e.message : "读取工作单失败。");
        }
      }
    } finally {
      if (gen === generation.current) setLoading(false);
    }
  }, [workId, client, fromWorkbench, spaceId]);
  useEventListener(window, "focus", () => {
    if (data?.work.taskNo) void load();
  });
  useLiveRefresh(
    () => {
      if (data?.work.taskNo) void load();
    },
    () => {
      generation.current++;
      reader.current?.abort();
      setData(null);
      setLoading(false);
      setAccessDenied(true);
    },
    "execution",
  );

  useEffect(() => {
    void load();
    return () => {
      generation.current++;
      reader.current?.abort();
    };
  }, [load]);

  async function afterAction(msg: string) {
    await load();
    toast.success(msg);
    setReason("");
    setShowSubmit(false);
    setSubmitSummary("");
    setSubmitVersion("");
    setSubmitEvidence("");
    onChanged();
  }

  function onActionFailed(e: Error) {
    if (e instanceof WorkConflictError) {
      setConflict(true);
    } else if (e instanceof WorkApiError && [401, 403, 404].includes(e.status)) {
      generation.current++;
      if (fromWorkbench) discardSource(client, fromWorkbench);
      setAccessDenied(true);
      setData(null);
    }
  }

  const reviewSave = useSave<{ decision: Decision }, unknown>({
    save: async ({ decision }) => {
      if (!data?.work.currentDeliveryId) throw Error("当前没有待验收批次。");
      if (!canAct || !mayReview(data, decision)) throw Error("当前无权执行该验收操作。");
      if (decision === "return" && reasonError) throw Error(reasonError);
      return reviewWork(
        workId,
        {
          requestId: requestIdFor(`review-${decision}`),
          expectedRevision: data.work.revision,
          deliveryId: data.work.currentDeliveryId,
          criteriaVersion: data.work.criteriaVersion,
          decision,
          reason: decision === "return" ? reason.trim() : null,
        },
        data.space.id,
      );
    },
    onSaved: (_r, { decision }) => {
      clearRequestId(`review-${decision}`);
      void afterAction(decision === "approve" ? "验收通过。" : "已退回。");
    },
    stale: [],
    failed: "任务操作未完成，请重新读取。",
    onFailed: onActionFailed,
  });

  const submitSave = useSave<void, unknown>({
    save: async () => {
      if (!data) throw Error("数据未加载。");
      const summary = submitSummary.trim();
      const version = submitVersion.trim();
      const evidence = submitEvidence.trim();
      if (submitError) throw Error(submitError);
      if (data.work.state === "returned" && !data.work.currentDeliveryId)
        throw Error("缺少退回批次，请刷新。");
      return submitDelivery(
        workId,
        {
          requestId: requestIdFor("submit"),
          expectedRevision: data.work.revision,
          previousDeliveryId: data.work.state === "returned" ? data.work.currentDeliveryId : null,
          criteriaVersion: data.work.criteriaVersion,
          summary,
          version,
          evidence,
        },
        data.space.id,
      );
    },
    onSaved: () => {
      clearRequestId("submit");
      void afterAction("已提交验收。");
    },
    stale: [],
    failed: "任务操作未完成，请重新读取。",
    onFailed: onActionFailed,
  });

  const dispatchSave = useSave<void, Awaited<ReturnType<typeof dispatchWork>>>({
    save: async () => {
      if (!data) throw Error("数据未加载。");
      return dispatchWork(workId, data.work.revision, requestIdFor("dispatch"), data.space.id);
    },
    onSaved: (result) => {
      if (result.workId !== workId || result.revision !== data?.work.revision) return;
      clearRequestId("dispatch");
      setAttempted(false);
      submitSave.reset();
      void load();
      setSubmitSummary(result.summary);
      setSubmitVersion("v" + result.revision);
      setShowSubmit(true);
    },
    stale: [],
    failed: "派发未完成，请核对工作单与组织授权。",
    onFailed: (error) => {
      clearRequestId("dispatch");
      onActionFailed(error);
      void load();
    },
  });
  const reviewerSave = useSave<string, unknown>({
    save: async (reviewerId) => {
      if (!data) throw Error("数据未加载。");
      return setReviewer(
        workId,
        {
          requestId: requestIdFor("reviewer"),
          expectedRevision: data.work.revision,
          reviewerId,
        },
        data.space.id,
      );
    },
    onSaved: () => {
      clearRequestId("reviewer");
      void afterAction("验收人已更换。");
    },
    stale: [],
    failed: "任务操作未完成，请重新读取。",
    onFailed: onActionFailed,
  });

  function editSubmission() {
    submitSave.reset();
    clearRequestId("submit");
  }

  const busy =
    conflict ||
    loading ||
    dispatchSave.pending ||
    reviewSave.pending ||
    submitSave.pending ||
    reviewerSave.pending;

  if (quick && spaceId) return <QuickDetail spaceId={spaceId} id={workId} />;
  if (loading && !data) {
    return <p className="px-6 py-8 text-body-sm text-muted-foreground">{t`加载中…`}</p>;
  }
  if (!data) {
    return (
      <div className="px-6 py-8">
        {accessDenied && (
          <Notice tone="warning" className="mb-3">
            <strong>{t`无法查看。`}</strong>{" "}
            {t`该工作单不存在或你已失去访问权限（更换验收人后，原验收人若非创建人将失去访问权）。`}
          </Notice>
        )}
        {loadError && !accessDenied && <Notice tone="error">{loadError}</Notice>}
        <Button
          variant="text"
          size="sm"
          type="button"
          className="mt-3 text-body-sm underline"
          onClick={onBack}
        >
          {fromWorkbench ? t`返回工作台` : t`返回任务列表`}
        </Button>
      </div>
    );
  }

  const w = data.work;
  const receipt = w.execState === "completed" ? w.executionReceipt : undefined;
  const blind = sealed(w);
  const fiveB =
    !blind && data.fiveB?.enabled === true && w.id === workId
      ? {
          ...data.fiveB,
          uid: data.me.id,
          spaceId: data.space.id,
          workId,
          refresh: () => void load(),
        }
      : null;
  const summary = blind ? undefined : w.delegations;
  const received =
    summary?.items.filter(
      (item) => item.dispatchId === summary.dispatchId && item.acceptedReceiptId,
    ).length ?? 0;
  const missed = !!summary?.deniedCount && (received === 0 || summary.requiredTotal === 0);
  const current = data.deliveries.find((d) => d.id === w.currentDeliveryId);
  const history = data.deliveries.filter((d) => d.id !== w.currentDeliveryId);
  const isCreator = data.me.id === w.creator.id;
  const isAssignee = data.me.id === w.reviewer.id;
  const approve = mayReview(data, "approve");
  const reject = mayReview(data, "return");
  const canDecide =
    !evidenceBlocked(w) &&
    (approve || reject) &&
    w.reviewerActive &&
    w.state === "pending_review" &&
    current != null &&
    current.review === null &&
    current.criteriaVersion === w.criteriaVersion;
  const canAct = canDecide && isAssignee && w.execState !== "failed" && w.execState !== "conflict";

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-auto">
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 [overflow-wrap:anywhere]">
        <div>
          <div className="text-body-sm text-muted-foreground">
            <Button variant="text" size="sm" type="button" className="underline" onClick={onBack}>
              {fromWorkbench ? t`返回工作台` : t`返回任务列表`}
            </Button>
            {t` / 详情`}
            {sourceGoal && (
              <Link
                className="ms-2 inline-flex rounded-full bg-muted px-3 py-1 text-tone-jade"
                to={`/w/tasks/goals?${new URLSearchParams({ spaceId: data.space.id, goalId: sourceGoal })}`}
              >
                返回来源目标
              </Link>
            )}
          </div>
          <WorkCodes work={w} />
          <SectionHeading as="h2" variant="heading">
            {w.title}
          </SectionHeading>
          {!blind && (w.openDecisionCount ?? data.openDecisionCount) != null && (
            <TaskDecisions spaceId={data.space.id} workItemId={w.id} reload={load} />
          )}
          {w.executionState ? (
            <div className="my-3">
              <WorkDualStatusPill state={w.state} exec={w.executionState} />
            </div>
          ) : (
            <section
              aria-label="执行与交付"
              className="grid grid-cols-2 gap-x-4 gap-y-1 py-2 text-body-sm text-foreground max-sm:grid-cols-1"
            >
              <div>
                <span className="me-2 font-medium">执行进度</span>
                {dispatchSave.pending
                  ? "执行中"
                  : ({
                      not_dispatched: "已建单，尚未派发",
                      running: "执行中",
                      completed: missed
                        ? "主 Bot 已结束"
                        : w.delegations?.items.length
                          ? "已结束"
                          : "已收执行回执",
                      unverified: "执行记录待核实",
                      failed: "执行失败",
                      conflict: "交付冲突",
                    }[w.execState ?? "unverified"] ?? "执行记录待核实")}
                {!!w.delegations?.requiredTotal && (
                  <span>
                    （{w.delegations.requiredReturned}/{w.delegations.requiredTotal} 必需已交回）
                  </span>
                )}
              </div>
              <div>
                <span className="me-2 font-medium">交付验收</span>
                {
                  {
                    open: "尚未提交",
                    pending_review: "待验收",
                    returned: "已退回",
                    approved: "已通过",
                  }[w.state]
                }
              </div>
              {missed && (
                <div className="col-span-full font-medium" role="status">
                  {received === 0 ? "委派未送达" : "部分委派被拒"}（被拒 {summary.deniedCount}{" "}
                  次，成员已接收 {received}）
                </div>
              )}
            </section>
          )}
          {!blind && <TargetDocuments kind="work_order_input" id={w.id} space={data.space.id} />}
          <CollabInlineProgress work={w} spaceId={data.space.id} reload={load} />
          <div className="flex flex-wrap items-center gap-x-3">
            <WorkSupplementDrawer work={w} spaceId={data.space.id} reload={load} />
            {fiveB && <ExecutionTraceDrawer {...fiveB} />}
            {fiveB && <CrossDomainReplanDialog {...fiveB} />}
          </div>
          {!blind && <DelegationReceipts data={summary} />}
          <p className="text-body-sm">
            {w.state === "approved"
              ? "已通过验收，可查看交付物。"
              : w.execState === "failed" || w.execState === "conflict"
                ? "先核对执行进展和差异。"
                : canDecide
                  ? "请核对交付内容。"
                  : w.state === "pending_review"
                    ? "等待验收人确认。"
                    : "核对任务目标，完成后提交验收。"}
          </p>
          {!blind && w.execState === "completed" && w.executionReceipt && !dispatchSave.pending && (
            <details className="mt-2 text-body-sm text-muted-foreground">
              <summary className="cursor-pointer">主 Bot 回执详情</summary>
              <p>工作单版本 v{w.executionReceipt.revision}</p>
              <p>
                收到时间
                {new Date(w.executionReceipt.at).toLocaleString()}
              </p>
              <p>执行回执已收到</p>
            </details>
          )}
          {!blind && !w.allowedActions && <WorkActions work={w} />}
        </div>
        <div className="flex gap-2">
          {lockedWork !== workId &&
            isCreator &&
            data.permissions.canDispatch &&
            canDispatch(w.executionState ?? w.execState) &&
            w.reviewerActive &&
            w.state === "open" &&
            (!w.source || w.allowedActions?.includes("dispatch")) &&
            !showSubmit && (
              <>
                <Button
                  variant={receipt ? "outline" : "default"}
                  disabled={busy}
                  onClick={() => (receipt ? setRepeat(receipt.digest) : dispatchSave.run())}
                >
                  {dispatchSave.pending ? "主 Bot 执行中…" : receipt ? "重新派发" : "派发给主 Bot"}
                </Button>
                {receipt && (
                  <ConfirmDialog
                    open={repeat === receipt.digest}
                    title="重新派发给主 Bot？"
                    description="已收到执行回执。再次执行可能产生额外用量和费用。"
                    busy={busy}
                    onCancel={() => setRepeat(undefined)}
                    confirmLabel="确认重新派发"
                    onConfirm={() => {
                      setRepeat(undefined);
                      dispatchSave.run();
                    }}
                  />
                )}
              </>
            )}
          {lockedWork !== workId &&
            data.permissions.canSubmit &&
            !evidenceBlocked(w) &&
            w.state !== "approved" && (
              <Button
                variant={receipt ? "default" : "outline"}
                disabled={busy}
                onClick={() => {
                  setAttempted(false);
                  submitSave.reset();
                  setShowSubmit(!showSubmit);
                }}
              >
                {showSubmit ? "收起交付表单" : receipt ? "提交交付" : t`提交验收`}
              </Button>
            )}
        </div>
      </div>

      {conflict && (
        <Notice tone="warning" className="mx-6 mt-4">
          <strong>{t`数据已变化。`}</strong> {t`其他人修改了这张工作单。请`}
          <Button
            variant="text"
            size="sm"
            type="button"
            className="mx-1 underline"
            onClick={() => void load()}
          >
            {t`刷新`}
          </Button>
          {t`后查看最新状态再操作。`}
        </Notice>
      )}

      <div className="grid gap-5 px-4 py-4 [overflow-wrap:anywhere] md:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(280px,30%)]">
        <div>
          {current ? (
            <DeliveryEvidence
              current
              delivery={current}
              space={data.space.id}
              workId={w.id}
              blind={blind}
            />
          ) : (
            <div className="mb-4">
              <SectionHeading>{t`任务目标`}</SectionHeading>
              <div className="mt-2 text-body-sm text-muted-foreground">
                <ChatMarkdown>{w.objective}</ChatMarkdown>
              </div>
              {data.deliveries.length === 0 && (
                <p className="mt-2 text-body-sm text-muted-foreground">{t`尚未提交交付物。`}</p>
              )}
            </div>
          )}
          <div className="mb-4 py-4">
            <div className="flex items-center gap-2">
              <SectionHeading className="me-auto">{t`验收`}</SectionHeading>
              {isCreator &&
                w.state !== "approved" &&
                data.permissions.canSetReviewer &&
                (choices === null ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || fetchChoices.pending}
                    onClick={() => fetchChoices.run()}
                  >
                    {t`更换验收人`}
                  </Button>
                ) : !choices.length ? (
                  <span className="text-label">{t`暂无其他候选人`}</span>
                ) : (
                  <OptionSelect
                    value=""
                    onValueChange={(v) => {
                      if (v) reviewerSave.run(v);
                    }}
                    placeholder={t`更换…`}
                    aria-label={t`选择新验收人`}
                    options={choices}
                    disabled={busy}
                    size="sm"
                  />
                ))}
            </div>
            <ReviewIdentityRows
              submitter={current?.submitter ?? null}
              submitterKind={current?.submitterKind ?? null}
              delegatedBy={current?.delegatedBy ?? null}
              me={data.me}
              reviewer={w.reviewer}
              reviewerActive={w.reviewerActive}
            />
            <dl className="mt-2 text-body-sm">
              <div className="flex gap-2">
                <dt className="w-28 shrink-0 text-muted-foreground">{t`验收标准`}</dt>
                <dd>
                  <ChatMarkdown>{w.criteria}</ChatMarkdown>
                </dd>
              </div>
            </dl>

            {canAct && reject && (
              <Field className="mt-3">
                <FieldLabel className="text-label text-muted-foreground" htmlFor="reject-reason">
                  {t`退回理由（退回必填）`}
                </FieldLabel>
                <Textarea
                  id="reject-reason"
                  maxLength={limits.reason}
                  disabled={busy}
                  aria-invalid={reasonTouched && Boolean(reasonError)}
                  aria-describedby={
                    reasonTouched && reasonError ? "reject-reason-error" : undefined
                  }
                  onBlur={() => touchReason(true)}
                  rows={2}
                  value={reason}
                  onChange={(e) => {
                    touchReason(true);
                    clearRequestId("review-return");
                    setReason(e.target.value);
                  }}
                />
                {reasonTouched && reasonError && (
                  <FieldError id="reject-reason-error">{reasonError}</FieldError>
                )}
              </Field>
            )}
            {w.state !== "approved" &&
              (canAct && approve !== reject ? (
                <Button
                  size="sm"
                  disabled={busy || (reject && !!reasonError)}
                  onClick={() => reviewSave.run({ decision: approve ? "approve" : "return" })}
                >
                  {approve ? t`验收通过` : t`驳回并退回`}
                </Button>
              ) : (
                <DecisionButtons
                  me={data.me}
                  reviewer={w.reviewer}
                  canReview={canDecide}
                  pendingReview={w.state === "pending_review"}
                  hasDelivery={current != null}
                  execState={w.execState}
                  busy={busy}
                  reason={reasonError ? "" : reason}
                  onRefresh={() => void load()}
                  onApprove={() => reviewSave.run({ decision: "approve" })}
                  onReturn={() => reviewSave.run({ decision: "return" })}
                />
              ))}

            {lockedWork !== workId &&
              showSubmit &&
              data.permissions.canSubmit &&
              !evidenceBlocked(w) && (
                <FieldGroup className="mt-3 gap-2 rounded-md border p-3">
                  <Field>
                    <FieldLabel
                      className="text-label text-muted-foreground"
                      htmlFor="submit-summary"
                    >
                      {t`交付摘要`}
                    </FieldLabel>
                    <Textarea
                      id="submit-summary"
                      maxLength={limits.summary}
                      disabled={busy}
                      aria-invalid={attempted && Boolean(summaryError)}
                      aria-describedby={
                        attempted && summaryError ? "submit-summary-error" : undefined
                      }
                      rows={2}
                      value={submitSummary}
                      onChange={(e) => {
                        editSubmission();
                        setSubmitSummary(e.target.value);
                      }}
                    />
                    {attempted && summaryError && (
                      <FieldError id="submit-summary-error">{summaryError}</FieldError>
                    )}
                  </Field>
                  <Field>
                    <FieldLabel
                      className="text-label text-muted-foreground"
                      htmlFor="submit-version"
                    >
                      {t`版本号`}
                    </FieldLabel>
                    <Input
                      id="submit-version"
                      maxLength={limits.version}
                      disabled={busy}
                      aria-invalid={attempted && Boolean(versionError)}
                      aria-describedby={
                        attempted && versionError ? "submit-version-error" : undefined
                      }
                      value={submitVersion}
                      onChange={(e) => {
                        editSubmission();
                        setSubmitVersion(e.target.value);
                      }}
                      placeholder="v1"
                    />
                    {attempted && versionError && (
                      <FieldError id="submit-version-error">{versionError}</FieldError>
                    )}
                  </Field>
                  <Field>
                    <FieldLabel
                      className="text-label text-muted-foreground"
                      htmlFor="submit-evidence"
                    >
                      {t`交付证据`}
                    </FieldLabel>
                    <Textarea
                      id="submit-evidence"
                      maxLength={limits.evidence}
                      disabled={busy}
                      aria-invalid={attempted && Boolean(evidenceError)}
                      aria-describedby={
                        attempted && evidenceError ? "submit-evidence-error" : undefined
                      }
                      rows={3}
                      value={submitEvidence}
                      onChange={(e) => {
                        editSubmission();
                        setSubmitEvidence(e.target.value);
                      }}
                    />
                    {attempted && evidenceError && (
                      <FieldError id="submit-evidence-error">{evidenceError}</FieldError>
                    )}
                  </Field>
                  {submitSave.error && !conflict && (
                    <FieldError>{submitSave.error.message}</FieldError>
                  )}
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        setAttempted(true);
                        if (!submitError) submitSave.run();
                      }}
                    >
                      {t`确认提交`}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => setShowSubmit(false)}
                    >
                      {t`取消`}
                    </Button>
                  </div>
                </FieldGroup>
              )}
          </div>

          <ExecutionPath
            key={`${workId}-${w.revision}`}
            execState={data.localExecutionEnabled === false ? undefined : w.execState}
            workId={isCreator && data.localExecutionEnabled !== false ? workId : undefined}
            spaceId={data.space.id}
            revision={w.revision}
            state={w.state}
            onLocalRoute={(locked) => {
              setLockedWork(locked ? workId : "");
              if (locked) setShowSubmit(false);
            }}
            onPrefillDelivery={
              isCreator && data.permissions.canSubmit && !evidenceBlocked(w) && !busy
                ? (summary, evidence) => {
                    setAttempted(false);
                    submitSave.reset();
                    setSubmitSummary(summary);
                    setSubmitVersion(`Orca-v${w.revision}`);
                    setSubmitEvidence(evidence);
                    setShowSubmit(true);
                  }
                : undefined
            }
          />

          {history.length > 0 && (
            <details key={w.id} className="mb-4 border-t py-3">
              <summary className="cursor-pointer text-body-sm font-medium">
                历史交付记录（{history.length}）
              </summary>
              <div className="mt-3 space-y-3">
                {history.map((d) => (
                  <DeliveryEvidence
                    key={d.id}
                    delivery={d}
                    space={data.space.id}
                    workId={w.id}
                    blind={blind}
                  />
                ))}
              </div>
            </details>
          )}

          <div className="torch-card-elevated rounded-xl p-5">
            <SectionHeading>{t`执行进展`}</SectionHeading>
            <div className="mt-2 space-y-1.5">
              {data.events.map((e) => (
                <div
                  key={`${e.revision}-${e.at}`}
                  className="relative ms-1 flex gap-3 border-s-2 border-tone-jade/30 py-2 ps-4 text-body-sm before:absolute before:top-3 before:-start-[5px] before:size-2 before:rounded-full before:bg-tone-jade"
                >
                  <time className="shrink-0 text-muted-foreground">
                    {new Date(e.at).toLocaleString("zh-CN", {
                      month: "numeric",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </time>
                  <span>
                    {actionLabels[e.action] ?? e.action}，{e.actor.name}
                    {e.actorKind === "bot" ? t`（Bot）` : ""}
                    {e.previousReviewer && e.reviewer && e.previousReviewer.id !== e.reviewer.id
                      ? t`（${e.previousReviewer.name} → ${e.reviewer.name}）`
                      : ""}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <aside
          className="torch-card-elevated h-fit space-y-4 rounded-2xl p-5"
          aria-label="任务信息"
        >
          <div className="flex items-center justify-between">
            <SectionHeading variant="title">任务信息</SectionHeading>
            <Badge variant={stateTone[w.state]}>{stateLabels[w.state]}</Badge>
          </div>
          {current && (
            <div className="space-y-1 text-body-sm">
              <SectionHeading variant="label">{t`任务目标`}</SectionHeading>
              <ChatMarkdown>{w.objective}</ChatMarkdown>
            </div>
          )}
          <dl className="divide-y divide-border text-body-sm">
            {[
              ["所在空间", home?.id === data.space.id ? home?.name : data.space.name],
              ["创建人", w.creator.name],
              ["主 Bot", w.leadBot.name],
              ["范围", w.scope],
              ["交付物", w.deliverable],
            ].map(([label, value]) => (
              <div className="flex justify-between gap-4 py-3" key={label}>
                <dt className="shrink-0 text-muted-foreground">{label}</dt>
                <dd className="text-end">
                  {label === "范围" || label === "交付物" ? (
                    <ChatMarkdown>{value ?? ""}</ChatMarkdown>
                  ) : (
                    value
                  )}
                </dd>
              </div>
            ))}
            <div className="flex justify-between gap-4 py-3">
              <dt className="shrink-0 text-muted-foreground">创建来源</dt>
              <dd>
                {w.source && w.sourceGroupId ? (
                  <Link
                    className="text-body-sm underline"
                    to={`/w/messages?${new URLSearchParams({ spaceId: data.space.id, group: w.sourceGroupId, messageId: w.source.messageId })}`}
                  >
                    {t`查看原群消息`}
                  </Link>
                ) : (
                  <p className="mt-1 text-body-sm text-muted-foreground">
                    {w.source ? t`群消息` : t`无可见关联来源`}
                  </p>
                )}
              </dd>
            </div>
            {projectId === data.space.id && (
              <ProjectLeads key={projectId} uid={data.me.id} projectId={projectId} />
            )}
          </dl>
        </aside>
      </div>
    </div>
  );
}

function DeliveryEvidence({
  delivery: d,
  space,
  workId,
  blind,
  current = false,
}: {
  delivery: Delivery;
  space: string;
  workId: string;
  blind: boolean;
  current?: boolean;
}) {
  const { t } = useLingui();
  return (
    <article
      aria-label={current ? "当前批次交付" : "历史批次交付"}
      className="min-w-0 rounded-xl bg-muted/65 p-4 wrap-anywhere"
    >
      <div className="mb-2 flex flex-wrap items-center gap-2 text-label text-muted-foreground">
        {current && <Badge variant="gold">当前批次</Badge>}
        <strong className="text-body-sm text-foreground">第 {d.batchNo} 批</strong>
        <dl className="flex gap-1">
          <dt>{t`交付版本`}</dt>
          <dd>{d.version}</dd>
        </dl>
        <span>验收标准 v{d.criteriaVersion}</span>
        <time className="ms-auto" dateTime={d.submittedAt}>
          {new Date(d.submittedAt).toLocaleString("zh-CN")} 提交
        </time>
        {d.review && (
          <span>
            {d.review.reviewer.name} 于 {new Date(d.review.reviewedAt).toLocaleString("zh-CN")} 审批
          </span>
        )}
      </div>
      {d.review && (
        <span
          className={`rounded-full px-2 py-0.5 text-label ${
            d.review.decision === "approve"
              ? "bg-success/10 text-foreground"
              : "bg-destructive/10 text-foreground"
          }`}
        >
          {d.review.decision === "approve" ? t`已通过` : t`已退回`}
        </span>
      )}
      {!current && (
        <p className="mt-1 text-label text-muted-foreground">
          {t`提交人 ${d.submitter.name}`}
          {d.submitterKind === "bot" ? t`（Bot 代交）` : ""}
          {d.delegatedBy ? t`，发起人 ${d.delegatedBy.name}` : ""}
        </p>
      )}
      <p className="mt-1 whitespace-pre-wrap text-body-sm">{d.summary}</p>
      {!blind && (
        <TargetDocuments
          kind="work_delivery_t32"
          id={d.id}
          workId={workId}
          space={space}
          batch={d.batchNo}
          version={d.criteriaVersion}
        />
      )}
      {d.evidence && (
        <p className="mt-2 whitespace-pre-wrap border-s-2 border-tone-sky/40 ps-3 text-body-sm text-muted-foreground">
          {d.evidence}
        </p>
      )}
      {d.review?.reason && (
        <p className="mt-1 text-label text-muted-foreground">{t`退回理由：${d.review.reason}`}</p>
      )}
    </article>
  );
}
