import { expect, it } from "vitest";
import { fixture } from "./glb-fixture.test-support";
import { MAX_GLB_BYTES, parseGlb } from "./glb-parser";

it.each([5121, 5123, 5125])(
  "reads %i indices, strided attributes, hierarchy and PBR factors",
  (type) => {
    const model = parseGlb(fixture(type).encode());
    expect(model).toMatchObject({
      nodes: 2,
      triangles: 1,
      materials: 1,
      size: [4, 3, 0],
      center: [5, 5.5, 5],
    });
    expect([...model.vertices.slice(0, 12)]).toEqual([3, 4, 5, 0, 0, 1, 0.5, 1, 0, 0.25, 0, 0]);
  },
);
it("supports non-indexed triangles, quaternions, flat normals and repeated meshes", () => {
  const { doc, encode } = fixture();
  Object.assign(doc, { meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
  doc.scenes = [{ nodes: [0, 2] }];
  doc.nodes.push({ mesh: 0, scale: [1, 1, 1] });
  Object.assign(doc.nodes[1] ?? {}, { rotation: [0, 0, 1, 0], translation: [-1, 0, 0] });
  const model = parseGlb(encode());
  expect(model.triangles).toBe(2);
  expect(model.size).toEqual([4, 4, 5]);
  expect(model.vertices[5]).toBe(1);
});
it.each([0, 4, 8, 12, 16, -88, -84])("rejects a corrupt header or chunk field at %i", (offset) => {
  const buffer = fixture().encode();
  new DataView(buffer).setUint32(
    offset < 0 ? buffer.byteLength + offset : offset,
    0xffffffff,
    true,
  );
  expect(() => parseGlb(buffer)).toThrow();
});
it("rejects oversized, truncated and invalid UTF-8 documents", () => {
  expect(() => parseGlb(new ArrayBuffer(MAX_GLB_BYTES + 1))).toThrow();
  const buffer = fixture().encode();
  expect(() => parseGlb(buffer.slice(0, -1))).toThrow();
  new Uint8Array(buffer)[20] = 255;
  expect(() => parseGlb(buffer)).toThrow();
});
it.each([
  ["cyclic hierarchy", { nodes: [{ children: [0] }] }],
  ["repeated parent", { scenes: [{ nodes: [0, 1] }] }],
  ["invalid reference", { nodes: [{ mesh: 100 }] }],
  ["deep hierarchy", { nodes: Array.from({ length: 160 }, (_, i) => ({ children: [i + 1] })) }],
  ["foreign buffer", { buffers: [{ byteLength: 78, uri: "data:," }] }],
  ["unsupported required extension", { extensionsRequired: ["KHR_draco_mesh_compression"] }],
  ["stride", { bufferViews: [{ buffer: 0, byteLength: 72, byteStride: 4 }] }],
  ["out of bounds view", { bufferViews: [{ buffer: 0, byteLength: 100000 }] }],
  ["alignment", { bufferViews: [{ buffer: 0, byteOffset: 2, byteLength: 72 }] }],
  ["fractional length", { buffers: [{ byteLength: 78.1 }] }],
  [
    "accessor count",
    { accessors: [{ bufferView: 0, type: "VEC3", count: 4294967295, componentType: 5126 }] },
  ],
  ["matrix and TRS", { nodes: [{ mesh: 0, matrix: Array(16).fill(1), scale: [1, 1, 1] }] }],
  ["PBR values", { materials: [{ emissiveFactor: [2, 1, 0] }] }],
  ["empty scene", { scenes: [{ nodes: [] }] }],
] as const)("rejects invalid %s", (_, patch) => {
  const { doc, encode } = fixture();
  Object.assign(doc, patch);
  expect(() => parseGlb(encode())).toThrow();
});
it("bounds repeated geometry independently of file size", () => {
  const { doc, encode } = fixture(5123, 700);
  Object.assign(doc, {
    nodes: Array.from({ length: 600 }, () => ({ mesh: 0 })),
    scenes: [{ nodes: Array.from({ length: 600 }, (_, i) => i) }],
  });
  expect(() => parseGlb(encode())).toThrow();
});
it("rejects out-of-range indices and nonfinite geometry", () => {
  const { bin, encode } = fixture();
  new DataView(bin).setUint16(72, 3, true);
  expect(() => parseGlb(encode())).toThrow();
  new DataView(bin).setUint16(72, 0, true);
  new DataView(bin).setFloat32(0, Infinity, true);
  expect(() => parseGlb(encode())).toThrow();
});
