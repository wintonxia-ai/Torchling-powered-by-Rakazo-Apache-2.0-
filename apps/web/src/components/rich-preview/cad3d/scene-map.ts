import type { ModelScene, Vec3 } from "../model/scene";
import { MAX_TRIANGLES, SceneBuilder } from "../model/scene";

export type MeshChunk = {
  name: string;
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
  normals?: ArrayLike<number>;
  color?: readonly number[];
};

export type MeshDocument = {
  unit?: string;
  warnings?: string[];
  meshes: MeshChunk[];
};

function finite(n: number) {
  return Number.isFinite(n) && Math.abs(n) <= 1e12;
}

function vertexCount(positions: ArrayLike<number>) {
  if (positions.length % 3) throw Error("网格顶点数据无效");
  return positions.length / 3;
}

export function countTriangles(meshes: readonly MeshChunk[]) {
  let triangles = 0;
  for (const mesh of meshes) {
    if (mesh.indices.length % 3) throw Error("网格索引不是三角形");
    triangles += mesh.indices.length / 3;
  }
  if (triangles > MAX_TRIANGLES) throw Error("三角网格超过 40 万");
  return triangles;
}

export function mapMeshes(doc: MeshDocument): ModelScene {
  countTriangles(doc.meshes);
  const builder = new SceneBuilder();
  const root = builder.node("root");
  let materials = 0;
  for (const mesh of doc.meshes) {
    const verts = vertexCount(mesh.positions);
    if (!mesh.indices.length) continue;
    for (let i = 0; i < mesh.indices.length; i++) {
      const idx = mesh.indices[i]!;
      if (!Number.isInteger(idx) || idx < 0 || idx >= verts) throw Error("网格索引越界");
    }
    const node = builder.node(mesh.name.slice(0, 160) || "mesh", root);
    const colors =
      mesh.color && mesh.color.length >= 3 ? [...mesh.color.slice(0, 3), 0, 0, 0] : undefined;
    if (colors) materials++;
    builder.mesh(node, {
      count: mesh.indices.length,
      point: (i) => {
        const v = mesh.indices[i]! * 3;
        const p: Vec3 = [mesh.positions[v]!, mesh.positions[v + 1]!, mesh.positions[v + 2]!];
        if (!p.every(finite)) throw Error("网格坐标超出范围");
        return p;
      },
      normal: mesh.normals
        ? (i) => {
            const v = mesh.indices[i]! * 3;
            const n: Vec3 = [
              mesh.normals![v] ?? 0,
              mesh.normals![v + 1] ?? 0,
              mesh.normals![v + 2] ?? 1,
            ];
            return n.every(finite) ? n : [0, 0, 1];
          }
        : undefined,
      colors,
    });
  }
  for (const warning of doc.warnings ?? []) builder.warnings.add(warning);
  return builder.build(doc.unit || "模型单位", materials);
}

export function inspectStepHeader(bytes: Uint8Array, kind: "step" | "iges") {
  if (!bytes.length || bytes.length > MAX_DXF_COMPAT) throw Error("模型为空或超过 15 MiB");
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 8192)));
  if (kind === "step") {
    if (!head.includes("ISO-10303-21")) throw Error("不是有效的 STEP 文件");
    if (!/HEADER;/i.test(head) || !/FILE_SCHEMA/i.test(head))
      throw Error("STEP 缺少 HEADER 或 FILE_SCHEMA");
    if (/FILE_SCHEMA\s*\(\s*\(\s*'IFC/i.test(head)) throw Error("IFC 文件请走 BIM 预览");
    const full = bytes.length <= 64 * 1024 ? new TextDecoder("latin1").decode(bytes) : head;
    if (bytes.length <= 256 * 1024) {
      const text = new TextDecoder("latin1").decode(bytes);
      if (!/DATA;/i.test(text) || !/END-ISO-10303-21;/i.test(text))
        throw Error("STEP 缺少 DATA 或结束段");
    } else if (!/DATA;/i.test(full) && bytes.length < 8192) throw Error("STEP 缺少 DATA 段");
  } else {
    if (bytes.length < 80) throw Error("不是有效的 IGES 文件");
    const rec = new TextDecoder("latin1").decode(bytes.subarray(72, 80));
    if (!/^[SGDT]\s*\d+/.test(rec) && bytes[72] !== 0x53 && bytes[72] !== 0x47) {
      const line = new TextDecoder("latin1").decode(bytes.subarray(0, 80));
      if (line[72] !== "S" && line[72] !== "G") throw Error("IGES 记录顺序无效");
    }
  }
}

const MAX_DXF_COMPAT = 15 * 1024 * 1024;
