import { openZip } from "../formats/zip-reader.js";
import type { ByteSource } from "./index";
import type { Vec3 } from "./scene";
import {
  check,
  decode,
  identity,
  MAX_BYTES,
  MAX_TRIANGLES,
  numberValue,
  SceneBuilder,
} from "./scene";

type ZipReader = (
  src: ByteSource,
  size: number,
  signal: AbortSignal,
) => Promise<{
  readEntry(path: string, signal?: AbortSignal): Promise<Uint8Array>;
}>;

export async function read3mf(
  src: ByteSource,
  size: number,
  signal: AbortSignal,
  reader: ZipReader | typeof openZip = openZip,
) {
  signal.throwIfAborted();
  check(size > 0 && size <= MAX_BYTES, "3MF 容器读取器不可用");
  const zip = await reader(src, size, signal);
  signal.throwIfAborted();
  const data = await zip.readEntry("3D/3dmodel.model", signal);
  signal.throwIfAborted();
  check(data.length > 0 && data.length <= MAX_BYTES);
  return data;
}

type Attributes = Map<string, string>;
type Instance = { id: number; matrix: number[] };
type Resource = {
  name: string;
  vertices: number[];
  indices: number[];
  components: Instance[];
  kind?: string;
};
const units = new Map(
  Object.entries({
    micron: "μm",
    millimeter: "mm",
    centimeter: "cm",
    inch: "in",
    foot: "ft",
    meter: "m",
  }),
);

function id(s: string | undefined, minimum = 1) {
  check(s && /^\d+$/.test(s) && Number(s) >= minimum && Number.isSafeInteger(Number(s)));
  return Number(s);
}
function instance(attrs: Attributes) {
  const value = attrs.get("transform");
  let matrix = identity;
  if (value !== undefined) {
    const t = value.trim().split(/\s+/).map(numberValue);
    check(t.length === 12);
    // 3MF row vectors translate in the last row. The renderer is column-major.
    matrix = [...t.slice(0, 3), 0, ...t.slice(3, 6), 0, ...t.slice(6, 9), 0, ...t.slice(9), 1];
  }
  return { id: id(attrs.get("objectid")), matrix };
}

// The worker has no DOMParser. Scan a bounded XML subset without creating
// hundreds of thousands of DOM nodes for vertices. Never resolve entities.
function scan(
  xml: string,
  visit: (tag: string, parent: string | undefined, attrs: Attributes) => void,
) {
  const stack: string[] = [];
  const pair = /\s+([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
  let seen = false;
  let start = 0;
  xml = xml.replace(/^\s*<\?xml\s+[^<>]*\?>/, "").replace(/<!--[\s\S]*?-->/g, "");
  while (start < xml.length) {
    const i = xml.indexOf("<", start);
    const text = xml.slice(start, i < 0 ? undefined : i);
    check(!text.trim() || stack.at(-1)?.split(":").pop() === "metadata");
    if (i < 0) break;
    const end = xml.indexOf(">", i + 1);
    check(end > i && end - i <= 65536);
    const body = xml.slice(i + 1, end);
    check(!body.includes("<"));
    start = end + 1;
    const close = body.startsWith("/");
    const empty = body.endsWith("/");
    const tag = body.slice(close ? 1 : 0, empty ? -1 : undefined).trimEnd();
    const name = /^[a-z_][\w.:-]*/i.exec(tag)?.[0];
    check(name);
    const raw = tag.slice(name.length);
    if (close) {
      check(!empty && !raw.trim() && stack.pop() === name);
      continue;
    }
    const attrs: Attributes = new Map();
    pair.lastIndex = 0;
    while (pair.lastIndex < raw.length) {
      const m = pair.exec(raw);
      check(m?.[1] && !attrs.has(m[1]));
      const value = m[2] ?? m[3] ?? "";
      check(!/(?:^|:)(?:path|href|src|on\w+)$/i.test(m[1]));
      attrs.set(m[1], value);
    }
    check(stack.length < 128 && (stack.length > 0 || !seen));
    seen = true;
    visit(name.split(":").pop() as string, stack.at(-1)?.split(":").pop(), attrs);
    if (!empty) stack.push(name);
  }
  check(seen && !stack.length);
}
export function parse3mf(bytes: Uint8Array) {
  const builder = new SceneBuilder();
  const resources = new Map<number, Resource>();
  let current: Resource | undefined;
  const items: Instance[] = [];
  let unit: string | undefined,
    vertices = 0,
    triangles = 0,
    refs = 0;
  let sawResources = false,
    sawBuild = false;
  scan(decode(bytes), (tag, parent, attrs) => {
    if (!parent) check(tag === "model");
    switch (tag) {
      case "model":
        check(!parent);
        unit = units.get(attrs.get("unit") ?? "millimeter");
        check(unit, "未知的 3MF 单位");
        break;
      case "resources":
        check(parent === "model" && !sawResources);
        sawResources = true;
        break;
      case "build":
        check(parent === "model" && !sawBuild);
        sawBuild = true;
        break;
      case "object": {
        check(parent === "resources" && resources.size < 16384);
        const key = id(attrs.get("id"));
        check(!resources.has(key));
        current = {
          name: attrs.get("name") ?? `部件 ${key}`,
          vertices: [],
          indices: [],
          components: [],
        };
        resources.set(key, current);
        break;
      }
      case "mesh":
      case "components":
        check(parent === "object" && current && !current.kind);
        current.kind = tag;
        break;
      case "vertices":
      case "triangles":
        check(parent === "mesh");
        break;
      case "vertex":
        check(parent === "vertices" && current && ++vertices <= MAX_TRIANGLES * 3);
        for (const key of ["x", "y", "z"]) current.vertices.push(numberValue(attrs.get(key)));
        break;
      case "triangle":
        check(parent === "triangles" && current && ++triangles <= MAX_TRIANGLES);
        for (const key of ["v1", "v2", "v3"]) {
          const i = id(attrs.get(key), 0);
          check(i < current.vertices.length / 3);
          current.indices.push(i);
        }
        if (attrs.has("pid")) builder.warnings.add("3MF 材质以默认颜色显示");
        break;
      case "component":
        check(parent === "components" && current && ++refs <= 16384);
        current.components.push(instance(attrs));
        break;
      case "item":
        check(parent === "build" && items.length < 16384);
        items.push(instance(attrs));
        break;
      default:
        check(!/^(?:script|iframe|foreignObject)$/i.test(tag));
    }
  });
  const path = new Set<number>();
  function visit({ id, matrix }: Instance, parent: number | null) {
    const object = resources.get(id);
    check(object && !path.has(id) && path.size < 128);
    path.add(id);
    const node = builder.node(object.name, parent, matrix);
    if (object.kind === "mesh") {
      builder.mesh(node, {
        count: object.indices.length,
        point: (i) => {
          const offset = (object.indices[i] as number) * 3;
          return object.vertices.slice(offset, offset + 3) as Vec3;
        },
      });
    } else {
      check(object.components.length);
      for (const child of object.components) visit(child, node);
    }
    path.delete(id);
  }
  check(unit && items.length > 0);
  for (const item of items) visit(item, null);
  return builder.build(unit);
}
