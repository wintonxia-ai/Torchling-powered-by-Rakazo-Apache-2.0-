import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inflateRawSync, inflateSync } from "node:zlib";

export const MAX_PDF_BYTES = 16 * 1024 * 1024;
export const DEFAULT_MAX_PDF_PAGES = 200;
export const DEFAULT_MAX_PDF_CHARS = 2 * 1024 * 1024;
export const DEFAULT_PDF_TIMEOUT_MS = 15_000;
const MAX_STREAM_EXPANDED = 8 * 1024 * 1024;

export type PdfPageText = {
  page: number;
  text: string;
  charCount: number;
  ocrRequired: boolean;
};

export type PdfDocumentResult = {
  totalPages: number;
  extractedPages: number;
  truncatedByPageLimit: boolean;
  ocrRequiredPages: number[];
  pages: PdfPageText[];
  engine: "pdfjs" | "fallback";
};

export type PdfExtractOptions = {
  pageStart?: number;
  pageEnd?: number;
  maxPages?: number;
  maxChars?: number;
  maxBytes?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Force pure-Node fallback engine (primarily for testing and degraded environments). */
  forceFallback?: boolean;
};

type PdfJsTextItem = {
  str?: string;
  hasEOL?: boolean;
  transform?: number[];
};

type PdfJsPage = {
  getTextContent: () => Promise<{ items: PdfJsTextItem[] }>;
  cleanup?: () => void;
};

type PdfJsDocument = {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfJsPage>;
  destroy?: () => Promise<void>;
};

type PdfJsModule = {
  GlobalWorkerOptions?: { workerSrc?: string };
  getDocument: (params: Record<string, unknown>) => {
    promise: Promise<PdfJsDocument>;
    destroy?: () => Promise<void>;
  };
};

let cachedPdfJs: Promise<PdfJsModule | null> | undefined;

function assertValidPdfBytes(bytes: Uint8Array, maxBytes: number): void {
  if (!bytes.byteLength || bytes.byteLength > maxBytes) {
    throw new Error("PDF 文件为空或超出大小上限");
  }
  const head = Buffer.from(bytes.subarray(0, Math.min(1024, bytes.byteLength))).toString("latin1");
  if (!head.includes("%PDF-")) {
    throw new Error("无效的 PDF 文件头");
  }
}

function collectPdfJsCandidates(): string[] {
  const candidates: string[] = [];
  const seen = new Set<string>();
  const add = (candidate: string) => {
    const resolved = path.resolve(candidate);
    if (!seen.has(resolved)) {
      seen.add(resolved);
      candidates.push(resolved);
    }
  };
  const roots = [path.dirname(fileURLToPath(import.meta.url)), process.cwd()];
  for (const start of roots) {
    let dir = path.resolve(start);
    for (let depth = 0; depth < 9; depth++) {
      add(
        path.join(dir, "apps", "web", "node_modules", "pdfjs-dist", "legacy", "build", "pdf.mjs"),
      );
      add(path.join(dir, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.mjs"));
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return candidates;
}

async function loadPdfJs(): Promise<PdfJsModule | null> {
  if (cachedPdfJs) return cachedPdfJs;
  cachedPdfJs = (async () => {
    // Try direct package specifier first without a static import so adapters needs 0 package.json changes.
    const directSpecifier = ["pdfjs-dist", "legacy", "build", "pdf.mjs"].join("/");
    try {
      const mod = (await import(directSpecifier)) as PdfJsModule;
      if (typeof mod?.getDocument === "function") return mod;
    } catch {
      // Fall through to monorepo local path lookup (compatible with offline cp -a deployments).
    }

    for (const candidate of collectPdfJsCandidates()) {
      if (!existsSync(candidate)) continue;
      try {
        const mod = (await import(pathToFileURL(candidate).href)) as PdfJsModule;
        if (typeof mod?.getDocument === "function") {
          const workerPath = path.join(path.dirname(candidate), "pdf.worker.mjs");
          if (mod.GlobalWorkerOptions && existsSync(workerPath)) {
            mod.GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;
          }
          return mod;
        }
      } catch {
        // Try next candidate path.
      }
    }
    return null;
  })();
  return cachedPdfJs;
}

function normalizePageText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function itemsToPageText(items: readonly PdfJsTextItem[]): string {
  const parts: string[] = [];
  let prevY: number | null = null;
  for (const item of items) {
    const str = typeof item.str === "string" ? item.str : "";
    const y =
      Array.isArray(item.transform) && typeof item.transform[5] === "number"
        ? item.transform[5]
        : null;
    if (prevY !== null && y !== null && Math.abs(y - prevY) > 2) {
      if (parts.length && !parts[parts.length - 1]?.endsWith("\n")) {
        parts.push("\n");
      }
    } else if (
      parts.length &&
      str.length > 0 &&
      !parts[parts.length - 1]?.endsWith("\n") &&
      !parts[parts.length - 1]?.endsWith(" ") &&
      !str.startsWith(" ")
    ) {
      parts.push(" ");
    }
    if (str.length > 0) parts.push(str);
    if (item.hasEOL && (!parts.length || !parts[parts.length - 1]?.endsWith("\n"))) {
      parts.push("\n");
    }
    if (y !== null) prevY = y;
  }
  return normalizePageText(parts.join(""));
}

async function extractWithPdfJs(
  pdfjs: PdfJsModule,
  bytes: Uint8Array,
  options: Required<Pick<PdfExtractOptions, "maxPages" | "maxChars" | "timeoutMs">> & {
    pageStart?: number;
    pageEnd?: number;
    signal?: AbortSignal;
  },
): Promise<PdfDocumentResult> {
  const deadline = Date.now() + options.timeoutMs;
  // Pass a fresh copy so pdfjs-dist never detaches the caller's underlying ArrayBuffer.
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);

  const loadingTask = pdfjs.getDocument({
    data: copy,
    useWorkerFetch: false,
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    stopAtErrors: false,
    verbosity: 0,
  });

  let doc: PdfJsDocument | undefined;
  try {
    doc = await loadingTask.promise;
    const totalPages = Math.max(0, Math.floor(doc.numPages));
    if (totalPages === 0) {
      throw new Error("PDF 不包含任何页面");
    }
    const start = Math.max(1, Math.min(totalPages, Math.floor(options.pageStart ?? 1)));
    const requestedEnd =
      options.pageEnd !== undefined
        ? Math.max(start, Math.min(totalPages, Math.floor(options.pageEnd)))
        : totalPages;
    const boundedEnd = Math.min(requestedEnd, start + options.maxPages - 1);
    const truncatedByPageLimit = boundedEnd < requestedEnd;

    const pages: PdfPageText[] = [];
    const ocrRequiredPages: number[] = [];
    let totalChars = 0;

    for (let p = start; p <= boundedEnd; p++) {
      options.signal?.throwIfAborted();
      if (Date.now() > deadline) {
        throw new Error("PDF 解析超时");
      }
      const page = await doc.getPage(p);
      try {
        const content = await page.getTextContent();
        let text = itemsToPageText(content.items ?? []);
        if (totalChars + text.length > options.maxChars) {
          text = text.slice(0, Math.max(0, options.maxChars - totalChars));
        }
        totalChars += text.length;
        const ocrRequired = text.length === 0;
        if (ocrRequired) ocrRequiredPages.push(p);
        pages.push({ page: p, text, charCount: text.length, ocrRequired });
      } finally {
        page.cleanup?.();
      }
    }

    return {
      totalPages,
      extractedPages: pages.length,
      truncatedByPageLimit,
      ocrRequiredPages,
      pages,
      engine: "pdfjs",
    };
  } finally {
    await doc?.destroy?.().catch(() => undefined);
    await loadingTask.destroy?.().catch(() => undefined);
  }
}

type RawPdfObject = {
  num: number;
  dict: string;
  stream?: Buffer;
};

function parsePdfObjects(buf: Buffer): Map<number, RawPdfObject> {
  const objects = new Map<number, RawPdfObject>();
  const latin1 = buf.toString("latin1");
  const headerRe = /(?:^|[\r\n])(\d+)\s+\d+\s+obj\b/g;

  for (let match = headerRe.exec(latin1); match !== null; match = headerRe.exec(latin1)) {
    const num = Number(match[1]);
    const bodyStart = match.index + match[0].length;
    const endObjIdx = latin1.indexOf("endobj", bodyStart);
    if (endObjIdx < 0) continue;

    const streamTagIdx = latin1.indexOf("stream", bodyStart);
    let dict: string;
    let stream: Buffer | undefined;

    if (streamTagIdx >= 0 && streamTagIdx < endObjIdx) {
      dict = latin1.slice(bodyStart, streamTagIdx);
      let streamStart = streamTagIdx + 6;
      if (buf[streamStart] === 0x0d && buf[streamStart + 1] === 0x0a) streamStart += 2;
      else if (buf[streamStart] === 0x0a || buf[streamStart] === 0x0d) streamStart += 1;

      const endStreamIdx = latin1.lastIndexOf("endstream", endObjIdx);
      if (endStreamIdx >= streamStart) {
        let streamEnd = endStreamIdx;
        if (streamEnd > streamStart && buf[streamEnd - 1] === 0x0a) streamEnd--;
        if (streamEnd > streamStart && buf[streamEnd - 1] === 0x0d) streamEnd--;
        stream = buf.subarray(streamStart, streamEnd);
      }
    } else {
      dict = latin1.slice(bodyStart, endObjIdx);
    }

    objects.set(num, { num, dict, stream });
    headerRe.lastIndex = endObjIdx + 6;
  }

  return objects;
}

function collectOrderedPageObjectNums(objects: Map<number, RawPdfObject>): number[] {
  const ordered: number[] = [];
  const visited = new Set<number>();

  const walk = (num: number) => {
    if (visited.has(num) || ordered.length > 5000) return;
    visited.add(num);
    const obj = objects.get(num);
    if (!obj) return;
    if (/\/Type\s*\/Pages\b/.test(obj.dict)) {
      const kidsMatch = /\/Kids\s*\[([^\]]*)\]/.exec(obj.dict);
      if (kidsMatch?.[1]) {
        for (const ref of kidsMatch[1].matchAll(/(\d+)\s+\d+\s+R\b/g)) {
          walk(Number(ref[1]));
        }
      }
      return;
    }
    if (/\/Type\s*\/Page\b/.test(obj.dict)) {
      ordered.push(num);
    }
  };

  // Start from /Catalog -> /Pages if present.
  for (const obj of objects.values()) {
    if (/\/Type\s*\/Catalog\b/.test(obj.dict)) {
      const pagesRef = /\/Pages\s+(\d+)\s+\d+\s+R\b/.exec(obj.dict);
      if (pagesRef?.[1]) {
        walk(Number(pagesRef[1]));
        break;
      }
    }
  }

  if (ordered.length > 0) return ordered;

  // Fallback: collect all /Type /Page objects in object-number order.
  const pageNums = [...objects.values()]
    .filter((o) => /\/Type\s*\/Page\b/.test(o.dict) && !/\/Type\s*\/Pages\b/.test(o.dict))
    .map((o) => o.num)
    .sort((a, b) => a - b);
  return pageNums;
}

function decompressPdfStream(obj: RawPdfObject): Buffer | null {
  if (!obj.stream) return null;
  if (/\/FlateDecode\b/.test(obj.dict)) {
    try {
      return inflateSync(obj.stream, { maxOutputLength: MAX_STREAM_EXPANDED });
    } catch {
      try {
        return inflateRawSync(obj.stream, { maxOutputLength: MAX_STREAM_EXPANDED });
      } catch {
        return null;
      }
    }
  }
  // Skip unsupported binary compression filters (e.g. DCTDecode/JPXDecode images).
  if (/\/Filter\s*(?:\/[A-Za-z0-9]+|\[)/.test(obj.dict)) {
    return null;
  }
  return obj.stream;
}

function decodePdfBytes(raw: Uint8Array): string {
  if (raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
    // UTF-16BE with BOM
    const units: number[] = [];
    for (let i = 2; i + 1 < raw.length; i += 2) {
      units.push(((raw[i] ?? 0) << 8) | (raw[i + 1] ?? 0));
    }
    return String.fromCharCode(...units);
  }
  const buf = Buffer.from(raw);
  const utf8 = buf.toString("utf8");
  if (!utf8.includes("\uFFFD")) return utf8;
  return buf.toString("latin1");
}

function decodeLiteralPdfString(src: string, startIndex: number): { text: string; next: number } {
  const bytes: number[] = [];
  let depth = 1;
  let i = startIndex + 1;
  while (i < src.length && depth > 0) {
    const ch = src[i]!;
    if (ch === "\\") {
      const next = src[i + 1];
      if (next === undefined) {
        i++;
        break;
      }
      if (next === "n") {
        bytes.push(0x0a);
        i += 2;
      } else if (next === "r") {
        bytes.push(0x0d);
        i += 2;
      } else if (next === "t") {
        bytes.push(0x09);
        i += 2;
      } else if (next === "b") {
        bytes.push(0x08);
        i += 2;
      } else if (next === "f") {
        bytes.push(0x0c);
        i += 2;
      } else if (next === "(" || next === ")" || next === "\\") {
        bytes.push(next.charCodeAt(0));
        i += 2;
      } else if (next === "\r" || next === "\n") {
        i += next === "\r" && src[i + 2] === "\n" ? 3 : 2;
      } else if (next >= "0" && next <= "7") {
        const oct = src.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0] ?? next;
        bytes.push(Number.parseInt(oct, 8) & 0xff);
        i += 1 + oct.length;
      } else {
        bytes.push(next.charCodeAt(0) & 0xff);
        i += 2;
      }
    } else if (ch === "(") {
      depth++;
      bytes.push(0x28);
      i++;
    } else if (ch === ")") {
      depth--;
      if (depth > 0) bytes.push(0x29);
      i++;
    } else {
      bytes.push(ch.charCodeAt(0) & 0xff);
      i++;
    }
  }
  return { text: decodePdfBytes(new Uint8Array(bytes)), next: i };
}

function decodeHexPdfString(hexRaw: string): string {
  const clean = hexRaw.replace(/\s+/g, "");
  if (!clean) return "";
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const bytes = new Uint8Array(padded.length / 2);
  for (let i = 0; i < padded.length; i += 2) {
    const val = Number.parseInt(padded.slice(i, i + 2), 16);
    bytes[i / 2] = Number.isNaN(val) ? 0x20 : val;
  }
  return decodePdfBytes(bytes);
}

function extractTextFromContentStream(streamText: string): string {
  const chunks: string[] = [];
  let inText = false;
  let i = 0;
  let pendingStrings: string[] = [];
  let arrayStrings: string[] | null = null;

  const flushLineBreak = () => {
    if (chunks.length && !chunks[chunks.length - 1]?.endsWith("\n")) {
      chunks.push("\n");
    }
  };

  while (i < streamText.length) {
    const ch = streamText[i]!;
    if (ch === "%") {
      const nl = streamText.indexOf("\n", i);
      i = nl < 0 ? streamText.length : nl + 1;
      continue;
    }
    if (ch <= " ") {
      i++;
      continue;
    }
    if (ch === "(") {
      const { text, next } = decodeLiteralPdfString(streamText, i);
      if (inText) {
        if (arrayStrings) arrayStrings.push(text);
        else pendingStrings.push(text);
      }
      i = next;
      continue;
    }
    if (ch === "<" && streamText[i + 1] !== "<") {
      const end = streamText.indexOf(">", i + 1);
      if (end < 0) break;
      const decoded = decodeHexPdfString(streamText.slice(i + 1, end));
      if (inText) {
        if (arrayStrings) arrayStrings.push(decoded);
        else pendingStrings.push(decoded);
      }
      i = end + 1;
      continue;
    }
    if (ch === "[" && inText) {
      arrayStrings = [];
      i++;
      continue;
    }
    if (ch === "]" && inText && arrayStrings) {
      pendingStrings.push(arrayStrings.join(""));
      arrayStrings = null;
      i++;
      continue;
    }
    // Read token / operator
    let j = i;
    while (j < streamText.length && !/[\s()<>[\]{}/%]/.test(streamText[j]!)) {
      j++;
    }
    if (j === i) {
      i++;
      continue;
    }
    const token = streamText.slice(i, j);
    i = j;

    if (token === "BT") {
      inText = true;
      pendingStrings = [];
      arrayStrings = null;
    } else if (token === "ET") {
      inText = false;
      pendingStrings = [];
      arrayStrings = null;
      flushLineBreak();
    } else if (inText) {
      if (token === "Tj" || token === "TJ") {
        if (pendingStrings.length) {
          chunks.push(pendingStrings.join(""));
          pendingStrings = [];
        }
      } else if (token === "'" || token === '"') {
        flushLineBreak();
        if (pendingStrings.length) {
          chunks.push(pendingStrings.join(""));
          pendingStrings = [];
        }
      } else if (token === "T*" || token === "Td" || token === "TD" || token === "Tm") {
        flushLineBreak();
      }
    }
  }

  return normalizePageText(chunks.join(""));
}

/**
 * Pure-Node (node:zlib inflateSync) fallback PDF page-by-page text extractor.
 * Requires zero external packages and enforces strict page, char, and timeout caps.
 */
export function extractPdfFallback(
  bytes: Uint8Array,
  options: PdfExtractOptions = {},
): PdfDocumentResult {
  const maxBytes = options.maxBytes ?? MAX_PDF_BYTES;
  const maxPages = Math.max(1, Math.min(5000, options.maxPages ?? DEFAULT_MAX_PDF_PAGES));
  const maxChars = Math.max(1024, options.maxChars ?? DEFAULT_MAX_PDF_CHARS);
  const timeoutMs = Math.max(1000, options.timeoutMs ?? DEFAULT_PDF_TIMEOUT_MS);
  const deadline = Date.now() + timeoutMs;

  assertValidPdfBytes(bytes, maxBytes);
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const objects = parsePdfObjects(buf);
  const pageObjNums = collectOrderedPageObjectNums(objects);
  const totalPages = pageObjNums.length;
  if (totalPages === 0) {
    throw new Error("PDF 无法定位页面结构");
  }

  const start = Math.max(1, Math.min(totalPages, Math.floor(options.pageStart ?? 1)));
  const requestedEnd =
    options.pageEnd !== undefined
      ? Math.max(start, Math.min(totalPages, Math.floor(options.pageEnd)))
      : totalPages;
  const boundedEnd = Math.min(requestedEnd, start + maxPages - 1);
  const truncatedByPageLimit = boundedEnd < requestedEnd;

  const pages: PdfPageText[] = [];
  const ocrRequiredPages: number[] = [];
  let totalChars = 0;

  for (let p = start; p <= boundedEnd; p++) {
    options.signal?.throwIfAborted();
    if (Date.now() > deadline) {
      throw new Error("PDF 解析超时");
    }
    const pageObj = objects.get(pageObjNums[p - 1]!);
    const contentRefs: number[] = [];
    if (pageObj) {
      const arrayMatch = /\/Contents\s*\[([^\]]*)\]/.exec(pageObj.dict);
      if (arrayMatch?.[1]) {
        for (const ref of arrayMatch[1].matchAll(/(\d+)\s+\d+\s+R\b/g)) {
          contentRefs.push(Number(ref[1]));
        }
      } else {
        const singleMatch = /\/Contents\s+(\d+)\s+\d+\s+R\b/.exec(pageObj.dict);
        if (singleMatch?.[1]) {
          contentRefs.push(Number(singleMatch[1]));
        }
      }
    }

    const pageParts: string[] = [];
    for (const refNum of contentRefs) {
      const streamObj = objects.get(refNum);
      if (!streamObj) continue;
      const decoded = decompressPdfStream(streamObj);
      if (!decoded) continue;
      const extracted = extractTextFromContentStream(decoded.toString("latin1"));
      if (extracted) pageParts.push(extracted);
    }

    let text = normalizePageText(pageParts.join("\n"));
    if (totalChars + text.length > maxChars) {
      text = text.slice(0, Math.max(0, maxChars - totalChars));
    }
    totalChars += text.length;
    const ocrRequired = text.length === 0;
    if (ocrRequired) ocrRequiredPages.push(p);
    pages.push({ page: p, text, charCount: text.length, ocrRequired });
  }

  return {
    totalPages,
    extractedPages: pages.length,
    truncatedByPageLimit,
    ocrRequiredPages,
    pages,
    engine: "fallback",
  };
}

/**
 * Extract structured page-by-page text from a PDF in-process without starting any cloud computer.
 * Primary engine dynamically loads monorepo pdfjs-dist/legacy/build/pdf.mjs;
 * automatically falls back to built-in pure-Node inflateSync parser if unavailable.
 */
export async function extractPdfDocument(
  bytes: Uint8Array,
  options: PdfExtractOptions = {},
): Promise<PdfDocumentResult> {
  const maxBytes = options.maxBytes ?? MAX_PDF_BYTES;
  const maxPages = Math.max(1, Math.min(5000, options.maxPages ?? DEFAULT_MAX_PDF_PAGES));
  const maxChars = Math.max(1024, options.maxChars ?? DEFAULT_MAX_PDF_CHARS);
  const timeoutMs = Math.max(1000, options.timeoutMs ?? DEFAULT_PDF_TIMEOUT_MS);

  assertValidPdfBytes(bytes, maxBytes);
  options.signal?.throwIfAborted();

  if (!options.forceFallback) {
    const pdfjs = await loadPdfJs();
    if (pdfjs) {
      try {
        return await extractWithPdfJs(pdfjs, bytes, {
          pageStart: options.pageStart,
          pageEnd: options.pageEnd,
          maxPages,
          maxChars,
          timeoutMs,
          signal: options.signal,
        });
      } catch (error) {
        options.signal?.throwIfAborted();
        if (error instanceof Error && error.message === "PDF 解析超时") {
          throw error;
        }
        // Fall back to pure-Node parser on pdfjs runtime incompatibilities.
      }
    }
  }

  return extractPdfFallback(bytes, {
    ...options,
    maxBytes,
    maxPages,
    maxChars,
    timeoutMs,
  });
}

export function formatPdfPages(doc: PdfDocumentResult): string {
  return doc.pages
    .map((p) =>
      p.ocrRequired ? `第${p.page}页 [扫描件/无文本层，需要 OCR]` : `第${p.page}页 ${p.text}`,
    )
    .join("\n");
}

export type PdfSearchMatch = {
  page: number;
  snippet: string;
};

export function searchPdfDocument(
  doc: PdfDocumentResult,
  query: string,
  limit = 20,
): { matchCount: number; matches: PdfSearchMatch[]; truncated: boolean } {
  const needle = query.trim().toLowerCase();
  if (!needle) return { matchCount: 0, matches: [], truncated: false };
  const cap = Math.max(1, Math.min(100, limit));
  const matches: PdfSearchMatch[] = [];
  let matchCount = 0;

  for (const page of doc.pages) {
    if (!page.text) continue;
    const lower = page.text.toLowerCase();
    let idx = lower.indexOf(needle);
    while (idx >= 0) {
      matchCount++;
      if (matches.length < cap) {
        const from = Math.max(0, idx - 80);
        const to = Math.min(page.text.length, idx + needle.length + 120);
        const snippet = page.text.slice(from, to).replace(/\s+/g, " ").trim();
        matches.push({ page: page.page, snippet });
      }
      idx = lower.indexOf(needle, idx + Math.max(1, needle.length));
    }
  }

  return { matchCount, matches, truncated: matchCount > matches.length };
}
