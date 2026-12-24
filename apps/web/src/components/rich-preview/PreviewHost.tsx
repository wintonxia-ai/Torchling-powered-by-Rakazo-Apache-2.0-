import { useTimeout } from "@rakazo/chat-ui/hooks";
import type { PreviewMeta } from "@rakazo/contracts";
import { useLayoutEffect, useRef, useState } from "react";
import { useEventListener } from "../../lib/use-event-listener";
import { previewLocator } from "../../pages/torchling/torchlink/mail-bridge";
import { TorchlingModal } from "../TorchlingModal";
import { cadAdapter, previews, rangeSource } from "./PreviewAdapterRegistry";
import { mountSandbox } from "./sandbox/bridge";

type Props = {
  request: Parameters<typeof previewLocator>[0];
  space: string;
  signal: AbortSignal;
  invalidate: () => void;
  close: () => void;
};
const endpoint = "/api/v1/torchling/torchlink/attachment-preview";
export async function openMailPreview({
  request,
  space,
  signal,
  invalidate,
}: Omit<Props, "close">) {
  const query = `?${previewLocator(request)}`;
  async function get(path: string, token: AbortSignal, headers: Record<string, string> = {}) {
    token.throwIfAborted();
    const response = await fetch(endpoint + path + query, {
      signal: AbortSignal.any([signal, token, AbortSignal.timeout(20000)]),
      redirect: "error",
      cache: "no-store",
      mode: "same-origin",
      credentials: "same-origin",
      referrerPolicy: "no-referrer",
      headers: { "x-rakazo-space-id": space, ...headers },
    });
    signal.throwIfAborted();
    token.throwIfAborted();
    if (response.status === 401 || response.status === 403) invalidate();
    return response;
  }
  const response = await get("", signal);
  if (response.status === 413 || response.status === 415) throw Error("TRANSFER_REQUIRED");
  if (response.status !== 200) throw Error("附件不可用");
  const { version, revision, ...meta }: PreviewMeta & { version: string; revision: string } =
    await response.json();
  if (request.revision && request.revision !== revision) throw Error("邮件已变更");
  const id =
    previews.resolve(meta, "view") ??
    (/^(txt|md|log|json)$/.test(meta.ext) ? "formats" : undefined);
  if (
    !id ||
    !Number.isSafeInteger(meta.size) ||
    meta.size < 1 ||
    meta.size > 25 * 1048576 ||
    !/^[a-f0-9]{64}$/.test(version)
  )
    throw Error("附件不可用");
  const src = rangeSource(meta.size, async (range, token) => {
    const part = await get("/content", token, { range, "if-match": `"${version}"` });
    if (part.headers.get("etag") !== `"${version}"`) {
      await part.body?.cancel();
      throw Error("附件已变更");
    }
    return part;
  });
  if (cadAdapter(meta.ext)) {
    const { localTools } = await import("../doc-host/cad-preview");
    signal.throwIfAborted();
    const tools = localTools(id, meta);
    if (!tools) throw Error("TRANSFER_REQUIRED");
    return { id, meta, src, tools };
  }
  return { id, meta, src };
}

export function PreviewHost({ request, space, signal, invalidate, close }: Props) {
  const slot = useRef<HTMLDivElement>(null);
  const [failure, setFailure] = useState("");
  const [loading, setLoading] = useState(true);
  const [label, setLabel] = useState("");
  useEventListener(window, "offline", invalidate);
  useTimeout(close, 120000, request);
  useLayoutEffect(() => {
    const cancel = new AbortController();
    const active = AbortSignal.any([signal, cancel.signal]);
    setFailure("");
    setLoading(true);
    setLabel("");
    function fail(error?: unknown) {
      if (active.aborted) return;
      cancel.abort();
      setFailure(
        error instanceof Error && error.message === "TRANSFER_REQUIRED"
          ? "此附件需要经授权转存到微盘后再打开。"
          : "暂时无法安全预览此附件。",
      );
    }
    void openMailPreview({ request, space, signal: active, invalidate })
      .then((source) => {
        if (!active.aborted && slot.current) {
          mountSandbox(slot.current, { ...source, signal: active, fail });
          setLabel(source.meta.label);
          setLoading(false);
        }
      })
      .catch(fail);
    return () => cancel.abort();
  }, [request, space, signal, invalidate]);
  return (
    <TorchlingModal
      layout="reader"
      title={label && !failure ? label : "附件预览"}
      size="xl"
      onClose={close}
      closeLabel="关闭预览"
    >
      {failure ? (
        <p role="alert" className="m-auto p-4">
          {failure}
        </p>
      ) : loading ? (
        <p role="status" className="m-auto">
          正在核验附件…
        </p>
      ) : null}
      <div ref={slot} className={loading || failure ? "hidden" : "flex min-h-0 flex-1 flex-col"} />
    </TorchlingModal>
  );
}
