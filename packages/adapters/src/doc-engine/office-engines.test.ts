import { createHash, createHmac, randomUUID } from "node:crypto";
import * as XLSX from "@e965/xlsx";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { fileMime } from "./content-inspector.js";
import { OFFICE_SHEET_LIMIT } from "./office-collab.js";
import {
  convertDocx,
  exportDocx,
  exportPptx,
  extractPptx,
  officeWorker,
  zipManifest,
} from "./ooxml-converter.js";
import { patchSheetRange, readSheetRange } from "./spreadsheet-engine.js";
import {
  assertOfficeLegacyWrite,
  officeCollabEligible,
  revokedCallback,
  setOfficeCollabExclusive,
  verifyWopi,
  wopiConfig,
  wopiEligible,
  wopiStatus,
} from "./wopi-slot.js";

const digest = (b: Buffer) => createHash("sha256").update(b).digest("hex");
function fixture() {
  const book = XLSX.utils.book_new(),
    sheet = XLSX.utils.aoa_to_sheet([["Amount", "Formula"], [10, 42], ["secret"]]);
  sheet["!autofilter"] = { ref: "A1:B2" };
  XLSX.utils.cell_add_comment(sheet.A2, "keep", "test");
  sheet.B2.f = "A2+Sheet2!A1";
  XLSX.utils.book_append_sheet(book, sheet, "Sheet1");
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[32]]), "Sheet2");
  const entries = unzipSync(XLSX.write(book, { type: "buffer", bookType: "xlsx" }));
  // The library registers a default binary macro type even for workbooks with no binary parts.
  const ct = "[Content_Types].xml";
  entries[ct] = strToU8(
    strFromU8(entries[ct] ?? new Uint8Array()).replace(/<Default Extension="bin" [^>]*\/>/, ""),
  );
  const path = "xl/worksheets/sheet1.xml";
  entries[path] = strToU8(
    strFromU8(entries[path] ?? new Uint8Array()).replace(
      /<sheetViews>[\s\S]*?<\/sheetViews>/,
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" state="frozen"/></sheetView></sheetViews>',
    ),
  );
  return Buffer.from(zipSync(entries));
}
describe("office worker fixtures", () => {
  it("retains cross-sheet formulas, freeze, comments, filters and cells outside the patch", () => {
    const bytes = fixture();
    const result = patchSheetRange("xlsx", bytes, {
      range: "Sheet1!A2:A2",
      rows: [[{ value: 11 }]],
    });
    const read = readSheetRange("xlsx", result, "Sheet1!A1:B2");
    expect(read).toMatchObject({
      sheetNames: ["Sheet1", "Sheet2"],
      freeze: { rows: 1 },
      autoFilter: "A1:B2",
      rows: [
        [{ value: "Amount" }, { value: "Formula" }],
        [{ value: 11, comment: "keep" }, { formula: "A2+Sheet2!A1" }],
      ],
    });
    expect(JSON.stringify(read)).not.toContain("secret");
    expect(readSheetRange("xlsx", result, "Sheet1!A1:F40")).toMatchObject({
      rows: expect.arrayContaining([
        expect.arrayContaining([expect.objectContaining({ value: "secret" })]),
      ]),
    });
    expect(readSheetRange("xlsx", result, "Sheet2!A1:A1")).toMatchObject({
      rows: [[{ value: 32 }]],
    });
  });
  it("roundtrips UTF-8 BOM, delimiters, embedded quotes, line breaks and chosen formula semantics", () => {
    const csv = Buffer.from('\uFEFF"中;文";"a""b"\r\n1;"two\nlines"\r\n');
    const change = { range: "Sheet1!A2:A2", rows: [[{ value: 3, formula: "1+2" }]] };
    expect(() => patchSheetRange("csv", csv, change)).toThrow("CSV_REQUIRES_XLSX");
    expect(patchSheetRange("csv", csv, { ...change, csvMode: "values" }).toString()).toBe(
      csv.toString().replace("1;", "3;"),
    );
    expect(
      patchSheetRange("csv", csv, { ...change, csvMode: "formula_text" }).toString(),
    ).toContain("=1+2;");
    expect(() => readSheetRange("csv", csv, "Second!A1:A1")).toThrow("CSV_REQUIRES_XLSX");
    expect(() =>
      patchSheetRange("csv", csv, { range: change.range, rows: [[{ value: 1, comment: "memo" }]] }),
    ).toThrow("CSV_REQUIRES_XLSX");
  });
  it("rejects shape drift and unsafe formulas", () => {
    expect(() =>
      patchSheetRange("xlsx", fixture(), { range: "Sheet1!A1:B2", rows: [[{ value: 1 }]] }),
    ).toThrow("RANGE_SHAPE");
    expect(() =>
      patchSheetRange("xlsx", fixture(), {
        range: "Sheet1!A1:A1",
        rows: [[{ value: null, formula: "WEBSERVICE(A1)" }]],
      }),
    ).toThrow("UNSAFE_FORMULA");
  });
  it("returns native JSON with differences and independently reopens the DOCX", () => {
    const bytes = exportDocx(["第一段", "A & B", "<cost>", ""]);
    const original = digest(bytes);
    const result = convertDocx(bytes);
    expect(result.diffReport).toMatchObject({
      sourceSha256: original,
      requiresReview: true,
      omittedMarkup: ["sectPr"],
    });
    const exported = officeWorker(
      "native",
      Buffer.concat([
        Buffer.from('{"op":"native_to_docx"}\n'),
        Buffer.from(JSON.stringify(result.native)),
      ]),
    );
    expect(convertDocx(exported).paragraphs).toEqual(result.paragraphs);
    expect(digest(bytes)).toBe(original);
  });
  it("reopens an ordered PPTX proposal, retaining the original", () => {
    const slides = [
      { title: "目标", body: ["a&b", "<plan>"] },
      { title: "行动", body: ["follow-up"] },
    ];
    const bytes = exportPptx(slides),
      original = digest(bytes);
    const next = exportPptx([...extractPptx(bytes).slides, { title: "Closing", body: [] }]);
    expect(extractPptx(next).slides).toHaveLength(3);
    expect(extractPptx(bytes).slides).toEqual(slides);
    expect(digest(bytes)).toBe(original);
  });
  it("lists verified ZIP entries without extracting paths", () => {
    expect(zipManifest(Buffer.from(zipSync({ "notes/a.txt": strToU8("abc") }))).entries).toEqual([
      { name: "notes/a.txt", sizeBytes: 3, sha256: digest(Buffer.from("abc")) },
    ]);
    expect(() => zipManifest(Buffer.from(zipSync({ "../a": strToU8("abc") })))).toThrow();
  });
});
describe("optional Office callback", () => {
  it("stays off until explicitly provisioned", () => {
    expect(wopiStatus(wopiConfig({}))).toEqual({
      enabled: false,
      provider: null,
      fallbackPath: "docx_light_preview_and_native_convert",
      acceptanceStatus: "dependency_unmet_optional_container_absent",
    });
    expect(wopiEligible("a.txt", "text/plain")).toBe(false);
  });
  it("checks exact origin, signed payload, freshness and denies a revoked XLSX ticket", () => {
    const origin = "https://office.example.invalid",
      secret = randomUUID();
    const config = wopiConfig({
      DOCUMENT_WOPI_ENABLED: "true",
      DOCUMENT_WOPI_HMAC_SECRET: secret,
      DOCUMENT_WOPI_PROVIDER: "onlyoffice",
      DOCUMENT_WOPI_ALLOWLIST: origin,
    });
    const raw = Buffer.from(
      JSON.stringify({
        timestamp: Date.now(),
        nonce: randomUUID(),
        provider: "onlyoffice",
        action: "PutFile",
        ticketId: randomUUID(),
        docId: randomUUID(),
        scopeToken: "a".repeat(43),
        baseRevisionId: randomUUID(),
        baseEtag: "revision-1",
        bodyBase64: fixture().toString("base64"),
      }),
    );
    const signature = createHmac("sha256", secret).update(`${origin}\n`).update(raw).digest("hex");
    const v = verifyWopi(raw, origin, signature, config);
    expect(() => verifyWopi(raw, `${origin}.invalid`, signature, config)).toThrow();
    expect(() =>
      verifyWopi(Buffer.concat([raw, Buffer.from(" ")]), origin, signature, config),
    ).toThrow();
    expect(() => verifyWopi(raw, origin, signature, config, Date.now() + 310000)).toThrow();
    expect(revokedCallback(v, "test.xlsx", fileMime("test.xlsx") ?? "")).toMatchObject({
      code: "TICKET_REVOKED",
      revisionWritten: false,
      signatureVerified: true,
    });
  });
  it("keeps WOPI compatible and isolates exclusive collab writes", () => {
    expect(wopiEligible("a.docx", fileMime("a.docx") ?? "")).toBe(true);
    setOfficeCollabExclusive("org", "doc", true);
    expect(() => assertOfficeLegacyWrite("org", "doc")).toThrow("OFFICE_COLLAB_EXCLUSIVE");
    setOfficeCollabExclusive("org", "doc", false);
    expect(OFFICE_SHEET_LIMIT).toBe(20_971_520);
    expect(
      officeCollabEligible({
        fileName: "legacy.doc",
        mime: "application/msword",
        bytes: Buffer.from("not-office"),
        verified: true,
      }),
    ).toBe(false);
  });
});
