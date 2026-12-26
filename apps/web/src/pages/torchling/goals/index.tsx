import type { GoalDirectory, GoalStatus, GoalSummary } from "@rakazo/contracts";
import { Badge, Button, buttonVariants, SectionHeading, toast } from "@rakazo/ui-web";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Columns3, FolderOpen, List, MessagesSquare, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { TargetDocuments } from "../../../components/doc-host/DocumentReferencesDrawer";
import { Notice } from "../../../components/Notice";
import { useSave } from "../../../lib/query/query";
import { overviewSpaces } from "../../../shell-v3/directory";
import { botConversation } from "../../../shell-v3/registry";
import { useWorkspace } from "../../../shell-v3/workspace-context";
import { displayCode, displayText } from "../connected/wave5/schedule-work-api";
import { ConversationPickerModal } from "../tasks/ConversationPickerModal";
import { stateLabels } from "../tasks/TaskList";
import { TasksModuleShell } from "../tasks/TasksModuleShell";
import type { GoalWrite } from "./client";
import { deleteGoal, requestGoal, useGoals, useGoalsOverview } from "./client";
import { cadenceLabels, labels } from "./forms";
import { GoalCriteriaPanel } from "./wave5/GoalCriteriaPanel";

function Progress({ goal }: { goal: GoalSummary }) {
  const percent = goal.total ? Math.round((goal.completed * 100) / goal.total) : 0;
  return (
    <div className="min-w-28 space-y-1">
      <p className="flex justify-between gap-2 text-label tabular-nums">
        <span>
          任务已验收 {goal.completed}/{goal.total}
        </span>
        <span>{percent}%</span>
      </p>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label="工作单完成进度"
        aria-valuenow={percent}
      >
        <div className="h-full bg-primary" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
function Status({ status }: { status: GoalStatus }) {
  return (
    <Badge variant={status === "active" ? "jade" : status === "paused" ? "gold" : "sky"}>
      {labels[status]}
    </Badge>
  );
}
function follower(bots: { id: string; name: string }[], goal: GoalSummary & { botName?: string }) {
  return goal.botName ?? bots.find((bot) => bot.id === goal.botId)?.name ?? "跟进 Bot 不可用";
}
export function conversationPath(
  kind: GoalDirectory["kind"],
  space: string,
  goal: Pick<GoalSummary, "botId" | "id">,
) {
  const query = new URLSearchParams({ spaceId: space, goalId: goal.id });
  if (kind === "project")
    return `${botConversation(goal.botId, space)}&goalId=${encodeURIComponent(goal.id)}`;
  return `/app/${encodeURIComponent(goal.botId)}?${query}`;
}

function GoalView({
  goal,
  page,
  pending,
  run,
  onDelete,
}: {
  goal: NonNullable<ReturnType<typeof useGoals>["detail"]["data"]>;
  page: NonNullable<ReturnType<typeof useGoals>["list"]["data"]>;
  pending: boolean;
  run: (value: GoalWrite) => void;
  onDelete: () => void;
}) {
  const { data } = useWorkspace();
  const owner = goal.canEdit ?? goal.isOwner ?? !goal.allowedActions;
  const active = goal.status === "active" && owner;
  const identity = { id: goal.id, revision: goal.revision };
  const bot = page.bots.find((item) => item.id === goal.botId);
  function change(status: "active" | "paused") {
    run({ action: "transition", ...identity, status });
  }
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="min-w-0 space-y-5">
        <section className="space-y-4">
          <SectionHeading variant="title">愿景</SectionHeading>
          <p className="whitespace-pre-wrap break-words">{displayText(goal.vision)}</p>
          <SectionHeading variant="title">达成条件概述</SectionHeading>
          <p className="whitespace-pre-wrap break-words">{displayText(goal.metric)}</p>
          <TargetDocuments kind="goal_evidence" id={goal.id} space={page.spaceId} />
          <GoalCriteriaPanel
            uid={data.uid}
            revision={goal.revision}
            active={goal.status === "active"}
            busy={pending}
            address={{ spaceId: page.spaceId, goalId: goal.id }}
          />
        </section>
        <section className="space-y-3">
          <SectionHeading variant="title">关联任务进度</SectionHeading>
          {goal.rounds.length ? (
            <div className="divide-y divide-border/60">
              {goal.rounds.map((work) => (
                <Link
                  key={work.id}
                  className="flex flex-wrap items-center gap-3 py-3 hover:bg-muted/50"
                  to={`/w/tasks/list?${new URLSearchParams({ spaceId: page.spaceId, workId: work.id, fromGoal: goal.id })}`}
                >
                  <span className="font-medium">{displayText(work.title)}</span>
                  <span className="text-muted-foreground">{displayText(work.bot)}</span>
                  <span>{stateLabels[work.state]}</span>
                </Link>
              ))}
            </div>
          ) : (
            <p className="text-body-sm text-muted-foreground">尚未挂接工作单</p>
          )}
        </section>
        <section className="space-y-3">
          <SectionHeading variant="title">推进纪要</SectionHeading>
          {goal.notes.length ? (
            goal.notes.map((note) => (
              <article key={note.id} className="space-y-1 border-t border-border/60 pt-3">
                <time className="text-label text-muted-foreground">
                  {new Date(note.createdAt).toLocaleString()}
                </time>
                <p className="whitespace-pre-wrap break-words">{displayText(note.body)}</p>
              </article>
            ))
          ) : (
            <p className="text-body-sm text-muted-foreground">暂无推进纪要。请在对话中继续共创。</p>
          )}
        </section>
      </div>
      <aside className="space-y-5">
        <div className="flex items-center justify-between">
          <Status status={goal.status} />
          <span className="text-body-sm">{cadenceLabels[goal.cadence]}</span>
        </div>
        <Progress goal={goal} />
        <div>
          <SectionHeading variant="label">跟进 Bot</SectionHeading>
          <p className="mt-1 break-words font-medium">{follower(page.bots, goal)}</p>
        </div>
        {bot && (
          <Link
            className={buttonVariants({ className: "w-full" })}
            to={conversationPath(page.kind, page.spaceId, goal)}
          >
            <MessagesSquare />
            在对话中继续共创 / 调整目标
          </Link>
        )}
        {goal.status !== "achieved" ? (
          owner && (
            <div className="flex flex-wrap gap-2 border-t pt-4">
              <Button
                variant="secondary"
                disabled={pending}
                onClick={() => change(active ? "paused" : "active")}
              >
                {active ? "暂停" : "恢复"}
              </Button>
              <Button
                variant="outline"
                className="text-destructive"
                disabled={pending}
                onClick={onDelete}
              >
                <Trash2 className="size-4" />
                删除目标
              </Button>
            </div>
          )
        ) : (
          <div className="space-y-3 border-t pt-4">
            <p className="text-body-sm text-muted-foreground">
              已归档 {goal.achievedAt && new Date(goal.achievedAt).toLocaleDateString()}
            </p>
            {owner && (
              <Button
                variant="outline"
                className="text-destructive"
                disabled={pending}
                onClick={onDelete}
              >
                <Trash2 className="size-4" />
                删除目标
              </Button>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}

export function Goals() {
  const { data, activeSpaceId } = useWorkspace();
  const [search] = useSearchParams();
  return <GoalPageView key={JSON.stringify([data.uid, activeSpaceId, search.get("goalId")])} />;
}

function GoalPageView() {
  const { data, activeSpaceId } = useWorkspace();
  const [params, set] = useSearchParams();
  const id = params.get("goalId") || undefined;
  const overview = useGoalsOverview();
  const queryClient = useQueryClient();
  const selectedGoal = overview.data?.goals.find((goal) => goal.id === id);
  const spaces = overview.data?.visibleSpaces ?? overviewSpaces(data);
  const requested = selectedGoal?.spaceId ?? params.get("spaceId") ?? activeSpaceId;
  const space = spaces.find((s) => s.id === requested)?.id ?? "";

  const { key, list, detail } = useGoals(id, overview.data ? space : "");
  const filter = (params.get("status") as GoalStatus | "all" | null) ?? "all";
  const q = params.get("q") ?? "";
  const view =
    params.get("view") === "board" || params.get("view") === "spaces" ? params.get("view") : "list";
  const selectedSpaces = params.getAll("scope").filter((id) => spaces.some((s) => s.id === id));
  const gapOnly = params.get("gap") === "1";
  const [picker, setPicker] = useState(false);
  const [deleting, setDeleting] = useState<{
    id: string;
    title: string;
    goalNo?: string;
    spaceId: string;
  } | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const save = useSave({
    save: (command: GoalWrite) => requestGoal<{ id: string }>(space, null, command),
    stale: [key, ["torchling", "goals-overview", data.uid]],
    failed: "未能保存目标",
    onSaved: () => {
      void overview.refetch();
      if (id) void detail.refetch();
    },
    onFailed: () => {
      void overview.refetch();
      if (id) void detail.refetch();
    },
  });
  async function confirmDeleteGoal() {
    if (!deleting || deletePending) return;
    setDeletePending(true);
    setDeleteError(null);
    const targetId = deleting.id;
    try {
      await deleteGoal(deleting.spaceId, targetId);
      setDeleting(null);
      toast.success("目标已删除。");
      if (id === targetId) set({ spaceId: deleting.spaceId });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: key }),
        queryClient.invalidateQueries({ queryKey: ["torchling", "goals-overview"] }),
        queryClient.invalidateQueries({ queryKey: ["torchling", "schedule"] }),
      ]);
      void overview.refetch();
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "删除目标失败，请稍后重试。");
    } finally {
      setDeletePending(false);
    }
  }
  function change(field: string, value?: string | string[]) {
    const next = new URLSearchParams(params);
    next.delete(field);
    if (value) for (const item of [value].flat()) next.append(field, item);
    set(next);
  }
  const page = list.data;
  const goal = detail.data;
  const bots = overview.data?.bots ?? list.data?.bots ?? [];
  const spaceScoped = useMemo(() => {
    const rows = overview.data?.goals ?? [];
    return rows.filter((goalRow) => {
      if (selectedSpaces.length && goalRow.spaceId && !selectedSpaces.includes(goalRow.spaceId))
        return false;
      return true;
    });
  }, [overview.data?.goals, selectedSpaces]);
  const counts = {
    total: spaceScoped.length,
    active: spaceScoped.filter((goalRow) => goalRow.status === "active").length,
    paused: spaceScoped.filter((goalRow) => goalRow.status === "paused").length,
    achieved: spaceScoped.filter((goalRow) => goalRow.status === "achieved").length,
  };
  const visible = useMemo(() => {
    return spaceScoped.filter((goalRow) => {
      if (filter !== "all" && goalRow.status !== filter) return false;
      if (gapOnly && !(goalRow.missingCount || goalRow.restrictedCount)) return false;
      if (q && !`${goalRow.goalNo ?? ""} ${goalRow.title}`.toLowerCase().includes(q.toLowerCase()))
        return false;
      return true;
    });
  }, [spaceScoped, filter, gapOnly, q]);
  if (overview.isError)
    return (
      <Notice tone="error">
        {overview.error?.message ?? "无法读取目标"}
        <Button variant="ghost" onClick={() => void overview.refetch()}>
          重试
        </Button>
      </Notice>
    );
  if (id && ((!space && !overview.isPending) || list.isError || detail.isError))
    return (
      <Notice tone="error">
        {list.error?.message ?? detail.error?.message ?? "目标所在空间不可用。"}
        <Button variant="ghost" onClick={() => set({})}>
          返回列表
        </Button>
      </Notice>
    );
  if (id && (!page || !goal))
    return (
      <p role="status" className="m-auto">
        正在读取目标…
      </p>
    );
  if (id && page && goal)
    return (
      <main data-testid="goals" className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto max-w-[1520px] space-y-5 px-3 py-4 md:px-9 md:py-8">
          <Button variant="ghost" disabled={save.pending} onClick={() => set({ spaceId: space })}>
            <ArrowLeft />
            目标列表
          </Button>
          <SectionHeading as="h2" variant="heading" className="break-words">
            {[displayCode(goal.goalNo), displayText(goal.title)].join(" ")}
          </SectionHeading>
          <GoalView
            key={goal.id + goal.revision}
            goal={goal}
            page={page}
            pending={save.pending || deletePending}
            run={save.run}
            onDelete={() => {
              setDeleteError(null);
              setDeleting({
                id: goal.id,
                title: goal.title,
                goalNo: goal.goalNo,
                spaceId: page.spaceId,
              });
            }}
          />
          {deleting && (
            <ConfirmDialog
              open
              title="删除目标？"
              description="确认删除后，该目标将从列表移除并停止相关提醒，无法继续推进。"
              confirmLabel="确认删除"
              busy={deletePending}
              error={deleteError}
              onCancel={() => {
                if (deletePending) return;
                setDeleting(null);
                setDeleteError(null);
              }}
              onConfirm={() => void confirmDeleteGoal()}
            >
              <p className="break-words text-body-sm font-medium">
                {[displayCode(deleting.goalNo), displayText(deleting.title)]
                  .filter(Boolean)
                  .join(" ")}
              </p>
            </ConfirmDialog>
          )}
        </div>
      </main>
    );
  const scopeLabel = selectedSpaces.length
    ? `已选 ${selectedSpaces.length} 个空间`
    : "全部可见空间";
  const filtered = !!(selectedSpaces.length || filter !== "all" || q || gapOnly);
  const row = (goalRow: (typeof visible)[number]) => {
    const canDelete = goalRow.canEdit ?? goalRow.isOwner ?? !goalRow.allowedActions;
    const href = `?${new URLSearchParams({
      ...(goalRow.spaceId ? { spaceId: goalRow.spaceId } : space ? { spaceId: space } : {}),
      goalId: goalRow.id,
    })}`;
    return (
      <article
        key={goalRow.id}
        className={
          "flex flex-wrap items-center gap-3 py-4 " +
          (view === "board" ? "rounded-xl bg-card px-3 shadow-sm" : "")
        }
      >
        <div className="min-w-0 flex-1">
          <Link className="block truncate font-medium hover:underline" to={href}>
            {displayCode(goalRow.goalNo)} {displayText(goalRow.title)}
          </Link>
          <span className="block truncate text-label text-muted-foreground">
            {displayText(goalRow.criteriaSummary ?? goalRow.metric)}
            {goalRow.missingCount
              ? ` 缺 ${goalRow.missingCount} 项证据`
              : goalRow.restrictedCount
                ? " 证据受限"
                : ""}
          </span>
          {goalRow.spaceName ? (
            <span className="text-label text-muted-foreground">{goalRow.spaceName}</span>
          ) : null}
        </div>
        <span>{follower(bots, goalRow)}</span>
        <Progress goal={goalRow} />
        <Status status={goalRow.status} />
        {canDelete ? (
          <Button
            size="xs"
            variant="ghost"
            className="text-destructive"
            aria-label={`删除目标：${displayText(goalRow.title)}`}
            disabled={save.pending || deletePending}
            onClick={() => {
              setDeleteError(null);
              setDeleting({
                id: goalRow.id,
                title: goalRow.title,
                goalNo: goalRow.goalNo,
                spaceId: goalRow.spaceId ?? space,
              });
            }}
          >
            <Trash2 className="size-3.5" />
            删除目标
          </Button>
        ) : null}
      </article>
    );
  };
  return (
    <div data-testid="goals" className="min-h-0 flex-1 overflow-auto">
      <TasksModuleShell
        title="目标管理"
        scopeLabel={scopeLabel}
        count={overview.isPending ? undefined : visible.length}
        unit="项目标"
        primary={
          <Button onClick={() => setPicker(true)}>
            <MessagesSquare />
            前往对话共创目标
          </Button>
        }
        statsLabel="目标状态概览"
        stats={[
          {
            id: "all",
            label: "全部",
            value: overview.isPending ? "—" : counts.total,
            pressed: filter === "all",
            onClick: () => change("status"),
          },
          {
            id: "active",
            label: "进行中",
            value: overview.isPending ? "—" : counts.active,
            pressed: filter === "active",
            onClick: () => change("status", "active"),
          },
          {
            id: "paused",
            label: "已暂停",
            value: overview.isPending ? "—" : counts.paused,
            pressed: filter === "paused",
            onClick: () => change("status", "paused"),
          },
          {
            id: "achieved",
            label: "已达成",
            value: overview.isPending ? "—" : counts.achieved,
            pressed: filter === "achieved",
            onClick: () => change("status", "achieved"),
          },
        ]}
        spaces={spaces}
        selectedSpaceIds={selectedSpaces}
        onSelectAllSpaces={() => change("scope")}
        onToggleSpace={(spaceId) =>
          change(
            "scope",
            selectedSpaces.includes(spaceId)
              ? selectedSpaces.filter((item) => item !== spaceId)
              : [...selectedSpaces, spaceId],
          )
        }
        searchLabel="搜索目标"
        searchPlaceholder="搜索目标名称或编号"
        searchValue={q}
        onSearch={(value) => change("q", value)}
        filters={
          <button
            type="button"
            className="rounded-lg px-3 py-2 text-body-sm text-muted-foreground hover:bg-muted aria-pressed:bg-accent aria-pressed:text-foreground"
            aria-pressed={gapOnly}
            onClick={() => change("gap", gapOnly ? undefined : "1")}
          >
            有缺口
          </button>
        }
        filtered={filtered}
        onClear={() => set({})}
        views={[
          {
            id: "list",
            label: "列表",
            icon: <List size={16} />,
            pressed: view === "list",
            onClick: () => change("view", "list"),
          },
          {
            id: "board",
            label: "看板",
            icon: <Columns3 size={16} />,
            pressed: view === "board",
            onClick: () => change("view", "board"),
          },
          {
            id: "spaces",
            label: "按空间分组",
            icon: <FolderOpen size={16} />,
            pressed: view === "spaces",
            onClick: () => change("view", "spaces"),
          },
        ]}
      >
        {overview.data?.degraded ? (
          <p className="text-body-sm text-muted-foreground">
            跨空间目标总览暂不可用，已按当前可见空间降级读取。
          </p>
        ) : null}
        {picker && (
          <ConversationPickerModal
            directory={data}
            close={() => setPicker(false)}
            subtitle="先和 Bot 共创目标，确认后再写入目标管理。"
          />
        )}
        {overview.isPending ? (
          <p role="status">正在读取目标…</p>
        ) : !visible.length ? (
          <p className="py-12 text-center text-muted-foreground">
            暂无{filter === "all" ? "" : `${labels[filter]}的`}目标
          </p>
        ) : view === "board" ? (
          <div className="grid gap-5 md:grid-cols-3">
            {(["active", "paused", "achieved"] as const).map((status) => (
              <section key={status} className="space-y-3">
                <SectionHeading variant="title">{labels[status]}</SectionHeading>
                {visible.filter((goalRow) => goalRow.status === status).map(row)}
              </section>
            ))}
          </div>
        ) : view === "spaces" ? (
          spaces.map((spaceRow) => {
            const items = visible.filter((goalRow) => goalRow.spaceId === spaceRow.id);
            return items.length ? (
              <section key={spaceRow.id} className="space-y-2">
                <SectionHeading variant="title">{spaceRow.name}</SectionHeading>
                <div className="divide-y divide-border/60">{items.map(row)}</div>
              </section>
            ) : null;
          })
        ) : (
          <div className="divide-y divide-border/60">{visible.map(row)}</div>
        )}
        {deleting && (
          <ConfirmDialog
            open
            title="删除目标？"
            description="确认删除后，该目标将从列表移除并停止相关提醒，无法继续推进。"
            confirmLabel="确认删除"
            busy={deletePending}
            error={deleteError}
            onCancel={() => {
              if (deletePending) return;
              setDeleting(null);
              setDeleteError(null);
            }}
            onConfirm={() => void confirmDeleteGoal()}
          >
            <p className="break-words text-body-sm font-medium">
              {[displayCode(deleting.goalNo), displayText(deleting.title)]
                .filter(Boolean)
                .join(" ")}
            </p>
          </ConfirmDialog>
        )}
      </TasksModuleShell>
    </div>
  );
}
