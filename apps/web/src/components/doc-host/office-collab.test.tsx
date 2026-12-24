// @vitest-environment jsdom
import { utils, write } from "@e965/xlsx";
import { zipSync } from "fflate";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import OfficeCollabAdapter, {
  officeHostAllowed,
  officeMessageAllowed,
  officeSessionUrlAllowed,
} from "./adapters/office-collab-adapter";
import OfficeShadowReview from "./adapters/office-shadow-review";
import { LIMITS, openSheetBytes, readSheetWindow } from "./adapters/sheet-window.worker";
import {
  SHEET_EDIT_LIMIT,
  setSheetCircuitOpen,
  sheetForceReadonly,
} from "./adapters/univer-sheet-adapter";
import type { EditorProps, Ticket } from "./types";

const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  setSheetCircuitOpen(false);
  vi.unstubAllGlobals();
});

const ticket: Ticket = {
  docId: "doc",
  ticketId: "session-1",
  ext: "docx",
  revisionId: "revision",
  revisionNo: 1,
  etag: "v1etag12",
  fileName: "工序.docx",
  detectedMime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  sizeBytes: 12,
  namespace: "torchling-knowledge",
  sourceLabel: "质检",
  isPinnedHistoricalRevision: false,
  derivedPerm: "edit",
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
  saveUrl: "/save",
  annotationsUrl: "/api/v1/torchling/doc-stream/doc/annotations",
  wsRevokeChannel: { topic: "doc.acl:org:doc:user:session", subscriptionToken: "B".repeat(43) },
  collab: {
    engine: "office",
    mode: "edit",
    capabilities: ["view", "edit"],
    sessionUrl: "/api/v1/torchling/documents/doc/collab/session",
    limits: { maxDocumentBytes: 536870912 },
    expiresAt: new Date(Date.now() + 600000).toISOString(),
  },
};

function sampleXlsx(rows: string[][]) {
  const book = utils.book_new();
  utils.book_append_sheet(book, utils.aoa_to_sheet(rows), "总表");
  utils.book_append_sheet(book, utils.aoa_to_sheet([["第二页"]]), "明细");
  return new Uint8Array(write(book, { type: "buffer", bookType: "xlsx" }) as Buffer);
}

it("rejects wildcard hosts and mismatched postMessage source, origin or session", () => {
  expect(officeHostAllowed("https://docs.example/host", "*")).toBe(false);
  expect(officeHostAllowed("https://evil.example/host", "https://docs.example")).toBe(false);
  expect(officeHostAllowed("https://docs.example/host", "https://docs.example")).toBe(true);
  expect(officeHostAllowed("data:text/html,hi", "null")).toBe(false);
  expect(officeHostAllowed("blob:https://docs.example/1", "https://docs.example")).toBe(false);
  expect(officeSessionUrlAllowed("/api/v1/torchling/documents/doc/collab/session")).toBe(true);
  expect(officeSessionUrlAllowed("https://evil.example/api/v1/torchling/documents/doc")).toBe(
    false,
  );
  expect(officeSessionUrlAllowed("/api/v1/torchling/documents/doc/../secret")).toBe(false);
  expect(officeSessionUrlAllowed("/api/v1/torchling/documents//evil")).toBe(false);
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  const event = {
    origin: "https://docs.example",
    source: iframe.contentWindow,
    data: { sessionId: "session-1" },
  } as unknown as MessageEvent;
  expect(officeMessageAllowed(event, iframe, "https://docs.example", "session-1")).toBe(true);
  expect(officeMessageAllowed(event, iframe, "https://other.example", "session-1")).toBe(false);
  expect(
    officeMessageAllowed(
      { ...event, data: { sessionId: "other" } } as MessageEvent,
      iframe,
      "https://docs.example",
      "session-1",
    ),
  ).toBe(false);
  iframe.remove();
});

it("refuses same-origin host pages and never fetches a credentialed off-path sessionUrl", async () => {
  const fetchMock = vi.fn(async () =>
    Response.json({ hostUrl: `${location.origin}/office-host`, origin: location.origin }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const fail = vi.fn();
  const props = {
    ticket: {
      ...ticket,
      collab: {
        ...ticket.collab!,
        sessionUrl: "https://evil.example/steal" as NonNullable<Ticket["collab"]>["sessionUrl"],
      },
    },
    collab: {
      ...ticket.collab!,
      sessionUrl: "https://evil.example/steal" as NonNullable<Ticket["collab"]>["sessionUrl"],
    },
    callbacks: {
      onDirtyChange() {},
      onSelectionChange() {},
      onSaveRequested: async () => undefined,
      onAuthRevoked() {},
      onCollabRevoked() {},
      onCollabRefresh: async () => undefined,
      onCollabFreeze() {},
    },
    controls: {},
    signal: new AbortController().signal,
    blob: new Blob(),
    text: "",
    annotations: [],
    editable: true,
    fail,
  } satisfies EditorProps;
  await act(async () => {
    root.render(<OfficeCollabAdapter {...props} />);
  });
  expect(fetchMock).not.toHaveBeenCalled();
  expect(fail).toHaveBeenCalled();
  fetchMock.mockClear();
  fail.mockClear();
  await act(async () => {
    root.render(
      <OfficeCollabAdapter {...props} ticket={ticket} collab={ticket.collab} fail={fail} />,
    );
  });
  await vi.waitFor(() => expect(fail).toHaveBeenCalled());
  expect(host.querySelector("iframe")).toBeNull();
});

it("loads a controlled host and blanks the canvas after revoke", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        roomId: "room",
        token: "short",
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        hostUrl: "https://docs.example/office-host",
        origin: "https://docs.example",
      }),
    ),
  );
  const props = {
    ticket,
    collab: ticket.collab,
    callbacks: {
      onDirtyChange() {},
      onSelectionChange() {},
      onSaveRequested: async () => undefined,
      onAuthRevoked() {},
      onCollabRevoked() {},
      onCollabRefresh: async () => undefined,
      onCollabFreeze() {},
    },
    controls: {},
    signal: new AbortController().signal,
    blob: new Blob(),
    text: "",
    annotations: [],
    editable: true,
    fail: vi.fn(),
  } satisfies EditorProps;
  await act(async () => {
    root.render(<OfficeCollabAdapter {...props} />);
  });
  await vi.waitFor(() => expect(host.querySelector("iframe")).toBeTruthy());
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent("acl.revoked", {
        detail: {
          type: "acl.revoked",
          topic: "other-topic",
          docId: "other-doc",
          newGlobalAclEpoch: 3,
          kind: "revoke_read",
          clientDirective: "purge_and_blank_immediately",
        },
      }),
    );
  });
  expect(host.querySelector("iframe")).toBeTruthy();
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent("acl.revoked", {
        detail: {
          type: "acl.revoked",
          topic: ticket.wsRevokeChannel.topic,
          docId: ticket.docId,
          newGlobalAclEpoch: 3,
          kind: "revoke_read",
          clientDirective: "purge_and_blank_immediately",
        },
      }),
    );
  });
  expect(host.querySelector("iframe")).toBeNull();
  expect(host.textContent).not.toContain("正在载入");
});

it("shows expiry redo and requires human confirmation after the room closes", async () => {
  const redo = vi.fn();
  const confirm = vi.fn();
  await act(async () => {
    root.render(
      <OfficeShadowReview
        parentLabel="父快照"
        candidateLabel="候选"
        parentText="旧"
        candidateText="新"
        expired
        closed
        onRedo={redo}
        onConfirm={confirm}
      />,
    );
  });
  expect(host.textContent).toContain("父快照内容已变化");
  await act(async () => {
    host.querySelector("button")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(redo).toHaveBeenCalled();
});

it("splits Univer readonly mode strictly above 20 MiB and on circuit open", () => {
  expect(SHEET_EDIT_LIMIT).toBe(20_971_520);
  expect(sheetForceReadonly(20_971_519)).toBe(false);
  expect(sheetForceReadonly(20_971_520)).toBe(false);
  expect(sheetForceReadonly(20_971_521)).toBe(true);
  setSheetCircuitOpen(true);
  expect(sheetForceReadonly(12)).toBe(true);
});

it("reads dense XLSX windows from a real workbook and enforces the cell budget", () => {
  const bytes = sampleXlsx([
    ["工序", "负责人"],
    ["切割", "甲"],
  ]);
  const opened = openSheetBytes(bytes);
  expect("book" in opened).toBe(true);
  if (!("book" in opened) || !opened.book) return;
  const page = readSheetWindow(opened.book, { sheet: 0, row: 0, col: 0, rows: 10, cols: 10 });
  expect("cells" in page && page.cells?.[0]?.[0]).toBe("工序");
  expect("cells" in page && page.cells?.[1]?.[1]).toBe("甲");
  expect("names" in page && page.names).toEqual(["总表", "明细"]);
  const limited = readSheetWindow(
    opened.book,
    { sheet: 0, row: 0, col: 0, rows: 10, cols: 10 },
    { ...LIMITS, cells: 1 },
  );
  expect(limited).toMatchObject({ stopped: true, reason: "OVER_BUDGET" });
});

it("stops before XLSX parsing when a macro follows 5000 ZIP entries", () => {
  const entries: Record<string, Uint8Array> = {};
  for (let i = 0; i < LIMITS.entries; i++) entries[`entry-${i}`] = new Uint8Array();
  entries["xl/vbaProject.bin"] = new Uint8Array([1]);
  expect(openSheetBytes(zipSync(entries, { level: 0 }))).toEqual({
    stopped: true,
    reason: "OVER_BUDGET",
    canExport: true,
  });
});
