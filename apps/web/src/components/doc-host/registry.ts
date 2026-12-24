import type { ComponentType } from "react";
import { createElement, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import {
  cadAdapter,
  documentSource,
  ticketAdapter,
  ticketMeta,
} from "../rich-preview/PreviewAdapterRegistry";
import { mountSandbox } from "../rich-preview/sandbox/bridge";
import {
  checkTicket,
  collaborativeEdit,
  DocumentError,
  requireActive,
  sheetPreview,
  stream,
} from "./api";
import type {
  Callbacks,
  DocumentEditorAdapter,
  EditorCapability,
  EditorControls,
  EditorProps,
  EditorSessionHandle,
  Ticket,
} from "./types";
import { canEdit } from "./types";

type Loader = () => Promise<{ default: ComponentType<EditorProps> }>;
const media = /^(mp4|mov|webm|ogg|mp3|wav|m4a)$/i;
export function clearContent(element: HTMLElement) {
  const urls = [
    ...element.querySelectorAll<HTMLImageElement | HTMLMediaElement>("[src^='blob:']"),
  ].map((n) => n.src);
  for (const m of element.querySelectorAll("audio, video")) {
    if (m instanceof HTMLMediaElement) {
      m.pause();
      m.removeAttribute("src");
      m.load();
    }
  }
  for (const c of element.querySelectorAll("canvas")) {
    c.width = 0;
    c.height = 0;
  }
  for (const url of urls) URL.revokeObjectURL(url);
  // Remove the entire root synchronously. React owns its children until unmount.
  element.remove();
}
// Defer all byte reads until the read-only path is chosen. Bound each operation and cancel on revoke.
async function sheetSource(ticket: Ticket, signal: AbortSignal) {
  const source = documentSource(ticket);
  const chunks: ArrayBuffer[] = [];
  for (let offset = 0; offset < ticket.sizeBytes; offset += 1024 * 1024) {
    const length = Math.min(1024 * 1024, ticket.sizeBytes - offset);
    chunks.push(await source.read(offset, length, signal));
  }
  requireActive(ticket, signal);
  return new Blob(chunks);
}
function adapter(
  id: string,
  displayName: string,
  priority: number,
  exts: RegExp,
  capabilities: EditorCapability[],
  load: Loader,
): DocumentEditorAdapter {
  const Editor = lazy(load);
  return {
    id,
    displayName,
    priority,
    capabilities,
    supports: (ext) => exts.test(ext),
    async load() {
      await load();
    },
    async mount(container, ticket, callbacks) {
      const abort = new AbortController(),
        signal = abort.signal;
      const controls: EditorControls = {};
      let current: Ticket = ticket;
      let annotations = callbacks.annotations ?? [];
      let frozen = priority === 10,
        generation = 0;
      let blob = new Blob(),
        text = "";
      const section = document.createElement("div");
      section.className = "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden";
      const report = (error: unknown) => {
        if (!signal.aborted) callbacks.onError?.(error);
      };
      const root = createRoot(section, { onUncaughtError: report });
      function dispose() {
        if (signal.aborted) return;
        abort.abort();
        clearContent(section);
        queueMicrotask(() => root.unmount());
      }
      callbacks.signal?.throwIfAborted();
      callbacks.signal?.addEventListener("abort", dispose, { once: true });
      function paint() {
        requireActive(current, signal);
        const props: EditorProps = {
          ticket: current,
          collab: current.collab,
          controls,
          signal,
          blob,
          text,
          callbacks,
          annotations,
          editable: !frozen && (current.collab ? collaborativeEdit(current) : canEdit(current)),
          fail: report,
        };
        root.render(
          createElement(
            Suspense,
            { fallback: "正在载入本机编辑器…" },
            createElement(Editor, { ...props, key: current.ticketId }),
          ),
        );
      }
      async function open(t: Ticket) {
        const seq = ++generation;
        t = checkTicket(t, current.docId, signal);
        if (!t.collab && !sheetPreview(t) && ticketAdapter(t))
          throw new DocumentError(409, "ADAPTER_CHANGED");
        const csv = callbacks.preparedCsv;
        const next = sheetPreview(t)
          ? await sheetSource(t, signal)
          : csv?.ticketId === t.ticketId
            ? new Blob([csv.bytes])
            : media.test(t.ext) || t.collab
              ? new Blob()
              : await (await stream(t, signal, t.contentUrl)).blob();
        const content =
          !t.collab && priority === 100 && !/^(pdf|xlsx|docx|pptx)$/i.test(t.ext)
            ? await next.text()
            : "";
        requireActive(t, signal);
        if (seq !== generation) return;
        current = t;
        blob = next;
        text = content;
        if (
          t.canDownload &&
          /^(md|markdown|mdown|txt)$/i.test(t.ext) &&
          /^text\/(plain|markdown)(;|$)/i.test(t.detectedMime)
        )
          callbacks.onSource?.(text);
        container.replaceChildren(section);
        paint();
      }
      try {
        await open(current);
      } catch (e) {
        dispose();
        throw e;
      }
      return {
        async getPendingSavePayload() {
          requireActive(current, signal);
          return frozen || current.collab || !canEdit(current) ? null : (controls.save?.() ?? null);
        },
        async applyExternalRevision(next) {
          annotations = [];
          await open(next);
        },
        highlightAnchor(anchor) {
          requireActive(current, signal);
          controls.highlight?.(anchor);
        },
        freezeReadOnly() {
          frozen = true;
          controls.freeze?.();
          if (!signal.aborted) paint();
        },
        purgeAndBlank: dispose,
        dispose,
        updateAnnotations(items) {
          annotations = items;
          paint();
        },
      };
    },
  };
}
const write: EditorCapability[] = [
  "view",
  "comment",
  "edit",
  "range_io",
  "track_changes",
  "export_original",
];
export const fallback = adapter(
  "wave4g-fallback-adapter",
  "离线阅读",
  10,
  /.*/,
  ["view", "export_original"],
  () => import("./adapters/wave4g-fallback-adapter"),
);
const sandbox: DocumentEditorAdapter = {
  id: "sandbox-preview",
  displayName: "只读预览",
  priority: 100,
  capabilities: ["view", "range_io", "export_original"],
  supports: (_ext, _mime, _mode, t) => !!ticketAdapter(t),
  async load() {},
  async mount(container, t, callbacks) {
    const id = ticketAdapter(t) ?? (t.ext.toLowerCase() === "csv" ? "formats" : undefined);
    if (!id) throw new DocumentError(422, "NO_ADAPTER");
    const signal = callbacks.signal ?? new AbortController().signal;
    const dispose = cadAdapter(t.ext)
      ? (await import("./cad-preview")).mountCad(container, t, callbacks, signal)
      : mountSandbox(container, {
          id,
          meta: ticketMeta(t),
          src: documentSource(t),
          signal,
          result: callbacks.onPreviewResult,
          fail: (e) => callbacks.onError?.(e),
        });
    callbacks.onReadOnlyPreview?.();
    return {
      dispose,
      purgeAndBlank: dispose,
      freezeReadOnly: dispose,
      getPendingSavePayload: async () => null,
      async applyExternalRevision(next) {
        dispose();
        checkTicket(next, t.docId, signal);
        throw new DocumentError(409, "REOPEN_REVISION");
      },
      highlightAnchor() {},
    };
  },
};
const office = adapter(
  "office-collab-adapter",
  "协作文档",
  110,
  /^(docx|xlsx|pptx)$/i,
  write,
  () => import("./adapters/office-collab-adapter"),
);
const defaults = [
  adapter(
    "univer-sheet-adapter",
    "表格",
    100,
    /^(xlsx|csv)$/i,
    write,
    () => import("./adapters/univer-sheet-adapter"),
  ),
  adapter(
    "docx-pptx-wopi-adapter",
    "演示与文稿",
    90,
    /^(docx|pptx)$/i,
    ["view", "comment", "export_original"],
    () => import("./adapters/docx-pptx-wopi-adapter"),
  ),
  adapter(
    "tiptap-doc-adapter",
    "协作文档",
    100,
    /^(md|markdown|mdown|native|tldoc|torchdoc|torchling|standard|enterprise_standard|ai_org_charter)$/i,
    write,
    () => import("./adapters/tiptap-doc-adapter"),
  ),
  adapter(
    "codemirror6-adapter",
    "代码编辑器",
    100,
    /^(json|ya?ml|sql|txt|log|tsx?|jsx?|[cm]js|py|ini|css|xml|html|java|sh|go|rs|c|cpp)$/i,
    write,
    () => import("./adapters/codemirror6-adapter"),
  ),
  adapter(
    "pdf-annotator-adapter",
    "PDF 批注",
    100,
    /^pdf$/i,
    ["view", "comment", "range_io", "export_original"],
    () => import("./adapters/pdf-annotator-adapter"),
  ),
  fallback,
];
export class EditorPluginRegistry {
  private adapters: DocumentEditorAdapter[] = [];
  constructor(initial = defaults) {
    for (const entry of initial) this.register(entry);
  }
  register(plugin: DocumentEditorAdapter) {
    if (this.adapters.some((a) => a.id === plugin.id)) throw Error("编辑器已注册");
    this.adapters.push(plugin);
    this.adapters.sort((a, b) => b.priority - a.priority);
  }
  resolve(t: Ticket) {
    if (cadAdapter(t.ext)) return sandbox;
    if (!sheetPreview(t) && t.collab?.engine === "office") return office;
    if (!sheetPreview(t) && !t.collab && ticketAdapter(t)) return sandbox;
    const mode = t.derivedPerm === "read" ? "view" : t.derivedPerm;
    return this.adapters.find((a) => a.supports(t.ext, t.detectedMime, mode, t));
  }
  async mount(
    container: HTMLElement,
    t: Ticket,
    callbacks: Callbacks,
  ): Promise<EditorSessionHandle> {
    const signal = callbacks.signal ?? new AbortController().signal;
    t = checkTicket(t, t.docId, signal);
    if (sheetPreview(t)) {
      callbacks.onReadOnlyPreview?.();
      if (t.sizeBytes > 32 * 1024 * 1024) {
        const note = document.createElement("p");
        note.className = "m-auto text-muted-foreground";
        note.setAttribute("role", "status");
        note.textContent = t.canDownload
          ? "工作簿超出预览上限，可下载原件。"
          : "工作簿超出预览上限。";
        container.replaceChildren(note);
        const dispose = () => note.remove();
        signal.addEventListener("abort", dispose, { once: true });
        return {
          dispose,
          purgeAndBlank: dispose,
          freezeReadOnly: dispose,
          getPendingSavePayload: async () => null,
          async applyExternalRevision() {
            throw new DocumentError(409, "REOPEN_REVISION");
          },
          highlightAnchor() {},
        };
      }
    }
    const plugin = this.resolve(t);
    if (!plugin) throw new DocumentError(422, "NO_ADAPTER");
    // A read-only failure must never enter the legacy whole-file recovery path.
    if (plugin === sandbox) return sandbox.mount(container, t, callbacks);
    if (t.ext.toLowerCase() === "csv" && canEdit(t) && t.sizeBytes > 0) {
      const bytes = await documentSource(t).read(0, t.sizeBytes, signal);
      try {
        new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        return sandbox.mount(container, t, callbacks);
      }
      callbacks = { ...callbacks, preparedCsv: { ticketId: t.ticketId, bytes } };
    }
    let active: EditorSessionHandle | undefined;
    let switching = false;
    const read = async () => {
      requireActive(t, signal);
      if (t.security_state !== "verified") throw new DocumentError(422, "UNVERIFIED");
      callbacks.onFallback?.();
      await fallback.load();
      requireActive(t, signal);
      return fallback.mount(container, t, callbacks);
    };
    if (plugin === fallback) return read();
    // Fetch and authorization errors propagate. Only the module loader and initial renderer can fall back.
    try {
      await plugin.load();
    } catch (error) {
      if (error instanceof DocumentError || t.collab || sheetPreview(t)) throw error;
      return read();
    }
    requireActive(t, signal);
    let dirty = false;
    active = await plugin.mount(container, t, {
      ...callbacks,
      onDirtyChange(value) {
        dirty = value;
        callbacks.onDirtyChange(value);
      },
      onError(error) {
        if (signal.aborted || switching) return;
        if (
          dirty ||
          t.collab ||
          sheetPreview(t) ||
          error instanceof DocumentError ||
          t.security_state !== "verified"
        ) {
          callbacks.onError?.(error);
          return;
        }
        switching = true;
        active?.dispose();
        void read()
          .then((handle) => {
            active = handle;
          })
          .catch(callbacks.onError);
      },
    });
    return {
      getPendingSavePayload: () => active?.getPendingSavePayload() ?? Promise.resolve(null),
      applyExternalRevision: async (next) => {
        await active?.applyExternalRevision(next);
      },
      highlightAnchor: (a) => active?.highlightAnchor(a),
      freezeReadOnly: (r) => active?.freezeReadOnly(r),
      purgeAndBlank: (r) => active?.purgeAndBlank(r),
      dispose: () => active?.dispose(),
      updateAnnotations: (items) => active?.updateAnnotations?.(items),
    };
  }
}
export const editors = new EditorPluginRegistry();
