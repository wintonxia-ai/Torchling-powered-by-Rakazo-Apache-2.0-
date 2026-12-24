import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Hono } from "hono";
import { z } from "zod";
import { check } from "../torchling-work/model.js";

export const mailLimit = 25 * 1024 * 1024;
// The document service needs the digest before it will open a scoped upload.
// Spool a single private file, then replay bounded chunks through its existing ACL and quota checks.
export async function spoolMail<T>(
  response: Response,
  consume: (path: string, size: number, sha: string) => Promise<T>,
) {
  const length = Number(response.headers.get("content-length"));
  if (!response.body || !response.ok || length > mailLimit) {
    await response.body?.cancel();
    throw Error("ATTACHMENT_UNAVAILABLE");
  }
  const folder = await mkdtemp(join(tmpdir(), "torchling-mail-"));
  const path = join(folder, "part");
  try {
    let size = 0;
    const hash = createHash("sha256");
    await pipeline(
      response.body,
      new Transform({
        transform(bytes: Buffer, _enc, next) {
          size += bytes.length;
          if (size > mailLimit) return next(Error("ATTACHMENT_TOO_LARGE"));
          hash.update(bytes);
          next(null, bytes);
        },
      }),
      createWriteStream(path, { flags: "wx", mode: 0o600 }),
    );
    check(size > 0 && (!length || length === size), 409);
    return await consume(path, size, hash.digest("hex"));
  } finally {
    await clearTemporary(path, folder);
  }
}
async function clearTemporary(path: string, folder: string) {
  try {
    await unlink(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  await rmdir(folder);
}
const receipt = z.object({ docId: z.uuid() });
const init = z.object({
  status: z.enum(["open", "completed"]),
  uploadId: z.uuid(),
  chunkSizeBytes: z.int().min(524288).max(16777216),
  receivedChunks: z.array(z.int()),
});
export async function copyAttachment(
  app: Hono,
  req: Request,
  response: Response,
  meta: { name: string; sizeBytes?: number; sha256?: string | null },
  target: { ownerKind: "private_disk" | "project_disk"; ownerObjectId: string },
  key: string,
) {
  return spoolMail(response, async (path, size, digest) => {
    check(
      (meta.sizeBytes === undefined || meta.sizeBytes === size) &&
        (!meta.sha256 || meta.sha256.toLowerCase() === digest),
      409,
    );
    const post = async (part: string, body: object, chunk?: Buffer) => {
      const headers = new Headers();
      for (const name of ["cookie", "origin", "x-rakazo-space-id"]) {
        const value = req.headers.get(name);
        check(value, 403);
        headers.set(name, value);
      }
      headers.set("content-type", chunk ? "application/octet-stream" : "application/json");
      if (chunk) headers.set("x-chunk-sha256", createHash("sha256").update(chunk).digest("hex"));
      const res = await app.request(
        new URL("/api/v1/torchling/documents/uploads/" + part, req.url).href,
        {
          method: "POST",
          headers,
          body: chunk ? new Uint8Array(chunk) : JSON.stringify(body),
          signal: req.signal,
        },
      );
      check(res.ok, res.status === 401 || res.status === 403 ? 403 : 409);
      return res.json();
    };
    const raw = await post("init", {
      ...target,
      fileName: "external_mail_" + meta.name.replace(/[\\/\p{Cc}]/gu, "_").slice(-160),
      expectedSizeBytes: size,
      expectedSha256: digest,
      preferredChunkSize: 1048576,
      idempotencyKey: key,
    });
    const session = init.parse(raw);
    if (session.status === "completed") return { resourceRef: receipt.parse(raw).docId, digest };
    for (let start = 0, index = 0; start < size; start += session.chunkSizeBytes, index++) {
      if (session.receivedChunks.includes(index)) continue;
      const end = Math.min(size, start + session.chunkSizeBytes) - 1;
      const buffers: Buffer[] = [];
      for await (const part of createReadStream(path, { start, end })) buffers.push(part);
      await post(session.uploadId + "/chunks/" + index, {}, Buffer.concat(buffers));
    }
    return {
      resourceRef: receipt.parse(await post(session.uploadId + "/complete", {})).docId,
      digest,
    };
  });
}
