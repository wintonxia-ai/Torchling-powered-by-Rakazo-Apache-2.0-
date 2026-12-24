// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DxfViewer } from "./DxfViewer";
import { MAX_DXF_BYTES, parseDxf } from "./dxf.worker";
import type { FontSession } from "./dxf-fonts";
import { FONT_SHARDS, loadByof } from "./dxf-fonts";
import { drawingBounds, fitViewport, zoomAt } from "./dxf-scene";
import { cad2d } from "./index";

const line =
  "0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1\n21\n1\n0\nENDSEC\n0\nEOF\n";

const otto = Uint8Array.of(0x4f, 0x54, 0x54, 0x4f, 0, 1, 0, 0);

it("parses a bounded ASCII line DXF and fits the viewport", () => {
  const drawing = parseDxf(new TextEncoder().encode(line));
  expect(drawing.shapes).toHaveLength(1);
  expect(drawing.shapes[0]).toMatchObject({ kind: "line", layer: "0" });
  const view = fitViewport(drawingBounds(drawing), 400, 300);
  expect(view.scale).toBeGreaterThan(0);
  expect(zoomAt(view, 10, 10, 2).scale).toBeCloseTo(view.scale * 2);
});

it("rejects binary DXF, missing EOF, OLE and oversized input", () => {
  const binary = new Uint8Array(32);
  binary.set(new TextEncoder().encode("AutoCAD Binary DXF\r\n"));
  expect(() => parseDxf(binary)).toThrow(/二进制/);
  expect(() => parseDxf(new TextEncoder().encode(line.replace("0\nEOF\n", "")))).toThrow(/EOF/);
  expect(() => parseDxf(new TextEncoder().encode(line.replace("LINE", "OLE2FRAME")))).toThrow(
    /OLE/,
  );
  expect(() => parseDxf(new Uint8Array(MAX_DXF_BYTES + 1))).toThrow(/15 MiB/);
});

it("decodes GB18030 code page text and records unsupported entities", () => {
  const header =
    "0\nSECTION\n2\nHEADER\n9\n$DWGCODEPAGE\n3\nANSI_936\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nTEXT\n8\nA\n10\n0\n20\n0\n40\n2\n1\n墙\n0\nSPLINE\n8\nA\n0\nENDSEC\n0\nEOF\n";
  const drawing = parseDxf(new TextEncoder().encode(header));
  expect(drawing.encoding).toBe("gb18030");
  expect(drawing.warnings).toContain("unsupported_entity");
  expect(drawing.shapes.some((shape) => shape.kind === "text")).toBe(true);
});

it("stops recursive INSERT beyond depth 16", () => {
  const blocks = Array.from({ length: 18 }, (_, i) => {
    const name = `B${i}`;
    const next =
      i === 17
        ? "0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1\n21\n0\n"
        : `0\nINSERT\n8\n0\n2\nB${i + 1}\n10\n0\n20\n0\n`;
    return `0\nBLOCK\n2\n${name}\n${next}0\nENDBLK\n`;
  }).join("");
  const dxf = `0\nSECTION\n2\nBLOCKS\n${blocks}0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nINSERT\n8\n0\n2\nB0\n10\n0\n20\n0\n0\nENDSEC\n0\nEOF\n`;
  expect(() => parseDxf(new TextEncoder().encode(dxf))).toThrow(/16/);
});

it("truncates nested empty INSERT arrays at the expansion budget", () => {
  const blocks = Array.from({ length: 16 }, (_, i) => {
    const next = i === 15 ? "" : `0\nINSERT\n8\n0\n2\nB${i + 1}\n10\n0\n20\n0\n70\n8\n71\n8\n`;
    return `0\nBLOCK\n2\nB${i}\n${next}0\nENDBLK\n`;
  }).join("");
  const dxf = `0\nSECTION\n2\nBLOCKS\n${blocks}0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nINSERT\n8\n0\n2\nB0\n10\n0\n20\n0\n70\n8\n71\n8\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1\n21\n0\n0\nENDSEC\n0\nEOF\n`;
  const started = Date.now();
  expect(() => parseDxf(new TextEncoder().encode(dxf))).toThrow(/展开总量/);
  expect(Date.now() - started).toBeLessThan(2000);
});

it("allows a title-block URL in TEXT and still rejects BLOCK URLs", () => {
  const titled =
    "0\nSECTION\n2\nENTITIES\n0\nTEXT\n8\n0\n10\n0\n20\n0\n40\n2\n1\nhttps://example.com\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1\n21\n0\n0\nENDSEC\n0\nEOF\n";
  const drawing = parseDxf(new TextEncoder().encode(titled));
  expect(drawing.shapes.some((shape) => shape.kind === "text")).toBe(true);
  const blocked =
    "0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n2\nA\n3\nhttps://example.com\n0\nENDBLK\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1\n21\n0\n0\nENDSEC\n0\nEOF\n";
  expect(() => parseDxf(new TextEncoder().encode(blocked))).toThrow(/网址/);
});

it("requires a BYOF extension and does not repeat the session family", async () => {
  vi.stubGlobal(
    "FontFace",
    class {
      family: string;
      constructor(family: string) {
        this.family = family;
      }
      load() {
        return Promise.resolve(this);
      }
    },
  );
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { add() {}, delete() {}, check: () => true },
  });
  const session: FontSession = {
    family: "TorchlingCadSans",
    loaded: [],
    missingAsset: false,
    faces: [],
  };
  const signal = new AbortController().signal;
  await expect(loadByof(new File([otto], "evil.exe"), session, signal)).rejects.toThrow(/开放字体/);
  await expect(
    loadByof(new File([otto], "cad.ttf", { type: "application/javascript" }), session, signal),
  ).rejects.toThrow(/开放字体/);
  await loadByof(new File([otto], "cad.ttf"), session, signal);
  await loadByof(new File([otto], "cad.ttf"), session, signal);
  expect(session.family).toBe("TorchlingCadByof, TorchlingCadSans");
  vi.unstubAllGlobals();
});

it("keeps OFL faces until DxfViewer unmounts after a BYOF upload", async () => {
  const deleted: unknown[] = [];
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "FontFace",
    class {
      family: string;
      constructor(family: string) {
        this.family = family;
      }
      load() {
        return Promise.resolve(this);
      }
    },
  );
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: {
      add() {},
      delete(face: unknown) {
        deleted.push(face);
      },
      check: () => true,
    },
  });
  const tools = {
    summary: { route: "local" as const, warnings: [], parts: [] },
    asset: vi.fn(async () => otto.buffer.slice(0)),
    part: vi.fn(),
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const drawing = parseDxf(new TextEncoder().encode(line));
  const signal = new AbortController().signal;
  const emit = vi.fn();
  await act(async () => {
    root.render(createElement(DxfViewer, { drawing, tools, signal, emit }));
  });
  await vi.waitFor(() => expect(tools.asset).toHaveBeenCalledTimes(FONT_SHARDS.length));
  const input = host.querySelector("input[type=file]") as HTMLInputElement;
  const file = new File([otto], "cad.ttf");
  Object.defineProperty(input, "files", { value: [file] });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => {
    root.render(createElement(DxfViewer, { drawing, tools, signal, emit }));
  });
  expect(deleted).toHaveLength(0);
  act(() => root.unmount());
  expect(deleted.length).toBeGreaterThan(0);
  host.remove();
  vi.unstubAllGlobals();
});

it("degrades cad2d when tools are missing and keeps worker imports type-only", async () => {
  const before = globalThis.Buffer;
  const root = document.createElement("div");
  const src = {
    read: async () => new TextEncoder().encode(line).buffer,
  };
  const dispose = await cad2d.mount(
    root,
    { ext: "dxf", mime: "image/vnd.dxf", size: line.length, label: "a.dxf" },
    src,
    new AbortController().signal,
    () => undefined,
  );
  expect(root.textContent).toMatch(/未就绪|停止解析/);
  expect(globalThis.Buffer).toBe(before);
  dispose();
  const index = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "index.ts"), "utf8");
  expect(index).not.toMatch(/(?:^|\n)import\s+(?!type\b)[^;]*from\s+["'][^"']*\.worker/);
});

afterEach(() => {
  vi.unstubAllGlobals();
});
