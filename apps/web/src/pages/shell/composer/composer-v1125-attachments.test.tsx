// @vitest-environment jsdom

import type { Bot, ComputerStatus, Me, ThreadSnapshot } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { authorizedArtifact, waitHost } from "../../../components/doc-host/artifact-host-fixture";
import { attachmentPickerAccept } from "../../../lib/composer/attachment-picker-accept";
import type { PageSession } from "../../../lib/pages/pages";
import { createPageSession } from "../../../lib/pages/pages";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import type { createSpaceRpc } from "../../../lib/query/rpc";
import { useComposerActions } from "./use-composer-actions";

vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, "");
  return {
    useLingui: () => ({ t, i18n: { locale: "zh-CN" } }),
    Trans: ({ children }: { children: ReactNode }) => children,
  };
});
vi.mock("@lingui/core/macro", () => ({
  t: (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, ""),
}));
vi.mock("../../../lib/composer/prepare-image", () => ({
  canPrepareImage: () => false,
  prepareImage: async (file: File) => file,
}));

import { ArtifactFileCard } from "../../../components/messages/ArtifactFileCard";

let root: ReturnType<typeof createQueryRoot>;
let latest: ReturnType<typeof useComposerActions>;
let me: Me | null;
let pageSession: PageSession;

const activeBotId = { current: "bot-1" as string | undefined };
const activeGroupId = { current: undefined as string | undefined };
const botsRef = { current: [] as Bot[] };
const terminalRunReceipts = { current: new Set<string>() };
const computerRef = { current: null as ComputerStatus | null };
const refreshThreadRef = { current: async () => ({}) as ThreadSnapshot };
const refreshGroupThreadRef = { current: async () => ({}) as ThreadSnapshot };

const fakeRpc = {
  bots: { list: vi.fn() },
  aiConsent: { allow: vi.fn(), status: vi.fn() },
  routines: { testRun: vi.fn() },
  artifacts: { create: vi.fn() },
  threads: { get: vi.fn(), send: vi.fn(), sendWithRoutines: vi.fn(), retry: vi.fn() },
} as unknown as ReturnType<typeof createSpaceRpc>;

function Harness() {
  latest = useComposerActions({
    rpc: fakeRpc,
    pageSession,
    activeId: "bot-1",
    inGroup: false,
    groupId: undefined,
    activeBotId,
    activeGroupId,
    botsRef,
    bootstrapMe: me,
    activeSnapshot: null,
    navigate: vi.fn() as never,
    refreshBots: async () => undefined,
    refreshThreadRef,
    refreshGroupThreadRef,
    updateSnapshot: () => undefined,
    terminalRunReceipts,
    computerRef,
    commitComputer: () => undefined,
    clearReadBoundary: () => undefined,
    flushPendingBrowserNotifications: () => undefined,
  });
  return null;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  me = { userId: "u-1", spaceId: "space-1", maxAttachmentsPerMessage: 30 } as Me;
  pageSession = createPageSession();
  activeBotId.current = "bot-1";
  activeGroupId.current = undefined;
  root = createQueryRoot(document.createElement("div"));
  act(() => root.render(<Harness />));
});

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("accepts V1.12.5 light-preview, 3D, and V1.13.5 read-only engineering attachments without skipping", () => {
  const files = [
    new File(["v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"], "[QA-TEST] 500kW储能柜体模型.obj", {
      type: "",
    }),
    new File(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], "[QA-TEST] 电气一次图简图.svg", {
      type: "image/svg+xml",
    }),
    new File(["a,b\n1,2\n"], "table.csv", { type: "text/csv" }),
    new File(["PK"], "bundle.zip", { type: "application/x-zip-compressed" }),
    new File(["glTF"], "cabinet.glb", { type: "" }),
    new File(["{}"], "cabinet.gltf", { type: "application/json" }),
    new File(["solid s\nendsolid s\n"], "bracket.stl", { type: "application/octet-stream" }),
    new File(["newmtl m\nKd 1 1 1\n"], "cabinet.mtl", { type: "text/plain" }),
    new File(["PK"], "housing.3mf", { type: "application/zip" }),
    new File(["PK"], "invoice.ofd", { type: "" }),
    new File(["II*\0"], "scan.tif", { type: "image/tiff" }),
    new File(["II*\0"], "scan.tiff", { type: "" }),
    new File(["ftypheic"], "photo.heic", { type: "" }),
    new File(["ftypmif1"], "photo.heif", { type: "" }),
    new File(["PK"], "mindmap.xmind", { type: "" }),
    new File(["<mxfile/>"], "topology.drawio", { type: "text/xml" }),
    new File(["0\nEOF\n"], "floorplan.dxf", { type: "text/plain" }),
    new File(["ISO-10303-21;"], "assembly.step", { type: "" }),
    new File(["ISO-10303-21;"], "part.stp", { type: "" }),
    new File(["iges"], "surface.iges", { type: "" }),
    new File(["iges"], "surface.igs", { type: "" }),
    new File(["ISO-10303-21;"], "building.ifc", { type: "" }),
    new File(["PK"], "diagram.vsdx", { type: "" }),
    new File(["From: a@b.test\n\nhi"], "mail.eml", { type: "message/rfc822" }),
    new File(["cfb"], "mail.msg", { type: "" }),
    new File(["7z"], "archive.7z", { type: "" }),
    new File(["Rar!"], "archive.rar", { type: "" }),
    new File(["cfb"], "schedule.mpp", { type: "" }),
  ];

  let accepted = false;
  act(() => {
    accepted = latest.onAttachmentPick(files);
  });

  expect(accepted).toBe(true);
  expect(latest.attachmentNotice).toBeNull();
  expect(latest.activePendingAttachments.map((item) => item.file.name)).toEqual(
    files.map((file) => file.name),
  );
  // SVG / TIFF / HEIC must stay non-inline attachments (no raw browser <img> preview URL).
  for (const item of latest.activePendingAttachments) {
    expect(item.previewUrl).toBeUndefined();
  }
});

it("skips dangerous executable and active script formats (.exe/.bat/.sh/.html/.js)", () => {
  const blocked = [
    new File(["MZ"], "installer.exe", { type: "application/octet-stream" }),
    new File(["@echo off"], "run.bat", { type: "text/plain" }),
    new File(["#!/bin/sh"], "deploy.sh", { type: "text/plain" }),
    new File(["<html><script>alert(1)</script></html>"], "phish.html", { type: "text/html" }),
    new File(["alert(1)"], "payload.js", { type: "text/javascript" }),
  ];

  let accepted = true;
  act(() => {
    accepted = latest.onAttachmentPick(blocked);
  });

  expect(accepted).toBe(false);
  expect(latest.activePendingAttachments).toHaveLength(0);
  expect(latest.attachmentNotice).toContain("installer.exe");
  expect(latest.attachmentNotice).toContain("run.bat");
  expect(latest.attachmentNotice).toContain("deploy.sh");
  expect(latest.attachmentNotice).toContain("phish.html");
  expect(latest.attachmentNotice).toContain("payload.js");
});

it("advertises V1.12.5 and V1.13.5 extensions in desktop file picker accept list without HTML or scripts", () => {
  const accept = attachmentPickerAccept("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140");
  for (const ext of [
    ".svg",
    ".obj",
    ".mtl",
    ".stl",
    ".glb",
    ".gltf",
    ".3mf",
    ".ofd",
    ".tif",
    ".tiff",
    ".heic",
    ".heif",
    ".xmind",
    ".drawio",
    ".csv",
    ".zip",
    ".dxf",
    ".step",
    ".stp",
    ".iges",
    ".igs",
    ".ifc",
    ".vsdx",
    ".eml",
    ".msg",
    ".7z",
    ".rar",
    ".mpp",
  ]) {
    expect(accept).toContain(ext);
  }
  expect(accept).not.toContain("text/html");
  expect(accept).not.toContain(".html");
  expect(accept).not.toContain(".exe");
  expect(accept).not.toContain(".js");
});

it("forwards x-rakazo-space-id when opening a chat ArtifactFileCard via resolve-legacy", async () => {
  const network = authorizedArtifact("col1,col2\n1,2\n", "text/csv", false);
  const container = document.createElement("div");
  document.body.append(container);
  const cardRoot = createRoot(container);
  try {
    await act(async () =>
      cardRoot.render(
        <ArtifactFileCard
          space="space-proj-9"
          target={{ botId: "bot-1" }}
          artifactId="art-csv-1"
          name="metrics.csv"
          mimeType="text/csv"
          size={14}
        />,
      ),
    );
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Preview metrics.csv"]')
        ?.click(),
    );
    await waitHost('[role="dialog"]');
    const resolveCall = network.mock.calls.find(([url]) =>
      String(url).endsWith("/api/v1/torchling/documents/resolve-legacy"),
    );
    expect(resolveCall).toBeDefined();
    const headers = new Headers(resolveCall?.[1]?.headers);
    expect(headers.get("x-rakazo-space-id")).toBe("space-proj-9");
    expect(JSON.parse(String(resolveCall?.[1]?.body))).toEqual({
      url: "/api/v1/torchling/artifacts/art-csv-1",
    });
  } finally {
    await act(async () => cardRoot.unmount());
    container.remove();
  }
});
