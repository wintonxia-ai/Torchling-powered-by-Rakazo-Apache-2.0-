import { safeHeaders } from "@rakazo/adapters/doc-engine";
import { DocError, installWriteBrake, mediaOrigin } from "@rakazo/db/doc-engine";
import { Hono } from "hono";
import { ZodError } from "zod";
import { docs, install, mountAcl, stream, wrapCollabTickets } from "./acl-and-tickets.js";
import { mountAi } from "./ai-primitives.js";
import { mountAnnotations } from "./annotations.js";
import { blockedByService, mountCollabSession } from "./collab-session.js";
import { mountOfficeAndWopi } from "./office-and-wopi.js";
import { mountShadowReview } from "./office-review.js";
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

export interface CadRoutes {
  readonly available: boolean;
  mountCad(app: Hono, d: P2Docs): void;
}
export function mountCadSlot(app: Hono, d: P2Docs, cad?: CadRoutes) {
  const prefix = `${stream}/:docId/cad/*`;
  app.use(prefix, async (c, next) => {
    if (!cad?.available) return c.json({ ok: false, code: "capability_disabled" }, 503);
    await next();
  });
  cad?.mountCad(app, d);
}
export function mountTorchlingDocuments(
  root: Hono,
  d: P2Docs,
  mediaApp: Hono = root,
  cad?: CadRoutes,
) {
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
  wrapCollabTickets(app, d);
  mountOfficeAndWopi(app, d);
  mountReferencesAndPromotion(app, d);
  const stopUploads = mountResumableUploads(app, d);
  mountSpaceDocuments(app, d);
  const services = d.collab;
  const removeBrake = services
    ? installWriteBrake(d.org, (asset, existing) =>
        existing ? services.freezeWrites() : blockedByService(services, asset),
      )
    : undefined;
  mountAcl(app, d);
  mountCollabSession(app, d);
  mountShadowReview(app, d);
  mountCadSlot(app, d, cad);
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
    removeBrake?.();
    uninstall();
  };
}
