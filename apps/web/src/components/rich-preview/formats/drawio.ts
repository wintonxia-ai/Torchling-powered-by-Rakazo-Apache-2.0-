import { inflateBounded } from "./inflate.worker";
import { descendants, ensure, first, pages, surface, utf8, xml } from "./xml";

export type DiagramNode = { id: string; label: string; x: number; y: number; w: number; h: number };
export type Diagram = { nodes: DiagramNode[]; edges: [string, string][] };
export function renderDiagram(root: HTMLElement, graph: Diagram) {
  ensure(graph.nodes.length && graph.nodes.length <= 2000 && graph.edges.length <= 4000);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  ensure(byId.size === graph.nodes.length);
  const left = Math.min(...graph.nodes.map((n) => n.x)) - 16,
    top = Math.min(...graph.nodes.map((n) => n.y)) - 16;
  const width = Math.max(...graph.nodes.map((n) => n.x + n.w)) - left + 16;
  const height = Math.max(...graph.nodes.map((n) => n.y + n.h)) - top + 16;
  const scale = Math.min(1, 8192 / Math.max(width, height), Math.sqrt(16000000 / (width * height)));
  const ctx = surface(Math.ceil(width * scale), Math.ceil(height * scale));
  ctx.scale(scale, scale);
  ctx.translate(-left, -top);
  ctx.fillStyle = "white";
  ctx.fillRect(left, top, width, height);
  ctx.strokeStyle = "slategray";
  for (const [from, to] of graph.edges) {
    const a = byId.get(from),
      b = byId.get(to);
    if (!a || !b) continue;
    ctx.beginPath();
    ctx.moveTo(a.x + a.w / 2, a.y + a.h / 2);
    ctx.lineTo(b.x + b.w / 2, b.y + b.h / 2);
    ctx.stroke();
  }
  ctx.font = "14px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const n of graph.nodes) {
    ctx.fillStyle = "whitesmoke";
    ctx.fillRect(n.x, n.y, n.w, n.h);
    ctx.strokeRect(n.x, n.y, n.w, n.h);
    ctx.fillStyle = "black";
    ctx.fillText(n.label.slice(0, 160), n.x + n.w / 2, n.y + n.h / 2, Math.max(1, n.w - 10));
  }
  ctx.canvas.setAttribute("aria-label", "节点关系图");
  root.append(ctx.canvas);
}
function model(element: Element) {
  if (element.localName === "mxGraphModel") return element;
  const graph = first(element, "mxGraphModel");
  if (graph) return graph;
  const text = element.textContent?.trim() ?? "";
  if (text.startsWith("<")) return xml(text, "mxGraphModel");
  ensure(text.length && text.length <= 4 * 1024 * 1024 && /^[A-Za-z0-9+/=\s]+$/.test(text));
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const escaped = utf8(inflateBounded(bytes, Math.min(8 * 1024 * 1024, bytes.length * 100)));
  return xml(decodeURIComponent(escaped), "mxGraphModel");
}
export function parseDrawio(element: Element): Diagram {
  const graph = model(element);
  const nodes: DiagramNode[] = [],
    edges: [string, string][] = [];
  for (const cell of descendants(graph, "mxCell")) {
    if (cell.getAttribute("edge") === "1") {
      const a = cell.getAttribute("source"),
        b = cell.getAttribute("target");
      if (a && b) edges.push([a, b]);
    } else if (cell.getAttribute("vertex") === "1") {
      const geometry = first(cell, "mxGeometry");
      const wrapper = cell.parentElement;
      const id = cell.getAttribute("id") ?? wrapper?.getAttribute("id");
      ensure(id && geometry);
      const value = (key: string, fallback = 0) => Number(geometry.getAttribute(key) ?? fallback);
      const x = value("x"),
        y = value("y"),
        w = value("width", 120),
        h = value("height", 40);
      ensure(
        [x, y, w, h].every((v) => Number.isFinite(v) && Math.abs(v) <= 1000000) && w > 0 && h > 0,
      );
      const label = cell.getAttribute("value") ?? wrapper?.getAttribute("label") ?? "";
      nodes.push({ id, label, x, y, w, h });
    }
    ensure(nodes.length <= 2000 && edges.length <= 4000);
  }
  ensure(nodes.length);
  return { nodes, edges };
}
export async function drawioView(root: HTMLElement, data: Uint8Array, signal: AbortSignal) {
  const doc = xml(data);
  ensure(doc.localName === "mxGraphModel" || doc.localName === "mxfile");
  const sheets = doc.localName === "mxGraphModel" ? [doc] : descendants(doc, "diagram");
  await pages(root, sheets.length, signal, async (area, i) =>
    renderDiagram(area, parseDrawio(sheets[i]!)),
  );
}
