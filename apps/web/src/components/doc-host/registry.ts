import type { ComponentType } from "react";
import { createElement, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { checkTicket, DocumentError, requireActive, stream } from "./api";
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
          controls,
          signal,
          blob,
          text,
          callbacks,
          annotations,
          editable: !frozen && canEdit(current),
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
        checkTicket(t, current.docId, signal);
        const response = media.test(t.ext) ? undefined : await stream(t, signal, t.contentUrl);
        const next = (await response?.blob()) ?? new Blob();
        const content =
          priority === 100 && !/^(pdf|xlsx|docx|pptx)$/i.test(t.ext) ? await next.text() : "";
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
          return frozen || !canEdit(current) ? null : (controls.save?.() ?? null);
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
    const mode = t.derivedPerm === "read" ? "view" : t.derivedPerm;
    return this.adapters.find((a) => a.supports(t.ext, t.detectedMime, mode, t));
  }
  async mount(
    container: HTMLElement,
    t: Ticket,
    callbacks: Callbacks,
  ): Promise<EditorSessionHandle> {
    const signal = callbacks.signal ?? new AbortController().signal;
    checkTicket(t, t.docId, signal);
    const plugin = this.resolve(t);
    if (!plugin) throw new DocumentError(422, "NO_ADAPTER");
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
      if (error instanceof DocumentError) throw error;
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
        if (dirty || error instanceof DocumentError || t.security_state !== "verified") {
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
