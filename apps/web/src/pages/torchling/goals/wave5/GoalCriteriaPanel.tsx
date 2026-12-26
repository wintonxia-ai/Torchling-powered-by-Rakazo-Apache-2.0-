import { Button, SectionHeading } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, CircleDashed, LockKeyhole, MessagesSquare } from "lucide-react";
import { Notice } from "../../../../components/Notice";
import {
  displayText,
  fetchWorkItems,
  WaveError,
  workScheduleKey,
} from "../../connected/wave5/schedule-work-api";
import { GoalCompletionDialog } from "./GoalCompletionDialog";
import { GoalMilestoneStrip } from "./GoalMilestoneStrip";
import type { GoalAddress, Readiness } from "./goal-v2-api";
import { getReadiness, goalRights, restricted } from "./goal-v2-api";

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
function Criteria({
  data,
  uid,
  address,
  active,
  refresh,
  busy,
}: Props & { data: Readiness; refresh: () => void }) {
  const rights = goalRights(data);
  const pending = busy;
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
          <SectionHeading variant="title">阶段差距看板</SectionHeading>
          <span className="me-auto text-body-sm text-muted-foreground">
            已核验 {passed.length} / {data.criteria.length}
          </span>
          {active && rights.complete && (
            <GoalCompletionDialog {...{ data, uid, address, refresh }} disabled={pending} />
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
        <div className="divide-y divide-border/60">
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
                      {displayText(e.artifactName) || "证据"} 第 {e.evidenceVersion} 版
                    </p>
                  )}
                </div>
                <span className="text-body-sm">{status}</span>
              </article>
            );
          })}
        </div>
        <p className="flex items-center gap-2 text-body-sm text-muted-foreground">
          <MessagesSquare className="size-4" />
          在对话中让助手核对差距或结项
        </p>
      </section>
    </div>
  );
}
