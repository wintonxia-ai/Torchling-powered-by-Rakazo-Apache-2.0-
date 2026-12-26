// @vitest-environment jsdom
import { Blob, File } from "node:buffer";
import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { read, utils, write } from "@e965/xlsx";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { frameUrl, officeRequest } from "./adapters/docx-pptx-wopi-adapter";
import {
  csvSource,
  openSheet,
  SHEET_EDIT_LIMIT,
  sheetForceReadonly,
} from "./adapters/univer-sheet-adapter";
import { client } from "./api";
import { DocumentReferencesDrawer, TargetDocuments } from "./DocumentReferencesDrawer";
import { chunkPlan, digest, ResumableUploadBar, transfer } from "./ResumableUploadBar";
import { RevisionHistoryDrawer } from "./RevisionHistoryDrawer";
import { editors } from "./registry";
import type { Ticket } from "./types";

const MiB = 1048576;
const target = { ownerKind: "group_chat", ownerObjectId: "assembly", space: "team" } as const;
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("Blob", Blob);
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
function fixture(hidden = false) {
  const original = utils.book_new();
  const a = utils.aoa_to_sheet([
    ["工位", "数量"],
    ["一线", 6],
    ["二线", 9],
  ]);
  utils.cell_add_comment(a.B2, "请复核", "质控");
  utils.book_append_sheet(original, a, "数据");
  const b = utils.aoa_to_sheet([["小计", 0]]);
  b.B1.f = "'数据'!B2+'数据'!B3";
  utils.book_append_sheet(original, b, "汇总");
  if (hidden) utils.book_set_sheet_visibility(original, "汇总", 2);
  return new Uint8Array(write(original, { bookType: "xlsx", type: "array" }));
}
it("uses Univer to recalculate across sheets and keeps formulas, notes, filter and frozen panes on reopen", async () => {
  expect(() => openSheet(fixture(true), false, vi.fn())).toThrow();
  const bytes = fixture();
  const model = openSheet(bytes, false, vi.fn());
  try {
    await vi.waitFor(() => expect(model.values(1)[0]?.[1]?.v).toBe(15));
    model.edit(0, "B2", "8");
    await vi.waitFor(() => expect(model.values(1)[0]?.[1]?.v).toBe(17));
    model.freeze(0, true);
    const first = model.sheets[0]!;
    first.filter = { column: 0, value: "一线" };
    first.filterDirty = true;
    const output = model.encodeXlsx();
    const book = read(output, { type: "array" });
    expect(book.Sheets.汇总!.B1.f).toBe("'数据'!B2+'数据'!B3");
    expect(book.Sheets.汇总!.B1.v).toBe(17);
    expect(book.Sheets.数据!.B2.v).toBe(8);
    const again = openSheet(output, false, vi.fn());
    try {
      expect(again.sheets[0]?.notes.get("B2")).toContain("请复核");
      expect(again.sheets[0]?.freezeRows).toBe(1);
      expect(again.sheets[0]?.filter).toEqual(first.filter);
      await vi.waitFor(() => expect(again.values(1)[0]?.[1]?.v).toBe(17));
    } finally {
      again.dispose();
    }
  } finally {
    model.dispose();
  }
});
it("round-trips a BOM, quoted delimiter, line break, escaped quotes and both formula policies", async () => {
  const text = '\uFEFF物料;数量;金额\r\n"接头;""加强""\n型";4;=B2*12\r\n';
  const model = openSheet(new TextEncoder().encode(text), true, vi.fn());
  try {
    expect(model.sheets).toHaveLength(1);
    await vi.waitFor(() => expect(model.encodeCsv(false)).toBe(text.replace("=B2*12", "48")));
    expect(model.encodeCsv(true)).toBe(text);
    expect(read(model.encodeXlsx(), { type: "array" }).Sheets.Sheet1!.C2.f).toBe("B2*12");
  } finally {
    model.dispose();
  }
});
it("refuses invalid UTF-8 and incomplete quoted fields", () => {
  expect(() => csvSource(Uint8Array.of(255))).toThrow();
  expect(() => csvSource(new TextEncoder().encode('a,"b'))).toThrow();
});
const ticket: Ticket = {
  docId: "doc",
  ticketId: "key",
  ext: "docx",
  revisionId: "revision",
  revisionNo: 1,
  etag: "v1",
  fileName: "工序.docx",
  detectedMime: "application/octet-stream",
  sizeBytes: 12,
  namespace: "torchling-knowledge",
  sourceLabel: "质检",
  isPinnedHistoricalRevision: false,
  derivedPerm: "comment",
  canDownload: true,
  canShare: false,
  canDelete: false,
  canPromote: false,
  canConvertNative: true,
  canAiPropose: false,
  scopeToken: "A".repeat(43),
  globalAclEpoch: 1,
  userAclEpoch: 2,
  expiresAt: new Date(Date.now() + 600000).toISOString(),
  contentUrl: "/api/v1/torchling/doc-stream/doc/content",
  annotationsUrl: "/api/v1/torchling/doc-stream/doc/annotations",
  wsRevokeChannel: { topic: "doc.acl:org:doc:user:session", subscriptionToken: "B".repeat(43) },
};
it.each(["export-docx", "export-pptx", "convert-native"] as const)(
  "routes %s through the scoped stream with a fixed source revision",
  async (op) => {
    const fetcher = vi.fn(async (_url: string, _init: RequestInit) => new Response("ok"));
    vi.stubGlobal("fetch", fetcher);
    const source = { ...ticket, ext: op === "export-pptx" ? "pptx" : "docx" };
    await officeRequest(source, new AbortController().signal, op);
    const [url, options] = fetcher.mock.calls[0]!;
    expect(url).toBe(`/api/v1/torchling/doc-stream/doc/${op}`);
    expect(options.credentials).toBe("omit");
    expect(new Headers(options.headers).get("authorization")).toBe(`Bearer ${ticket.scopeToken}`);
    expect(JSON.parse(String(options.body))).toMatchObject({
      baseRevisionId: "revision",
      baseEtag: "v1",
    });
  },
);
it("keeps WOPI off without eligibility, blocks foreign URLs and prohibits exports after revocation", async () => {
  const network = vi.fn();
  vi.stubGlobal("fetch", network);
  const signal = new AbortController().signal;
  await expect(officeRequest(ticket, signal, "wopi")).rejects.toMatchObject({ status: 403 });
  await expect(
    officeRequest({ ...ticket, canDownload: false }, signal, "export-docx"),
  ).rejects.toMatchObject({ status: 403 });
  expect(
    frameUrl("https://other.invalid/api/v1/torchling/wopi/launch", {
      ...ticket,
      wopiEligible: true,
    }),
  ).toBeUndefined();
  expect(network).not.toHaveBeenCalled();
});
it("blocks WOPI while office collab is active and splits Univer at 20 MiB", async () => {
  const signal = new AbortController().signal;
  await expect(
    officeRequest(
      {
        ...ticket,
        wopiEligible: true,
        collab: {
          engine: "office",
          mode: "edit",
          capabilities: ["view", "edit"],
          sessionUrl: "/api/v1/torchling/documents/doc/collab/session",
          limits: { maxDocumentBytes: 536870912 },
          expiresAt: ticket.expiresAt,
        },
      },
      signal,
      "wopi",
    ),
  ).rejects.toMatchObject({ status: 403 });
  expect(SHEET_EDIT_LIMIT).toBe(20_971_520);
  expect(sheetForceReadonly(SHEET_EDIT_LIMIT)).toBe(false);
  expect(sheetForceReadonly(SHEET_EDIT_LIMIT + 1)).toBe(true);
});
it("negotiates the 512 MB boundary and rejects larger files before any read", () => {
  expect(chunkPlan(512 * MiB)).toEqual({ chunkSizeBytes: 8 * MiB, totalChunks: 64 });
  expect(chunkPlan(512 * MiB, 12)).toEqual({ chunkSizeBytes: MiB / 2, totalChunks: 1024 });
  expect(chunkPlan(512 * MiB, 32 * MiB).chunkSizeBytes).toBe(16 * MiB);
  expect(() => chunkPlan(512 * MiB + 1)).toThrow("文件为空或超过 512 MB");
  expect(() => chunkPlan(0)).toThrow("文件为空或超过 512 MB");
});
function sourceFile() {
  return new File([new Uint8Array(MiB + 17).fill(101)], "夹具.mp4") as unknown as globalThis.File;
}
async function session(file: globalThis.File) {
  return {
    uploadId: "upload",
    status: "open",
    expectedSizeBytes: file.size,
    expectedSha256: await digest(file),
    ...chunkPlan(file.size, MiB),
    receivedChunks: [0],
    expiresAt: new Date(Date.now() + 600000).toISOString(),
  };
}
it("resumes from server status, hashes just the missing tail, then completes once", async () => {
  const file = sourceFile();
  const state = await session(file);
  const network = vi.fn(async (path: string, options: RequestInit) => {
    if (path.endsWith("/status")) return Response.json(state);
    if (path.endsWith("/chunks/1")) {
      expect((options.body as Blob).size).toBe(17);
      expect(new Headers(options.headers).get("x-chunk-sha256")).toBe(
        createHash("sha256").update(new Uint8Array(17).fill(101)).digest("hex"),
      );
      return Response.json({ ok: true });
    }
    if (path.endsWith("/complete")) return Response.json({ docId: "new" });
    throw Error("unexpected request");
  });
  vi.stubGlobal("fetch", network);
  const job = { id: "local", uploadId: "upload", file, progress: 0, phase: "等待" as const };
  expect(await transfer(job, target, new AbortController().signal, vi.fn())).toMatchObject({
    docId: "new",
  });
  expect(network).toHaveBeenCalledTimes(3);
});
it("aborts a pending chunk when the group changes and never completes or posts to the new group", async () => {
  const file = sourceFile(),
    state = await session(file);
  const network = vi.fn(async (path: string, init: RequestInit) => {
    if (path.endsWith("/init")) return Response.json(state);
    if (path.endsWith("/abort")) return Response.json({ ok: true });
    return new Promise<Response>((_, reject) =>
      init.signal?.addEventListener("abort", () => reject(Error("aborted"))),
    );
  });
  vi.stubGlobal("fetch", network);
  const sent = vi.fn();
  const show = (id: string) =>
    root.render(
      <ResumableUploadBar
        target={{ ...target, ownerObjectId: id }}
        onUploaded={sent}
        label="群附件"
      />,
    );
  await act(async () => show("甲组"));
  const input = host.querySelector("input")!;
  Object.defineProperty(input, "files", { value: [file] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  await vi.waitFor(() => expect(network).toHaveBeenCalledTimes(2));
  await act(async () => show("乙组"));
  expect(network.mock.calls.map(([path]) => path.split("/").at(-1))).toEqual([
    "init",
    "1",
    "abort",
  ]);
  expect(sent).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain(file.name);
});
it("shows only references for the selected asset and redacts identifiers", async () => {
  const uuid = "12345678-1234-4123-a123-123456789abc";
  const row = {
    referenceId: "link",
    docId: "doc",
    targetKind: "work_delivery_t32",
    targetLabel: `工艺记录 ${uuid}`,
    batchNo: 2,
    businessVersion: 3,
    pinnedRevisionNo: 5,
    pinnedRevisionId: "pin",
    canRemove: false,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ references: [row, { ...row, docId: "other", targetLabel: "不可见目标" }] }),
    ),
  );
  await act(async () => root.render(<DocumentReferencesDrawer docId="doc" canDelete />));
  expect(host.textContent).toContain("第 2 批");
  expect(host.textContent).toContain("文档 v5");
  expect(host.textContent).not.toContain(uuid);
  expect(host.textContent).not.toMatch(/不可见目标|移除关联/);
});
it("routes every file surface into the existing host, directly or via its shared card", () => {
  const source = (path: string) =>
    readFileSync(`apps/web/src/components/doc-host/${path}.tsx`, "utf8");
  const surfaces = [
    "../../shell-v3/file-spaces/FilePane",
    "../../pages/settings/EnterpriseStandardsSettings",
    "../messages/ArtifactFileCard",
    "../../pages/space/ArtifactPreviewPane",
    "../../pages/shell/chat/BotSharedFiles",
    "../../pages/torchling/dialogue-files",
    "../../pages/torchling/groups/GroupsPane",
  ];
  for (const path of surfaces) expect(source(path)).toMatch(/<(DocumentHostModal|FileCard)\b/);
  expect(source("../rich-preview/RichFilePreviewModal")).toContain("<DocumentHostModal");
  expect(source(surfaces[0]!)).not.toContain("<Textarea");
  expect(source(surfaces[0]!)).not.toContain("GlbPreviewViewer");
  expect(source(surfaces[0]!)).toContain("revisionId: preview.revisionId");
  expect(source(surfaces[2]!)).not.toContain("<TorchlingModal");
  expect(source(surfaces[6]!)).toContain("<DynamicWorkCard");
});

it("opens a binary XLSX via the registry without decoding it as text", async () => {
  const t = { ...ticket, security_state: "verified" as const, ext: "xlsx", fileName: "成本.xlsx" };
  const blob = new Blob([fixture()]);
  const decode = vi.spyOn(blob, "text");
  const binary = vi.spyOn(blob, "arrayBuffer");
  const response = new Response();
  vi.spyOn(response, "blob").mockResolvedValue(blob as unknown as globalThis.Blob);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => response),
  );
  expect(editors.resolve(t)).toMatchObject({ priority: 100, id: "univer-sheet-adapter" });
  expect(editors.resolve({ ...t, ext: "csv" })?.priority).toBe(100);
  for (const ext of ["pptx", "docx"])
    expect(editors.resolve({ ...t, ext })).toMatchObject({
      priority: 90,
      id: "docx-pptx-wopi-adapter",
    });
  const handle = await act(async () =>
    editors.mount(host, t, {
      onDirtyChange: vi.fn(),
      onSaveRequested: vi.fn(),
      onSelectionChange: vi.fn(),
      onAuthRevoked: vi.fn(),
    }),
  );
  try {
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(binary).toHaveBeenCalled();
    });
    expect(decode).not.toHaveBeenCalled();
  } finally {
    await act(async () => handle.dispose());
  }
});
it("uses the same authorized response for both drawers and filters T32 by batch and version", async () => {
  const row = {
    docId: "doc",
    referenceId: "r",
    targetKind: "work_delivery_t32",
    targetId: "delivery",
    label: "验收说明",
    kindLabel: "任务交付",
    revisionNo: 4,
    pinnedRevisionId: "rev4",
    pinnedRevisionNo: 4,
    batchNo: 2,
    businessVersion: 3,
    canRemove: false,
  };
  const net = vi.fn(async (url: string) =>
    Response.json({
      ok: true,
      references: url.includes("?") ? [row, { ...row, batchNo: 1, referenceId: "other" }] : [row],
    }),
  );
  vi.stubGlobal("fetch", net);
  const api = client({ docId: "doc", name: "说明", size: 1 }, ticket, new AbortController().signal);
  await act(async () =>
    root.render(
      <>
        <RevisionHistoryDrawer
          api={api}
          run={vi.fn()}
          dirty={false}
          pending={false}
          references
          open={vi.fn()}
        />
        <DocumentReferencesDrawer docId="doc" />
        <TargetDocuments
          kind="work_delivery_t32"
          id="delivery"
          space="space"
          batch={2}
          version={3}
        />
      </>,
    ),
  );
  expect(net.mock.calls.filter(([url]) => url.endsWith("/doc/references"))).toHaveLength(2);
  expect(host.textContent).toContain("第 4 版");
  expect(host.textContent).toContain("文档 v4");
  expect(host.textContent?.match(/验收说明/g)).toHaveLength(2);
  expect(
    [...host.querySelectorAll("button")].filter((el) => el.textContent.includes("查看引用")),
  ).toHaveLength(1);
});
