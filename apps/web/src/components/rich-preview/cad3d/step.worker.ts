import type { ModelScene } from "../model/scene";
import type { MeshChunk } from "./scene-map";
import { inspectStepHeader, mapMeshes } from "./scene-map";

export type StepJob = {
  kind: "step" | "iges";
  file: ArrayBuffer;
  occtWasm?: ArrayBuffer;
};

export type StepReply =
  | { scene: ModelScene }
  | { degrade: true; reason: string }
  | { error: string };

type OcctMesh = {
  name?: string;
  color?: number[];
  attributes?: { position?: { array?: number[] }; normal?: { array?: number[] } };
  index?: { array?: number[] };
};

type OcctResult = {
  success?: boolean;
  meshes?: OcctMesh[];
};

type OcctModule = {
  ReadStepFile: (bytes: Uint8Array, params: null) => OcctResult;
  ReadIgesFile: (bytes: Uint8Array, params: null) => OcctResult;
};

type OcctFactory = (opts: { wasmBinary: ArrayBuffer }) => Promise<OcctModule>;

function inWorker() {
  return (
    typeof document === "undefined" &&
    typeof self !== "undefined" &&
    typeof self.postMessage === "function"
  );
}

function toChunks(result: OcctResult): MeshChunk[] {
  const meshes: MeshChunk[] = [];
  for (const mesh of result.meshes ?? []) {
    const positions = mesh.attributes?.position?.array;
    const indices = mesh.index?.array;
    if (!positions?.length || !indices?.length) continue;
    meshes.push({
      name: mesh.name || "mesh",
      positions,
      indices,
      normals: mesh.attributes?.normal?.array,
      color: mesh.color,
    });
  }
  return meshes;
}

export async function parseStepJob(job: StepJob): Promise<StepReply> {
  const factory = (globalThis as { occtimportjs?: OcctFactory }).occtimportjs;
  if (typeof factory !== "function" || !job.occtWasm?.byteLength) {
    return { degrade: true, reason: "本地 STEP/IGES 内核未提供，可改用单次云端转换。" };
  }
  const bytes = new Uint8Array(job.file);
  inspectStepHeader(bytes, job.kind);
  const occt = await factory({ wasmBinary: job.occtWasm });
  const result =
    job.kind === "iges" ? occt.ReadIgesFile(bytes, null) : occt.ReadStepFile(bytes, null);
  if (!result?.success) throw Error("无法解析此三维模型");
  const scene = mapMeshes({
    unit: "mm",
    meshes: toChunks(result),
    warnings: job.kind === "iges" ? ["geometry_only"] : [],
  });
  return { scene };
}

if (inWorker()) {
  self.onmessage = (event: MessageEvent<StepJob>) => {
    void parseStepJob(event.data)
      .then((reply) => {
        if ("scene" in reply) {
          self.postMessage(reply, {
            transfer: [reply.scene.vertices.buffer, reply.scene.positions.buffer],
          });
        } else self.postMessage(reply);
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "无法解析此三维模型";
        self.postMessage({
          error: /^[\u4e00-\u9fff]/u.test(message) ? message : "无法解析此三维模型",
        } satisfies StepReply);
      });
  };
}
