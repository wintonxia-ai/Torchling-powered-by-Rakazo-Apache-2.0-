import * as XLSX from "@e965/xlsx";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  extractXlsxWorkbook,
  formatXlsxCompactText,
  readXlsxRows,
  searchXlsxWorkbook,
} from "./xlsx-extract.js";

/**
 * Builds a real 200-row pricing .xlsx where formulas (=C2*D2 ... =C201*D201 and =SUM(E2:E201))
 * have NO cached <v> values (matching Python openpyxl output), total exact sum = 365.00,
 * and row 187 contains marker PCS-DEEP-187.
 */
function build200RowFormulaWorkbook(): Buffer {
  const wb = XLSX.utils.book_new();
  const ws: XLSX.WorkSheet = {};
  const headers = ["序号", "物料编码", "数量", "单价", "小计", "备注"];
  headers.forEach((h, idx) => {
    const col = XLSX.utils.encode_col(idx);
    ws[`${col}1`] = { t: "s", v: h };
  });

  // 198 rows of 1 * 1.50 = 297.00, plus 2 rows of 2 * 17.00 = 68.00 => exact 365.00
  for (let i = 1; i <= 200; i++) {
    const row = i + 1; // R2..R201
    const code = row === 187 ? "PCS-DEEP-187" : `SKU-${String(i).padStart(4, "0")}`;
    const qty = row >= 200 ? 2 : 1;
    const price = row >= 200 ? 17.0 : 1.5;
    ws[`A${row}`] = { t: "n", v: i };
    ws[`B${row}`] = { t: "s", v: code };
    ws[`C${row}`] = { t: "n", v: qty };
    ws[`D${row}`] = { t: "n", v: price };
    // Uncached formula cell (no `v`, mimicking openpyxl)
    ws[`E${row}`] = { t: "n", f: `C${row}*D${row}` };
    ws[`F${row}`] = { t: "s", v: `标准采购明细条目说明-${String(i).padStart(4, "0")}` };
  }

  // Row 202: summary row with uncached =SUM(E2:E201) -> exact 365.00
  ws.A202 = { t: "s", v: "合计" };
  ws.C202 = { t: "n", f: "SUM(C2:C201)" };
  ws.E202 = { t: "n", f: "SUM(E2:E201)" };
  ws["!ref"] = "A1:F202";

  XLSX.utils.book_append_sheet(wb, ws, "采购清单");
  const raw = XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true });

  // Strip any cached <v> inside formula cells to strictly simulate openpyxl uncached formulas
  // and remove default bin extension if present.
  const entries = unzipSync(new Uint8Array(raw));
  const sheetKey = "xl/worksheets/sheet1.xml";
  if (entries[sheetKey]) {
    const xml = strFromU8(entries[sheetKey]!).replace(/(<f\b[^>]*>[^<]*<\/f>)<v>[^<]*<\/v>/g, "$1");
    entries[sheetKey] = strToU8(xml);
  }
  return Buffer.from(zipSync(entries));
}

describe("xlsx-extract (R1-C-02 formula evaluator, full-sheet stats, and compact row format)", () => {
  it("evaluates 200 uncached formula rows (=C*D and =SUM(E2:E201)) to exact 365.00 (0% error) and reads row 187 PCS-DEEP-187", () => {
    const xlsxBytes = build200RowFormulaWorkbook();
    const workbook = extractXlsxWorkbook(xlsxBytes);

    expect(workbook.totalSheets).toBe(1);
    expect(workbook.sheetNames).toEqual(["采购清单"]);
    const sheet = workbook.sheets[0]!;
    expect(sheet.stats.totalRows).toBe(202);
    expect(sheet.stats.formulaCellCount).toBe(202);
    expect(sheet.stats.evaluatedFormulaCount).toBe(202);
    expect(sheet.stats.unresolvedFormulaCount).toBe(0);

    // Column E ("小计") full-sheet sum must equal exact 365 (not double-counted as 730)
    const subtotalCol = sheet.stats.numericColumns.find((c) => c.column === "E");
    expect(subtotalCol).toEqual({
      column: "E",
      header: "小计",
      numericCount: 200,
      sum: 365,
      min: 1.5,
      max: 34,
    });

    // Summary row R202 must evaluate =SUM(E2:E201) to exact 365
    const totalRow = sheet.stats.summaryRows.find((r) => r.row === 202);
    expect(totalRow).toBeDefined();
    expect(totalRow?.cells.E202).toEqual({ value: 365, formula: "=SUM(E2:E201)" });
    expect(totalRow?.cells.C202).toEqual({ value: 202, formula: "=SUM(C2:C201)" });

    // Row 187 precision read
    const slice = readXlsxRows(workbook, { rowStart: 185, rowEnd: 190 });
    expect(slice.readRange).toEqual({ rowStart: 185, rowEnd: 190, totalRows: 202 });
    expect(slice.content).toContain("R187: 186\tPCS-DEEP-187\t1\t1.5\t1.5");

    // Full-workbook search finds PCS-DEEP-187
    const search = searchXlsxWorkbook(workbook, "PCS-DEEP-187");
    expect(search.matchCount).toBe(1);
    expect(search.matches[0]?.row).toBe(187);
    expect(search.matches[0]?.text).toContain("PCS-DEEP-187");

    // Compact text output includes full-sheet stats header and compact R<n>: format
    const compact = formatXlsxCompactText(workbook);
    expect(compact).toContain("E(小计): sum=365");
    expect(compact).toContain("R202: 合计\t\t202\t\t365");
  });

  it("keeps nested totals, conditional sums and non-A labels out of detail sums", () => {
    const sheet = XLSX.utils.aoa_to_sheet([
      ["报价"],
      ["类型", "数量", "单价", "金额"],
      ["甲一", 2, 100],
      ["甲二", 1, 165],
      ["乙", 1, 0],
    ]);
    Object.assign(sheet, {
      D3: { t: "n", f: "B3*C3" },
      D4: { t: "n", f: "B4*C4" },
      D5: { t: "n", f: "IFERROR(1/0,0)" },
      D6: { t: "n", f: "ROUND(IFERROR(SUM($D$3:$D$5),1/0),2)" },
      D7: { t: "n", f: "SUMPRODUCT(B3:B5,C3:C5)" },
      D8: { t: "n", f: 'SUMIFS(D3:D5,A3:A5,"甲?",B3:B5,">=1")' },
      B9: { t: "s", v: "含税总价(万元)" },
      D9: { t: "n", v: 365 },
      D10: { t: "n", f: 'SUMIF(A3:A5,"*甲*",D3:D5)' },
      "!ref": "A1:D10",
    });
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "计价");
    const workbook = extractXlsxWorkbook(XLSX.write(book, { type: "buffer", bookType: "xlsx" }));
    const stats = workbook.sheets[0]!.stats;
    expect(stats.unresolvedFormulaCount).toBe(0);
    expect(stats.numericColumns.find((c) => c.column === "D")).toMatchObject({
      header: "金额",
      numericCount: 3,
      sum: 365,
    });
    expect(stats.summaryRows.map((row) => row.cells["D" + row.row]?.value)).toEqual([
      365, 365, 365, 365, 365,
    ]);
    expect(formatXlsxCompactText(workbook)).toContain("[表级预求值总计]");
  });

  it("does not backtrack on repeated wildcard groups or let IFERROR mask unsupported operations", () => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      book,
      {
        A1: { t: "s", v: "a".repeat(16000) },
        B1: { t: "n", v: 7 },
        C1: { t: "n", f: 'SUMIFS(B1:B1,A1:A1,"' + "*a".repeat(60) + 'b")' },
        C2: { t: "n", f: "IFERROR(UNKNOWN(1),0)" },
        "!ref": "A1:C2",
      },
      "边界",
    );
    const sheet = extractXlsxWorkbook(XLSX.write(book, { type: "buffer", bookType: "xlsx" }))
      .sheets[0]!;
    expect(sheet.rows[0]?.values[2]).toBe("0");
    expect(sheet.stats.unresolvedFormulaCount).toBe(1);
  });

  it("supports AVERAGE, COUNT, COUNTA, MIN, MAX, ROUND, IF, SUMIF, SUBTOTAL and handles cycles/unsupported formulas safely", () => {
    const wb = XLSX.utils.book_new();
    const ws: XLSX.WorkSheet = {
      A1: { t: "s", v: "类型" },
      B1: { t: "s", v: "数值" },
      A2: { t: "s", v: "A" },
      B2: { t: "n", v: 10.126 },
      A3: { t: "s", v: "B" },
      B3: { t: "n", v: 20.5 },
      A4: { t: "s", v: "A" },
      B4: { t: "n", v: 30 },
      C2: { t: "n", f: "AVERAGE(B2:B4)" },
      C3: { t: "n", f: "COUNT(B2:B4)" },
      C4: { t: "n", f: "COUNTA(A1:A4)" },
      C5: { t: "n", f: "MIN(B2:B4)" },
      C6: { t: "n", f: "MAX(B2:B4)" },
      C7: { t: "n", f: "ROUND(B2, 2)" },
      C8: { t: "n", f: 'IF(SUM(B2:B4)>50, "HIGH", "LOW")' },
      C9: { t: "n", f: 'SUMIF(A2:A4, "A", B2:B4)' },
      C10: { t: "n", f: "SUBTOTAL(9, B2:B4)" },
      // Cycle cells must not crash; marked unresolved
      D2: { t: "n", f: "D3+1" },
      D3: { t: "n", f: "D2+1" },
      "!ref": "A1:D10",
    };
    XLSX.utils.book_append_sheet(wb, ws, "公式测试");
    const raw = XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true });
    const entries = unzipSync(new Uint8Array(raw));
    const xml = strFromU8(entries["xl/worksheets/sheet1.xml"]!).replace(
      /(<f\b[^>]*>[^<]*<\/f>)<v>[^<]*<\/v>/g,
      "$1",
    );
    entries["xl/worksheets/sheet1.xml"] = strToU8(xml);
    const bytes = Buffer.from(zipSync(entries));

    const out = extractXlsxWorkbook(bytes);
    const sheet = out.sheets[0]!;
    expect(sheet.stats.evaluatedFormulaCount).toBe(9);
    expect(sheet.stats.unresolvedFormulaCount).toBe(2);

    const rowMap = new Map(sheet.rows.map((r) => [r.row, r.values]));
    expect(Number(rowMap.get(2)?.[2])).toBeCloseTo(20.2086666667, 6);
    expect(rowMap.get(3)?.[2]).toBe("3");
    expect(rowMap.get(4)?.[2]).toBe("4");
    expect(rowMap.get(5)?.[2]).toBe("10.126");
    expect(rowMap.get(6)?.[2]).toBe("30");
    expect(rowMap.get(7)?.[2]).toBe("10.13");
    expect(rowMap.get(8)?.[2]).toBe("HIGH");
    expect(Number(rowMap.get(9)?.[2])).toBeCloseTo(40.126, 6);
    expect(Number(rowMap.get(10)?.[2])).toBeCloseTo(60.626, 6);
    expect(rowMap.get(2)?.[3]).toContain("[FORMULA_UNRESOLVED:");
  });

  it("strips benign cell hyperlink targets without rejecting the workbook while hard-blocking WEBSERVICE/DDE/external refs/macros", () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ["名称", "说明"],
      ["条目1", "visible-link-label"],
    ]);
    XLSX.utils.cell_set_hyperlink(ws.B2, "https://example.test/secret-target");
    XLSX.utils.book_append_sheet(wb, ws, "链接表");
    const benignBytes = XLSX.write(wb, { type: "buffer", bookType: "xlsx", compression: true });

    const parsed = extractXlsxWorkbook(benignBytes);
    const text = formatXlsxCompactText(parsed);
    expect(text).toContain("visible-link-label");
    expect(text).not.toContain("https://example.test/secret-target");

    // Hard-block WEBSERVICE formula
    const evilWb = XLSX.utils.book_new();
    const evilWs: XLSX.WorkSheet = {
      A1: { t: "s", f: 'WEBSERVICE("https://evil.test")' },
      "!ref": "A1:A1",
    };
    XLSX.utils.book_append_sheet(evilWb, evilWs, "恶意");
    const evilBytes = XLSX.write(evilWb, { type: "buffer", bookType: "xlsx", compression: true });
    expect(() => extractXlsxWorkbook(evilBytes)).toThrow();

    // Hard-block external workbook reference formula
    const extWb = XLSX.utils.book_new();
    const extWs: XLSX.WorkSheet = {
      A1: { t: "n", f: "[other.xlsx]Sheet1!A1" },
      "!ref": "A1:A1",
    };
    XLSX.utils.book_append_sheet(extWb, extWs, "外链");
    const extBytes = XLSX.write(extWb, { type: "buffer", bookType: "xlsx", compression: true });
    expect(() => extractXlsxWorkbook(extBytes)).toThrow();

    // Hard-block VBA/macro zip entry
    const macroEntries = unzipSync(new Uint8Array(benignBytes));
    macroEntries["xl/vbaProject.bin"] = strToU8("fake-vba");
    expect(() => extractXlsxWorkbook(Buffer.from(zipSync(macroEntries)))).toThrow();
  });
});
