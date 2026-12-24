// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { inspectIfcHeader, parseIfcJob } from "./ifc.worker";
import { bim } from "./index";

const ifc4 = `ISO-10303-21;
HEADER;
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCWALL('2O2Fr$t4X7Zf8NOew3FLOH',$,'Wall',$,$,$,$,$,$);
#2=IFCBUILDINGSTOREY('1O2Fr$t4X7Zf8NOew3FLOH',$,'L1',$,$,$,$,$,.ELEMENT.,0.);
ENDSEC;
END-ISO-10303-21;
`;

it("accepts IFC4 headers and reads GlobalId categories", () => {
  const meta = inspectIfcHeader(new TextEncoder().encode(ifc4));
  expect(meta.schema).toBe("IFC4");
  expect(meta.products.some((p) => p.category === "IFCWALL" && p.globalId)).toBe(true);
});

it("rejects IFCZIP, unsupported schema and missing wasm as a one-shot degrade", async () => {
  expect(() => inspectIfcHeader(Uint8Array.of(0x50, 0x4b, 0x03, 0x04))).toThrow(/IFCZIP/);
  const old = ifc4.replace("IFC4", "IFC2X2");
  expect(() => inspectIfcHeader(new TextEncoder().encode(old))).toThrow(/IFC2X3/);
  const reply = await parseIfcJob({ file: new TextEncoder().encode(ifc4).buffer });
  expect(reply).toMatchObject({ degrade: true });
});

it("degrades bim when tools are missing without injecting Buffer", async () => {
  const before = globalThis.Buffer;
  const bytes = new TextEncoder().encode(ifc4);
  const root = document.createElement("div");
  const dispose = await bim.mount(
    root,
    { ext: "ifc", mime: "application/x-step", size: bytes.length, label: "a.ifc" },
    { read: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) },
    new AbortController().signal,
    () => undefined,
  );
  expect(root.textContent).toMatch(/未就绪|云端转换/);
  expect(globalThis.Buffer).toBe(before);
  dispose();
  const dir = dirname(fileURLToPath(import.meta.url));
  const index = readFileSync(join(dir, "index.ts"), "utf8");
  expect(index).not.toMatch(/(?:^|\n)import\s+(?!type\b)[^;]*from\s+["'][^"']*\.worker/);
  expect(index).toMatch(/\[copy, ifcJs, ifcWasm\]/);
  const worker = readFileSync(join(dir, "ifc.worker.ts"), "utf8");
  expect(worker).not.toMatch(/\b(?:importScripts|import|fetch)\s*\(/);
  const reply = await parseIfcJob({
    file: bytes.buffer,
    ifcJs: new ArrayBuffer(1),
    ifcWasm: new ArrayBuffer(1),
  });
  expect(reply).toMatchObject({ degrade: true });
});
