import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { crc32, inflateRawSync } from "node:zlib";
import { cadExtension } from "@rakazo/contracts/cad-preview";
import { DocError, requireDoc } from "@rakazo/db/doc-engine";
import { inspectCad } from "./cad-inspector.js";
import { inspectModel, modelMimes } from "./model-formats.js";
import {
  check,
  checkContainerRoot,
  csvText,
  inspectPreview,
  previewMimes,
} from "./preview-formats.js";

const office = "application/vnd.openxmlformats-officedocument.";
const mimeTypes = new Map(
  Object.entries({
    ...previewMimes,
    docx: `${office}wordprocessingml.document`,
    xlsx: `${office}spreadsheetml.sheet`,
    pptx: `${office}presentationml.presentation`,
    doc: "application/msword",
    xls: "application/vnd.ms-excel",
    ppt: "application/vnd.ms-powerpoint",
    md: "text/markdown",
    markdown: "text/markdown",
    mdown: "text/markdown",
    native: "text/plain",
    tldoc: "text/plain",
    torchdoc: "text/plain",
    torchling: "text/plain",
    standard: "text/plain",
    tsx: "text/plain",
    jsx: "text/plain",
    mjs: "text/plain",
    cjs: "text/plain",
    log: "text/plain",
    csv: "text/csv",
    txt: "text/plain",
    json: "application/json",
    yaml: "application/yaml",
    yml: "application/yaml",
    ts: "text/plain",
    js: "text/plain",
    sql: "text/plain",
    pdf: "application/pdf",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    glb: "model/gltf-binary",
    mp4: "video/mp4",
    webm: "video/webm",
    mov: "video/quicktime",
    ogg: "audio/ogg",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    zip: "application/zip",
  }),
);
export function fileMime(name: string) {
  return mimeTypes.get(extension(name));
}
function extension(name: string) {
  return name.slice(name.lastIndexOf(".") + 1).toLowerCase();
}
export function safeHeaders() {
  return {
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
    "Content-Security-Policy":
      "default-src 'none'; sandbox; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-site",
  } as const;
}

function executable(b: Buffer) {
  return /^(?:4d5a|7f454c46|cafebabe|feedfac[ef]|c[ef]faedfe|2321)/.test(
    b.subarray(0, 4).toString("hex"),
  );
}

function extras(b: Buffer, start: number, end: number) {
  check(end <= b.length);
  for (let p = start; p < end; ) {
    check(p + 4 <= end);
    // ZIP64, Unicode path overrides, Unix link payloads and AES.
    check(![1, 0x7075, 0x000d, 0x756e, 0x9901].includes(b.readUInt16LE(p)));
    p += 4 + b.readUInt16LE(p + 2);
    check(p <= end);
  }
}
function inspectZip(b: Buffer, ext: string) {
  let end = b.length - 22;
  for (; end >= Math.max(0, b.length - 65557); end--) {
    if (b.readUInt32LE(end) === 0x06054b50 && end + 22 + b.readUInt16LE(end + 20) === b.length)
      break;
  }
  check(end >= Math.max(0, b.length - 65557) && b.readUInt32LE(end + 4) === 0);
  const count = b.readUInt16LE(end + 10),
    central = b.readUInt32LE(end + 16);
  check(
    count &&
      count <= 5000 &&
      count === b.readUInt16LE(end + 8) &&
      central + b.readUInt32LE(end + 12) === end &&
      end - central <= 8 * 1024 * 1024,
    "ZIP_BOMB_OR_XXE",
  );
  let pos = central,
    total = 0,
    compressed = 0;
  const names = new Set<string>(),
    entries = new Set<string>();
  const spans: { start: number; end: number }[] = [];
  for (let i = 0; i < count; i++) {
    check(pos + 46 <= end && b.readUInt32LE(pos) === 0x02014b50);
    const flags = b.readUInt16LE(pos + 8),
      method = b.readUInt16LE(pos + 10),
      crc = b.readUInt32LE(pos + 16),
      packed = b.readUInt32LE(pos + 20),
      size = b.readUInt32LE(pos + 24),
      len = b.readUInt16LE(pos + 28),
      local = b.readUInt32LE(pos + 42),
      attr = b.readUInt32LE(pos + 38),
      type = attr >>> 28;
    const next = pos + 46 + len + b.readUInt16LE(pos + 30);
    check(
      next <= end &&
        len &&
        len <= 4096 &&
        !(flags & ~0x80e) &&
        b.readUInt16LE(pos + 34) === 0 &&
        b.readUInt16LE(pos + 6) < 45 &&
        (method === 8 || (method === 0 && size === packed)) &&
        [0, 4, 8].includes(type) &&
        !(attr & 0x400),
    );
    extras(b, pos + 46 + len, next);
    total += size;
    compressed += packed;
    check(
      size <= 33554432 &&
        total <= 134217728 &&
        packed <= 34603008 &&
        size <= 100 * packed &&
        total <= 100 * compressed,
      "ZIP_BOMB_OR_XXE",
    );
    const encoded = b.subarray(pos + 46, pos + 46 + len);
    check(isUtf8(encoded));
    const name = encoded.toString(),
      key = name.normalize("NFKC").toLowerCase().replace(/\/$/, "");
    check(
      !names.has(key) &&
        !/[\\:\p{Cc}]/u.test(key) &&
        key.split("/").every((s) => s && !/[. ]$/.test(s)) &&
        (type !== 4 || name.endsWith("/")) &&
        (!name.endsWith("/") || size === 0),
    );
    names.add(key);
    check(!/(vbaProject\.bin|macrosheets\/|activeX\/|\.exe$|\.dll$)/i.test(name), "MACRO_BLOCKED");
    check(
      local + 30 <= central &&
        b.readUInt32LE(local) === 0x04034b50 &&
        b.readUInt16LE(local + 4) < 45 &&
        b.readUInt16LE(local + 6) === flags &&
        b.readUInt16LE(local + 8) === method &&
        b.readUInt16LE(local + 26) === len &&
        b.subarray(local + 30, local + 30 + len).equals(encoded),
    );
    const start = local + 30 + len + b.readUInt16LE(local + 28);
    check(start + packed <= central);
    extras(b, local + 30 + len, start);
    let stop = start + packed;
    if (flags & 8) {
      check(stop + 12 <= central);
      if (b.readUInt32LE(stop) === 0x08074b50) stop += 4;
      check(
        stop + 12 <= central &&
          b.readUInt32LE(stop) === crc &&
          b.readUInt32LE(stop + 4) === packed &&
          b.readUInt32LE(stop + 8) === size,
      );
      stop += 12;
    }
    for (const [offset, value] of [
      [14, crc],
      [18, packed],
      [22, size],
    ] as const) {
      const v = b.readUInt32LE(local + offset);
      check(v === value || (flags & 8 && v === 0));
    }
    spans.push({ start: local, end: stop });
    const payload = b.subarray(start, start + packed);
    const data =
      method === 0 ? payload : inflateRawSync(payload, { maxOutputLength: Math.max(1, size) });
    check(data.length === size && crc32(data) === crc && !executable(data));
    if (/\.(?:xml|rels|svg|model)$/i.test(name)) {
      check(
        isUtf8(data) &&
          !data.includes(0) &&
          !/<!\s*(?:DOCTYPE|ENTITY)\b|TargetMode\s*=\s*["']External|macroEnabled|<(?:[\w.-]+:)?script\b/i.test(
            data.toString(),
          ),
        "ZIP_BOMB_OR_XXE",
      );
    }
    checkContainerRoot(ext, name, data);
    entries.add(name);
    pos = next + b.readUInt16LE(pos + 32);
  }
  check(pos === end);
  spans.sort((a, b) => a.start - b.start);
  check(spans.every((s, i) => s.start >= (spans[i - 1]?.end ?? 0)));
  if (ext === "vsdx")
    check(
      ["[Content_Types].xml", "_rels/.rels", "visio/document.xml", "visio/pages/pages.xml"].every(
        (name) => entries.has(name),
      ),
    );
  else if (ext === "ofd") check(entries.has("OFD.xml"));
  else if (ext === "xmind") check(entries.has("content.json") || entries.has("content.xml"));
  else if (ext === "3mf") check(entries.has("3D/3dmodel.model"));
  else if (ext !== "zip")
    check(
      entries.has("[Content_Types].xml") &&
        entries.has(
          ext === "docx"
            ? "word/document.xml"
            : ext === "xlsx"
              ? "xl/workbook.xml"
              : "ppt/presentation.xml",
        ),
    );
}

function inspectText(b: Buffer, ext: string) {
  requireDoc(b.length <= 52428800, "SIZE_EXCEEDED", 413);
  if (ext !== "csv") check(isUtf8(b) && !b.includes(0));
  const text = ext === "csv" ? csvText(b) : b.toString();
  check(
    !/^\s*(?:#!|@echo\s+off)|<\s*(?:!doctype|html|svg|script|iframe|object|embed|meta|style|link|base|form)\b|\bon[a-z]+\s*=|(?:javascript|vbscript)\s*:/i.test(
      text,
    ),
    "UNTRUSTED_HTML_SCRIPT",
  );
  let line = 0,
    lines = 1;
  for (const c of text) {
    if (c === "\n") {
      line = 0;
      lines++;
    } else line++;
    requireDoc(line <= 1048576 && lines <= 1000000, "SIZE_EXCEEDED", 413);
  }
  if (ext === "json") {
    let depth = 0,
      quoted = false,
      escaped = false;
    for (const c of text) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (quoted && c === "\\") {
        escaped = true;
        continue;
      }
      if (c === '"') quoted = !quoted;
      if (!quoted) {
        if (c === "[" || c === "{") depth++;
        if (c === "]" || c === "}") depth--;
        check(depth <= 128);
      }
    }
    check(isValidJson(text));
  }
}
function isValidJson(value: string) {
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}
export function inspectContent(name: string, b: Buffer) {
  const ext = extension(name),
    mime = fileMime(name);
  check(
    name.length <= 200 &&
      !/[\\/\p{Cc}]/u.test(name) &&
      name.lastIndexOf(".") > 0 &&
      mime &&
      b.length > 0 &&
      !executable(b),
  );
  requireDoc(b.length <= 536870912, "SIZE_EXCEEDED", 413);
  const at = (v: string, pos = 0) => b.toString("latin1", pos, pos + v.length) === v;
  const magic = (hex: string) => b.subarray(0, hex.length / 2).toString("hex") === hex;
  const cad = cadExtension.safeParse(ext);
  if (cad.success) requireDoc(b.length <= 200 * 1024 * 1024, "SIZE_EXCEEDED", 413);
  switch (ext) {
    case "vsdx":
    case "docx":
    case "xlsx":
    case "pptx":
    case "ofd":
    case "xmind":
    case "3mf":
    case "zip":
      check(magic("504b0304"));
      try {
        inspectZip(b, ext);
        if (ext === "3mf") {
          check(modelMimes.has(mime));
          inspectModel(ext, b);
        }
      } catch (e) {
        if (e instanceof DocError) throw e;
        throw new DocError("ZIP_BOMB_OR_XXE", 415);
      }
      break;
    case "heic":
    case "heif":
    case "tiff":
    case "tif":
    case "svg":
    case "drawio":
      inspectPreview(ext, b);
      break;
    case "obj":
    case "mtl":
    case "stl":
    case "gltf":
    case "glb":
      check(modelMimes.has(mime));
      inspectModel(ext, b);
      break;
    case "doc":
    case "xls":
    case "ppt":
      check(
        magic("d0cf11e0a1b11ae1") &&
          !b.includes(Buffer.from("__properties_version1.0", "utf16le")) &&
          b.length >= 512 &&
          b.includes(
            Buffer.from(
              ext === "doc" ? "WordDocument" : ext === "xls" ? "Workbook" : "PowerPoint Document",
              "utf16le",
            ),
          ),
      );
      check(
        !b.includes(Buffer.from("VBA", "utf16le")) && !b.includes(Buffer.from("Macros", "utf16le")),
        "MACRO_BLOCKED",
      );
      break;
    case "pdf":
      check(at("%PDF-") && b.subarray(-2048).includes("%%EOF"));
      check(
        !/\/(?:JavaScript|JS|Launch|EmbeddedFile|OpenAction|RichMedia|AA)\b/i.test(
          b.toString("latin1"),
        ),
        "UNTRUSTED_HTML_SCRIPT",
      );
      break;
    case "png":
      check(magic("89504e470d0a1a0a") && at("IHDR", 12) && at("IEND", b.length - 8));
      break;
    case "jpeg":
    case "jpg":
      check(magic("ffd8ff") && b.length > 12 && b.readUInt16BE(b.length - 2) === 0xffd9);
      break;
    case "gif":
      check((at("GIF89a") || at("GIF87a")) && b.length >= 14 && b.at(-1) === 59);
      break;
    case "webp":
      check(at("RIFF") && at("WEBP", 8) && at("VP8", 12) && b.readUInt32LE(4) + 8 === b.length);
      break;
    case "wav":
      check(
        at("RIFF") &&
          at("WAVE", 8) &&
          at("fmt ", 12) &&
          b.includes("data") &&
          b.readUInt32LE(4) + 8 === b.length,
      );
      break;
    case "mp4":
    case "mov":
      check(
        at("ftyp", 4) &&
          b.readUInt32BE(0) >= 12 &&
          b.readUInt32BE(0) <= b.length &&
          b.includes("mdat") &&
          b.includes("moov"),
      );
      break;
    case "webm":
      check(magic("1a45dfa3") && b.subarray(0, 4096).includes("webm"));
      break;
    case "ogg":
      check(at("OggS") && b.length > 27 && b[4] === 0);
      break;
    case "mp3":
      check(b.length > 10 && (at("ID3") || (b[0] === 255 && ((b[1] ?? 0) & 224) === 224)));
      break;
    default:
      if (cad.success) inspectCad(cad.data, b);
      else inspectText(b, ext);
  }
  const detected =
    ext === "csv" && !isUtf8(b)
      ? `text/csv; charset=${b[0] === 255 && b[1] === 254 ? "utf-16le" : b[0] === 254 && b[1] === 255 ? "utf-16be" : "gb18030"}`
      : mime;
  return {
    ext,
    mime: detected,
    size: b.length,
    sha256: createHash("sha256").update(b).digest("hex"),
  };
}
