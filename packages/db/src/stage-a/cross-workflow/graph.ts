import { createHash } from "node:crypto";
import type { CrossError, CrossGraph, CrossPayload } from "@rakazo/contracts/stage-a";
import { crossGraph, crossPayload } from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";

export class WorkflowFailure extends ClientError {
  constructor(
    readonly status: 400 | 403 | 409 | 503,
    readonly reason: CrossError["code"],
    message: string,
    readonly invalidEdgeIds?: string[],
  ) {
    super(
      status === 403
        ? "FORBIDDEN"
        : status === 409
          ? "CONFLICT"
          : status === 503
            ? "SERVICE_UNAVAILABLE"
            : "BAD_REQUEST",
      message,
      reason,
    );
  }
}
export function forbidden(): never {
  throw new WorkflowFailure(403, "WORKFLOW_DESIGN_FORBIDDEN", "当前没有操作此流程的权限");
}
export function revoked(): never {
  throw new WorkflowFailure(403, "CROSS_SPACE_AUTH_REVOKED", "跨空间授权已失效");
}
export function stale(): never {
  throw new WorkflowFailure(409, "STALE_REVISION", "流程已变化，请刷新后重试");
}
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => compare(a, b))
      .map(([key, v]) => [key, ordered(v)]),
  );
}
function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}
export function fingerprint(value: unknown) {
  return createHash("sha256")
    .update(JSON.stringify(ordered(value)))
    .digest("hex");
}
export function sorted(ids: string[]) {
  return [...new Set(ids)].sort();
}
type Node = CrossGraph["nodes"][number];
type Edge = CrossGraph["edges"][number];
export function nodeAt(g: CrossGraph, id: string): Node {
  return g.nodes.find((n) => n.nodeId === id) ?? stale();
}
export function edgeAt(g: CrossGraph, id: string): Edge {
  return g.edges.find((e) => e.edgeId === id) ?? stale();
}
export function outgoing(g: CrossGraph, id: string) {
  return g.edges.filter((e) => e.fromNodeId === id);
}
export function incoming(g: CrossGraph, id: string) {
  return g.edges.filter((e) => e.toNodeId === id);
}
export function validateGraph(input: unknown) {
  const parsed = crossGraph.safeParse(input);
  function invalid(): never {
    throw new WorkflowFailure(400, "INVALID_GRAPH", "请检查流程节点、连线和发起范围");
  }
  if (!parsed.success) return invalid();
  const { nodes, edges } = parsed.data;
  const ids = new Set(nodes.map((n) => n.nodeId));
  if (
    ids.size !== nodes.length ||
    new Set([...ids, ...edges.map((e) => e.edgeId)]).size !== nodes.length + edges.length
  )
    invalid();
  if (edges.some((e) => !ids.has(e.fromNodeId) || !ids.has(e.toNodeId))) invalid();
  const same = edges.filter(
    (e) => nodeAt(parsed.data, e.fromNodeId).spaceId === nodeAt(parsed.data, e.toNodeId).spaceId,
  );
  if (same.length)
    throw new WorkflowFailure(
      400,
      "SAME_SPACE_EDGE_FORBIDDEN",
      "跨组织连线起点与终点必须属于不同空间或组织，同组织内部步骤请在对应 AI 组织内部工作流中配置",
      same.map((e) => e.edgeId),
    );
  const degree = new Map(nodes.map((n) => [n.nodeId, incoming(parsed.data, n.nodeId).length]));
  const starts = nodes.filter((n) => !degree.get(n.nodeId)).map((n) => n.nodeId);
  const order = [...starts];
  for (const id of order)
    for (const { toNodeId: to } of outgoing(parsed.data, id)) {
      const rest = (degree.get(to) ?? 0) - 1;
      degree.set(to, rest);
      if (!rest) order.push(to);
    }
  if (order.length !== nodes.length)
    throw new WorkflowFailure(400, "GRAPH_CYCLE_DETECTED", "请移除循环连线");
  if (starts.length > 4 || starts.some((id) => !outgoing(parsed.data, id).length)) invalid();
  for (const start of starts) {
    const reached = new Set([start]);
    for (const id of order) {
      if (!reached.has(id)) continue;
      if (
        nodeAt(parsed.data, id).joinMode === "all" &&
        incoming(parsed.data, id).some((e) => !reached.has(e.fromNodeId))
      )
        throw new WorkflowFailure(400, "UNREACHABLE_ALL_MERGE", "请改用任一到达，或合并为单一起点");
      for (const e of outgoing(parsed.data, id)) reached.add(e.toNodeId);
    }
  }
  const layout = Object.fromEntries(nodes.map((n) => [n.nodeId, { x: n.x, y: n.y }]));
  const graph: CrossGraph = {
    nodes: nodes
      .map(({ x: _x, y: _y, ...n }) => {
        const p = n.initiatorPolicy;
        if (
          (n.assigneeBotId && n.assigneeUserId) ||
          (!starts.includes(n.nodeId) && p) ||
          (p && (p.mode === "designated_principals") !== !!p.principalIds.length)
        )
          invalid();
        return { ...n, initiatorPolicy: p ? { ...p, principalIds: sorted(p.principalIds) } : null };
      })
      .sort((a, b) => compare(a.nodeId, b.nodeId)),
    edges: edges
      .map((e) => ({ ...e, allowedFields: [...new Set(e.allowedFields)].sort() }))
      .sort((a, b) => compare(a.edgeId, b.edgeId)),
  };
  return { graph, layout, digest: fingerprint(graph), spaces: sorted(nodes.map((n) => n.spaceId)) };
}

export function projectPayload(payload: unknown, edge: Edge): CrossPayload {
  const body = crossPayload.safeParse(payload);
  if (!body.success) throw new WorkflowFailure(400, "INVALID_PAYLOAD", "请检查交付字段及产物引用");
  const allowed = new Set<string>(
    edge.allowedFields.map((f) => (f === "artifact_ref" ? "artifactRef" : f)),
  );
  return crossPayload.parse(
    Object.fromEntries(Object.entries(body.data).filter(([k]) => allowed.has(k))),
  );
}
export function handoff(
  chain: string[],
  sender: string | null,
  target: string | null,
  returning = false,
) {
  if (returning || !target || !sender) return chain;
  if (sender === target || chain.includes(target))
    throw new WorkflowFailure(403, "HANDOFF_LOOP_DETECTED", "不能转交给自己或上游机器人");
  if (chain.length >= 3)
    throw new WorkflowFailure(403, "HANDOFF_DEPTH_EXCEEDED", "最多允许三次机器人转交");
  return [...chain, sender];
}

export function compatible(snapshot: CrossGraph, current: CrossGraph) {
  return (
    snapshot.edges.every((old) => {
      const edge = current.edges.find((e) => e.edgeId === old.edgeId);
      return (
        edge &&
        edge.fromNodeId === old.fromNodeId &&
        edge.toNodeId === old.toNodeId &&
        edge.requireReview === old.requireReview &&
        fingerprint(edge.allowedFields) === fingerprint(old.allowedFields)
      );
    }) &&
    snapshot.nodes.every((n) =>
      current.nodes.some(
        (m) =>
          m.nodeId === n.nodeId &&
          n.spaceId === m.spaceId &&
          n.assigneeUserId === m.assigneeUserId &&
          n.assigneeBotId === m.assigneeBotId &&
          n.joinMode === m.joinMode,
      ),
    )
  );
}
export type Dispatch = {
  edge_id: string;
  workflow_auth_version: number;
  delivery_state: string;
  approval_state: string;
  hop_chain: string[];
};
export function progress(
  g: CrossGraph,
  active: string[],
  completed: string[],
  version: number,
  deliveries: Dispatch[],
) {
  const current = deliveries.filter(
    (d) => d.workflow_auth_version === version && d.delivery_state !== "cancelled",
  );
  const done = new Set(completed),
    open = new Set(active);
  const delivered = (e: Edge) =>
    current.some(
      (d) =>
        d.edge_id === e.edgeId &&
        d.delivery_state === "delivered" &&
        (!e.requireReview || d.approval_state === "approved"),
    ) ||
    // RLS hides a sibling's header from an ordinary executor. A completed source
    // certifies all its output edges, and is reopened on a version change.
    (done.has(e.fromNodeId) && !current.some((d) => d.edge_id === e.edgeId));
  const waiting = new Set<string>();
  for (const id of active) {
    const outs = outgoing(g, id);
    if (outs.length && outs.every((e) => current.some((d) => d.edge_id === e.edgeId))) {
      if (
        outs.some((e) =>
          current.some((d) => d.edge_id === e.edgeId && d.delivery_state === "pending_review"),
        )
      ) {
        waiting.add(id);
      } else {
        done.add(id);
        open.delete(id);
      }
    }
  }
  for (const n of g.nodes) {
    const ins = incoming(g, n.nodeId);
    if (!ins.length || done.has(n.nodeId)) continue;
    if (n.joinMode === "all" ? ins.every(delivered) : ins.some(delivered)) open.add(n.nodeId);
  }
  return {
    active: [...open],
    completed: [...done],
    state:
      open.size > waiting.size
        ? "running"
        : current.some((d) => d.delivery_state === "pending_review")
          ? "waiting_review"
          : "completed",
  };
}
