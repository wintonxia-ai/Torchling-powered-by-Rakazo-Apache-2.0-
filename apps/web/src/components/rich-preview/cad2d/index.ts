import type { ByteSource, PreviewMeta, PreviewResult, SandboxAdapter } from "@rakazo/contracts";
import type { SandboxTools } from "@rakazo/contracts/cad-preview";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { readRange } from "../formats/zip-reader";
import { DxfViewer } from "./DxfViewer";
import type { DxfReply } from "./dxf.worker";

const MAX_DXF_BYTES = 15 * 1024 * 1024;

function degrade(root: HTMLElement, message: string) {
  const p = document.createElement("p");
  p.setAttribute("role", "status");
  p.textContent = message;
  root.replaceChildren(p);
  return () => root.replaceChildren();
}

async function readAll(src: ByteSource, size: number, signal: AbortSignal) {
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_DXF_BYTES)
    throw Error("DXF 为空或超过 15 MiB");
  return readRange(src, 0, size, signal);
}

function runWorker(script: ArrayBuffer, bytes: ArrayBuffer, signal: AbortSignal) {
  const url = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
  const worker = new Worker(url);
  return new Promise<DxfReply>((resolve, reject) => {
    const stop = () => {
      worker.terminate();
      URL.revokeObjectURL(url);
    };
    signal.addEventListener(
      "abort",
      () => {
        stop();
        reject(signal.reason);
      },
      { once: true },
    );
    worker.onerror = () => {
      stop();
      reject(Error("DXF 解析器不可用"));
    };
    worker.onmessage = (event: MessageEvent<DxfReply>) => {
      stop();
      resolve(event.data);
    };
    worker.postMessage({ bytes }, [bytes]);
  });
}

export const cad2d: SandboxAdapter = {
  id: "cad2d",
  async mount(
    root,
    meta: PreviewMeta,
    src,
    signal,
    emit: (result: PreviewResult) => void,
    tools?: SandboxTools,
  ) {
    signal.throwIfAborted();
    const ext = meta.ext.toLowerCase().replace(/^\./, "");
    if (ext !== "dxf" && ext !== "dwg") return degrade(root, "此适配器仅预览 DXF。");
    if (!tools) return degrade(root, "本地预览资源未就绪，已停止解析。");
    let script: ArrayBuffer;
    try {
      script = await tools.asset("dxf-worker", signal);
    } catch {
      return degrade(root, "DXF Worker 不可用，已停止解析。");
    }
    const file = await readAll(src, meta.size, signal);
    const reply = await runWorker(
      script,
      file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
      signal,
    );
    if ("error" in reply) throw Error(reply.error);
    const host = document.createElement("div");
    root.replaceChildren(host);
    const view = createRoot(host);
    const controller = new AbortController();
    const active = AbortSignal.any([signal, controller.signal]);
    function dispose() {
      if (controller.signal.aborted) return;
      controller.abort();
      view.unmount();
      root.replaceChildren();
    }
    signal.addEventListener("abort", dispose, { once: true });
    view.render(createElement(DxfViewer, { drawing: reply.drawing, tools, signal: active, emit }));
    return dispose;
  },
};

export default cad2d;
