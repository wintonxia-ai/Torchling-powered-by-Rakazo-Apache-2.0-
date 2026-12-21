// The viewer reads static, embedded glTF 2.0 triangle meshes only. No URI resolution.
export const MAX_GLB_BYTES = 32 * 1024 * 1024;
const MAX_JSON_BYTES = 4 * 1024 * 1024;
// Bound post-instancing memory separately from the transport size.
const MAX_TRIANGLES = 400_000;
export const FLOATS_PER_VERTEX = 12;
export type Vec3 = [number, number, number];
export type GlbModel = {
  vertices: Float32Array;
  nodes: number;
  materials: number;
  triangles: number;
  center: Vec3;
  size: Vec3;
};

type ObjectData = Record<string, unknown>;
function check(ok: unknown): asserts ok {
  if (!ok) throw Error("GLB 结构无效或超出预览范围");
}
function object(value: unknown): ObjectData {
  check(value && typeof value === "object" && !Array.isArray(value));
  return value as ObjectData;
}
function list(value: unknown): unknown[] {
  check(Array.isArray(value) && value.length <= 65536);
  return value;
}
function integer(n: unknown) {
  check(typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 0xffffffff);
  return n;
}
function vector(v: unknown, length: number) {
  const data = list(v);
  check(data.length === length && data.every((n) => typeof n === "number" && Number.isFinite(n)));
  return data as number[];
}
function triple(v: unknown): Vec3 {
  return vector(v, 3) as Vec3;
}
const zero: Vec3 = [0, 0, 0];
const unit: Vec3 = [1, 1, 1];
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function local(node: ObjectData) {
  if (node.matrix !== undefined) {
    const m = vector(node.matrix, 16);
    check(
      node.translation === undefined && node.rotation === undefined && node.scale === undefined,
    );
    check(m[3] === 0 && m[7] === 0 && m[11] === 0 && m[15] === 1);
    return m;
  }
  const [tx, ty, tz] = triple(node.translation ?? zero);
  const [a, b, c] = triple(node.scale ?? unit);
  const [x, y, z, w] = vector(node.rotation ?? [0, 0, 0, 1], 4) as [number, number, number, number];
  check(Math.abs(Math.hypot(x, y, z, w) - 1) < 0.001);
  return [
    (1 - 2 * y * y - 2 * z * z) * a,
    2 * (x * y + w * z) * a,
    2 * (x * z - w * y) * a,
    0,
    2 * (x * y - w * z) * b,
    (1 - 2 * x * x - 2 * z * z) * b,
    2 * (y * z + w * x) * b,
    0,
    2 * (x * z + w * y) * c,
    2 * (y * z - w * x) * c,
    (1 - 2 * x * x - 2 * y * y) * c,
    0,
    tx,
    ty,
    tz,
    1,
  ];
}
function compose(parent: number[], child: number[]) {
  return child.map((_, i) => {
    let n = 0;
    for (let k = 0; k < 4; k++)
      n += (parent[k * 4 + (i % 4)] as number) * (child[i - (i % 4) + k] as number);
    check(Number.isFinite(n));
    return n;
  });
}
function cross([x, y, z]: Vec3, [a, b, c]: Vec3): Vec3 {
  return [y * c - z * b, z * a - x * c, x * b - y * a];
}
function minus([x, y, z]: Vec3, [a, b, c]: Vec3): Vec3 {
  return [x - a, y - b, z - c];
}
function normalize([x, y, z]: Vec3): Vec3 {
  const d = Math.hypot(x, y, z);
  check(Number.isFinite(d));
  return d ? [x / d, y / d, z / d] : [0, 1, 0];
}
function transform(m: number[], [x, y, z]: Vec3): Vec3 {
  const a = (i: number) =>
    x * (m[i] as number) +
    y * (m[i + 4] as number) +
    z * (m[i + 8] as number) +
    (m[i + 12] as number);
  const p: Vec3 = [a(0), a(1), a(2)];
  check(p.every((n) => Math.abs(n) <= 1e12));
  return p;
}
// Inverse transpose up to scale, preserving the sign for reflected nodes.
function normalTransform(m: number[]) {
  const a = triple(m.slice(0, 3)),
    b = triple(m.slice(4, 7)),
    c = triple(m.slice(8, 11));
  const u = cross(b, c),
    v = cross(c, a),
    w = cross(a, b);
  const det = a[0] * u[0] + a[1] * u[1] + a[2] * u[2];
  const sign = Math.sign(det);
  const matrix = [...u, 0, ...v, 0, ...w, 0, ...zero, 1].map((n) => n * sign);
  return ([x, y, z]: Vec3) => normalize(transform(matrix, [x, y, z]));
}

function container(buffer: ArrayBuffer) {
  check(buffer.byteLength >= 28 && buffer.byteLength <= MAX_GLB_BYTES);
  const data = new DataView(buffer);
  const word = (i: number) => data.getUint32(i, true);
  check(word(0) === 0x46546c67 && word(4) === 2 && word(8) === buffer.byteLength);
  const length = word(12),
    end = 20 + length;
  check(
    length > 0 &&
      length <= MAX_JSON_BYTES &&
      length % 4 === 0 &&
      end + 8 <= buffer.byteLength &&
      word(16) === 0x4e4f534a,
  );
  const binLength = word(end);
  check(
    word(end + 4) === 0x004e4942 &&
      binLength % 4 === 0 &&
      end + 8 + binLength === buffer.byteLength,
  );
  const json = new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(buffer, 20, length));
  const doc = object(JSON.parse(json));
  check(object(doc.asset).version === "2.0");
  check(
    list(doc.extensionsRequired ?? []).every((ext) => ext === "KHR_materials_emissive_strength"),
  );
  const buffers = list(doc.buffers),
    embedded = object(buffers[0]);
  const bytes = integer(embedded.byteLength);
  check(
    buffers.length === 1 &&
      embedded.uri === undefined &&
      bytes > 0 &&
      bytes <= binLength &&
      binLength - bytes < 4,
  );
  return { doc, bin: new DataView(buffer, end + 8, bytes) };
}

function reader(doc: ObjectData, bin: DataView) {
  const views = list(doc.bufferViews),
    accessors = list(doc.accessors);
  return (id: unknown, indices = false) => {
    const acc = object(accessors[integer(id)]);
    const view = object(views[integer(acc.bufferView)]);
    const type = integer(acc.componentType);
    check(acc.sparse === undefined && !acc.normalized && view.buffer === 0);
    check(
      indices
        ? acc.type === "SCALAR" && [5121, 5123, 5125].includes(type)
        : acc.type === "VEC3" && type === 5126,
    );
    const bytes = type === 5121 ? 1 : type === 5123 ? 2 : 4;
    const width = indices ? bytes : 12;
    const start = integer(view.byteOffset ?? 0),
      length = integer(view.byteLength),
      offset = integer(acc.byteOffset ?? 0);
    const stride = integer(view.byteStride ?? width),
      count = integer(acc.count);
    check(
      count > 0 && start + length <= bin.byteLength && start % bytes === 0 && offset % bytes === 0,
    );
    check(
      view.byteStride === undefined ||
        (!indices && stride >= width && stride <= 252 && stride % 4 === 0),
    );
    check(offset + (count - 1) * stride + width <= length);
    const base = start + offset;
    return {
      count,
      index(i: number) {
        const pos = base + i * stride;
        return bytes === 1
          ? bin.getUint8(pos)
          : bytes === 2
            ? bin.getUint16(pos, true)
            : bin.getUint32(pos, true);
      },
      vec(i: number): Vec3 {
        check(i < count);
        const pos = base + i * stride;
        return [
          bin.getFloat32(pos, true),
          bin.getFloat32(pos + 4, true),
          bin.getFloat32(pos + 8, true),
        ];
      },
    };
  };
}

function material(data: ObjectData) {
  const pbr = object(data.pbrMetallicRoughness ?? {});
  const color = vector(pbr.baseColorFactor ?? [1, 1, 1, 1], 4);
  const emissive = triple(data.emissiveFactor ?? zero);
  const ext = object(object(data.extensions ?? {}).KHR_materials_emissive_strength ?? {});
  const strength = ext.emissiveStrength ?? 1;
  check(
    [...color, ...emissive].every((n) => n >= 0 && n <= 1) &&
      typeof strength === "number" &&
      strength >= 0 &&
      strength <= 1e6,
  );
  return [...color.slice(0, 3), ...emissive.map((n) => n * strength)];
}

export function parseGlb(buffer: ArrayBuffer): GlbModel {
  const { doc, bin } = container(buffer);
  const read = reader(doc, bin);
  const nodes = list(doc.nodes),
    meshes = list(doc.meshes),
    materials = list(doc.materials ?? []);
  const scene = object(list(doc.scenes)[integer(doc.scene ?? 0)]);
  const visited = new Set<number>();
  let triangles = 0;
  const jobs: ((vertices: Float32Array) => void)[] = [];
  const min: Vec3 = [Infinity, Infinity, Infinity],
    max: Vec3 = [-Infinity, -Infinity, -Infinity];

  function visit(id: unknown, parent: number[], depth: number) {
    const key = integer(id);
    check(depth <= 128 && !visited.has(key) && visited.size < 16384);
    visited.add(key);
    const node = object(nodes[key]),
      world = compose(parent, local(node));
    check(node.skin === undefined);
    for (const child of list(node.children ?? [])) visit(child, world, depth + 1);
    if (node.mesh === undefined) return;
    const mesh = object(meshes[integer(node.mesh)]);
    const normal = normalTransform(world);
    for (const entry of list(mesh.primitives)) {
      const primitive = object(entry),
        attributes = object(primitive.attributes);
      check(jobs.length < 16384 && (primitive.mode ?? 4) === 4 && primitive.targets === undefined);
      const positions = read(attributes.POSITION);
      const normals = attributes.NORMAL === undefined ? null : read(attributes.NORMAL);
      const indices = primitive.indices === undefined ? null : read(primitive.indices, true);
      const count = indices?.count ?? positions.count;
      check((!normals || normals.count === positions.count) && count % 3 === 0);
      const start = triangles * 3 * FLOATS_PER_VERTEX;
      triangles += count / 3;
      check(triangles <= MAX_TRIANGLES);
      const colors = material(
        primitive.material === undefined ? {} : object(materials[integer(primitive.material)]),
      );
      jobs.push((vertices) => {
        let cursor = start;
        const position = (i: number) => transform(world, positions.vec(i));
        function write(i: number, p: Vec3, face: Vec3) {
          const n = normals ? normal(normals.vec(i)) : face;
          for (const axis of [0, 1, 2] as const) {
            min[axis] = Math.min(min[axis], p[axis]);
            max[axis] = Math.max(max[axis], p[axis]);
          }
          vertices.set(p, cursor);
          vertices.set(n, cursor + 3);
          vertices.set(colors, cursor + 6);
          cursor += FLOATS_PER_VERTEX;
        }
        for (let i = 0; i < count; i += 3) {
          const a = indices?.index(i) ?? i,
            b = indices?.index(i + 1) ?? i + 1,
            c = indices?.index(i + 2) ?? i + 2;
          const p = position(a),
            q = position(b),
            r = position(c);
          const face = normals ? zero : normalize(cross(minus(q, p), minus(r, p)));
          write(a, p, face);
          write(b, q, face);
          write(c, r, face);
        }
      });
    }
  }
  for (const root of list(scene.nodes)) visit(root, identity, 0);
  check(triangles > 0);
  const vertices = new Float32Array(triangles * 3 * FLOATS_PER_VERTEX);
  for (const job of jobs) job(vertices);
  const size = minus(max, min);
  check(Math.max(...size) > 1e-9);
  const center: Vec3 = [min[0] + size[0] / 2, min[1] + size[1] / 2, min[2] + size[2] / 2];
  return { vertices, center, size, triangles, nodes: visited.size, materials: materials.length };
}
