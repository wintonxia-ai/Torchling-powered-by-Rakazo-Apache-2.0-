import { read, utils, write } from "@e965/xlsx";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { MarkdownPreview } from "./MarkdownPreview";
import { emojiGroups } from "./RichEmojiPicker";
import { sheetPage } from "./sheet-page";

it.each(["xlsx", "xls", "csv"] as const)(
  "keeps the original header across the 120-row %s sheet",
  (bookType) => {
    const source = utils.book_new();
    utils.book_append_sheet(
      source,
      utils.aoa_to_sheet([
        ["标识", "数量"],
        ...Array.from({ length: 119 }, (_, i) => ["项目-" + (i + 1), i + 1]),
      ]),
      "预算",
    );
    const book = read(write(source, { bookType, type: "array" }), {
      type: "array",
      dense: true,
      cellHTML: false,
      cellFormula: false,
      cellText: true,
    });
    const first = sheetPage(book, 0, 0, 0),
      second = sheetPage(book, 0, 100, 0);
    expect(first.totalRows).toBe(120);
    expect(first.cells).toHaveLength(101);
    expect(second.cells).toHaveLength(20);
    expect(second.cells[0]?.map((x) => x?.value)).toEqual(["标识", "数量"]);
    expect(second.cells[0]).toEqual(first.cells[0]);
    expect(first.cells[100]?.[0]?.value).toBe("项目-100");
    expect(second.cells[1]?.[0]?.value).toBe("项目-101");
    expect(second.cells.at(-1)?.[1]?.value).toBe("119");
  },
);
it("renders GFM tables and allows only inline raster data", () => {
  const html = renderToStaticMarkup(
    <MarkdownPreview
      text={
        "|计划|数量|\n|---|--:|\n|材料|14|\n\n![图](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=)"
      }
    />,
  );
  expect(html).toContain("<table ");
  expect(html).toContain(">14</td>");
  expect(html).toContain("<img ");
});
it("keeps network sources, raw HTML and untrusted image data out of the DOM", () => {
  const html = renderToStaticMarkup(
    <MarkdownPreview
      text={
        "![图](https://example.invalid/a.png)\n\n![未知](data:image/png;base64,AAAA)\n\n[跳转](javascript:void)\n\n<img src=x onerror=invalid>"
      }
    />,
  );
  expect(html).not.toMatch(/<img|<a |onerror|javascript:|example\.invalid/);
});
it("keeps five separate groups of distinct emoji apart from phrases", () => {
  expect(emojiGroups).toHaveLength(5);
  const symbols = emojiGroups.flat().map((x) => x.symbol);
  expect(new Set(symbols).size).toBe(symbols.length);
  expect(symbols.length).toBeGreaterThanOrEqual(193);
});
