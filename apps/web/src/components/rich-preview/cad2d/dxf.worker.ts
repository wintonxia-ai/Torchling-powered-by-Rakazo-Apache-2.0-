import type { CadDiagnosticCode } from "@rakazo/contracts/cad-preview";
import type {
  IArcEntity,
  IBlock,
  ICircleEntity,
  IDxf,
  IEntity,
  IInsertEntity,
  ILineEntity,
  ILwpolylineEntity,
  IMtextEntity,
  IPolylineEntity,
  ITextEntity,
} from "dxf-parser";
import DxfParser from "dxf-parser";

export const MAX_DXF_BYTES = 15 * 1024 * 1024;
export const MAX_DXF_ENTITIES = 200_000;
export const MAX_BLOCK_DEPTH = 16;
const MAX_EXPANDED = 400_000;
const BINARY_MAGIC = "AutoCAD Binary DXF";

export type DxfPoint = { x: number; y: number };
export type DxfShape =
  | { kind: "line"; layer: string; a: DxfPoint; b: DxfPoint }
  | { kind: "poly"; layer: string; points: DxfPoint[]; closed: boolean }
  | { kind: "circle"; layer: string; c: DxfPoint; r: number }
  | { kind: "arc"; layer: string; c: DxfPoint; r: number; start: number; end: number }
  | { kind: "text"; layer: string; p: DxfPoint; text: string; height: number; rotation: number };

export type DxfDrawing = {
  layers: string[];
  shapes: DxfShape[];
  warnings: CadDiagnosticCode[];
  encoding: "utf-8" | "gb18030";
};

export type DxfJob = { bytes: ArrayBuffer };
export type DxfReply = { drawing: DxfDrawing } | { error: string };

function fail(message: string): never {
  throw Error(message);
}

function asBytes(input: ArrayBuffer | Uint8Array) {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function looksBinary(bytes: Uint8Array) {
  if (bytes.length >= 18) {
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, 18));
    if (head.startsWith(BINARY_MAGIC)) return true;
  }
  const sample = bytes.subarray(0, Math.min(bytes.length, 4096));
  let zeros = 0;
  for (const b of sample) if (b === 0) zeros++;
  return zeros > 8;
}

function decodeDxf(bytes: Uint8Array): { text: string; encoding: "utf-8" | "gb18030" } {
  const latin = new TextDecoder("latin1").decode(bytes);
  const page = /\$DWGCODEPAGE\s*[\r\n]+\s*3\s*[\r\n]+\s*([A-Z0-9_]+)/i
    .exec(latin)?.[1]
    ?.toUpperCase();
  const gb = page && /936|GBK|GB2312|GB18030|CP936/.test(page);
  if (gb) {
    return {
      text: new TextDecoder("gb18030", { fatal: false }).decode(bytes),
      encoding: "gb18030",
    };
  }
  if (page && !/UTF-?8|UTF8|ANSI_1252|ISO8859|ASCII/.test(page)) {
    fail("不支持此 DXF 代码页");
  }
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8" };
  } catch {
    if (!page) {
      return {
        text: new TextDecoder("gb18030", { fatal: false }).decode(bytes),
        encoding: "gb18030",
      };
    }
    fail("DXF 文本编码无效");
  }
}

function scanGroups(text: string) {
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.length % 2 === 1 && lines.at(-1) === "") lines.pop();
  if (lines.length < 8 || lines.length % 2) fail("DXF 组码不成对");
  const groups: { code: number; value: string }[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    const raw = lines[i]?.trim() ?? "";
    if (!/^-?\d+$/.test(raw)) fail("DXF 组码无效");
    const code = Number(raw);
    if (!Number.isInteger(code) || code < 0 || code > 1071) fail("DXF 组码超出范围");
    groups.push({ code, value: lines[i + 1] ?? "" });
  }
  return groups;
}

function inspectStructure(groups: { code: number; value: string }[]) {
  let section = "";
  let entities = 0;
  let sawEntities = false;
  let sawEof = false;
  const blocked = new Set([
    "OLE2FRAME",
    "OLEFRAME",
    "IMAGE",
    "IMAGEDEF",
    "PDFUNDERLAY",
    "DGNUNDERLAY",
    "DWFUNDERLAY",
  ]);
  let entity = "";
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]!;
    if (g.code === 0 && g.value === "SECTION") {
      const name = groups[i + 1];
      if (name?.code !== 2) fail("DXF SECTION 缺少名称");
      section = name.value.trim().toUpperCase();
      entity = "";
      continue;
    }
    if (g.code === 0 && g.value === "ENDSEC") {
      section = "";
      entity = "";
      continue;
    }
    if (g.code === 0 && g.value === "EOF") {
      sawEof = true;
      break;
    }
    if (g.code === 0) entity = g.value.trim().toUpperCase();
    if (section === "ENTITIES" && g.code === 0) {
      sawEntities = true;
      entities++;
      if (entities > MAX_DXF_ENTITIES) fail("DXF 实体超过 20 万");
      const type = entity;
      if (blocked.has(type) || type.includes("OLE") || type.includes("XREF"))
        fail("DXF 含有外部引用、OLE 或脚本，已拒绝");
      if (type === "BODY" || type === "REGION" || type === "3DSOLID") {
        /* counted; later warned as unsupported */
      }
    }
    if (section === "BLOCKS" && g.code === 0) {
      const type = entity;
      if (blocked.has(type) || type.includes("OLE") || type.includes("XREF"))
        fail("DXF 含有外部引用、OLE 或脚本，已拒绝");
    }
    const xrefCtx =
      section === "BLOCKS" ||
      section === "OBJECTS" ||
      entity === "IMAGEDEF" ||
      entity.includes("XREF") ||
      entity === "IMAGE" ||
      entity.includes("UNDERLAY");
    if ((g.code === 1 || g.code === 3) && xrefCtx) {
      const v = g.value;
      if (/https?:\/\//i.test(v) || /\.(exe|bat|cmd|js|vbs|scr)\b/i.test(v))
        fail("DXF 含有网址或脚本，已拒绝");
    }
    if (
      (g.code === 3 || g.code === 1) &&
      /xref/i.test(g.value) &&
      (section === "BLOCKS" || entity.includes("XREF"))
    ) {
      fail("DXF 含有外部参照，已拒绝");
    }
  }
  if (!sawEntities) fail("DXF 缺少 ENTITIES");
  if (!sawEof) fail("DXF 缺少 EOF");
  return entities;
}

function layerOf(entity: IEntity) {
  return (entity.layer || "0").slice(0, 160);
}

function pt(p?: { x: number; y: number }): DxfPoint {
  return { x: p?.x ?? 0, y: p?.y ?? 0 };
}

function warn(set: Set<CadDiagnosticCode>, code: CadDiagnosticCode) {
  set.add(code);
}

function explode(
  dxf: IDxf,
  entity: IEntity,
  depth: number,
  ox: number,
  oy: number,
  sx: number,
  sy: number,
  rot: number,
  shapes: DxfShape[],
  warnings: Set<CadDiagnosticCode>,
  budget: { n: number },
) {
  budget.n++;
  if (budget.n > MAX_EXPANDED) fail("DXF 块展开总量超限");
  const type = (entity.type || "").toUpperCase();
  const layer = layerOf(entity);
  const map = (p: DxfPoint): DxfPoint => {
    const x = p.x * sx;
    const y = p.y * sy;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    return { x: ox + x * c - y * s, y: oy + x * s + y * c };
  };
  if (type === "LINE") {
    const line = entity as ILineEntity;
    const a = map(pt(line.vertices[0]));
    const b = map(pt(line.vertices[1] ?? line.vertices[0]));
    shapes.push({ kind: "line", layer, a, b });
    return;
  }
  if (type === "LWPOLYLINE") {
    const poly = entity as ILwpolylineEntity;
    shapes.push({
      kind: "poly",
      layer,
      closed: Boolean(poly.shape),
      points: (poly.vertices ?? []).map((v) => map(pt(v))),
    });
    return;
  }
  if (type === "POLYLINE") {
    const poly = entity as IPolylineEntity;
    shapes.push({
      kind: "poly",
      layer,
      closed: Boolean(poly.shape),
      points: (poly.vertices ?? []).map((v) => map(pt(v))),
    });
    return;
  }
  if (type === "CIRCLE") {
    const circle = entity as ICircleEntity;
    const c = map(pt(circle.center));
    shapes.push({ kind: "circle", layer, c, r: Math.abs(circle.radius * ((sx + sy) / 2)) });
    return;
  }
  if (type === "ARC") {
    const arc = entity as IArcEntity;
    const c = map(pt(arc.center));
    shapes.push({
      kind: "arc",
      layer,
      c,
      r: Math.abs(arc.radius * ((sx + sy) / 2)),
      start: ((arc.startAngle ?? 0) * Math.PI) / 180 + rot,
      end: ((arc.endAngle ?? 0) * Math.PI) / 180 + rot,
    });
    return;
  }
  if (type === "TEXT" || type === "MTEXT") {
    const text = type === "TEXT" ? (entity as ITextEntity).text : (entity as IMtextEntity).text;
    const pos =
      type === "TEXT"
        ? pt((entity as ITextEntity).startPoint)
        : pt((entity as IMtextEntity).position);
    const height =
      type === "TEXT"
        ? ((entity as ITextEntity).textHeight ?? 1)
        : ((entity as IMtextEntity).height ?? 1);
    const rotation =
      (((type === "TEXT" ? (entity as ITextEntity).rotation : (entity as IMtextEntity).rotation) ??
        0) *
        Math.PI) /
        180 +
      rot;
    const cleaned = String(text ?? "")
      .replace(/\\[A-Za-z][^;]*;/g, "")
      .replace(/[{}]/g, "")
      .slice(0, 2000);
    if (!cleaned) return;
    shapes.push({
      kind: "text",
      layer,
      p: map(pos),
      text: cleaned,
      height: Math.abs(height * sy),
      rotation,
    });
    return;
  }
  if (type === "INSERT") {
    if (depth >= MAX_BLOCK_DEPTH) fail("DXF 块递归超过 16 层");
    const insert = entity as IInsertEntity;
    const block: IBlock | undefined = dxf.blocks?.[insert.name];
    if (block?.xrefPath) fail("DXF 含有外部参照，已拒绝");
    const cols = Math.max(1, insert.columnCount || 1);
    const rows = Math.max(1, insert.rowCount || 1);
    if (cols * rows > 256) fail("DXF INSERT 阵列过大");
    const origin = map(pt(insert.position));
    const nextRot = rot + ((insert.rotation ?? 0) * Math.PI) / 180;
    if (!block) warn(warnings, "skipped_objects");
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        budget.n++;
        if (budget.n > MAX_EXPANDED) fail("DXF 块展开总量超限");
        if (!block) continue;
        const dx = (insert.columnSpacing || 0) * c;
        const dy = (insert.rowSpacing || 0) * r;
        const placed = map({
          x: (insert.position?.x ?? 0) + dx,
          y: (insert.position?.y ?? 0) + dy,
        });
        for (const child of block.entities ?? []) {
          explode(
            dxf,
            child,
            depth + 1,
            placed.x,
            placed.y,
            sx * (insert.xScale || 1),
            sy * (insert.yScale || 1),
            nextRot,
            shapes,
            warnings,
            budget,
          );
        }
      }
    }
    void origin;
    return;
  }
  if (type === "ACAD_PROXY_ENTITY" || type === "ACAD_PROXY_OBJECT" || type.includes("PROXY")) {
    warn(warnings, "proxy_object");
    return;
  }
  warn(warnings, "unsupported_entity");
}

export function parseDxf(input: ArrayBuffer | Uint8Array): DxfDrawing {
  const bytes = asBytes(input);
  if (!bytes.length || bytes.length > MAX_DXF_BYTES) fail("DXF 为空或超过 15 MiB");
  if (looksBinary(bytes)) fail("不支持二进制 DXF");
  const { text, encoding } = decodeDxf(bytes);
  if (text.includes("\0")) fail("DXF 含有空字节");
  const groups = scanGroups(text);
  inspectStructure(groups);
  if (/^\s*0\s*[\r\n]+\s*SECTION/m.test(text) === false && !text.includes("SECTION"))
    fail("DXF 缺少 SECTION");
  const parsed = new DxfParser().parseSync(text);
  if (!parsed) fail("无法解析此 DXF");
  const warnings = new Set<CadDiagnosticCode>();
  for (const block of Object.values(parsed.blocks ?? {})) {
    if (block.xrefPath) fail("DXF 含有外部参照，已拒绝");
  }
  const layers = new Set<string>(["0"]);
  for (const name of Object.keys(parsed.tables?.layer?.layers ?? {})) layers.add(name);
  const shapes: DxfShape[] = [];
  const budget = { n: 0 };
  for (const entity of parsed.entities ?? []) {
    layers.add(layerOf(entity));
    explode(parsed, entity, 0, 0, 0, 1, 1, 0, shapes, warnings, budget);
  }
  if (!shapes.length) fail("DXF 没有可绘制的图元");
  const fonts = parsed.tables as
    | { style?: { styles?: Record<string, { font?: string }> } }
    | undefined;
  for (const style of Object.values(fonts?.style?.styles ?? {})) {
    if (style.font && /\.shx$/i.test(style.font)) warn(warnings, "missing_font");
  }
  return { layers: [...layers], shapes, warnings: [...warnings], encoding };
}

function inWorker() {
  return (
    typeof document === "undefined" &&
    typeof self !== "undefined" &&
    typeof self.postMessage === "function"
  );
}

if (inWorker()) {
  self.onmessage = (event: MessageEvent<DxfJob>) => {
    try {
      const drawing = parseDxf(event.data.bytes);
      self.postMessage({ drawing } satisfies DxfReply);
    } catch (error) {
      const message = error instanceof Error ? error.message : "无法解析此 DXF";
      self.postMessage({
        error: /^[\u4e00-\u9fff]/u.test(message)
          ? message
          : "无法解析此 DXF，请检查格式和文件完整性",
      } satisfies DxfReply);
    }
  };
}
