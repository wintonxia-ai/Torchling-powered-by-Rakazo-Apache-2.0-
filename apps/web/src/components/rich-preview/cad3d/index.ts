import type { PreviewResult, SandboxAdapter } from "@rakazo/contracts";
import type { SandboxTools } from "@rakazo/contracts/cad-preview";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { readRange } from "../formats/zip-reader";
import { Unified3DViewer } from "../model/Unified3DViewer";
import { inspectStepHeader } from "./scene-map";
import type { StepReply } from "./step.worker";

const LOCAL_LIMIT = 15 * 1024 * 1024;

function degrade(root: HTMLElement, message: string) {
  const p = document.createElement("p");
  p.setAttribute("role", "status");
  p.textContent = message;
  root.replaceChildren(p);
  return () => root.replaceChildren();
}

function runWorker(
  occtJs: ArrayBuffer,
  script: ArrayBuffer,
  job: object,
  transfer: Transferable[],
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const url = URL.createObjectURL(new Blob([occtJs, "\n;", script], { type: "text/javascript" }));
  let worker: Worker;
  try {
    worker = new Worker(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  return new Promise<StepReply>((resolve, reject) => {
    const abort = () => {
      worker.terminate();
      reject(signal.reason);
    };
    const stop = () => {
      signal.removeEventListener("abort", abort);
      worker.terminate();
    };
    signal.addEventListener("abort", abort, { once: true });
    worker.onerror = () => {
      stop();
      reject(Error("三维解析器不可用"));
    };
    worker.onmessage = (event: MessageEvent<StepReply>) => {
      stop();
      resolve(event.data);
    };
    try {
      worker.postMessage(job, transfer);
    } catch (error) {
      stop();
      reject(error);
    }
  });
}

export const cad3d: SandboxAdapter = {
  id: "cad3d",
  async mount(
    root,
    meta,
    src,
    signal,
    emit: (result: PreviewResult) => void,
    tools?: SandboxTools,
  ) {
    signal.throwIfAborted();
    const ext = meta.ext.toLowerCase().replace(/^\./, "");
    const kind = ext === "iges" || ext === "igs" ? "iges" : "step";
    if (!["step", "stp", "iges", "igs"].includes(ext))
      return degrade(root, "此适配器仅预览 STEP 或 IGES。");
    if (meta.size > LOCAL_LIMIT) return degrade(root, "文件超过 15 MiB，可改用单次云端转换。");
    if (!tools) return degrade(root, "本地三维内核未就绪，可改用单次云端转换。");
    let script: ArrayBuffer;
    let occtJs: ArrayBuffer;
    let occtWasm: ArrayBuffer;
    try {
      script = await tools.asset("step-worker", signal);
      occtJs = await tools.asset("occt-js", signal);
      occtWasm = await tools.asset("occt-wasm", signal);
    } catch {
      return degrade(root, "本地 STEP/IGES 内核缺失，可改用单次云端转换。");
    }
    const file = await readRange(src, 0, meta.size, signal);
    inspectStepHeader(file, kind);
    const copy = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
    const reply = await runWorker(
      occtJs,
      script,
      { kind, file: copy, occtWasm },
      [copy, occtWasm],
      signal,
    );
    if ("degrade" in reply) return degrade(root, reply.reason);
    if ("error" in reply) throw Error(reply.error);
    const host = document.createElement("div");
    root.replaceChildren(host);
    const view = createRoot(host);
    const controller = new AbortController();
    function dispose() {
      if (controller.signal.aborted) return;
      controller.abort();
      view.unmount();
      root.replaceChildren();
    }
    signal.addEventListener("abort", dispose, { once: true });
    view.render(
      createElement(Unified3DViewer, {
        scene: reply.scene,
        signal: AbortSignal.any([signal, controller.signal]),
        emit,
      }),
    );
    return dispose;
  },
};

export default cad3d;
