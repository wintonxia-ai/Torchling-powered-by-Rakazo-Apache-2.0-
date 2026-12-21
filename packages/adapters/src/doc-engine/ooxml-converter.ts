import { createHash } from "node:crypto";
import { cellRange, presentationSlide, sheetPatch } from "@rakazo/contracts";
import { DocError, requireDoc } from "@rakazo/db/doc-engine";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { z } from "zod";
import { inspectContent } from "./content-inspector.js";
import { runSandbox } from "./sandbox-runner.js";
import { patchSheetRange, readSheetRange } from "./spreadsheet-engine.js";

type Slide = z.infer<typeof presentationSlide>;
type Archive = Record<string, Uint8Array>;
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const pres = "http://schemas.openxmlformats.org/presentationml/2006/main";
const draw = "http://schemas.openxmlformats.org/drawingml/2006/main";
const mime = "application/vnd.openxmlformats-officedocument.";
function relationships(links: [string, string][]) {
  return (
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    links
      .map(
        ([kind, path], i) =>
          '<Relationship Id="rId' +
          (i + 1) +
          '" Type="' +
          office +
          "/" +
          kind +
          '" Target="' +
          path +
          '"/>',
      )
      .join("") +
    "</Relationships>"
  );
}
function wrap(root: string, parts: Record<string, [string, string]>, rels: Record<string, string>) {
  const files: Archive = { "_rels/.rels": strToU8(relationships([["officeDocument", root]])) };
  let types =
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>';
  for (const [key, [kind, xml]] of Object.entries(parts)) {
    types += `<Override PartName="/${key}" ContentType="${mime}${kind}+xml"/>`;
    files[key] = strToU8(xml);
  }
  files["[Content_Types].xml"] = strToU8(`${types}</Types>`);
  for (const [key, xml] of Object.entries(rels)) files[key] = strToU8(xml);
  return Buffer.from(zipSync(files));
}
function escapeText(s: string) {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\r", "&#13;");
}
function xml(files: Archive, key: string) {
  const data = files[key];
  requireDoc(data, "MISSING_OFFICE_PART", 415);
  const value = strFromU8(data);
  requireDoc(XMLValidator.validate(value) === true, "INVALID_OFFICE_XML", 415);
  return value;
}
// Ordered parsing retains mixed text runs, empty paragraphs and paragraph boundaries.
function lines(source: string, prefix: "w" | "a") {
  const out: string[] = [];
  let text = "";
  const parser = new XMLParser({
    preserveOrder: true,
    ignoreAttributes: true,
    parseTagValue: false,
    trimValues: false,
    processEntities: true,
  });
  function visit(nodes: unknown, depth = 0, insideText = false) {
    requireDoc(depth <= 96 && out.length <= 20000, "OFFICE_COMPLEXITY", 413);
    if (!Array.isArray(nodes)) return;
    for (const node of nodes)
      for (const [tag, value] of Object.entries(node)) {
        if (tag === "#text" && insideText) text += String(value);
        else if (tag === `${prefix}:tab`) text += "\t";
        else if (tag === `${prefix}:br`) text += "\n";
        else visit(value, depth + 1, tag === `${prefix}:t`);
        if (tag === `${prefix}:p`) {
          out.push(text);
          text = "";
        }
      }
  }
  visit(parser.parse(source));
  return out;
}
export function convertDocx(bytes: Buffer) {
  const { sha256 } = inspectContent("source.docx", bytes);
  const files = unzipSync(bytes),
    source = xml(files, "word/document.xml");
  const paragraphs = lines(source, "w");
  requireDoc(paragraphs.length, "DOCX_EMPTY", 415);
  const native = {
    type: "doc",
    content: paragraphs.map((text) => ({
      type: "paragraph",
      content: text ? [{ type: "text", text }] : [],
    })),
  };
  const omittedParts = Object.keys(files).filter(
    (k) => k.startsWith("word/") && k !== "word/document.xml",
  );
  const diffReport = {
    sourceSha256: sha256,
    originalPreserved: true,
    mode: "paragraph_text_only",
    paragraphCount: paragraphs.length,
    omittedParts,
    omittedMarkup: [
      ...new Set(
        Array.from(source.matchAll(/<w:([\w-]+)/g), (m) => m[1]).filter(
          (tag) => !["document", "body", "p", "r", "t", "tab", "br"].includes(tag ?? ""),
        ),
      ),
    ],
    requiresReview: true,
    changes: [{ label: "正文", before: "DOCX", after: `${paragraphs.length} 个原生段落` }],
    warnings: ["仅转换段落文字。请核对表格、图片、样式和页眉页脚。"],
  };
  return { paragraphs, native, diffReport };
}
export function exportDocx(paragraphs: string[]) {
  requireDoc(paragraphs.length > 0, "EMPTY_EXPORT", 400);
  const root = "word/document.xml";
  const xml =
    '<w:document xmlns:w="' +
    word +
    '"><w:body>' +
    paragraphs
      .map((s) => `<w:p><w:r><w:t xml:space="preserve">${escapeText(s)}</w:t></w:r></w:p>`)
      .join("") +
    "<w:sectPr/></w:body></w:document>";
  const data = wrap(root, { [root]: ["wordprocessingml.document.main", xml] }, {});
  requireDoc(
    JSON.stringify(convertDocx(data).paragraphs) === JSON.stringify(paragraphs),
    "OFFICE_ROUNDTRIP_FAILED",
    409,
  );
  return data;
}
export function extractPptx(bytes: Buffer) {
  inspectContent("source.pptx", bytes);
  const files = unzipSync(bytes);
  const main = xml(files, "ppt/presentation.xml"),
    rels = xml(files, "ppt/_rels/presentation.xml.rels");
  const targets = new Map(
    Array.from(rels.matchAll(/<Relationship\s[^>]*>/g), (m) => [
      m[0].match(/\bId="([^"]+)"/)?.[1],
      m[0].match(/\bTarget="([^"]+)"/)?.[1],
    ]),
  );
  const slides = Array.from(main.matchAll(/<p:sldId\s[^>]*\br:id="([^"]+)"/g), (m) => {
    const path = targets.get(m[1]);
    requireDoc(path && /^(?:\/ppt\/)?slides\/[\w.-]+\.xml$/.test(path), "INVALID_SLIDE", 415);
    const [title = "", ...body] = lines(
      xml(files, path.startsWith("/") ? path.slice(1) : `ppt/${path}`),
      "a",
    );
    return { title, body };
  });
  requireDoc(slides.length && slides.length <= 500, "INVALID_SLIDES", 415);
  return {
    slides,
    outline: slides.map(({ title }, i) => ({ slide: i + 1, title })),
    sourceSha256: hash(bytes),
    mode: "text_outline",
  };
}
const tree =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>';
const ns = ` xmlns:p="${pres}" xmlns:a="${draw}" xmlns:r="${office}"`;
function shape(id: number, paragraphs: string[], y: number, cy: number) {
  return (
    '<p:sp><p:nvSpPr><p:cNvPr id="' +
    id +
    '" name="Text ' +
    id +
    '"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="700000" y="' +
    y +
    '"/><a:ext cx="10700000" cy="' +
    cy +
    '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square"><a:normAutofit/></a:bodyPr><a:lstStyle/>' +
    paragraphs
      .map(
        (v) =>
          '<a:p><a:r><a:rPr sz="' +
          (id === 2 ? 3600 : 2000) +
          '"/><a:t>' +
          escapeText(v) +
          "</a:t></a:r></a:p>",
      )
      .join("") +
    "</p:txBody></p:sp>"
  );
}
export function exportPptx(slides: Slide[]) {
  z.array(presentationSlide).min(1).max(500).parse(slides);
  const parts: Record<string, [string, string]> = {},
    rels: Record<string, string> = {};
  const ids = slides.map(({ title, body }, i) => {
    parts[`ppt/slides/slide${i + 1}.xml`] = [
      "presentationml.slide",
      "<p:sld" +
        ns +
        "><p:cSld><p:spTree>" +
        tree +
        shape(2, [title], 450000, 1080000) +
        (body.length ? shape(3, body, 1780000, 4450000) : "") +
        "</p:spTree></p:cSld></p:sld>",
    ];
    rels[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = relationships([
      ["slideLayout", "../slideLayouts/slideLayout1.xml"],
    ]);
    return `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`;
  });
  const root = "ppt/presentation.xml";
  parts[root] = [
    "presentationml.presentation.main",
    "<p:presentation" +
      ns +
      '><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId' +
      (slides.length + 1) +
      '"/></p:sldMasterIdLst><p:sldIdLst>' +
      ids.join("") +
      '</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>',
  ];
  parts["ppt/slideMasters/slideMaster1.xml"] = [
    "presentationml.slideMaster",
    "<p:sldMaster" +
      ns +
      "><p:cSld><p:spTree>" +
      tree +
      '</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>',
  ];
  parts["ppt/slideLayouts/slideLayout1.xml"] = [
    "presentationml.slideLayout",
    "<p:sldLayout" +
      ns +
      ' type="blank"><p:cSld><p:spTree>' +
      tree +
      "</p:spTree></p:cSld></p:sldLayout>",
  ];
  rels["ppt/_rels/presentation.xml.rels"] = relationships([
    ...slides.map((_, i): [string, string] => ["slide", `slides/slide${i + 1}.xml`]),
    ["slideMaster", "slideMasters/slideMaster1.xml"],
  ]);
  rels["ppt/slideMasters/_rels/slideMaster1.xml.rels"] = relationships([
    ["slideLayout", "../slideLayouts/slideLayout1.xml"],
  ]);
  rels["ppt/slideLayouts/_rels/slideLayout1.xml.rels"] = relationships([
    ["slideMaster", "../slideMasters/slideMaster1.xml"],
  ]);
  const bytes = wrap(root, parts, rels);
  requireDoc(
    JSON.stringify(extractPptx(bytes).slides) ===
      JSON.stringify(z.array(presentationSlide).parse(slides)),
    "OFFICE_ROUNDTRIP_FAILED",
    409,
  );
  return bytes;
}
export function zipManifest(bytes: Buffer) {
  inspectContent("archive.zip", bytes);
  return {
    entries: Object.entries(unzipSync(bytes)).map(([name, data]) => ({
      name,
      sizeBytes: data.length,
      sha256: hash(Buffer.from(data)),
    })),
  };
}
const command = z.discriminatedUnion("op", [
  z.object({ op: z.literal("docx_to_native") }),
  z.object({
    op: z.literal("native_to_docx"),
    paragraphs: z.array(z.string().max(32767)).max(5000).optional(),
  }),
  z.object({ op: z.literal("pptx_outline") }),
  z.object({
    op: z.literal("pptx_proposal_export"),
    slides: z.array(presentationSlide).min(1).max(500),
  }),
  z.object({ op: z.literal("archive") }),
  z.object({ op: z.literal("sheet_range"), range: cellRange }),
  z.object({ op: z.literal("sheet_patch"), patch: sheetPatch }),
  z.object({ op: z.literal("pdf_annotated_copy"), annotations: z.array(z.unknown()).max(1000) }),
]);
export type OfficeCommand = z.infer<typeof command>;
function nativeParagraphs(bytes: Buffer) {
  const doc = z
    .object({
      type: z.literal("doc"),
      content: z.array(
        z.object({
          type: z.enum(["paragraph", "heading"]),
          content: z.array(z.object({ type: z.literal("text"), text: z.string() })).optional(),
        }),
      ),
    })
    .parse(JSON.parse(bytes.toString()));
  return doc.content.map((p) => p.content?.map((t) => t.text).join("") ?? "");
}
// Executed by the provisioned doc-convert image. Never invoked as a host fallback.
export function officeWorker(ext: string, input: Buffer) {
  const pos = input.indexOf(10);
  requireDoc(pos > 0, "INVALID_COMMAND", 400);
  const v = command.parse(JSON.parse(input.subarray(0, pos).toString())),
    bytes = input.subarray(pos + 1);
  const json = (data: unknown) => Buffer.from(JSON.stringify(data));
  switch (v.op) {
    case "docx_to_native":
      return json(convertDocx(bytes));
    case "native_to_docx":
      return exportDocx(
        v.paragraphs ?? (ext === "docx" ? convertDocx(bytes).paragraphs : nativeParagraphs(bytes)),
      );
    case "pptx_outline":
      return json(extractPptx(bytes));
    case "pptx_proposal_export":
      return exportPptx(v.slides);
    case "archive":
      return json(zipManifest(bytes));
    case "sheet_range":
    case "sheet_patch": {
      requireDoc(ext === "csv" || ext === "xlsx", "INVALID_SHEET", 415);
      return v.op === "sheet_range"
        ? json(readSheetRange(ext, bytes, v.range))
        : patchSheetRange(ext, bytes, v.patch);
    }
    case "pdf_annotated_copy":
      throw new DocError("PDF_ARCHIVE_DEPENDENCY_UNMET", 503);
  }
}
export async function runOffice(ext: string, bytes: Buffer, operation: OfficeCommand) {
  inspectContent(`source.${ext}`, bytes);
  const input = Buffer.concat([
    Buffer.from(`${JSON.stringify(command.parse(operation))}\n`),
    bytes,
  ]);
  const output = await runSandbox("convert", ext, input);
  requireDoc(output.length, "SANDBOX_UNAVAILABLE", 503);
  return output;
}
