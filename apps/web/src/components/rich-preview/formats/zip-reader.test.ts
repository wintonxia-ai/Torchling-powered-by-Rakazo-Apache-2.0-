import { strToU8, zipSync } from "fflate";
import { expect, it, vi } from "vitest";
import { openZip } from "./zip-reader";

function source(bytes: Uint8Array) {
  const read = vi.fn(
    async (offset: number, length: number) => bytes.slice(offset, offset + length).buffer,
  );
  const controller = new AbortController();
  return { zip: openZip({ read }, bytes.length, controller.signal), read, controller };
}
const text = strToU8("预览内容");
function mutate(
  edit: (data: DataView, pos: number, end: number) => void,
  bytes = zipSync({ "a.txt": text }),
) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const end = bytes.length - 22;
  edit(v, v.getUint32(end + 16, true), end);
  return source(bytes).zip;
}

it("reads the EOCD tail, a segmented central directory and only the selected member", async () => {
  const files: Record<string, Uint8Array> = {
    "large.bin": new Uint8Array(700000),
    "笔记.txt": text,
  };
  for (let i = 0; i < 3000; i++) files[`${i}-${"x".repeat(80)}`] = new Uint8Array();
  const bytes = zipSync(files, { level: 0 });
  const { zip, read } = source(bytes);
  expect(read).not.toHaveBeenCalled();
  const list = await zip.list();
  expect(list).toHaveLength(3002);
  expect(read.mock.calls[0]?.slice(0, 2)).toEqual([bytes.length - 65557, 65557]);
  expect(read.mock.calls.length).toBeGreaterThan(2);
  expect(read.mock.calls.every(([at, n]) => at >= 700000 && n <= 262144)).toBe(true);
  list[1]!.size = 0;
  expect(await zip.readEntry("笔记.txt")).toEqual(text);
  expect(read.mock.calls.every(([at]) => at >= 700000)).toBe(true);
});
it("allows a maximum-length comment and checks both stored and deflated payloads", async () => {
  const original = zipSync({ note: text });
  const bytes = new Uint8Array(original.length + 65535);
  bytes.set(original);
  bytes.fill(255, original.length - 2);
  const { zip } = source(bytes);
  expect(await zip.readEntry("note")).toEqual(text);
});
it.each(["/a", "C:/a", "a\\b", "../a", "a/../b", "./a", "a//b", "x:stream"])(
  "rejects unsafe name %s",
  async (path) => {
    await expect(source(zipSync({ [path]: text })).zip.list()).rejects.toThrow();
  },
);
it("rejects duplicate names after normalization and nested archives", async () => {
  await expect(source(zipSync({ É: text, "e\u0301": text })).zip.list()).rejects.toThrow();
  await expect(
    source(zipSync({ nested: zipSync({ file: text }) })).zip.readEntry("nested"),
  ).rejects.toThrow();
});
it.each([
  ["multi-disk", 4, 1],
  ["central disk", 6, 1],
  ["ZIP64 entry sentinel", 10, 65535],
  ["entry count", 10, 5001],
] as const)("rejects %s", async (_, at, value) => {
  await expect(
    mutate((v, _p, end) => {
      v.setUint16(end + at, value, true);
      if (at === 10) v.setUint16(end + 8, value, true);
    }).list(),
  ).rejects.toThrow();
});
it.each([
  ["symlink", 38, 0xa1ff0000],
  ["encrypted", 8, 1],
  ["split entry", 34, 1],
  ["ZIP64 offset", 42, 0xffffffff],
  ["packed size", 20, 0xffffffff],
  ["ratio", 24, 10000],
  ["member size", 24, 33554433],
] as const)("rejects %s before fetching data", async (_, at, value) => {
  await expect(mutate((v, p) => v.setUint32(p + at, value, true)).list()).rejects.toThrow();
});
it("rejects total expansion over 128 MiB at a legal individual ratio", async () => {
  const files: Record<string, Uint8Array> = {};
  for (let i = 0; i < 5; i++) files[`f${i}`] = new Uint8Array(350000);
  const zip = mutate(
    (v, p) => {
      for (let i = 0; i < 5; i++) {
        v.setUint16(p + 10, 8, true);
        v.setUint32(p + 24, 32 * 1024 * 1024, true);
        p += 48;
      }
    },
    zipSync(files, { level: 0 }),
  );
  await expect(zip.list()).rejects.toThrow();
});
it("checks local headers, real output limits, CRC and short reads", async () => {
  await expect(mutate((v) => v.setUint16(6, 1, true)).readEntry("a.txt")).rejects.toThrow();
  await expect(
    mutate((v, p) => {
      v.setUint32(p + 24, 1, true);
      v.setUint32(22, 1, true);
    }).readEntry("a.txt"),
  ).rejects.toThrow();
  await expect(
    mutate((v, p) => {
      v.setUint32(p + 16, 1, true);
      v.setUint32(14, 1, true);
    }).readEntry("a.txt"),
  ).rejects.toThrow();
  const { read, zip } = source(zipSync({ file: text }));
  read.mockResolvedValueOnce(new ArrayBuffer(1));
  await expect(zip.list()).rejects.toThrow();
});
it("honors session and per-request cancellation", async () => {
  const { zip, controller, read } = source(zipSync({ file: text }));
  await expect(zip.readEntry("file", AbortSignal.abort())).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
  await zip.list();
  controller.abort();
  await expect(zip.readEntry("file")).rejects.toThrow();
});
