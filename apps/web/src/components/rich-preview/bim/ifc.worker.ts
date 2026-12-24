import type { MeshChunk } from "../cad3d/scene-map";
import { mapMeshes } from "../cad3d/scene-map";
import type { ModelScene } from "../model/scene";

export const MAX_IFC_BYTES = 15 * 1024 * 1024;
const MAX_PROPS = 64;
const MAX_PRODUCTS = 20_000;

export type IfcMeta = {
  schema: string;
  unit: string | null;
  products: { globalId: string | null; category: string; storey: string | null }[];
};

export type IfcJob = {
  file: ArrayBuffer;
  ifcJs?: ArrayBuffer;
  ifcWasm?: ArrayBuffer;
};

export type IfcReply =
  | { scene: ModelScene; meta: IfcMeta }
  | { degrade: true; reason: string; meta?: IfcMeta }
  | { error: string };

function fail(message: string): never {
  throw Error(message);
}

export function inspectIfcHeader(bytes: Uint8Array): IfcMeta {
  if (!bytes.length || bytes.length > MAX_IFC_BYTES) fail("IFC 为空或超过 15 MiB");
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) fail("不支持 IFCZIP");
  const text = new TextDecoder("utf-8", { fatal: false }).decode(
    bytes.subarray(0, Math.min(bytes.length, 256 * 1024)),
  );
  if (!text.includes("ISO-10303-21")) fail("不是有效的 IFC 文件");
  if (/IFCZIP|FILE_NAME\([^)]*https?:/i.test(text)) fail("IFC 含有外部引用");
  const schema = /FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/i.exec(text)?.[1]?.toUpperCase() ?? "";
  if (!schema) fail("IFC 缺少 FILE_SCHEMA");
  if (!/^IFC2X3/.test(schema) && !/^IFC4/.test(schema)) fail("仅支持 IFC2X3 与 IFC4");
  if (/IFC4X3/.test(schema) && !/^IFC4/.test(schema)) fail("仅支持 IFC2X3 与 IFC4");
  const unit = /SIUNIT\s*\([^)]*\.MILLI\.\s*,\s*\.METRE\./i.test(text)
    ? "mm"
    : /SIUNIT\s*\([^)]*\.METRE\./i.test(text)
      ? "m"
      : null;
  const products: IfcMeta["products"] = [];
  const re = /#\d+\s*=\s*(IFC[A-Z0-9]+)\s*\(\s*'([^']*)'/gi;
  for (const match of text.matchAll(re)) {
    if (products.length >= MAX_PRODUCTS) break;
    const category = match[1]!;
    if (
      !/^IFC(WALL|SLAB|BEAM|COLUMN|DOOR|WINDOW|SPACE|BUILDING|STOREY|SITE|PROJECT|MEMBER|PLATE)/.test(
        category,
      )
    ) {
      continue;
    }
    products.push({
      globalId: match[2] && match[2].length <= 64 ? match[2] : null,
      category,
      storey: /STOREY/.test(category) ? match[2] || null : null,
    });
  }
  return { schema, unit, products };
}

type IfcApi = {
  Init: (locate?: (path: string) => string, single?: boolean) => Promise<void>;
  SetWasmPath?: (path: string, absolute?: boolean) => void;
  OpenModel: (data: Uint8Array, settings?: { COORDINATE_TO_ORIGIN?: boolean }) => number;
  GetModelSchema: (id: number) => string;
  StreamAllMeshes: (
    id: number,
    cb: (mesh: {
      expressID: number;
      geometries: {
        size: () => number;
        get: (i: number) => { geometryExpressID: number; flatTransformation: number[] };
      };
    }) => void,
  ) => void;
  GetGeometry: (
    id: number,
    geom: number,
  ) => {
    GetVertexData: () => number;
    GetVertexDataSize: () => number;
    GetIndexData: () => number;
    GetIndexDataSize: () => number;
    delete?: () => void;
  };
  GetVertexArray: (ptr: number, size: number) => Float32Array;
  GetIndexArray: (ptr: number, size: number) => Uint32Array;
  GetLine: (
    id: number,
    express: number,
    flatten?: boolean,
  ) => { GlobalId?: { value?: string }; type?: number; Name?: { value?: string } };
  CloseModel: (id: number) => void;
};

// No upstream JS execution or URL loading. Only a reviewed, statically linked
// offline factory may be supplied by the worker entry in a future distribution.
type OfflineIfc = (options: { wasmBinary: ArrayBuffer }) => Promise<IfcApi>;

function apply(m: number[], x: number, y: number, z: number) {
  return [
    x * (m[0] ?? 1) + y * (m[4] ?? 0) + z * (m[8] ?? 0) + (m[12] ?? 0),
    x * (m[1] ?? 0) + y * (m[5] ?? 1) + z * (m[9] ?? 0) + (m[13] ?? 0),
    x * (m[2] ?? 0) + y * (m[6] ?? 0) + z * (m[10] ?? 1) + (m[14] ?? 0),
  ];
}

export async function parseIfcJob(job: IfcJob, offline?: OfflineIfc): Promise<IfcReply> {
  const bytes = new Uint8Array(job.file);
  const meta = inspectIfcHeader(bytes);
  if (!offline || !job.ifcWasm?.byteLength) {
    return { degrade: true, reason: "本地 IFC 内核未提供，可改用单次云端转换。", meta };
  }
  const api = await offline({ wasmBinary: job.ifcWasm });
  const model = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
  if (model < 0) fail("无法打开此 IFC");
  try {
    const schema = api.GetModelSchema(model).toUpperCase();
    if (!schema.startsWith("IFC2X3") && !schema.startsWith("IFC4")) fail("仅支持 IFC2X3 与 IFC4");
    const meshes: MeshChunk[] = [];
    let props = 0;
    api.StreamAllMeshes(model, (mesh) => {
      if (props++ > MAX_PROPS * MAX_PRODUCTS) fail("IFC 属性超过上限");
      const line = api.GetLine(model, mesh.expressID, false);
      const name = line.GlobalId?.value || line.Name?.value || `e${mesh.expressID}`;
      for (let i = 0; i < mesh.geometries.size(); i++) {
        const placed = mesh.geometries.get(i);
        const geom = api.GetGeometry(model, placed.geometryExpressID);
        const verts = api.GetVertexArray(geom.GetVertexData(), geom.GetVertexDataSize());
        const indices = api.GetIndexArray(geom.GetIndexData(), geom.GetIndexDataSize());
        const positions: number[] = [];
        const normals: number[] = [];
        for (let v = 0; v < verts.length; v += 6) {
          const p = apply(placed.flatTransformation ?? [], verts[v]!, verts[v + 1]!, verts[v + 2]!);
          positions.push(p[0]!, p[1]!, p[2]!);
          normals.push(verts[v + 3] ?? 0, verts[v + 4] ?? 0, verts[v + 5] ?? 1);
        }
        meshes.push({ name, positions, indices: Array.from(indices), normals });
        geom.delete?.();
      }
    });
    const scene = mapMeshes({
      unit: meta.unit || "模型单位",
      meshes,
      warnings: meta.unit ? [] : ["unknown_units"],
    });
    return { scene, meta };
  } finally {
    api.CloseModel(model);
  }
}

function inWorker() {
  return (
    typeof document === "undefined" &&
    typeof self !== "undefined" &&
    typeof self.postMessage === "function"
  );
}

if (inWorker()) {
  self.onmessage = (event: MessageEvent<IfcJob>) => {
    void parseIfcJob(event.data)
      .then((reply) => {
        if ("scene" in reply) {
          self.postMessage(reply, {
            transfer: [reply.scene.vertices.buffer, reply.scene.positions.buffer],
          });
        } else self.postMessage(reply);
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "无法解析此 IFC";
        self.postMessage({
          error: /^[\u4e00-\u9fff]/u.test(message) ? message : "无法解析此 IFC",
        } satisfies IfcReply);
      });
  };
}
