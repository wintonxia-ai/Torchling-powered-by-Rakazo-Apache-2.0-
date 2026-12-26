import { deflateSync } from "node:zlib";
import * as XLSX from "@e965/xlsx";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { exportDocx, exportPptx } from "../doc-engine/ooxml-converter.js";
import {
  extractSpaceFileExcerpt,
  extractSpaceFileExcerptAsync,
  isExtractableSpaceFile,
} from "./extract-space-text.js";

function buildSyntheticPdf(pageTexts: readonly string[]): Buffer {
  const objects: Buffer[] = [];
  const pageCount = pageTexts.length;
  const kidsRefs = Array.from({ length: pageCount }, (_, i) => `${4 + i * 2} 0 R`);
  objects.push(Buffer.from("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n", "latin1"));
  objects.push(
    Buffer.from(
      `2 0 obj\n<< /Type /Pages /Kids [${kidsRefs.join(" ")}] /Count ${pageCount} >>\nendobj\n`,
      "latin1",
    ),
  );
  objects.push(
    Buffer.from(
      "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
      "latin1",
    ),
  );
  for (let i = 0; i < pageCount; i++) {
    const pageObjNum = 4 + i * 2;
    const contentObjNum = 5 + i * 2;
    objects.push(
      Buffer.from(
        `${pageObjNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNum} 0 R >>\nendobj\n`,
        "latin1",
      ),
    );
    const lines = pageTexts[i]!.split("\n").filter((l) => l.length > 0);
    const ops = lines.length
      ? [
          "BT",
          "/F1 11 Tf",
          "50 740 Td",
          "14 TL",
          ...lines.map((line, idx) => {
            const escaped = line.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
            return idx === 0 ? `(${escaped}) Tj` : `T* (${escaped}) Tj`;
          }),
          "ET",
        ]
      : [];
    const compressed = deflateSync(Buffer.from(ops.join("\n"), "latin1"));
    objects.push(
      Buffer.concat([
        Buffer.from(
          `${contentObjNum} 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`,
          "latin1",
        ),
        compressed,
        Buffer.from("\nendstream\nendobj\n", "latin1"),
      ]),
    );
  }
  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "latin1")];
  const offsets: number[] = [0];
  let cursor = chunks[0]!.length;
  for (const obj of objects) {
    offsets.push(cursor);
    chunks.push(obj);
    cursor += obj.length;
  }
  const xrefOffset = cursor;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]!).padStart(10, "0")} 00000 n \n`);
  }
  chunks.push(
    Buffer.from(
      `${xrefLines.join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
      "latin1",
    ),
  );
  return Buffer.concat(chunks);
}

function build200RowFormulaWorkbook(): Buffer {
  const wb = XLSX.utils.book_new();
  const ws: XLSX.WorkSheet = {};
  ["序号", "物料编码", "数量", "单价", "小计", "备注"].forEach((h, idx) => {
    ws[`${XLSX.utils.encode_col(idx)}1`] = { t: "s", v: h };
  });
  for (let i = 1; i <= 200; i++) {
    const row = i + 1;
    ws[`A${row}`] = { t: "n", v: i };
    ws[`B${row}`] = {
      t: "s",
      v: row === 187 ? "PCS-DEEP-187" : `SKU-${String(i).padStart(4, "0")}`,
    };
    ws[`C${row}`] = { t: "n", v: row >= 200 ? 2 : 1 };
    ws[`D${row}`] = { t: "n", v: row >= 200 ? 17.0 : 1.5 };
    ws[`E${row}`] = { t: "n", f: `C${row}*D${row}` };
    ws[`F${row}`] = { t: "s", v: `标准采购明细条目说明-${String(i).padStart(4, "0")}` };
  }
  ws.A202 = { t: "s", v: "合计" };
  ws.C202 = { t: "n", f: "SUM(C2:C201)" };
  ws.E202 = { t: "n", f: "SUM(E2:E201)" };
  ws["!ref"] = "A1:F202";
  XLSX.utils.book_append_sheet(wb, ws, "采购清单");
  const raw = XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true });
  const entries = unzipSync(new Uint8Array(raw));
  const sheetKey = "xl/worksheets/sheet1.xml";
  if (entries[sheetKey]) {
    entries[sheetKey] = strToU8(
      strFromU8(entries[sheetKey]!).replace(/(<f\b[^>]*>[^<]*<\/f>)<v>[^<]*<\/v>/g, "$1"),
    );
  }
  return Buffer.from(zipSync(entries));
}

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

  it("R1-C-02: evaluates uncached 200-row formula .xlsx in WeDrive with full-sheet exact sum=365", () => {
    const raw = build200RowFormulaWorkbook();
    const entries = unzipSync(new Uint8Array(raw));
    const ct = "[Content_Types].xml";
    entries[ct] = strToU8(
      strFromU8(entries[ct] ?? new Uint8Array()).replace(/<Default Extension="bin" [^>]*\/>/, ""),
    );
    const xlsx = Buffer.from(zipSync(entries));

    const out = extractSpaceFileExcerpt(
      "200行公式报价单.xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      xlsx,
      0,
    );
    expect(out.excerpt).toContain("## Sheet: 采购清单");
    expect(out.excerpt).toContain("E(小计): sum=365");
    expect(out.excerpt).toContain("R202: 合计\t\t202\t\t365");
  });

  it("R1-C-01: extracts multi-page .pdf files in WeDrive via both sync fallback and async pdfjs engine", async () => {
    expect(isExtractableSpaceFile("30页规格书.pdf", "application/pdf")).toBe(true);
    const pages = Array.from({ length: 30 }, (_, idx) =>
      idx + 1 === 28 ? "Spec Page 28 DEEP-P28-9941" : `Spec Page ${idx + 1}`,
    );
    const pdf = buildSyntheticPdf(pages);

    const syncOut = extractSpaceFileExcerpt("30页规格书.pdf", "application/pdf", pdf, 0);
    expect(syncOut.excerpt).toContain("第1页 Spec Page 1");
    expect(syncOut.excerpt).toContain("第28页 Spec Page 28 DEEP-P28-9941");

    const asyncOut = await extractSpaceFileExcerptAsync(
      "30页规格书.pdf",
      "application/pdf",
      pdf,
      0,
    );
    expect(asyncOut.excerpt).toContain("第28页 Spec Page 28 DEEP-P28-9941");
  });
});
