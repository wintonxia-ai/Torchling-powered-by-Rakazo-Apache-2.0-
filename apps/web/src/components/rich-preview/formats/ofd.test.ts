// @vitest-environment jsdom
import { strToU8, zipSync } from "fflate";
import { expect, it, vi } from "vitest";
import { formats } from "./index";
import { openOfd } from "./ofd";
import { openZip } from "./zip-reader";

function fixture(content = "中文账单") {
  const page = (value: string) =>
    strToU8(
      `<ofd:Page xmlns:ofd="http://www.ofdspec.org/2016"><ofd:Content><ofd:Layer><ofd:TextObject ID="2" Boundary="10 20 80 8" Size="4"><ofd:TextCode X="0" Y="5">${value}</ofd:TextCode><ofd:TextCode X="32" Y="5">附注</ofd:TextCode></ofd:TextObject></ofd:Layer></ofd:Content></ofd:Page>`,
    );
  const bytes = zipSync(
    {
      "OFD.xml": strToU8(
        '<ofd:OFD xmlns:ofd="http://www.ofdspec.org/2016"><ofd:DocBody><ofd:DocRoot>Doc_0/Document.xml</ofd:DocRoot></ofd:DocBody></ofd:OFD>',
      ),
      "Doc_0/Document.xml": strToU8(
        '<Document><CommonData><PageArea><PhysicalBox>0 0 210 297</PhysicalBox></PageArea></CommonData><Pages><Page ID="1" BaseLoc="Pages/0/Content.xml"/><Page ID="2" BaseLoc="Pages/1/Content.xml"/><Page ID="3" BaseLoc="Pages/2/Content.xml"/></Pages></Document>',
      ),
      "Doc_0/Pages/0/Content.xml": page(content),
      "Doc_0/Pages/1/Content.xml": page("第二页"),
      "Doc_0/Pages/2/Content.xml": strToU8("<Page><Content/></Page>"),
    },
    { level: 0 },
  );
  const src = { read: async (at: number, len: number) => bytes.slice(at, at + len).buffer };
  const controller = new AbortController();
  return {
    src,
    size: bytes.length,
    controller,
    zip: openZip(src, bytes.length, controller.signal),
  };
}
it("resolves DocRoot, BaseLoc and Chinese TextCode in page order", async () => {
  const { zip, controller } = fixture();
  const doc = await openOfd(zip);
  expect(doc.count).toBe(3);
  const first = await doc.page(0, controller.signal);
  expect(first.area).toEqual([0, 0, 210, 297]);
  expect(first.result).toEqual({ kind: "text", page: 1, text: "中文账单附注", truncated: false });
  expect((await doc.page(1, controller.signal)).result.text).toBe("第二页附注");
  expect((await doc.page(2, controller.signal)).result.text).toBe("");
});
it("truncates and rejects entity declarations", async () => {
  const { zip, controller } = fixture("字".repeat(16001));
  const doc = await openOfd(zip);
  expect((await doc.page(0, controller.signal)).result.truncated).toBe(true);
  const bad = await openOfd(fixture("<!ENTITY ext SYSTEM 'x'>").zip);
  await expect(bad.page(0, controller.signal)).rejects.toThrow();
});
it("emits only a selected page on click and prevents stale emissions", async () => {
  const { src, size, controller } = fixture();
  const root = document.createElement("div"),
    emit = vi.fn(),
    fillText = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    return {
      canvas: this,
      fillText,
      fillRect: vi.fn(),
      scale: vi.fn(),
      translate: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
  });
  const dispose = await formats.mount(
    root,
    { size, ext: "ofd", label: "页", mime: "application/ofd" },
    src,
    controller.signal,
    emit,
  );
  expect(fillText).toHaveBeenCalledWith("中文账单", 10, 25);
  const find = (text: string) =>
    Array.from(root.querySelectorAll("button")).find((b) => b.textContent?.includes(text));
  const prev = find("AI")!;
  find("下一页")!.click();
  await vi.waitFor(() => expect(find("AI")?.textContent).toContain("第 2 页"));
  prev.click();
  expect(emit).not.toHaveBeenCalled();
  const select = find("AI")!;
  select.click();
  expect(emit).toHaveBeenCalledWith({
    kind: "text",
    page: 2,
    text: "第二页附注",
    truncated: false,
  });
  find("下一页")!.click();
  await vi.waitFor(() => expect(root.textContent).toContain("扫描页"));
  expect(find("AI")).toBeUndefined();
  dispose();
  select.click();
  expect(emit).toHaveBeenCalledTimes(1);
});
