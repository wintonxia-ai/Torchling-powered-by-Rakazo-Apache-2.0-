import { Checkbox, toast } from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock } from "lucide-react";
import { Link } from "react-router-dom";
import { useQueryUserId } from "../../lib/query/query";
import { WorkApiError } from "../../pages/torchling/tasks/api";
import type { Overview } from "../../pages/torchling/tasks/types";
import type { LiveOverviewItem } from "../../pages/torchling/tasks/wave5/work-overview-api";
import {
  completeQuickWork,
  isPersonalLightweightTask,
  reopenQuickWork,
  workMessage,
} from "../../pages/torchling/tasks/wave5/work-overview-api";
import { useKeepAliveActive } from "../KeepAliveHost";
import { navigationKey, reportNavigationStatus } from "../navigation-cache";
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

async function readBotOverview(spaceId: string, botId: string, signal: AbortSignal) {
  const params = new URLSearchParams({
    lockedSpaceId: spaceId,
    spaceId,
    botId,
    limit: "100",
  });
  const response = await fetch("/api/torchling/work-overview?" + params, {
    cache: "no-store",
    credentials: "include",
    signal,
  });
  if (response.status === 401 || response.status === 403) {
    reportNavigationStatus(response.status);
    const error = new Error("无法访问，请重新选择空间或任务。") as Error & { status: number };
    error.status = response.status;
    throw error;
  }
  if (!response.ok) throw new Error("任务暂时无法读取");
  const result = (await response.json()) as Overview;
  const spaces = new Set(result.visibleSpaces?.map((space) => space.id) ?? []);
  if (!result.ok || result.spaceRevoked || !spaces.has(spaceId) || !Array.isArray(result.items)) {
    throw new Error("任务暂时无法读取");
  }
  return result;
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
  const client = useQueryClient();
  const { data } = useWorkspace();
  const slotActive = useKeepAliveActive();
  const visible = data.spaces?.some((space) => space.id === spaceId) === true;
  const enabled =
    slotActive &&
    ready &&
    !supervision &&
    visible &&
    !!uid &&
    !!spaceId &&
    !!botId &&
    queryUid === uid;
  const query = useQuery({
    queryKey: ["torchling", "work-overview", uid, navigationKey(uid, spaceId), spaceId, botId],
    enabled,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) => readBotOverview(spaceId, botId, signal),
  });
  const toggle = useMutation({
    mutationFn: ({ space, workId, done }: { space: string; workId: string; done: boolean }) =>
      done ? reopenQuickWork(space, workId) : completeQuickWork(space, workId),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["torchling", "work-overview"] });
    },
    onError: (error) => {
      toast.error(workMessage(error));
      if (error instanceof WorkApiError && (error.status === 401 || error.status === 403)) {
        reportNavigationStatus(error.status);
      }
    },
  });
  const liveItems = ((query.data?.items ?? []) as LiveOverviewItem[]).filter(
    (item) =>
      item.spaceId === spaceId && (!item.leadBot || item.leadBot.id === botId) && isLiveTask(item),
  );
  const shown = liveItems.slice(0, 8);
  const total = query.data?.nextCursor ? `${liveItems.length}+` : String(liveItems.length);
  const listHref = `/w/tasks/list?spaceId=${encodeURIComponent(spaceId)}`;
  if (supervision) return null;
  return (
    <section
      aria-label="在途任务"
      data-testid="workbench-bot-tasks-card"
      className="min-w-0 max-w-full space-y-2 overflow-x-hidden rounded-xl border bg-card/85 p-3.5 text-body-sm"
    >
      <p className="font-semibold text-foreground">在途任务</p>
      {!visible ? (
        <p className="text-label text-muted-foreground">当前空间的在途任务暂不可见</p>
      ) : query.isError ? (
        <p className="text-label text-muted-foreground">在途任务暂时无法读取</p>
      ) : query.isPending ? (
        <p className="text-label text-muted-foreground">正在读取在途任务…</p>
      ) : shown.length === 0 ? (
        <p className="text-label text-muted-foreground">对话中交办的任务会出现在这里</p>
      ) : (
        <ul className="divide-y divide-border/60">
          {shown.map((item) => (
            <TaskRow
              key={item.workId}
              uid={uid}
              item={item}
              pending={toggle.isPending}
              onToggle={(done) => toggle.mutate({ space: item.spaceId, workId: item.workId, done })}
            />
          ))}
        </ul>
      )}
      {visible && !query.isError ? (
        <Link
          to={listHref}
          className="inline-flex min-w-0 text-label text-muted-foreground hover:text-foreground"
        >
          查看全部 {total} 项 →
        </Link>
      ) : null}
    </section>
  );
}

function TaskRow({
  uid,
  item,
  pending,
  onToggle,
}: {
  uid: string;
  item: LiveOverviewItem;
  pending: boolean;
  onToggle: (done: boolean) => void;
}) {
  const personal = isPersonalLightweightTask(item, uid);
  const done = item.businessState === "approved";
  const note = blockerLine(item);
  const title = previewText(item.title);
  const reviewHref = `/w/tasks/list?${new URLSearchParams({ spaceId: item.spaceId, workId: item.workId })}`;
  const canReview =
    item.allowedActions?.includes("approve") || item.businessState === "pending_review";
  return (
    <li className="flex min-w-0 items-start gap-2 py-2">
      {personal ? (
        <Checkbox
          className="mt-0.5"
          checked={done}
          disabled={pending}
          aria-label={done ? `重开任务：${title}` : `完成任务：${title}`}
          onCheckedChange={() => {
            if (!pending) onToggle(done);
          }}
        />
      ) : (
        <span
          aria-hidden="true"
          className={`mt-1.5 size-2 shrink-0 rounded-full ${DOT[item.businessState] ?? "bg-muted-foreground"}`}
        />
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium" title={title}>
          {title}
        </p>
        {note ? (
          <p className="truncate text-caption text-muted-foreground" title={note}>
            {note}
          </p>
        ) : null}
      </div>
      {item.followupRoutineId ? (
        <Clock
          aria-label="已挂跟进提醒"
          className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
        />
      ) : null}
      {!personal && canReview ? (
        <Link to={reviewHref} className="shrink-0 text-caption text-action-fill hover:underline">
          去验收
        </Link>
      ) : null}
    </li>
  );
}
