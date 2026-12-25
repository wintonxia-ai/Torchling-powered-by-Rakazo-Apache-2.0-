import * as XLSX from "@e965/xlsx";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { exportDocx, exportPptx } from "../doc-engine/ooxml-converter.js";
import { extractSpaceFileExcerpt, isExtractableSpaceFile } from "./extract-space-text.js";

describe("extractSpaceFileExcerpt", () => {
  it("extracts readable Chinese contract paragraphs from .docx files", () => {
    const docx = exportDocx([
      "500kW 工商业储能项目合同",
      "总金额：人民币 128.5 万元",
      "交付周期：合同签订后 45 日内",
    ]);
    const out = extractSpaceFileExcerpt(
      "500kW合同.docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      docx,
    );
    expect(out.excerpt).toContain("500kW 工商业储能项目合同");
    expect(out.excerpt).toContain("128.5 万元");
    expect(out.truncated).toBe(false);
    expect(isExtractableSpaceFile("500kW合同.docx")).toBe(true);
  });

  it("extracts sheet names and tabular rows from .xlsx quote sheets", () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ["设备名称", "规格", "单价(元)"],
      ["储能一体柜", "500kW/1075kWh", 980000],
      ["并网逆变器", "500kW", 120000],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, "设备报价");
    const entries = unzipSync(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
    const ct = "[Content_Types].xml";
    entries[ct] = strToU8(
      strFromU8(entries[ct] ?? new Uint8Array()).replace(/<Default Extension="bin" [^>]*\/>/, ""),
    );
    const xlsx = Buffer.from(zipSync(entries));

    const out = extractSpaceFileExcerpt(
      "500kW报价单.xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      xlsx,
    );
    expect(out.excerpt).toContain("## Sheet: 设备报价");
    expect(out.excerpt).toContain("储能一体柜\t500kW/1075kWh\t980000");
    expect(out.excerpt).toContain("并网逆变器\t500kW\t120000");
    expect(out.truncated).toBe(false);
  });

  it("extracts slide titles and body lines from .pptx decks", () => {
    const pptx = exportPptx([{ title: "项目方案汇报", body: ["容量：500kW", "工期：45天"] }]);
    const out = extractSpaceFileExcerpt(
      "方案.pptx",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      pptx,
    );
    expect(out.excerpt).toContain("## Slide 1: 项目方案汇报");
    expect(out.excerpt).toContain("容量：500kW");
    expect(out.truncated).toBe(false);
  });

  it("paginates long UTF-8 text and leaves binary payloads unextracted", () => {
    const longText = "甲".repeat(5000);
    const bytes = Buffer.from(longText, "utf8");
    const first = extractSpaceFileExcerpt("说明.txt", "text/plain", bytes, 0);
    expect(first.truncated).toBe(true);
    expect(first.nextOffset).toBeDefined();
    const second = extractSpaceFileExcerpt("说明.txt", "text/plain", bytes, first.nextOffset);
    expect(`${first.excerpt ?? ""}${second.excerpt ?? ""}`).toBe(longText);

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const bin = extractSpaceFileExcerpt("图.png", "image/png", png);
    expect(bin.excerpt).toBeUndefined();
    expect(bin.truncated).toBe(false);
  });
});
