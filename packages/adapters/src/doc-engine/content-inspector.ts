import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { DocError, requireDoc } from "@rakazo/db/doc-engine";

const office = "application/vnd.openxmlformats-officedocument.";
const mimeTypes = new Map(
  Object.entries({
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
function check(ok: unknown, code = "MAGIC_MISMATCH"): asserts ok {
  if (!ok) throw new DocError(code, 415);
}
function executable(b: Buffer) {
  return /^(?:4d5a|7f454c46|cafebabe|feedfac[ef]|c[ef]faedfe|2321)/.test(
    b.subarray(0, 4).toString("hex"),
  );
}
// Walk the central directory before expansion. Never trust declared lengths as output limits.
function inspectZip(b: Buffer, ext: string) {
  const end = b.lastIndexOf(Buffer.from("504b0506", "hex"));
  check(end >= 0 && end + 22 <= b.length && end + 22 + b.readUInt16LE(end + 20) === b.length);
  const count = b.readUInt16LE(end + 10);
  let pos = b.readUInt32LE(end + 16),
    expanded = 0;
  check(count > 0 && count <= 5000 && pos + b.readUInt32LE(end + 12) === end, "ZIP_BOMB_OR_XXE");
  const entries = new Set<string>();
  for (let i = 0; i < count; i++) {
    check(pos + 46 <= end && b.readUInt32LE(pos) === 0x02014b50);
    const method = b.readUInt16LE(pos + 10),
      packed = b.readUInt32LE(pos + 20),
      size = b.readUInt32LE(pos + 24),
      len = b.readUInt16LE(pos + 28),
      local = b.readUInt32LE(pos + 42);
    check(
      !(b.readUInt16LE(pos + 8) & 1) &&
        (method === 0 || method === 8) &&
        local + 30 <= pos &&
        b.readUInt32LE(local) === 0x04034b50,
    );
    expanded += size;
    check(size <= 33554432 && expanded <= 134217728, "ZIP_BOMB_OR_XXE");
    const name = b.toString("utf8", pos + 46, pos + 46 + len);
    check(
      name &&
        !entries.has(name) &&
        !/(?:^\/|\\|:|\0|(?:^|\/)\.\.(?:\/|$))/.test(name) &&
        b.toString("utf8", local + 30, local + 30 + b.readUInt16LE(local + 26)) === name,
    );
    check(!/(vbaProject\.bin|macrosheets\/|activeX\/|\.exe$|\.dll$)/i.test(name), "MACRO_BLOCKED");
    const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    check(start + packed <= pos && b.readUInt16LE(local + 8) === method);
    const payload = b.subarray(start, start + packed);
    const data =
      method === 0 ? payload : inflateRawSync(payload, { maxOutputLength: Math.max(1, size) });
    check(data.length === size && !executable(data));
    if (/\.(?:xml|rels|svg)$/i.test(name)) {
      check(
        isUtf8(data) &&
          !data.includes(0) &&
          !/<!(?:DOCTYPE|ENTITY)\b|TargetMode\s*=\s*["']External|macroEnabled|<script\b/i.test(
            data.toString(),
          ),
        "ZIP_BOMB_OR_XXE",
      );
    }
    entries.add(name);
    pos += 46 + len + b.readUInt16LE(pos + 30) + b.readUInt16LE(pos + 32);
  }
  check(pos === end);
  if (ext !== "zip")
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
  check(isUtf8(b) && !b.includes(0));
  const text = b.toString();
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
function isGltfJson(bytes: Buffer) {
  if (!isUtf8(bytes)) return false;
  try {
    return JSON.parse(bytes.toString())?.asset?.version === "2.0";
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
  switch (ext) {
    case "docx":
    case "xlsx":
    case "pptx":
    case "zip":
      check(magic("504b0304"));
      try {
        inspectZip(b, ext);
      } catch (e) {
        if (e instanceof DocError) throw e;
        throw new DocError("ZIP_BOMB_OR_XXE", 415);
      }
      break;
    case "doc":
    case "xls":
    case "ppt":
      check(
        magic("d0cf11e0a1b11ae1") &&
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
    case "glb": {
      check(
        b.length >= 20 &&
          at("glTF") &&
          b.readUInt32LE(4) === 2 &&
          b.readUInt32LE(8) === b.length &&
          at("JSON", 16),
      );
      let pos = 12;
      while (pos < b.length) {
        check(pos + 8 <= b.length);
        const length = b.readUInt32LE(pos);
        const end = pos + 8 + length;
        check(length % 4 === 0 && end <= b.length);
        if (pos === 12) check(isGltfJson(b.subarray(20, end)));
        pos = end;
      }
      break;
    }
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
      inspectText(b, ext);
  }
  return { ext, mime, size: b.length, sha256: createHash("sha256").update(b).digest("hex") };
}
