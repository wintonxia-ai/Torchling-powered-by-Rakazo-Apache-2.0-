import type { Edge as XYEdge, Node as XYNode } from "@xyflow/react";
import type { Point } from "../layout";
import { diagnoseConnection, topology, xyCardHeight, xyCardWidth } from "../layout";
import type { DisplayGraph, DisplayNode, Graph, Run } from "../schemas";
import { nodeLabel, spaceLabel } from "../schemas";
import type {
  CanvasSelection,
  FlowCanvasXYProps,
  FlowNodeVariant,
  SpaceGroupData,
  StudioEdgeData,
  StudioNodeData,
} from "./contracts";

export type CardNode = XYNode<StudioNodeData & { index: number }, "semantic">;
export type GroupNode = XYNode<SpaceGroupData, "space">;
export type CanvasNode = CardNode | GroupNode;
export type CanvasEdge = XYEdge<StudioEdgeData & { caption: string }, "handoff">;
export type Positions = Readonly<Record<string, Point>>;
export type GroupMode = "auto" | "all" | "off";

export function isSubgraph(graph: DisplayGraph) {
  return graph.nodes.some((n) => "isAuthorizedMemberNode" in n);
}

function variant(
  node: DisplayNode,
  start: boolean,
  end: boolean,
  review: boolean,
): FlowNodeVariant {
  if ("isAuthorizedMemberNode" in node && !node.isAuthorizedMemberNode) return "masked";
  if (start) return "trigger";
  if (end) return "archive";
  if (review || (!("isAuthorizedMemberNode" in node) && node.assigneeUserId && !node.assigneeBotId))
    return "review_gate";
  return "ai_seat";
}

function activity(
  runs: readonly Run[],
  id: string,
  paused: boolean,
): Pick<StudioNodeData, "activeRunCount" | "runState"> {
  const here = runs.filter((run) => run.activeNodeIds.includes(id));
  const waiting = runs.some((run) =>
    run.deliveries.some((d) => d.toNodeId === id && d.deliveryState === "pending_review"),
  );
  const runState =
    paused || here.some((run) => run.state === "paused_by_revoke")
      ? "paused"
      : waiting
        ? "waiting_review"
        : here.length
          ? "active"
          : runs.some((run) => run.completedNodeIds.includes(id))
            ? "completed"
            : "idle";
  return { activeRunCount: here.length, runState };
}

function delivery(runs: readonly Run[], id: string): StudioEdgeData["runningDeliveryState"] {
  const states = runs.flatMap((run) =>
    run.deliveries.filter((d) => d.edgeId === id).map((d) => d.deliveryState),
  );
  return states.includes("pending_review")
    ? "pending_review"
    : states.includes("delivered")
      ? "delivered"
      : states.includes("paused_by_revoke")
        ? "paused_by_revoke"
        : "idle";
}

function backdrops(cards: CardNode[], mode: GroupMode): GroupNode[] {
  if (mode === "off") return [];
  const groups = new Map<string, CardNode[]>();
  for (const card of cards) {
    const node = card.data.node;
    const key = node.spaceId ?? `masked:${spaceLabel(node)}`;
    groups.set(key, [...(groups.get(key) ?? []), card]);
  }
  const result: GroupNode[] = [];
  for (const [key, members] of groups) {
    const first = members[0];
    if (!first || (mode === "auto" && members.length < 2)) continue;
    const xs = members.map((n) => n.position.x),
      ys = members.map((n) => n.position.y);
    const x = Math.min(...xs) - 24,
      y = Math.min(...ys) - 44;
    const { node, editable } = first.data;
    result.push({
      type: "space",
      id: `grp:${key}`,
      zIndex: -1,
      position: { x, y },
      width: Math.max(...xs) - x + xyCardWidth + 24,
      height: Math.max(...ys) - y + xyCardHeight + 24,
      data: { label: spaceLabel(node), nodeIds: members.map((n) => n.id), editable },
      selectable: false,
      connectable: false,
      focusable: false,
      draggable: editable,
      dragHandle: ".wf-space-head",
      style: { pointerEvents: "none" },
    });
  }
  return result;
}

type Scene = Pick<FlowCanvasXYProps, "graph" | "editable" | "runs" | "paused" | "active"> & {
  source?: string;
  selection?: CanvasSelection;
  positions?: Positions;
  groups?: GroupMode;
};

export function toXY({
  graph,
  editable,
  runs,
  paused,
  active,
  source,
  selection,
  positions,
  groups = "auto",
}: Scene) {
  const restricted = isSubgraph(graph);
  const design = restricted ? undefined : editable;
  const live = runs.filter((run) => run.state !== "cancelled" && run.state !== "completed");
  const { before, after } = topology(graph);
  const cards = graph.nodes.map((node, index): CardNode => {
    const id = node.nodeId;
    const incomingCount = before.get(id)?.length ?? 0;
    const outgoingCount = after.get(id)?.length ?? 0;
    const review = graph.edges.some((edge) => edge.toNodeId === id && edge.requireReview);
    const kind = variant(node, !incomingCount, !outgoingCount, review);
    const reason = design && source ? diagnoseConnection(design, source, id) : "OK";
    return {
      type: "semantic",
      id,
      position: positions?.[id] ?? { x: node.x, y: node.y },
      width: xyCardWidth,
      height: xyCardHeight,
      selected: selection?.kind === "node" && id === selection.id,
      draggable: !!design && !source,
      connectable: !!design,
      data: {
        node,
        index,
        variant: kind,
        isStart: !incomingCount,
        isEnd: !outgoingCount,
        incomingCount,
        outgoingCount,
        ...activity(kind === "masked" ? [] : live, id, paused),
        editable: !!design,
        dimmed: reason !== "OK",
        blockReason: reason === "OK" ? undefined : reason,
      },
    };
  });
  const nodes: CanvasNode[] = [...backdrops(cards, groups), ...cards];
  const edges = graph.edges.map(
    (edge): CanvasEdge => ({
      type: "handoff",
      ariaLabel: `从${nodeLabel(graph, edge.fromNodeId)}到${nodeLabel(graph, edge.toNodeId)}`,
      id: edge.edgeId,
      source: edge.fromNodeId,
      target: edge.toNodeId,
      selected: selection?.kind === "edge" && selection.id === edge.edgeId,
      data: {
        edge,
        editable: !!design,
        paused,
        active,
        caption: restricted ? "" : (edge.conditionLabel ?? ""),
        fromTitle: nodeLabel(graph, edge.fromNodeId),
        toTitle: nodeLabel(graph, edge.toNodeId),
        runningDeliveryState: delivery(live, edge.edgeId),
      },
    }),
  );
  return { nodes, edges };
}

export function snap({ x, y }: Point): Point {
  return { x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)) };
}

// Always translate from the original bounds. Clamp the whole group so spacing survives a boundary hit.
export function dragPositions(graph: Graph, origin: CanvasNode, point: Point): Positions {
  if (origin.type !== "space") return { [origin.id]: snap(point) };
  const members = graph.nodes.filter((n) => origin.data.nodeIds.includes(n.nodeId));
  const dx = Math.max(-Math.min(...members.map((n) => n.x)), point.x - origin.position.x);
  const dy = Math.max(-Math.min(...members.map((n) => n.y)), point.y - origin.position.y);
  return Object.fromEntries(members.map((n) => [n.nodeId, snap({ x: n.x + dx, y: n.y + dy })]));
}

// Design owns topology, IDs and labels. XYFlow owns only the transient positions.
export function fromXY(graph: Graph, nodes: readonly CanvasNode[]): Graph {
  const positions = new Map(
    nodes.filter((n) => n.type === "semantic").map((n) => [n.id, n.position]),
  );
  return {
    ...graph,
    nodes: graph.nodes.map((n) => {
      const point = positions.get(n.nodeId);
      return point ? { ...n, x: point.x, y: point.y } : n;
    }),
  };
}

export function layoutPayload(graph: Graph) {
  return graph.nodes.map(({ nodeId, x, y }) => ({ nodeId, x, y }));
}
