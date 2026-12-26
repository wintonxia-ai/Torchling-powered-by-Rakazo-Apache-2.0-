import {
  Badge,
  Button,
  Checkbox,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Input,
  SectionHeading,
  Skeleton,
  toast,
} from "@rakazo/ui-web";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rakazo/ui-web/components/ui/table";
import { CircleCheck, ClipboardList, Clock, Hourglass, ListChecks, SendToBack } from "lucide-react";
import { useEffect, useState } from "react";
import { Notice } from "../../../components/Notice";
import { useQueryUserId, useSave } from "../../../lib/query/query";
import { useEventListener } from "../../../lib/use-event-listener";
import { previewText } from "../../../shell-v3/workbench/service-previews";
import { usePrivateSpaceLabel } from "../../../shell-v3/workspace-context";
import { Identity } from "../ConversationPanel";
import { listWork, WorkApiError } from "./api";
import type { ListResult, OverviewItem, Work, WorkState } from "./types";
import { businessLabels, WorkCodes, WorkDualStatusPill } from "./wave5/WorkDualStatusPill";
import type { LiveOverviewItem } from "./wave5/work-overview-api";
import {
  completeQuickWork,
  isPersonalLightweightTask,
  reopenQuickWork,
} from "./wave5/work-overview-api";

export const stateLabels = businessLabels;
export const stateTone = {
  open: "sky",
  pending_review: "gold",
  returned: "destructive",
  approved: "success",
} as const;
const cards = [
  ["", "全部", ClipboardList, "text-tone-jade"],
  ["open", stateLabels.open, ListChecks, "text-tone-sky"],
  ["pending_review", "待验收", Hourglass, "text-tone-gold"],
  ["approved", stateLabels.approved, CircleCheck, "text-success"],
] as const;
export type TaskPosition = { id: string; offset: number };
const pageSize = 50;
type ReadRange = { start: number; through: number; anchor?: string };
type Direction = "asc" | "desc";
type Ordering = { column: "updated" | "title"; direction: Direction };
export type TaskFilter = {
  q: string;
  state: WorkState | "";
  collaboration?: "created" | "review" | "joint";
  order?: Ordering;
};
const optional = [
  ["sourceLabel", "来源"],
  ["spaceName", "所在空间"],
  ["cooperatingBots", "配合 Bot"],
  ["workflowName", "工作流"],
] as const;
export function formatRelative(iso: string, now = new Date()) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  if (date.toDateString() === now.toDateString()) return "今天";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "昨天";
  return date.toLocaleDateString("zh-CN", {
    year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
    month: "numeric",
    day: "numeric",
  });
}
function focusTask(button: HTMLButtonElement | null) {
  button?.focus({ preventScroll: true });
  button?.scrollIntoView?.({ block: "center", inline: "nearest" });
}
function TaskTable({
  items,
  order,
  sort,
  onOpen,
  focusId,
}: {
  items: Work[];
  order: Ordering;
  sort: (next: Ordering) => void;
  onOpen: (id: string) => void;
  focusId?: string;
}) {
  const header = (column: Ordering["column"], label: string) => {
    const active = order.column === column;
    const next = active && order.direction === "asc" ? "desc" : "asc";
    return (
      <TableHead
        className={column === "title" ? "w-2/5" : undefined}
        aria-sort={active ? (order.direction === "asc" ? "ascending" : "descending") : "none"}
      >
        <button
          type="button"
          className="inline-flex gap-1 hover:text-foreground"
          onClick={() => sort({ column, direction: next })}
        >
          {label}
          <span aria-hidden="true">{active ? (order.direction === "asc" ? "↑" : "↓") : "↕"}</span>
        </button>
      </TableHead>
    );
  };
  const columns = optional.filter(([key]) => key !== "spaceName" && items.some((row) => row[key]));
  if (columns.length) columns.splice(columns[0]?.[0] === "sourceLabel" ? 1 : 0, 0, optional[1]);
  return (
    <div className="overflow-hidden">
      <Table className="w-full whitespace-nowrap text-body-sm max-md:block max-md:whitespace-normal">
        <TableHeader className="max-md:sr-only">
          <TableRow className="bg-muted/55 text-left">
            {header("title", "任务目标")}
            {columns.map(([key, title]) => (
              <TableHead key={key}>{title}</TableHead>
            ))}
            <TableHead>主 Bot</TableHead>
            <TableHead>验收人</TableHead>
            <TableHead>状态</TableHead>
            {header("updated", "更新")}
            <TableHead>
              <span className="sr-only">操作</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="max-md:grid max-md:gap-3 max-md:bg-muted/40 max-md:p-2">
          {items
            .map((item) => ({
              ...item,
              title: previewText(item.title),
              summary: item.summary && previewText(item.summary),
            }))
            .map((w) => (
              <TableRow
                key={w.id}
                className="group hover:bg-tone-jade/5 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-center max-md:rounded-xl max-md:bg-muted/30 max-md:p-2 max-md:[&_td]:whitespace-normal"
              >
                <TableCell className="max-w-80 min-w-48 whitespace-normal max-md:col-span-2 max-md:min-w-0 max-md:max-w-full">
                  <button
                    type="button"
                    className="block max-w-full truncate text-start text-body font-medium hover:text-tone-jade focus-visible:underline"
                    ref={w.id === focusId ? focusTask : undefined}
                    title={w.title}
                    onClick={() => onOpen(w.id)}
                  >
                    {w.title}
                  </button>
                  {w.taskNo && <WorkCodes work={w} />}
                  <div
                    className="mt-1 truncate text-label text-muted-foreground"
                    title={w.summary ?? undefined}
                  >
                    {w.projectName && <span className="me-1 text-tone-jade">{w.projectName}</span>}
                    {w.summary || (!w.projectName && w.spaceName)}{" "}
                    <span className="ms-1">{w.creator.name} 创建</span>
                  </div>
                </TableCell>
                {columns.map(([key]) => (
                  <TableCell
                    key={key}
                    className="max-w-44 truncate text-muted-foreground max-md:hidden"
                  >
                    {w[key]}
                  </TableCell>
                ))}
                {[w.assignee ?? w.leadBot, w.reviewer].map((person, index) => (
                  <TableCell
                    key={index === 0 ? "bot" : "reviewer"}
                    className="max-md:col-span-2 max-md:py-1"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-muted-foreground md:hidden">
                        {index === 0 ? "主 Bot" : "验收人"}
                      </span>
                      <Identity name={person.name} bot={index === 0} />
                      <span
                        className="max-w-32 truncate"
                        title={index === 0 ? `主 Bot ${w.leadBot.name}` : person.name}
                      >
                        {person.name}
                      </span>
                    </div>
                  </TableCell>
                ))}
                <TableCell>
                  {w.executionState ? (
                    <WorkDualStatusPill state={w.state} exec={w.executionState} />
                  ) : (
                    <Badge variant={stateTone[w.state]}>{stateLabels[w.state]}</Badge>
                  )}
                </TableCell>
                <TableCell className="text-muted-foreground max-md:hidden">
                  <time
                    dateTime={w.updatedAt}
                    title={new Date(w.updatedAt).toLocaleString("zh-CN")}
                  >
                    {formatRelative(w.updatedAt)}
                  </time>
                </TableCell>
                <TableCell>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-tone-jade group-hover:bg-tone-jade/10"
                    aria-label={`打开任务：${w.title}`}
                    onClick={() => onOpen(w.id)}
                  >
                    打开
                  </Button>
                </TableCell>
              </TableRow>
            ))}
        </TableBody>
      </Table>
    </div>
  );
}
export function TaskList({
  onOpen,
  onCreate,
  filter,
  change,
  position,
  spaceId,
}: {
  position?: TaskPosition;
  onOpen: (id: string, offset: number) => void;
  onCreate?: () => void;
  filter: TaskFilter;
  change: (next: TaskFilter) => void;
  spaceId: string | null;
}) {
  const uid = useQueryUserId();
  const [draft, edit] = useState(filter.q);
  const [page, show] = useState<ListResult & { offset: number }>();
  const [error, fail] = useState("");
  const home = usePrivateSpaceLabel();
  const [range, read] = useState<ReadRange>({
    start: 0,
    through: position?.offset ?? 0,
    anchor: position?.id,
  });
  const [loading, wait] = useState(true);
  const { state, q, collaboration, order = { column: "updated", direction: "desc" } } = filter;
  const updated =
    order.column === "updated" && order.direction === "asc" ? order.direction : undefined;
  const reload = () =>
    read({ start: 0, through: page?.offset ?? range.through, anchor: position?.id });
  useEventListener(window, "focus", reload);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    wait(true);
    fail("");
    if (!range.start) show(undefined);

    // Returning and refocusing replay the authorized pages, never a saved copy of the rows.
    async function load() {
      const rows = new Map<string, Work>();
      for (let offset = range.start; ; offset += pageSize) {
        const result = await listWork(
          {
            limit: pageSize,
            offset,
            collaboration,
            updated,
            q: q || undefined,
            state: state || undefined,
          },
          { signal },
        );
        if (signal.aborted) return;
        if ((uid && result.me.id !== uid) || (spaceId && result.space.id !== spaceId))
          throw Error("账号或空间已变化");
        const before = rows.size;
        for (const row of result.items)
          rows.set(row.id, {
            ...row,
            spaceName:
              home && (row.space?.id ?? result.space.id) === home.id
                ? home.name
                : row.space?.name || row.spaceName || result.space.name,
          });
        if (result.hasMore && rows.size === before) throw Error("分页未推进");
        // A change in sort order can move the selected work beyond the original page.
        if (result.hasMore && (offset < range.through || (range.anchor && !rows.has(range.anchor))))
          continue;
        show((old) => {
          const items = new Map(
            (range.start ? (old?.items ?? []) : []).map((row) => [row.id, row]),
          );
          for (const [id, row] of rows) items.set(id, row);
          return { ...result, offset, items: [...items.values()] };
        });
        return;
      }
    }
    void load()
      .catch((e) => {
        if (signal.aborted) return;
        show(undefined);
        fail(e instanceof WorkApiError ? e.message : "读取任务列表失败，请核对空间后重试。");
      })
      .finally(() => {
        if (!signal.aborted) wait(false);
      });
    return () => controller.abort();
  }, [range, q, state, spaceId, uid, collaboration, updated, home?.id, home?.name]);
  const apply = (selection: WorkState | "", value = draft, reset = false) => {
    edit(value);
    change(reset ? { state: "", q: "" } : { ...filter, state: selection, q: value.trim() });
    read({ start: 0, through: 0 });
  };
  const counts = page?.counts;
  const total = counts
    ? counts.open + counts.returned + counts.approved + counts.pending_review
    : undefined;
  return (
    <div className="mx-auto flex w-full min-w-0 max-w-[1600px] flex-1 flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SectionHeading as="h2" variant="heading">
          任务
        </SectionHeading>
        {onCreate ? <Button onClick={onCreate}>前往对话交办</Button> : null}
      </div>
      <section aria-label="任务状态概览" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map(([key, label, Icon, tone]) => (
          <button
            type="button"
            key={label}
            aria-pressed={state === key}
            onClick={() => apply(key)}
            className="flex items-center gap-3 rounded-xl p-4 text-start hover:bg-muted aria-pressed:bg-accent"
          >
            <span className={`grid size-9 place-items-center rounded-xl bg-muted ${tone}`}>
              <Icon className="size-5" />
            </span>
            <span>
              <span className="block text-body-sm text-muted-foreground">{label}</span>
              <strong className={`text-heading2 tabular-nums ${tone}`}>
                {counts ? (
                  key ? (
                    counts[key]
                  ) : (
                    total
                  )
                ) : (
                  <span className="text-label text-muted-foreground">
                    {loading ? "读取中" : "暂无统计"}
                  </span>
                )}
              </strong>
            </span>
          </button>
        ))}
      </section>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          apply(state);
        }}
      >
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="rounded-full aria-pressed:bg-tone-jade/15"
          aria-pressed={state === "returned"}
          onClick={() => apply(state === "returned" ? "" : "returned")}
        >
          <SendToBack />
          已退回 {counts?.returned}
        </Button>
        <span className="text-label text-muted-foreground">
          {home && page?.space.id === home.id ? home.name : page?.space.name}{" "}
          {page?.total != null && `共 ${page.total} 项`}
        </span>
        <div className="flex flex-wrap gap-1">
          {(
            [
              ["created", "我创建"],
              ["review", "我验收"],
              ["joint", "多人协作"],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={value}
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={collaboration === value}
              className="rounded-full aria-pressed:bg-tone-jade/15"
              onClick={() => {
                change({ ...filter, collaboration: collaboration === value ? undefined : value });
                read({ start: 0, through: 0 });
              }}
            >
              {label}
            </Button>
          ))}
        </div>
        <Input
          className="ms-auto min-w-40 flex-1 md:max-w-sm"
          maxLength={160}
          aria-label="搜索任务"
          placeholder="搜索任务、目标、成员或 Bot"
          value={draft}
          onChange={(e) => edit(e.target.value)}
        />
        <Button type="submit" variant="secondary">
          搜索
        </Button>
        {(state || draft || q || collaboration || filter.order) && (
          <Button type="button" variant="ghost" onClick={() => apply("", "", true)}>
            清除筛选
          </Button>
        )}
      </form>
      {order.column === "title" && page?.hasMore && (
        <p role="status" className="text-label text-muted-foreground">
          按已加载的任务目标排序，加载更多后会重新排列。
        </p>
      )}
      {range.anchor && page && !loading && !page.items.some((row) => row.id === range.anchor) && (
        <p role="status" className="text-body-sm text-muted-foreground">
          原任务已不在当前结果中，可能已变更状态或访问权限。
        </p>
      )}
      {error ? (
        <Notice tone="error">
          {error}
          <Button variant="ghost" onClick={reload}>
            重试
          </Button>
        </Notice>
      ) : !page ? (
        <Skeleton className="h-32 rounded-xl" />
      ) : page.items.length ? (
        <TaskTable
          order={order}
          sort={(next) => {
            change({ ...filter, order: next });
            read({ start: 0, through: page.offset });
          }}
          items={
            order.column === "title"
              ? [...page.items].sort(
                  (a, b) =>
                    a.title.localeCompare(b.title, "zh-CN", { numeric: true }) *
                    (order.direction === "asc" ? 1 : -1),
                )
              : page.items
          }
          focusId={range.anchor}
          onOpen={(id) => onOpen(id, page.offset)}
        />
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ClipboardList />
            </EmptyMedia>
            <EmptyTitle>{state || q || collaboration ? "没有匹配的任务" : "暂无任务。"}</EmptyTitle>
            <EmptyDescription>
              {state || q || collaboration
                ? "请更换关键词或清除筛选。"
                : "可以从群消息转为正式任务。"}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {page?.hasMore && (
        <Button
          className="self-center"
          variant="outline"
          disabled={loading}
          onClick={() => read({ start: page.offset + pageSize, through: page.offset + pageSize })}
        >
          加载更多
        </Button>
      )}
    </div>
  );
}
export function OverviewRow({
  item,
  focus,
  board,
  onOpen,
  onDecide,
  onDelete,
  onChanged,
}: {
  item: OverviewItem;
  focus: boolean;
  board: boolean;
  onOpen: () => void;
  onDecide: () => void;
  onDelete?: () => void;
  onChanged?: () => void;
}) {
  const uid = useQueryUserId();
  const live = item as LiveOverviewItem;
  const personal = isPersonalLightweightTask(live, uid);
  const done = item.businessState === "approved";
  const toggle = useSave({
    save: () =>
      done
        ? reopenQuickWork(item.spaceId, item.workId)
        : completeQuickWork(item.spaceId, item.workId),
    stale: [["torchling", "work-schedule"]],
    failed: done ? "重开任务失败，请重试。" : "完成任务失败，请重试。",
    onSaved: () => {
      toast.success(done ? "任务已重开。" : "任务已完成。");
      onChanged?.();
    },
  });
  const steps = item.stepProgress;
  const pending = (item.openDecisionCount ?? 0) > 0;
  return (
    <div
      className={
        "relative grid w-full min-w-0 items-center gap-3 rounded-xl px-3 py-5 text-start text-body-sm hover:bg-muted/50 " +
        (board
          ? "bg-card shadow-sm"
          : "lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.2fr)_7rem] lg:gap-5")
      }
    >
      <span className="grid min-w-0 gap-2">
        <span className="flex flex-wrap items-center gap-2">
          <WorkCodes work={item} />
          {pending && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onDecide}
              aria-label={item.taskNo + " 待决策 " + item.openDecisionCount}
              className="relative z-10 bg-action-fill/10 text-action-fill hover:underline"
            >
              待决策 {item.openDecisionCount}
            </Button>
          )}
          {item.externalSource === "github"
            ? "GitHub"
            : item.externalSource === "notion"
              ? "Notion"
              : null}
          {item.parentRef && /^T-\d{3,}$/.test(item.parentRef.taskNo) && (
            <span>所属任务 {item.parentRef.taskNo}</span>
          )}
        </span>
        <span className="flex items-start gap-2.5">
          {personal && (
            <Checkbox
              className="relative z-10 mt-0.5 shrink-0"
              checked={done}
              disabled={toggle.pending}
              aria-label={
                done
                  ? `重开任务：${previewText(item.title)}`
                  : `完成任务：${previewText(item.title)}`
              }
              onCheckedChange={() => {
                if (!toggle.pending) toggle.run();
              }}
            />
          )}
          <button
            type="button"
            ref={focus ? focusTask : undefined}
            onClick={onOpen}
            className="min-w-0 break-words text-start text-body font-medium after:absolute after:inset-0 after:rounded-xl focus-visible:after:outline-2 focus-visible:after:outline-ring"
          >
            {previewText(item.title)}
          </button>
        </span>
        {live.statusNote ? (
          <span className="flex items-center gap-1 text-muted-foreground">
            {live.followupRoutineId ? <Clock className="size-3.5 shrink-0" aria-hidden /> : null}
            <span className="truncate">{previewText(live.statusNote)}</span>
          </span>
        ) : live.followupRoutineId ? (
          <span className="flex items-center gap-1 text-muted-foreground">
            <Clock className="size-3.5 shrink-0" aria-hidden />
            已设一次性跟进
          </span>
        ) : null}
        {item.nextAction && item.executionState !== "needs_human" && (
          <span className="text-muted-foreground">{previewText(item.nextAction)}</span>
        )}
      </span>
      <span className="grid gap-1">
        <span>{item.spaceName}</span>
        <span className="text-muted-foreground">{item.assignee?.name ?? item.leadBot?.name}</span>
      </span>
      <span className="grid gap-2">
        {item.quick ? (
          <span>
            {
              { open: "进行中", pending_review: "待验收", returned: "已退回", approved: "已验收" }[
                item.businessState
              ]
            }
          </span>
        ) : (
          <WorkDualStatusPill state={item.businessState} exec={item.executionState} />
        )}
        {steps && steps.total > 0 && (
          <span className="text-label text-muted-foreground">
            {steps.done} / {steps.total} 步
          </span>
        )}
        {item.blockedReason && item.executionState !== "needs_human" && (
          <span className="text-destructive">{previewText(item.blockedReason)}</span>
        )}
      </span>
      <span className="flex flex-col items-start gap-1 text-muted-foreground tabular-nums">
        <span>
          {item.dueAt
            ? new Date(item.dueAt).toLocaleString("zh-CN", {
                dateStyle: "short",
                timeStyle: "short",
              })
            : (item.dueLocalDate ?? "未设截止日期")}
        </span>
        {item.quick && onDelete && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={onDelete}
            aria-label={`删除任务：${previewText(item.title)}`}
            className="relative z-10 h-auto px-1.5 py-0.5 text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            删除任务
          </Button>
        )}
      </span>
    </div>
  );
}
