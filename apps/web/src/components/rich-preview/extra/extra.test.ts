// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { strToU8, zipSync } from "fflate";
import { expect, it } from "vitest";
import { openZip } from "../formats/zip-reader";
import { formatArchive, inspectArchive, read7zHeader } from "./archive-header";
import { extra } from "./index";
import { inspectProject } from "./project";
import { readVsdx } from "./vsdx";

function source(bytes: Uint8Array) {
  return { read: async (at: number, size: number) => bytes.slice(at, at + size).buffer };
}

function cfb(names: string[]) {
  const bytes = new Uint8Array(512 * 3);
  bytes.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const view = new DataView(bytes.buffer);
  view.setUint16(0x1e, 9, true);
  view.setUint16(0x20, 6, true);
  view.setUint32(0x2c, 1, true);
  view.setUint32(0x30, 1, true);
  view.setUint32(0x38, 4096, true);
  view.setUint32(0x3c, 0xfffffffe, true);
  view.setUint32(0x44, 0xfffffffe, true);
  view.setUint32(0x4c, 0, true);
  for (let i = 1; i < 109; i++) view.setUint32(0x4c + i * 4, 0xffffffff, true);
  view.setUint32(512, 0xfffffffd, true);
  view.setUint32(516, 0xfffffffe, true);
  for (let i = 2; i < 128; i++) view.setUint32(512 + i * 4, 0xffffffff, true);
  const write = (index: number, name: string, type: number) => {
    const at = 1024 + index * 128;
    for (let i = 0; i < name.length; i++) view.setUint16(at + i * 2, name.charCodeAt(i), true);
    view.setUint16(at + 64, (name.length + 1) * 2, true);
    bytes[at + 66] = type;
    view.setUint32(at + 68, 0xffffffff, true);
    view.setUint32(at + 72, 0xffffffff, true);
    view.setUint32(at + 76, 0xffffffff, true);
  };
  write(0, "Root Entry", 5);
  for (const [i, name] of names.entries()) write(i + 1, name, 2);
  return bytes;
}

it("reads a 7z signature header without unpacking and flags RAR volume or encryption", () => {
  const seven = new Uint8Array(32);
  seven.set([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4]);
  const view = new DataView(seven.buffer);
  view.setUint32(12, 0, true);
  view.setUint32(20, 0, true);
  const header = read7zHeader(seven, 64);
  expect(header.kind).toBe("7z");
  expect(header.note).toMatch(/不解包/);
  const rar = new Uint8Array(32);
  rar.set([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]);
  rar[10] = 0x81;
  rar[12] = 13;
  const packed = inspectArchive("rar", rar, 32);
  expect(packed.volume || packed.encrypted).toBe(true);
  expect(formatArchive(packed)).toMatch(/不解包/);
});

it("accepts a Project CFB directory and rejects mail or Office disguises", () => {
  const meta = inspectProject(cfb(["Props14", "Project"]));
  expect(meta.note).toMatch(/PDF 或 XML/);
  expect(meta.note).toMatch(/不生成甘特图/);
  expect(() => inspectProject(cfb(["__substg1.0_1000001F"]))).toThrow(/邮件/);
  expect(() => inspectProject(cfb(["WordDocument"]))).toThrow(/伪装/);
  expect(() => inspectProject(new TextEncoder().encode("not-cfb"))).toThrow();
});

it("reads VSDX page names and shape text and rejects macros", async () => {
  const files = {
    "[Content_Types].xml": strToU8("<Types></Types>"),
    "_rels/.rels": strToU8(
      '<Relationships><Relationship Id="r1" Type="officeDocument" Target="visio/document.xml"/></Relationships>',
    ),
    "visio/document.xml": strToU8("<VisioDocument/>"),
    "visio/pages/pages.xml": strToU8('<Pages><Page Name="总图"/></Pages>'),
    "visio/pages/page1.xml": strToU8(
      '<PageContents><Shape Type="Rectangle"><Text>泵房</Text></Shape></PageContents>',
    ),
  };
  const bytes = zipSync(files, { level: 0 });
  const zip = openZip(source(bytes), bytes.length, new AbortController().signal);
  const doc = await readVsdx(zip);
  expect(doc.pages[0]?.name).toBe("总图");
  expect(doc.pages[0]?.texts).toContain("泵房");
  const macro = zipSync({ ...files, "visio/vbaProject.bin": strToU8("macro") }, { level: 0 });
  await expect(
    readVsdx(openZip(source(macro), macro.length, new AbortController().signal)),
  ).rejects.toThrow(/宏/);
});

it("rejects page-level VSDX external relationships and oversized packages", async () => {
  const files = {
    "[Content_Types].xml": strToU8(
      '<Types><Override PartName="/visio/document.xml" ContentType="application/vnd.ms-visio.drawing.main+xml"/></Types>',
    ),
    "_rels/.rels": strToU8(
      '<Relationships><Relationship Id="r1" Type="officeDocument" Target="visio/document.xml"/></Relationships>',
    ),
    "visio/document.xml": strToU8("<VisioDocument/>"),
    "visio/pages/pages.xml": strToU8('<Pages><Page Name="总图"/></Pages>'),
    "visio/pages/page1.xml": strToU8(
      '<PageContents><Shape Type="Rectangle"><Text>泵房</Text></Shape></PageContents>',
    ),
    "visio/pages/_rels/page1.xml.rels": strToU8(
      '<Relationships><Relationship Id="r2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject" Target="https://evil.example/ole" TargetMode="External"/></Relationships>',
    ),
  };
  const bytes = zipSync(files, { level: 0 });
  await expect(
    readVsdx(openZip(source(bytes), bytes.length, new AbortController().signal)),
  ).rejects.toThrow(/外部关系|OLE|宏/);
  const root = document.createElement("div");
  await expect(
    extra.mount(
      root,
      {
        ext: "vsdx",
        mime: "application/vnd.ms-visio.drawing",
        size: 32 * 1024 * 1024 + 1,
        label: "a.vsdx",
      },
      source(bytes),
      new AbortController().signal,
      () => undefined,
    ),
  ).rejects.toThrow(/上限/);
});

it("degrades mail when tools are missing and does not inject Buffer", async () => {
  const before = globalThis.Buffer;
  const eml = new TextEncoder().encode("From: a@example.test\n\nhello\n");
  const root = document.createElement("div");
  const dispose = await extra.mount(
    root,
    { ext: "eml", mime: "message/rfc822", size: eml.length, label: "a.eml" },
    source(eml),
    new AbortController().signal,
    () => undefined,
  );
  expect(root.textContent).toMatch(/解析器未就绪/);
  expect(root.textContent).toMatch(/a\.eml/);
  expect(globalThis.Buffer).toBe(before);
  dispose();
  const msg = new Uint8Array(32);
  const msgRoot = document.createElement("div");
  const msgDispose = await extra.mount(
    msgRoot,
    { ext: "msg", mime: "application/vnd.ms-outlook", size: msg.length, label: "a.msg" },
    source(msg),
    new AbortController().signal,
    () => undefined,
  );
  expect(msgRoot.textContent).toMatch(/解析器未就绪/);
  expect(globalThis.Buffer).toBe(before);
  msgDispose();
  const preview = join(dirname(fileURLToPath(import.meta.url)), "..");
  for (const rel of [
    "cad2d/index.ts",
    "cad3d/index.ts",
    "bim/index.ts",
    "cadcloud/index.ts",
    "extra/index.ts",
  ]) {
    const text = readFileSync(join(preview, rel), "utf8");
    expect(text, rel).not.toMatch(/(?:^|\n)import\s+(?!type\b)[^;]*from\s+["'][^"']*\.worker/);
  }
});

it("mounts archive metadata through the extra adapter", async () => {
  const seven = new Uint8Array(64);
  seven.set([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4]);
  const root = document.createElement("div");
  const dispose = await extra.mount(
    root,
    { ext: "7z", mime: "application/x-7z-compressed", size: seven.length, label: "a.7z" },
    source(seven),
    new AbortController().signal,
    () => undefined,
  );
  expect(root.textContent).toMatch(/7Z/);
  dispose();
  expect(root.textContent).toBe("");
});
