import { safeHeaders } from "@rakazo/adapters/doc-engine";
import { DocError, mediaOrigin } from "@rakazo/db/doc-engine";
import { Hono } from "hono";
import { ZodError } from "zod";
import { docs, install, mountAcl, stream } from "./acl-and-tickets.js";
import { mountAi } from "./ai-primitives.js";
import { mountAnnotations } from "./annotations.js";
import { mountOfficeAndWopi } from "./office-and-wopi.js";
import { mountReferencesAndPromotion } from "./references-and-promotion.js";
import type { P2Docs } from "./resumable-uploads.js";
import { mountResumableUploads } from "./resumable-uploads.js";
import { mountMedia, mountStream } from "./revisions-and-stream.js";
import { maintenance } from "./revocation-sync.js";
import { mountSpaceDocuments } from "./space-documents.js";

export type { Docs } from "./acl-and-tickets.js";
export { canSubscribe } from "./acl-and-tickets.js";
export { mountMedia, redactDocumentPath } from "./revisions-and-stream.js";
export { catchUp, purgeExpired, syncProjection } from "./revocation-sync.js";

export function mountTorchlingDocuments(root: Hono, d: P2Docs, mediaApp: Hono = root) {
  const app = new Hono();
  const origin = process.env.DOCUMENT_STREAM_ORIGIN;
  const secret = process.env.DOCUMENT_STREAM_HMAC_SECRET;
  const mainOrigin = new URL(d.origin).origin;
  if (d.media) d = { ...d, media: { ...d.media, mainOrigin } };
  else if (origin || secret)
    d = { ...d, media: { origin: origin ?? "", secret: secret ?? "", mainOrigin } };
  if (d.media) mediaOrigin(d.media);
  const uninstall = install(d);
  for (const route of [docs, stream]) {
    app.use(`${route}/*`, async (c, next) => {
      for (const [k, v] of Object.entries(safeHeaders())) c.header(k, v);
      await next();
    });
  }
  app.onError((e, c) => {
    if (e instanceof DocError) return c.json(e.details ?? { ok: false, code: e.code }, e.status);
    if (e instanceof ZodError) return c.json({ ok: false, code: "INVALID_DOC_INPUT" }, 400);
    return c.json({ ok: false, code: "DOCUMENT_UNAVAILABLE" }, 503);
  });
  mountOfficeAndWopi(app, d);
  mountReferencesAndPromotion(app, d);
  const stopUploads = mountResumableUploads(app, d);
  mountSpaceDocuments(app, d);
  mountAcl(app, d);
  mountStream(app, d);
  mountMedia(mediaApp, d);
  mountAnnotations(app, d);
  const release = mountAi(app, d);
  root.route("/", app);
  const stop = maintenance(d);
  return () => {
    stopUploads();
    release();
    stop();
    uninstall();
  };
}
