// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { EditorView } from "@codemirror/view";
import { Editor } from "@tiptap/react";
import { PDFDict, PDFDocument, PDFHexString, PDFName } from "pdf-lib";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { ChatFileZone } from "../rich-preview/ChatFileZone";
import { annotatedCopy, region, rotateRect } from "./adapters/pdf-annotator-adapter";
import { extensions, markdownHtml, raster, toMarkdown } from "./adapters/tiptap-doc-adapter";
import {
  beginOpen,
  checkTicket,
  client,
  collaborativeEdit,
  DocumentError,
  enterCollab,
  issue,
  mediaChunks,
  signedMedia,
  stream,
  subscribe,
} from "./api";
import { DocumentHostModal } from "./DocumentHostModal";
import { clearContent, EditorPluginRegistry, editors, fallback } from "./registry";
import type { Callbacks, Conflict, Suggestion, Ticket } from "./types";
import { annotationKey, annotationText, base, canComment, canEdit, visibleLabel } from "./types";

vi.mock("pdfjs-dist", () => ({ GlobalWorkerOptions: {} }));
type CollabOptions = {
  document: Y.Doc;
  flushDelay?: number | false;
  onAuthenticated: (arg: { scope: string }) => void;
  onSynced: (arg: { state: boolean }) => void;
  onOutgoingMessage?: (arg: { message: { type?: number; description?: string } }) => void;
  onStateless: (arg: { payload: string }) => void;
  onDisconnect: () => void;
  onAuthenticationFailed: () => void;
  onClose: () => void;
};
let collabSocket: CollabOptions | undefined;
vi.mock("@hocuspocus/provider", () => ({
  HocuspocusProvider: class {
    awareness: Awareness;
    constructor(options: CollabOptions) {
      this.awareness = new Awareness(options.document);
      collabSocket = options;
    }
    destroy() {
      this.awareness.destroy();
    }
  },
}));
const prefix = "/api/v1/torchling/doc-stream/doc/";
const file = { url: "/api/files/sample", name: "规范.md", size: 42, space: "demo" };
function ticket(derivedPerm: Ticket["derivedPerm"] = "edit"): Ticket {
  return {
    docId: "doc",
    ticketId: "ticket",
    revisionId: "rev3",
    revisionNo: 3,
    etag: "rev3-etag",
    fileName: "规范.md",
    ext: "md",
    detectedMime: "text/markdown",
    sizeBytes: 42,
    namespace: "torchling-knowledge",
    sourceLabel: "研发部",
    isPinnedHistoricalRevision: false,
    derivedPerm,
    canDownload: false,
    canShare: false,
    canDelete: false,
    canPromote: false,
    canConvertNative: false,
    canAiPropose: derivedPerm !== "read",
    scopeToken: "A".repeat(43),
    globalAclEpoch: 2,
    userAclEpoch: 4,
    expiresAt: new Date(Date.now() + 600000).toISOString(),
    contentUrl: `${prefix}content?rev=rev3`,
    annotationsUrl: `${prefix}annotations`,
    ...(derivedPerm === "edit" ? { saveUrl: `${prefix}revisions` } : {}),
    wsRevokeChannel: { topic: "doc.acl:org:doc:member:session", subscriptionToken: "B".repeat(43) },
    security_state: "verified",
  };
}
const callbacks: Callbacks = {
  onSaveRequested: vi.fn(),
  onDirtyChange: vi.fn(),
  onSelectionChange: vi.fn(),
  onAuthRevoked: vi.fn(),
};
class Socket extends EventTarget {
  static last: Socket;
  static auto = true;
  send = vi.fn();
  close = vi.fn();
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: (ev?: CloseEvent) => void;
  constructor() {
    super();
    Socket.last = this;
    if (!Socket.auto) return;
    queueMicrotask(() => {
      this.onopen?.();
      this.dispatchEvent(new Event("open"));
      this.onmessage?.({
        data: JSON.stringify({
          type: "subscribed",
          docId: liveDoc,
          topic: `doc.acl:org:${liveDoc}:member:session`,
        }),
      });
    });
  }
  event(kind: string, topic = `doc.acl:org:${liveDoc}:member:session`) {
    this.onmessage?.({
      data: JSON.stringify({
        kind,
        topic,
        docId: liveDoc,
        newGlobalAclEpoch: 2,
        newUserAclEpoch: kind === "refresh" ? undefined : 5,
      }),
    });
  }
}
const fetcher = vi.fn<typeof fetch>();
let cleanup: (() => void) | undefined;
let liveDoc = "doc";
beforeEach(() => {
  liveDoc = "doc";
  Socket.auto = true;
  collabSocket = undefined;
  vi.stubGlobal("fetch", fetcher.mockReset());
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(async () => {
  await act(async () => {
    cleanup?.();
    cleanup = undefined;
  });
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("resolves legacy paths before ticketing and never uses a cookie on a scope stream", async () => {
  const t = ticket();
  fetcher
    .mockResolvedValueOnce(Response.json({ docId: t.docId }))
    .mockResolvedValueOnce(Response.json({ ok: true, ticket: t }))
    .mockResolvedValueOnce(new Response("文档"));
  const op = beginOpen();
  const fresh = await issue(file, op.signal);
  await stream(fresh, op.signal, fresh.contentUrl);
  expect(fetcher.mock.calls.map((c) => c[0])).toEqual([
    "/api/v1/torchling/documents/resolve-legacy",
    "/api/v1/torchling/documents/doc/tickets",
    t.contentUrl,
  ]);
  const init = fetcher.mock.calls[2]![1]!;
  expect(init).toMatchObject({ credentials: "omit", redirect: "error", cache: "no-store" });
  expect([...(init.headers as Headers).entries()]).toEqual([
    ["authorization", `Bearer ${t.scopeToken}`],
  ]);
  expect(new Headers(fetcher.mock.calls[0]![1]?.headers).get("x-rakazo-space-id")).toBe("demo");
});
it("rejects a foreign stream before attaching any bearer", async () => {
  await expect(
    stream(ticket(), beginOpen().signal, `https://foreign.invalid${prefix}content`),
  ).rejects.toMatchObject({ status: 422 });
  expect(fetcher).not.toHaveBeenCalled();
});
it("invalidates late responses and advances the open sequence", async () => {
  const first = beginOpen(),
    next = beginOpen(),
    t = ticket();
  fetcher.mockResolvedValue(new Response("stale"));
  const late = stream(t, first.signal, t.contentUrl);
  first.cancel();
  expect(next.seq).toBeGreaterThan(first.seq);
  await expect(late).rejects.toMatchObject({ name: "AbortError" });
});
it.each([
  { scopeToken: "A".repeat(42) },
  { expiresAt: new Date(0).toISOString() },
  { security_state: "quarantined" },
  { derivedPerm: "comment" as const },
  { isPinnedHistoricalRevision: true },
])("fails closed for invalid ticket field %o", (partial) => {
  expect(() => checkTicket({ ...ticket(), ...partial }, "doc", beginOpen().signal)).toThrow(
    DocumentError,
  );
});
it("forbids a comment ticket from changing the main revision", async () => {
  const t = ticket("comment");
  expect(canComment(t)).toBe(true);
  expect(canEdit(t)).toBe(false);
  await expect(
    client(file, t, beginOpen().signal).save({
      ...base(t),
      contentType: "text/plain",
      bodyUtf8: "x",
    }),
  ).rejects.toMatchObject({ status: 403 });
  expect(fetcher).not.toHaveBeenCalled();
});
it("returns the immutable base, head and three-way changes on a save conflict", async () => {
  const t = ticket();
  const conflict: Conflict = {
    code: "DOC_REVISION_CONFLICT",
    docId: t.docId,
    baseRevision: {
      revisionId: "rev3",
      etag: t.etag,
      revisionNo: 3,
      createdAt: "2026-12-18T07:40:00Z",
    },
    currentRevision: {
      revisionId: "rev4",
      etag: "r4",
      revisionNo: 4,
      createdAt: "2026-12-18T07:58:12Z",
    },
    threeWayDiff: [
      {
        anchor: { kind: "text_lines", startLine: 2, endLine: 2 },
        baseText: "A",
        currentText: "B",
        proposedText: "C",
      },
    ],
    nextActions: ["merge_and_resubmit"],
  };
  fetcher.mockResolvedValue(Response.json(conflict, { status: 409 }));
  await expect(
    client(file, t, beginOpen().signal).save({
      ...base(t),
      contentType: "text/markdown",
      bodyUtf8: "C",
    }),
  ).rejects.toMatchObject({ status: 409, conflict });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it("sends an immutable patch reference on human acceptance and only the reason on rejection", async () => {
  const t = ticket(),
    api = client(file, t, beginOpen().signal);
  const patch: Suggestion = { ...base(t), patchId: "suggestion", ops: [], rationale: "改写" };
  fetcher
    .mockResolvedValueOnce(
      Response.json({
        ok: true,
        patchId: patch.patchId,
        status: "accepted",
        newRevision: { parentRevisionId: t.revisionId, revisionNo: t.revisionNo + 1 },
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        ok: true,
        patchId: patch.patchId,
        status: "rejected",
        appliedRevisionId: null,
        mainRevisionMutated: false,
        currentRevisionId: t.revisionId,
      }),
    );
  await api.review(patch, true);
  await api.review(patch, false, "需确认");
  expect(fetcher.mock.calls.map((c) => JSON.parse(String(c[1]?.body)))).toEqual([
    { mode: "human_accept", patchId: "suggestion", ...base(t) },
    { patchId: "suggestion", reason: "需确认" },
  ]);
});
it("never downgrades a refused stream to a second reader", async () => {
  const t = ticket();
  fetcher.mockResolvedValue(Response.json({ code: "DOC_ACCESS_REVOKED" }, { status: 403 }));
  const onFallback = vi.fn();
  await act(async () => {
    await expect(
      editors.mount(document.createElement("div"), t, { ...callbacks, onFallback }),
    ).rejects.toMatchObject({ status: 403 });
  });
  expect(onFallback).not.toHaveBeenCalled();
  expect(fetcher).toHaveBeenCalledOnce();
});
it("requires explicit verification even when an official plugin cannot load", async () => {
  const registry = new EditorPluginRegistry([
    {
      ...fallback,
      id: "primary",
      priority: 100,
      load: async () => {
        throw Error("unavailable");
      },
    },
    fallback,
  ]);
  await expect(
    registry.mount(
      document.createElement("div"),
      { ...ticket(), security_state: undefined },
      callbacks,
    ),
  ).rejects.toMatchObject({ code: "UNVERIFIED" });
  expect(fetcher).not.toHaveBeenCalled();
  expect(fallback.priority).toBe(10);
});
it("keeps a same-host signed media URL out of native player sources", () => {
  const t = ticket("read");
  expect(signedMedia({ ...t, mediaStreamUrl: `${location.origin}/stream/v1.a.b` })).toBeUndefined();
});
it("accepts a distinct media_stream UUID and rejects malformed media ticket ids", () => {
  const t = ticket("read");
  const payload = btoa(
    JSON.stringify({
      o: "org",
      s: "digest",
      t: "11111111-1111-4111-8111-111111111101",
      e: Math.floor(Date.now() / 1000) + 120,
    }),
  )
    .replaceAll("=", "")
    .replaceAll("/", "_")
    .replaceAll("+", "-");
  const mediaStreamUrl = `http://doc-stream.localhost:54135/stream/v1.${payload}.${"Z".repeat(43)}`;
  expect(signedMedia({ ...t, mediaStreamUrl })?.url).toBe(mediaStreamUrl);
  const invalid = btoa(
    JSON.stringify({
      o: "org",
      s: "digest",
      t: "not-an-id",
      e: Math.floor(Date.now() / 1000) + 120,
    }),
  ).replaceAll("=", "");
  expect(
    signedMedia({ ...t, mediaStreamUrl: mediaStreamUrl.replace(payload, invalid) }),
  ).toBeUndefined();
});
it("uses the read-only offline adapter after a verified editor bundle failure", async () => {
  const registry = new EditorPluginRegistry([
    {
      ...fallback,
      id: "primary",
      priority: 100,
      load: async () => {
        throw Error("offline");
      },
    },
    fallback,
  ]);
  fetcher.mockResolvedValue(new Response("fixture"));
  const onFallback = vi.fn();
  await act(async () => {
    const handle = await registry.mount(
      document.createElement("div"),
      { ...ticket(), ext: "doc" },
      { ...callbacks, onFallback },
    );
    cleanup = () => handle.dispose();
    expect(await handle.getPendingSavePayload()).toBeNull();
  });
  expect(onFallback).toHaveBeenCalledOnce();
});
it("stops fetching verified 206 media parts on the first revocation", async () => {
  const t = { ...ticket("read"), sizeBytes: 1048577 };
  fetcher
    .mockResolvedValueOnce(
      new Response(new Uint8Array(1048576), {
        status: 206,
        headers: { "Content-Range": "bytes 0-1048575/1048577" },
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  const append = vi.fn(async () => {});
  await expect(mediaChunks(t, beginOpen().signal, append)).rejects.toMatchObject({ status: 403 });
  expect(append).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls.map((c) => new Headers(c[1]?.headers).get("range"))).toEqual([
    "bytes=0-1048575",
    "bytes=1048576-1048576",
  ]);
  expect(fetcher.mock.calls.every((c) => c[1]?.credentials === "omit")).toBe(true);
});
it("clears detached canvases, native media and object URLs in the same call", () => {
  const section = document.body.appendChild(document.createElement("section")),
    canvas = section.appendChild(document.createElement("canvas")),
    video = section.appendChild(document.createElement("video"));
  video.src = "blob:demo";
  const pause = vi.spyOn(video, "pause").mockImplementation(() => {}),
    load = vi.spyOn(video, "load").mockImplementation(() => {});
  const revoke = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override revokeObjectURL = revoke;
    },
  );
  clearContent(section);
  expect(section.isConnected).toBe(false);
  expect(canvas.width).toBe(0);
  expect(video.hasAttribute("src")).toBe(false);
  expect(pause).toHaveBeenCalledOnce();
  expect(load).toHaveBeenCalledOnce();
  expect(revoke).toHaveBeenCalledWith("blob:demo");
});
it("round trips Markdown headings, links, local images, tables and code through ProseMirror", () => {
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const content = markdownHtml(
    "# 标题\n\n[链接](https://example.invalid/)\n\n![图](" +
      png +
      ")\n\n| A | B |\n| --- | --- |\n| 一 | 二 |\n\n~~~js\nconst x = 1\n~~~",
  );
  const editor = new Editor({ content, extensions });
  try {
    const saved = toMarkdown(editor);
    const reopened = markdownHtml(saved);
    expect(reopened).toContain("<h1>标题");
    expect(reopened).toContain("<table>");
    expect(reopened).toContain('href="https://example.invalid/"');
    expect(reopened).toContain(png);
    expect(reopened).toContain("const x = 1");
    editor.commands.insertContent("编辑");
    expect(editor.commands.undo()).toBe(true);
    expect(toMarkdown(editor)).toBe(saved);
    expect(editor.commands.redo()).toBe(true);
  } finally {
    editor.destroy();
  }
});
it("blocks remote raster sources and active markup", () => {
  expect(raster("data:image/png;base64,AAAA")).toBe(false);
  expect(
    markdownHtml("![远端](https://example.invalid/image.png)\n\n<img src=x onerror=alert(1)>"),
  ).not.toMatch(/<img|onerror|example.invalid/);
});
it("edits CodeMirror text and sends a line anchor with the original immutable base", async () => {
  const t = { ...ticket(), ext: "json", detectedMime: "application/json" };
  const container = document.body.appendChild(document.createElement("div"));
  fetcher.mockResolvedValue(new Response('{\n"x":1\n}'));
  const onSelectionChange = vi.fn();
  const handle = await act(async () =>
    editors.mount(container, t, { ...callbacks, onSelectionChange }),
  );
  cleanup = () => handle.dispose();
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(container.querySelector(".cm-content")).toBeTruthy();
  });
  const view = EditorView.findFromDOM(container.querySelector(".cm-content")!)!;
  await act(async () =>
    view.dispatch({ changes: { from: 6, to: 7, insert: "2" }, selection: { anchor: 2, head: 7 } }),
  );
  expect(onSelectionChange).toHaveBeenCalledWith(
    { kind: "text_lines", startLine: 2, endLine: 2, startCol: 0, endCol: 5 },
    '"x":2',
  );
  expect(await handle.getPendingSavePayload()).toEqual({
    ...base(t),
    contentType: "application/json",
    bodyUtf8: '{\n"x":2\n}',
  });
  await act(async () => handle.freezeReadOnly("降权"));
  expect(await handle.getPendingSavePayload()).toBeNull();
});
it.each([0, 90, 180, 270] as const)(
  "restores normalized PDF coordinates after %i degree rotation",
  (angle) => {
    const r = region({ x: 0.75, y: 0.5 }, { x: 0.25, y: 0.125 }, 2, 0);
    const rect = r.rects[0]!;
    expect(rotateRect(rotateRect(rect, 0, angle), angle, 0)).toEqual(rect);
    expect(r.unit).toBe("normalized_page_0_1");
  },
);
it("reopens a pdf-lib copy with page and region annotations and the same source hash", async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage([300, 200]);
  const src = await pdf.save(),
    digest = () => createHash("sha256").update(src).digest("hex"),
    before = digest();
  const copy = await annotatedCopy(src, [
    { annotationId: "a", body: "整页", anchor: { kind: "pdf_page", page: 1 } },
    {
      id: "b",
      bodyMd: "选区",
      anchor: region({ x: 0, y: 0.2 }, { x: 0.8, y: 0.4 }, 1, 90),
    },
  ]);
  const result = await PDFDocument.load(copy);
  const notes = result.getPage(0).node.Annots()!;
  expect(notes.size()).toBe(2);
  expect(notes.lookup(1, PDFDict).lookup(PDFName.of("Contents"), PDFHexString).decodeText()).toBe(
    "选区",
  );
  expect(digest()).toBe(before);
  expect((await PDFDocument.load(src)).getPage(0).node.Annots()?.size() ?? 0).toBe(0);
});
it("redacts raw revision identifiers and fingerprints", () => {
  expect(visibleLabel(`计划-33333333-3333-4333-8333-333333333303-${"a".repeat(64)}`)).not.toContain(
    "33333333",
  );
});
async function host(perm: Ticket["derivedPerm"], canDownload = false) {
  fetcher.mockImplementation(async (input, init) => {
    const path = String(input);
    if (path.endsWith("resolve-legacy")) return Response.json({ docId: "doc" });
    if (path.endsWith("tickets")) {
      const mode = JSON.parse(String(init?.body)).mode ?? perm;
      return Response.json({
        ok: true,
        ticket: {
          ...ticket(mode),
          canDownload,
          sizeBytes: new Blob(["# 机密正文"]).size,
          ticketId: `ticket-${fetcher.mock.calls.length}`,
          userAclEpoch: mode === "read" ? 5 : 4,
        },
      });
    }
    if (path.endsWith("annotations")) return Response.json({ annotations: [] });
    if (path.includes("patches")) return Response.json({ patches: [] });
    return new Response("# 机密正文");
  });
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const close = vi.fn();
  cleanup = () => root.unmount();
  await act(async () => root.render(<DocumentHostModal file={file} close={close} />));
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(document.querySelector(".ProseMirror")).toBeTruthy();
  });
  return close;
}
it("removes the actual editor width cap and preserves its content on a round trip", async () => {
  await host("edit");
  const reader = document.querySelector<HTMLElement>("[data-doc-reader]")!;
  const editor = reader.querySelector<HTMLElement>("[data-doc-editor]")!;
  expect(editor.style.maxWidth).toContain("--doc-line-width");
  for (const [label, limit] of [
    ["宽屏", "none"],
    ["标准", "920px"],
  ]) {
    await act(async () =>
      [...document.querySelectorAll("button")].find((b) => b.textContent === label)!.click(),
    );
    expect(reader.style.getPropertyValue("--doc-line-width")).toBe(limit);
    expect(reader.querySelector("[data-doc-editor]")).toBe(editor);
    expect(editor.textContent).toContain("机密正文");
  }
});
it("announces preparation, safe retry and completed save without disclosing an error path", async () => {
  await host("read", true);
  const write = vi.fn(),
    close = vi.fn();
  const choose = vi
    .fn()
    .mockRejectedValueOnce(new Error("private-path"))
    .mockResolvedValue({ createWritable: async () => ({ write, close }) });
  vi.stubGlobal("showSaveFilePicker", choose);
  const status = document.querySelector(
    "header [data-testid=doc-host-download-status][role=status][aria-live=polite]",
  )!;
  await act(async () => {
    document.querySelector<HTMLButtonElement>('[aria-label="下载原件"]')!.click();
    expect(status.textContent).toContain("请选择保存位置…");
  });
  expect(status.textContent).toContain("无法保存");
  expect(status.textContent).not.toContain("private-path");
  await act(async () => status.querySelector("button")!.click());
  expect(status.textContent).toContain("已保存文件");
  expect(write).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});
it("keeps the comment editor read-only and restores drawer focus before closing the host", async () => {
  const close = await host("comment");
  expect(document.querySelector(".ProseMirror")?.getAttribute("contenteditable")).toBe("false");
  const trigger = document.querySelector<HTMLButtonElement>('[aria-label="AI 协作"]')!;
  await act(async () => trigger.click());
  expect(document.body.textContent).toContain("提交批注");
  expect(document.body.textContent).not.toContain("保存新版本");
  expect(getComputedStyle(document.querySelector("[data-modal-body]")!).overflow).toBe("hidden");
  await act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
  expect(close).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(trigger);
});
it("reissues a fresh read ticket on a targeted downgrade and blanks all content on revoke", async () => {
  await host("edit");
  const old = Socket.last;
  await act(async () => old.event("revoke_read", "doc.acl:org:doc:other:session"));
  expect(document.body.textContent).toContain("机密正文");
  await act(async () => old.event("downgrade_readonly"));
  expect(old.close).toHaveBeenCalledOnce();
  expect(Socket.last).not.toBe(old);
  expect(document.body.textContent).toContain("只读");
  expect(document.querySelector(".ProseMirror")?.getAttribute("contenteditable")).toBe("false");
  await act(async () => {
    Socket.last.event("revoke_read");
    expect(document.body.textContent).not.toContain("机密正文");
    expect(document.querySelector("aside")).toBeNull();
  });
  expect(document.body.textContent).toContain("已撤销");
});
it("stops the active editor after losing the ACL socket", async () => {
  await host("edit");
  await act(async () => Socket.last.onclose?.());
  expect(document.querySelector(".ProseMirror")).toBeNull();
  expect(document.body.textContent).toContain("已停止写入");
});
it("stops a markdown editor on window offline", async () => {
  await host("edit");
  await act(async () => window.dispatchEvent(new Event("offline")));
  expect(document.querySelector(".ProseMirror")).toBeNull();
  expect(document.body.textContent).toContain("已停止写入");
});
async function torchHost() {
  liveDoc = "44431122-f91e-4f93-a7aa-9350c1698329";
  const expiresAt = new Date(Date.now() + 60000).toISOString();
  const collab = {
    engine: "yjs" as const,
    mode: "edit" as const,
    capabilities: ["view", "edit", "presence"],
    expiresAt,
    sessionUrl: `/api/v1/torchling/documents/${liveDoc}/collab/session`,
    limits: { maxDocumentBytes: 8388608 },
  };
  fetcher.mockImplementation(async (input) => {
    const path = String(input);
    if (path.endsWith("tickets"))
      return Response.json({
        ok: true,
        ticket: {
          ...ticket("edit"),
          docId: liveDoc,
          fileName: "纪要.torchdoc",
          ext: "torchdoc",
          detectedMime: "text/plain",
          saveUrl: undefined,
          contentUrl: `/api/v1/torchling/doc-stream/${liveDoc}/content?rev=rev3`,
          annotationsUrl: `/api/v1/torchling/doc-stream/${liveDoc}/annotations`,
          wsRevokeChannel: {
            topic: `doc.acl:org:${liveDoc}:member:session`,
            subscriptionToken: "B".repeat(43),
          },
          collab,
          ticketId: `ticket-${fetcher.mock.calls.length}`,
        },
      });
    if (path.endsWith("/collab/session"))
      return Response.json({
        ok: true,
        roomId: "fa018122-f91e-4f93-a7aa-9350c1698329",
        token: "C".repeat(43),
        expiresAt,
        collab,
      });
    if (path.endsWith("annotations")) return Response.json({ annotations: [] });
    return new Response("");
  });
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  cleanup = () => root.unmount();
  await act(async () =>
    root.render(
      <DocumentHostModal
        file={{
          url: "/api/files/torchdoc",
          name: "纪要.torchdoc",
          size: 42,
          space: "demo",
          docId: liveDoc,
        }}
        close={vi.fn()}
      />,
    ),
  );
  await vi.waitFor(() => expect(collabSocket).toBeDefined());
  const other = new Y.Doc();
  const paragraph = new Y.XmlElement("paragraph");
  const text = new Y.XmlText();
  other.getXmlFragment("default").insert(0, [paragraph]);
  paragraph.setAttribute("blockId", "p");
  paragraph.insert(0, [text]);
  text.insert(0, "原文");
  await act(async () => {
    Y.applyUpdate(collabSocket!.document, Y.encodeStateAsUpdate(other), "provider");
    collabSocket!.onAuthenticated({ scope: "read-write" });
    collabSocket!.onSynced({ state: true });
  });
  await vi.waitFor(() => expect(document.querySelector(".ProseMirror")).toBeTruthy());
  return { other, text };
}
it("keeps a torchdoc editor mounted through window offline and ACL socket retry", async () => {
  await torchHost();
  await act(async () => window.dispatchEvent(new Event("offline")));
  expect(document.querySelector(".ProseMirror")).toBeTruthy();
  expect(document.body.textContent).toContain("原文");
  await act(async () => Socket.last.onclose?.());
  expect(document.querySelector(".ProseMirror")).toBeTruthy();
  expect(document.body.textContent).not.toContain("已停止写入");
});
it("still blanks a torchdoc editor when read access is revoked", async () => {
  await torchHost();
  await act(async () => Socket.last.event("revoke_read"));
  expect(document.querySelector(".ProseMirror")).toBeNull();
  expect(document.body.textContent).toContain("已撤销");
});
it("retries a dropped torchdoc ACL socket without calling disconnect", async () => {
  const disconnect = vi.fn();
  const op = beginOpen();
  liveDoc = "doc";
  subscribe(ticket(), op.signal, vi.fn(), disconnect, undefined, true);
  Socket.last.onopen?.();
  Socket.last.onmessage?.({
    data: JSON.stringify({
      type: "subscribed",
      topic: ticket().wsRevokeChannel.topic,
      docId: "doc",
    }),
  });
  const first = Socket.last;
  await act(async () => first.onclose?.());
  expect(disconnect).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(Socket.last).not.toBe(first), { timeout: 4000 });
  op.cancel();
});
it.each([1008, 4000, 4999])("disconnects immediately on ACL socket close %s", async (code) => {
  const disconnect = vi.fn();
  const op = beginOpen();
  liveDoc = "doc";
  subscribe(ticket(), op.signal, vi.fn(), disconnect, undefined, true);
  Socket.last.onopen?.();
  Socket.last.onmessage?.({
    data: JSON.stringify({
      type: "subscribed",
      topic: ticket().wsRevokeChannel.topic,
      docId: "doc",
    }),
  });
  const first = Socket.last;
  await act(async () => first.onclose?.({ code } as CloseEvent));
  expect(disconnect).toHaveBeenCalledOnce();
  await new Promise((resolve) => setTimeout(resolve, 1200));
  expect(Socket.last).toBe(first);
  op.cancel();
});
it("disconnects a persist ACL socket after the retry window expires", async () => {
  const disconnect = vi.fn();
  const op = beginOpen();
  liveDoc = "doc";
  const soon = { ...ticket(), expiresAt: new Date(Date.now() + 1500).toISOString() };
  subscribe(soon, op.signal, vi.fn(), disconnect, undefined, true);
  Socket.last.onopen?.();
  Socket.last.onmessage?.({
    data: JSON.stringify({
      type: "subscribed",
      topic: soon.wsRevokeChannel.topic,
      docId: "doc",
    }),
  });
  await act(async () => Socket.last.onclose?.());
  expect(disconnect).not.toHaveBeenCalled();
  Socket.auto = false;
  await vi.waitFor(() => expect(disconnect).toHaveBeenCalled(), { timeout: 4000 });
  op.cancel();
});
it("prevents redisplay when a downgrade returns an obsolete user epoch", async () => {
  await host("edit");
  fetcher.mockResolvedValueOnce(Response.json({ docId: "doc" })).mockResolvedValueOnce(
    Response.json({
      ok: true,
      ticket: { ...ticket("read"), ticketId: "stale", userAclEpoch: 4 },
    }),
  );
  await act(async () => Socket.last.event("downgrade_readonly"));
  expect(document.body.textContent).toContain("已失效");
  expect(document.querySelector(".ProseMirror")).toBeNull();
});
it("purges the host if an open drawer encounters a permission denial", async () => {
  await host("edit");
  fetcher.mockResolvedValueOnce(Response.json({ code: "DOC_ACCESS_REVOKED" }, { status: 403 }));
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-label="版本历史"]')!.click(),
  );
  expect(document.querySelector(".ProseMirror,aside")).toBeNull();
  expect(document.body.textContent).toContain("找不到该文档");
  expect(document.body.textContent).toContain("返回微盘");
  expect(document.body.textContent).toContain("返回工作台");
});
it("posts bodyMd and reads current and legacy annotations", async () => {
  const t = ticket("comment"),
    anchor = { kind: "pdf_page" as const, page: 1 };
  const annotation = { id: "note", bodyMd: "批注", anchor };
  fetcher.mockResolvedValue(Response.json({ annotation }));
  const result = await client(file, t, beginOpen().signal).annotate(anchor, "批注");
  expect(JSON.parse(String(fetcher.mock.calls[0]![1]?.body))).toEqual({
    revisionId: t.revisionId,
    anchor,
    bodyMd: "批注",
  });
  expect(annotationKey(result.annotation)).toBe("note");
  expect(annotationText(result.annotation)).toBe("批注");
  const old = { annotationId: "legacy", body: "原文", anchor };
  expect(annotationText(old)).toBe("原文");
  expect(annotationKey(old)).toBe("legacy");
});
it("fetches history and restores only through the cookie-free revision stream", async () => {
  const t = ticket(),
    api = client(file, t, beginOpen().signal);
  fetcher
    .mockResolvedValueOnce(Response.json({ revisions: [{ actorType: "system_convert" }] }))
    .mockResolvedValueOnce(Response.json({ ok: true }));
  expect((await api.revisions())[0]?.actorType).toBe("system_convert");
  await api.restore("rev2");
  expect(fetcher.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
    [`${prefix}revisions`, "GET"],
    [`${prefix}revisions/rev2/restore`, "POST"],
  ]);
  for (const [, init] of fetcher.mock.calls) {
    expect(init?.credentials).toBe("omit");
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${t.scopeToken}`);
  }
  expect(JSON.parse(String(fetcher.mock.calls[1]![1]?.body))).toEqual(base(t));
});
const head = {
  ...ticket(),
  ticketId: "fresh",
  scopeToken: "F".repeat(43),
  revisionId: "rev4",
  revisionNo: 4,
  etag: "etag4",
  saveUrl: `${prefix}revisions?fresh=1`,
};
const merged = { ...base(head), contentType: "text/markdown" as const, bodyUtf8: "合并" };
it("reissues a current edit ticket before submitting a merge", async () => {
  fetcher
    .mockResolvedValueOnce(Response.json({ ok: true, ticket: head }))
    .mockResolvedValueOnce(Response.json({ ok: true }));
  await client({ ...file, revisionId: "rev3" }, ticket(), beginOpen().signal).saveMerged(merged);
  expect(fetcher.mock.calls[0]![0]).toBe("/api/v1/torchling/documents/doc/tickets");
  expect(JSON.parse(String(fetcher.mock.calls[0]![1]?.body))).toEqual({ mode: "edit" });
  const [url, init] = fetcher.mock.calls[1]!;
  expect(url).toBe(head.saveUrl);
  expect(init?.credentials).toBe("omit");
  expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${head.scopeToken}`);
  expect(JSON.parse(String(init?.body))).toEqual(merged);
});
it.each([{ revisionId: "rev5" }, { etag: "changed" }, { ticketId: "ticket" }])(
  "blocks a stale merge without a second write %o",
  async (fields) => {
    fetcher.mockResolvedValue(Response.json({ ok: true, ticket: { ...head, ...fields } }));
    await expect(
      client(file, ticket(), beginOpen().signal).saveMerged(merged),
    ).rejects.toMatchObject({ status: 409 });
    expect(fetcher).toHaveBeenCalledOnce();
  },
);
it("allows ten seconds of future clock skew while retaining hard expiry", () => {
  const t = ticket(),
    op = beginOpen();
  expect(
    checkTicket(
      { ...t, expiresAt: new Date(Date.now() + 905000).toISOString() },
      t.docId,
      op.signal,
    ),
  ).toBeTruthy();
  expect(() =>
    checkTicket(
      { ...t, expiresAt: new Date(Date.now() + 920000).toISOString() },
      t.docId,
      op.signal,
    ),
  ).toThrow(DocumentError);
});
it("binds the WS subscription to the ticket and recognizes only the exact purge directive", async () => {
  await host("read");
  const socket = Socket.last;
  expect(JSON.parse(socket.send.mock.calls[0]![0])).toEqual({
    type: "subscribe",
    ticketId: "ticket-2",
    ...ticket().wsRevokeChannel,
  });
  const event = { topic: ticket().wsRevokeChannel.topic, docId: "doc" };
  await act(async () =>
    socket.onmessage?.({
      data: JSON.stringify({ ...event, clientDirective: "purge_and_blank_immediately_extra" }),
    }),
  );
  expect(document.querySelector(".ProseMirror")).toBeTruthy();
  await act(async () =>
    socket.onmessage?.({
      data: JSON.stringify({ ...event, clientDirective: "purge_and_blank_immediately" }),
    }),
  );
  expect(document.querySelector(".ProseMirror")).toBeNull();
});

it("pins task deliveries to their ticket and removes the isolated viewer on revocation without fetching a blob", async () => {
  vi.stubEnv("RAKAZO_PREVIEW_ORIGIN", "https://sandbox.invalid");
  try {
    fetcher.mockResolvedValueOnce(
      Response.json({
        ok: true,
        ticket: {
          ...ticket("read"),
          ext: "glb",
          fileName: "part.glb",
          isPinnedHistoricalRevision: true,
        },
      }),
    );
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    cleanup = () => root.unmount();
    await act(async () =>
      root.render(
        <DocumentHostModal
          file={{ name: "任务交付", size: 0, space: "demo", docId: "doc", revisionId: "rev3" }}
          close={vi.fn()}
        />,
      ),
    );
    const frame = document.querySelector("iframe")!;
    expect(frame.src).toContain("/file-preview/model.html#");
    expect(JSON.parse(String(fetcher.mock.calls[0]![1]!.body))).toEqual({ revisionId: "rev3" });
    expect(fetcher).toHaveBeenCalledOnce();
    await act(async () => Socket.last.event("revoke_read"));
    expect(frame.isConnected).toBe(false);
  } finally {
    vi.unstubAllEnvs();
  }
});
it("does not fall back to whole-file download when an isolated viewer cannot load", async () => {
  vi.stubEnv("RAKAZO_PREVIEW_ORIGIN", "https://sandbox.invalid");
  try {
    const fail = vi.fn(),
      fallback = vi.fn();
    const slot = document.createElement("div");
    await editors.mount(
      slot,
      { ...ticket("read"), ext: "zip" },
      { ...callbacks, onError: fail, onFallback: fallback },
    );
    slot.querySelector("iframe")!.dispatchEvent(new Event("error"));
    expect(fail).toHaveBeenCalledOnce();
    expect(slot.querySelector("iframe")).toBeNull();
    expect(fallback).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});

it("waits for a chat card click and keeps the native version and conversation through a denial", async () => {
  fetcher
    .mockResolvedValueOnce(
      Response.json({
        files: [
          {
            id: "file",
            docId: "doc",
            revisionId: "rev3",
            botId: "bot",
            conversationId: "chat",
            name: "part.glb",
            size: 32,
            mime: "model/gltf-binary",
          },
        ],
      }),
    )
    .mockResolvedValueOnce(Response.json({ code: "DOC_ACCESS_REVOKED" }, { status: 403 }));
  const root = createQueryRoot(document.body.appendChild(document.createElement("div")));
  cleanup = () => {
    root.unmount();
    root.queryClient.clear();
  };
  await act(async () =>
    root.render(
      <ChatFileZone draftOnly target="bot" url="/api/chat/uploads" space="demo">
        <span />
      </ChatFileZone>,
    ),
  );
  const button = await vi.waitFor(async () => {
    await act(async () => {});
    const card = document.querySelector<HTMLButtonElement>('button[aria-label="预览 part.glb"]');
    expect(card).toBeTruthy();
    return card!;
  });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(document.querySelector("iframe,canvas")).toBeNull();
  await act(async () => button.click());
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(document.body.textContent).toContain("找不到该文档");
    expect(document.body.textContent).toContain("返回微盘");
    expect(document.body.textContent).toContain("返回工作台");
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
  const [path, init] = fetcher.mock.calls[1]!;
  expect(path).toBe("/api/v1/torchling/documents/doc/tickets");
  expect(JSON.parse(String(init?.body))).toEqual({
    revisionId: "rev3",
    botId: "bot",
    conversationId: "chat",
  });
  expect(new Headers(init?.headers).get("x-rakazo-space-id")).toBe("demo");
});

it("freezes, replaces the socket and keeps the original intent on a peer refresh", async () => {
  await host("edit");
  const old = Socket.last;
  await act(async () => old.event("refresh"));
  expect(old.close).toHaveBeenCalledOnce();
  expect(Socket.last).not.toBe(old);
  const tickets = fetcher.mock.calls.filter(([path]) => String(path).endsWith("/tickets"));
  expect(tickets.length).toBe(2);
  expect(JSON.parse(String(tickets[1]?.[1]?.body)).mode).toBeUndefined();
  expect(document.querySelector(".ProseMirror")?.getAttribute("contenteditable")).toBe("true");
});
it("requires a matching subscribed confirmation before opening the editor", async () => {
  const ready = vi.fn(),
    op = beginOpen();
  subscribe(ticket(), op.signal, vi.fn(), vi.fn(), ready);
  Socket.last.onopen?.();
  Socket.last.onmessage?.({
    data: JSON.stringify({ type: "subscribed", topic: "wrong", docId: "doc" }),
  });
  expect(ready).not.toHaveBeenCalled();
  await Promise.resolve();
  expect(ready).toHaveBeenCalledOnce();
  op.cancel();
});
it("routes a collaborative spreadsheet at the limit without saveUrl, and larger sheets to read-only", () => {
  const t: Ticket = {
    ...ticket(),
    sizeBytes: 20971520,
    ext: "xlsx",
    saveUrl: undefined,
    detectedMime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    collab: {
      engine: "office",
      mode: "edit",
      capabilities: ["view", "edit"],
      expiresAt: new Date(Date.now() + 90000).toISOString(),
      limits: { maxDocumentBytes: 20971520 },
      sessionUrl: "/api/v1/torchling/documents/doc/collab/session",
    },
  };
  const signal = beginOpen().signal;
  expect(collaborativeEdit(checkTicket(t, t.docId, signal))).toBe(true);
  expect(editors.resolve(t)?.id).toBe("office-collab-adapter");
  const next = checkTicket({ ...t, sizeBytes: t.sizeBytes + 1 }, t.docId, signal);
  expect(next.derivedPerm).toBe("read");
  expect(next.collab).toBeUndefined();
  expect(editors.resolve(next)?.id).toBe("univer-sheet-adapter");
  expect(() => checkTicket({ ...t, isPinnedHistoricalRevision: true }, t.docId, signal)).toThrow(
    DocumentError,
  );
  expect(fetcher).not.toHaveBeenCalled();
});

it("keeps download available without reading a workbook over the local preview budget", async () => {
  const t = { ...ticket(), ext: "xlsx", sizeBytes: 33554433, canDownload: true };
  const container = document.createElement("div");
  const session = await editors.mount(container, t, callbacks);
  expect(container.textContent).toContain("可下载原件");
  expect(await session.getPendingSavePayload()).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
  session.dispose();
  expect(container.textContent).toBe("");
});

it("mounts Office from a single authenticated session without streaming the source or exposing the proof in the frame URL", async () => {
  const expiresAt = new Date(Date.now() + 60000).toISOString();
  const t: Ticket = {
    ...ticket(),
    ext: "docx",
    saveUrl: undefined,
    collab: {
      engine: "office",
      mode: "edit",
      capabilities: ["view", "edit"],
      sessionUrl: "/api/v1/torchling/documents/doc/collab/session",
      limits: { maxDocumentBytes: 1e6 },
      expiresAt,
    },
  };
  const origin = "https://host.example";
  const token = "x".repeat(43);
  fetcher.mockResolvedValueOnce(
    Response.json({
      ok: true,
      roomId: "11111111-1111-4111-8111-111111111111",
      expiresAt,
      token,
      collab: t.collab,
      origin,
      hostUrl: `${origin}/office-host`,
    }),
  );
  const signal = beginOpen().signal;
  const launch = await enterCollab({ ...file, botId: "bot", conversationId: "chat" }, t, signal);
  const container = document.createElement("div");
  document.body.append(container);
  const handle = await act(async () =>
    editors.mount(container, launch.ticket, { ...callbacks, signal, bootstrap: launch.bootstrap }),
  );
  cleanup = () => handle.dispose();
  await vi.waitFor(() =>
    expect(container.querySelector("iframe")?.src).toBe(`${origin}/office-host`),
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [path, init] = fetcher.mock.calls[0]!;
  expect(path).toBe(t.collab?.sessionUrl);
  expect(init).toMatchObject({
    credentials: "include",
    redirect: "error",
    method: "POST",
    cache: "no-store",
  });
  expect(JSON.parse(String(init?.body))).toEqual({ botId: "bot", conversationId: "chat" });
  expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${t.scopeToken}`);
  expect(JSON.stringify(launch.ticket.collab)).not.toContain(token);
  expect(container.querySelector('[data-testid="office-collab-loading"]')).toBeTruthy();

  const frame = container.querySelector("iframe")!;
  const frameWindow = frame.contentWindow;
  // Spoofed origin or mismatched sessionId must not dismiss the readiness overlay.
  await act(async () => {
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "https://evil.example",
        source: frameWindow,
        data: { type: "torchling.office.ready", sessionId: launch.ticket.ticketId },
      }),
    );
    window.dispatchEvent(
      new MessageEvent("message", {
        origin,
        source: frameWindow,
        data: { type: "torchling.office.ready", sessionId: "wrong-session" },
      }),
    );
  });
  expect(container.querySelector('[data-testid="office-collab-loading"]')).toBeTruthy();

  await act(async () => {
    window.dispatchEvent(
      new MessageEvent("message", {
        origin,
        source: frameWindow,
        data: { type: "torchling.office.ready", sessionId: launch.ticket.ticketId },
      }),
    );
  });
  expect(container.querySelector('[data-testid="office-collab-loading"]')).toBeNull();
});
it("batches native collab writes with flushDelay=40 and waits for both auth and sync before mounting editable focus", async () => {
  liveDoc = "44431122-f91e-4f93-a7aa-9350c1698329";
  const expiresAt = new Date(Date.now() + 60000).toISOString();
  const collab = {
    engine: "yjs" as const,
    mode: "edit" as const,
    capabilities: ["view", "edit", "presence"],
    expiresAt,
    sessionUrl: `/api/v1/torchling/documents/${liveDoc}/collab/session`,
    limits: { maxDocumentBytes: 8388608 },
  };
  fetcher.mockImplementation(async (input) => {
    const path = String(input);
    if (path.endsWith("tickets"))
      return Response.json({
        ok: true,
        ticket: {
          ...ticket("edit"),
          docId: liveDoc,
          fileName: "同编.torchdoc",
          ext: "torchdoc",
          detectedMime: "text/plain",
          saveUrl: undefined,
          contentUrl: `/api/v1/torchling/doc-stream/${liveDoc}/content?rev=rev3`,
          annotationsUrl: `/api/v1/torchling/doc-stream/${liveDoc}/annotations`,
          wsRevokeChannel: {
            topic: `doc.acl:org:${liveDoc}:member:session`,
            subscriptionToken: "B".repeat(43),
          },
          collab,
          ticketId: `ticket-${fetcher.mock.calls.length}`,
        },
      });
    if (path.endsWith("/collab/session"))
      return Response.json({
        ok: true,
        roomId: "fa018122-f91e-4f93-a7aa-9350c1698329",
        token: "C".repeat(43),
        expiresAt,
        collab,
      });
    if (path.endsWith("annotations")) return Response.json({ annotations: [] });
    return new Response("");
  });
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  cleanup = () => root.unmount();
  await act(async () =>
    root.render(
      <DocumentHostModal
        file={{
          url: "/api/files/torchdoc",
          name: "同编.torchdoc",
          size: 42,
          space: "demo",
          docId: liveDoc,
        }}
        close={vi.fn()}
      />,
    ),
  );
  await vi.waitFor(() => expect(collabSocket).toBeDefined());
  expect(collabSocket!.flushDelay).toBe(40);

  const seedDoc = new Y.Doc();
  const paragraph = new Y.XmlElement("paragraph");
  const yText = new Y.XmlText();
  seedDoc.getXmlFragment("default").insert(0, [paragraph]);
  paragraph.setAttribute("blockId", "p-first");
  paragraph.insert(0, [yText]);
  yText.insert(0, "初始");

  // If onSynced arrives BEFORE onAuthenticated, editor stays unmounted so nativeWriteGuard cannot swallow the first keystroke.
  await act(async () => {
    Y.applyUpdate(collabSocket!.document, Y.encodeStateAsUpdate(seedDoc), "provider");
    collabSocket!.onSynced({ state: true });
  });
  expect(document.querySelector(".ProseMirror")).toBeNull();

  // Once authentication completes, editor mounts immediately in editable mode and preserves first & subsequent local edits.
  await act(async () => {
    collabSocket!.onAuthenticated({ scope: "read-write" });
  });
  await vi.waitFor(() => expect(document.querySelector(".ProseMirror")).toBeTruthy());
  expect(document.querySelector(".ProseMirror")?.getAttribute("contenteditable")).toBe("true");

  // Simulate multiple keystrokes batched into 1 outgoing UpdateMessage and persisted as 1 stateSeq.
  await act(async () => {
    const frag = collabSocket!.document.getXmlFragment("default");
    const firstParagraph = frag.get(0) as Y.XmlElement;
    const textNode = firstParagraph.get(0) as Y.XmlText;
    textNode.insert(0, "首");
    textNode.insert(1, "字");
    collabSocket!.onOutgoingMessage?.({
      message: { type: 0, description: "A document update" },
    });
    collabSocket!.onStateless({ payload: JSON.stringify({ type: "persisted", stateSeq: 1 }) });
  });
  expect(document.querySelector(".ProseMirror")?.textContent).toContain("首字初始");
});
it("folds secondary preview actions into 更多工具 on a 390-wide viewport", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: String(query).includes("max-width: 700px"),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  await host("edit", true);
  expect(document.querySelector('[aria-label="更多工具"]')).toBeTruthy();
  expect(document.querySelector('[aria-label="下载原件"]')).toBeNull();
  expect(document.querySelector('[aria-label="AI 协作"]')).toBeNull();
  expect(document.querySelector("header")?.textContent).toContain("规范.md");
  expect(document.querySelector('[aria-label="关闭预览"]')).toBeTruthy();
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-label="更多工具"]')!.click(),
  );
  const menu = document.querySelector('[role="menu"][aria-label="更多工具"]');
  expect(menu).toBeTruthy();
  expect(menu?.querySelector('[aria-label="下载原件"]')).toBeTruthy();
  expect(menu?.querySelector('[aria-label="AI 协作"]')).toBeTruthy();
  expect(menu?.querySelector('[aria-label="版本历史"]')).toBeTruthy();
  expect(menu?.querySelector('[aria-label="更多"]')).toBeTruthy();
});
