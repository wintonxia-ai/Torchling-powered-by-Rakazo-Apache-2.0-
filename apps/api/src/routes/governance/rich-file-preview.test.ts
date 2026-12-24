import { Hono } from "hono";
import { expect, it } from "vitest";
import { byteRange, identifyUpload, serveFile } from "./rich-file-preview.js";

it("keeps script and executable signatures out of media uploads", () => {
  expect(identifyUpload("run.js", Buffer.from("hello"))).toBeNull();
  expect(identifyUpload("plan.docx", Buffer.from("MZ"))).toBeNull();
  expect(identifyUpload("slides.pptx", Buffer.from("<script>"))).toBeNull();
  expect(identifyUpload("time.csv", Buffer.from("a,b"))).toBe("text/csv");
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
