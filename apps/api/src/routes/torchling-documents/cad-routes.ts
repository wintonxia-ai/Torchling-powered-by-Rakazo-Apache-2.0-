import { CadFault } from "@rakazo/adapters/doc-engine";
import type { CadJob, CadJobRequest, CadPartKind } from "@rakazo/contracts/cad-preview";
import { cadJob, cadJobRequest, cadPartKind } from "@rakazo/contracts/cad-preview";
import type { TicketProof } from "@rakazo/db/doc-engine";
import { DocError, requireDoc, withTicket } from "@rakazo/db/doc-engine";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { Docs } from "./acl-and-tickets.js";
import { bearer, docId, stream } from "./acl-and-tickets.js";
export type CadAccess = { d: Docs; doc: string; proof: TicketProof };
export interface CadService {
  readonly available: boolean;
  open(a: CadAccess, input: CadJobRequest): Promise<CadJob>;
  get(a: CadAccess, id: string): Promise<CadJob>;
  part(
    a: CadAccess,
    id: string,
    kind: CadPartKind,
    start: number,
    length: number,
    signal: AbortSignal,
  ): Promise<Buffer>;
  release(a: CadAccess, id: string): Promise<void>;
}
export function cadRange(value: string | undefined, size: number) {
  const m = /^bytes=(\d{1,10})-(\d{0,10})$/.exec(value ?? "");
  if (!m || !Number.isSafeInteger(size) || size <= 0) return;
  const start = Number(m[1]),
    end = m[2] ? Number(m[2]) : size - 1;
  if (start > end || end >= size || end - start >= 1048576) return;
  return { start, end, length: end - start + 1 };
}
function status(c: Context, value: CadJob) {
  const job = cadJob.parse(value);
  const waiting = job.status === "running" || job.status === "queued";
  if (waiting) c.header("Retry-After", "3");
  return c.json(job, waiting ? 202 : 200);
}
function denied(c: Context) {
  return c.json({ ok: false, code: "revoked" }, 404);
}
function failure(c: Context, e: unknown) {
  if (e instanceof DocError && e.status === 409)
    return c.json({ ok: false, code: "revision_changed" }, 409);
  if (e instanceof DocError && e.status !== 503) return denied(c);
  const code = e instanceof CadFault ? e.code : "capability_disabled";
  if (code === "expired" || code === "revoked") return denied(c);
  if (code === "queue_full" || code === "resource_pressure") c.header("Retry-After", "5");
  return c.json(
    { ok: false, code },
    code === "revision_changed"
      ? 409
      : code === "limit_exceeded"
        ? 413
        : code === "invalid_format" ||
            code === "unsupported_version" ||
            code === "unsupported_format"
          ? 415
          : code === "queue_full"
            ? 429
            : 503,
  );
}
export function mountCad(app: Hono, d: Docs, service?: CadService) {
  const root = `${stream}/:docId/cad/jobs`,
    job = `${root}/:jobId`;
  const route =
    (handle: (c: Context, a: CadAccess, svc: CadService, id: string) => Promise<Response>) =>
    async (c: Context) => {
      c.header("Cache-Control", "private, no-store");
      c.header("X-Content-Type-Options", "nosniff");
      try {
        if (new URL(c.req.url).search) return denied(c);
        const a = { d, doc: docId(c), proof: bearer(c, d) };
        if (!service) throw new CadFault("capability_disabled");
        const id = c.req.param("jobId");
        if (id && !z.uuid().safeParse(id).success) return denied(c);
        return await handle(c, a, service, id ?? "");
      } catch (e) {
        return failure(c, e);
      }
    };
  app.post(
    root,
    route(async (c, a, s) => {
      if (Number(c.req.header("content-length")) > 1024) throw new CadFault("limit_exceeded");
      const reader = c.req.raw.body?.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      if (reader)
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 1024) {
            await reader.cancel();
            throw new CadFault("limit_exceeded");
          }
          chunks.push(value);
        }
      let data: unknown;
      try {
        data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        throw new CadFault("invalid_format");
      }
      const parsed = cadJobRequest.safeParse(data);
      if (!parsed.success) throw new CadFault("invalid_format");
      return status(c, await s.open(a, parsed.data));
    }),
  );
  app.get(
    job,
    route(async (c, a, s, id) => status(c, await s.get(a, id))),
  );
  app.delete(
    job,
    route(async (c, a, s, id) => {
      await s.release(a, id);
      return c.json({ ok: true }, 200);
    }),
  );
  app.get(
    `${job}/parts/:kind`,
    route(async (c, a, s, id) => {
      const result = cadJob.parse(await s.get(a, id));
      const kind = cadPartKind.safeParse(c.req.param("kind")).data;
      const part =
        result.status === "succeeded" && result.manifest.parts.find((p) => p.kind === kind);
      if (!part || !kind || result.status !== "succeeded") return denied(c);
      c.header("Accept-Ranges", "bytes");
      const span = cadRange(c.req.header("range"), part.size);
      if (!span) {
        c.header("Content-Range", `bytes */${part.size}`);
        return c.body(null, 416);
      }
      const bytes = await s.part(a, id, kind, span.start, span.length, c.req.raw.signal);
      requireDoc(bytes.length === span.length, "CAD_TRUNCATED", 503);
      await withTicket(d.pool, a.proof, a.doc, "read", async (doc, t, r) => {
        requireDoc(
          doc.asset.current_revision_id === r.id && doc.asset.current_etag === t.bound_etag,
          "REVISION_CHANGED",
          409,
        );
      });
      c.req.raw.signal.throwIfAborted();
      c.header("Content-Type", part.mime);
      c.header("Content-Length", String(span.length));
      c.header("Content-Range", `bytes ${span.start}-${span.end}/${part.size}`);
      c.header("ETag", `"${result.manifest.generation}-${kind}"`);
      return c.body(new Uint8Array(bytes), 206);
    }),
  );
}
