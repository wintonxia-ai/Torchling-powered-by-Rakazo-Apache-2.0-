import { Button, OptionSelect, SectionHeading } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Star } from "lucide-react";
import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Notice } from "../../../../components/Notice";
import { useLiveRefresh } from "../../../../stage-a/live/transport";
import { getWorkOverview } from "../../tasks/wave5/work-overview-api";
import { Topology, useInternal } from "../AiOrgInternalWorkflowPanel";
import type { Internal } from "../client";
import { inFlightTasks, live, workTitle } from "../client";
import type { Details, Workflow } from "./data";
import { duration, rate, stars } from "./data";
import { GovernanceHistory } from "./GovernanceHistory";
import { primaryFlow, Score, useSummary } from "./index";
import { Content, useDetails } from "./WorkflowDetails";

type Scope = { spaceId: string; teamId: string };
export function InternalWorkflowPage({
  teamId,
  spaceId,
  embedded = false,
}: Scope & { embedded?: boolean }) {
  const { state } = useLocation();
  const back =
    typeof state?.workbench === "string" &&
    /^\/(?:app|w\/workbench)(?:[/?#]|$)/.test(state.workbench)
      ? state.workbench
      : "/w/workbench?" + new URLSearchParams({ spaceId });
  const [history, showHistory] = useState(false);
  const { uid, query } = useInternal({ teamId, spaceId });
  return (
    <div
      className="mx-auto w-full max-w-6xl space-y-6 px-5 py-6 text-foreground sm:px-8"
      data-testid="internal-workflow-page"
    >
      {!embedded && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SectionHeading variant="heading">内部工作流</SectionHeading>
          <Link
            className="flex items-center gap-1.5 text-body-sm text-muted-foreground hover:text-foreground"
            to={back}
            replace
          >
            <ArrowLeft className="size-4" aria-hidden />
            返回工作台
          </Link>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {["流程概览", "治理提案与审计记录"].map((label, i) => (
          <Button
            key={label}
            size="sm"
            variant="ghost"
            aria-pressed={history === Boolean(i)}
            className="aria-pressed:bg-accent"
            onClick={() => showHistory(Boolean(i))}
          >
            {label}
          </Button>
        ))}
      </div>
      {history ? (
        <GovernanceHistory
          user={uid}
          space={spaceId}
          teamId={teamId}
          leader={query.isError ? undefined : query.data?.aiLeaderBotId}
        />
      ) : query.isError ? (
        <Notice tone="error">
          {query.error.message}{" "}
          <Button variant="ghost" onClick={() => void query.refetch()}>
            重试
          </Button>
        </Notice>
      ) : query.data ? (
        <Overview teamId={teamId} spaceId={spaceId} uid={uid} data={query.data} />
      ) : (
        <p role="status">正在读取内部流程…</p>
      )}
    </div>
  );
}

function Overview({ teamId, spaceId, uid, data }: Scope & { uid: string; data: Internal }) {
  const [selected, choose] = useState("");
  const [score, open] = useState<Workflow>();
  const query = useSummary(teamId);
  if (query.isError)
    return (
      <Notice tone="error">
        {query.error.message}
        <Button variant="ghost" onClick={() => void query.refetch()}>
          重试
        </Button>
      </Notice>
    );
  if (!query.data || query.data.teamId !== teamId) return <p role="status">正在读取工作流…</p>;
  const { workflows, leader } = query.data;
  const flow = workflows.find((w) => w.workflowId === selected) ?? primaryFlow(workflows);
  if (!flow) return <p>等待主 Bot 建立首条工作流</p>;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        {workflows.length > 1 ? (
          <OptionSelect
            aria-label="选择工作流"
            value={flow.workflowId}
            options={workflows.map((w) => ({
              label: w.name + " v" + w.version,
              value: w.workflowId,
            }))}
            onValueChange={choose}
          />
        ) : (
          <SectionHeading variant="title">
            {flow.name} <span className="text-muted-foreground">v{flow.version}</span>
          </SectionHeading>
        )}
        {!flow.enabled && <span className="text-body-sm text-muted-foreground">已停用</span>}
        <span className="min-w-0 flex-1 text-body-sm text-muted-foreground">{flow.purpose}</span>
        <Button
          variant="ghost"
          className="bg-tone-gold/10 text-tone-gold"
          onClick={() => open(flow)}
        >
          <Star />
          满意度打分 / 优化建议
        </Button>
      </div>
      <Runs
        key={flow.workflowId}
        teamId={teamId}
        spaceId={spaceId}
        uid={uid}
        flow={flow}
        data={data}
        primary={flow === primaryFlow(workflows)}
      />
      {score && (
        <Score teamId={teamId} flow={score} leader={leader} close={() => open(undefined)} />
      )}
    </>
  );
}

// Only order/ references correspond to work records. A Bot task ID is not a work ID.
export async function readWorkTitles(spaceId: string, ids: string[], signal: AbortSignal) {
  const titles = new Map<string, string>();
  // The overview contract accepts at most 40 explicit work IDs per request.
  for (let offset = 0; offset < ids.length; offset += 40) {
    const filters = new URLSearchParams({ spaceId });
    for (const id of ids.slice(offset, offset + 40)) filters.append("workId", id);
    const { items } = await getWorkOverview(filters, signal);
    for (const item of items) {
      const numbers = [item.goalRef?.goalNo, item.taskNo].filter(
        (code) => code && /^[GT]-\d+$/.test(code),
      );
      const title = workTitle(item.title);
      const label =
        title === "未命名工作单" ? numbers.join(" · ") : [...numbers, title].join(" · ");
      if (label) titles.set("order/" + item.workId, label);
    }
  }
  return titles;
}

function useWorkTitles(uid: string, data: Internal) {
  const ids = data.tasks.filter((t) => t.taskId.startsWith("order/")).map((t) => t.taskId.slice(6));
  const query = useQuery({
    ...live,
    queryKey: ["torchling", "workflow-task-titles", uid, data.spaceId, data.teamId, ids],
    enabled: ids.length > 0,
    queryFn: ({ signal }) => readWorkTitles(data.spaceId, ids, signal),
  });
  useLiveRefresh(
    () => query.isEnabled && query.refetch({ cancelRefetch: false }),
    undefined,
    "execution",
  );
  return query.isError ? undefined : query.data;
}

function Runs({
  teamId,
  uid,
  flow,
  data,
  primary,
}: Scope & { uid: string; flow: Workflow; data: Internal; primary: boolean }) {
  const query = useDetails(teamId, flow);
  const titles = useWorkTitles(uid, data);
  const [history, show] = useState<boolean>();
  if (query.isError)
    return (
      <Notice tone="error">
        {query.error.message}
        <Button variant="ghost" onClick={() => void query.refetch()}>
          重试
        </Button>
      </Notice>
    );
  if (!query.data) return <p role="status">正在读取运行细节…</p>;
  const tasks = data.tasks.map((task) => ({
    ...task,
    title: titles?.get(task.taskId) ?? task.title,
  }));
  const byInstance = new Map(tasks.map((task) => [task.instanceId, task.title]));
  const details = {
    ...query.data,
    tasks: query.data.tasks.map((task) => ({
      ...task,
      title: byInstance.get(task.id) ?? task.title,
    })),
  };
  const topology = primary ? { ...data, tasks } : flowTopology(details, data);
  const showHistory = history ?? inFlightTasks(topology).length === 0;
  return (
    <>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3">
        {[
          ["使用次数", flow.usageCount + " 次"],
          ["平均耗时", duration(flow.efficiency.averageSeconds)],
          ["一次通过率", rate(flow.efficiency.firstPassRate)],
          ["满意度", stars(flow)],
          ["在途工作单", inFlightTasks(topology).length + " 项"],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl bg-muted/50 px-4 py-3">
            <dt className="text-label text-muted-foreground">{label}</dt>
            <dd className="mt-1 font-semibold text-heading3 tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex gap-2">
        {["在途与拓扑", "节点与运行记录"].map((label, i) => (
          <Button
            key={label}
            size="sm"
            aria-pressed={showHistory === Boolean(i)}
            variant="ghost"
            className="aria-pressed:bg-accent"
            onClick={() => show(Boolean(i))}
          >
            {label}
          </Button>
        ))}
      </div>
      {showHistory ? (
        <Content details={details} />
      ) : (
        <Topology data={topology} compact={false} uid={uid} />
      )}
    </>
  );
}

// Each run follows the revision it entered, even after a new version is published.
function flowTopology({ workflow, members, tasks, revisions }: Details, data: Internal) {
  return {
    ...data,
    nodes: workflow.nodes,
    version: workflow.version,
    revisions,
    members: data.members.map((m) => ({ ...m, name: members[m.id] ?? m.name })),
    tasks: tasks.map((t) => ({
      ...t,
      taskId: t.id,
      instanceId: t.id,
      revision: t.version,
      currentNodeId: t.node,
      nodes: revisions.find((r) => r.version === t.version)?.nodes ?? workflow.nodes,
    })),
  };
}
