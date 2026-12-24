import type { PreviewMeta, SandboxAdapter } from "@rakazo/contracts";
import type { CadJob, CadManifest, CadPart } from "@rakazo/contracts/cad-preview";
import { cadJob, cadJobRequest } from "@rakazo/contracts/cad-preview";
import { abortableDelay } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import {
  cadAdapter,
  documentSource,
  rangeSource,
  ticketMeta,
} from "../rich-preview/PreviewAdapterRegistry";
import type { BridgeOptions } from "../rich-preview/sandbox/bridge";
import { mountSandbox } from "../rich-preview/sandbox/bridge";
import { installed, inventory, resources } from "../rich-preview/sandbox/cad-resources";
import { DocumentError, requireActive, stream } from "./api";
import type { Callbacks, Ticket } from "./types";

type Id = SandboxAdapter["id"];
type Device = { mobile: boolean; memory?: number; worker: boolean; wasm: boolean; webgl: boolean };
const limit = 15 * 1048576;

export function localGeometry(size: number, device: Device) {
  return (
    size > 0 &&
    size <= limit &&
    !device.mobile &&
    Number.isFinite(device.memory) &&
    Number(device.memory) >= 8 &&
    device.worker &&
    device.wasm &&
    device.webgl
  );
}
function capable(size: number) {
  const browser = navigator as Navigator & {
    deviceMemory?: number;
    userAgentData?: { mobile: boolean };
  };
  const device = {
    mobile:
      !!browser.userAgentData?.mobile ||
      /Android|Mobile|iP(?:hone|ad|od)/i.test(browser.userAgent) ||
      (browser.maxTouchPoints > 1 && browser.platform === "MacIntel"),
    memory: browser.deviceMemory,
    worker: typeof Worker === "function",
    wasm: typeof WebAssembly === "object",
    webgl: true,
  };
  if (!localGeometry(size, device)) return false;
  try {
    const gl = document
      .createElement("canvas")
      .getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    if (!gl) return false;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}
export function localTools(id: Id, meta: PreviewMeta) {
  if (
    !installed(id, meta) ||
    id === "cadcloud" ||
    (id === "cad2d" && meta.size > limit) ||
    ((id === "bim" || id === "cad3d") && !capable(meta.size))
  )
    return;
  return resources(id, meta, {
    route: id === "extra" ? "readonly" : "local",
    parts: [],
    warnings: [],
  });
}

export async function requestCloud(
  t: Ticket,
  signal: AbortSignal,
  status: (state: "queued" | "running") => void,
) {
  requireActive(t, signal);
  const model = /^(step|stp|iges|igs|ifc)$/i.test(t.ext);
  if (t.security_state !== "verified" || t.derivedPerm !== "read" || (!model && t.ext !== "dwg"))
    throw new DocumentError(422, "INVALID_SOURCE");
  const body = cadJobRequest.parse({ revisionId: t.revisionId, intent: model ? "model" : "dxf" });
  const path = `/api/v1/torchling/doc-stream/${encodeURIComponent(t.docId)}/cad/jobs`;
  let url: string | undefined;
  const timeout = AbortSignal.timeout(180000),
    wait = AbortSignal.any([signal, timeout]);
  const close = () => {
    const subscription = url;
    if (!subscription) return;
    url = undefined;
    signal.removeEventListener("abort", close);
    void bestEffort(
      "release CAD subscription",
      stream(t, AbortSignal.timeout(5000), subscription, undefined, undefined, "DELETE"),
    );
  };
  signal.addEventListener("abort", close, { once: true });
  try {
    let response = await stream(t, wait, path, body);
    for (;;) {
      const raw = await response.json();
      const parsed = cadJob.safeParse(raw);
      if (!parsed.success) throw new DocumentError(422, "INVALID_JOB");
      const job: CadJob = parsed.data;
      if (url && url !== `${path}/${job.jobId}`) throw new DocumentError(409, "revision_changed");
      url = `${path}/${job.jobId}`;
      requireActive(t, wait);
      if (job.status === "succeeded") {
        if (response.status !== 200) throw new DocumentError(422, "INVALID_JOB");
        return { manifest: job.manifest, base: url, close };
      }
      if (job.status !== "queued" && job.status !== "running") {
        const reason = "reason" in job ? job.reason : job.status;
        throw new DocumentError(
          reason === "revoked"
            ? 403
            : reason === "revision_changed"
              ? 409
              : reason === "expired"
                ? 401
                : 503,
          reason,
        );
      }
      if (response.status !== 202) throw new DocumentError(422, "INVALID_JOB");
      status(job.status);
      const retry = Number(response.headers.get("Retry-After"));
      await abortableDelay(
        Number.isFinite(retry) ? Math.max(1, Math.min(10, retry)) * 1000 : 2000,
        wait,
      );
      response = await stream(t, wait, url);
    }
  } catch (e) {
    close();
    signal.removeEventListener("abort", close);
    if (timeout.aborted) throw new DocumentError(503, "timed_out");
    throw e;
  }
}

export function cloudSource(t: Ticket, base: string, manifest: CadManifest) {
  const main = manifest.parts.find((p) => p.kind === (t.ext === "dwg" ? "dxf" : "glb"));
  if (!main) throw new DocumentError(422, "INVALID_OUTPUT");
  const primary = main.kind === "dxf" ? "cad2d" : "cadcloud";
  const meta: PreviewMeta = {
    ext: main.kind,
    size: main.size,
    mime: main.mime,
    label: `预览.${main.kind}`,
  };
  const source = (p: CadPart) =>
    rangeSource(p.size, async (range, token) => {
      const response = await stream(t, token, `${base}/parts/${p.kind}`, undefined, range);
      if (response.headers.get("content-type")?.split(";")[0] !== p.mime) {
        await response.body?.cancel();
        throw new DocumentError(422, "INVALID_OUTPUT");
      }
      return response;
    });
  const tools = resources(
    primary,
    meta,
    { route: "cloud", parts: manifest.parts, warnings: manifest.warnings },
    async (kind, token) => {
      requireActive(t, token);
      const spec = manifest.parts.find((p) => p.kind === kind);
      if (!spec) throw new DocumentError(422, "MISSING_PART");
      return { size: spec.size, mime: spec.mime, source: source(spec) };
    },
  );
  return { meta, id: primary, src: source(main), tools } as const;
}

export function mountCad(
  container: HTMLElement,
  t: Ticket,
  callbacks: Callbacks,
  parent: AbortSignal,
) {
  const meta = ticketMeta(t),
    id = cadAdapter(meta.ext);
  requireActive(t, parent);
  if (
    !id ||
    t.derivedPerm !== "read" ||
    t.security_state !== "verified" ||
    t.sizeBytes > 200 * 1048576 ||
    t.sizeBytes < 1 ||
    t.collab
  )
    throw new DocumentError(422, "INVALID_SOURCE");
  const src = documentSource(t);
  const cancel = new AbortController(),
    signal = cancel.signal;
  let remove: (() => void) | undefined,
    timer: ReturnType<typeof setTimeout> | undefined,
    attempted = false;
  function dispose() {
    if (signal.aborted) return;
    parent.removeEventListener("abort", dispose);
    cancel.abort();
    clearTimeout(timer);
    remove?.();
    container.replaceChildren();
  }
  parent.addEventListener("abort", dispose, { once: true });
  const fail = (error: unknown) => {
    if (signal.aborted) return;
    dispose();
    callbacks.onError?.(error);
  };
  const result: BridgeOptions["result"] = (value) => {
    if (!signal.aborted && Date.parse(t.expiresAt) > Date.now() && t.canDownload && t.canShare)
      callbacks.onPreviewResult?.(value);
  };
  async function cloud() {
    if (attempted || signal.aborted) return;
    attempted = true;
    clearTimeout(timer);
    remove?.();
    remove = undefined;
    callbacks.onReadOnlyPreview?.();
    if (
      !inventory.pages.includes(t.ext === "dwg" ? "cad2d" : "cadcloud") ||
      (t.ext === "dwg" && !inventory.manifest["dxf-worker"])
    )
      throw new DocumentError(503, "capability_disabled");
    const note = document.createElement("p");
    note.setAttribute("role", "status");
    note.className = "m-auto text-muted-foreground";
    note.textContent = "正在申请只读预览…";
    container.replaceChildren(note);
    const job = await requestCloud(t, signal, (state) => {
      note.textContent = state === "queued" ? "文件正在排队转换…" : "正在生成只读预览…";
    });
    requireActive(t, signal);
    remove = mountSandbox(container, {
      ...cloudSource(t, job.base, job.manifest),
      signal,
      fail,
      result,
    });
  }
  try {
    const tools = localTools(id, meta);
    const geometry = id === "cad3d" || id === "bim";
    if (tools) {
      if (geometry) timer = setTimeout(() => void cloud().catch(fail), 20000);
      remove = mountSandbox(container, {
        id,
        meta,
        src,
        signal,
        tools,
        result,
        ready: () => clearTimeout(timer),
        fail: (error) => {
          if (geometry && error instanceof Error && error.message === "LOCAL_CAPABILITY_LOST")
            void cloud().catch(fail);
          else fail(error);
        },
      });
    } else if (geometry || id === "cadcloud") void cloud().catch(fail);
    else throw new DocumentError(503, "capability_disabled");
  } catch (error) {
    dispose();
    throw error;
  }
  return dispose;
}
