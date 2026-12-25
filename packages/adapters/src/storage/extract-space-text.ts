import * as XLSX from "@e965/xlsx";
import { inspectContent } from "../doc-engine/content-inspector.js";
import { convertDocx, extractPptx } from "../doc-engine/ooxml-converter.js";

const DEFAULT_CHUNK = 12000;
const MAX_XLSX_ROWS_PER_SHEET = 500;
const MAX_XLSX_COLS = 50;
const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "mdown",
  "csv",
  "tsv",
  "json",
  "yaml",
  "yml",
  "xml",
  "sql",
  "log",
  "ini",
  "toml",
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "go",
  "rs",
  "java",
  "c",
  "cpp",
  "h",
  "sh",
  "css",
  "native",
  "tldoc",
  "torchdoc",
  "torchling",
  "standard",
]);
const OFFICE_EXTRACTABLE_EXTENSIONS = new Set(["docx", "xlsx", "pptx"]);

function fileExt(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function isExtractableSpaceFile(name: string, media = ""): boolean {
  const ext = fileExt(name);
  return (
    media.startsWith("text/") ||
    media === "application/json" ||
    media === "application/yaml" ||
    media === "application/x-yaml" ||
    TEXT_EXTENSIONS.has(ext) ||
    OFFICE_EXTRACTABLE_EXTENSIONS.has(ext)
  );
}

function sliceText(
  fullText: string,
  offset: number,
  maxChars = DEFAULT_CHUNK,
): { excerpt: string; truncated: boolean; nextOffset?: number } {
  const safeOffset = Math.max(0, Math.min(offset, fullText.length));
  const end = Math.min(safeOffset + maxChars, fullText.length);
  const truncated = end < fullText.length;
  return {
    excerpt: fullText.slice(safeOffset, end),
    truncated,
    ...(truncated ? { nextOffset: end } : {}),
  };
}

function extractXlsxText(bytes: Buffer): string {
  inspectContent("source.xlsx", bytes);
  const workbook = XLSX.read(bytes, {
    type: "buffer",
    cellFormula: false,
    cellHTML: false,
    dense: true,
  });
  const sections: string[] = [];
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: "",
      blankrows: false,
    });
    const lines: string[] = [`## Sheet: ${sheetName}`];
    const limitedRows = rows.slice(0, MAX_XLSX_ROWS_PER_SHEET);
    for (const row of limitedRows) {
      if (!Array.isArray(row)) continue;
      const cells = row.slice(0, MAX_XLSX_COLS).map((cell) =>
        String(cell ?? "")
          .replace(/[\r\n\t]+/g, " ")
          .trim(),
      );
      if (cells.some((c) => c.length > 0)) {
        lines.push(cells.join("\t"));
      }
    }
    if (rows.length > MAX_XLSX_ROWS_PER_SHEET) {
      lines.push(`... (${rows.length - MAX_XLSX_ROWS_PER_SHEET} more rows omitted)`);
    }
    sections.push(lines.join("\n"));
  }
  return sections.join("\n\n");
}

function extractPptxText(bytes: Buffer): string {
  const { slides } = extractPptx(bytes);
  return slides
    .map((slide, index) => {
      const header = `## Slide ${index + 1}${slide.title ? `: ${slide.title}` : ""}`;
      const body = slide.body.filter((line) => line.trim().length > 0).join("\n");
      return body ? `${header}\n${body}` : header;
    })
    .join("\n\n");
}

export type ExtractedSpaceExcerpt = {
  name: string;
  media: string;
  size: number;
  excerpt?: string;
  truncated: boolean;
  nextOffset?: number;
};

/**
 * Safely extracts a bounded UTF-8 text excerpt from a WeDrive file payload.
 * Supports plain text/code/CSV/JSON as well as OOXML office documents (.docx, .xlsx, .pptx).
 */
export function extractSpaceFileExcerpt(
  name: string,
  media: string,
  bytes: Buffer,
  offset = 0,
): ExtractedSpaceExcerpt {
  const ext = fileExt(name);
  const safeOffset = Math.max(0, Math.floor(offset));

  if (
    media.startsWith("text/") ||
    media === "application/json" ||
    media === "application/yaml" ||
    media === "application/x-yaml" ||
    TEXT_EXTENSIONS.has(ext)
  ) {
    let end = Math.min(safeOffset + DEFAULT_CHUNK, bytes.length);
    while (end > safeOffset && end < bytes.length && ((bytes[end] ?? 0) & 192) === 128) end--;
    const truncated = bytes.length > end;
    return {
      name,
      media,
      size: bytes.length,
      excerpt: bytes.subarray(safeOffset, end).toString("utf8"),
      truncated,
      ...(truncated ? { nextOffset: end } : {}),
    };
  }

  if (
    ext === "docx" ||
    media === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    const { paragraphs } = convertDocx(bytes);
    const sliced = sliceText(paragraphs.join("\n"), safeOffset);
    return { name, media, size: bytes.length, ...sliced };
  }

  if (
    ext === "xlsx" ||
    media === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ) {
    const text = extractXlsxText(bytes);
    const sliced = sliceText(text, safeOffset);
    return { name, media, size: bytes.length, ...sliced };
  }

  if (
    ext === "pptx" ||
    media === "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  ) {
    const text = extractPptxText(bytes);
    const sliced = sliceText(text, safeOffset);
    return { name, media, size: bytes.length, ...sliced };
  }

  return {
    name,
    media,
    size: bytes.length,
    excerpt: undefined,
    truncated: false,
  };
}
