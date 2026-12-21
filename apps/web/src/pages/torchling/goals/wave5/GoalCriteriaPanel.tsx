import {
  Button,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  SectionHeading,
  Textarea,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, CircleDashed, LockKeyhole } from "lucide-react";
import { useState } from "react";
import { Notice } from "../../../../components/Notice";
import { useSave } from "../../../../lib/query/query";
import {
  displayText,
  fetchWorkItems,
  useRequestId,
  WaveError,
  workScheduleKey,
} from "../../connected/wave5/schedule-work-api";
import { usableCriterion } from "../client";
import { GoalCompletionDialog } from "./GoalCompletionDialog";
import { GoalMilestoneStrip } from "./GoalMilestoneStrip";
import type { Criterion, EvidenceWrite, GoalAddress, Readiness } from "./goal-v2-api";
import { getReadiness, goalRights, restricted, writeEvidence } from "./goal-v2-api";

type Props = {
  uid: string;
  address: GoalAddress;
  active: boolean;
  revision: number;
  busy: boolean;
};
export function GoalCriteriaPanel(props: Props) {
  const { uid, address, revision } = props;
  const query = useQuery({
    queryKey: ["torchling", "goals", uid, address.spaceId, "readiness", address.goalId, revision],
    queryFn: ({ signal }) => getReadiness(address, signal),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: (q) =>
      !(q.state.error instanceof WaveError && q.state.error.status === 404),
  });
  const viewerTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const schedule = useQuery({
    queryKey: [
      ...workScheduleKey,
      uid,
      address.spaceId,
      viewerTz,
      "goal",
      address.goalId,
      revision,
    ],
    enabled: query.isSuccess && query.data.goalRevision === revision && !query.data.milestones,
    queryFn: async ({ signal }) => {
      const { layers, spaceTimezone } = await fetchWorkItems(
        uid,
        undefined,
        undefined,
        viewerTz,
        signal,
        address.spaceId,
      );
      const goal = [...(layers.goalDue ?? []), ...(layers.unscheduled ?? [])].find(
        (i) => i.goalId === address.goalId && !i.workId && i.spaceId === address.spaceId,
      );
      const milestones = (layers.milestones ?? [])
        .flatMap((m) =>
          m.goalId === address.goalId &&
          m.spaceId === address.spaceId &&
          m.milestoneId &&
          m.plannedLocalDate &&
          m.spaceTz
            ? [
                {
                  milestoneId: m.milestoneId,
                  title: m.title ?? "里程碑",
                  plannedLocalDate: m.plannedLocalDate,
                  spaceTz: m.spaceTz,
                  dateVersion: m.dateVersion,
                },
              ]
            : [],
        )
        .sort((a, b) => a.plannedLocalDate.localeCompare(b.plannedLocalDate));
      return {
        milestones,
        spaceTimezone: goal?.spaceTimezone ?? spaceTimezone ?? query.data?.spaceTimezone,
        dateVersion: goal?.dateVersion,
        dueLocalDate: goal?.dueLocalDate,
        dueSpaceTz: goal?.dueSpaceTz,
        canReschedule: goal?.canReschedule === true,
      };
    },
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: "always",
  });
  if (query.isPending) return <p role="status">正在核对达成条件…</p>;
  if (query.isError || query.data.goalRevision !== revision) {
    const status = query.error instanceof WaveError ? query.error.status : undefined;
    const retry = (
      <Button variant="text" disabled={query.isFetching} onClick={() => void query.refetch()}>
        重新读取
      </Button>
    );
    if (status === 403 || status === 409 || !query.isError)
      return (
        <Notice tone="warning">
          {status === 403
            ? "当前无权核对达成条件。"
            : status === 409
              ? "目标版本已变化，请重新打开目标。"
              : "达成条件与当前目标不一致，请重新打开目标。"}
          {retry}
        </Notice>
      );
    return (
      <div
        role="status"
        className="flex flex-wrap items-center gap-2 text-body-sm text-muted-foreground"
      >
        暂时无法核对达成条件。{retry}
      </div>
    );
  }
  return (
    <Criteria
      {...props}
      key={JSON.stringify([uid, address, revision, query.data.criteriaVersion])}
      data={{
        ...query.data,
        ...(!query.data.milestones && schedule.isSuccess && !schedule.isFetching
          ? schedule.data
          : {}),
      }}
      refresh={() => void query.refetch()}
      busy={props.busy || query.isFetching}
    />
  );
}
type Editor =
  | { kind: "verify" | "withdraw" | "submit"; criterion: Criterion }
  | { kind: "supplement" };
function Criteria({
  data,
  uid,
  address,
  active,
  refresh,
  busy,
}: Props & { data: Readiness; refresh: () => void }) {
  const [editor, edit] = useState<Editor>();
  const requestId = useRequestId();
  const rights = goalRights(data);
  const save = useSave({
    save: (input: EvidenceWrite) => writeEvidence(address, input, requestId([uid, address, input])),
    stale: [["torchling", "goals", uid, address.spaceId], workScheduleKey],
    onSaved: () => edit(undefined),
    onFailed: refresh,
    failed: "未能更新达成条件。",
  });
  const pending = busy || save.pending;
  const passed = data.criteria.filter(
    (c) =>
      !restricted(c) &&
      (c.status === "passed" || c.evidence?.decision === "passed") &&
      !c.evidence?.withdrawn,
  );
  const missing = data.criteria.filter(
    (c) => !restricted(c) && (c.status === "missing" || c.evidence?.withdrawn),
  );
  const hidden = data.criteria.filter(restricted);
  const openTasks = data.requiredTasks?.filter(
    (t) => t.reviewDecision !== "approve" || !t.currentDeliveryId,
  );
  return (
    <div className="min-w-0 space-y-5 wrap-anywhere">
      <GoalMilestoneStrip {...{ data, uid, address, active, refresh }} />
      <section className="space-y-3 border-t pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <SectionHeading variant="title">达成条件</SectionHeading>
          <span className="me-auto text-body-sm text-muted-foreground">
            已核验 {passed.length} / {data.criteria.length}
          </span>
          {active &&
            rights.supplement &&
            data.threadId &&
            data.criteria.every((row) => row.criterionKey && row.requiredWorkIds) && (
              <Button
                variant="ghost"
                disabled={pending || !!editor}
                onClick={() => edit({ kind: "supplement" })}
              >
                补充条件
              </Button>
            )}
          {active && rights.complete && (
            <GoalCompletionDialog
              {...{ data, uid, address, refresh }}
              disabled={pending || !!editor}
            />
          )}
        </div>
        {!data.criteria.length && <p>暂未配置可核对的达成条件。</p>}
        {!!missing.length && (
          <p className="text-body-sm text-foreground">
            仍缺 {missing.length} 项证据，工作单全部验收后也需单独完成目标。
          </p>
        )}
        {!!hidden.length && (
          <p className="text-body-sm text-muted-foreground">
            有 {hidden.length} 项证据受限，请联系有权核验的同事。
          </p>
        )}
        {data.requiredTasksReady === false && !openTasks?.length && (
          <p className="text-body-sm">仍有必需任务尚未通过验收或暂不可核对。</p>
        )}
        {!!openTasks?.length && (
          <p className="text-body-sm">还有 {openTasks.length} 项必需任务未获批准。</p>
        )}
        <div className="divide-y">
          {data.criteria.map((c) => {
            const e = c.evidence;
            const locked = restricted(c);
            const visible = !locked && e && !e.withdrawn;
            const done = passed.includes(c);
            const Icon = locked ? LockKeyhole : done ? CheckCircle2 : CircleDashed;
            const status = locked
              ? "证据受限"
              : done
                ? "核验通过"
                : missing.includes(c)
                  ? "缺少证据"
                  : e?.decision === "rejected" || c.status === "rejected"
                    ? "已退回"
                    : "待核验";
            return (
              <article key={c.criterionId} className="flex flex-wrap items-center gap-3 py-4">
                <Icon size={18} className={done ? "text-primary" : "text-muted-foreground"} />
                <div className="min-w-36 flex-1">
                  <p className="font-medium">{displayText(c.title)}</p>
                  <p className="text-body-sm text-muted-foreground">
                    {displayText(c.evidenceRequirement)}
                  </p>
                  {visible && (
                    <p className="mt-1 text-label">
                      {displayText(e.artifactName) || "证据"} · 第 {e.evidenceVersion} 版
                    </p>
                  )}
                </div>
                <span className="text-body-sm">{status}</span>
                {active && !locked && (
                  <div className="flex flex-wrap gap-1">
                    {rights.submit && (
                      <Button
                        variant="outline"
                        disabled={pending || !!editor}
                        onClick={() => edit({ kind: "submit", criterion: c })}
                      >
                        {visible ? "替换证据" : "提交证据"}
                      </Button>
                    )}
                    {visible && e.canWithdraw && (
                      <Button
                        variant="ghost"
                        disabled={pending || !!editor}
                        onClick={() => edit({ kind: "withdraw", criterion: c })}
                      >
                        撤回
                      </Button>
                    )}
                    {visible && rights.verify && !done && (
                      <Button
                        variant="secondary"
                        disabled={pending || !!editor}
                        onClick={() => edit({ kind: "verify", criterion: c })}
                      >
                        核验
                      </Button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
        {active && editor && (
          <EvidenceForm
            {...{ data, editor, pending }}
            close={() => edit(undefined)}
            run={save.run}
          />
        )}
      </section>
    </div>
  );
}
function EvidenceForm({
  editor,
  data,
  run,
  pending,
  close,
}: {
  editor: Editor;
  data: Readiness;
  run: (input: EvidenceWrite) => void;
  pending: boolean;
  close: () => void;
}) {
  const [reason, setReason] = useState("");
  const [label, setLabel] = useState("");
  const [selected, select] = useState<NonNullable<Readiness["artifacts"]>[number]>();
  const [date, setDate] = useState("");
  const { criteriaVersion } = data;
  const rights = goalRights(data);
  const c = editor.kind !== "supplement" ? editor.criterion : undefined;
  const current = data.criteria.find((item) => item.criterionId === c?.criterionId);
  const evidence = current?.evidence;
  const binding =
    current &&
    evidence &&
    !restricted(current) &&
    !evidence.withdrawn &&
    evidence.evidenceId === c?.evidence?.evidenceId &&
    evidence.evidenceVersion === c?.evidence?.evidenceVersion
      ? {
          criterionId: current.criterionId,
          criteriaVersion,
          evidenceId: evidence.evidenceId,
          evidenceVersion: evidence.evidenceVersion,
        }
      : undefined;
  const files = data.artifacts ?? [];
  const file = files.find(
    (f) =>
      f.artifactRef === selected?.artifactRef &&
      f.sourceWorkId === selected?.sourceWorkId &&
      f.sourceDeliveryId === selected?.sourceDeliveryId &&
      f.sourceCwfDeliveryId === selected?.sourceCwfDeliveryId &&
      f.artifactVersion === selected?.artifactVersion &&
      f.contentDigest === selected?.contentDigest &&
      /^[0-9a-f]{64}$/.test(f.contentDigest),
  );
  const title = editor.kind === "supplement" ? "补充条件" : displayText(c?.title);
  return (
    <FieldGroup className="border-t pt-4">
      <SectionHeading variant="label">{title}</SectionHeading>
      {editor.kind === "submit" ? (
        <>
          <Field>
            <FieldLabel htmlFor="goal-artifact">已获准的成果版本</FieldLabel>
            {files.length ? (
              <OptionSelect
                id="goal-artifact"
                aria-label="成果版本"
                placeholder="选择成果"
                value={file ? String(files.indexOf(file)) : null}
                onValueChange={(v) => select(files[Number(v)])}
                options={files.map((f, i) => ({
                  label: [
                    displayText(f.name) || `获准成果 ${i + 1}`,
                    displayText(f.artifactVersion),
                    displayText(f.sourceLabel),
                    displayText(f.taskNo),
                  ]
                    .filter(Boolean)
                    .join(" · "),
                  value: String(i),
                }))}
              />
            ) : (
              <p className="text-body-sm">暂无可引用成果，请先提交交付物或申请文件读取权限。</p>
            )}
          </Field>
          <Button
            disabled={pending || !rights.submit || !file || !current || restricted(current)}
            onClick={() => {
              if (file && current)
                run({
                  kind: "submit",
                  criteriaVersion,
                  criterionId: current.criterionId,
                  artifactRef: file.artifactRef,
                  artifactVersion: file.artifactVersion,
                  contentDigest: file.contentDigest,
                  sourceWorkId: file.sourceWorkId,
                  sourceDeliveryId: file.sourceDeliveryId,
                  sourceCwfDeliveryId: file.sourceCwfDeliveryId,
                  sourceDispatchId: file.sourceDispatchId,
                  sourceAttemptId: file.sourceAttemptId,
                  slotKey: file.slotKey,
                });
            }}
          >
            确认提交此版本
          </Button>
        </>
      ) : (
        <>
          {editor.kind === "supplement" && (
            <>
              <Field>
                <FieldLabel htmlFor="condition">达成条件</FieldLabel>
                <Input
                  id="condition"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  maxLength={160}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="mile-date">里程碑日期（可选）</FieldLabel>
                <Input
                  type="date"
                  id="mile-date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </Field>
            </>
          )}
          <Field>
            <FieldLabel htmlFor="goal-reason">
              {editor.kind === "supplement"
                ? "所需证据"
                : editor.kind === "withdraw"
                  ? "撤回原因"
                  : "核验意见"}
            </FieldLabel>
            <Textarea
              id="goal-reason"
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            {editor.kind === "supplement" ? (
              <Button
                disabled={
                  pending ||
                  !rights.supplement ||
                  !data.threadId ||
                  (!!date && !data.spaceTimezone && !data.dueSpaceTz) ||
                  data.criteria.length >= 64 ||
                  data.criteria.some((row) => !row.criterionKey || !row.requiredWorkIds) ||
                  !usableCriterion(label) ||
                  !usableCriterion(reason)
                }
                onClick={() => {
                  if (!data.threadId) return;
                  const criteria = data.criteria.map((row) => ({
                    criterionKey: row.criterionKey ?? "",
                    requiredWorkIds: row.requiredWorkIds ?? [],
                    title: row.title,
                    evidenceRequirement: row.evidenceRequirement,
                  }));
                  criteria.push({
                    criterionKey: `condition_${criteriaVersion}_${criteria.length}`,
                    title: label,
                    requiredWorkIds: [],
                    evidenceRequirement: reason,
                  });
                  run({
                    kind: "supplement",
                    expectedRevision: data.goalRevision,
                    threadId: data.threadId,
                    diffSummary: `补充条件「${label}」${date ? `，里程碑日期 ${date}` : ""}`,
                    expectedCriteriaVersion: criteriaVersion,
                    criteria,
                    ...(date
                      ? {
                          milestones: [
                            {
                              title: label,
                              plannedLocalDate: date,
                              spaceTz: data.spaceTimezone ?? data.dueSpaceTz ?? "",
                            },
                          ],
                        }
                      : {}),
                  });
                }}
              >
                确认补充
              </Button>
            ) : editor.kind === "withdraw" ? (
              <Button
                disabled={pending || !evidence?.canWithdraw || !binding || !reason.trim()}
                onClick={() => binding && run({ kind: "withdraw", ...binding, reason })}
              >
                确认撤回
              </Button>
            ) : (
              (["passed", "rejected"] as const).map((decision) => (
                <Button
                  key={decision}
                  variant={decision === "passed" ? "default" : "outline"}
                  disabled={pending || !rights.verify || !binding || !reason.trim()}
                  onClick={() => binding && run({ kind: "verify", ...binding, decision, reason })}
                >
                  {decision === "passed" ? "核验通过" : "退回补证"}
                </Button>
              ))
            )}
          </div>
        </>
      )}
      <Button variant="ghost" disabled={pending} onClick={close}>
        取消
      </Button>
    </FieldGroup>
  );
}
