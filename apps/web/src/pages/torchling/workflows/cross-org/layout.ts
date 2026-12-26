import type { DisplayGraph, DisplayNode, Graph, Node } from "./schemas";
import type { ConnectionDiagnosis } from "./xyflow/contracts";

export const cardWidth = 228,
  cardHeight = 148,
  fitMinZoom = 0.25;
export const fitZoom = (width: number, height: number, bounds: { width: number; height: number }) =>
  Math.max(
    fitMinZoom,
    Math.min(width >= 1100 ? 1.25 : 1, (width - 24) / bounds.width, (height - 24) / bounds.height),
  );
export const manualZoom = (zoom: number) =>
  Math.min(1.5, Math.max(0.5, Math.round(zoom * 10) / 10));
export type Point = { x: number; y: number };

export function topology(g: DisplayGraph) {
  const before = new Map<string, string[]>(),
    after = new Map<string, string[]>();
  for (const n of g.nodes) {
    before.set(n.nodeId, []);
    after.set(n.nodeId, []);
  }
  for (const e of g.edges) {
    before.get(e.toNodeId)?.push(e.fromNodeId);
    after.get(e.fromNodeId)?.push(e.toNodeId);
  }
  const counts = new Map([...before].map(([id, parents]) => [id, parents.length]));
  const starts = [...counts].filter(([, n]) => !n).map(([id]) => id);
  let layer = starts.slice();
  const layers: string[][] = [],
    order = new Map<string, number>();
  // Kahn levels. Stable barycentric order keeps shared children between their parents.
  const center = (id: string) => {
    const parents = before.get(id) ?? [];
    return parents.reduce((sum, p) => sum + (order.get(p) ?? 0), 0) / Math.max(1, parents.length);
  };
  while (layer.length) {
    layer.sort((a, b) => center(a) - center(b));
    layers.push(layer);
    const next: string[] = [];
    layer.forEach((id, i) => {
      order.set(id, (i + 0.5) / layer.length);
      for (const child of after.get(id) ?? []) {
        const left = (counts.get(child) ?? 0) - 1;
        counts.set(child, left);
        if (!left) next.push(child);
      }
    });
    layer = next;
  }
  return { before, after, starts, layers, cycle: order.size !== g.nodes.length };
}
function reach(after: Map<string, string[]>, start: string) {
  const seen = new Set([start]);
  for (const id of seen) for (const next of after.get(id) ?? []) seen.add(next);
  return seen;
}
export function canConnect(g: Graph, source: Node, target: Node) {
  return (
    source.spaceId !== target.spaceId &&
    g.edges.length < 48 &&
    !g.edges.some((e) => e.fromNodeId === source.nodeId && e.toNodeId === target.nodeId) &&
    !reach(topology(g).after, target.nodeId).has(source.nodeId)
  );
}
export function validateGraph(g: Graph) {
  if (g.nodes.length < 2 || g.nodes.length > 24 || !g.edges.length || g.edges.length > 48)
    return "请设置 2 至 24 个节点、1 至 48 条连线";
  const nodes = new Map(g.nodes.map((n) => [n.nodeId, n]));
  if (
    new Set([...nodes.keys(), ...g.edges.map((e) => e.edgeId)]).size !==
    g.nodes.length + g.edges.length
  )
    return "节点或连线重复";
  for (const e of g.edges) {
    const a = nodes.get(e.fromNodeId),
      b = nodes.get(e.toNodeId);
    if (!a || !b || a.spaceId === b.spaceId) return "只能连接两个不同空间的节点";
    if (!e.allowedFields.includes("title")) return "每条连线必须传递任务标题";
    if (!e.contract.trim()) return "请补全每条连线的交接要求与传递内容";
  }
  const { before, after, starts, cycle } = topology(g);
  if (cycle) return "连线不能绕回上游节点";
  if (starts.length > 4) return "最多可设四个起点";
  for (const n of g.nodes) {
    if (!n.title.trim() || !n.duty.trim() || !(n.assigneeUserId || n.assigneeBotId))
      return "请补全节点名称、职责与负责人";
    if (starts.includes(n.nodeId) && !after.get(n.nodeId)?.length) return "请连接所有节点";
    if (
      starts.includes(n.nodeId) &&
      n.initiatorPolicy?.mode === "designated_principals" &&
      !n.initiatorPolicy.principalIds.length
    )
      return "请选择允许发起的成员";
  }
  for (const start of starts) {
    const seen = reach(after, start);
    for (const id of seen) {
      if (nodes.get(id)?.joinMode === "all" && before.get(id)?.some((parent) => !seen.has(parent)))
        return "各起点无法到齐，请改为任一路到达或合并起点";
    }
  }
  return null;
}
export function syncPolicies(g: Graph): Graph {
  const { starts } = topology(g);
  return {
    ...g,
    nodes: g.nodes.map((n) => ({
      ...n,
      initiatorPolicy: starts.includes(n.nodeId)
        ? (n.initiatorPolicy ?? { mode: "start_space_members", principalIds: [] })
        : null,
    })),
  };
}
export function arrange(g: DisplayGraph, portrait = false) {
  const { layers, cycle } = topology(g);
  if (cycle) return new Map(g.nodes.map((n) => [n.nodeId, { x: n.x, y: n.y }]));
  const points = new Map<string, Point>(),
    widest = Math.max(...layers.map((row) => row.length));
  layers.forEach((layer, i) => {
    layer.forEach((id, j) => {
      const place = j + (widest - layer.length) / 2;
      points.set(
        id,
        portrait ? { x: place * 244, y: i * 224 } : { x: i * 304 + 64, y: place * 192 + 80 },
      );
    });
  });
  return points;
}
export function autoLayout(g: Graph): Graph {
  const positions = arrange(g);
  return { ...g, nodes: g.nodes.map((n) => ({ ...n, ...positions.get(n.nodeId) })) };
}
export function geometry(g: DisplayGraph, portrait = false) {
  const auto = arrange(g, portrait);
  const duplicate = new Set(g.nodes.map((n) => [n.x, n.y].join(","))).size !== g.nodes.length;
  const pos = (n: DisplayNode) => (portrait || duplicate ? auto.get(n.nodeId) : undefined) ?? n;
  const left = Math.min(...g.nodes.map((n) => pos(n).x)),
    top = Math.min(...g.nodes.map((n) => pos(n).y));
  const points = new Map(g.nodes.map((n) => [n.nodeId, { x: pos(n).x - left, y: pos(n).y - top }]));
  const width = Math.max(0, ...[...points.values()].map((n) => n.x + cardWidth));
  const height = Math.max(0, ...[...points.values()].map((n) => n.y + cardHeight));
  return { points, width, height };
}
export function bezier(a: Point, b: Point, portrait = false) {
  const x = a.x + (portrait ? cardWidth / 2 : cardWidth),
    y = a.y + (portrait ? cardHeight : cardHeight / 2);
  const tx = b.x + (portrait ? cardWidth / 2 : 0),
    ty = b.y + (portrait ? 0 : cardHeight / 2);
  const mx = (x + tx) / 2,
    my = (y + ty) / 2;
  const bend = Math.max(36, portrait ? my - y : mx - x);
  const controls = portrait
    ? `${x},${y + bend} ${tx},${ty - bend}`
    : `${x + bend},${y} ${tx - bend},${ty}`;
  return { path: `M${x},${y} C${controls} ${tx},${ty}`, x: mx, y: my };
}

export function diagnoseConnection(
  graph: Graph,
  sourceId: string,
  targetId: string,
): ConnectionDiagnosis {
  const source = graph.nodes.find((n) => n.nodeId === sourceId);
  const target = graph.nodes.find((n) => n.nodeId === targetId);
  if (!source || !target || sourceId === targetId) return "SELF_NODE";
  if (source.spaceId === target.spaceId) return "SAME_SPACE";
  if (graph.edges.some((e) => e.fromNodeId === sourceId && e.toNodeId === targetId))
    return "DUPLICATE";
  if (graph.edges.length >= 48) return "EDGE_LIMIT";
  return reach(topology(graph).after, targetId).has(sourceId) ? "CYCLE" : "OK";
}

export const xyCardWidth = 248;
export const xyCardHeight = 148;

export function arrangeXY(
  graph: DisplayGraph,
  {
    direction = "LR",
    groupBySpace = true,
  }: { direction?: "LR" | "TB"; groupBySpace?: boolean } = {},
): Map<string, Point> {
  const { layers, cycle, before } = topology(graph);
  if (cycle) return new Map(graph.nodes.map(({ nodeId, x, y }) => [nodeId, { x, y }]));
  const spaces = new Map(graph.nodes.map((n) => [n.nodeId, n.spaceId ?? n.nodeId]));
  const points = new Map<string, Point>();
  const ranks = new Map<string, number>();
  const widest = Math.max(0, ...layers.map((row) => row.length));
  for (const [depth, row] of layers.entries()) {
    const bands = new Map<number, Map<string, string[]>>();
    for (const id of row) {
      const parents = before.get(id) ?? [];
      const center =
        parents.reduce((sum, parent) => sum + (ranks.get(parent) ?? 0), 0) /
        Math.max(1, parents.length);
      // Cluster only neighbours within the same barycentric band.
      const band = Math.round(center * widest);
      const groups = bands.get(band) ?? new Map<string, string[]>();
      const space = spaces.get(id) ?? id;
      groups.set(space, [...(groups.get(space) ?? []), id]);
      bands.set(band, groups);
    }
    const ordered = groupBySpace
      ? [...bands].sort(([a], [b]) => a - b).flatMap(([, groups]) => [...groups.values()].flat())
      : row;
    ordered.forEach((id, index) => {
      ranks.set(id, (index + 0.5) / row.length);
      const lane = index + (widest - row.length) / 2;
      const horizontal = direction === "LR";
      points.set(id, {
        x: 64 + (horizontal ? depth : lane) * 340,
        y: 80 + (horizontal ? lane : depth) * 204,
      });
    });
  }
  return points;
}
