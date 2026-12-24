import { fileMime, inspectContent, safeHeaders } from "@rakazo/adapters/doc-engine";

export { fileMime };

import type { Context } from "hono";
import { safeName } from "../torchling-dialogues/files.js";

export const maxUpload = 200 * 1024 * 1024;
export function identifyUpload(name: string, data: Buffer) {
  if (/\.js$/i.test(name) || data.length > maxUpload) return null;
  try {
    return inspectContent(name, data).mime;
  } catch {
    return null;
  }
}
export async function readUpload(c: Context) {
  const name = safeName(c.req.header("x-file-name"));
  if (!name) return null;
  const bytes = Buffer.from(await c.req.arrayBuffer());
  const mime = identifyUpload(name, bytes);
  return mime ? { name, mime, bytes } : null;
}

export function byteRange(range: string | undefined, total: number) {
  if (!range) return { start: 0, end: total - 1 };
  const m = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, total - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end && start < total
    ? { start, end }
    : null;
}
export type Meta = { name: string; mime: string; size: number };
export async function serveFile(
  c: Context,
  meta: Meta,
  read: (offset: number, length: number) => Promise<Buffer | undefined>,
) {
  for (const [name, value] of Object.entries(safeHeaders())) c.header(name, value);
  c.header("Accept-Ranges", "bytes");
  const range = c.req.header("range"),
    span = byteRange(range, meta.size);
  if (!span) {
    c.header("Content-Range", `bytes */${meta.size}`);
    return c.body(null, 416);
  }
  const { start } = span;
  const end =
    range?.endsWith("-") && meta.mime.startsWith("video/")
      ? Math.min(span.end, start + 2 * 1024 * 1024 - 1)
      : span.end;
  const length = end - start + 1;
  const data = await read(start, length);
  if (!data || data.length !== length) return c.json({ error: "文件不可用" }, 403);
  const inline =
    c.req.query("preview") === "1" &&
    !/^image\/svg/i.test(meta.mime) &&
    /^(?:image|video|audio)\//.test(meta.mime);
  c.header(
    "Content-Disposition",
    (inline ? "inline" : "attachment") +
      "; filename*=UTF-8''" +
      encodeURIComponent(meta.name).replaceAll("'", "%27"),
  );
  c.header("Content-Type", meta.mime);
  c.header("Content-Length", String(length));
  if (range) c.header("Content-Range", `bytes ${start}-${end}/${meta.size}`);
  return c.body(new Uint8Array(data), range ? 206 : 200);
}
