// @vitest-environment jsdom
import type { Editor } from "@tiptap/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import TipTapDoc from "./adapters/tiptap-doc-adapter";
import type { EditorProps, Ticket } from "./types";

type Options = {
  name: string;
  url: string;
  token: string | (() => string | Promise<string>);
  document: Y.Doc;
  onAuthenticated: (arg: { scope: string }) => void;
  onSynced: (arg: { state: boolean }) => void;
  onStateless: (arg: { payload: string }) => void;
  onDisconnect: () => void;
  onAuthenticationFailed: () => void;
  onClose: () => void;
};
let socket: Options | undefined;
const destroyed = vi.fn();
vi.mock("@hocuspocus/provider", () => ({
  HocuspocusProvider: class {
    awareness: Awareness;
    constructor(options: Options) {
      this.awareness = new Awareness(options.document);
      socket = options;
    }
    destroy() {
      this.awareness.destroy();
      destroyed();
    }
  },
}));
const roomId = "fa018122-f91e-4f93-a7aa-9350c1698329";
const docId = "44431122-f91e-4f93-a7aa-9350c1698329";
const expiresAt = new Date(Date.now() + 60000).toISOString();
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ roomId, token: "short", expiresAt })),
  );
  document.body.append(host);
  root = createRoot(host);
  socket = undefined;
  destroyed.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
function props(): EditorProps {
  const ticket: Ticket = {
    docId,
    ticketId: "ticket",
    revisionId: "rev",
    revisionNo: 1,
    etag: "revision",
    fileName: "test.native",
    ext: "native",
    detectedMime: "text/plain",
    sizeBytes: 32,
    namespace: "torchling-knowledge",
    sourceLabel: "test",
    isPinnedHistoricalRevision: false,
    derivedPerm: "edit",
    canDownload: false,
    canShare: false,
    canDelete: false,
    canPromote: false,
    canConvertNative: false,
    canAiPropose: true,
    scopeToken: "long",
    globalAclEpoch: 1,
    userAclEpoch: 1,
    expiresAt: new Date(Date.now() + 120000).toISOString(),
    contentUrl: "/content",
    saveUrl: "/save",
    annotationsUrl: "/notes",
    wsRevokeChannel: { topic: "test", subscriptionToken: "subscription" },
  };
  return {
    ticket,
    collab: {
      engine: "yjs",
      mode: "edit",
      capabilities: ["edit", "presence"],
      expiresAt,
      sessionUrl: `/api/v1/torchling/documents/${docId}/collab/session`,
      limits: { maxDocumentBytes: 8388608 },
    },
    callbacks: {
      onDirtyChange: vi.fn(),
      onSelectionChange: vi.fn(),
      onSaveRequested: vi.fn(),
      onAuthRevoked: vi.fn(),
      onCollabFreeze: vi.fn(),
      onCollabRevoked: vi.fn(),
      onCollabRefresh: vi.fn(async () => {}),
    },
    controls: {},
    text: "no JSON should be parsed",
    annotations: [],
    signal: new AbortController().signal,
    editable: true,
    fail: vi.fn(),
    blob: new Blob(),
  };
}
const editor = () =>
  (host.querySelector(".ProseMirror") as HTMLElement & { editor: Editor }).editor;
async function open(scope = "read-write") {
  const p = props();
  await act(async () => root.render(<TipTapDoc {...p} />));
  await vi.waitFor(() => expect(socket).toBeDefined());
  const s = socket!;
  expect(host.querySelector(".ProseMirror")).toBeNull();
  const other = new Y.Doc();
  const paragraph = new Y.XmlElement("paragraph");
  const text = new Y.XmlText();
  other.getXmlFragment("default").insert(0, [paragraph]);
  paragraph.setAttribute("blockId", "p");
  paragraph.insert(0, [text]);
  text.insert(0, "original");
  await act(async () => {
    Y.applyUpdate(s.document, Y.encodeStateAsUpdate(other), "provider");
    s.onAuthenticated({ scope });
    s.onSynced({ state: true });
  });
  return { p, s, other, text };
}
it("preserves ordinary native whole-document editing without opening a session", async () => {
  const p = props();
  p.collab = undefined;
  p.text = JSON.stringify({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "original" }] }],
  });
  await act(async () => root.render(<TipTapDoc {...p} />));
  await act(async () => {
    editor().commands.insertContent("x");
  });
  expect(p.callbacks.onDirtyChange).toHaveBeenCalledWith(true);
  expect(p.controls.save?.()?.bodyUtf8).toContain("xoriginal");
  expect(editor().extensionManager.extensions.some((e) => e.name === "history")).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
});
it("uses a credential-free WSS path, shared fragment and a personal undo stack", async () => {
  const { p, s, other, text } = await open();
  expect(fetch).toHaveBeenCalledWith(
    p.collab!.sessionUrl,
    expect.objectContaining({
      method: "POST",
      credentials: "include",
      body: "{}",
      headers: expect.any(Headers),
    }),
  );
  const headers = vi.mocked(fetch).mock.calls[0]![1]!.headers as Headers;
  expect(headers.get("Authorization")).toBe("Bearer long");
  expect(headers.get("content-type")).toBe("application/json");
  expect(new URL(s.url).pathname).toBe("/api/v1/torchling/documents/collab/yjs");
  expect(new URL(s.url).search).toBe("");
  expect(typeof s.token).toBe("function");
  expect(await (s.token as () => Promise<string>)()).toBe("short");
  expect(editor().getText()).toBe("original");
  const names = editor().extensionManager.extensions.map((e) => e.name);
  expect(names).toContain("collaborationCursor");
  expect(names).not.toContain("history");
  await act(async () => {
    editor().commands.insertContentAt(1, "me");
    text.insert(text.length, "peer");
    Y.applyUpdate(s.document, Y.encodeStateAsUpdate(other), "provider");
    text.insert(text.length, "bot");
    Y.applyUpdate(s.document, Y.encodeStateAsUpdate(other), "bot");
    editor().commands.undo();
  });
  expect(editor().getText()).toBe("originalpeerbot");
  expect(p.callbacks.onDirtyChange).not.toHaveBeenCalled();
  expect(p.controls.save).toBeUndefined();
});
it("respects a lower server grant and destroys the view on lost authority", async () => {
  const { p, s } = await open("readonly");
  expect(editor().isEditable).toBe(false);
  await act(async () => p.controls.freeze?.());
  expect(destroyed).toHaveBeenCalledOnce();
  expect(s.document.isDestroyed).toBe(true);
  expect(host.textContent).toBe("");
});
it.each(["refresh", "downgrade_readonly", "downgrade_comment", "revoke_read"])(
  "purges state on %s",
  async (kind) => {
    const { p, s } = await open();
    const event = { type: "acl.revoked", kind, docId };
    await act(async () => s.onStateless({ payload: JSON.stringify(event) }));
    expect(s.document.isDestroyed).toBe(true);
    expect(destroyed).toHaveBeenCalledOnce();
    expect(host.textContent).toBe("");
    if (kind === "revoke_read") expect(p.callbacks.onCollabRevoked).toHaveBeenCalledWith(event);
    else expect(p.callbacks.onCollabRefresh).toHaveBeenCalledWith(event);
  },
);
it("keeps the editor mounted across a transient disconnect and merges offline edits", async () => {
  const { p, s, other, text } = await open();
  await act(async () => {
    editor().commands.insertContentAt(1, "me");
    s.onDisconnect();
  });
  expect(host.querySelector(".ProseMirror")).toBeTruthy();
  expect(s.document.isDestroyed).toBe(false);
  expect(destroyed).not.toHaveBeenCalled();
  expect(p.callbacks.onCollabFreeze).not.toHaveBeenCalled();
  expect(host.textContent).toContain("连接中断，正在重连，本地编辑将在恢复后自动同步");
  await act(async () => {
    editor().commands.insertContent("离线续打");
    text.insert(text.length, "远端");
    Y.applyUpdate(s.document, Y.encodeStateAsUpdate(other), "provider");
    s.onAuthenticated({ scope: "read-write" });
    s.onSynced({ state: true });
  });
  expect(editor().getText()).toContain("离线续打");
  expect(editor().getText()).toContain("远端");
  expect(host.querySelector(".ProseMirror")).toBeTruthy();
});
it("mints a fresh one-time token on reconnect and ends on 401, 403 or room mismatch", async () => {
  const { p, s } = await open();
  const first = await (s.token as () => Promise<string>)();
  expect(first).toBe("short");
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ roomId, token: "next-token", expiresAt }));
  expect(await (s.token as () => Promise<string>)()).toBe("next-token");
  expect(fetch).toHaveBeenCalledTimes(2);
  vi.mocked(fetch).mockResolvedValueOnce(new Response("no", { status: 401 }));
  await expect((s.token as () => Promise<string>)()).rejects.toBeTruthy();
  expect(p.callbacks.onCollabFreeze).toHaveBeenCalledWith("authentication");
  expect(s.document.isDestroyed).toBe(true);
});
it("ends immediately when a reconnect session returns 403 or a different room", async () => {
  const first = await open();
  await (first.s.token as () => Promise<string>)();
  vi.mocked(fetch).mockResolvedValueOnce(new Response("no", { status: 403 }));
  await expect((first.s.token as () => Promise<string>)()).rejects.toBeTruthy();
  expect(first.p.callbacks.onCollabFreeze).toHaveBeenCalledWith("authentication");
  await act(async () => root.unmount());
  root = createRoot(host);
  socket = undefined;
  const second = await open();
  await (second.s.token as () => Promise<string>)();
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({
      roomId: "aaaaaaaa-f91e-4f93-a7aa-9350c1698329",
      token: "other",
      expiresAt,
    }),
  );
  await expect((second.s.token as () => Promise<string>)()).rejects.toBeTruthy();
  expect(second.p.callbacks.onCollabFreeze).toHaveBeenCalledWith("authentication");
  expect(second.s.document.isDestroyed).toBe(true);
});
it("locks writing immediately after a hot permission downgrade or auth failure", async () => {
  const { p, s } = await open();
  await act(async () => s.onAuthenticated({ scope: "readonly" }));
  expect(editor().isEditable).toBe(false);
  await act(async () => {
    editor().commands.insertContent("脏写");
  });
  expect(editor().getText()).toBe("original");
  await act(async () => s.onAuthenticationFailed());
  expect(p.callbacks.onCollabFreeze).toHaveBeenCalledWith("authentication");
  expect(s.document.isDestroyed).toBe(true);
  expect(host.querySelector(".ProseMirror")).toBeNull();
});
