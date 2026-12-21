import {
  annotate,
  audit,
  authorize,
  engineTx,
  lockDocument,
  requireDoc,
  withTicket,
} from "@rakazo/db/doc-engine";
import type { Hono } from "hono";
import { z } from "zod";
import type { Docs } from "./acl-and-tickets.js";
import { bearer, docId, docs, jsonBody, session, stream } from "./acl-and-tickets.js";
export function mountAnnotations(app: Hono, d: Docs) {
  app.get(`${docs}/:docId/references`, async (c) => {
    const a = await session(c, d),
      id = docId(c);
    const references = await engineTx(d.pool, a.org, async (tx) => {
      await authorize(await lockDocument(tx, a, id));
      return (
        await tx.query(
          `select r.id,r.target_id as label,r.target_kind as "kindLabel",v.revision_no as "revisionNo"
 from a_doc_references r join a_doc_revisions v on v.org=r.org and v.doc_id=r.doc_id and v.id=r.pinned_revision_id
 where r.org=$1 and r.doc_id=$2 and r.removed_at is null and not r.redacted_expired_ref and v.purged_at is null and
 ((r.target_kind='private_bookmark' and r.created_by=$3 and r.created_member_id=$4 and r.target_space_id is null)
 or (r.target_kind<>'private_bookmark' and exists(
 select 1 from a_doc_ref_target_grants g
 join public.spaces sp on sp.id=g.target_space_id and sp."organizationId"=g.org and sp."pausedAt" is null and sp."deletingAt" is null
 join public.space_members sm on sm."spaceId"=sp.id and sm."organizationId"=g.org and sm."userId"=$3
 join a_doc_revocation_fences fu on fu.org=g.org and fu.scope_kind='user_all' and fu.scope_key=$3 and fu.fence_seq<=g.user_fence_seq
 join a_doc_revocation_fences fs on fs.org=g.org and fs.scope_kind='space' and fs.scope_key=g.target_space_id and fs.fence_seq<=g.space_fence_seq
 join a_doc_revocation_fences ft on ft.org=g.org and ft.scope_kind=g.target_scope_kind and ft.scope_key=g.target_scope_key and ft.fence_seq<=g.target_scope_fence_seq
 where g.org=r.org and g.member_id=$4 and g.subject_user_id=$3 and g.revoked_at is null
 and g.target_kind=r.target_kind and g.target_id=r.target_id and g.target_space_id=r.target_space_id)))
 order by r.created_at desc,r.id`,
          [a.org, id, a.userId, a.memberId],
        )
      ).rows;
    });
    return c.json({ ok: true, references });
  });
  const base = `${stream}/:docId/annotations`;
  app.get(base, async (c) =>
    c.json({
      ok: true,
      untrustedContent: true,
      annotations: await withTicket(
        d.pool,
        bearer(c, d),
        docId(c),
        "read",
        async (doc, t) =>
          (
            await doc.tx.query(
              `select id,revision_id as "revisionId",anchor_json as anchor,body_md as "bodyMd",status,created_at as "createdAt" from a_doc_annotations where org=$1 and doc_id=$2 and revision_id=$3 and status in ('open','resolved') and conversation_id is not distinct from $4 order by created_at,id`,
              [d.org, doc.asset.id, t.bound_revision_id, doc.a.conversationId],
            )
          ).rows,
      ),
    }),
  );
  app.post(base, async (c) => {
    const input = await jsonBody(c);
    return c.json(
      {
        ok: true,
        annotation: await withTicket(d.pool, bearer(c, d), docId(c), "comment", async (doc, t) => {
          requireDoc(t.bound_revision_id === doc.asset.current_revision_id, "LOCKED_REVISION", 409);
          return annotate(doc, input);
        }),
      },
      201,
    );
  });
  app.post(`${base}/:id/resolve`, async (c) => {
    const id = z.uuid().parse(c.req.param("id"));
    return c.json(
      await withTicket(d.pool, bearer(c, d), docId(c), "comment", async (doc, t) => {
        const { a, tx, asset } = doc;
        requireDoc(t.bound_revision_id === asset.current_revision_id);
        const result = await tx.query(
          "update a_doc_annotations set status='resolved',resolved_by=$5,resolved_at=clock_timestamp(),updated_at=clock_timestamp() where org=$1 and doc_id=$2 and id=$3 and revision_id=$4 and status='open' and conversation_id is not distinct from $6",
          [d.org, asset.id, id, t.bound_revision_id, a.userId, a.conversationId],
        );
        requireDoc(result.rowCount);
        await audit(tx, a, asset.id, "annotation_resolved", t.bound_revision_id);
        return { ok: true, id, status: "resolved" };
      }),
    );
  });
}
