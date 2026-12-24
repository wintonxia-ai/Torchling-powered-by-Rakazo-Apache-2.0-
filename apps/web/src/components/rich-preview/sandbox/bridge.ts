import type { ByteSource, PreviewMeta, PreviewResult, SandboxAdapter } from "@rakazo/contracts";
import type { SandboxTools } from "@rakazo/contracts/cad-preview";
import { cadSummary } from "@rakazo/contracts/cad-preview";
import { segmentLimit } from "../PreviewAdapterRegistry";
import { permitsAsset, permitsPart } from "./cad-resources";
export const protocolV2 = "torchling.preview.v2";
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

export type BridgeOptions = {
  tools?: SandboxTools;
  ready?: () => void;
  id: SandboxAdapter["id"];
  meta: PreviewMeta;
  src: ByteSource;
  signal: AbortSignal;
  result?: (out: PreviewResult) => void;
  fail: (error: unknown) => void;
};

export function mountSandbox(
  root: HTMLElement,
  { id, meta, src, signal, result, fail, tools, ready: onReady }: BridgeOptions,
) {
  signal.throwIfAborted();
  const v2 = id !== "formats" && id !== "model";
  if (v2 !== !!tools) throw Error("缺少预览能力");
  const wire = v2 ? protocolV2 : protocol;
  const summary = tools ? cadSummary.parse(tools.summary) : undefined;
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
  let assets = 0,
    assetBytes = 0,
    parts = 0,
    partBytes = 0,
    requests = 0;
  const requested = new Set<string>();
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
      port.postMessage({ protocol: wire, session, type: "close" });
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
    if (data?.protocol !== wire || data.session !== session || data.seq !== ++seq)
      throw Error("无效的预览会话");
    if (v2) {
      const fields: Record<string, string[]> = {
        read: ["offset", "length"],
        ready: [],
        failed: [],
        result: ["value"],
        asset: ["key"],
        part: ["kind", "offset", "length"],
        lost: [],
        unavailable: [],
      };
      if (
        !Object.hasOwn(fields, data.type) ||
        !Object.keys(data).every((key) =>
          ["protocol", "session", "type", "seq", ...fields[data.type]!].includes(key),
        )
      )
        throw Error("预览消息无效");
      if ((data.type === "lost" || data.type === "unavailable") && (id === "cad3d" || id === "bim"))
        throw Error("LOCAL_CAPABILITY_LOST");
      if (data.type === "asset") {
        if (
          !tools ||
          !permitsAsset(id, meta.ext, data.key) ||
          requested.has(data.key) ||
          assets >= 4 ||
          ++requests > 17
        )
          throw Error("资源未授权");
        requested.add(data.key);
        assets++;
        try {
          const bytes = await tools.asset(
            data.key,
            AbortSignal.any([lifetime, AbortSignal.timeout(20000)]),
          );
          if (
            !(bytes instanceof ArrayBuffer) ||
            !bytes.byteLength ||
            bytes.byteLength > 8 * segmentLimit ||
            assetBytes + bytes.byteLength > 24 * segmentLimit
          )
            throw Error("资源超限");
          assetBytes += bytes.byteLength;
          if (!lifetime.aborted)
            port?.postMessage({ protocol: wire, session, type: "asset", seq: data.seq, bytes }, [
              bytes,
            ]);
        } catch (error) {
          if (data.key.startsWith("font-sc-")) {
            if (!lifetime.aborted)
              port?.postMessage({ protocol: wire, session, type: "missing", seq: data.seq });
          } else throw error;
        } finally {
          assets--;
        }
        return;
      }
    }
    if (data.type === "ready" && !ready) {
      onReady?.();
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
      (data.type !== "read" && !(v2 && data.type === "part")) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isSafeInteger(length) ||
      length < 1 ||
      length > segmentLimit ||
      (data.type === "read" && offset + length > meta.size) ||
      pending >= 16
    )
      throw Error("预览读取失败");
    pending++;
    try {
      const token = AbortSignal.any([lifetime, AbortSignal.timeout(20000)]);
      let bytes: ArrayBuffer;
      if (data.type === "part") {
        if (
          !summary ||
          !tools ||
          !permitsPart(id, summary, data.kind) ||
          parts >= 4 ||
          partBytes + length > 64 * segmentLimit
        )
          throw Error("部件未授权");
        const spec = summary.parts.find((p) => p.kind === data.kind)!;
        if (offset + length > spec.size) throw Error("部件越界");
        partBytes += length;
        parts++;
        try {
          const part = await tools.part(data.kind, token);
          token.throwIfAborted();
          bytes = await part.source.read(offset, length, token);
        } finally {
          parts--;
        }
      } else bytes = await src.read(offset, length, token);
      token.throwIfAborted();
      if (bytes.byteLength !== length) throw Error("预览读取不完整");
      if (!lifetime.aborted)
        port?.postMessage({ protocol: wire, session, type: "bytes", seq: data.seq, bytes }, [
          bytes,
        ]);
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
      data.protocol !== wire ||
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
    port.postMessage({
      type: "mount",
      protocol: wire,
      session,
      meta: clean,
      ...(summary ? { summary } : {}),
    });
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
