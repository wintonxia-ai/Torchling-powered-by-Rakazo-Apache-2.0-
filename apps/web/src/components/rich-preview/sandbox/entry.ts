import type { ByteSource, PreviewMeta, SandboxAdapter } from "@rakazo/contracts";
import { segmentLimit } from "../PreviewAdapterRegistry";
import { maxBytes, protocol, validResult } from "./bridge";

export function boot(adapter: SandboxAdapter | undefined) {
  if (parent === window) return;
  const challenge = location.hash.slice(1);
  if (!/^[a-f0-9-]{36}$/.test(challenge)) return;
  let session = "";
  const origin =
    document.querySelector<HTMLMetaElement>('meta[name="host-origin"]')?.content ||
    new URL(location.href).origin;
  const root = document.getElementById("root")!;
  const { port1: port, port2 } = new MessageChannel();
  const controller = new AbortController();
  const { signal } = controller;
  const pending = new Map<
    number,
    { resolve: (bytes: ArrayBuffer) => void; reject: (reason: unknown) => void; length: number }
  >();
  let seq = 0;
  let remove: (() => void) | undefined;
  let mounted = false;
  function post(type: string, fields: object = {}, transfer: Transferable[] = []) {
    signal.throwIfAborted();
    port.postMessage({ protocol, session, type, seq: ++seq, ...fields }, transfer);
    return seq;
  }
  function close() {
    if (signal.aborted) return;
    controller.abort();
    port.close();
    for (const job of pending.values()) job.reject(signal.reason);
    pending.clear();
    try {
      remove?.();
    } finally {
      root.replaceChildren();
    }
  }
  function fail() {
    if (!signal.aborted) post("failed");
    close();
  }
  async function mount(meta: PreviewMeta) {
    if (!Number.isSafeInteger(meta.size) || meta.size < 1 || meta.size > maxBytes)
      throw Error("预览不可用");
    const src: ByteSource = {
      async read(offset, length, token) {
        signal.throwIfAborted();
        token.throwIfAborted();
        if (
          !Number.isSafeInteger(offset) ||
          offset < 0 ||
          !Number.isSafeInteger(length) ||
          length < 0 ||
          offset + length > meta.size
        )
          throw RangeError("无效的文件区间");
        if (length === 0) return new ArrayBuffer(0);
        const output = length > segmentLimit ? new Uint8Array(length) : undefined;
        for (let done = 0; done < length; done += segmentLimit) {
          const count = Math.min(segmentLimit, length - done);
          const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
            const key = post("read", { offset: offset + done, length: count });
            pending.set(key, { resolve, reject, length: count });
          });
          signal.throwIfAborted();
          token.throwIfAborted();
          if (!output) return bytes;
          output.set(new Uint8Array(bytes), done);
        }
        return output!.buffer;
      },
    };
    if (
      location.pathname === "/file-preview/formats.html" &&
      /^(txt|md|log|json)$/.test(meta.ext)
    ) {
      const limit = Math.min(meta.size, 262144);
      const text = document.createElement("pre");
      text.textContent =
        new TextDecoder().decode(await src.read(0, limit, signal)) +
        (limit < meta.size ? "\n…（仅预览前 256 KiB）" : "");
      root.replaceChildren(text);
      post("ready");
      return;
    }
    if (!adapter || location.pathname !== `/file-preview/${adapter.id}.html`)
      throw Error("预览不可用");
    const cleanup = await adapter.mount(root, meta, src, signal, (value) => {
      if (!signal.aborted && validResult(value))
        post("result", { value }, value.kind === "png" ? [value.bytes] : []);
    });
    if (signal.aborted) cleanup();
    else {
      remove = cleanup;
      post("ready");
    }
  }
  window.addEventListener("pagehide", close, { once: true });
  port.onmessageerror = fail;
  port.onmessage = ({ data }) => {
    if (data?.protocol !== protocol) return fail();
    if (data.type === "mount" && !mounted) {
      if (typeof data.session !== "string" || !/^[a-f0-9-]{36}$/.test(data.session)) return fail();
      session = data.session;
      mounted = true;
      void mount(data.meta).catch(fail);
      return;
    }
    if (!mounted || data.session !== session) return fail();
    if (data.type === "close") return close();
    const job = pending.get(data.seq);
    if (
      data.type !== "bytes" ||
      !job ||
      !(data.bytes instanceof ArrayBuffer) ||
      data.bytes.byteLength !== job.length
    )
      return fail();
    pending.delete(data.seq);
    job.resolve(data.bytes);
  };
  parent.postMessage({ protocol, type: "hello", challenge }, origin, [port2]);
}
