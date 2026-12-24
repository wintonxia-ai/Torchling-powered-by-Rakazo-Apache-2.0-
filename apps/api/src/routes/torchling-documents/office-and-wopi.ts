import { createHash, randomUUID } from "node:crypto";
import type { OfficeCommand } from "@rakazo/adapters/doc-engine";
import {
  assertOfficeLegacyWrite,
  inspectContent,
  publishThenCommit,
  revokedCallback,
  runOffice,
  verifyWopi,
  wopiConfig,
  wopiEligible,
  wopiStatus,
} from "@rakazo/adapters/doc-engine";
import { baseOfficeRevision, cellRange, officeExport, sheetPatch } from "@rakazo/contracts";
import { documentNamespace, documentOpenTicket } from "@rakazo/contracts/doc-engine";
import type { Locked, TicketProof } from "@rakazo/db/doc-engine";
import {
  audit,
  authorize,
  commitRevision,
  DocError,
  engineTx,
  insertPublished,
  lockDocument,
  readRevision,
  requireDoc,
  withTicket,
} from "@rakazo/db/doc-engine";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { requestBodyLimit } from "../../http/request-body-limit.js";
import type { Docs } from "./acl-and-tickets.js";
import { bearer, docId, docs, jsonBody, stream } from "./acl-and-tickets.js";
import { immutable, readBytes } from "./revisions-and-stream.js";
import { referenced } from "./revocation-sync.js";

const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
type Put = ReturnType<typeof verifyWopi>;
async function refusal(d: Docs, v: Put) {
  return engineTx(d.pool, d.org, async (tx) => {
    const row = (
      await tx.query(
        `select a.file_name,a.detected_mime,t.user_id,t.member_id from a_doc_open_tickets t join a_doc_assets a on a.id=t.doc_id and a.org=t.org where t.org=$1 and t.id=$2 and t.doc_id=$3 and t.token_hash=$4 and a.security_state='verified' and a.deleted_at is null and (a.customer_expires_at is null or a.customer_expires_at>clock_timestamp())`,
        [d.org, v.ticketId, v.docId, sha(v.scopeToken)],
      )
    ).rows[0];
    requireDoc(row, "TICKET_REVOKED");
    await tx.query(
      `insert into a_doc_block_events(org,event_id,doc_id,actor_user_id,actor_member_snapshot_id,reason_code) values($1,gen_random_uuid(),$2,$3,$4,'TICKET_REVOKED')`,
      [d.org, v.docId, row.user_id, row.member_id],
    );
    return revokedCallback(v, row.file_name, row.detected_mime);
  });
}
export async function wopiPut(
  d: Docs,
  raw: Buffer,
  origin: string,
  signature: string,
  config = wopiConfig(),
) {
  const v = verifyWopi(raw, origin, signature, config);
  assertOfficeLegacyWrite(d.org, v.docId);
  const proof = { org: d.org, token: v.scopeToken };
  const bytes = Buffer.from(v.bodyBase64, "base64");
  const marker = `wopi:${v.nonce}:`;
  const summary = marker + sha(raw);
  async function replay(doc: Locked) {
    const earlier = (
      await doc.tx.query(
        "select id,change_summary from a_doc_revisions where org=$1 and doc_id=$2 and change_summary like $3 order by revision_no limit 1",
        [d.org, v.docId, `${marker}%`],
      )
    ).rows[0];
    requireDoc(!earlier || earlier.change_summary === summary, "WOPI_REPLAY", 409);
    return earlier
      ? { ok: true, docId: v.docId, revisionId: earlier.id, replayed: true }
      : undefined;
  }
  try {
    const { asset, prior } = await withTicket(d.pool, proof, v.docId, "edit", async (doc, t, r) => {
      requireDoc(
        t.id === v.ticketId &&
          r.id === v.baseRevisionId &&
          r.etag === v.baseEtag &&
          wopiEligible(doc.asset.file_name, doc.asset.detected_mime),
      );
      return { asset: doc.asset, prior: await replay(doc) };
    });
    if (prior) return prior;
    requireDoc(
      inspectContent(asset.file_name, bytes).mime === asset.detected_mime,
      "MAGIC_MISMATCH",
      415,
    );
    return await immutable(d, asset, bytes, async (p) => {
      const result = await withTicket(d.pool, proof, v.docId, "edit", async (doc, t) => {
        requireDoc(t.id === v.ticketId);
        const earlier = await replay(doc);
        if (earlier) return earlier;
        const committed = await commitRevision(doc, v, p, "saved", summary);
        await audit(doc.tx, doc.a, v.docId, "wopi_saved", p.id);
        return { ...committed, replayed: false };
      });
      if (result.replayed) await d.store.remove(p.key);
      return result;
    });
  } catch (error) {
    if (!(error instanceof DocError && error.status === 403)) throw error;
    throw new DocError("TICKET_REVOKED", 403, await refusal(d, v));
  }
}
async function derived(
  d: Docs,
  proof: TicketProof,
  id: string,
  op: OfficeCommand["op"],
  name: string,
  bytes: Buffer,
  report: unknown,
) {
  const docId = randomUUID();
  const asset = await withTicket(d.pool, proof, id, "read", async (doc) => {
    requireDoc((await authorize(doc)).can_download);
    return doc.asset;
  });
  return publishThenCommit(
    d.store,
    { org: d.org, docId, name, bytes, namespace: documentNamespace.parse(asset.namespace) },
    (p) =>
      withTicket(d.pool, proof, id, "read", async (doc, _ticket, source) => {
        const { tx, a } = doc;
        const grant = await authorize(doc);
        requireDoc(grant.can_download);
        const parent = doc.asset;
        const result = await insertPublished(
          tx,
          a,
          {
            ...parent,
            namespace: documentNamespace.parse(parent.namespace),
            id: docId,
            name,
            ownerKind: parent.owner_kind,
            ownerId: parent.owner_object_id,
            sourceKind: op === "docx_to_native" ? "converted_native" : "native_upload",
            customerExpiresAt: parent.customer_expires_at ?? undefined,
          },
          p,
          { layer: grant.source_layer, perm: "edit", expiresAt: grant.expires_at },
          doc.seqs,
        );
        await tx.query(
          `insert into a_doc_conversion_jobs(id,org,doc_id,source_revision_id,job_kind,status,output_doc_id,output_revision_id,diff_report_json,created_by,created_member_snapshot_id,created_member_id,finished_at)
 values(gen_random_uuid(),$1,$2,$3,$4,'succeeded',$5,$6,$7,$8,$9,$9,clock_timestamp())`,
          [d.org, id, source.id, op, docId, p.id, JSON.stringify(report), a.userId, a.memberId],
        );
        await audit(
          tx,
          a,
          id,
          op === "docx_to_native" ? "converted_native" : "exported",
          source.id,
        );
        return { ...result, fileName: name, diffReport: report };
      }),
    (key) => referenced(d, key),
  );
}
type OfficeDocs = Docs & {
  wopiFrame?: (ticketId: string, docId: string) => Promise<string>;
};
export function mountOfficeAndWopi(app: Hono, d: OfficeDocs) {
  const statusFor = () => wopiStatus(d.wopiFrame ? wopiConfig() : null);
  // Install before mountAcl. Only extend the authenticated P1 response.
  app.use(`${docs}/:docId/tickets`, async (c, next) => {
    await next();
    if (c.req.method !== "POST" || c.res.status !== 200) return;
    const result = z
      .object({ ok: z.literal(true), ticket: documentOpenTicket })
      .passthrough()
      .parse(await c.res.clone().json());
    const t = result.ticket;
    const current = !t.isPinnedHistoricalRevision;
    t.canConvertNative = current && t.canDownload && t.ext === "docx";
    t.wopiEligible =
      current &&
      t.derivedPerm === "edit" &&
      wopiEligible(t.fileName, t.detectedMime) &&
      statusFor().enabled;
    c.res = c.json(result);
  });
  const root = `${docs}/:docId/office`,
    alt = `${stream}/:docId/office`;
  app.get(`${docs}/wopi/status`, (c) => c.json(statusFor()));
  app.post(`${docs}/wopi/callback`, requestBodyLimit(715830000), async (c) => {
    requireDoc(!c.req.header("cookie") && wopiConfig(), "WOPI_DISABLED_OR_INVALID");
    return c.json(
      await wopiPut(
        d,
        Buffer.from(await c.req.arrayBuffer()),
        c.req.header("origin") ?? "",
        c.req.header("x-wopi-signature") ?? "",
      ),
    );
  });
  async function input(c: Context, edit = false) {
    const proof = bearer(c, d),
      id = docId(c);
    const verify = () =>
      withTicket(d.pool, proof, id, edit ? "edit" : "read", async (doc, t, r) => ({
        asset: doc.asset,
        t,
        r,
      }));
    const { asset, r } = await verify();
    const bytes = await readBytes(d, r);
    return { proof, id, asset, bytes, verify };
  }

  for (const operation of ["convert-native", "export-docx", "export-pptx", "wopi"] as const) {
    app.post(`${stream}/:docId/${operation}`, async (c) => {
      const id = docId(c),
        proof = bearer(c, d);
      const v = baseOfficeRevision
        .extend({
          nativeDocId: z.uuid().optional(),
          outline: z.array(z.string().max(32767)).max(500).optional(),
        })
        .parse(await jsonBody(c));
      const check = () =>
        withTicket(d.pool, proof, id, operation === "wopi" ? "edit" : "read", async (doc, t, r) => {
          requireDoc(
            t.bound_revision_id === v.baseRevisionId &&
              t.bound_etag === v.baseEtag &&
              doc.asset.current_revision_id === r.id,
            "INVALID_TICKET_BASE",
            409,
          );
          requireDoc((await authorize(doc)).can_download || operation === "wopi");
          return { asset: doc.asset, actor: doc.a, t, r };
        });
      const { asset, actor, t, r } = await check();
      const ext = asset.ext;
      if (operation === "wopi") {
        const status = statusFor();
        requireDoc(
          status.enabled && wopiEligible(asset.file_name, asset.detected_mime),
          "WOPI_DISABLED_OR_INVALID",
        );
        assertOfficeLegacyWrite(d.org, id);
        requireDoc(d.wopiFrame, "WOPI_DISABLED_OR_INVALID");
        const frameUrl = await d.wopiFrame(t.id, id);
        requireDoc(
          /^\/api\/v1\/torchling\/wopi\/[A-Za-z0-9_/-]+$/.test(frameUrl) &&
            !("token" in proof && frameUrl.includes(proof.token)),
          "WOPI_DISABLED_OR_INVALID",
        );
        await withTicket(d.pool, proof, id, "edit", async (doc) =>
          audit(doc.tx, doc.a, id, "wopi_opened", r.id),
        );
        return c.json({ frameUrl });
      }
      if (operation === "convert-native") {
        requireDoc(ext === "docx", "INVALID_OFFICE_INPUT", 415);
        const bytes = await readBytes(d, r);
        const data = await runOffice("docx", bytes, { op: "docx_to_native" });
        const { native, diffReport } = z
          .object({
            native: z.object({ type: z.literal("doc"), content: z.array(z.unknown()) }),
            diffReport: z
              .object({
                sourceSha256: z.literal(sha(bytes)),
                changes: z.array(z.unknown()),
                warnings: z.array(z.string()),
              })
              .passthrough(),
          })
          .parse(JSON.parse(data.toString()));
        await check();
        return c.json(
          await derived(
            d,
            proof,
            id,
            "docx_to_native",
            asset.file_name.replace(/\.docx$/i, ".native"),
            Buffer.from(JSON.stringify(native)),
            diffReport,
          ),
        );
      }
      requireDoc(operation === `export-${ext}`, "INVALID_OFFICE_INPUT", 415);
      const nativeId = v.nativeDocId;
      const source = async () => {
        if (!nativeId) return { ext, r };
        requireDoc(ext === "docx");
        return engineTx(d.pool, d.org, async (tx) => {
          const child = await lockDocument(tx, actor, nativeId);
          requireDoc(
            (await authorize(child)).can_download &&
              child.asset.ext === "native" &&
              (
                await tx.query(
                  "select 1 from a_doc_conversion_jobs where org=$1 and doc_id=$2 and source_revision_id=$3 and output_doc_id=$4 and job_kind='docx_to_native' and status='succeeded'",
                  [d.org, id, r.id, nativeId],
                )
              ).rowCount,
          );
          return { ext: child.asset.ext, r: await readRevision(child) };
        });
      };
      const input = await source();
      const bytes = await readBytes(d, input.r);
      const cmd: OfficeCommand =
        ext === "docx"
          ? { op: "native_to_docx" }
          : {
              op: "pptx_proposal_export",
              slides: (v.outline ?? []).map((line) => {
                const [title = "", ...body] = line.split(/\r?\n/);
                return { title, body };
              }),
            };
      const output = await runOffice(input.ext, bytes, cmd);
      const file = inspectContent(`export.${ext}`, output);
      requireDoc((await source()).r.id === input.r.id, "DOC_REVISION_CONFLICT", 409);
      await check();
      await withTicket(d.pool, proof, id, "read", async (doc) =>
        audit(doc.tx, doc.a, id, "exported", r.id),
      );
      c.header("Content-Type", file.mime);
      c.header("Content-Disposition", `attachment; filename=export.${ext}`);
      return c.body(new Uint8Array(output));
    });
  }
  for (const base of [root, alt]) {
    app.get(`${base}/wopi`, async (c) => {
      const status = statusFor();
      if (!status.enabled) return c.json(status);
      return c.json(
        await withTicket(d.pool, bearer(c, d), docId(c), "edit", async (doc, t) => {
          requireDoc(wopiEligible(doc.asset.file_name, doc.asset.detected_mime));
          assertOfficeLegacyWrite(d.org, doc.asset.id);
          await audit(doc.tx, doc.a, doc.asset.id, "wopi_opened", t.bound_revision_id);
          return { ...status, wopiEligible: true, ticketId: t.id };
        }),
      );
    });
    app.get(`${base}/range`, async (c) => {
      const range = cellRange.parse(c.req.query("range"));
      const { asset, bytes, verify } = await input(c);
      requireDoc(["xlsx", "csv"].includes(asset.ext), "INVALID_SHEET", 415);
      const output = await runOffice(asset.ext, bytes, { op: "sheet_range", range });
      await verify();
      return c.json(JSON.parse(output.toString()));
    });
    app.on(["PATCH", "POST"], `${base}/range`, async (c) => {
      const patch = sheetPatch.parse(await jsonBody(c));
      const { id, proof, asset, bytes } = await input(c, true);
      requireDoc(["xlsx", "csv"].includes(asset.ext), "INVALID_SHEET", 415);
      assertOfficeLegacyWrite(d.org, id);
      const result = await runOffice(asset.ext, bytes, { op: "sheet_patch", patch });
      return c.json(
        await immutable(d, asset, result, (p) =>
          withTicket(d.pool, proof, id, "edit", async (doc, t) => {
            requireDoc(
              t.bound_revision_id === patch.baseRevisionId && t.bound_etag === patch.baseEtag,
              "INVALID_TICKET_BASE",
              409,
            );
            return commitRevision(doc, patch, p, "saved", patch.range);
          }),
        ),
      );
    });
    app.get(`${base}/outline`, async (c) => {
      const { asset, bytes, verify } = await input(c);
      requireDoc(["docx", "pptx", "zip"].includes(asset.ext), "INVALID_OFFICE_INPUT", 415);
      const op =
        asset.ext === "docx" ? "docx_to_native" : asset.ext === "pptx" ? "pptx_outline" : "archive";
      const output = await runOffice(asset.ext, bytes, { op });
      await verify();
      return c.json(JSON.parse(output.toString()));
    });
    app.post(`${base}/convert`, async (c) => {
      const { proof, id, asset, bytes } = await input(c);
      requireDoc(asset.ext === "docx", "INVALID_OFFICE_INPUT", 415);
      const data = await runOffice(asset.ext, bytes, { op: "docx_to_native" });
      const { native, diffReport } = z
        .object({
          native: z.object({ type: z.literal("doc"), content: z.array(z.unknown()) }),
          diffReport: z
            .object({ sourceSha256: z.literal(sha(bytes)), requiresReview: z.literal(true) })
            .passthrough(),
        })
        .parse(JSON.parse(data.toString()));
      return c.json(
        await derived(
          d,
          proof,
          id,
          "docx_to_native",
          asset.file_name.replace(/\.docx$/i, ".native"),
          Buffer.from(JSON.stringify(native)),
          diffReport,
        ),
      );
    });
    app.post(`${base}/export`, async (c) => {
      const v = officeExport.parse(await jsonBody(c));
      const { proof, id, asset, bytes } = await input(c);
      let command: OfficeCommand;
      if (v.format === "pptx") {
        requireDoc(v.slides && asset.ext === "pptx", "INVALID_PROPOSAL", 400);
        command = { op: "pptx_proposal_export", slides: v.slides };
      } else if (v.format === "docx") {
        requireDoc(
          ["docx", "native", "tldoc", "torchdoc"].includes(asset.ext),
          "INVALID_OFFICE_INPUT",
          415,
        );
        command = { op: "native_to_docx", paragraphs: v.paragraphs };
      } else {
        requireDoc(asset.ext === "pdf", "INVALID_OFFICE_INPUT", 415);
        const annotations = await withTicket(
          d.pool,
          proof,
          id,
          "read",
          async (doc, _t, r) =>
            (
              await doc.tx.query(
                "select anchor_json,body_md from a_doc_annotations where org=$1 and doc_id=$2 and revision_id=$3 and anchor_kind in ('pdf_page','pdf_region') and status<>'purged_expired' order by id",
                [d.org, id, r.id],
              )
            ).rows,
        );
        command = { op: "pdf_annotated_copy", annotations };
      }
      const output = await runOffice(asset.ext, bytes, command);
      const name = `${asset.file_name.replace(/\.[^.]+$/, "").slice(0, 180)}-export.${v.format}`;
      return c.json(
        await derived(d, proof, id, command.op, name, output, {
          sourceSha256: sha(bytes),
          originalPreserved: true,
          mode: command.op,
        }),
      );
    });
  }
}
