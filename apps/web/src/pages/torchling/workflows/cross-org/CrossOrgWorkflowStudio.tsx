import { Button, Input, OptionSelect, Textarea } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, History, Pause, Play, Plus, Settings2, Workflow } from "lucide-react";
import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { TorchlingModal } from "../../../../components/TorchlingModal";
import { useSave } from "../../../../lib/query/query";
import { labels } from "../Builder";
import { denied, fetchCrossOrgCenter, live, sendCrossOrg, WorkflowError } from "../client";
import type { Inspect } from "./FlowCanvas";
import { FlowCanvas, ink } from "./FlowCanvas";
import type { Design } from "./InspectorDrawer";
import { InspectorDrawer } from "./InspectorDrawer";
import { autoLayout, validateGraph } from "./layout";
import { AuditDrawer, Retry, RunsDrawer } from "./RunsAndAuditDrawers";
import type { Command, Flow, Run, Send, Space } from "./schemas";
import { label, versions } from "./schemas";

type Identity = { orgId: string | null; userId: string | null; spaceId: string | null };
const statuses = {
  active: "已启用",
  paused: "已暂停",
  draft: "草稿",
  pending_peer: "待确认",
  archived: "已归档",
};
const fresh: Design = { name: "", description: "", graph: { nodes: [], edges: [] } };
type Panel = Inspect | "audit" | "runs" | "start";
type Decision =
  | { kind: "switch"; id: string | null }
  | { kind: "pause" | "discard" }
  | { kind: "reject"; version: string; binding: ReturnType<typeof peerBinding> };
function peerBinding(flow: Flow) {
  return {
    flowId: flow.id,
    authVersion: flow.authVersion,
    graphDigest: flow.graphDigest,
    spaceIds: [...flow.myPendingSpaces],
  };
}
function Heading() {
  return <h1 className="text-heading2 font-semibold tracking-tight">跨组织工作流</h1>;
}
export function CrossOrgWorkflowStudio(identity: Identity) {
  if (!identity.userId) return null;
  return (
    <Workspace
      key={JSON.stringify([identity.orgId, identity.userId, identity.spaceId])}
      {...identity}
    />
  );
}
function Workspace({ orgId, userId, spaceId }: Identity) {
  const client = useQueryClient();
  const mount = useId();
  const [selected, select] = useState<string | null>();
  const [lost, lock] = useState(false);
  const scope = ["cross-org", orgId, userId, spaceId, mount] as const;
  const clear = useCallback(() => {
    lock(true);
    select(undefined);
    client.removeQueries({ queryKey: ["cross-org", orgId, userId, spaceId, mount] });
  }, [client, orgId, userId, spaceId, mount]);
  const query = useQuery({
    ...live,
    enabled: !lost,
    queryKey: [...scope, "directory"],
    queryFn: ({ signal }) => fetchCrossOrgCenter(signal),
  });
  useLayoutEffect(() => {
    if (denied(query.error)) clear();
  }, [query.error, clear]);
  const data = query.data;
  const creating = selected === null && !!data?.directory?.canCreate;
  const item = creating
    ? undefined
    : (data?.flows.find((x) => x.id === selected) ?? data?.flows[0]);
  const flow = item?.flow;
  function retry() {
    if (lost) lock(false);
    else void query.refetch();
  }
  const canCreate = data?.directory?.canCreate === true;
  const busy = query.isFetching || query.isError || !data?.directory;
  const flowId = creating ? null : item?.id;
  return (
    <main
      data-testid="cross-workflows"
      className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 px-3 py-4 sm:px-6 sm:py-6 lg:px-9"
      style={{ color: ink }}
    >
      {lost || denied(query.error) ? (
        <>
          <Heading />
          <Retry name="访问权限" retry={retry} />
        </>
      ) : !data ? (
        <>
          <Heading />
          {query.isError ? (
            <Retry name="工作流目录" retry={retry} />
          ) : (
            <p role="status">正在读取工作流…</p>
          )}
        </>
      ) : (
        <>
          {(!data.directory || query.isError) && <Retry name="工作流目录" retry={retry} />}
          <Editor
            key={JSON.stringify([flowId, flow?.permissions, canCreate, !!data.directory])}
            scope={scope}
            flow={flow}
            runs={item?.runs}
            creating={creating}
            canCreate={canCreate}
            spaces={data.directory?.spaces ?? []}
            busy={busy}
            select={select}
            retry={retry}
            clear={clear}
            menu={data.flows.map((f) => ({ value: f.id, label: label(f.name) }))}
            current={item?.id}
          />
        </>
      )}
    </main>
  );
}
type Props = {
  scope: readonly unknown[];
  flow?: Flow;
  runs?: Run[];
  spaces: Space[];
  creating: boolean;
  canCreate: boolean;
  busy: boolean;
  select: (id: string | null | undefined) => void;
  retry: () => void;
  clear: () => void;
  menu: { value: string; label: string }[];
  current?: string;
};
function Editor({
  scope,
  flow,
  runs,
  spaces,
  creating,
  canCreate,
  busy,
  select,
  retry,
  clear,
  menu,
  current,
}: Props) {
  const [draft, edit] = useState<Design>();
  const [layoutOnly, layout] = useState(false);
  const [opened, setOpened] = useState<{ panel: Panel; version: string; design?: Design }>();
  const panel = opened?.panel;
  const [decision, ask] = useState<Decision>();
  const [reason, explain] = useState("");
  const [notice, tell] = useState("");
  const stamp = useRef("");
  const seq = useRef(0);
  const request = useRef<AbortController | null>(null);
  const flowId = flow?.id ?? null;
  const version = JSON.stringify([
    flowId,
    flow?.authVersion,
    flow?.layoutRevision,
    flow?.graphDigest,
    flow?.status,
    flow?.myPendingSpaces.slice().sort(),
    flow?.pendingSpaces.map((s) => s.spaceId).sort(),
  ]);
  const isDirty = !!draft;
  const inspector = typeof panel === "object" ? opened : undefined;
  const changed =
    (isDirty && stamp.current !== version) ||
    (!!inspector && inspector.version !== version) ||
    (decision?.kind === "reject" && decision.version !== version);
  const permissions = flow?.permissions;
  const original = creating
    ? fresh
    : flow?.graph && permissions?.canEdit && flow.status !== "archived"
      ? { name: flow.name, description: flow.description, graph: flow.graph }
      : undefined;
  const design = original && (draft ?? original);
  const graph = design?.graph ?? flow?.graph ?? flow?.readonlySubgraph;
  function open(next: Panel) {
    setOpened({ panel: next, version, design: typeof next === "object" ? design : undefined });
  }
  const close = () => setOpened(undefined);
  function reset() {
    edit(undefined);
    layout(false);
    ask(undefined);
    close();
    tell("");
    explain("");
  }
  // A keyed editor owns exactly one org, user, space and flow. Each submission has its own sequence.
  useLayoutEffect(
    () => () => {
      seq.current++;
      request.current?.abort();
    },
    [],
  );
  const save = useSave({
    save: async (command: Command) => {
      // Only accepted writes advance the sequence. useSave rejects same-tick duplicates first.
      const requestSeq = ++seq.current;
      const source =
        command.action === "create" || command.action === "update"
          ? command.graph.nodes[0]?.spaceId
          : "spaceIds" in command
            ? command.spaceIds[0]
            : graph?.nodes.find((n) => spaces.some((s) => s.spaceId === n.spaceId))?.spaceId;
      request.current = new AbortController();
      const result = await sendCrossOrg(command, source, request.current.signal);
      if (seq.current !== requestSeq) throw Error("流程已切换");
      return { result, requestSeq };
    },
    stale: [[...scope, "directory"]],
    failed: "未能更新工作流",
    onSaved: ({ result, requestSeq }) => {
      if (seq.current === requestSeq) {
        reset();
        select(result.flowId);
      }
    },
    onFailed: (error) => {
      // useSave invokes callbacks only for the mounted editor and current identity.
      if (denied(error)) clear();
    },
  });
  const conflict =
    changed ||
    (!creating &&
      save.error instanceof WorkflowError &&
      save.error.status === 409 &&
      save.error.code === "STALE_REVISION");
  const disabled = busy || save.pending || conflict;
  const send: Send = (command) => {
    if (disabled) return;
    ask(undefined);
    tell("");
    save.run(command);
  };
  function apply(next: Design, position = false) {
    if (disabled || !design) return;
    if (!isDirty) stamp.current = inspector?.version ?? version;
    layout(position && (!isDirty || layoutOnly));
    edit(next);
    tell("");
    close();
  }
  function change(id: string | null) {
    if (id === current && !creating) return;
    if (isDirty) ask({ kind: "switch", id });
    else select(id);
  }
  function persist(publish: boolean) {
    if (!design || (publish && flow && !permissions?.canEnable)) return;
    const { name, description, graph } = design;
    const problem = !name.trim() ? "请填写工作流名称" : validateGraph(graph);
    if (problem) {
      tell(problem);
      return;
    }
    if (layoutOnly && flow) {
      send({
        action: "save_layout",
        ...versions(flow),
        layout: graph.nodes.map(({ nodeId, x, y }) => ({ nodeId, x, y })),
      });
      return;
    }
    const content = { name: name.trim(), description, graph, publishImmediately: publish };
    if (flow) send({ action: "update", ...versions(flow), ...content });
    else send({ action: "create", ...content });
  }
  function answer() {
    if (!flow?.myPendingSpaces.length || disabled) return;
    if (decision?.kind === "reject") {
      if (decision.version !== version || !reason.trim()) return;
      send({ action: "reject_peer", ...decision.binding, reason: reason.trim() });
    } else send({ action: "confirm_peer", ...peerBinding(flow) });
  }
  const feedback = conflict ? (
    <div role="alert">
      流程已变化。
      <Button
        size="lg"
        variant="outline"
        onClick={() => {
          save.reset();
          reset();
          retry();
        }}
      >
        刷新最新画布
      </Button>
    </div>
  ) : save.error ? (
    <div role="alert">
      {(save.error instanceof WorkflowError && save.error.message) || "操作未完成，请重试。"}
    </div>
  ) : null;
  const pending = flow?.status === "pending_peer" && !isDirty;
  const canEdit = !!design && !disabled;
  const primary =
    creating || isDirty ? (
      !layoutOnly && flow && !permissions?.canEnable ? null : (
        <Button size="lg" disabled={disabled} onClick={() => persist(!layoutOnly)}>
          {layoutOnly ? "保存布局" : creating ? "启用流程" : "保存并启用"}
        </Button>
      )
    ) : flow && permissions?.canEnable && (flow.status === "paused" || flow.status === "draft") ? (
      <Button
        size="lg"
        disabled={disabled || !flow.graph?.edges.length}
        onClick={() =>
          send({ action: flow.status === "paused" ? "resume" : "enable", ...versions(flow) })
        }
      >
        <Play />
        {flow.status === "paused" ? "恢复流程" : "启用流程"}
      </Button>
    ) : flow?.status === "active" && permissions?.canStart ? (
      <Button size="lg" disabled={disabled || !runs} onClick={() => open("start")}>
        <Play />
        发起任务
      </Button>
    ) : null;
  return (
    <>
      <header className="flex items-center justify-between gap-2">
        <Heading />
        {canCreate && !creating && (
          <Button
            size="lg"
            variant={menu.length ? "ghost" : "default"}
            data-cwf-home=""
            disabled={busy || save.pending}
            onClick={() => change(null)}
          >
            <Plus />
            新建工作流
          </Button>
        )}
      </header>
      {(creating || menu.length > 0) && (
        <div className="flex min-w-0 items-center gap-1 sm:gap-3">
          {creating ? (
            <Input
              size="lg"
              className="min-w-0 flex-1"
              placeholder="工作流名称"
              aria-label="工作流名称"
              value={design?.name ?? ""}
              disabled={disabled}
              onChange={(e) => design && apply({ ...design, name: e.target.value })}
            />
          ) : (
            <OptionSelect
              size="lg"
              aria-label="切换工作流"
              disabled={save.pending}
              value={current ?? null}
              className="min-w-0 flex-1 border-transparent bg-transparent text-left font-semibold shadow-none md:max-w-96"
              options={menu}
              onValueChange={change}
            />
          )}
          {flow && (
            <span
              className="hidden shrink-0 rounded-full px-3 py-1 text-body-sm sm:inline"
              style={{
                background: "var(--accent)",
                color: flow.status === "active" ? "var(--success)" : ink,
              }}
            >
              {isDirty ? "未保存" : statuses[flow.status]}
            </span>
          )}
          {design && (
            <Button
              size="icon-lg"
              variant="ghost"
              title="流程设置"
              aria-label="流程设置"
              disabled={disabled}
              onClick={() => open({ kind: "details" })}
            >
              <Settings2 />
            </Button>
          )}
          <div className="ms-auto flex shrink-0 items-center gap-0.5 sm:gap-2">
            {creating || isDirty ? (
              <>
                <Button
                  size="lg"
                  variant="ghost"
                  className="max-sm:px-1"
                  disabled={save.pending}
                  onClick={() => (isDirty ? ask({ kind: "discard" }) : select(undefined))}
                >
                  取消
                </Button>
                {!layoutOnly && (
                  <Button
                    size="lg"
                    variant="ghost"
                    className="max-sm:px-1"
                    disabled={disabled}
                    onClick={() => persist(false)}
                  >
                    存草稿
                  </Button>
                )}
              </>
            ) : (
              flow && (
                <>
                  <Button
                    size="lg"
                    variant="ghost"
                    className="max-sm:px-2"
                    aria-label={`在途任务 (${runs?.length ?? "…"})`}
                    onClick={() => open("runs")}
                  >
                    <Activity />
                    <span className="max-md:hidden">在途任务</span>
                    {runs?.length ?? "…"}
                  </Button>
                  {permissions?.canViewAudit && (
                    <Button
                      size="lg"
                      variant="ghost"
                      className="max-sm:px-2"
                      aria-label="审计记录"
                      onClick={() => open("audit")}
                    >
                      <History />
                      <span className="max-lg:hidden">审计记录</span>
                    </Button>
                  )}
                  {permissions?.canPause && (
                    <Button
                      size="lg"
                      variant="ghost"
                      className="max-sm:px-2"
                      aria-label="暂停流程"
                      title="暂停流程"
                      disabled={disabled}
                      onClick={() => ask({ kind: "pause" })}
                    >
                      <Pause />
                      <span className="max-lg:hidden">暂停流程</span>
                    </Button>
                  )}
                </>
              )
            )}
            {primary}
          </div>
        </div>
      )}
      {flow && !isDirty && (
        <div className="flex items-center gap-2 text-body-sm text-muted-foreground">
          <span className="shrink-0 sm:hidden">{statuses[flow.status]}</span>
          {flow.readonlySubgraph && <span className="shrink-0">只读</span>}
          <span className="min-w-0 truncate sm:hidden">{label(flow.name)}</span>
          <span className="hidden truncate sm:inline">{label(flow.description, "")}</span>
        </div>
      )}
      {pending && (flow.graph || flow.readonlySubgraph) && (
        <section
          aria-label="待确认"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted px-4 py-3"
        >
          <div className="min-w-0 space-y-1 text-body-sm">
            <strong>
              等待
              {flow.pendingSpaces
                .filter(
                  (s) => !flow.myPendingSpaces.length || flow.myPendingSpaces.includes(s.spaceId),
                )
                .map((s) => label(s.spaceName))
                .join("、")}
              确认
            </strong>
            {(flow.graph ?? flow.readonlySubgraph).edges
              .filter(
                (e) =>
                  !flow.myPendingSpaces.length ||
                  (flow.graph ?? flow.readonlySubgraph).nodes.some(
                    (n) =>
                      (n.nodeId === e.fromNodeId || n.nodeId === e.toNodeId) &&
                      !!n.spaceId &&
                      flow.myPendingSpaces.includes(n.spaceId),
                  ),
              )
              .map((e) => {
                const space = (id: string) =>
                  label(
                    flow.graph?.nodes.find((n) => n.nodeId === id)?.spaceName ??
                      flow.readonlySubgraph?.nodes.find((n) => n.nodeId === id)?.spaceLabel,
                  );
                return (
                  <p key={e.edgeId}>
                    {space(e.fromNodeId)} → {space(e.toNodeId)} ·{" "}
                    {e.allowedFields.map((k) => labels[k]).join("、")} ·{" "}
                    {e.requireReview ? "需审批" : "直接交接"}
                  </p>
                );
              })}
          </div>
          {flow.myPendingSpaces.length > 0 && (
            <div className="flex gap-2">
              {permissions?.canRejectPeer && (
                <Button
                  size="lg"
                  variant="ghost"
                  disabled={disabled}
                  onClick={() => {
                    explain("");
                    ask({ kind: "reject", version, binding: peerBinding(flow) });
                  }}
                >
                  退回
                </Button>
              )}
              {permissions?.canConfirmPeer && (
                <Button size="lg" disabled={disabled} onClick={() => answer()}>
                  确认启用
                </Button>
              )}
            </div>
          )}
        </section>
      )}
      {isDirty && flow?.status === "active" && !layoutOnly && (
        <p role="status" className="text-body-sm">
          保存修改将收回原有授权并暂停在途任务，涉及其他负责人时需重新确认。
        </p>
      )}
      {design && (
        <div
          data-testid="cross-org-boundary-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/50 px-3.5 py-2.5 text-body-sm text-muted-foreground"
        >
          <span>
            {design.graph.nodes.length >= 2 &&
            new Set(design.graph.nodes.map((n) => n.spaceId)).size === 1
              ? "当前画布节点均位于同一空间，无法建立跨组织连线；请添加其他空间节点，或在 AI 组织内部工作流中配置同空间席位流转。"
              : "跨组织连线仅连接不同空间或组织；建立连线时需选择来源、目标节点并填写必填「交接要求」。"}
          </span>
          <a
            href="/w/org/ai-orgs"
            data-testid="cross-org-banner-goto-ai-orgs"
            className="shrink-0 font-medium text-primary underline underline-offset-4"
          >
            前往 AI 组织内部工作流
          </a>
        </div>
      )}
      {notice && (
        <p role="alert" className="text-body-sm">
          {notice}
        </p>
      )}
      {!panel && decision?.kind !== "reject" && feedback}
      {graph ? (
        <FlowCanvas
          graph={graph}
          editable={canEdit ? design?.graph : undefined}
          paused={!isDirty && flow?.status === "paused"}
          active={flow?.status === "active" && (!isDirty || layoutOnly)}
          inspect={open}
          organize={() => design && apply({ ...design, graph: autoLayout(design.graph) }, true)}
          move={(id, pos) =>
            design &&
            apply(
              {
                ...design,
                graph: {
                  ...design.graph,
                  nodes: design.graph.nodes.map((n) => (n.nodeId === id ? { ...n, ...pos } : n)),
                },
              },
              true,
            )
          }
        />
      ) : current ? (
        <Retry name="流程图" retry={retry} />
      ) : (
        <div className="grid flex-1 place-content-center justify-items-center gap-4 py-20 text-muted-foreground">
          <Workflow size={40} />
          {canCreate ? "新建工作流，连接协作空间。" : "暂无可参与的跨组织流程"}
          <p className="max-w-lg px-4 text-center text-body-sm leading-relaxed">
            此处管理跨组织协作流程图与跨空间授权；单个 AI
            组织内部工作流请前往「工作台」顶部点「查看详情 ↗」查看
          </p>
        </div>
      )}
      {typeof panel === "object" && graph && (
        <InspectorDrawer
          choice={panel}
          graph={inspector?.design?.graph ?? graph}
          design={inspector?.design}
          flow={flow}
          spaces={spaces}
          apply={apply}
          close={close}
          disabled={disabled}
          feedback={feedback}
          disconnect={
            flow && flow.graph?.edges.length === 1 && !isDirty
              ? (id) => send({ action: "disconnect_and_pause", ...versions(flow), edgeId: id })
              : undefined
          }
          archive={
            flow && !isDirty && (permissions?.canArchive ?? permissions?.canEdit)
              ? () => send({ action: "archive", ...versions(flow) })
              : undefined
          }
        />
      )}
      {flow && (panel === "runs" || panel === "start") && (
        <RunsDrawer
          flow={flow}
          start={panel === "start"}
          busy={disabled}
          runs={runs}
          send={send}
          retry={retry}
          close={close}
          clear={clear}
          feedback={feedback}
        />
      )}
      {flow && panel === "audit" && permissions?.canViewAudit && (
        <AuditDrawer flow={flow} scope={scope} clear={clear} close={close} />
      )}
      {decision && (
        <TorchlingModal
          title={
            decision.kind === "pause"
              ? "暂停流程"
              : decision.kind === "reject"
                ? "退回修改"
                : "放弃未保存的修改？"
          }
          size="sm"
          onClose={() => ask(undefined)}
          footer={
            <>
              <Button size="lg" variant="ghost" onClick={() => ask(undefined)}>
                取消
              </Button>
              <Button
                size="lg"
                disabled={
                  (decision.kind === "reject" && (!reason.trim() || disabled)) || save.pending
                }
                onClick={() => {
                  if (decision.kind === "pause" && flow)
                    send({ action: "pause", ...versions(flow) });
                  else if (decision.kind === "reject") answer();
                  else {
                    reset();
                    if (decision.kind === "switch") select(decision.id);
                    else if (creating) select(undefined);
                  }
                }}
              >
                {decision.kind === "pause"
                  ? "确认暂停"
                  : decision.kind === "reject"
                    ? "确认退回"
                    : decision.kind === "switch"
                      ? "放弃并切换"
                      : "放弃修改"}
              </Button>
            </>
          }
        >
          {decision.kind === "reject" && feedback}
          {decision.kind === "pause" ? (
            "立即收回本流程的全部连线授权，并暂停在途任务。"
          ) : decision.kind === "reject" ? (
            <Textarea
              aria-label="退回原因"
              disabled={conflict}
              placeholder="告诉对方需要修改什么"
              value={reason}
              onChange={(e) => explain(e.target.value)}
            />
          ) : (
            "取消可继续编辑当前工作流。"
          )}
        </TorchlingModal>
      )}
    </>
  );
}
