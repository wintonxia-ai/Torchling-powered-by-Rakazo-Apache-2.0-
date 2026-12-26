import { Button, SectionHeading, Textarea, toast } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Play, Plus, Workflow } from "lucide-react";
import { Suspense, useCallback, useLayoutEffect, useRef, useState } from "react";
import { Link, useInRouterContext, useSearchParams } from "react-router-dom";
import { TorchlingModal } from "../../../../components/TorchlingModal";
import { lazyComponent } from "../../../../lib/platform/preload-recovery";
import { useSave } from "../../../../lib/query/query";
import { useEventListener } from "../../../../lib/use-event-listener";
import { authorizedList } from "../../../../shell-v3/navigation-cache";
import { labels } from "../Builder";
import { denied, fetchCrossOrgCenter, live, sendCrossOrg, WorkflowError } from "../client";
import type { Inspect } from "./FlowCanvas";
import { FlowCanvas } from "./FlowCanvas";
import { FlowManagerDrawer } from "./FlowManagerDrawer";
import type { Design } from "./InspectorDrawer";
import { assigned, InspectorDrawer } from "./InspectorDrawer";
import type { Point } from "./layout";
import { arrangeXY, syncPolicies, validateGraph } from "./layout";
import { AuditDrawer, Retry, RunsDrawer } from "./RunsAndAuditDrawers";
import type { Command, Flow, Run, Send, Space } from "./schemas";
import { label, versions } from "./schemas";
import { WorkflowDualViewBar } from "./WorkflowDualViewBar";
import type { CanvasSelection, QuickAddRequest } from "./xyflow/contracts";
import { guardShortcut, useDesignHistory } from "./xyflow/useDesignHistory";

const InternalView = lazyComponent(() =>
  import("./EmbeddedInternalWorkflowView").then((m) => m.EmbeddedInternalWorkflowView),
);
type Identity = { orgId: string | null; userId: string | null; spaceId: string | null };
type View = { internal: boolean; preferredSpace?: string; switchView: (spaceId?: string) => void };
const fresh: Design = { name: "", description: "", graph: { nodes: [], edges: [] } };
type Panel = Inspect | "audit" | "runs" | "start";
type Decision =
  | { kind: "switch"; id: string | null }
  | { kind: "pause" | "discard" }
  | { kind: "view"; space?: string }
  | { kind: "inspector"; next?: Panel }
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
  return <SectionHeading variant="heading">跨组织工作流</SectionHeading>;
}
export function CrossOrgWorkflowStudio(identity: Identity) {
  const routed = useInRouterContext();
  if (!identity.userId) return null;
  const key = JSON.stringify([identity.orgId, identity.userId, identity.spaceId]);
  return routed ? <Routed key={key} {...identity} /> : <Workspace key={key} {...identity} />;
}
function Routed(identity: Identity) {
  const [params, set] = useSearchParams();
  const [preferredSpace, prefer] = useState<string>();
  const internal = params.get("view") === "internal";
  return (
    <Workspace
      {...identity}
      view={{
        internal,
        preferredSpace,
        switchView: (space) => {
          prefer(space);
          set(internal ? {} : { view: "internal" }, { replace: true });
        },
      }}
    />
  );
}
function Workspace({ orgId, userId, spaceId, view: route }: Identity & { view?: View }) {
  const [local, show] = useState<{ space?: string }>();
  const view: View = route ?? {
    internal: !!local,
    preferredSpace: local?.space,
    switchView: (space) => show(local ? undefined : { space }),
  };
  const client = useQueryClient();
  const [selected, select] = useState<string | null>();
  const [lost, lock] = useState(false);
  const scope = ["cross-org", orgId, userId, spaceId] as const;
  const clear = useCallback(() => {
    lock(true);
    select(undefined);
    client.removeQueries({ queryKey: ["cross-org", orgId, userId, spaceId] });
  }, [client, orgId, userId, spaceId]);
  const query = useQuery({
    ...live,
    ...authorizedList,
    enabled: !lost && !view.internal,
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
      className="flex w-full min-h-0 min-w-0 flex-1 flex-col text-foreground"
    >
      {view.internal ? (
        <>
          <WorkflowDualViewBar internal switchView={() => view.switchView()} />
          <Suspense fallback={<p role="status">正在读取组织…</p>}>
            <InternalView preferredSpace={view.preferredSpace} />
          </Suspense>
        </>
      ) : lost || denied(query.error) ? (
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
            key={JSON.stringify([creating, flowId, flow?.permissions, canCreate, !!data.directory])}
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
            menu={data.flows}
            view={view}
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
  menu: Awaited<ReturnType<typeof fetchCrossOrgCenter>>["flows"];
  view: View;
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
  view,
  current,
}: Props) {
  const routed = useInRouterContext();
  const [draft, edit] = useState<Design>();
  const [layoutOnly, layout] = useState(false);
  const [manager, manage] = useState(false);
  const [unapplied, mark] = useState(false);
  const [opened, setOpened] = useState<{
    panel: Panel;
    version: string;
    design?: Design;
    confirmDisconnect?: number;
  }>();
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
  function open(next: Panel, confirmDisconnect = false) {
    if (unapplied) {
      ask({ kind: "inspector", next });
      return;
    }
    manage(false);
    setOpened({
      panel: next,
      version,
      design: typeof next === "object" ? design : undefined,
      confirmDisconnect: confirmDisconnect ? (opened?.confirmDisconnect ?? 0) + 1 : undefined,
    });
  }
  function close() {
    mark(false);
    setOpened(undefined);
  }
  function dismiss() {
    if (unapplied) ask({ kind: "inspector" });
    else close();
  }
  function reset() {
    history.clear();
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
    onSaved: ({ result, requestSeq }, command) => {
      if (seq.current === requestSeq) {
        reset();
        select(result.flowId);
        if (["create", "update", "save_layout"].includes(command.action))
          toast.success("工作流已保存");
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
  useEventListener(
    unapplied ? window : null,
    "keydown",
    (event) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        ["z", "y"].includes(event.key.toLowerCase()) &&
        !guardShortcut(event)
      ) {
        event.preventDefault();
        toast.info("请先应用或取消检查器中的修改");
      }
    },
    true,
  );
  const history = useDesignHistory({
    current: design ? { design, layoutOnly } : undefined,
    enabled: !!design && !disabled,
    restore: (entry) => {
      const originalState = JSON.stringify(entry.design) === JSON.stringify(original);
      stamp.current = version;
      edit(originalState ? undefined : entry.design);
      layout(!originalState && entry.layoutOnly);
      tell("");
      close();
    },
  });
  // A redo from a clean canvas must never reapply a snapshot of an older revision.
  const { clear: clearHistory } = history;
  useLayoutEffect(() => {
    if (!isDirty && version !== stamp.current) clearHistory();
  }, [version, isDirty, clearHistory]);
  const send: Send = (command) => {
    if (disabled) return;
    ask(undefined);
    tell("");
    save.run(command);
  };
  function apply(next: Design, position = false, name = false) {
    if (disabled || !design) return;
    history.push({ design, layoutOnly }, name ? "name" : undefined);
    if (!isDirty) stamp.current = inspector?.version ?? version;
    layout(position && (!isDirty || layoutOnly));
    edit(next);
    tell("");
    close();
  }
  function change(id: string | null) {
    manage(false);
    if (id === current && !creating) return;
    if (isDirty || unapplied) ask({ kind: "switch", id });
    else select(id);
  }
  function openInternalWorkflow(space?: string) {
    if (save.pending) return;
    if (isDirty || unapplied) ask({ kind: "view", space });
    else view.switchView(space);
  }
  function position(positions: Readonly<Record<string, Point>>) {
    if (!design) return;
    apply(
      {
        ...design,
        graph: {
          ...design.graph,
          nodes: design.graph.nodes.map((n) => ({ ...n, ...positions[n.nodeId] })),
        },
      },
      true,
    );
  }
  function quickAdd({ spaceId, variant, position }: QuickAddRequest) {
    const space = spaces.find((s) => s.spaceId === spaceId);
    if (!design || !space || design.graph.nodes.length >= 24) return;
    const review = variant === "review_gate";
    const titles = {
      trigger: "需求发起",
      ai_seat: "协作处理",
      review_gate: "人工审批",
      archive: "交付归档",
    };
    const duties = {
      trigger: "明确需求并提交交接材料",
      ai_seat: "核对上游材料并完成协作任务",
      review_gate: "审核交付材料并给出审批意见",
      archive: "汇总上游交付产物并完成归档验收",
    };
    const node = {
      ...assigned(space),
      ...position,
      ...(review
        ? { assigneeBotId: null, assigneeUserId: space.ownerId, assigneeLabel: space.ownerName }
        : {}),
      nodeId: `n_${crypto.randomUUID()}`,
      title: `${label(space.name)} ${titles[variant]}`,
      duty: duties[variant],
      joinMode: "all" as const,
      initiatorPolicy: { mode: "start_space_members" as const, principalIds: [] },
    };
    apply({
      ...design,
      graph: syncPolicies({ ...design.graph, nodes: [...design.graph.nodes, node] }),
    });
  }
  function requestDelete(selection: CanvasSelection) {
    if (
      !design ||
      disabled ||
      unapplied ||
      decision ||
      manager ||
      !panel ||
      typeof panel !== "object" ||
      !("id" in panel) ||
      panel.id !== selection.id ||
      panel.kind !== selection.kind
    )
      return;
    if (selection.kind === "edge") {
      open(selection, true);
      return;
    }
    const { graph } = design;
    if (graph.edges.some((e) => e.fromNodeId === selection.id || e.toNodeId === selection.id)) {
      toast.info("请先断开相邻连线");
      return;
    }
    apply({
      ...design,
      graph: syncPolicies({
        ...graph,
        nodes: graph.nodes.filter((n) => n.nodeId !== selection.id),
      }),
    });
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
  const canEdit = !!design && !disabled && !unapplied && !decision && !manager;
  const locked = disabled || unapplied;
  const primary =
    creating || isDirty ? (
      !layoutOnly && flow && !permissions?.canEnable ? null : (
        <Button disabled={locked} onClick={() => persist(!layoutOnly)}>
          {layoutOnly ? "保存布局" : creating ? "启用流程" : "保存并启用"}
        </Button>
      )
    ) : flow && permissions?.canEnable && (flow.status === "paused" || flow.status === "draft") ? (
      <Button
        size="lg"
        disabled={locked || !flow.graph?.edges.length}
        onClick={() =>
          send({ action: flow.status === "paused" ? "resume" : "enable", ...versions(flow) })
        }
      >
        <Play />
        {flow.status === "paused" ? "恢复流程" : "启用流程"}
      </Button>
    ) : flow?.status === "active" && permissions?.canStart ? (
      <Button disabled={locked || !runs} onClick={() => open("start")}>
        发起任务
      </Button>
    ) : null;
  return (
    <>
      <WorkflowDualViewBar
        switchView={() => openInternalWorkflow()}
        manager={{ open: manager, toggle: () => manage(!manager), count: menu.length }}
        flow={flow}
        name={design?.name ?? flow?.name}
        creating={creating}
        dirty={isDirty}
        layoutOnly={layoutOnly}
        disabled={locked}
        pending={save.pending}
        rename={
          design && !inspector && !manager
            ? (name) => apply({ ...design, name }, false, true)
            : undefined
        }
        settings={design ? () => open({ kind: "details" }) : undefined}
        cancel={() => (isDirty || unapplied ? ask({ kind: "discard" }) : select(undefined))}
        saveDraft={() => persist(false)}
        tasks={() => open("runs")}
        count={runs?.length}
        audit={permissions?.canViewAudit ? () => open("audit") : undefined}
        pause={permissions?.canPause ? () => ask({ kind: "pause" }) : undefined}
        primary={primary}
      />
      {pending && (flow.graph || flow.readonlySubgraph) && (
        <section
          aria-label="待确认"
          className="flex max-h-48 flex-wrap items-center justify-between gap-3 overflow-y-auto bg-muted px-4 py-3 [overflow-wrap:anywhere]"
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
                    {space(e.fromNodeId)} → {space(e.toNodeId)}
                    {"　"}
                    {e.allowedFields.map((k) => labels[k]).join("、")}
                    {"　"}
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
                  disabled={locked}
                  onClick={() => {
                    explain("");
                    ask({ kind: "reject", version, binding: peerBinding(flow) });
                  }}
                >
                  退回
                </Button>
              )}
              {permissions?.canConfirmPeer && (
                <Button disabled={locked} onClick={() => answer()}>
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
      {design && !design.graph.edges.length && (
        <div
          data-testid="cross-org-boundary-banner"
          className="flex flex-wrap items-center gap-2 px-4 py-2 text-body-sm text-muted-foreground"
        >
          {design.graph.nodes.length >= 2 &&
          new Set(design.graph.nodes.map((n) => n.spaceId)).size === 1
            ? "节点均在同一空间，请添加其他空间的节点或切换到组织内部工作流。"
            : "跨组织连线需选择不同空间的节点，并填写交接要求。"}
          {routed ? (
            <Link
              to="/w/org/ai-orgs"
              data-testid="cross-org-banner-goto-ai-orgs"
              className="underline"
            >
              查看 AI 组织
            </Link>
          ) : (
            <a
              href="/w/org/ai-orgs"
              data-testid="cross-org-banner-goto-ai-orgs"
              className="underline"
            >
              查看 AI 组织
            </a>
          )}
        </div>
      )}
      {notice && (
        <p role="alert" className="text-body-sm">
          {notice}
        </p>
      )}
      {!panel && decision?.kind !== "reject" && feedback}
      <div className="relative flex min-w-0 flex-1" style={{ minHeight: 360 }}>
        {manager && (
          <FlowManagerDrawer
            flows={menu}
            current={current}
            canCreate={canCreate && !creating}
            busy={busy || save.pending}
            close={() => manage(false)}
            change={change}
          />
        )}
        <div className="relative flex min-w-0 flex-1 flex-col rounded-2xl bg-muted">
          {graph ? (
            <FlowCanvas
              inspectorOpen={!!inspector}
              graph={graph}
              editable={canEdit ? design?.graph : undefined}
              paused={!isDirty && flow?.status === "paused"}
              active={flow?.status === "active" && (!isDirty || layoutOnly)}
              runs={runs ?? []}
              spaces={spaces}
              inspect={open}
              history={history}
              organize={() => design && position(Object.fromEntries(arrangeXY(design.graph)))}
              move={(id, point) => position({ [id]: point })}
              moveGroup={position}
              closeInspector={dismiss}
              requestDelete={requestDelete}
              quickAdd={quickAdd}
              openInternalWorkflow={openInternalWorkflow}
            />
          ) : current ? (
            <Retry name="流程图" retry={retry} />
          ) : (
            <div className="grid flex-1 place-content-center justify-items-center gap-4 py-20 text-muted-foreground">
              <Workflow size={40} />
              {canCreate ? (
                <Button disabled={busy || save.pending} onClick={() => change(null)}>
                  <Plus />
                  新建工作流
                </Button>
              ) : (
                "暂无可参与的跨组织流程"
              )}
              <p className="max-w-lg px-4 text-center text-body-sm leading-relaxed">
                此处管理跨组织协作流程图与跨空间授权；单个 AI
                组织内部工作流请前往「工作台」顶部点「查看详情 ↗」查看
              </p>
            </div>
          )}
          {typeof panel === "object" && graph && (
            <InspectorDrawer
              key={JSON.stringify([panel, opened?.confirmDisconnect])}
              modified={() => mark(true)}
              openInternalWorkflow={openInternalWorkflow}
              confirmDisconnect={!!opened?.confirmDisconnect}
              choice={panel}
              graph={inspector?.design?.graph ?? graph}
              design={inspector?.design}
              flow={flow}
              spaces={spaces}
              apply={apply}
              close={dismiss}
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
        </div>
      </div>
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
                : decision.kind === "inspector"
                  ? "放弃未应用的修改？"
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
                  else if (decision.kind === "inspector") {
                    ask(undefined);
                    close();
                    if (decision.next) setOpened({ panel: decision.next, version, design });
                  } else {
                    reset();
                    if (decision.kind === "view") {
                      view.switchView(decision.space);
                      return;
                    }
                    if (decision.kind === "switch") select(decision.id);
                    else if (creating) select(undefined);
                  }
                }}
              >
                {decision.kind === "pause"
                  ? "确认暂停"
                  : decision.kind === "reject"
                    ? "确认退回"
                    : decision.kind === "switch" || decision.kind === "view"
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
