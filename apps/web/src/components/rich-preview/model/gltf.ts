import type { ModelScene, Vec3 } from "./scene";
import {
  check,
  cross,
  decode,
  MAX_BYTES,
  MAX_JSON,
  normalize,
  SceneBuilder,
  safePath,
  transform,
  zero,
} from "./scene";

type ObjectData = Record<string, unknown>;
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

const unit: Vec3 = [1, 1, 1];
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
  check(buffer.byteLength >= 24 && buffer.byteLength <= MAX_BYTES);
  const data = new DataView(buffer);
  const word = (i: number) => data.getUint32(i, true);
  check(word(0) === 0x46546c67 && word(4) === 2 && word(8) === buffer.byteLength);
  const length = word(12),
    end = 20 + length;
  check(
    length > 0 &&
      length <= MAX_JSON &&
      length % 4 === 0 &&
      end <= buffer.byteLength &&
      word(16) === 0x4e4f534a,
  );
  const doc = documentData(new Uint8Array(buffer, 20, length));
  if (end === buffer.byteLength) return { doc, bin: undefined };
  check(end + 8 < buffer.byteLength);
  const binLength = word(end);
  check(
    word(end + 4) === 0x004e4942 &&
      binLength % 4 === 0 &&
      end + 8 + binLength === buffer.byteLength,
  );

  return {
    doc,
    bin: new Uint8Array(buffer, end + 8, binLength),
  };
}

function documentData(bytes: Uint8Array) {
  const doc = object(JSON.parse(decode(bytes, MAX_JSON)));
  check(object(doc.asset).version === "2.0");
  check(
    list(doc.extensionsRequired ?? []).every((ext) => ext === "KHR_materials_emissive_strength"),
  );
  for (const image of list(doc.images ?? [])) {
    const { uri } = object(image);
    if (uri === undefined) continue;
    check(typeof uri === "string");
    if (!/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(uri)) safePath(uri);
  }
  return doc;
}

export type Resources = ReadonlyMap<string, Uint8Array>;
function buffers(doc: ObjectData, bin?: Uint8Array, resources?: Resources) {
  let total = 0;
  const data = list(doc.buffers).map((value, i) => {
    const entry = object(value);
    const size = integer(entry.byteLength);
    total += size;
    check(size > 0 && total <= MAX_BYTES);
    if (bin && i === 0) {
      check(entry.uri === undefined && size <= bin.length && bin.length - size < 4);
      return new DataView(bin.buffer, bin.byteOffset, size);
    }
    check(typeof entry.uri === "string");
    const prefix = /^data:application\/(?:octet-stream|gltf-buffer);base64,/i.exec(entry.uri);
    let bytes: Uint8Array;
    if (prefix) {
      const body = entry.uri.slice(prefix[0].length);
      check(body.length % 4 === 0 && /^[a-z0-9+/]+={0,2}$/i.test(body));
      bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
    } else {
      const companion = resources?.get(safePath(entry.uri));
      check(companion, "缺少已授权的 glTF 缓冲文件");
      bytes = companion;
    }
    check(bytes.length === size);
    return new DataView(bytes.buffer, bytes.byteOffset, size);
  });
  return data;
}
function reader(doc: ObjectData, bins: DataView[]) {
  const views = list(doc.bufferViews),
    accessors = list(doc.accessors);
  return (id: unknown, indices = false) => {
    const acc = object(accessors[integer(id)]);
    const view = object(views[integer(acc.bufferView)]);
    const type = integer(acc.componentType);
    const bin = bins[integer(view.buffer)];
    check(acc.sparse === undefined && !acc.normalized && bin);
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

function sceneData(doc: ObjectData, bins: DataView[]): ModelScene {
  const read = reader(doc, bins);
  const build = new SceneBuilder();
  if (list(doc.images ?? []).length) build.warnings.add("未加载纹理，仅显示基础材质");
  const nodes = list(doc.nodes),
    meshes = list(doc.meshes),
    materials = list(doc.materials ?? []);
  const scene = object(list(doc.scenes)[integer(doc.scene ?? 0)]);
  const visited = new Set<number>();
  function visit(id: unknown, parent: number | null, depth: number) {
    const key = integer(id);
    check(depth <= 128 && !visited.has(key));
    visited.add(key);
    const node = object(nodes[key]);
    check(node.skin === undefined);
    const part = build.node(
      typeof node.name === "string" ? node.name : `节点 ${key + 1}`,
      parent,
      local(node),
    );
    if (node.mesh !== undefined) {
      const mesh = object(meshes[integer(node.mesh)]);
      const normal = normalTransform(build.world(part));
      for (const entry of list(mesh.primitives)) {
        const primitive = object(entry),
          attributes = object(primitive.attributes);
        check((primitive.mode ?? 4) === 4 && primitive.targets === undefined);
        const positions = read(attributes.POSITION);
        const normals = attributes.NORMAL === undefined ? null : read(attributes.NORMAL);
        const indices = primitive.indices === undefined ? null : read(primitive.indices, true);
        check(!normals || normals.count === positions.count);
        const index = (i: number) => indices?.index(i) ?? i;
        build.mesh(part, {
          count: indices?.count ?? positions.count,
          point: (i) => positions.vec(index(i)),
          normal: normals ? (i) => normal(normals.vec(index(i))) : undefined,
          colors: material(
            primitive.material === undefined ? {} : object(materials[integer(primitive.material)]),
          ),
        });
      }
    }
    for (const child of list(node.children ?? [])) visit(child, part, depth + 1);
  }
  for (const root of list(scene.nodes)) visit(root, null, 0);
  return build.build("m", materials.length);
}

export function parseGlb(buffer: ArrayBuffer, resources?: Resources): ModelScene {
  const { doc, bin } = container(buffer);
  return sceneData(doc, buffers(doc, bin, resources));
}
export function parseGltf(bytes: Uint8Array, resources?: Resources): ModelScene {
  const doc = documentData(bytes);
  return sceneData(doc, buffers(doc, undefined, resources));
}
