import { crc32, deflateSync } from "node:zlib";
import type { CadPartKind, CadView } from "@rakazo/contracts/cad-preview";
import { cadView, cadViewAxes, createCadPreviewVectors } from "@rakazo/contracts/cad-preview";
import { expect, it } from "vitest";
import { checkCadOutput, validateCadPng, validateDxf, validateGlb } from "./cad-output.js";

const x = createCadPreviewVectors();
function glb(count = 3, extra = {}) {
  const data = JSON.stringify({
    asset: {
      version: "2.0",
      extras: { up: "Z", unit: "m", sourceToMetres: 1, tolerance: 0.1, ratio: 1 },
    },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ mode: 4, attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: 36, ...extra }],
    bufferViews: [{ byteLength: 36, buffer: 0 }],
    accessors: [
      { bufferView: 0, componentType: 5126, type: "VEC3", count, min: [0, 0, 0], max: [1, 1, 0] },
    ],
  });
  const length = Math.ceil(data.length / 4) * 4;
  const b = Buffer.alloc(28 + length + 36);
  b.write("glTF");
  b.writeUInt32LE(2, 4);
  b.writeUInt32LE(b.length, 8);
  b.writeUInt32LE(length, 12);
  b.write("JSON", 16);
  b.write(data.padEnd(length), 20);
  b.writeUInt32LE(36, 20 + length);
  b.write("BIN\0", 24 + length);
  b.writeFloatLE(1, 28 + length + 12);
  b.writeFloatLE(1, 28 + length + 28);
  return b;
}
function png(view: CadView) {
  function chunk(key: string, data: Buffer) {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length);
    b.write(key, 4);
    data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, -4)), b.length - 4);
    return b;
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", Buffer.from("00000002000000010802000000", "hex")),
    chunk("tEXt", Buffer.from(`axes\0${cadViewAxes[view].join(",")}`)),
    chunk("IDAT", deflateSync(Buffer.from([0, 0, 0, 0, 255, 255, 255]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
it("requires six oriented images, BOM provenance and a single verified GLB", () => {
  const f = new Map<CadPartKind, Buffer>([
    ["glb", glb()],
    ["bom", Buffer.from(JSON.stringify(x.bom))],
  ]);
  for (const view of cadView.options) f.set(view, png(view));
  const check = () => checkCadOutput(f, x.request.revisionId, x.manifest.generation, "model");
  expect(check().manifest.parts).toHaveLength(8);
  f.delete("top");
  expect(check).toThrow();
  f.set("top", png("top"));
  f.set("bom", Buffer.from(JSON.stringify({ ...x.bom, sourceRevisionId: x.manifest.generation })));
  expect(check).toThrow();
});
it("rejects external buffers, excessive counts, invalid floats, wrong view and truncation", () => {
  expect(() => validateGlb(glb(3, { uri: "https://example.invalid" }))).toThrow();
  expect(() => validateGlb(glb(1200003))).toThrow();
  const b = glb();
  b.writeFloatLE(NaN, b.length - 4);
  expect(() => validateGlb(b)).toThrow();
  expect(() => validateCadPng(png("left"), "right")).toThrow();
  expect(() => validateCadPng(png("left").subarray(0, -1), "left")).toThrow();
});
it("rejects unsafe or malformed DXF and bounds byte size", () => {
  validateDxf(Buffer.from(x.dxf));
  for (const b of [
    Buffer.from(x.dxf.replace("LINE", "XREF")),
    Buffer.from(x.dxf.slice(0, -5)),
    Buffer.alloc(15 * 2 ** 20 + 1),
  ])
    expect(() => validateDxf(b)).toThrow();
});
