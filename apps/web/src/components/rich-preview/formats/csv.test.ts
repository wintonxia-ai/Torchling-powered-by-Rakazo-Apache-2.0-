// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { openCsv } from "./csv";
import { formats } from "./index";

function source(bytes: Uint8Array) {
  const read = vi.fn(async (at: number, size: number) => bytes.slice(at, at + size).buffer);
  return { read };
}
const encode = (text: string) => new TextEncoder().encode(text);
const signal = new AbortController().signal;
it("falls back to GB18030 for GBK and honors manual encoding", async () => {
  const data = Uint8Array.of(
    0xd6,
    0xd0,
    0xce,
    0xc4,
    44,
    49,
    13,
    10,
    0xb1,
    0xb1,
    0xbe,
    0xa9,
    44,
    50,
  );
  for (const encoding of [undefined, "gbk"] as const) {
    const csv = await openCsv(source(data), data.length, signal, encoding);
    expect(csv.index.encoding).toBe(encoding ?? "gb18030");
    expect(await csv.window(0, 0, 2, 2)).toEqual([
      ["中文", "1"],
      ["北京", "2"],
    ]);
  }
  await expect(openCsv(source(data), data.length, signal, "utf-8")).rejects.toThrow();
});
it("detects BOMs, quoted CRLF, escaped quotes and sparse windows", async () => {
  for (const bom of ["utf8", "utf16le"] as const) {
    const text = `\uFEFF"列一";"列二"\r\n${Array.from({ length: 200 }, (_, i) => `"第${i}行";"a""b\r\nc"`).join("\r\n")}`;
    const data = new Uint8Array(Buffer.from(text, bom));
    const csv = await openCsv(source(data), data.length, signal);
    expect(csv.index.rows).toBe(201);
    expect(csv.index.offsets).toHaveLength(4);
    expect(await csv.window(0, 0, 1, 1)).toEqual([["列一"]]);
    expect(await csv.window(127, 0, 2, 2)).toEqual([
      ["第126行", 'a"b\r\nc'],
      ["第127行", 'a"b\r\nc'],
    ]);
    expect(await csv.window(64, 1, 1, 1)).toEqual([['a"b\r\nc']]);
  }
});
it("retains quote state when doubled quotes span consecutive Range reads", async () => {
  const data = encode(`a,b\r\n"${"x".repeat(262137)}""\n终",ok\r\n3,4`);
  const src = source(data);
  const csv = await openCsv(src, data.length, signal);
  expect(src.read.mock.calls[1]?.[0]).toBe(262144);
  expect(csv.index.rows).toBe(3);
  expect(await csv.window(1, 1, 2, 1)).toEqual([["ok"], ["4"]]);
});
it("renders formulas and HTML as literal text and clears on abort", async () => {
  const data = encode("=1+2,<img src=x>");
  const root = document.createElement("div"),
    controller = new AbortController();
  const dispose = await formats.mount(
    root,
    { ext: "csv", mime: "text/csv", label: "表", size: data.length },
    source(data),
    controller.signal,
    vi.fn(),
  );
  expect(root.querySelector("td")?.textContent).toBe("=1+2");
  expect(root.querySelector("img")).toBeNull();
  expect(root.textContent).toContain("<img src=x>");
  controller.abort();
  expect(root.childNodes).toHaveLength(0);
  dispose();
});
it("does not silently reinterpret broken UTF-8 BOM and malformed quotes", async () => {
  for (const bytes of [Uint8Array.of(239, 187, 191, 0xd6, 0xd0), encode('a,"未闭合')])
    await expect(openCsv(source(bytes), bytes.length, signal)).rejects.toThrow();
});
