import { descendants, ensure, first, xml } from "../formats/xml";
import type { ZipReader } from "../formats/zip-reader";

export type VisioPage = {
  name: string;
  texts: string[];
  shapes: { kind: string; text: string }[];
};

export type VisioDoc = {
  pages: VisioPage[];
  note: string;
};

function relsSafe(doc: Element) {
  for (const rel of descendants(doc, "Relationship")) {
    const mode = rel.getAttribute("TargetMode") ?? "";
    const target = rel.getAttribute("Target") ?? "";
    const type = rel.getAttribute("Type") ?? "";
    ensure(!/external/i.test(mode), "VSDX 含有外部关系");
    ensure(
      !/^https?:/i.test(target) && !target.includes("\\") && !target.includes(".."),
      "VSDX 关系路径无效",
    );
    ensure(!/macro|oleObject|vba/i.test(type), "VSDX 含有宏或 OLE");
  }
}

export async function readVsdx(zip: ZipReader): Promise<VisioDoc> {
  const list = await zip.list();
  const paths = list.map((e) => e.path.toLowerCase());
  ensure(paths.includes("[content_types].xml"), "VSDX 缺少内容类型");
  ensure(paths.includes("_rels/.rels"), "VSDX 缺少根关系");
  ensure(
    paths.some((p) => p === "visio/document.xml"),
    "VSDX 缺少 document.xml",
  );
  ensure(!paths.some((p) => /vbaproject|macrosheet|\.bin$/.test(p)), "VSDX 含有宏");
  ensure(!paths.some((p) => p.includes("oleobject") || p.endsWith(".ole")), "VSDX 含有嵌套 OLE");
  const types = xml(await zip.readEntry("[Content_Types].xml"));
  for (const node of [...descendants(types, "Override"), ...descendants(types, "Default")]) {
    const contentType = node.getAttribute("ContentType") ?? "";
    ensure(!/macroEnabled|vbaProject/i.test(contentType), "VSDX 含有宏");
  }
  for (const entry of list) {
    if (entry.path.toLowerCase().endsWith(".rels")) {
      relsSafe(xml(await zip.readEntry(entry.path), "Relationships"));
    }
  }
  xml(await zip.readEntry("visio/document.xml"));
  const pages: VisioPage[] = [];
  const pageIndex = paths.includes("visio/pages/pages.xml")
    ? xml(await zip.readEntry("visio/pages/pages.xml"))
    : null;
  const pageNodes = pageIndex ? descendants(pageIndex, "Page") : [];
  ensure(pageNodes.length <= 200, "VSDX 页数超限");
  const files = pageNodes.length
    ? pageNodes.map((page, i) => ({
        name: page.getAttribute("Name") || page.getAttribute("NameU") || `页 ${i + 1}`,
        path: `visio/pages/page${i + 1}.xml`,
      }))
    : [{ name: "页 1", path: "visio/pages/page1.xml" }];
  for (const file of files) {
    if (!paths.includes(file.path)) continue;
    const page = xml(await zip.readEntry(file.path));
    const texts: string[] = [];
    const shapes: VisioPage["shapes"] = [];
    for (const shape of descendants(page, "Shape").slice(0, 2000)) {
      const text = (first(shape, "Text")?.textContent ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 500);
      const kind = shape.getAttribute("Type") || shape.getAttribute("NameU") || "Shape";
      if (text) texts.push(text);
      if (/rectangle|ellipse|circle|line|shape/i.test(kind) || text) shapes.push({ kind, text });
    }
    pages.push({ name: file.name.slice(0, 160), texts, shapes });
  }
  ensure(pages.length, "VSDX 没有可预览的页面");
  return {
    pages,
    note: "仅显示页名、形状文本与基础图形。完整版式请另存为 PDF。",
  };
}

export function renderVsdx(root: HTMLElement, doc: VisioDoc) {
  const wrap = document.createElement("div");
  const note = document.createElement("p");
  note.setAttribute("role", "status");
  note.textContent = doc.note;
  wrap.append(note);
  for (const page of doc.pages) {
    const section = document.createElement("section");
    const title = document.createElement("h2");
    title.textContent = page.name;
    section.append(title);
    const list = document.createElement("ul");
    for (const shape of page.shapes) {
      const item = document.createElement("li");
      item.textContent = shape.text ? `${shape.kind}：${shape.text}` : shape.kind;
      list.append(item);
    }
    section.append(list);
    wrap.append(section);
  }
  root.replaceChildren(wrap);
}
