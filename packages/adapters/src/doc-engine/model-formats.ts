import { crc32, inflateRawSync } from "node:zlib";
import { DocError } from "@rakazo/db/doc-engine";
import { XMLValidator } from "fast-xml-parser";

export const modelMimes: ReadonlySet<string> = new Set([
  "model/gltf-binary",
  "model/gltf+json",
  "model/stl",
  "model/obj",
  "model/mtl",
  "model/3mf",
]);
const MAX = 32 * 1024 * 1024;
const JSON_LIMIT = 4 * 1024 * 1024;
const TRIANGLES = 400_000;
const decoder = new TextDecoder("utf-8", { fatal: true });

function check(ok: unknown): asserts ok {
  if (!ok) throw new DocError("MAGIC_MISMATCH", 415);
}
function text(bytes: Uint8Array) {
  check(bytes.length > 0 && !bytes.includes(0));
  return decoder.decode(bytes);
}
function safePath(name: string) {
  check(name && name.length <= 512 && !/[\\:?#%<>"|\p{Cc}]/u.test(name));
  check(!/(?:^|\s)(?:\/|\.\.?\/)/.test(name.normalize("NFKC")));
  check(name.split("/").every((s) => s && s === s.trim() && s !== "." && s !== ".."));
}
function numeric(s?: string) {
  check(s && s.length <= 64 && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s));
  const value = Number(s);
  check(Math.abs(value) <= 1e12);
  return value;
}
function* lines(bytes: Buffer) {
  const source = text(bytes);
  check(!/^\s*#!|[<>]/.test(source));
  let start = 0;
  for (let i = 0; i <= source.length; i++) {
    if (i !== source.length && source[i] !== "\n" && source[i] !== "\r") continue;
    check(i - start <= 65536);
    const line = source.slice(start, i).trim();
    if (line) yield line;
    start = i + 1;
  }
}
function stl(bytes: Buffer) {
  const count = bytes.length >= 84 ? bytes.readUInt32LE(80) : 0;
  if (count && 84 + count * 50 === bytes.length) {
    check(count <= TRIANGLES);
    for (let p = 84; p < bytes.length; p += 50)
      for (let i = 0; i < 48; i += 4) check(Math.abs(bytes.readFloatLE(p + i)) <= 1e12);
    return;
  }
  const input = lines(bytes);
  const next = () => input.next().value as string | undefined;
  function requireLine() {
    const s = next();
    check(s);
    return s;
  }
  let triangles = 0;
  for (let line = next(); line; line = next()) {
    check(/^solid(?:\s|$)/i.test(line));
    const start = triangles;
    for (let row = requireLine(); !/^endsolid(?:\s|$)/i.test(row); row = requireLine()) {
      check(++triangles <= TRIANGLES);
      const fields = row.split(/\s+/);
      check(
        fields.length === 5 &&
          fields[0]?.toLowerCase() === "facet" &&
          fields[1]?.toLowerCase() === "normal",
      );
      fields.slice(2).forEach(numeric);
      check(/^outer\s+loop$/i.test(requireLine()));
      for (let i = 0; i < 3; i++) {
        const v = requireLine().split(/\s+/);
        check(v.length === 4 && v[0]?.toLowerCase() === "vertex");
        v.slice(1).forEach(numeric);
      }
      check(/^endloop$/i.test(requireLine()) && /^endfacet$/i.test(requireLine()));
    }
    check(triangles > start);
  }
  check(triangles > 0);
}

function wavefront(bytes: Buffer, mtl: boolean) {
  const materials = new Set<string>();
  let vertices = 0,
    normals = 0,
    uvs = 0,
    triangles = 0;
  function ref(s: string | undefined, limit: number) {
    check(s && /^-?\d+$/.test(s) && Number(s) !== 0 && Math.abs(Number(s)) <= limit);
  }
  for (const raw of lines(bytes)) {
    const row = raw.split("#", 1)[0]?.trim();
    if (!row) continue;
    const [op, ...v] = row.split(/\s+/);
    check(op && v.length);
    const name = v.join(" ");
    if (mtl) {
      if (op === "newmtl") {
        check(name.length <= 512 && materials.size < 16384 && !materials.has(name));
        materials.add(name);
        continue;
      }
      check(materials.size > 0);
      if (/^(?:Ka|Kd|Ks|Ke|Tf)$/.test(op)) {
        check(v.length === 3 && v.map(numeric).every((n) => n >= 0 && n <= 1e6));
      } else if (/^(?:d|Tr|illum|Ns|Ni|Pr|Pm|Ps|Pc|Pcr|aniso|anisor)$/.test(op)) {
        check(v.length === 1);
        numeric(name);
      } else {
        check(/^(?:map_\w+|bump|norm|disp|decal|refl)$/i.test(op));
        safePath(name);
      }
      continue;
    }
    switch (op) {
      case "v":
        check([3, 4, 6, 7].includes(v.length) && ++vertices <= TRIANGLES * 3);
        v.forEach(numeric);
        if (v.length === 4) check(Number(v[3]) !== 0);
        break;
      case "vn":
        check(v.length === 3);
        v.forEach(numeric);
        normals++;
        break;
      case "vt":
        check(v.length <= 3);
        v.forEach(numeric);
        uvs++;
        break;
      case "f":
        triangles += v.length - 2;
        check(v.length >= 3 && v.length <= 4096 && triangles <= TRIANGLES);
        for (const field of v) {
          const ids = field.split("/");
          check(ids.length <= 3 && ids.at(-1));
          ref(ids[0], vertices);
          if (ids[1]) ref(ids[1], uvs);
          if (ids[2]) ref(ids[2], normals);
        }
        break;
      case "mtllib":
        safePath(name);
        check(/\.mtl$/i.test(name));
        break;
      case "o":
      case "g":
      case "usemtl":
        check(name.length <= 512);
        break;
      case "s":
        check(/^(?:off|on|\d+)$/.test(name));
        break;
      default:
        check(false);
    }
  }
  check(mtl ? materials.size > 0 : triangles > 0);
}

type RecordData = Record<string, unknown>;
function record(v: unknown) {
  check(v && typeof v === "object" && !Array.isArray(v));
  return v as RecordData;
}
function list(v: unknown) {
  if (v === undefined) return [];
  check(Array.isArray(v) && v.length <= 65536);
  return v as unknown[];
}
function integer(n: unknown, min = 0) {
  check(typeof n === "number" && Number.isSafeInteger(n) && n >= min && n <= 0xffffffff);
  return n;
}
function embedded(uri: unknown, image: boolean) {
  check(typeof uri === "string");
  if (!uri.startsWith("data:")) {
    safePath(uri);
    return;
  }
  const prefix = (
    image
      ? /^data:image\/(?:png|jpeg|webp);base64,/i
      : /^data:application\/(?:octet-stream|gltf-buffer);base64,/i
  ).exec(uri);
  check(prefix);
  const body = uri.slice(prefix[0].length);
  check(body.length % 4 === 0 && /^[a-z0-9+/]+={0,2}$/i.test(body));
  const bytes = Buffer.from(body, "base64");
  if (image)
    check(
      bytes.readUInt32BE(0) === 0x89504e47 ||
        bytes.readUInt16BE(0) === 0xffd8 ||
        bytes.toString("ascii", 8, 12) === "WEBP",
    );
  return bytes;
}

function vector(value: unknown, n: number) {
  const data = list(value);
  check(data.length === n && data.every((v) => typeof v === "number" && Number.isFinite(v)));
  return data as number[];
}
function transform(node: RecordData) {
  if (node.matrix !== undefined) {
    const m = vector(node.matrix, 16);
    check(m[3] === 0 && m[7] === 0 && m[11] === 0 && m[15] === 1);
    check(
      node.translation === undefined && node.rotation === undefined && node.scale === undefined,
    );
  } else {
    if (node.translation !== undefined) vector(node.translation, 3);
    if (node.scale !== undefined) vector(node.scale, 3);
    if (node.rotation !== undefined)
      check(Math.abs(Math.hypot(...vector(node.rotation, 4)) - 1) < 0.001);
  }
}
function gltf(b: Buffer, binary: boolean) {
  let json = b,
    bin: Buffer | undefined;
  if (binary) {
    check(
      b.length >= 24 &&
        b.readUInt32LE(0) === 0x46546c67 &&
        b.readUInt32LE(4) === 2 &&
        b.readUInt32LE(8) === b.length,
    );
    const end = 20 + b.readUInt32LE(12);
    check(end % 4 === 0 && end <= b.length && b.readUInt32LE(16) === 0x4e4f534a);
    json = b.subarray(20, end);
    if (end < b.length) {
      check(
        end + 8 < b.length &&
          b.readUInt32LE(end + 4) === 0x004e4942 &&
          b.readUInt32LE(end) === b.length - end - 8 &&
          b.length % 4 === 0,
      );
      bin = b.subarray(end + 8);
    }
  }
  check(json.length <= JSON_LIMIT);
  const doc = record(JSON.parse(text(json)));
  check(record(doc.asset).version === "2.0");
  function validate(value: unknown, depth: number) {
    check(depth <= 128);
    if (typeof value === "number") check(Number.isFinite(value));
    if (!value || typeof value !== "object") return;
    for (const [key, v] of Object.entries(value)) {
      if (key === "uri" && typeof v === "string" && !v.startsWith("data:")) safePath(v);
      validate(v, depth + 1);
    }
  }
  validate(doc, 0);
  let total = 0;
  const buffers = list(doc.buffers).map((row, i) => {
    const entry = record(row);
    const size = integer(entry.byteLength, 1);
    total += size;
    check(total <= MAX);
    if (i === 0 && bin) {
      check(entry.uri === undefined && size <= bin.length && bin.length - size < 4);
      return { size, data: bin };
    }
    const data = embedded(entry.uri, false);
    check(!data || size === data.length);
    return { size, data };
  });
  check(!bin || buffers.length);
  const views = list(doc.bufferViews).map((row) => {
    const entry = record(row);
    const buffer = buffers[integer(entry.buffer)];
    const start = integer(entry.byteOffset ?? 0),
      size = integer(entry.byteLength, 1);
    const stride = entry.byteStride === undefined ? undefined : integer(entry.byteStride, 4);
    check(
      buffer && start + size <= buffer.size && (!stride || (stride <= 252 && stride % 4 === 0)),
    );
    return { size, start, stride, data: buffer.data };
  });
  for (const row of list(doc.images)) {
    const image = record(row);
    if (image.uri === undefined) check(views[integer(image.bufferView)]);
    else embedded(image.uri, true);
  }
  const widths = new Map([
    [5120, 1],
    [5121, 1],
    [5122, 2],
    [5123, 2],
    [5125, 4],
    [5126, 4],
  ]);
  const lengths = new Map(
    Object.entries({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 }),
  );
  const accessors = list(doc.accessors).map((row) => {
    const entry = record(row);
    const view = views[integer(entry.bufferView)];
    const component = integer(entry.componentType),
      width = widths.get(component),
      count = integer(entry.count, 1);
    const offset = integer(entry.byteOffset ?? 0),
      length = lengths.get(String(entry.type));
    check(
      view && width && length && !entry.sparse && offset % width === 0 && view.start % width === 0,
    );
    const stride = view.stride ?? width * length;
    check(stride >= width * length && offset + (count - 1) * stride + width * length <= view.size);
    return {
      type: entry.type,
      count,
      component,
      stride,
      start: view.start + offset,
      data: view.data,
      width,
    };
  });
  const materials = list(doc.materials).map(record);
  for (const material of materials) {
    const pbr = record(material.pbrMetallicRoughness ?? {});
    if (pbr.baseColorFactor !== undefined)
      check(vector(pbr.baseColorFactor, 4).every((n) => n >= 0 && n <= 1));
    if (material.emissiveFactor !== undefined)
      check(vector(material.emissiveFactor, 3).every((n) => n >= 0 && n <= 1));
  }
  let all = 0;
  const meshes = list(doc.meshes).map((row) => {
    let triangles = 0;
    for (const value of list(record(row).primitives)) {
      const primitive = record(value);
      if (primitive.material !== undefined) check(materials[integer(primitive.material)]);
      const attributes = record(primitive.attributes);
      const points = accessors[integer(attributes.POSITION)];
      check(
        points &&
          points.type === "VEC3" &&
          points.component === 5126 &&
          (primitive.mode ?? 4) === 4,
      );
      for (const attr of Object.values(attributes))
        check(accessors[integer(attr)]?.count === points.count);
      const ids =
        primitive.indices === undefined ? undefined : accessors[integer(primitive.indices)];
      if (primitive.indices !== undefined)
        check(ids && ids.type === "SCALAR" && [5121, 5123, 5125].includes(ids.component));
      const count = ids?.count ?? points.count;
      triangles += count / 3;
      all += count / 3;
      check(count % 3 === 0 && all <= TRIANGLES);
      for (let i = 0; i < count; i++) {
        const index = ids ? ids.data?.readUIntLE(ids.start + i * ids.stride, ids.width) : i;
        if (index === undefined) continue;
        check(index < points.count);
        if (points.data)
          for (let k = 0; k < 3; k++)
            check(
              Math.abs(points.data.readFloatLE(points.start + index * points.stride + k * 4)) <=
                1e12,
            );
      }
    }
    check(triangles > 0);
    return triangles;
  });
  const nodes = list(doc.nodes).map(record);
  const owners = new Set<number>();
  let expanded = 0;
  for (const node of nodes) {
    transform(node);
    if (node.mesh !== undefined) {
      expanded += meshes[integer(node.mesh)] ?? Infinity;
      check(expanded <= TRIANGLES);
    }
    for (const child of list(node.children)) {
      const index = integer(child);
      check(nodes[index] && !owners.has(index));
      owners.add(index);
    }
  }
  const seen = new Set<number>();
  function visit(index: number, depth: number) {
    const node = nodes[index];
    check(node && !seen.has(index) && depth <= 128 && seen.size < 16384);
    seen.add(index);
    for (const child of list(node.children)) visit(integer(child), depth + 1);
  }
  for (let i = 0; i < nodes.length; i++) if (!owners.has(i)) visit(i, 0);
  check(seen.size === nodes.length);
  const scenes = list(doc.scenes);
  if (doc.scene !== undefined) check(scenes[integer(doc.scene)]);
  for (const scene of scenes) {
    const roots = new Set<number>();
    for (const key of list(record(scene).nodes)) {
      const index = integer(key);
      check(nodes[index] && !owners.has(index) && !roots.has(index));
      roots.add(index);
    }
  }
}

function xmlSource(bytes: Buffer) {
  const xml = text(bytes);
  check(
    !/<!(?:DOCTYPE|ENTITY)|<\?xml-stylesheet|<(?:[\w.-]+:)?(?:script|foreignObject|iframe)\b|\bTargetMode\s*=\s*["']External|\son\w+\s*=/i.test(
      xml,
    ),
  );
  check(XMLValidator.validate(xml) === true);
  return xml.replace(/<!--[\s\S]*?-->/g, "");
}
function inspectMesh(xml: string) {
  type Shape = { vertices: number; faces: number; children: number[]; kind?: string };
  const objects = new Map<number, Shape>();
  const stack: string[] = [];
  const build: number[] = [];
  let owner: Shape | undefined;
  let vertices = 0,
    triangles = 0,
    refs = 0;
  let resources = false,
    items = false;
  check(!xml.includes("<![CDATA["));
  for (const m of xml.matchAll(/<(\/?)(?:[\w.-]+:)?([\w.-]+)\b([^<>]*)>/g)) {
    const [, end, name, raw = ""] = m;
    check(name && raw.length <= 65536);
    if (end) {
      check(stack.pop() === name);
      continue;
    }
    const parent = stack.at(-1);
    if (!parent) check(name === "model");
    if (!raw.endsWith("/")) stack.push(name);
    check(stack.length <= 128);
    const attrs = new Map<string, string>();
    for (const a of raw.matchAll(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      check(a[1] && !/(?:^|:)(?:path|href|src)$/i.test(a[1]));
      attrs.set(a[1], a[2] ?? a[3] ?? "");
    }
    const id = (key: string, min = 1) => {
      const s = attrs.get(key);
      check(s && /^\d+$/.test(s));
      return integer(Number(s), min);
    };
    switch (name) {
      case "model":
        check(
          !parent &&
            /^(?:micron|millimeter|centimeter|inch|foot|meter)$/.test(
              attrs.get("unit") ?? "millimeter",
            ),
        );
        break;
      case "resources":
        check(parent === "model" && !resources);
        resources = true;
        break;
      case "build":
        check(parent === "model" && !items);
        items = true;
        break;
      case "object": {
        const key = id("id");
        check(parent === "resources" && !objects.has(key) && objects.size < 16384);
        owner = { vertices: 0, faces: 0, children: [] };
        objects.set(key, owner);
        break;
      }
      case "mesh":
      case "components":
        check(parent === "object" && owner && !owner.kind);
        owner.kind = name;
        break;
      case "vertices":
      case "triangles":
        check(parent === "mesh");
        break;
      case "vertex":
        check(parent === "vertices" && owner && ++vertices <= TRIANGLES * 3);
        for (const key of ["x", "y", "z"]) numeric(attrs.get(key));
        owner.vertices++;
        break;
      case "triangle":
        check(parent === "triangles" && owner && ++triangles <= TRIANGLES);
        for (const key of ["v1", "v2", "v3"]) check(id(key, 0) < owner.vertices);
        owner.faces++;
        break;
      case "component":
      case "item": {
        const ref = id("objectid");
        const t = attrs.get("transform");
        if (t !== undefined) check(t.trim().split(/\s+/).map(numeric).length === 12);
        check(++refs <= 32768);
        if (name === "item") {
          check(parent === "build");
          build.push(ref);
        } else {
          check(parent === "components" && owner);
          owner.children.push(ref);
        }
        break;
      }
    }
  }
  check(!stack.length && build.length && resources && items);
  const path = new Set<number>();
  const totals = new Map<number, { faces: number; nodes: number; height: number }>();
  function count(key: number): { faces: number; nodes: number; height: number } {
    const cached = totals.get(key);
    if (cached) return cached;
    const obj = objects.get(key);
    check(obj && path.size < 128 && !path.has(key));
    path.add(key);
    let faces = obj.faces,
      nodes = 1,
      height = 1;
    for (const child of obj.children) {
      const sub = count(child);
      faces += sub.faces;
      nodes += sub.nodes;
      height = Math.max(height, 1 + sub.height);
      check(faces <= TRIANGLES && nodes <= 16384 && height <= 128);
    }
    check(faces > 0);
    path.delete(key);
    totals.set(key, { faces, nodes, height });
    return { faces, nodes, height };
  }
  for (const key of objects.keys()) count(key);
  let expanded = 0,
    nodes = 0;
  for (const key of build) {
    const entry = count(key);
    expanded += entry.faces;
    nodes += entry.nodes;
    check(expanded <= TRIANGLES && nodes <= 16384);
  }
}

function inspectPackage(b: Buffer) {
  const end = b.lastIndexOf(Buffer.from("504b0506", "hex"));
  const u16 = (p: number) => b.readUInt16LE(p);
  const u32 = (p: number) => b.readUInt32LE(p);
  check(end >= 0 && end + 22 + u16(end + 20) === b.length && u32(end + 4) === 0);
  const count = u16(end + 10),
    directory = u32(end + 16);
  check(count > 0 && count <= 5000 && count === u16(end + 8) && directory + u32(end + 12) === end);
  let p = directory,
    total = 0;
  const names = new Set<string>();
  const entries: {
    name: string;
    start: number;
    stop: number;
    local: number;
    next: number;
    size: number;
    crc: number;
    method: number;
  }[] = [];
  function extra(start: number, length: number) {
    let i = start;
    while (i < start + length) {
      check(u16(i) !== 1 && u16(i) !== 0x7075);
      i += 4 + u16(i + 2);
    }
    check(i === start + length);
  }
  for (let i = 0; i < count; i++) {
    check(p + 46 <= end && u32(p) === 0x02014b50);
    const flags = u16(p + 8),
      method = u16(p + 10),
      crc = u32(p + 16),
      packed = u32(p + 20),
      size = u32(p + 24),
      length = u16(p + 28),
      local = u32(p + 42);
    const kind = (u32(p + 38) >>> 16) & 0xf000;
    check(
      (kind === 0 || kind === 0x8000 || kind === 0x4000) &&
        u16(p + 34) === 0 &&
        (flags & ~0x80e) === 0 &&
        (method === 0 || method === 8),
    );
    total += size;
    check(size <= MAX && total <= MAX * 4 && size <= 100 * packed && length > 0 && length <= 1024);
    check(
      local + 30 <= directory &&
        u32(local) === 0x04034b50 &&
        u16(local + 6) === flags &&
        u16(local + 8) === method &&
        u16(local + 26) === length,
    );
    const filename = b.subarray(p + 46, p + 46 + length);
    check(filename.equals(b.subarray(local + 30, local + 30 + length)));
    const name = text(filename);
    check(Buffer.from(name).equals(filename));
    check(kind !== 0x4000 || name.endsWith("/"));
    const key = name.replace(/\/$/, "").normalize("NFKC").toLowerCase();
    safePath(key);
    check(!names.has(key) && !/\.(?:exe|dll|js|html?|svg|bat|cmd|ps1|zip|3mf|jar)$/i.test(key));
    check(!name.endsWith("/") || size === 0);
    names.add(key);
    const start = local + 30 + length + u16(local + 28),
      stop = start + packed;
    check(stop <= directory);
    extra(local + 30 + length, u16(local + 28));
    extra(p + 46 + length, u16(p + 30));
    let next = stop;
    if (flags & 8) {
      check(
        (!u32(local + 14) || u32(local + 14) === crc) &&
          (!u32(local + 18) || u32(local + 18) === packed) &&
          (!u32(local + 22) || u32(local + 22) === size),
      );
      if (u32(next) === 0x08074b50) next += 4;
      check(u32(next) === crc && u32(next + 4) === packed && u32(next + 8) === size);
      next += 12;
    } else check(u32(local + 14) === crc && u32(local + 18) === packed && u32(local + 22) === size);
    entries.push({ name, start, stop, local, next, size, crc, method });
    p += 46 + length + u16(p + 30) + u16(p + 32);
  }
  check(p === end);
  let cursor = 0,
    model = false,
    types = false,
    root = false;
  for (const entry of entries.sort((a, b) => a.local - b.local)) {
    const { local, start, stop, next, method, size, crc, name } = entry;
    check(local === cursor);
    cursor = next;
    const payload = b.subarray(start, stop);
    const data =
      method === 0 ? payload : inflateRawSync(payload, { maxOutputLength: Math.max(1, size) });
    check(data.length === size && crc32(data) === crc && !executable(data));
    if (!/\.(?:xml|rels|model)$/i.test(name)) continue;
    const xml = xmlSource(data);
    if (name === "3D/3dmodel.model") {
      inspectMesh(xml);
      model = true;
    }
    if (name === "[Content_Types].xml") {
      check(
        /<Types\b/.test(xml) &&
          /application\/vnd\.ms-package\.3dmanufacturing-3dmodel\+xml/i.test(xml),
      );
      types = true;
    }
    if (/\.rels$/i.test(name)) {
      check(/<Relationships\b/.test(xml));
      for (const m of xml.matchAll(/\bTarget\s*=\s*["']([^"']*)["']/gi)) {
        const path = (m[1] ?? "").replace(/^\//, "");
        check(!path.includes("&"));
        safePath(path);
        if (name === "_rels/.rels" && path === "3D/3dmodel.model") root = true;
      }
    }
  }
  check(cursor === directory && model && types && root);
}

function executable(b: Buffer) {
  return /^(?:4d5a|7f454c46|cafebabe|feedfac[ef]|c[ef]faedfe|2321)/.test(
    b.subarray(0, 4).toString("hex"),
  );
}

export function inspectModel(ext: string, bytes: Uint8Array): void {
  if (bytes.byteLength > MAX) throw new DocError("SIZE_EXCEEDED", 413);
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  check(b.length && !executable(b));
  try {
    switch (ext.toLowerCase().replace(/^\./, "")) {
      case "glb":
        gltf(b, true);
        break;
      case "gltf":
        gltf(b, false);
        break;
      case "stl":
        stl(b);
        break;
      case "obj":
        wavefront(b, false);
        break;
      case "mtl":
        wavefront(b, true);
        break;
      case "3mf":
        inspectPackage(b);
        break;
      default:
        check(false);
    }
  } catch (error) {
    if (error instanceof DocError) throw error;
    throw new DocError("MAGIC_MISMATCH", 415);
  }
}
