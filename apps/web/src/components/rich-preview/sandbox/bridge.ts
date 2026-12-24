import type { ByteSource, PreviewMeta, PreviewResult, SandboxAdapter } from "@rakazo/contracts";
import { segmentLimit } from "../PreviewAdapterRegistry";

export const protocol = "torchling.preview.v1";
export const maxBytes = 200 * 1024 * 1024;
export function validResult(value: unknown): value is PreviewResult {
  if (!value || typeof value !== "object") return false;
  const r = value as PreviewResult;
  if (r.kind === "text")
    return (
      Number.isSafeInteger(r.page) &&
      r.page > 0 &&
      r.page <= 100000 &&
      typeof r.truncated === "boolean" &&
      typeof r.text === "string" &&
      !!r.text.trim() &&
      r.text.length <= 262144 &&
      new TextEncoder().encode(r.text).length <= 262144
    );
  if (
    r.kind !== "png" ||
    !(r.bytes instanceof ArrayBuffer) ||
    r.bytes.byteLength < 45 ||
    r.bytes.byteLength > 8 * 1024 * 1024 ||
    !Number.isInteger(r.width) ||
    !Number.isInteger(r.height) ||
    r.width < 1 ||
    r.height < 1 ||
    r.width * r.height > 4194304 ||
    Math.max(r.width, r.height) > 4096
  )
    return false;
  const view = new DataView(r.bytes);
  return (
    view.getUint32(0) === 0x89504e47 &&
    view.getUint32(4) === 0x0d0a1a0a &&
    view.getUint32(8) === 13 &&
    view.getUint32(12) === 0x49484452 &&
    view.getUint32(16) === r.width &&
    view.getUint32(20) === r.height
  );
}

type BridgeOptions = {
  id: SandboxAdapter["id"];
  meta: PreviewMeta;
  src: ByteSource;
  signal: AbortSignal;
  result?: (out: PreviewResult) => void;
  fail: (error: unknown) => void;
};

export function mountSandbox(
  root: HTMLElement,
  { id, meta, src, signal, result, fail }: BridgeOptions,
) {
  signal.throwIfAborted();
  const frame = document.createElement("iframe");
  const origin = import.meta.env.RAKAZO_PREVIEW_ORIGIN || location.origin;
  // Same-origin deployments must support credentialless navigation, including the first request.
  if (origin === location.origin && !("credentialless" in frame))
    throw Error("浏览器不支持无凭据预览");
  if (
    !Number.isSafeInteger(meta.size) ||
    meta.size < 1 ||
    meta.size > maxBytes ||
    !/^[a-z0-9]{1,16}$/.test(meta.ext)
  )
    throw Error("文件不适合预览");
  const controller = new AbortController();
  const lifetime = controller.signal;
  const challenge = crypto.randomUUID();
  const session = crypto.randomUUID();
  let port: MessagePort | undefined;
  let seq = 0;
  let pending = 0;
  let ready = false;
  const timeout = setTimeout(() => stop(Error("预览超时")), 30000);
  function dispose() {
    if (lifetime.aborted) return;
    clearTimeout(timeout);
    window.removeEventListener("message", hello);
    signal.removeEventListener("abort", dispose);
    controller.abort();
    if (port) {
      port.onmessage = port.onmessageerror = null;
      port.postMessage({ protocol, session, type: "close" });
      port.close();
      port = undefined;
    }
    frame.remove();
  }
  function stop(error: unknown) {
    if (lifetime.aborted) return;
    dispose();
    fail(error);
  }
  async function receive({ data }: MessageEvent) {
    if (lifetime.aborted) return;
    if (data?.protocol !== protocol || data.session !== session || data.seq !== ++seq)
      throw Error("无效的预览会话");
    if (data.type === "ready" && !ready) {
      ready = true;
      clearTimeout(timeout);
      return;
    }
    if (data.type === "result" && validResult(data.value)) {
      const r = data.value;
      result?.(
        r.kind === "png"
          ? { kind: r.kind, width: r.width, height: r.height, bytes: r.bytes }
          : { kind: r.kind, page: r.page, text: r.text, truncated: r.truncated },
      );
      return;
    }
    const { offset, length } = data;
    if (
      data.type !== "read" ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isSafeInteger(length) ||
      length < 1 ||
      length > segmentLimit ||
      offset + length > meta.size ||
      pending >= 16
    )
      throw Error("预览读取失败");
    pending++;
    try {
      const bytes = await src.read(
        offset,
        length,
        AbortSignal.any([lifetime, AbortSignal.timeout(20000)]),
      );
      if (bytes.byteLength !== length) throw Error("预览读取不完整");
      if (!lifetime.aborted)
        port?.postMessage({ protocol, session, type: "bytes", seq: data.seq, bytes }, [bytes]);
    } finally {
      pending--;
    }
  }
  function hello(event: MessageEvent) {
    const { data, ports, source } = event;
    if (
      !source ||
      source !== frame.contentWindow ||
      event.origin !== "null" ||
      lifetime.aborted ||
      port
    )
      return;
    if (
      data?.type !== "hello" ||
      data.protocol !== protocol ||
      data.challenge !== challenge ||
      ports.length !== 1 ||
      !ports[0]
    )
      return;
    window.removeEventListener("message", hello);
    port = ports[0];
    port.onmessage = (m) => void receive(m).catch(stop);
    port.onmessageerror = () => stop(Error("预览通信失败"));
    const clean: PreviewMeta = {
      ext: meta.ext,
      size: meta.size,
      mime: /^[\w+./-]+$/.test(meta.mime) ? meta.mime : "application/octet-stream",
      label: `预览.${meta.ext}`,
    };
    port.postMessage({ type: "mount", protocol, session, meta: clean });
  }
  frame.title = "只读文件预览";
  frame.className = "min-h-0 w-full flex-1 border-0";
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("credentialless", "");
  frame.referrerPolicy = "no-referrer";
  frame.src = new URL(`/file-preview/${id}.html#${challenge}`, origin).href;
  window.addEventListener("message", hello);
  signal.addEventListener("abort", dispose, { once: true });
  frame.onerror = () => stop(Error("预览加载失败"));
  let loaded = false;
  frame.onload = () => {
    if (loaded) stop(Error("预览已中止"));
    loaded = true;
  };
  root.replaceChildren(frame);
  return dispose;
}
