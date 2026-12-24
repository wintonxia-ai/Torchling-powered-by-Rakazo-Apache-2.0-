import type { PreviewResult, SandboxAdapter } from "@rakazo/contracts";
import type { SandboxTools } from "@rakazo/contracts/cad-preview";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { readRange } from "../formats/zip-reader";
import { Unified3DViewer } from "../model/Unified3DViewer";
import type { IfcReply } from "./ifc.worker";

const MAX_IFC_BYTES = 15 * 1024 * 1024;

function fail(message: string): never {
  throw Error(message);
}

function inspectIfcHeader(bytes: Uint8Array) {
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
}

function degrade(root: HTMLElement, message: string) {
  const p = document.createElement("p");
  p.setAttribute("role", "status");
  p.textContent = message;
  root.replaceChildren(p);
  return () => root.replaceChildren();
}

function runWorker(
  script: ArrayBuffer,
  job: object,
  transfer: Transferable[],
  signal: AbortSignal,
) {
  const url = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
  const worker = new Worker(url, { type: "module" });
  return new Promise<IfcReply>((resolve, reject) => {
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
      reject(Error("IFC 解析器不可用"));
    };
    worker.onmessage = (event: MessageEvent<IfcReply>) => {
      stop();
      resolve(event.data);
    };
    worker.postMessage(job, transfer);
  });
}

export const bim: SandboxAdapter = {
  id: "bim",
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
    if (ext !== "ifc") return degrade(root, "此适配器仅预览 IFC。");
    if (meta.size > MAX_IFC_BYTES) return degrade(root, "文件超过 15 MiB，可改用单次云端转换。");
    const file = await readRange(src, 0, meta.size, signal);
    inspectIfcHeader(file);
    if (!tools) return degrade(root, "本地 IFC 内核未就绪，可改用单次云端转换。");
    let script: ArrayBuffer;
    let ifcJs: ArrayBuffer;
    let ifcWasm: ArrayBuffer;
    try {
      script = await tools.asset("ifc-worker", signal);
      ifcJs = await tools.asset("ifc-js", signal);
      ifcWasm = await tools.asset("ifc-wasm", signal);
    } catch {
      return degrade(root, "本地 IFC 内核缺失，可改用单次云端转换。");
    }
    const copy = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
    const reply = await runWorker(
      script,
      { file: copy, ifcJs, ifcWasm },
      [copy, ifcJs, ifcWasm],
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

export default bim;
