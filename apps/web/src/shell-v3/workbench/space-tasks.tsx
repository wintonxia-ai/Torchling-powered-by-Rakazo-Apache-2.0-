import { BotAvatar, Button } from "@rakazo/ui-web";
import { ArrowUpRight, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { WorkMessageCards } from "../../pages/shell/chat/message-cards";
import { stateLabels } from "../../pages/torchling/tasks/TaskList";
import type { WorkProjection } from "../../pages/torchling/tasks/types";
import { taskUrl, useDeskTranscript } from "../../pages/torchling/tasks/wave5/DynamicWorkCard";
import { WorkDualStatusPill } from "../../pages/torchling/tasks/wave5/WorkDualStatusPill";
import { useOverview } from "../../pages/torchling/tasks/wave5/work-overview-api";
import { WorkbenchCreateTask } from "./create-task-modal";
import { previewText } from "./service-previews";
import type { Card } from "./target";
import { useTaskSplit } from "./task-split";
import { useInsight } from "./use-insight";

const labels = {
  running: stateLabels.open,
  review: stateLabels.pending_review,
  blocked: stateLabels.returned,
  done: stateLabels.approved,
};
type Filter = keyof typeof labels | "all" | "mine";
type Order = WorkProjection &
  Pick<Card, "botId" | "name" | "color" | "avatarSet"> & {
    id: string;
    title: string;
    state: "pending_review" | "returned" | "open" | "approved";
    mine: boolean;
    blocked: boolean;
  };
type Board = {
  spaceId: string;
  title: string;
  available: boolean;
  counts: Record<Exclude<Filter, "all"> | "total", number>;
  total: number;
  orders: Order[];
};
export function SpaceTasks({ uid, card }: { uid: string; card: Card }) {
  const location = useLocation();
  const [filter, choose] = useState<Filter>("all");
  const [offset, page] = useState(0);
  const [creating, setCreating] = useState(false);
  const query = useInsight<Board>(
    {
      uid,
      bot: card.botId,
      assignment: card.assignmentId ?? undefined,
      version: card.lastVisibleActivityAt,
    },
    "tasks",
    { filter, offset: String(offset) },
  );
  const data = query.isError ? undefined : query.data?.data;
  const empty =
    data?.available === true && data.spaceId === card.spaceId && data.counts.total === 0;
  const split = useTaskSplit(uid, empty);
  // The sidebar page only decorates the visible orders. Message anchors have their own read.
  const filters = new URLSearchParams({ spaceId: card.spaceId });
  for (const order of data?.orders ?? []) filters.append("workId", order.id);
  const work = useOverview(
    data?.available && data.spaceId === card.spaceId && data.orders.length
      ? filters.toString()
      : "",
  );
  const byId = new Map(work.data?.items.map((i) => [i.workId, i]));
  const { threadId, cards } = useDeskTranscript(uid, card.spaceId, card.botId, card.assignmentId);
  const select = (v: Filter) => {
    choose(v === filter ? "all" : v);
    page(0);
  };
  const base = `/w/tasks?spaceId=${encodeURIComponent(data?.spaceId ?? "")}`;
  const title =
    data?.available && card.workspace && data.spaceId === card.spaceId
      ? `${card.workspace}　任务`
      : (data?.title ?? "空间任务");
  return (
    <>
      {" "}
      <WorkMessageCards
        cards={cards}
        spaceId={data?.spaceId ?? card.spaceId}
        botId={card.botId}
        assignmentId={card.assignmentId}
      />
      {split.divider}{" "}
      <section
        style={{ height: split.height }}
        data-work-uid={uid}
        data-work-thread={threadId}
        data-work-bot={card.botId}
        data-work-assignment={card.assignmentId ?? ""}
        data-work-space={card.spaceId}
        aria-label="空间任务"
        data-testid="space-tasks"
        className="flex min-h-0 shrink-0 flex-col overflow-y-auto bg-dialog/65 text-label"
      >
        <div className="flex shrink-0 items-center gap-1 px-3 py-1.5">
          <button
            type="button"
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md py-1 pe-1 text-start hover:bg-muted focus-visible:outline-focus-accent"
            aria-expanded={!split.collapsed}
            onClick={split.toggle}
          >
            <strong className="min-w-0 truncate text-body-sm" title={title}>
              {title}
            </strong>
            {data?.available && (
              <span className="tabular-nums text-muted-foreground">{data.counts.total}</span>
            )}
            <span className="ms-auto shrink-0 text-muted-foreground">
              {split.collapsed ? "展开" : "收起"}
            </span>
          </button>
          {data?.available && !query.revoked && data.spaceId === card.spaceId && (
            <button
              type="button"
              title="新建任务"
              aria-label="在当前空间新建任务"
              className="cursor-pointer rounded-lg bg-card p-1.5 text-tone-gold hover:bg-tone-gold/10"
              onClick={() => setCreating(true)}
            >
              <Plus className="size-4" />
            </button>
          )}
          {data?.available && !query.revoked && data.spaceId === card.spaceId && (
            <WorkbenchCreateTask
              spaceId={data.spaceId}
              leadBotId={card.botId}
              open={creating}
              onClose={() => setCreating(false)}
            />
          )}
        </div>
        {split.collapsed ? null : data?.available ? (
          <>
            <div className="grid shrink-0 grid-cols-4 gap-0.5 px-2 pb-1">
              {(Object.keys(labels) as (keyof typeof labels)[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={filter === key}
                  onClick={() => select(key)}
                  className={`cursor-pointer rounded-lg py-1 text-caption hover:bg-muted aria-pressed:bg-tone-jade/15 aria-pressed:font-semibold ${key === "review" && data.counts.review ? "bg-tone-gold/10 text-tone-gold" : "text-muted-foreground"}`}
                >
                  <strong className="block text-body tabular-nums">{data.counts[key]}</strong>
                  {labels[key]}
                </button>
              ))}
            </div>
            <div className="min-h-14 flex-1 snap-y snap-mandatory overflow-y-auto overscroll-contain px-1.5">
              {data.orders.map((o) => {
                const live = byId.get(o.id);
                const number = live?.taskNo ?? o.taskNo;
                const execution = live?.executionState ?? o.executionState;
                const state = live?.businessState ?? o.state;
                const target = (live ?? o).pendingDecision?.targetUserId;
                const decide =
                  execution === "needs_human" &&
                  state !== "approved" &&
                  (!target || target === uid);
                const name = previewText(o.title);
                return (
                  <Link
                    key={o.id}
                    title={name}
                    to={taskUrl(data.spaceId, o.id)}
                    state={{
                      fromWorkbench: {
                        uid,
                        spaceId: data.spaceId,
                        workId: o.id,
                        entry: location.key,
                      },
                    }}
                    className={`flex h-14 min-w-0 cursor-pointer snap-start flex-col justify-center gap-0.5 rounded-lg px-1.5 hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${o.mine ? "bg-tone-gold/5" : ""}`}
                  >
                    <span className="flex min-w-0 items-center gap-1">
                      {number && /^T-\d{3,}$/.test(number) && (
                        <span className="shrink-0 text-label font-semibold text-tone-jade">
                          {number}
                        </span>
                      )}
                      <span className="min-w-0 flex-1 truncate font-medium text-body-sm">
                        {name}
                      </span>
                      {decide ? (
                        <span className="shrink-0 font-medium text-action-fill">去拍板</span>
                      ) : (
                        <ChevronRight
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-muted-foreground"
                        />
                      )}
                    </span>
                    <span className="flex min-w-0 items-center gap-1 whitespace-nowrap">
                      <BotAvatar
                        size={20}
                        color={o.color}
                        identity={o.botId}
                        avatarSet={o.avatarSet}
                      />
                      <span
                        title={o.name}
                        className="min-w-0 flex-1 truncate text-muted-foreground"
                      >
                        {o.name}
                      </span>
                      {execution ? (
                        <WorkDualStatusPill state={state} exec={execution} compact />
                      ) : (
                        <span
                          className={`shrink-0 rounded-md px-1 text-caption ${o.mine ? "bg-tone-gold/15 font-semibold text-tone-gold" : "bg-tone-jade/10 text-tone-jade"}`}
                        >
                          {stateLabels[state]}
                          {o.blocked && "（阻塞）"}
                        </span>
                      )}
                    </span>
                  </Link>
                );
              })}
              {!data.orders.length && (
                <p className="p-2 text-muted-foreground">
                  {filter === "mine" ? "目前没有需要你处理的事项" : "当前范围暂无任务"}
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1 px-3 py-1.5">
              <Link
                className="me-auto flex min-w-0 cursor-pointer items-center gap-1 text-tone-jade"
                title="当前空间可见任务，含未挂接目标的任务"
                to={base}
              >
                全部任务 {data.counts.total}
                <ArrowUpRight className="size-3.5" />
              </Link>
              {data.counts.mine > 0 && (
                <Button
                  size="xs"
                  variant="ghost"
                  className="cursor-pointer"
                  aria-pressed={filter === "mine"}
                  onClick={() => select("mine")}
                >
                  与我相关 {data.counts.mine}
                </Button>
              )}
              {offset > 0 && (
                <Button
                  variant="ghost"
                  size="xs"
                  className="cursor-pointer"
                  aria-label="上一页"
                  onClick={() => page(offset - 12)}
                >
                  <ChevronLeft />
                </Button>
              )}
              {offset + 12 < data.total && (
                <Button
                  variant="ghost"
                  size="xs"
                  className="cursor-pointer"
                  aria-label="下一页"
                  onClick={() => page(offset + 12)}
                >
                  <ChevronRight />
                </Button>
              )}
            </div>
          </>
        ) : (
          <p role="status" className="p-3 text-muted-foreground">
            {query.isError ? (
              <Button
                size="xs"
                variant="ghost"
                className="cursor-pointer"
                onClick={() => void query.refetch()}
              >
                任务读取失败，重试
              </Button>
            ) : data ? (
              "尚未获得本空间的任务权限"
            ) : (
              "正在读取空间任务…"
            )}
          </p>
        )}
      </section>
    </>
  );
}
