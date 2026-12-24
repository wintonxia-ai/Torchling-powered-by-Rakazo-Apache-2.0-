import type { Diagram } from "./drawio";
import { renderDiagram } from "./drawio";
import { descendants, ensure, pages, utf8, xml } from "./xml";
import type { ZipReader } from "./zip-reader";

type Topic = { title?: string; children?: { attached?: Topic[]; detached?: Topic[] } };
function child(el: Element, name: string) {
  return Array.from(el.children).find((c) => c.localName === name);
}
function branches(topic: Topic | Element): (Topic | Element)[] {
  if (topic instanceof Element) {
    const container = child(topic, "children");
    if (!container) return [];
    return Array.from(container.children)
      .filter((c) => c.localName === "topics")
      .flatMap((group) => Array.from(group.children).filter((c) => c.localName === "topic"));
  }
  const { attached = [], detached = [] } = topic.children ?? {};
  ensure(Array.isArray(attached) && Array.isArray(detached));
  return [...attached, ...detached];
}

export function mindMap(root: Topic | Element): Diagram {
  const graph: Diagram = { nodes: [], edges: [] };
  let row = 0;
  function add(topic: Topic | Element, depth: number, parent?: string) {
    ensure(topic && typeof topic === "object" && depth <= 64 && graph.nodes.length < 2000);
    const id = String(graph.nodes.length);
    const label =
      topic instanceof Element ? (child(topic, "title")?.textContent ?? "") : (topic.title ?? "");
    ensure(typeof label === "string");
    const node = { id, label, x: depth * 210, y: 0, w: 168, h: 38 };
    graph.nodes.push(node);
    if (parent) graph.edges.push([parent, id]);
    const start = row;
    for (const sub of branches(topic)) add(sub, depth + 1, id);
    if (start === row) row++;
    node.y = (start + row - 1) * 30;
  }
  add(root, 0);
  return graph;
}
export async function openXmind(zip: ZipReader) {
  const json = (await zip.list()).some((e) => e.path === "content.json");
  const bytes = await zip.readEntry(json ? "content.json" : "content.xml");
  if (json) {
    const data: unknown = JSON.parse(utf8(bytes));
    ensure(Array.isArray(data) && data.length <= 1000);
    return data.map((sheet): Topic => {
      ensure(sheet?.rootTopic);
      return sheet.rootTopic;
    });
  }
  return descendants(xml(bytes, "xmap-content"), "sheet").map((sheet) => {
    const topic = child(sheet, "topic");
    ensure(topic);
    return topic;
  });
}
export async function xmindView(root: HTMLElement, zip: ZipReader, signal: AbortSignal) {
  const sheets = await openXmind(zip);
  await pages(root, sheets.length, signal, async (area, i) =>
    renderDiagram(area, mindMap(sheets[i]!)),
  );
}
