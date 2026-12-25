import { crc32 } from "node:zlib";
import { Hono } from "hono";
import { expect, it } from "vitest";
import { byteRange, identifyUpload, serveFile } from "./rich-file-preview.js";

function minimalZip(files: Record<string, string>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, "utf8");
    const dataBuf = Buffer.from(content, "utf8");
    const checksum = crc32(dataBuf) >>> 0;
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    localParts.push(local, dataBuf);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);
    offset += local.length + dataBuf.length;
  }
  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(centralParts.length, 8);
  eocd.writeUInt16LE(centralParts.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralDir, eocd]);
}

it("keeps script, html and executable signatures out of uploads while allowing valid office and pdf documents", () => {
  expect(identifyUpload("run.js", Buffer.from("hello"))).toBeNull();
  expect(identifyUpload("page.html", Buffer.from("<html><body>hi</body></html>"))).toBeNull();
  expect(identifyUpload("installer.exe", Buffer.from("MZ\x90\x00"))).toBeNull();
  expect(identifyUpload("plan.docx", Buffer.from("MZ"))).toBeNull();
  expect(identifyUpload("slides.pptx", Buffer.from("<script>"))).toBeNull();
  expect(identifyUpload("time.csv", Buffer.from("a,b"))).toBe("text/csv");
  expect(identifyUpload("spec.pdf", Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF"))).toBe(
    "application/pdf",
  );
  expect(
    identifyUpload(
      "report.docx",
      minimalZip({ "[Content_Types].xml": "<Types/>", "word/document.xml": "<document/>" }),
    ),
  ).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  expect(
    identifyUpload(
      "budget.xlsx",
      minimalZip({ "[Content_Types].xml": "<Types/>", "xl/workbook.xml": "<workbook/>" }),
    ),
  ).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  expect(
    identifyUpload(
      "deck.pptx",
      minimalZip({ "[Content_Types].xml": "<Types/>", "ppt/presentation.xml": "<presentation/>" }),
    ),
  ).toBe("application/vnd.openxmlformats-officedocument.presentationml.presentation");
});
it("bounds open and suffix ranges and rejects multiple or unsatisfiable ranges", () => {
  expect(byteRange("bytes=10-", 100)).toEqual({ start: 10, end: 99 });
  expect(byteRange("bytes=-9", 100)).toEqual({ start: 91, end: 99 });
  for (const range of ["bytes=0-1,2-3", "bytes=100-", "bytes=1-0", "bytes=-0"])
    expect(byteRange(range, 100)).toBeNull();
});
it("reads exactly the requested part and never reads an invalid range", async () => {
  const reads: number[][] = [];
  const app = new Hono();
  app.get("/", (c) =>
    serveFile(c, { name: "a.mp4", size: 1000, mime: "video/mp4" }, async (start, length) => {
      reads.push([start, length]);
      return Buffer.alloc(length);
    }),
  );
  const response = await app.request("/?preview=1", { headers: { range: "bytes=900-1045" } });
  expect(response.status).toBe(206);
  expect(response.headers.get("Content-Range")).toBe("bytes 900-999/1000");
  expect(response.headers.get("Content-Length")).toBe("100");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect((await app.request("/", { headers: { range: "bytes=1000-" } })).status).toBe(416);
  expect(reads).toEqual([[900, 100]]);
});

it("always serves SVG originals as attachments", async () => {
  const app = new Hono();
  app.get("/", (c) =>
    serveFile(c, { name: "vector.svg", size: 6, mime: "image/svg+xml" }, async () =>
      Buffer.from("<svg/>"),
    ),
  );
  const res = await app.request("/?preview=1");
  expect(res.headers.get("content-disposition")).toMatch(/^attachment/);
});
