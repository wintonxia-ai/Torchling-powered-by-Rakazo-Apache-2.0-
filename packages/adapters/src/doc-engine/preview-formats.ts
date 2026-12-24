import { isUtf8 } from "node:buffer";
import { DocError } from "@rakazo/db/doc-engine";
import { XMLValidator } from "fast-xml-parser";

export const previewMimes = {
  dxf: "image/vnd.dxf",
  dwg: "image/vnd.dwg",
  step: "model/step",
  stp: "model/step",
  iges: "model/iges",
  igs: "model/iges",
  ifc: "application/x-step",
  vsdx: "application/vnd.ms-visio.drawing",
  eml: "message/rfc822",
  msg: "application/vnd.ms-outlook",
  "7z": "application/x-7z-compressed",
  rar: "application/vnd.rar",
  mpp: "application/vnd.ms-project",
  ofd: "application/ofd",
  xmind: "application/vnd.xmind.workbook",
  drawio: "application/vnd.jgraph.mxfile",
  // Never expose an original SVG to image/* inline or thumbnail routes.
  // Only the sandbox creates image/svg+xml from its own reconstructed tree.
  svg: "application/octet-stream",
  tif: "image/tiff",
  tiff: "image/tiff",
  heic: "image/heic",
  heif: "image/heif",
  gltf: "model/gltf+json",
  obj: "model/obj",
  stl: "model/stl",
  mtl: "model/mtl",
  "3mf": "model/3mf",
};

export function check(ok: unknown, code = "MAGIC_MISMATCH"): asserts ok {
  if (!ok) throw new DocError(code, 415);
}

export function csvText(b: Buffer) {
  let text: string;
  try {
    const bom = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;
    const charset =
      b[0] === 255 && b[1] === 254
        ? "utf-16le"
        : b[0] === 254 && b[1] === 255
          ? "utf-16be"
          : bom || isUtf8(b)
            ? "utf-8"
            : "gb18030";
    text = new TextDecoder(charset, { fatal: true }).decode(b);
  } catch {
    throw new DocError("MAGIC_MISMATCH", 415);
  }
  check(text.length);
  // Avoid a second full-size copy of a delimiter-heavy file.
  let quoted = false,
    start = true,
    closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const code = text.charCodeAt(i);
    check(code === 9 || code === 10 || code === 13 || (code >= 32 && (code < 127 || code > 159)));
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') i++;
        else {
          quoted = false;
          closed = true;
        }
      }
    } else if (c === "," || c === ";" || c === "\t" || c === "\n" || c === "\r") {
      closed = false;
      start = true;
    } else {
      check(!closed);
      if (c === '"') {
        check(start);
        quoted = true;
      }
      start = false;
    }
  }
  check(!quoted);
  return text;
}

function documentRoot(bytes: Buffer) {
  check(bytes.length <= 8 * 1024 * 1024 && isUtf8(bytes) && !bytes.includes(0));
  const xml = bytes.toString().trim();
  check(!/<!\s*(?:DOCTYPE|ENTITY)\b|<\?xml-stylesheet\b/i.test(xml), "ZIP_BOMB_OR_XXE");
  check(XMLValidator.validate(xml) === true);
  const root = xml
    .replace(/^<\?xml\s[^?]*\?>\s*/, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .trimStart();
  return /^<(?:[\w.-]+:)?([\w.-]+)(?=[\s/>])/.exec(root)?.[1];
}

export function checkContainerRoot(ext: string, path: string, data: Buffer) {
  if (ext === "vsdx") {
    check(/^(?:\[Content_Types\]\.xml|(?:_rels|visio|docProps)\/[\w./-]+)$/.test(path));
    if (path.endsWith("/")) return;
    if (/^visio\/media\/[\w-]+\.(?:png|jpg|jpeg)$/.test(path)) {
      check(
        path.endsWith(".png")
          ? data.toString("hex", 0, 8) === "89504e470d0a1a0a"
          : data.readUInt16BE(0) === 0xffd8,
      );
      return;
    }
    check(/\.(?:rels|xml)$/.test(path) && !/embeddings|oleObject|vba|activex|macro/i.test(path));
    const root = documentRoot(data);
    const xml = data.toString();
    check(
      !/<!|(?:javascript|vbscript|file|data)\s*:|(?:vbaProject|oleObject|macroEnabled|ActiveX|<[\w:.-]*ForeignData)\b|\b(?:href|src|on\w+)\s*=/i.test(
        xml,
      ),
    );
    if (path.endsWith(".rels")) {
      check(root === "Relationships" && !/TargetMode\s*=|&/.test(xml));
      for (const tag of xml.matchAll(/<(?:[\w.-]+:)?Relationship\s[^<>]*>/g)) {
        const target = /\sTarget\s*=\s*["']([^"']+)["']/.exec(tag[0])?.[1];
        check(
          target && /^\/?[\w.-]+(?:\/[\w.-]+)*$/.test(target) && !target.split("/").includes(".."),
        );
      }
      if (path === "_rels/.rels")
        check(
          /<(?:[\w.-]+:)?Relationship\s[^<>]*\bTarget\s*=\s*["']\/?visio\/document\.xml["']/.test(
            xml,
          ) && /\/relationships\/document["']/.test(xml),
        );
    }
    if (path === "[Content_Types].xml")
      check(
        root === "Types" &&
          /<Override\s(?=[^<>]*PartName=["']\/visio\/document\.xml["'])(?=[^<>]*ContentType=["']application\/vnd\.ms-visio\.drawing\.main\+xml["'])/.test(
            xml,
          ),
      );
    if (!path.endsWith(".rels") && path !== "[Content_Types].xml") {
      const content = xml.replace(/\sxmlns(?::[\w.-]+)?\s*=\s*(?:"[^"]*"|'[^']*')/g, "");
      check(!/(?:https?|ftp):|\\\\|<[\w.-]*:?Hyperlink\b|&#(?:x[0-9a-f]+|[0-9]+);/i.test(content));
    }
    if (path === "visio/document.xml") check(root === "VisioDocument");
    if (path === "visio/pages/pages.xml")
      check(root === "Pages" && /<(?:[\w.-]+:)?Page[\s>]/.test(xml));
  }
  if (ext === "ofd" && path === "OFD.xml")
    check(documentRoot(data) === "OFD" && /<(?:[\w.-]+:)?DocRoot[\s>]/.test(data.toString()));
  if (ext === "3mf" && path === "3D/3dmodel.model") check(documentRoot(data) === "model");
  if (ext !== "xmind") return;
  if (path === "content.xml") check(documentRoot(data) === "xmap-content");
  if (path === "content.json") {
    check(data.length <= 8 * 1024 * 1024 && isUtf8(data));
    const sheets: unknown = JSON.parse(data.toString().replace(/^\uFEFF/, ""));
    check(
      Array.isArray(sheets) &&
        sheets.length &&
        sheets.every((s) => s?.rootTopic && typeof s.rootTopic === "object"),
    );
  }
}

export function inspectPreview(ext: string, b: Buffer) {
  if (ext === "svg" || ext === "drawio") {
    const root = documentRoot(b);
    check(ext === "svg" ? root === "svg" : root === "mxfile" || root === "mxGraphModel");
    if (ext === "drawio") check(root === "mxGraphModel" || /<diagram[\s>]/.test(b.toString()));
    return;
  }
  if (ext === "tif" || ext === "tiff") {
    const little = b.subarray(0, 4).equals(Buffer.from([73, 73, 42, 0]));
    check(b.length >= 14 && (little || b.subarray(0, 4).equals(Buffer.from([77, 77, 0, 42]))));
    const word = (at: number) => (little ? b.readUInt16LE(at) : b.readUInt16BE(at));
    const long = (at: number) => (little ? b.readUInt32LE(at) : b.readUInt32BE(at));
    let at = long(4),
      pages = 0;
    const seen = new Set<number>();
    while (at) {
      check(at >= 8 && at + 2 <= b.length && !seen.has(at) && ++pages <= 128);
      seen.add(at);
      const count = word(at);
      check(count > 0 && count <= 512 && at + 6 + count * 12 <= b.length);
      let w = 0,
        h = 0;
      const fields = new Map<number, number>();
      for (let i = at + 2; i < at + 2 + 12 * count; i += 12) {
        const tag = word(i);
        if ([273, 279, 324, 325].includes(tag)) {
          check(!fields.has(tag));
          fields.set(tag, i);
        }
        if (tag !== 256 && tag !== 257) continue;
        check(long(i + 4) === 1 && (word(i + 2) === 3 || word(i + 2) === 4));
        const n = word(i + 2) === 3 ? word(i + 8) : long(i + 8);
        if (tag === 256) w = n;
        else h = n;
      }
      check(w && h && w <= 16384 && h <= 16384 && w * h <= 16777216);
      const indices = fields.get(273) ?? fields.get(324),
        lengths = fields.get(279) ?? fields.get(325);
      check(indices && lengths);
      const blocks = long(indices + 4);
      check(blocks && blocks <= 65536 && long(lengths + 4) === blocks);
      function entry(tag: number, i: number) {
        const type = word(tag + 2);
        check(type === 3 || type === 4);
        const step = type === 3 ? 2 : 4;
        const pos = (blocks * step <= 4 ? tag + 8 : long(tag + 8)) + step * i;
        check(pos + step <= b.length);
        return step === 2 ? word(pos) : long(pos);
      }
      for (let i = 0; i < blocks; i++) {
        const start = entry(indices, i),
          size = entry(lengths, i);
        check(start >= 8 && size && start + size <= b.length);
      }
      at = long(at + 2 + count * 12);
    }
    check(pages);
    return;
  }
  check(b.length >= 24 && b.toString("latin1", 4, 8) === "ftyp");
  const length = b.readUInt32BE(0);
  check(length >= 16 && length <= 4096 && length <= b.length && length % 4 === 0);
  let hevc = false,
    heif = false;
  for (let i = 8; i < length; i += 4) {
    if (i === 12) continue;
    const brand = b.toString("latin1", i, i + 4);
    if (/^hei[csx]$|^hev[cx]$/.test(brand)) hevc = true;
    if (brand === "mif1" || brand === "msf1") heif = true;
  }
  check(hevc || (ext === "heif" && heif));
  let dimensions = 0,
    media = false,
    boxes = 0;
  function inspectBoxes(start: number, end: number, level: number) {
    for (let pos = start; pos < end; ) {
      check(pos + 8 <= end && ++boxes <= 8192);
      const n = b.readUInt32BE(pos) || end - pos,
        type = b.toString("latin1", pos + 4, pos + 8);
      check(n >= 8 && pos + n <= end);
      if (level === 0 && type === "mdat" && n > 8) media = true;
      if (level === 0 && type === "meta") inspectBoxes(pos + 12, pos + n, 1);
      if ((level === 1 && type === "iprp") || (level === 2 && type === "ipco"))
        inspectBoxes(pos + 8, pos + n, level + 1);
      if (level === 3 && type === "ispe") {
        check(n >= 20 && ++dimensions <= 128);
        const w = b.readUInt32BE(pos + 12),
          h = b.readUInt32BE(pos + 16);
        check(w && h && w <= 16384 && h <= 16384 && w * h <= 16777216);
      }
      pos += n;
    }
  }
  inspectBoxes(length, b.length, 0);
  check(dimensions && media);
}
