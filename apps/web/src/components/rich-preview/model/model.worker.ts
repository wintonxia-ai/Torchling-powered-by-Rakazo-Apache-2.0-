import type { Resources } from "./gltf";
import { parseGlb, parseGltf } from "./gltf";
import { parseMtl, parseObj } from "./obj-mtl";
import type { ModelScene } from "./scene";
import { parseStl } from "./stl";
import { parse3mf } from "./three-mf";

export type Job = { ext: string; buffer: ArrayBuffer; resources?: Resources };
export type Reply =
  | { scene: ModelScene }
  | { materials: number; textures: boolean }
  | { error: string };

function parse({ ext, buffer, resources }: Job): Reply {
  const bytes = new Uint8Array(buffer);
  switch (ext) {
    case "glb":
      return { scene: parseGlb(buffer, resources) };
    case "gltf":
      return { scene: parseGltf(bytes, resources) };
    case "obj":
      return { scene: parseObj(bytes, resources) };
    case "stl":
      return { scene: parseStl(bytes) };
    case "3mf":
      return { scene: parse3mf(bytes) };
    case "mtl": {
      const { materials, textures } = parseMtl(bytes);
      return { materials: materials.size, textures };
    }
    default:
      throw Error("不支持此模型格式");
  }
}

self.onmessage = ({ data }: MessageEvent<Job>) => {
  try {
    const reply = parse(data);
    const transfer =
      "scene" in reply ? [reply.scene.vertices.buffer, reply.scene.positions.buffer] : [];
    self.postMessage(reply, { transfer });
  } catch (error) {
    self.postMessage({
      error:
        error instanceof Error && /^[\u4e00-\u9fff]/u.test(error.message)
          ? error.message
          : "无法解析此模型，请检查格式和文件完整性",
    });
  }
};
