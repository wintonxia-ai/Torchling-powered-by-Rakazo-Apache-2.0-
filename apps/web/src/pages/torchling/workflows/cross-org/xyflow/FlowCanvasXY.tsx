import "@xyflow/react/dist/style.css";
import "./workflow-xyflow.css";

import { Button } from "@rakazo/ui-web";
import {
  Background,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useConnection,
  useReactFlow,
  useStore,
  useStoreApi,
} from "@xyflow/react";
import { useMemo, useRef, useState } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { useEventListener } from "../../../../../lib/use-event-listener";
import type { Point } from "../layout";
import { diagnoseConnection, fitMinZoom, xyCardHeight, xyCardWidth } from "../layout";
import { CanvasHud } from "./CanvasHud";
import type { CanvasSelection, ConnectionBlockReason, FlowCanvasXYProps } from "./contracts";
import { HandoffEdge } from "./HandoffEdge";
import type { CanvasEdge, CanvasNode, GroupMode, Positions } from "./mapper";
import { dragPositions, isSubgraph, snap, toXY } from "./mapper";
import { QuickAddPalette } from "./QuickAddPalette";
import { CanvasActions, SemanticNode } from "./SemanticNode";
import { SpaceGroupNode } from "./SpaceGroupNode";
import { guardShortcut } from "./useDesignHistory";

const nodeTypes = { semantic: SemanticNode, space: SpaceGroupNode };
const edgeTypes = { handoff: HandoffEdge };
const framing = { padding: 0.16, minZoom: fitMinZoom, maxZoom: 1.25 };
const messages: Record<ConnectionBlockReason, string> = {
  SELF_NODE: "不能连接节点自身",
  SAME_SPACE: "同空间节点不可在跨组织画布直接连线",
  DUPLICATE: "两节点间已有这条连线",
  CYCLE: "连线不能绕回上游节点",
  EDGE_LIMIT: "已达 48 条连线上限",
};

function Editor(props: FlowCanvasXYProps) {
  const routed = useInRouterContext();
  const { graph, inspect, closeInspector, openInternalWorkflow } = props;
  const editable = isSubgraph(graph) ? undefined : props.editable;
  const view = useRef<HTMLElement>(null);
  const flow = useReactFlow<CanvasNode, CanvasEdge>();
  const store = useStoreApi();
  const width = useStore((state) => state.width);
  const minimap = width >= 2200 ? 180 : width >= 1700 ? 168 : width >= 1280 ? 156 : 144;
  const [zoom, setZoom] = useState(1);
  const [map, toggleMap] = useState(() => window.innerWidth >= 1440);
  const [groups, group] = useState<GroupMode>("auto");
  const [palette, show] = useState<{ anchor: Point; position: Point }>();
  const [selection, select] = useState<CanvasSelection>();
  const [positions, preview] = useState<Positions>();
  const drag = useRef<{ origin: CanvasNode; graph: typeof editable } | null>(null);
  const [source, link] = useState<string>();
  const [blocked, pin] = useState<string>();
  const [hover, pointAt] = useState<string>();
  const over = useConnection((connection) => connection.toNode?.id);
  const target = over ?? hover ?? blocked;
  const from = editable?.nodes.find((n) => n.nodeId === source);
  const reason =
    editable && from && target ? diagnoseConnection(editable, from.nodeId, target) : "OK";

  const { runs, paused, active } = props;
  const scene = useMemo(
    () =>
      toXY({
        graph,
        editable,
        runs,
        paused,
        active,
        source: from?.nodeId,
        selection,
        positions,
        groups,
      }),
    [graph, editable, runs, paused, active, from?.nodeId, selection, positions, groups],
  );
  const grouped = groups === "all" || scene.nodes.some((n) => n.type === "space");

  function cancelLink() {
    link(undefined);
    pointAt(undefined);
    pin(undefined);
    store.getState().cancelConnection();
  }
  function clear() {
    cancelLink();
    select(undefined);
    show(undefined);
    closeInspector();
  }
  function add(pointer?: Point) {
    const bounds = view.current?.getBoundingClientRect();
    if (!editable || !bounds) return;
    const screen = pointer ?? {
      x: bounds.left + bounds.width / 2,
      y: bounds.top + bounds.height / 2,
    };
    clear();
    show({
      anchor: {
        x: screen.x - bounds.left - (pointer ? 0 : 160),
        y: screen.y - bounds.top - (pointer ? 0 : 190),
      },
      position: snap(flow.screenToFlowPosition(screen)),
    });
  }
  function start(id: string) {
    if (!editable) return;
    show(undefined);
    select(undefined);
    pointAt(undefined);
    pin(undefined);
    link(id);
  }
  function connect(a: string, b: string) {
    if (!editable) return;
    if (diagnoseConnection(editable, a, b) !== "OK") {
      pin(b);
      return;
    }
    cancelLink();
    inspect({ kind: "connect", source: a, target: b });
  }
  function pick(choice: CanvasSelection) {
    if (from && choice.kind === "node") return connect(from.nodeId, choice.id);
    cancelLink();
    select(choice);
    inspect(choice);
  }
  function edge(id: string) {
    pick({ kind: "edge", id });
  }
  function move(node: CanvasNode, commit: boolean) {
    const session = drag.current;
    if (commit) {
      preview(undefined);
      drag.current = null;
    }
    if (!session || !editable || session.graph !== editable || session.origin.id !== node.id)
      return;
    const changes = dragPositions(editable, session.origin, node.position);
    if (!commit) return preview(changes);
    const moved = editable.nodes.some((n) => {
      const p = changes[n.nodeId];
      return p && (n.x !== p.x || n.y !== p.y);
    });
    if (!moved) return;
    if (node.type === "space") props.moveGroup(changes);
    else {
      const point = changes[node.id];
      if (point) props.move(node.id, point);
    }
  }

  useEventListener(window, "keydown", (event) => {
    if (guardShortcut(event) || event.metaKey || event.ctrlKey) return;
    if (event.key === "Escape") {
      if (palette) show(undefined);
      else clear();
      return;
    }
    if (!editable || event.repeat || palette || drag.current) return;
    if (event.shiftKey && event.key.toLowerCase() === "a") {
      event.preventDefault();
      add();
    } else if (
      !event.shiftKey &&
      (event.key === "Delete" || event.key === "Backspace") &&
      selection &&
      !from
    ) {
      const exists =
        selection.kind === "node"
          ? editable.nodes.some((n) => n.nodeId === selection.id)
          : editable.edges.some((e) => e.edgeId === selection.id);
      if (!exists) return;
      event.preventDefault();
      props.requestDelete(selection);
    }
  });

  return (
    <section
      ref={view}
      aria-label="流程画布"
      data-canvas=""
      data-zoom={zoom}
      data-blocked={reason !== "OK"}
      className="torch-xyflow"
    >
      <CanvasActions.Provider value={{ start, edge }}>
        <div className="wf-viewport">
          <ReactFlow<CanvasNode, CanvasEdge>
            nodes={scene.nodes}
            edges={scene.edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            fitView
            fitViewOptions={framing}
            minZoom={fitMinZoom}
            maxZoom={2}
            onMove={(_, viewport) => setZoom(viewport.zoom)}
            onInit={(instance) => setZoom(instance.getZoom())}
            zoomOnDoubleClick={false}
            panOnDrag={[0, 1]}
            deleteKeyCode={null}
            multiSelectionKeyCode={null}
            selectionKeyCode={null}
            nodesFocusable={false}
            edgesFocusable={false}
            nodesDraggable={!!editable}
            nodesConnectable={!!editable}
            selectNodesOnDrag={false}
            connectOnClick={false}
            onPaneClick={clear}
            onDoubleClick={(event) => {
              if (
                event.target instanceof Element &&
                event.target.classList.contains("react-flow__pane")
              )
                add({ x: event.clientX, y: event.clientY });
            }}
            onPaneContextMenu={(event) => {
              if (!editable) return;
              event.preventDefault();
              add({ x: event.clientX, y: event.clientY });
            }}
            onNodeClick={(_, node) => {
              if (node.type !== "semantic") return;
              if (!from && zoom < 0.7) {
                void flow.setCenter(
                  node.position.x + xyCardWidth / 2,
                  node.position.y + xyCardHeight / 2,
                  { zoom: 1 },
                );
              }
              pick({ kind: "node", id: node.id });
            }}
            onEdgeClick={(_, line) => edge(line.id)}
            onNodeDragStart={(_, node) => {
              select(undefined);
              const origin = scene.nodes.find((n) => n.id === node.id);
              if (editable && origin) drag.current = { origin, graph: editable };
            }}
            onNodeDrag={(_, node) => move(node, false)}
            onNodeDragStop={(_, node) => move(node, true)}
            onConnectStart={(_, params) => {
              if (params.nodeId) start(params.nodeId);
            }}
            onNodeMouseEnter={(_, node) => {
              if (from && node.type === "semantic") pointAt(node.id);
            }}
            onNodeMouseLeave={() => pointAt(undefined)}
            isValidConnection={(line) =>
              !!editable && diagnoseConnection(editable, line.source, line.target) === "OK"
            }
            onConnect={(line) => {
              if (from) connect(line.source, line.target);
            }}
            onConnectEnd={(event, state) => {
              if (!from || state.isValid) return;
              if (event.type === "touchcancel") return cancelLink();
              const p = "changedTouches" in event ? event.changedTouches[0] : event;
              const index =
                p &&
                document
                  .elementFromPoint?.(p.clientX, p.clientY)
                  ?.closest("[data-point]")
                  ?.getAttribute("data-point");
              const id =
                state.toNode?.id ?? (index ? graph.nodes[Number(index)]?.nodeId : undefined);
              if (id) connect(from.nodeId, id);
              else cancelLink();
            }}
          >
            <Background gap={20} size={1} />
            {map && (
              <MiniMap
                pannable
                zoomable
                ariaLabel="工作流小地图"
                position="bottom-right"
                style={{ width: minimap, height: (minimap * 2) / 3 }}
                nodeClassName={(node) => (node.type === "space" ? "wf-map-backdrop" : "")}
              />
            )}
          </ReactFlow>
        </div>
      </CanvasActions.Provider>
      {!graph.nodes.length && (
        <div className="wf-empty">
          {editable ? (
            <Button variant="outline" size="lg" onClick={() => add()}>
              添加第一个节点
            </Button>
          ) : (
            "暂无可见节点"
          )}
        </div>
      )}
      {from && (
        <div
          className="wf-guidance text-body-sm"
          role="status"
          data-testid={reason === "SAME_SPACE" ? "cross-org-same-space-guidance" : undefined}
        >
          {reason === "OK" ? "选择其他空间的下游节点" : messages[reason]}
          {reason === "SAME_SPACE" && (
            <>
              <Button
                size="sm"
                variant="link"
                onClick={() => {
                  cancelLink();
                  openInternalWorkflow(from.spaceId);
                }}
              >
                组织内部工作流
              </Button>
              {routed ? (
                <Link
                  to="/w/org/ai-orgs"
                  className="underline"
                  data-testid="cross-org-goto-ai-orgs"
                >
                  查看 AI 组织
                </Link>
              ) : (
                <a href="/w/org/ai-orgs" className="underline" data-testid="cross-org-goto-ai-orgs">
                  查看 AI 组织
                </a>
              )}
            </>
          )}
          <Button variant="ghost" size="sm" onClick={cancelLink}>
            取消连线
          </Button>
        </div>
      )}
      <CanvasHud
        {...props}
        editable={editable}
        zoom={zoom}
        grouped={grouped}
        map={map}
        toggleGroups={() => group(grouped ? "off" : "all")}
        toggleMap={() => toggleMap(!map)}
        fit={() => void flow.fitView(framing)}
        zoomIn={() => void flow.zoomIn()}
        zoomOut={() => void flow.zoomOut()}
        add={() => add()}
        organize={() => {
          props.organize();
          void flow.fitView(framing);
        }}
      />
      {editable && palette && (
        <QuickAddPalette
          {...palette}
          spaces={props.spaces}
          count={editable.nodes.length}
          quickAdd={props.quickAdd}
          close={() => show(undefined)}
        />
      )}
    </section>
  );
}

export function FlowCanvasXY(props: FlowCanvasXYProps) {
  return (
    <ReactFlowProvider>
      <Editor {...props} />
    </ReactFlowProvider>
  );
}

export default FlowCanvasXY;
