import { createHash } from "node:crypto";
import { publishThenCommit, safeHeaders } from "@rakazo/adapters/doc-engine";
import { documentNamespace, savePayload } from "@rakazo/contracts/doc-engine";
import type { Asset, DocActor, Revision, TicketProof } from "@rakazo/db/doc-engine";
import {
  authorize,
  collabWriteGuard,
  commitRevision,
  DocError,
  engineTx,
  lockDocument,
  mediaOrigin,
  readRevision,
  requireDoc,
  revisionInfo,
  verifyStream,
  withTicket,
} from "@rakazo/db/doc-engine";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { byteRange } from "../governance/rich-file-preview.js";
import type { Docs } from "./acl-and-tickets.js";
import { bearer, docId, jsonBody, stream } from "./acl-and-tickets.js";
import { referenced } from "./revocation-sync.js";

export function redactDocumentPath(path: string) {
  return path.replace(/(\/doc-stream\/)v1\.[^/?#\s]+/g, "$1[REDACTED_STREAM_TOKEN]");
}
export async function readBytes(d: Docs, r: Revision, start = 0, length = Number(r.size_bytes)) {
  const store = d.store.backend === r.storage_backend ? d.store : d.readers?.[r.storage_backend];
  requireDoc(store, "BACKEND_UNAVAILABLE", 503);
  const bytes = await store.read(r.storage_key, start, length);
  requireDoc(bytes.length === length, "STORAGE_TRUNCATED", 503);
  if (!start && length === Number(r.size_bytes))
    requireDoc(
      createHash("sha256").update(bytes).digest("hex") === r.content_sha256,
      "STORAGE_MISMATCH",
      503,
    );
  return bytes;
}
export function immutable<T>(
  d: Docs,
  asset: Asset,
  bytes: Buffer,
  commit: Parameters<typeof publishThenCommit<T>>[2],
) {
  return publishThenCommit(
    d.store,
    {
      org: d.org,
      namespace: documentNamespace.parse(asset.namespace),
      name: asset.file_name,
      docId: asset.id,
      bytes,
    },
    commit,
    (k) => referenced(d, k),
  );
}
async function content(c: Context, d: Docs, proof: TicketProof, id?: string) {
  const check = () =>
    withTicket(d.pool, proof, id, "read", async (doc, _t, r) => ({ asset: doc.asset, r }));
  const { asset, r } = await check();
  const rev = c.req.query("rev");
  requireDoc(!rev || rev === r.id);
  const total = Number(r.size_bytes),
    range = c.req.header("range"),
    span = byteRange(range, total);
  c.header("Accept-Ranges", "bytes");
  if (!span) {
    c.header("Content-Range", `bytes */${total}`);
    return c.body(null, 416);
  }
  const { start } = span,
    end = range?.endsWith("-") ? Math.min(start + 2097151, span.end) : span.end;
  const bytes = await readBytes(d, r, start, end - start + 1);
  // Storage I/O is outside the transaction. Re-authorize before releasing even one byte.
  await check();
  if (range) c.header("Content-Range", `bytes ${start}-${end}/${total}`);
  c.header("Content-Type", asset.detected_mime);
  c.header("Content-Length", String(bytes.length));
  c.header(
    "Content-Disposition",
    /^(audio|video|image)\//.test(asset.detected_mime) && !/^image\/svg/i.test(asset.detected_mime)
      ? "inline"
      : "attachment",
  );
  return c.body(new Uint8Array(bytes), range ? 206 : 200);
}
export const textFile =
  /^(txt|md|markdown|mdown|native|tldoc|torchdoc|torchling|standard|enterprise_standard|ai_org_charter|tsx?|jsx?|[cm]js|sql|csv|json|ya?ml|log|py|ini|css|xml|html|java|sh|go|rs|c|cpp)$/i;
export async function save(
  d: Docs,
  proof: TicketProof,
  id: string,
  input: unknown,
  restore?: string,
) {
  const v = savePayload.parse(input);
  const { asset, source } = await withTicket(d.pool, proof, id, "edit", async (doc, t) => {
    requireDoc(
      t.bound_revision_id === v.baseRevisionId && t.bound_etag === v.baseEtag,
      "INVALID_TICKET_BASE",
      409,
    );
    await collabWriteGuard.assertCanWrite(doc, {
      channel: restore ? "restore" : "save",
      baseRevisionId: v.baseRevisionId,
      baseEtag: v.baseEtag,
    });
    return { asset: doc.asset, source: restore ? await readRevision(doc, restore) : undefined };
  });
  const bytes = source
    ? await readBytes(d, source)
    : v.bodyUtf8 !== undefined
      ? Buffer.from(v.bodyUtf8)
      : Buffer.from(v.bodyBase64 ?? "", "base64");
  try {
    return await immutable(d, asset, bytes, (p) =>
      withTicket(d.pool, proof, id, "edit", async (doc) =>
        commitRevision(doc, v, p, source ? "restored" : "saved", v.logicalPatchSummary),
      ),
    );
  } catch (e) {
    if (!(e instanceof DocError && e.code === "DOC_REVISION_CONFLICT" && textFile.test(asset.ext)))
      throw e;
    const revisions = await withTicket(
      d.pool,
      proof,
      id,
      "read",
      async (doc, _t, base) => [base, await readRevision(doc)] as const,
    );
    const [base, current] = await Promise.all(revisions.map((r) => readBytes(d, r)));
    const diff = {
      anchor: { kind: "text_lines", startLine: 1, endLine: base?.toString().split("\n").length },
      baseText: base?.toString(),
      currentText: current?.toString(),
      proposedText: bytes.toString(),
    };
    await withTicket(d.pool, proof, id, "read", async (doc) =>
      requireDoc(doc.asset.current_revision_id === revisions[1].id, "DOC_REVISION_CONFLICT", 409),
    );
    throw new DocError(e.code, 409, { ...Object(e.details), threeWayDiff: [diff] });
  }
}
export function mountStream(app: Hono, d: Docs) {
  app.use(`${stream}/*`, async (c, next) => {
    requireDoc(!c.req.raw.headers.has("cookie"), "COOKIE_FORBIDDEN_ON_STREAM", 400);
    await next();
  });
  app.get(`${stream}/:docId/content`, (c) => content(c, d, bearer(c, d), docId(c)));
  app.get(`${stream}/:docId/thumbnail`, async (c) => {
    const proof = bearer(c, d),
      id = docId(c);
    await withTicket(d.pool, proof, id, "read", async (doc) =>
      requireDoc(
        doc.asset.detected_mime.startsWith("image/") &&
          !/^image\/svg/i.test(doc.asset.detected_mime),
        "NO_THUMBNAIL",
        404,
      ),
    );
    return content(c, d, proof, id);
  });
  app.get(`${stream}/:docId/revisions`, async (c) =>
    c.json({
      ok: true,
      revisions: await withTicket(d.pool, bearer(c, d), docId(c), "read", async (doc) => {
        const rows = await doc.tx.query<Revision>(
          "select id,revision_no,etag,created_at,actor_type from a_doc_revisions where org=$1 and doc_id=$2 and purged_at is null order by revision_no desc",
          [d.org, doc.asset.id],
        );
        return rows.rows.map((r) => ({ ...revisionInfo(r), actorType: r.actor_type }));
      }),
    }),
  );
  app.post(`${stream}/:docId/revisions`, async (c) =>
    c.json(await save(d, bearer(c, d), docId(c), await jsonBody(c))),
  );
  app.post(`${stream}/:docId/revisions/:revisionId/restore`, async (c) => {
    const v = z
      .strictObject({ baseRevisionId: z.uuid(), baseEtag: z.string() })
      .parse(await jsonBody(c));
    return c.json(
      await save(
        d,
        bearer(c, d),
        docId(c),
        { ...v, contentType: "application/octet-stream", bodyUtf8: "" },
        z.uuid().parse(c.req.param("revisionId")),
      ),
    );
  });
}
export function mountMedia(app: Hono, d: Docs) {
  const config = d.media;
  if (!config) return;
  const origin = mediaOrigin(config);
  app.get("/doc-stream/:token", async (c) => {
    for (const [key, value] of Object.entries(safeHeaders())) c.header(key, value);
    d.streamAccess?.(redactDocumentPath(`/doc-stream/${c.req.param("token")}`));
    if (c.req.raw.headers.has("cookie"))
      return c.json({ ok: false, code: "COOKIE_FORBIDDEN_ON_STREAM" }, 400);
    try {
      requireDoc(new URL(c.req.url).origin === origin);
      const proof = verifyStream(c.req.param("token"), config);
      requireDoc(proof.org === d.org);
      return await content(c, d, proof);
    } catch {
      c.header("X-Document-Error", "DOC_ACCESS_REVOKED");
      return c.body(null, 403);
    }
  });
}

export async function publicBotEntries(
  d: Docs,
  a: DocActor,
  bot: string,
  id?: string | null,
  query?: string | null,
) {
  const list = await engineTx(
    d.pool,
    d.org,
    async (tx) =>
      (
        await tx.query<{ id: string; created_at: Date }>(
          `select a.id,a.created_at from a_doc_assets a where a.org=$1 and a.owner_kind='bot_knowledge'
 and a.source_kind='public_bot_file' and a.bot_id=$2 and a.owner_object_id=$2 and a.deleted_at is null
 and a.conversation_id is null and ($3::uuid is null or a.id=$3)
 and ($4::text is null or strpos(lower(a.file_name),lower($4))>0)
 and exists(select 1 from a_doc_access_grants g where g.org=a.org and g.doc_id=a.id and g.member_id=$5 and g.subject_user_id=$6 and g.revoked_at is null)
 order by a.created_at desc,a.id limit 100`,
          [d.org, bot, id, query, a.memberId, a.userId],
        )
      ).rows,
  );
  const items = [];
  for (const row of list) {
    const check = () =>
      engineTx(d.pool, d.org, async (tx) => {
        const doc = await lockDocument(tx, a, row.id);
        const grant = await authorize(doc);
        requireDoc(grant.source_layer === "bot_post_explicit");
        return { asset: doc.asset, rev: await readRevision(doc) };
      });
    try {
      const { asset, rev } = await check();
      items.push({
        id: asset.id,
        name: asset.file_name,
        bytes: Number(rev.size_bytes),
        createdAt: row.created_at.toISOString(),
        mime: asset.detected_mime,
        read: async (start: number, length: number) => {
          const data = await readBytes(d, rev, start, length);
          return (await check()).rev.id === rev.id ? data : undefined;
        },
      });
    } catch (e) {
      if (!(e instanceof DocError && e.status === 403)) throw e;
    }
  }
  return items;
}
export async function chatAssets(
  d: Docs,
  actor: DocActor,
  bot: string,
  owner: string,
  file?: string,
) {
  const org = d.org;
  const list = await engineTx(d.pool, org, (tx) =>
    tx.query<{ id: string }>(
      "select id from a_doc_assets where org=$1 and created_member_id=$2 and bot_id=$3 and owner_object_id=$4 and source_kind='chat_upload' and conversation_id is not distinct from $5 and ($6::uuid is null or id=$6) order by created_at desc,id limit 100",
      [org, actor.memberId, bot, owner, actor.conversationId, file],
    ),
  );
  const items = [];
  for (const { id } of list.rows) {
    try {
      const asset = await engineTx(d.pool, org, async (tx) => {
        const doc = await lockDocument(tx, actor, id);
        await authorize(doc);
        return doc.asset;
      });
      items.push({
        id,
        docId: asset.id,
        revisionId: asset.current_revision_id,
        botId: asset.bot_id ?? undefined,
        conversationId: asset.conversation_id ?? undefined,
        space: asset.space_id ?? undefined,
        name: asset.file_name,
        mime: asset.detected_mime,
        size: Number(asset.size_bytes),
      });
    } catch (e) {
      if (!(e instanceof DocError && e.status === 403)) throw e;
    }
  }
  return items;
}
