import { afterEach, expect, it, vi } from "vitest";
import type { Ticket } from "../doc-host/types";
import { confirmPreviewDraft, registerDraftTarget } from "./preview-ai";

const ticket = {
  docId: "doc",
  revisionId: "v2",
  etag: "a",
  globalAclEpoch: 0,
  userAclEpoch: 1,
  canDownload: true,
  canShare: true,
  wsRevokeChannel: { topic: "doc.acl:org:doc:me:s" },
  expiresAt: new Date(Date.now() + 600000).toISOString(),
} as Ticket;
const signal = new AbortController().signal;
const result = { kind: "text", text: "外部资料", truncated: true, page: 2 } as const;
const target = () => registerDraftTarget({ space: "here", user: "me", label: "工程助手", append });
const append = vi.fn((_file: File) => true);
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
it("requires an explicit live destination and a second check before adding a UTF-8 draft", async () => {
  const t = target();
  try {
    const renew = vi.fn(async () => ticket);
    expect(await confirmPreviewDraft(result, "", ticket, "here", signal, renew)).toBe(false);
    expect(await confirmPreviewDraft(result, t.key, ticket, "elsewhere", signal, renew)).toBe(
      false,
    );
    expect(renew).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
    expect(await confirmPreviewDraft(result, t.key, ticket, "here", signal, renew)).toBe(true);
    expect(append).toHaveBeenCalledOnce();
    const file = append.mock.calls[0]!;
    expect(file[0].name).toBe("预览-第2页-已截断.txt");
    expect(await file[0].text()).toBe("外部资料");
  } finally {
    t.dispose();
  }
});
it("drops an approval on a changed revision, lost grant or switched composer", async () => {
  const t = target();
  for (const current of [
    { ...ticket, revisionId: "v3" },
    { ...ticket, canShare: false },
  ]) {
    await expect(
      confirmPreviewDraft(result, t.key, ticket, "here", signal, async () => current),
    ).rejects.toMatchObject({ status: 403 });
  }
  expect(
    await confirmPreviewDraft(result, t.key, ticket, "here", signal, async () => {
      t.dispose();
      return ticket;
    }),
  ).toBe(false);
  expect(append).not.toHaveBeenCalled();
});
it("adds rasterized pixels and discards the original screenshot bytes", async () => {
  const t = target();
  const bytes = new ArrayBuffer(45);
  const view = new DataView(bytes);
  [0x89504e47, 0x0d0a1a0a, 13, 0x49484452, 2, 1].forEach((v, i) => {
    view.setUint32(i * 4, v);
  });
  const bitmap = { width: 2, height: 1, close: vi.fn() };
  const canvas = {
    getContext: () => ({ drawImage: vi.fn() }),
    toBlob: (cb: (v: Blob) => void) => cb(new Blob(["pixels"])),
  };
  vi.stubGlobal("createImageBitmap", async () => bitmap);
  vi.stubGlobal("document", { createElement: () => canvas });
  try {
    await confirmPreviewDraft(
      { kind: "png", width: 2, height: 1, bytes },
      t.key,
      ticket,
      "here",
      signal,
      async () => ticket,
    );
    expect(append).toHaveBeenCalledWith(
      expect.objectContaining({ name: "预览截图.png", type: "image/png", size: 6 }),
    );
    expect(bitmap.close).toHaveBeenCalledOnce();
  } finally {
    t.dispose();
  }
});
