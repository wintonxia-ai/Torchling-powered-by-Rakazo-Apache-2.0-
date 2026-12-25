import type { Routine } from "@rakazo/contracts";
import type { CronLabels } from "@rakazo/core";
import { formatCron, isOneShotRoutineCrons } from "@rakazo/core";
import { Badge, Button, Spinner, Switch } from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Clock, Plus, Repeat } from "lucide-react";
import { useMemo, useState } from "react";
import { useSpaceQueries } from "../../lib/query/query";
import type { useSpaceRpc } from "../../lib/query/space-rpc";

export type BotRoutinesRpc = Pick<ReturnType<typeof useSpaceRpc>["routines"], "list" | "update">;

export interface BotRoutineListState {
  routines: Routine[];
  loaded: boolean;
  runningRoutineId?: string;
  onCreate?: () => void;
  onEdit?: (routine: Routine) => void;
  onOpenAll?: () => void;
  onStop?: () => void;
  onToggle?: (routine: Routine, active: boolean) => void;
}

export interface BotRoutineCardProps {
  botId: string;
  /** Strictly false in read-only and supervision modes. */
  editable: boolean;
  routineList?: BotRoutineListState;
  routinesRpc?: Partial<BotRoutinesRpc>;
  allowRemoteRead?: boolean;
}

const MAX_VISIBLE_ROUTINES = 4;

const ZH_CRON_LABELS: CronLabels = {
  oneTime: "单次执行",
  everyHour: "每小时",
  cron: "定时执行",
  everyDay: "每天",
  weekdays: "工作日",
  weekends: "周末",
  everyMonday: "每周一",
  monthly: "每月",
  weekdayNames: ["周日", "周一", "周二", "周三", "周四", "周五", "周六"],
  interval: (n, unit) => {
    const unitLabel = unit === "minutes" ? "分钟" : unit === "hours" ? "小时" : "天";
    return { lead: "", detail: `每 ${n} ${unitLabel}` };
  },
  atTime: (time) => time,
  atTimes: (clocks) => clocks.join("、"),
  onThe1stAt: (time) => `每月 1 日 ${time}`,
  onDayAt: (day, time) => `每月 ${day} 日 ${time}`,
  hourAtMinute: (minute) => `每小时 :${String(minute).padStart(2, "0")}`,
  hoursAtMinute: (hours, minute) => `每 ${hours} 小时 :${String(minute).padStart(2, "0")}`,
  daySpan: (fromName, toName) => `${fromName}至${toName}`,
  everyDays: (names) => `每${names.join("、")}`,
};

function finishedOneShot(routine: Routine): boolean {
  return (
    !routine.active &&
    isOneShotRoutineCrons(routine.crons) &&
    !routine.nextRunAt &&
    Boolean(routine.lastRunAt)
  );
}

function formatRoutineSummary(routine: Routine): string {
  if (!routine.active) return "已暂停";
  const parts: string[] = routine.crons.map((cron) => formatCron(cron, ZH_CRON_LABELS));
  if (routine.watch) parts.push("内容变更时");
  if (routine.messageProvider) parts.push("收到消息时");
  if (routine.emailSenders) parts.push("收到邮件时");
  if (routine.webhookEnabled) parts.push("外部事件触发");
  if (routine.githubEnabled) parts.push("代码事件触发");
  return parts.length > 0 ? parts.join(" · ") : "已开启";
}

function sortRoutines(routines: readonly Routine[]): Routine[] {
  const rank = (routine: Routine) => {
    if (!routine.active) return Number.POSITIVE_INFINITY;
    return routine.nextRunAt ? Date.parse(routine.nextRunAt) : Number.MAX_SAFE_INTEGER - 1;
  };
  return [...routines].sort((a, b) => rank(a) - rank(b));
}

export function BotRoutineCard({
  botId,
  editable,
  routineList,
  routinesRpc,
  allowRemoteRead = true,
}: BotRoutineCardProps) {
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const listOptions = queries.routines.list.queryOptions({ input: { botId } });
  const shouldQuery = !routineList && allowRemoteRead && Boolean(routinesRpc?.list);
  const query = useQuery({
    ...listOptions,
    queryFn: routinesRpc?.list
      ? ({ signal }) => routinesRpc.list!({ botId }, { signal })
      : listOptions.queryFn,
    enabled: shouldQuery,
    retry: false,
  });

  const fallbackToggle = useMutation({
    mutationFn: async ({ routine, active }: { routine: Routine; active: boolean }) => {
      if (!editable || !routinesRpc?.update) throw new Error("当前不可修改例行任务");
      return routinesRpc.update({ routineId: routine.id, active });
    },
    onMutate: ({ routine }) => {
      setToggleError(null);
      setTogglingId(routine.id);
    },
    onSuccess: (updated) => {
      queryClient.setQueryData<Routine[]>(listOptions.queryKey, (current) =>
        (current ?? []).map((item) => (item.id === updated.id ? updated : item)),
      );
    },
    onError: () => {
      setToggleError("例行任务状态更新失败，请稍后重试。");
    },
    onSettled: () => {
      setTogglingId(null);
    },
  });

  const routines = routineList ? routineList.routines : (query.data ?? []);
  const loaded = routineList ? routineList.loaded : !shouldQuery || query.isFetched;
  const sorted = useMemo(() => sortRoutines(routines), [routines]);
  const visible = sorted.slice(0, MAX_VISIBLE_ROUTINES);
  const activeCount = routines.filter((item) => item.active).length;

  const canToggle = editable && Boolean(routineList?.onToggle || routinesRpc?.update);
  const canCreate = editable && Boolean(routineList?.onCreate);
  const canOpenAll = editable && Boolean(routineList?.onOpenAll);

  function handleToggle(routine: Routine, active: boolean) {
    if (!editable) return;
    setToggleError(null);
    if (routineList?.onToggle) {
      routineList.onToggle(routine, active);
      return;
    }
    if (routinesRpc?.update) {
      fallbackToggle.mutate({ routine, active });
    }
  }

  return (
    <section
      aria-label="例行任务"
      data-testid="workbench-routine-card"
      className="space-y-2.5 rounded-xl border bg-card/85 p-3.5 text-body-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Repeat aria-hidden className="size-4 shrink-0 text-tone-sky" />
          <span className="truncate font-semibold text-foreground">例行任务</span>
          {loaded && routines.length > 0 && (
            <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
              {activeCount}/{routines.length}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!editable ? (
            <Badge variant="outline" className="text-caption">
              只读
            </Badge>
          ) : (
            <>
              {canOpenAll && routines.length > 0 && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  data-testid="workbench-routine-manage"
                  onClick={routineList?.onOpenAll}
                  className="h-7 px-2 text-caption text-muted-foreground hover:text-foreground"
                >
                  查看全部
                </Button>
              )}
              {canCreate && (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  data-testid="workbench-routine-create"
                  onClick={routineList?.onCreate}
                  className="h-7 px-2 text-caption"
                >
                  <Plus aria-hidden className="size-3" />
                  新建
                </Button>
              )}
            </>
          )}
        </div>
      </div>

      {!loaded ? (
        <div className="flex items-center gap-2 py-1 text-label text-muted-foreground">
          <Spinner aria-hidden className="size-3.5" />
          <span>正在读取例行任务…</span>
        </div>
      ) : visible.length === 0 ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-dashed bg-muted/35 px-3 py-2.5 text-label text-muted-foreground">
          <span>暂无例行任务</span>
          {canCreate && (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              data-testid="workbench-routine-empty-create"
              onClick={routineList?.onCreate}
            >
              <Plus aria-hidden className="size-3" />
              新建任务
            </Button>
          )}
        </div>
      ) : (
        <ul data-testid="workbench-routine-list" className="space-y-1.5">
          {visible.map((routine) => {
            const running = routineList?.runningRoutineId === routine.id;
            const summary = running ? "正在执行" : formatRoutineSummary(routine);
            return (
              <li
                key={routine.id}
                data-testid="workbench-routine-row"
                className="flex items-center justify-between gap-2 rounded-lg bg-muted/45 px-2.5 py-2"
              >
                {editable && routineList?.onEdit ? (
                  <button
                    type="button"
                    data-testid="workbench-routine-open"
                    onClick={() => routineList.onEdit?.(routine)}
                    className="flex min-w-0 flex-1 items-start gap-2 text-left hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <Clock aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-label font-medium text-foreground">
                        {routine.name}
                      </span>
                      <span
                        className={`block truncate text-caption ${running ? "text-tone-gold" : "text-muted-foreground"}`}
                      >
                        {summary}
                      </span>
                    </span>
                  </button>
                ) : (
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <Clock aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-label font-medium text-foreground">
                        {routine.name}
                      </p>
                      <p
                        className={`truncate text-caption ${running ? "text-tone-gold" : "text-muted-foreground"}`}
                      >
                        {summary}
                      </p>
                    </div>
                  </div>
                )}

                {canToggle ? (
                  <Switch
                    checked={routine.active}
                    disabled={finishedOneShot(routine) || togglingId === routine.id}
                    aria-label={`启停例行任务 ${routine.name}`}
                    onCheckedChange={(checked) => handleToggle(routine, checked)}
                  />
                ) : (
                  <Badge variant="outline" className="shrink-0 text-caption">
                    {routine.active ? "已开启" : "已暂停"}
                  </Badge>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {routines.length > MAX_VISIBLE_ROUTINES && canOpenAll && (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          data-testid="workbench-routine-more"
          onClick={routineList?.onOpenAll}
          className="w-full justify-center text-caption text-muted-foreground"
        >
          查看全部 {routines.length} 条例行任务
          <ChevronRight aria-hidden className="size-3.5" />
        </Button>
      )}

      {toggleError && (
        <p role="alert" className="text-label text-destructive">
          {toggleError}
        </p>
      )}
    </section>
  );
}
