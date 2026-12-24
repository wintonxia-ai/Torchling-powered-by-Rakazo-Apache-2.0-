export const MAX_BYTES = 32 * 1024 * 1024;
export const MAX_JSON = 4 * 1024 * 1024;
export const MAX_TRIANGLES = 400_000;
export const FLOATS_PER_VERTEX = 12;
export type Vec3 = [number, number, number];
export type Bounds = { min: Vec3; max: Vec3; center: Vec3; size: Vec3 };
export type SceneNode = {
  name: string;
  parent: number | null;
  local: number[];
  world: number[];
  bounds?: Bounds;
};
export type Part = Bounds & { node: number; first: number; count: number };
export type ModelScene = Bounds & {
  vertices: Float32Array;
  // Keep CPU geometry in source precision for measurements, including translated assemblies.
  positions: Float64Array;
  hierarchy: SceneNode[];
  parts: Part[];
  nodes: number;
  triangles: number;
  materials: number;
  unit: string;
  warnings: string[];
};

export function check(ok: unknown, message = "模型结构无效或超出预览范围"): asserts ok {
  if (!ok) throw Error(message);
}
export function decode(bytes: Uint8Array, limit = MAX_BYTES) {
  check(bytes.length && bytes.length <= limit && !bytes.includes(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}
export function numberValue(token?: string) {
  check(token && token.length <= 64 && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(token));
  const n = Number(token);
  check(Math.abs(n) <= 1e12);
  return n;
}
export function safePath(name: string) {
  check(name && name.length <= 512 && !/[\\:?#%<>"|\p{Cc}]/u.test(name));
  check(!/(?:^|\s)(?:\/|\.\.?\/)/.test(name.normalize("NFKC")));
  check(name.split("/").every((s) => s.trim() === s && s && s !== ".." && s !== "."));
  return name;
}
export function* lines(bytes: Uint8Array) {
  const source = decode(bytes);
  let start = 0;
  for (let i = 0; i <= source.length; i++) {
    if (i !== source.length && source[i] !== "\n" && source[i] !== "\r") continue;
    check(i - start <= 65536);
    const line = source.slice(start, i).trim();
    if (line) yield line;
    start = i + 1;
  }
}
export const zero: Vec3 = [0, 0, 0];
export const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export function compose(parent: number[], child: number[]) {
  return child.map((_, i) => {
    let n = 0;
    for (let k = 0; k < 4; k++)
      n += (parent[k * 4 + (i % 4)] as number) * (child[i - (i % 4) + k] as number);
    check(Number.isFinite(n));
    return n;
  });
}
export function cross([x, y, z]: Vec3, [a, b, c]: Vec3): Vec3 {
  return [y * c - z * b, z * a - x * c, x * b - y * a];
}
export function minus([x, y, z]: Vec3, [a, b, c]: Vec3): Vec3 {
  return [x - a, y - b, z - c];
}
export function normalize([x, y, z]: Vec3): Vec3 {
  const d = Math.hypot(x, y, z);
  check(Number.isFinite(d));
  return d ? [x / d, y / d, z / d] : [0, 1, 0];
}
export function transform(m: number[], [x, y, z]: Vec3): Vec3 {
  const a = (i: number) =>
    x * (m[i] as number) +
    y * (m[i + 4] as number) +
    z * (m[i + 8] as number) +
    (m[i + 12] as number);
  const p: Vec3 = [a(0), a(1), a(2)];
  check(p.every((n) => Math.abs(n) <= 1e12));
  return p;
}

function bounds(): Bounds {
  return {
    min: [Infinity, Infinity, Infinity],
    max: [-Infinity, -Infinity, -Infinity],
    center: [0, 0, 0],
    size: [0, 0, 0],
  };
}
function extend(box: Bounds, p: Vec3) {
  for (const axis of [0, 1, 2] as const) {
    box.min[axis] = Math.min(box.min[axis], p[axis]);
    box.max[axis] = Math.max(box.max[axis], p[axis]);
  }
}
function finish(box: Bounds) {
  box.size = minus(box.max, box.min);
  box.center = box.min.map((n, i) => n + (box.size[i] as number) / 2) as Vec3;
}

const neutral = [0.48, 0.57, 0.67, 0, 0, 0];
type Primitive = {
  count: number;
  point: (index: number) => Vec3;
  normal?: (index: number) => Vec3;
  colors?: number[];
};

// Validate all instance counts before reserving the interleaved GPU buffer.
export class SceneBuilder {
  private hierarchy: SceneNode[] = [];
  private jobs: { node: number; mesh: Primitive }[] = [];
  private count = 0;
  readonly warnings = new Set<string>();
  node(name: string, parent: number | null = null, local = identity) {
    check(this.hierarchy.length < 16384);
    const world =
      parent === null ? local : compose((this.hierarchy[parent] as SceneNode).world, local);
    return this.hierarchy.push({ name: name.slice(0, 160), parent, local, world }) - 1;
  }
  world(id: number) {
    return (this.hierarchy[id] as SceneNode).world;
  }
  mesh(node: number, mesh: Primitive) {
    this.count += mesh.count;
    check(
      this.jobs.length < 16384 &&
        mesh.count > 0 &&
        mesh.count % 3 === 0 &&
        this.count <= MAX_TRIANGLES * 3,
    );
    this.jobs.push({ node, mesh });
  }
  build(unit = "模型单位", materials = 0): ModelScene {
    const hierarchy = this.hierarchy;
    const parts: Part[] = [];
    const vertices = new Float32Array(this.count * FLOATS_PER_VERTEX);
    const positions = new Float64Array(this.count * 3);
    const box = bounds();
    let cursor = 0;
    for (const { node, mesh } of this.jobs) {
      const owner = hierarchy[node] as SceneNode;
      let part = parts.at(-1);
      if (part?.node !== node) {
        part = { ...bounds(), node, first: cursor, count: 0 };
        parts.push(part);
      }
      part.count += mesh.count;
      const point = (i: number) => transform(owner.world, mesh.point(i));
      const write = (p: Vec3, i: number, face: Vec3) => {
        const index = cursor * FLOATS_PER_VERTEX;
        positions.set(p, cursor * 3);
        vertices.set(p, index);
        vertices.set(mesh.normal?.(i) ?? face, index + 3);
        vertices.set(mesh.colors ?? neutral, index + 6);
        extend(part, p);
        cursor++;
      };
      for (let i = 0; i < mesh.count; i += 3) {
        const a = point(i),
          b = point(i + 1),
          c = point(i + 2);
        const face = mesh.normal ? zero : normalize(cross(minus(b, a), minus(c, a)));
        write(a, i, face);
        write(b, i + 1, face);
        write(c, i + 2, face);
      }
    }
    for (const part of parts) {
      finish(part);
      const owner = hierarchy[part.node] as SceneNode;
      owner.bounds ??= bounds();
      const target = owner.bounds;
      extend(target, part.min);
      extend(target, part.max);
    }
    for (let i = hierarchy.length - 1; i >= 0; i--) {
      const { parent, bounds: child } = hierarchy[i] as SceneNode;
      if (!child) continue;
      finish(child);
      let target = box;
      if (parent !== null) {
        const ancestor = hierarchy[parent] as SceneNode;
        ancestor.bounds ??= bounds();
        target = ancestor.bounds;
      }
      extend(target, child.min);
      extend(target, child.max);
    }
    finish(box);
    check(cursor > 0 && Math.max(...box.size) > 1e-9, "模型没有可显示的三角网格");
    return {
      ...box,
      vertices,
      positions,
      hierarchy,
      parts,
      nodes: hierarchy.length,
      triangles: cursor / 3,
      materials,
      unit,
      warnings: [...this.warnings],
    };
  }
}
