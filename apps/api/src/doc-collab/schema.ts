import { randomUUID } from "node:crypto";
import { Schema } from "prosemirror-model";
import { prosemirrorToYDoc, yXmlFragmentToProsemirrorJSON } from "y-prosemirror";
import * as Y from "yjs";

export const limits = {
  maxDocumentBytes: 8 * 1024 * 1024,
  maxParticipants: 16,
  maxFrameBytes: 1024 * 1024,
  maxAwarenessBytes: 4096,
} as const;
export const bodyField = "default";
export const maxVectorBytes = 256 * 1024;
const blockId = { default: null };
const inline = { group: "inline", inline: true };
const block = { group: "block", content: "inline*", attrs: { blockId } };
const cell = {
  content: "paragraph+",
  attrs: { colspan: { default: 1 }, rowspan: { default: 1 }, colwidth: { default: null } },
};

// Keep the persisted schema identical to the native TipTap editor, without a DOM.
const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    text: { group: "inline" },
    paragraph: block,
    heading: { ...block, attrs: { blockId, level: { default: 1 } } },
    blockquote: { ...block, content: "block+" },
    codeBlock: {
      ...block,
      content: "text*",
      marks: "",
      attrs: { blockId, language: { default: null } },
    },
    horizontalRule: { group: "block" },
    hardBreak: inline,
    image: { ...inline, attrs: { src: {}, alt: { default: null }, title: { default: null } } },
    bulletList: { group: "block", content: "listItem+" },
    orderedList: {
      group: "block",
      content: "listItem+",
      attrs: { start: { default: 1 }, type: { default: null } },
    },
    listItem: { content: "paragraph block*" },
    taskList: { group: "block", content: "taskItem+" },
    taskItem: { content: "paragraph block*", attrs: { checked: { default: false } } },
    table: { group: "block", content: "tableRow+" },
    tableRow: { content: "(tableCell | tableHeader)+" },
    tableCell: cell,
    tableHeader: cell,
  },
  marks: {
    link: {
      attrs: {
        href: {},
        target: { default: "_blank" },
        rel: { default: "noopener noreferrer nofollow" },
        class: { default: null },
      },
    },
    bold: {},
    italic: {},
    strike: {},
    code: { excludes: "_" },
  },
});

function raster(src: string) {
  const match = /^data:image\/(png|jpeg|gif|webp);base64,([\w+/]+={0,2})$/.exec(src);
  if (!match || match[2]!.length % 4 !== 0) return false;
  const header = Buffer.from(match[2]!.slice(0, 24), "base64").toString("latin1");
  switch (match[1]) {
    case "png":
      return header.startsWith("\x89PNG\r\n\x1a\n");
    case "jpeg":
      return header.startsWith("\xff\xd8\xff");
    case "gif":
      return /^GIF8[79]a/.test(header);
    case "webp":
      return header.startsWith("RIFF") && header.slice(8, 12) === "WEBP";
    default:
      return false;
  }
}
function ensure(ok: unknown): asserts ok {
  if (!ok) throw new Error("INVALID_NATIVE_DOCUMENT");
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function integer(value: unknown, max: number) {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= max;
}

function parseNative(root: unknown, seed = false) {
  let count = 0;
  const ids = new Set<string>();
  function visit(item: unknown, depth: number, mark = false) {
    ensure(depth <= 64 && ++count <= 100000 && record(item) && typeof item.type === "string");
    const type = item.type;
    const types = mark ? schema.marks : schema.nodes;
    ensure(
      Object.hasOwn(types, type) &&
        Object.keys(item).every(
          (key) =>
            key === "type" ||
            key === "attrs" ||
            (!mark && (key === "marks" || (type === "text" ? key === "text" : key === "content"))),
        ),
    );
    const attrs = types[type as keyof typeof types]?.spec.attrs ?? {};
    const a = item.attrs ?? {};
    ensure(record(a) && Object.keys(a).every((key) => Object.hasOwn(attrs, key)));
    if ("blockId" in attrs) {
      if (seed && a.blockId == null) {
        a.blockId = randomUUID();
        item.attrs = a;
      }
      if (a.blockId != null) {
        ensure(
          typeof a.blockId === "string" && /^[\w:-]{1,160}$/.test(a.blockId) && !ids.has(a.blockId),
        );
        ids.add(a.blockId);
      }
    }
    if (type === "text") ensure(typeof item.text === "string" && item.text.length);
    if (type === "heading" && a.level !== undefined) ensure(integer(a.level, 6));
    if (type === "codeBlock" && a.language != null)
      ensure(typeof a.language === "string" && /^[\w.+#-]{1,64}$/.test(a.language));
    if (type === "taskItem" && a.checked !== undefined) ensure(typeof a.checked === "boolean");
    if (type === "orderedList")
      ensure(
        integer(a.start ?? 1, 1000000) &&
          (a.type == null ||
            (["1", "a", "A", "i", "I"].includes(String(a.type)) && typeof a.type === "string")),
      );
    if (type === "tableCell" || type === "tableHeader") {
      ensure(integer(a.colspan ?? 1, 128) && integer(a.rowspan ?? 1, 128));
      if (a.colwidth != null)
        ensure(
          Array.isArray(a.colwidth) &&
            a.colwidth.length === (a.colspan ?? 1) &&
            a.colwidth.every((w) => integer(w, 8192)),
        );
    }
    if (type === "image") {
      ensure(typeof a.src === "string" && raster(a.src));
      for (const v of [a.alt, a.title])
        ensure(v == null || (typeof v === "string" && v.length <= 2048));
    }
    if (type === "link") {
      ensure(
        typeof a.href === "string" &&
          a.href.length <= 4096 &&
          /^(https?:\/\/[^\s<>"'\\]+|#[\w-]+)$/i.test(a.href),
      );
      if (!a.href.startsWith("#")) {
        const url = new URL(a.href);
        ensure(!url.username && !url.password);
      }
      ensure(
        (a.target == null || a.target === "_blank") &&
          a.class == null &&
          (a.rel == null ||
            a.rel === "noopener noreferrer nofollow" ||
            a.rel === "noopener noreferrer"),
      );
    }
    if (item.marks !== undefined) {
      ensure(Array.isArray(item.marks) && item.marks.length <= 5);
      for (const m of item.marks) visit(m, depth + 1, true);
    }
    if (item.content !== undefined) {
      ensure(Array.isArray(item.content));
      for (const child of item.content) visit(child, depth + 1);
    }
  }
  ensure(record(root) && root.type === "doc");
  visit(root, 0);
  const node = schema.nodeFromJSON(root);
  node.check();
  return node;
}

export function seedNative(bytes: Uint8Array) {
  ensure(bytes.length > 0 && bytes.length <= limits.maxDocumentBytes);
  const root: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  return prosemirrorToYDoc(parseNative(root, true), bodyField);
}

export function nativeBytes(doc: Y.Doc) {
  const body = doc.getXmlFragment(bodyField);
  ensure(
    doc.share.size === 1 &&
      body._map.size === 0 &&
      !doc.store.pendingDs &&
      !doc.store.pendingStructs &&
      !doc.getSubdocs().size,
  );
  function bound(parent: Y.XmlFragment, depth: number) {
    ensure(depth <= 64 && parent.length <= 100000);
    for (const child of parent.toArray()) {
      if (child instanceof Y.XmlElement) bound(child, depth + 1);
      else ensure(child instanceof Y.XmlText && !Object.keys(child.getAttributes()).length);
    }
  }
  bound(body, 0);
  const json = yXmlFragmentToProsemirrorJSON(body);
  const bytes = Buffer.from(JSON.stringify(parseNative(json).toJSON()));
  ensure(bytes.length <= limits.maxDocumentBytes);
  return bytes;
}

export interface Snapshot {
  stateSeq: number;
  globalEpoch: number;
  update: Uint8Array;
  vector: Uint8Array;
}
export function snapshot(doc: Y.Doc, stateSeq: number, globalEpoch: number): Snapshot {
  const update = Y.encodeStateAsUpdate(doc),
    vector = Y.encodeStateVector(doc);
  ensure(update.length <= limits.maxDocumentBytes && vector.length <= maxVectorBytes);
  nativeBytes(doc);
  return { update, vector, stateSeq, globalEpoch };
}
export function restore(state: Snapshot, doc = new Y.Doc()) {
  ensure(
    Number.isSafeInteger(state.stateSeq) &&
      state.stateSeq >= 0 &&
      Number.isSafeInteger(state.globalEpoch) &&
      state.globalEpoch > 0 &&
      state.update.length <= limits.maxDocumentBytes &&
      state.vector.length <= maxVectorBytes,
  );
  doc.getXmlFragment(bodyField);
  Y.applyUpdate(doc, state.update);
  ensure(Buffer.from(Y.encodeStateVector(doc)).equals(state.vector));
  nativeBytes(doc);
  return doc;
}
