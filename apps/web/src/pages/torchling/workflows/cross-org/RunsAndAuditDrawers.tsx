import { Button, FieldGroup, Input, OptionSelect, Textarea } from "@rakazo/ui-web";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ArrowRight, Download, Play } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { TorchlingModal } from "../../../../components/TorchlingModal";
import { labels } from "../Builder";
import { denied, downloadArtifact, fetchCrossOrgAudit, live, time } from "../client";
import { Drawer, Labeled } from "./InspectorDrawer";
import { topology } from "./layout";
import type { Command, DisplayGraph, Flow, Run, Send } from "./schemas";
import { label, nodeLabel } from "./schemas";

type Base = { flow: Flow; close: () => void; clear: () => void };
export function Retry({ name, retry }: { name: string; retry: () => void }) {
  return (
    <div role="alert" className="flex items-center justify-center gap-3 py-3 text-body-sm">
      {name}暂时不可用
      <Button size="lg" variant="outline" aria-label={`重试${name}`} onClick={retry}>
        重试
      </Button>
    </div>
  );
}
export function AuditDrawer({ flow, scope, close, clear }: Base & { scope: readonly unknown[] }) {
  const audit = useInfiniteQuery({
    ...live,
    queryKey: [...scope, "audit", flow.id, flow.authVersion],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => fetchCrossOrgAudit(flow.id, pageParam, signal),
    getNextPageParam: (page) => page.nextCursor,
  });
  const blocked = denied(audit.error);
  useEffect(() => {
    if (blocked) clear();
  }, [blocked, clear]);
  if (blocked) return null;
  return (
    <Drawer title="审计记录" close={close}>
      <p className="text-body-sm text-muted-foreground">{label(flow.name)}</p>
      {audit.isPending && <p role="status">正在读取记录…</p>}
      {audit.data?.pages[0]?.items.length === 0 && <p>暂无记录</p>}
      <ol className="divide-y">
        {audit.data?.pages
          .flatMap((p) => p.items)
          .map((item) => (
            <li className="space-y-2 py-4" key={item.sourceKind + item.eventId}>
              <div className="flex justify-between text-body-sm text-muted-foreground">
                <span>
                  {item.allowed ? "已执行" : "已拦截"} · {label(item.actorName, "系统")}
                </span>
                <time>{time(item.createdAt)}</time>
              </div>
              <p>{label(item.summaryZh, "流程状态已变化")}</p>
            </li>
          ))}
      </ol>
      {audit.isError ? (
        <Retry
          name="审计记录"
          retry={() => void (audit.isFetchNextPageError ? audit.fetchNextPage() : audit.refetch())}
        />
      ) : (
        audit.hasNextPage && (
          <Button
            size="lg"
            variant="outline"
            disabled={audit.isFetching}
            onClick={() => void audit.fetchNextPage()}
          >
            加载更多
          </Button>
        )
      )}
    </Drawer>
  );
}
type Props = Base & {
  runs?: Run[];
  busy: boolean;
  send: Send;
  retry: () => void;
  feedback?: ReactNode;
  start: boolean;
};
function Start({
  flow,
  graph,
  send,
  busy,
}: {
  flow: Flow;
  graph: DisplayGraph;
  send: Send;
  busy: boolean;
}) {
  const intent = useRef<{ signature: string; key: string } | null>(null);
  const roots = topology(graph).starts;
  const options = graph.nodes
    .filter(
      (n) =>
        roots.includes(n.nodeId) && (!("isAuthorizedMemberNode" in n) || n.isAuthorizedMemberNode),
    )
    .map((n) => ({ value: n.nodeId, label: label(n.title) }));
  const [startNodeId, select] = useState(options[0]?.value ?? "");
  const [title, rename] = useState(""),
    [objective, setObjective] = useState(""),
    [summary, summarize] = useState("");
  const allowed = new Set(
    graph.edges.filter((e) => e.fromNodeId === startNodeId).flatMap((e) => e.allowedFields),
  );
  return (
    <FieldGroup className="gap-4">
      {options.length > 1 && (
        <Labeled title="从哪里开始">
          <OptionSelect
            size="lg"
            aria-label="起点"
            options={options}
            value={startNodeId}
            onValueChange={(id) => {
              select(id);
              setObjective("");
              summarize("");
            }}
          />
        </Labeled>
      )}
      <Labeled title="任务标题">
        <Input
          size="lg"
          aria-label="任务标题"
          value={title}
          onChange={(e) => rename(e.target.value)}
        />
      </Labeled>
      {allowed.has("objective") && (
        <Labeled title="目标">
          <Textarea
            aria-label="目标"
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
          />
        </Labeled>
      )}
      {allowed.has("summary") && (
        <Labeled title="摘要">
          <Textarea aria-label="摘要" value={summary} onChange={(e) => summarize(e.target.value)} />
        </Labeled>
      )}
      <Button
        size="lg"
        disabled={busy || !title.trim() || !options.some((o) => o.value === startNodeId)}
        onClick={() => {
          const payload = {
            title: title.trim(),
            objective: (allowed.has("objective") && objective) || undefined,
            summary: (allowed.has("summary") && summary) || undefined,
          };
          // A lost response leaves this start form mounted. Layout changes do not change the task.
          const signature = JSON.stringify([
            flow.id,
            flow.authVersion,
            flow.graphDigest,
            startNodeId,
            payload,
          ]);
          if (intent.current?.signature !== signature)
            intent.current = { signature, key: crypto.randomUUID() };
          send({
            action: "start",
            flowId: flow.id,
            startNodeId,
            payload,
            idempotencyKey: intent.current.key,
          });
        }}
      >
        发起任务
      </Button>
    </FieldGroup>
  );
}
const states = {
  running: "进行中",
  waiting_review: "待审批",
  paused_by_revoke: "已暂停",
  completed: "已完成",
  cancelled: "已取消",
};
const deliveryStates = {
  delivered: "已交接",
  pending_review: "待审批",
  paused_by_revoke: "已暂停",
  cancelled: "已取消",
  superseded_any: "已由其他分支交接",
};
function Task({
  flow,
  run,
  send,
  busy,
  clear,
}: Pick<Props, "flow" | "send" | "busy" | "clear"> & { run: Run }) {
  const graph = flow.graph ?? flow.readonlySubgraph;
  const [decision, confirm] = useState<{ title: string; command: Command }>();
  const [failure, fail] = useState(false);
  const download = useRef<AbortController | null>(null);
  useEffect(() => () => download.current?.abort(), []);
  async function open(nodeId: string, edgeId: string, version: number) {
    download.current?.abort();
    download.current = new AbortController();
    const { signal } = download.current;
    fail(false);
    try {
      await downloadArtifact(flow.id, run.id, nodeId, edgeId, version, signal);
    } catch (error) {
      if (signal.aborted) return;
      if (denied(error)) clear();
      else fail(true);
    }
  }
  const base = { flowId: flow.id, runId: run.id, runRevision: run.revision };
  const paused = run.state === "paused_by_revoke";
  const enabled =
    flow.status === "active" && (run.state === "running" || run.state === "waiting_review");
  const allowed = run.availableActions;
  const manager = !!flow.graph && flow.permissions.canEdit;
  const [key] = useState(() => crypto.randomUUID());
  function action(title: string, command: Command, danger = false) {
    return (
      <Button
        size="lg"
        variant={danger ? "destructive" : "outline"}
        key={JSON.stringify(command)}
        disabled={busy}
        onClick={() => (danger ? confirm({ title, command }) : send(command))}
      >
        {title}
      </Button>
    );
  }
  return (
    <section className="space-y-4 border-t py-4">
      <div className="flex items-start justify-between gap-2">
        <strong>{label(run.title)}</strong>
        <span className="shrink-0 text-body-sm">{states[run.state]}</span>
      </div>
      <p className="text-body-sm text-muted-foreground">
        {label(run.startedByName, "发起人")} · {time(run.startedAt)}
      </p>
      {run.activeNodeIds.length > 0 && (
        <p>{run.activeNodeIds.map((id) => nodeLabel(graph, id)).join("、")}</p>
      )}
      {run.deliveries.map((d) => {
        const edge = graph.edges.find(
          (e) =>
            e.edgeId === d.edgeId && e.fromNodeId === d.fromNodeId && e.toNodeId === d.toNodeId,
        );
        if (!edge) return null;
        const version = d.artifactVersion ?? run.artifactVersion;
        const payload = d.deliveredPayload;
        return (
          <div key={d.deliveryId} className="space-y-2 text-body-sm">
            <div className="flex flex-wrap items-center gap-1">
              {nodeLabel(graph, d.fromNodeId)} <ArrowRight size={14} />{" "}
              {nodeLabel(graph, d.toNodeId)} · {deliveryStates[d.deliveryState]}
            </div>
            {payload &&
              (["title", "objective", "summary"] as const).map(
                (field) =>
                  edge.allowedFields.includes(field) &&
                  payload[field] && (
                    <p key={field} className="text-muted-foreground">
                      {labels[field]}　{label(payload[field])}
                    </p>
                  ),
              )}
            {enabled &&
              payload?.artifactRef &&
              edge.allowedFields.includes("artifact_ref") &&
              d.canDownload !== false &&
              version &&
              d.deliveryState === "delivered" && (
                <Button
                  size="lg"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void open(d.toNodeId, d.edgeId, version)}
                >
                  <Download />
                  下载交付产物
                </Button>
              )}
          </div>
        );
      })}
      {failure && <p role="alert">暂时无法下载，请重试</p>}
      <div className="flex flex-wrap gap-2">
        {enabled &&
          allowed.map((item) => {
            switch (item.kind) {
              case "advance": {
                const e = graph.edges.find(
                  (e) =>
                    e.edgeId === item.edgeId &&
                    e.fromNodeId === item.fromNodeId &&
                    e.toNodeId === item.toNodeId,
                );
                if (!e) return null;
                return action(
                  `${nodeLabel(graph, e.fromNodeId)} · ${e.requireReview ? "提交审批" : "交接至"}${nodeLabel(graph, e.toNodeId)}`,
                  {
                    ...base,
                    action: "advance",
                    fromNodeId: item.fromNodeId,
                    edgeId: e.edgeId,
                    payload: { title: run.title },
                    idempotencyKey: key,
                  },
                );
              }
              case "approve":
                return flow.graph &&
                  run.deliveries.some(
                    (d) => d.deliveryId === item.deliveryId && d.deliveryState === "pending_review",
                  )
                  ? action("批准交接", {
                      ...base,
                      action: "approve",
                      deliveryId: item.deliveryId,
                      idempotencyKey: key,
                    })
                  : null;
              case "complete_node":
                return action(`完成${nodeLabel(graph, item.nodeId)}`, {
                  ...base,
                  action: "complete_node",
                  nodeId: item.nodeId,
                  idempotencyKey: key,
                });
              default:
                return null;
            }
          })}
        {paused &&
          flow.status === "active" &&
          (manager || allowed.some((a) => a.kind === "resume_run")) &&
          action("恢复任务", { ...base, action: "resume_run", idempotencyKey: key })}
        {(allowed.some((a) => a.kind === "cancel_run") || (paused && manager)) &&
          action("取消任务", { ...base, action: "cancel_run", idempotencyKey: key }, true)}
        {run.canRevokeArtifact &&
          action("撤回产物", { ...base, action: "revoke_artifact", idempotencyKey: key }, true)}
      </div>
      {decision && (
        <TorchlingModal
          title={decision.title}
          size="sm"
          onClose={() => confirm(undefined)}
          footer={
            <>
              <Button size="lg" variant="ghost" onClick={() => confirm(undefined)}>
                返回
              </Button>
              <Button
                size="lg"
                variant="destructive"
                onClick={() => {
                  confirm(undefined);
                  send(decision.command);
                }}
              >
                确认{decision.title}
              </Button>
            </>
          }
        >
          {label(run.title)}
        </TorchlingModal>
      )}
    </section>
  );
}
export function RunsDrawer({
  flow,
  runs,
  busy,
  send,
  retry,
  start,
  close,
  clear,
  feedback,
}: Props) {
  const [creating, create] = useState(start);
  const graph = flow.graph ?? flow.readonlySubgraph;
  return (
    <Drawer title={creating ? "新建任务" : "在途任务"} close={close} feedback={feedback}>
      {!runs ? (
        <Retry name="在途任务" retry={retry} />
      ) : (
        <>
          {flow.permissions.canStart &&
            flow.status === "active" &&
            (creating ? (
              <Start flow={flow} graph={graph} send={send} busy={busy} />
            ) : (
              <Button size="lg" disabled={busy} onClick={() => create(true)}>
                <Play />
                新建任务
              </Button>
            ))}
          {!creating && !runs.length && <p>暂无在途任务</p>}
          {!creating &&
            runs.map((run) => (
              <Task
                key={`${run.id}:${run.revision}`}
                flow={flow}
                run={run}
                busy={busy}
                send={send}
                clear={clear}
              />
            ))}
        </>
      )}
    </Drawer>
  );
}
