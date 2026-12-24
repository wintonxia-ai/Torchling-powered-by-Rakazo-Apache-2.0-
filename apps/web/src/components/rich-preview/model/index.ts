import { createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Resources } from "./gltf";
import type { Job, Reply } from "./model.worker";
import ModelWorker from "./model.worker?worker&inline";
import { check, MAX_BYTES, MAX_JSON } from "./scene";
import { read3mf } from "./three-mf";
import { Unified3DViewer } from "./Unified3DViewer";

// Structural mirror of the host's sandbox boundary. No ticket or file URL crosses it.
type PreviewMeta = { ext: string; mime: string; size: number; label: string };
export type ByteSource = {
  read(offset: number, length: number, signal: AbortSignal): Promise<ArrayBuffer>;
};
type PreviewResult =
  | { kind: "png"; bytes: ArrayBuffer; width: number; height: number }
  | { kind: "text"; page: number; text: string; truncated: boolean };
type SandboxAdapter = {
  id: "formats" | "model";
  mount(
    root: HTMLElement,
    meta: PreviewMeta,
    src: ByteSource,
    signal: AbortSignal,
    emit: (result: PreviewResult) => void,
  ): Promise<() => void>;
};

async function readFile(ext: string, size: number, src: ByteSource, signal: AbortSignal) {
  signal.throwIfAborted();
  check(Number.isSafeInteger(size) && size > 0 && size <= MAX_BYTES, "模型为空或超过 32 MiB");
  check(["glb", "gltf", "obj", "mtl", "stl", "3mf"].includes(ext), "不支持此模型格式");
  if (ext === "3mf") {
    const xml = await read3mf(src, size, signal);
    return xml.slice().buffer;
  }
  check(ext !== "gltf" || size <= MAX_JSON, "glTF JSON 超过 4 MiB");
  const data = new Uint8Array(size);
  for (let start = 0; start < size; ) {
    const length = Math.min(1024 * 1024, size - start);
    const chunk = await src.read(start, length, signal);
    signal.throwIfAborted();
    check(chunk.byteLength === length, "模型数据不完整");
    data.set(new Uint8Array(chunk), start);
    start += length;
  }
  return data.buffer;
}

async function parse(job: Job, signal: AbortSignal) {
  signal.throwIfAborted();
  const worker = new ModelWorker();
  const cleanup = new AbortController();
  try {
    return await new Promise<Reply>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
        signal: cleanup.signal,
      });
      const failed = () => reject(Error("模型解析器不可用"));
      worker.onerror = failed;
      worker.onmessageerror = failed;
      worker.onmessage = (event: MessageEvent<Reply>) => resolve(event.data);
      worker.postMessage(job, [job.buffer]);
    });
  } finally {
    cleanup.abort();
    worker.terminate();
  }
}

// A host can explicitly supply previously authorized companions. A reference
// in the document alone never creates a read capability.
export function modelWithResources(resources?: Resources): SandboxAdapter {
  return {
    id: "model",
    async mount(root, meta, src, signal, emit) {
      const ext = meta.ext.toLowerCase().replace(/^\./, "");
      let total = 0;
      if (resources)
        for (const bytes of resources.values()) {
          total += bytes.byteLength;
          check(total <= MAX_BYTES && resources.size <= 128);
        }
      const buffer = await readFile(ext, meta.size, src, signal);
      const reply = await parse({ ext, buffer, resources }, signal);
      signal.throwIfAborted();
      if ("error" in reply) throw Error(reply.error);
      const controller = new AbortController();
      const view = createRoot(root);
      function dispose() {
        if (controller.signal.aborted) return;
        signal.removeEventListener("abort", dispose);
        controller.abort();
        view.unmount();
      }
      signal.addEventListener("abort", dispose, { once: true });
      view.render(
        "scene" in reply
          ? createElement(Unified3DViewer, { scene: reply.scene, signal: controller.signal, emit })
          : createElement(
              "p",
              { role: "status" },
              `此 MTL 文件包含 ${reply.materials} 种材质。请打开关联的 OBJ 查看模型。${reply.textures ? "未加载纹理。" : ""}`,
            ),
      );
      return dispose;
    },
  };
}
export const model: SandboxAdapter = modelWithResources();
