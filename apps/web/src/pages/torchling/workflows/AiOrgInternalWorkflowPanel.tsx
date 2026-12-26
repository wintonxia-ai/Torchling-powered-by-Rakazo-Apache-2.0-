import { BotAvatar, Button, Input, SectionHeading } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, History } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Notice } from "../../../components/Notice";
import { useQueryUserId } from "../../../lib/query/query";
import { authorizedList, keepScopedData } from "../../../shell-v3/navigation-cache";
import { useLiveRefresh } from "../../../stage-a/live/transport";
import { displayText } from "../connected/wave5/schedule-work-api";
import type { Internal, Task } from "./client";
import { inFlightTasks, states, time, trackingTitle, workflows } from "./client";
import { primaryFlow, useSummary, WorkflowStrip } from "./internal-gov";
import { focusWorkflowTask, useWorkflowFocus } from "./selection";

type Props = { teamId: string; spaceId: string; compact?: boolean };
export function useInternal({ teamId, spaceId }: Props) {
  const uid = useQueryUserId();
  useLiveRefresh(() => query.isEnabled && query.refetch({ cancelRefetch: false }));
  const query = useQuery({
    ...authorizedList,
    placeholderData: keepScopedData(uid, teamId, spaceId),
    queryKey: ["torchling", "internal-flow", uid, teamId, spaceId],
    enabled: Boolean(teamId && spaceId),
    queryFn: async ({ signal }) => {
      const data = await workflows<Internal>(signal, undefined, { teamId, spaceId });
      if (data.teamId !== teamId || data.spaceId !== spaceId) throw Error("组织已变化");
      return data;
    },
  });
  return { uid: uid ?? "", query };
}

function pickedTask(active: Task[], selected: string) {
  return (
    active.find((t) => t.taskId === selected) ??
    active.find((t) => !t.taskId.startsWith("task/")) ??
    active[0]
  );
}

export function WorkflowFocusSummary({ teamId, spaceId }: Props) {
  const { uid, query } = useInternal({ teamId, spaceId });
  const selected = useWorkflowFocus({ uid, teamId, spaceId });
  if (query.isError || !query.data) return null;
  const task = pickedTask(inFlightTasks(query.data), selected);
  const node = task?.nodes.find((n) => n.nodeId === task.currentNodeId);
  if (!task || !node) return null;
  return (
    <section
      aria-label="追踪中的任务"
      data-testid="workflow-focus-summary"
      data-instance={task.instanceId}
      data-version={task.version}
      data-task={task.taskId}
      data-step={task.currentNodeId}
      className="space-y-1 rounded-xl border border-tone-jade/30 bg-tone-jade/5 p-3 text-body-sm"
    >
      <strong className="block break-words">{trackingTitle(task)}</strong>
      <p>
        {node.name}　
        {query.data.members.find((b) => b.id === node.assigneeBotId)?.name ?? "待重新指派"}
      </p>
      <p className="text-muted-foreground">
        流程 v{task.version}　{states[task.status]}
      </p>
      {task.summary && !trackingTitle(task).includes(displayText(task.summary)) && (
        <p className="wrap-anywhere">{displayText(task.summary)}</p>
      )}
    </section>
  );
}

export function AiOrgInternalWorkflowPanel({ teamId, spaceId }: Props) {
  const { uid, query } = useInternal({ teamId, spaceId });

  if (query.isError)
    return (
      <div className="flex shrink-0 items-center gap-3 px-4 py-2 text-body-sm text-muted-foreground">
        内部流程暂不可用
        <Button variant="ghost" size="xs" onClick={() => void query.refetch()}>
          重试
        </Button>
      </div>
    );
  if (!query.data)
    return (
      <div role="status" className="px-4 py-2 text-body-sm text-muted-foreground">
        正在读取内部流程…
      </div>
    );
  return <TrackingStrip key={JSON.stringify([uid, teamId, spaceId])} data={query.data} uid={uid} />;
}

function TrackingStrip({ data, uid }: { data: Internal; uid: string }) {
  const query = useSummary(data.teamId);
  if (query.isError)
    return (
      <Notice tone="error">
        {query.error.message}
        <Button variant="ghost" size="sm" onClick={() => void query.refetch()}>
          重试
        </Button>
      </Notice>
    );
  if (!query.data || query.data.teamId !== data.teamId) return <p role="status">正在读取工作流…</p>;
  const flow = primaryFlow(query.data.workflows);
  return (
    <WorkflowStrip
      teamId={data.teamId}
      spaceId={data.spaceId}
      workflows={flow ? [{ ...flow, inFlight: inFlightTasks(data).length }] : []}
    >
      <Topology data={data} compact uid={uid} />
    </WorkflowStrip>
  );
}

export function dwell(since: string, until: number) {
  const minutes = Math.max(0, Math.floor((until - Date.parse(since)) / 60000));
  if (minutes < 1) return "不足 1 分钟";
  if (minutes < 60) return `${minutes} 分钟`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`;
  return `${Math.floor(minutes / 1440)} 天 ${Math.floor((minutes % 1440) / 60)} 小时`;
}
function Timeline({ task }: { task: Task }) {
  return (
    <details className="py-3">
      <summary className="cursor-pointer break-words text-body-sm">
        <span className="font-medium">{trackingTitle(task)}</span>　{states[task.status]}
        <span className="ms-3 text-muted-foreground">
          {task.status === "completed" ? "已停留" : "停留"}{" "}
          {dwell(
            task.enteredAt,
            task.status === "completed" ? Date.parse(task.updatedAt) : Date.now(),
          )}
        </span>
      </summary>
      <ol aria-label="流转轨迹" className="ms-2 mt-3 space-y-3 border-s ps-4 text-body-sm">
        {task.history.map((event) => (
          <li className="relative" key={event.at}>
            <span className="absolute -start-[21px] top-1.5 size-2 rounded-full bg-tone-jade" />
            <span className="text-muted-foreground">{time(event.at)}　</span>
            {event.action === "return" ? "退回至 " : ""}
            {event.name}　{states[event.status]}
            <p className="mt-1 break-words">{event.summary}</p>
          </li>
        ))}
      </ol>
    </details>
  );
}
function TaskPicker({
  active,
  current,
  select,
}: {
  active: Task[];
  current: Task;
  select: (task: Task) => void;
}) {
  const [search, setSearch] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, show] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  const needle = search.trim().toLocaleLowerCase();
  const matches = !needle
    ? active
    : active.filter((task) =>
        [
          trackingTitle(task),
          displayText(task.summary),
          task.nodes.find((n) => n.nodeId === task.currentNodeId)?.name,
          states[task.status],
        ]
          .join(" ")
          .toLocaleLowerCase()
          .includes(needle),
      );
  function close() {
    show(false);
    setSearch("");
  }
  return (
    <fieldset
      aria-label="在途任务"
      className="relative flex min-w-0 items-center gap-2 text-body-sm"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) close();
      }}
      onKeyDown={(e) => {
        if (open && e.key === "Escape") {
          e.stopPropagation();
          close();
          trigger.current?.focus();
        }
      }}
    >
      <span className="shrink-0 text-muted-foreground">正在追踪</span>
      <strong className="min-w-0 flex-1 truncate" title={trackingTitle(current)}>
        {trackingTitle(current)}
      </strong>
      {active.length > 1 && (
        <>
          <Button
            ref={trigger}
            variant="secondary"
            size="sm"
            aria-expanded={open}
            onClick={() => (open ? close() : show(true))}
          >
            切换任务（{active.length}）<ChevronDown />
          </Button>
          <div
            hidden={!open}
            className="absolute end-0 top-full z-20 mt-1 w-full max-w-md rounded-xl border bg-popover p-2 shadow-lg"
          >
            <Input
              size="sm"
              ref={input}
              aria-label="搜索在途任务"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索编号、摘要或环节"
            />
            <fieldset
              aria-label="追踪任务"
              className="mt-1 max-h-64 min-w-0 space-y-1 overflow-y-auto"
            >
              {matches.map((task) => (
                <Button
                  key={task.instanceId}
                  variant="ghost"
                  size="sm"
                  data-focus-task={task.taskId}
                  className="flex w-full min-w-0 justify-start gap-2 aria-pressed:bg-accent"
                  aria-pressed={task === current}
                  onClick={() => {
                    select(task);
                    close();
                    trigger.current?.focus();
                  }}
                >
                  <span className="min-w-0 flex-1 truncate text-start" title={trackingTitle(task)}>
                    {trackingTitle(task)}
                  </span>
                  <span className="shrink-0 text-label text-muted-foreground">
                    {states[task.status]} · v{task.version} · {time(task.enteredAt)}
                  </span>
                </Button>
              ))}
              {!matches.length && (
                <p role="status" className="p-2 text-muted-foreground">
                  未找到在途任务
                </p>
              )}
            </fieldset>
          </div>
        </>
      )}
    </fieldset>
  );
}

export function Topology({
  data,
  compact,
  uid = "",
}: {
  data: Internal;
  compact: boolean;
  uid?: string;
}) {
  const [picked, pick] = useState("");

  const [changes, toggle] = useState(false);
  const member = (id: string) => data.members.find((m) => m.id === id);
  const active = inFlightTasks(data);
  const scope = { uid, teamId: data.teamId, spaceId: data.spaceId };
  const selected = useWorkflowFocus(scope);
  const current = pickedTask(active, selected);
  const nodes = current?.nodes ?? data.nodes;
  const version = current?.version ?? data.version;
  const key = (id: string) => JSON.stringify([current?.instanceId ?? null, id]);
  const node = nodes.find((n) => key(n.nodeId) === picked);
  const here = active.filter((t) => t.version === version && t.currentNodeId === node?.nodeId);

  return (
    <section
      aria-label="内部工作流"
      data-testid="internal-workflow"
      data-team={data.teamId}
      data-space={data.spaceId}
      data-instance={current?.instanceId}
      data-task={current?.taskId}
      data-version={version}
      data-revision={current?.revision}
      data-mode={compact ? "compact" : "full"}
      className={compact ? "min-w-0 space-y-1.5 px-4 pb-2.5" : "min-w-0 space-y-3 text-body-sm"}
    >
      {!compact && (
        <div className="flex flex-wrap items-center gap-3">
          <SectionHeading variant="title">在途工作单</SectionHeading>
          <span className="text-muted-foreground">
            主 Bot　{member(data.aiLeaderBotId)?.name ?? "待确认"}
          </span>
          <Button
            variant="ghost"
            size="xs"
            className="ms-auto"
            aria-expanded={changes}
            onClick={() => toggle(!changes)}
          >
            <History /> 修订记录　v{data.version}
          </Button>
        </div>
      )}
      {current && (
        <TaskPicker
          key={JSON.stringify([uid, data.teamId, data.spaceId])}
          current={current}
          active={active}
          select={(task) => {
            focusWorkflowTask(scope, task.taskId);
            pick("");
          }}
        />
      )}
      {!nodes.length && <p className="text-muted-foreground">暂无节点</p>}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] items-stretch gap-2">
        {nodes.map((step, i) => {
          const bot = member(step.assigneeBotId);
          const tasks = active.filter(
            (t) => t.version === version && t.currentNodeId === step.nodeId,
          );
          const highlight = current?.currentNodeId === step.nodeId;
          const first = highlight ? current : tasks[0];
          const content = (
            <>
              <span className="flex w-full items-center gap-1.5">
                <span
                  className={`grid size-5 shrink-0 place-items-center rounded-full font-medium ${highlight ? "bg-tone-gold text-background" : "bg-muted text-muted-foreground"}`}
                >
                  {i + 1}
                </span>
                <span className="truncate font-semibold" title={step.name}>
                  {step.name}
                </span>
                {
                  <span
                    className={`ms-auto tabular-nums ${first ? "text-tone-gold" : "text-muted-foreground"}`}
                    title={`${tasks.length} 项在途`}
                  >
                    {tasks.length}
                  </span>
                }
              </span>
              <span
                className={
                  compact
                    ? "ms-[26px] flex min-w-0 text-label text-muted-foreground"
                    : "flex max-w-full items-center gap-2 text-muted-foreground"
                }
              >
                {bot && !compact && (
                  <BotAvatar size={26} identity={bot.id} color={bot.color} activity="idle" />
                )}
                <span className="truncate">{bot?.name ?? "待重新指派"}</span>
              </span>
              {!compact &&
                (first ? (
                  <span className="mt-auto w-full min-w-0 rounded-lg bg-background/80 p-2">
                    <span className="block truncate font-medium" title={trackingTitle(first)}>
                      {trackingTitle(first)}
                    </span>
                    <span className="text-tone-gold">{states[first.status]}</span>
                  </span>
                ) : (
                  <span className="mt-auto text-muted-foreground">{step.handoff}</span>
                ))}
            </>
          );
          const attrs = {
            "data-node": step.nodeId,
            "data-active": highlight,
            "data-bot": step.assigneeBotId,
            className:
              "flex min-w-0 flex-col rounded-xl text-start wrap-anywhere " +
              (compact
                ? "px-3 py-1.5 "
                : "gap-3 p-3 hover:bg-accent aria-expanded:ring-1 aria-expanded:ring-inset aria-expanded:ring-tone-gold ") +
              (highlight ? "bg-tone-gold/10" : "bg-muted/35"),
          };
          return compact ? (
            <div key={step.nodeId} {...attrs} aria-current={highlight ? "step" : undefined}>
              {content}
            </div>
          ) : (
            <button
              key={step.nodeId}
              type="button"
              {...attrs}
              aria-expanded={picked === key(step.nodeId)}
              onClick={() => pick(picked === key(step.nodeId) ? "" : key(step.nodeId))}
            >
              {content}
            </button>
          );
        })}
      </div>
      {!compact && node && (
        <div className="mt-2 space-y-2 rounded-xl bg-muted/50 p-3">
          <p className="font-medium">
            {node.name}　{member(node.assigneeBotId)?.name ?? "待重新指派"}　{node.duty}
          </p>
          <p className="text-muted-foreground">
            准入　{node.entry}　→　交接　{node.handoff}
          </p>
          {here.map((task) => (
            <Timeline key={task.taskId} task={task} />
          ))}
          {!here.length && <p>此节点暂无任务</p>}
        </div>
      )}
      {!compact && !node && (
        <div className="divide-y wrap-anywhere">
          {active.map((task) => (
            <Timeline key={task.instanceId} task={task} />
          ))}
          {!active.length && <p className="text-muted-foreground">暂无在途工作单</p>}
        </div>
      )}
      {changes && (
        <ol className="mt-3 max-h-52 space-y-3 overflow-y-auto border-t pt-3">
          {data.revisions.map((v) => (
            <li key={v.version}>
              <p>
                v{v.version}　{time(v.at)}　{member(v.author)?.name ?? "原主 Bot"}　{v.reason}
              </p>
              <p className="text-muted-foreground">
                {v.nodes
                  .map((n) => `${n.name}（${member(n.assigneeBotId)?.name ?? "原成员"}）`)
                  .join(" → ")}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
