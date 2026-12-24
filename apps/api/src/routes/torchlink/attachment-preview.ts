import { createHash } from "node:crypto";
import { cadExtension } from "@rakazo/contracts/cad-preview";
import type { Scope } from "@rakazo/core/node/torchlink-assertion";
import { getMailRange, liveMail } from "@rakazo/core/node/torchlink-assertion";
import { fileMime, identifyUpload } from "../governance/rich-file-preview.js";
import { mailLimit } from "./mail-attachments.js";

const safe = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
};
function denied(status: number) {
  return new Response(null, { status, headers: safe });
}

async function exactBody(response: Response, range: string, length: number) {
  const declared = response.headers.get("content-length");
  if (
    response.status !== 206 ||
    !response.body ||
    response.headers.get("content-range") !== range ||
    ![null, "identity"].includes(response.headers.get("content-encoding")) ||
    (declared !== null && declared !== String(length))
  ) {
    await response.body?.cancel();
    throw Error("MAIL_RANGE_UNAVAILABLE");
  }
  const reader = response.body.getReader();
  let n = 0;
  const bytes = new Uint8Array(length);
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (n + value.length > length) throw Error("MAIL_RANGE_UNAVAILABLE");
      bytes.set(value, n);
      n += value.length;
    }
    if (n !== length) throw Error("MAIL_RANGE_UNAVAILABLE");
    return bytes;
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}

const segment = 1048576;
const digest = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
// Short lived, user and revision bound evidence only. No attachment bytes or document identifiers.
const inspected = new Map<string, { expires: number; hashes: string[] }>();
const transfer = (status: number) =>
  Response.json({ code: "AUTHORIZED_TRANSFER_REQUIRED" }, { status, headers: safe });
let inspecting = 0;
export async function attachmentPreview(
  req: Request,
  scope: Scope,
  content: boolean,
  authorized: () => Promise<boolean>,
) {
  const query = new URL(req.url).searchParams;
  const thread = query.get("threadId"),
    message = query.get("messageId"),
    id = query.get("attachmentId");
  if (req.method !== "GET" || !thread || !message || !id || query.size !== 3) return denied(400);
  const range = req.headers.get("range");
  const span = /^bytes=(\d{1,8})-(\d{1,8})$/.exec(range ?? "");
  if (content ? !span : range !== null) return denied(416);
  try {
    const { signal } = req;
    const current = () => liveMail(scope, thread, message, signal);
    const mail = await current();
    const matches = mail.attachmentsMeta.filter((a) => a.id === id);
    const file = matches[0];
    if (matches.length !== 1 || !file?.downloadable || !mail.revision.trim()) return denied(403);
    const size = file.sizeBytes;
    if (!size || !Number.isSafeInteger(size) || size < 1 || size > mailLimit) return transfer(413);
    const ext = /\.([a-z0-9]{1,16})$/i.exec(file.name)?.[1]?.toLowerCase();
    if (!ext) return denied(415);
    const cad = cadExtension.safeParse(ext).success;
    if (
      cad &&
      (ext === "dwg" ||
        size >
          segment *
            (/^(eml|msg|mpp)$/.test(ext) ? 8 : /^(dxf|step|stp|iges|igs|ifc)$/.test(ext) ? 15 : 25))
    )
      return transfer(415);
    const version = createHash("sha256")
      .update(
        JSON.stringify([
          scope.org,
          scope.userId,
          scope.spaceId,
          thread,
          message,
          id,
          mail.revision,
          mail.contentDigest,
        ]),
      )
      .digest("hex");
    const etag = `"${version}"`;
    if (!content) {
      if (cad) {
        if (inspecting >= 2) return denied(429);
        inspecting++;
        try {
          if (!(await authorized())) return denied(403);
          const bytes = Buffer.alloc(size),
            hashes: string[] = [];
          for (let i = 0; i < size; i += segment) {
            signal.throwIfAborted();
            const last = Math.min(i + segment, size) - 1;
            const data = await exactBody(
              await getMailRange(scope, thread, message, id, i, last, signal),
              `bytes ${i}-${last}/${size}`,
              last - i + 1,
            );
            bytes.set(data, i);
            hashes.push(digest(data));
          }
          if (!identifyUpload(file.name, bytes)) return denied(415);
          if ((await current()).contentDigest !== mail.contentDigest) return denied(409);
          if (!(await authorized()) || signal.aborted) return denied(403);
          if (inspected.size >= 256) inspected.delete(inspected.keys().next().value!);
          inspected.set(version, { expires: Date.now() + 120000, hashes });
        } finally {
          inspecting--;
        }
      }
      return Response.json(
        {
          ext,
          revision: mail.revision,
          size,
          label: file.name,
          mime: fileMime(file.name) ?? "application/octet-stream",
          version,
        },
        { headers: safe },
      );
    }
    if (req.headers.get("if-match") !== etag) return denied(409);
    const start = Number(span?.[1]),
      end = Number(span?.[2]);
    if (start > end || end >= size || end - start >= 1048576)
      return new Response(null, {
        status: 416,
        headers: { ...safe, "content-range": `bytes */${size}` },
      });
    const part = `bytes ${start}-${end}/${size}`;
    const data = new Uint8Array(end - start + 1);
    if (cad) {
      const proof = inspected.get(version);
      if (!proof || proof.expires <= Date.now()) return denied(409);
      for (let i = Math.floor(start / segment) * segment; i <= end; i += segment) {
        const last = Math.min(i + segment, size) - 1;
        const bytes = await exactBody(
          await getMailRange(scope, thread, message, id, i, last, signal),
          `bytes ${i}-${last}/${size}`,
          last - i + 1,
        );
        if (digest(bytes) !== proof.hashes[i / segment]) return denied(409);
        data.set(
          bytes.subarray(Math.max(0, start - i), Math.min(segment, end - i + 1)),
          Math.max(0, i - start),
        );
      }
    } else {
      const source = await getMailRange(scope, thread, message, id, start, end, signal);
      data.set(await exactBody(source, part, end - start + 1));
    }
    if ((await current()).contentDigest !== mail.contentDigest) return denied(409);
    if (!(await authorized()) || signal.aborted) return denied(403);
    return new Response(data, {
      status: 206,
      headers: {
        ...safe,
        "content-type": "application/octet-stream",
        "content-disposition": "attachment",
        "accept-ranges": "bytes",
        "content-range": part,
        "content-length": String(data.length),
        etag,
      },
    });
  } catch (e) {
    return denied(e instanceof Error && e.message === "MAIL_RANGE_UNAVAILABLE" ? 502 : 403);
  }
}
