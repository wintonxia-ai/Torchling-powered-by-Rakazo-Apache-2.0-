// A single interleaved triangle, authored here for both the parser and viewer tests.
export function fixture(indexType = 5123, repeats = 1) {
  const width = indexType === 5121 ? 1 : indexType === 5123 ? 2 : 4;
  const count = 3 * repeats;
  const bin = new ArrayBuffer(72 + Math.ceil((width * count) / 4) * 4);
  new Float32Array(bin, 0, 18).set([0, 0, 0, 0, 0, 1, 2, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1]);
  const indices = new DataView(bin);
  for (let i = 0; i < count; i++) indices.setUint8(72 + i * width, i % 3);
  const doc = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: 72 + count * width }],
    bufferViews: [
      { buffer: 0, byteLength: 72, byteStride: 24 },
      { buffer: 0, byteOffset: 72, byteLength: count * width },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", byteOffset: 12 },
      { bufferView: 1, componentType: indexType, count, type: "SCALAR" },
    ],
    materials: [
      {
        pbrMetallicRoughness: { baseColorFactor: [0.5, 1, 0, 1] },
        emissiveFactor: [0.125, 0, 0],
        extensions: { KHR_materials_emissive_strength: { emissiveStrength: 2 } },
      },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }] }],
    nodes: [
      { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 4, 5, 1], children: [1] },
      { mesh: 0, scale: [2, 3, 1] },
    ],
    scenes: [{ nodes: [0] }],
  };
  function encode() {
    const json = new TextEncoder().encode(JSON.stringify(doc));
    const size = Math.ceil(json.length / 4) * 4,
      offset = 20 + size;
    const bytes = new Uint8Array(offset + 8 + bin.byteLength);
    new Uint32Array(bytes.buffer, 0, 5).set([0x46546c67, 2, bytes.byteLength, size, 0x4e4f534a]);
    bytes.fill(32, 20, offset);
    bytes.set(json, 20);
    new Uint32Array(bytes.buffer, offset, 2).set([bin.byteLength, 0x004e4942]);
    bytes.set(new Uint8Array(bin), offset + 8);
    return bytes.buffer;
  }
  return { doc, bin, encode };
}
