// @vitest-environment jsdom
import { zlibSync } from "fflate";
import { expect, it, vi } from "vitest";
import { heicView, openTiff } from "./image";

function tiff(compression: number, little = true) {
  const pixels = Uint8Array.of(16, 128, 224);
  const data =
    compression === 32773
      ? Uint8Array.of(2, ...pixels)
      : compression === 8
        ? zlibSync(pixels)
        : pixels;
  const fields = [
    [256, 3],
    [257, 1],
    [258, 8],
    [259, compression],
    [262, 1],
    [273, 122],
    [277, 1],
    [278, 1],
    [279, data.length],
  ] as const;
  const file = new Uint8Array(122 + data.length);
  const v = new DataView(file.buffer);
  v.setUint16(0, little ? 0x4949 : 0x4d4d);
  v.setUint16(2, 42, little);
  v.setUint32(4, 8, little);
  v.setUint16(8, fields.length, little);
  fields.forEach(([key, value], i) => {
    const at = 10 + i * 12;
    v.setUint16(at, key, little);
    v.setUint16(at + 2, 3, little);
    v.setUint32(at + 4, 1, little);
    v.setUint16(at + 8, value, little);
  });
  file.set(data, 122);
  return file;
}
it.each([1, 32773, 8])("decodes both byte orders for TIFF compression %i", (compression) => {
  for (const little of [true, false]) {
    const image = openTiff(tiff(compression, little));
    expect(image.count).toBe(1);
    expect(Array.from(image.decode(0).rgba)).toEqual([
      16, 16, 16, 255, 128, 128, 128, 255, 224, 224, 224, 255,
    ]);
  }
});
it("rejects cyclic IFDs, out-of-range dimensions and excess output", () => {
  const cycle = tiff(1);
  cycle[118] = 8;
  expect(() => openTiff(cycle)).toThrow();
  const wide = tiff(1);
  wide[19] = 255;
  expect(() => openTiff(wide).decode(0)).toThrow();
  for (const code of [8, 32773]) {
    const small = tiff(code);
    small[18] = 1;
    expect(() => openTiff(small).decode(0)).toThrow();
  }
});
it("follows the next IFD without decoding every page", () => {
  const a = tiff(1),
    b = tiff(1);
  const bytes = new Uint8Array(a.length + b.length);
  bytes.set(a);
  bytes.set(b, a.length);
  bytes[118] = a.length + 8;
  bytes[a.length + 78] = a.length + 122;
  bytes[a.length + 122] = 42;
  const image = openTiff(bytes);
  expect(image.count).toBe(2);
  expect(image.decode(1).rgba[0]).toBe(42);
});

function heic(w = 2) {
  const box = (type: string, ...parts: Buffer[]) => {
    const b = Buffer.concat([Buffer.alloc(8), ...parts]);
    b.writeUInt32BE(b.length);
    b.write(type, 4);
    return b;
  };
  const dims = Buffer.alloc(12);
  dims.writeUInt32BE(w, 4);
  dims.writeUInt32BE(1, 8);
  return Buffer.concat([
    box("ftyp", Buffer.from("heic\0\0\0\0mif1heic")),
    box("meta", Buffer.alloc(4), box("iprp", box("ipco", box("ispe", dims)))),
    box("mdat", Buffer.from([1])),
  ]);
}
it("uses native HEIC decoding and explains the unsupported case", async () => {
  const root = document.createElement("div"),
    signal = new AbortController().signal;
  const probe = vi.fn().mockRejectedValue(new Error("unsupported"));
  vi.stubGlobal("createImageBitmap", probe);
  await heicView(root, heic(), signal);
  expect(probe).toHaveBeenCalledOnce();
  expect(root.textContent).toContain("无法解码");
  await expect(heicView(root, heic(100000), signal)).rejects.toThrow();
  expect(probe).toHaveBeenCalledOnce();
  vi.stubGlobal("createImageBitmap", undefined);
  await heicView(root, heic(), signal);
  expect(root.textContent).toContain("HEIC");
});
