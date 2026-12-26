import { Button, Checkbox, toast } from "@rakazo/ui-web";
import { useMutation } from "@tanstack/react-query";
import { ChevronDown, Clock } from "lucide-react";
import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { useQueryUserId } from "../../lib/query/query";
import { WorkApiError } from "../../pages/torchling/tasks/api";
import { businessLabels } from "../../pages/torchling/tasks/wave5/WorkDualStatusPill";
import type { LiveOverviewItem } from "../../pages/torchling/tasks/wave5/work-overview-api";
import {
  completeQuickWork,
  isPersonalLightweightTask,
  useOverview,
  workMessage,
} from "../../pages/torchling/tasks/wave5/work-overview-api";
import { useKeepAliveActive } from "../KeepAliveHost";
import { reportNavigationStatus, useNavigationAccess } from "../navigation-cache";
import { useWorkspace } from "../workspace-context";
import { previewText } from "./service-previews";

const LIVE_STATES = new Set(["open", "returned", "pending_review"]);
const DOT = {
  open: "bg-tone-sky",
  pending_review: "bg-tone-gold",
  returned: "bg-destructive",
  approved: "bg-success",
} as const;

function isLiveTask(item: LiveOverviewItem) {
  return LIVE_STATES.has(item.businessState) && item.parked !== true;
}

function blockerLine(item: LiveOverviewItem) {
  return previewText(item.statusNote || item.blockedReason || item.nextAction || "");
}

export function WorkbenchBotTasksCard({
  uid,
  spaceId,
  botId,
  ready,
  supervision = false,
}: {
  uid: string;
  spaceId: string;
  botId: string;
  ready: boolean;
  supervision?: boolean;
}) {
  const queryUid = useQueryUserId();
  const { data, activeSpaceId } = useWorkspace();
  const slotActive = useKeepAliveActive();
  const access = useNavigationAccess();
  const space = data.spaces.find((entry) => entry.id === spaceId);
  const privateBot =
    space?.kind === "private" ? data.bots.find((bot) => bot.id === botId) : undefined;
  const personalMain = privateBot?.isMain === true;
  const visible =
    slotActive &&
    ready &&
    space &&
    (space.kind !== "private" || privateBot) &&
    activeSpaceId === spaceId &&
    uid &&
    spaceId &&
    botId &&
    queryUid === uid &&
    data.uid === uid &&
    access.uid === uid;
  if (supervision) return null;
  return (
    <section
      aria-label="在途任务"
      data-testid="workbench-bot-tasks-card"
      className="min-w-0 max-w-full space-y-2 overflow-x-hidden rounded-xl border bg-card/85 p-3.5 text-body-sm"
    >
      <p className="font-semibold text-foreground">在途任务</p>
      {access.blocked ? (
        <p className="text-label text-muted-foreground">在途任务暂时无法读取</p>
      ) : !visible ? (
        <p className="text-label text-muted-foreground">当前空间的在途任务暂不可见</p>
      ) : (
        <BotTasks
          key={JSON.stringify([access.sessionEpoch, uid, spaceId, botId, personalMain])}
          uid={uid}
          spaceId={spaceId}
          botId={botId}
          personalMain={personalMain}
        />
      )}
    </section>
  );
}

function BotTasks({
  uid,
  spaceId,
  botId,
  personalMain,
}: {
  uid: string;
  spaceId: string;
  botId: string;
  personalMain: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const params = new URLSearchParams({ lockedSpaceId: spaceId, spaceId, limit: "100" });
  // The bot filter excludes unassigned quick tasks. Only the private main bot represents them.
  if (!personalMain) params.set("botId", botId);
  // The count must include live rows beyond the first page of completed work.
  const { data, error, reload } = useOverview(params.toString(), Number.MAX_SAFE_INTEGER);
  const toggle = useMutation({
    mutationFn: (workId: string) => completeQuickWork(spaceId, workId),
    onSuccess: reload,
    onError: (error) => {
      toast.error(workMessage(error));
      if (error instanceof WorkApiError && (error.status === 401 || error.status === 403)) {
        reportNavigationStatus(error.status);
      }
    },
  });
  if (error || (data && (data.scope !== "locked" || data.lockedSpaceId !== spaceId))) {
    return <p className="text-label text-muted-foreground">在途任务暂时无法读取</p>;
  }
  if (!data) return <p className="text-label text-muted-foreground">正在读取在途任务…</p>;
  const liveItems = data.items.filter((item: LiveOverviewItem) => {
    if (item.spaceId !== spaceId || !isLiveTask(item)) return false;
    if (item.leadBot) return item.leadBot.id === botId;
    return (
      personalMain &&
      item.leadBot === null &&
      (item.assignee?.id ?? item.assigneeId) === uid &&
      isPersonalLightweightTask(item, uid)
    );
  });
  if (!liveItems.length) {
    return <p className="text-label text-muted-foreground">对话中交办的任务会出现在这里</p>;
  }
  const shown = expanded ? liveItems : liveItems.slice(0, 8);
  return (
    <>
      <ul id={listId} className="max-h-96 divide-y divide-border/60 overflow-y-auto">
        {shown.map((item) => (
          <TaskRow
            key={item.workId}
            item={item}
            expanded={expanded}
            pending={toggle.isPending}
            onToggle={() => toggle.mutate(item.workId)}
          />
        ))}
      </ul>
      <Button
        type="button"
        variant="text"
        size="xs"
        aria-controls={listId}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? "收起" : `查看全部 ${liveItems.length} 项`}
        <ChevronDown aria-hidden="true" className={expanded ? "rotate-180" : undefined} />
      </Button>
    </>
  );
}

function TaskRow({
  expanded,
  item,
  pending,
  onToggle,
}: {
  expanded: boolean;
  item: LiveOverviewItem;
  pending: boolean;
  onToggle: () => void;
}) {
  const actions: readonly string[] = item.allowedActions;
  const canComplete = actions.includes("complete");
  const textStyle = expanded ? "[overflow-wrap:anywhere]" : "truncate";
  const note = blockerLine(item);
  const title = previewText(item.title);
  const reviewHref = `/w/tasks/list?${new URLSearchParams({ spaceId: item.spaceId, workId: item.workId })}`;
  const canReview =
    item.allowedActions?.includes("approve") || item.businessState === "pending_review";
  return (
    <li className="flex min-w-0 items-start gap-2 py-2">
      {canComplete ? (
        <Checkbox
          className="mt-0.5"
          checked={false}
          disabled={pending}
          aria-label={`完成任务：${title}`}
          onCheckedChange={() => {
            if (!pending) onToggle();
          }}
        />
      ) : (
        <span
          aria-hidden="true"
          className={`mt-1.5 size-2 shrink-0 rounded-full ${DOT[item.businessState] ?? "bg-muted-foreground"}`}
        />
      )}
      <div className="min-w-0 flex-1">
        <p className={`font-medium ${textStyle}`} title={title}>
          {title}
        </p>
        {note ? (
          <p className={`text-caption text-muted-foreground ${textStyle}`} title={note}>
            {note}
          </p>
        ) : null}
        {expanded && (
          <p className="text-caption text-muted-foreground">
            {businessLabels[item.businessState]}
            {item.dueLocalDate && (
              <time className="ms-2" dateTime={item.dueLocalDate}>
                {item.dueLocalDate} 截止
              </time>
            )}
          </p>
        )}
      </div>
      {item.followupRoutineId ? (
        <Clock
          aria-label="已挂跟进提醒"
          className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
        />
      ) : null}
      {!canComplete && canReview ? (
        <Link to={reviewHref} className="shrink-0 text-caption text-action-fill hover:underline">
          去验收
        </Link>
      ) : null}
    </li>
  );
}
