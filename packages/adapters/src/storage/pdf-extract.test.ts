import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  extractPdfDocument,
  extractPdfFallback,
  formatPdfPages,
  searchPdfDocument,
} from "./pdf-extract.js";

function escapePdfLiteral(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

/**
 * Generates a valid multi-page PDF 1.4 binary with FlateDecode compressed content streams.
 * Pages with empty string text represent scanned pages without a text layer.
 */
function buildSyntheticPdf(pageTexts: readonly string[]): Buffer {
  const objects: Buffer[] = [];
  // Object 1: Catalog
  // Object 2: Pages
  // Object 3: Helvetica Font
  // For each page i (0..N-1):
  //   pageObjNum = 4 + i * 2
  //   contentObjNum = 5 + i * 2
  const pageCount = pageTexts.length;
  const kidsRefs: string[] = [];
  for (let i = 0; i < pageCount; i++) {
    kidsRefs.push(`${4 + i * 2} 0 R`);
  }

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
    const ops: string[] = [];
    if (lines.length > 0) {
      ops.push("BT", "/F1 11 Tf", "50 740 Td", "14 TL");
      lines.forEach((line, idx) => {
        const escaped = escapePdfLiteral(line);
        ops.push(idx === 0 ? `(${escaped}) Tj` : `T* (${escaped}) Tj`);
      });
      ops.push("ET");
    }
    const rawStream = Buffer.from(ops.join("\n"), "latin1");
    const compressed = deflateSync(rawStream);
    const header = Buffer.from(
      `${contentObjNum} 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`,
      "latin1",
    );
    const footer = Buffer.from("\nendstream\nendobj\n", "latin1");
    objects.push(Buffer.concat([header, compressed, footer]));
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
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(xrefLines.join("") + trailer, "latin1"));
  return Buffer.concat(chunks);
}

describe("pdf-extract (R1-C-01 in-process page-by-page PDF engine)", () => {
  it("extracts all 30 pages via primary pdfjs-dist engine and reads page 28 marker DEEP-P28-9941 accurately", async () => {
    const pages = Array.from({ length: 30 }, (_, idx) => {
      const pageNum = idx + 1;
      const filler = `Section ${pageNum} enterprise audit record payload `.repeat(24);
      const marker = pageNum === 28 ? "\nAUDIT_MARKER: DEEP-P28-9941" : "";
      return `Page ${pageNum} Header\n${filler}${marker}`;
    });
    const pdfBytes = buildSyntheticPdf(pages);

    const fullDoc = await extractPdfDocument(pdfBytes);
    expect(fullDoc.engine).toBe("pdfjs");
    expect(fullDoc.totalPages).toBe(30);
    expect(fullDoc.extractedPages).toBe(30);
    expect(fullDoc.ocrRequiredPages).toEqual([]);
    expect(fullDoc.pages[27]?.page).toBe(28);
    expect(fullDoc.pages[27]?.text).toContain("DEEP-P28-9941");

    // Targeted page read (page 28 only)
    const page28Only = await extractPdfDocument(pdfBytes, { pageStart: 28, pageEnd: 28 });
    expect(page28Only.totalPages).toBe(30);
    expect(page28Only.pages).toHaveLength(1);
    expect(page28Only.pages[0]?.page).toBe(28);
    expect(page28Only.pages[0]?.text).toContain("DEEP-P28-9941");

    // Full-document search
    const found = searchPdfDocument(fullDoc, "DEEP-P28-9941");
    expect(found.matchCount).toBe(1);
    expect(found.matches[0]?.page).toBe(28);
    expect(found.matches[0]?.snippet).toContain("DEEP-P28-9941");
  });

  it("extracts all 30 pages accurately via pure-Node inflateSync fallback when pdfjs is disabled", async () => {
    const pages = Array.from({ length: 30 }, (_, idx) => {
      const pageNum = idx + 1;
      return pageNum === 28
        ? `Page 28 Contract Appendix\nSecret Code: DEEP-P28-9941`
        : `Page ${pageNum} Standard Clause`;
    });
    const pdfBytes = buildSyntheticPdf(pages);

    const fallbackDoc = await extractPdfDocument(pdfBytes, { forceFallback: true });
    expect(fallbackDoc.engine).toBe("fallback");
    expect(fallbackDoc.totalPages).toBe(30);
    expect(fallbackDoc.pages[27]?.page).toBe(28);
    expect(fallbackDoc.pages[27]?.text).toContain("DEEP-P28-9941");

    const directSlice = extractPdfFallback(pdfBytes, { pageStart: 27, pageEnd: 29 });
    expect(directSlice.pages.map((p) => p.page)).toEqual([27, 28, 29]);
    expect(directSlice.pages[1]?.text).toContain("DEEP-P28-9941");
  });

  it("marks scanned pages without a text layer as ocrRequired and enforces DoS bounds", async () => {
    const pdfBytes = buildSyntheticPdf(["Page 1 Text", "", "Page 3 Text"]);
    const doc = await extractPdfDocument(pdfBytes);
    expect(doc.totalPages).toBe(3);
    expect(doc.ocrRequiredPages).toEqual([2]);
    expect(doc.pages[1]?.ocrRequired).toBe(true);
    expect(formatPdfPages(doc)).toContain("第2页 [扫描件/无文本层，需要 OCR]");

    await expect(extractPdfDocument(Buffer.from("not-a-pdf"))).rejects.toThrow();
    await expect(extractPdfDocument(Buffer.alloc(0))).rejects.toThrow();
    await expect(extractPdfDocument(pdfBytes, { maxBytes: 10 })).rejects.toThrow();

    const capped = await extractPdfDocument(pdfBytes, { maxPages: 2 });
    expect(capped.extractedPages).toBe(2);
    expect(capped.truncatedByPageLimit).toBe(true);
  });
});
