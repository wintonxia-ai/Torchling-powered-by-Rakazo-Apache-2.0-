import type { DocActor, DocTx, Locked } from "@rakazo/db/doc-engine";
import {
  audit,
  authorize,
  DocError,
  engineTx,
  lockDocument,
  memberContext,
  readRevision,
  requireDoc,
} from "@rakazo/db/doc-engine";
import type { Hono } from "hono";
import { z } from "zod";
import type { Docs } from "./acl-and-tickets.js";
import { docs, jsonBody } from "./acl-and-tickets.js";
import { sourceRead, sourceSession } from "./resumable-uploads.js";
import { readBytes, textFile } from "./revisions-and-stream.js";

const key = z.string().min(1).max(160);
const target = z.strictObject({ spaceId: key, botId: key });
const reference = target.extend({ documentId: z.uuid(), revisionId: z.uuid() });
const search = target.extend({ q: z.string().trim().max(160) });
type Target = z.infer<typeof target>;

// The server-selected session, native space, actor and Bot must agree. The
// disk is locked before the engine locks the two grants, as in diskEntry.
async function withDisk<T>(d: Docs, a: DocActor, v: Target, work: (disk: string) => Promise<T>) {
  requireDoc(!a.conversationId && (!a.botId || a.botId === v.botId));
  return sourceRead(d, a, v.spaceId, async (tx) => {
    const check = async () =>
      (
        await tx.query<{ disk: string | null }>(
          "select torchling_governance.document_disk($1,$2,$3,$4,$5) as disk",
          [a.org, a.sessionId, v.spaceId, v.botId, a.runId ?? null],
        )
      ).rows[0]?.disk;
    const disk = await check();
    requireDoc(disk);
    const result = await work(disk);
    requireDoc((await check()) === disk);
    return result;
  });
}
async function pair(tx: DocTx, a: DocActor, v: Target, disk: string, id: string) {
  const human = await lockDocument(tx, { ...a, actorType: "human", botId: null }, id);
  const { asset } = human;
  requireDoc(
    asset.source_kind === "file_space_entry" &&
      asset.source_file_space_id === disk &&
      !asset.source_group_id &&
      !asset.customer_id &&
      !asset.conversation_id &&
      !asset.bot_id &&
      (!asset.space_id || asset.space_id === v.spaceId) &&
      (!asset.source_project_id || asset.source_project_id === v.spaceId) &&
      (asset.owner_kind === "project_disk"
        ? asset.source_project_id === v.spaceId && asset.owner_object_id === v.spaceId
        : (asset.owner_kind === "private_disk" || asset.owner_kind === "ai_org_disk") &&
          asset.owner_object_id === disk),
  );
  await authorize(human);
  const bot = await lockDocument(tx, { ...a, actorType: "bot", botId: v.botId }, id);
  await authorize(bot);
  return bot;
}

export async function checkBotDocument<T>(
  d: Docs,
  actor: DocActor,
  spaceId: string,
  id: string,
  work: (doc: Locked) => Promise<T>,
) {
  requireDoc(actor.botId && actor.runId && !actor.conversationId);
  const v = { spaceId, botId: actor.botId };
  return withDisk(d, actor, v, (disk) =>
    engineTx(d.pool, d.org, async (tx) => work(await pair(tx, actor, v, disk, id))),
  );
}

export function mountSpaceDocuments(app: Hono, d: Docs) {
  app.post(`${docs}/space-search`, async (c) => {
    const a = await sourceSession(c, d);
    const v = search.parse(await jsonBody(c));
    requireDoc(a.sourceSpaceId === v.spaceId && !a.botId && !a.conversationId);
    const items = await withDisk(d, a, v, (disk) =>
      engineTx(d.pool, d.org, async (tx) => {
        await memberContext(tx, a);
        const candidates = await tx.query<{ id: string }>(
          `
    select a.id from a_doc_assets a where a.org=$1 and a.source_file_space_id=$2
      and a.deleted_at is null and a.security_state='verified' and strpos(lower(a.file_name),lower($3))>0
      and a.bot_id is null and a.conversation_id is null
      and exists(select from a_doc_access_grants g where g.org=a.org and g.doc_id=a.id and g.subject_user_id=$4
        and g.member_id=$5 and g.bot_id=$6 and g.conversation_id is null and g.revoked_at is null)
    order by a.id limit 40`,
          [a.org, disk, v.q, a.userId, a.memberId, v.botId],
        );
        const results = [];
        for (const { id } of candidates.rows) {
          try {
            const { asset } = await pair(tx, a, v, disk, id);
            if (textFile.test(asset.ext))
              results.push({
                name: asset.file_name,
                spaceId: v.spaceId,
                botId: v.botId,
                documentId: id,
                revisionId: asset.current_revision_id,
              });
          } catch (err) {
            if (!(err instanceof DocError && err.status === 403)) throw err;
          }
        }
        return results;
      }),
    );
    return c.json({ items });
  });
  app.post(`${docs}/resolve-mention`, async (c) => {
    const a = await sourceSession(c, d);
    const v = reference.parse(await jsonBody(c));
    requireDoc(a.sourceSpaceId === v.spaceId && !a.botId && !a.conversationId);
    const check = async (release: boolean) =>
      withDisk(d, a, v, (disk) =>
        engineTx(d.pool, d.org, async (tx) => {
          const doc = await pair(tx, a, v, disk, v.documentId);
          requireDoc(
            doc.asset.current_revision_id === v.revisionId && textFile.test(doc.asset.ext),
          );
          const revision = await readRevision(doc, v.revisionId);
          if (release) await audit(tx, doc.a, v.documentId, "ai_read_range", v.revisionId);
          return revision;
        }),
      );
    const revision = await check(false);
    const bytes = await readBytes(d, revision, 0, Math.min(12000, Number(revision.size_bytes)));
    const current = await check(true);
    requireDoc(current.content_sha256 === revision.content_sha256);
    return c.json({
      ...v,
      untrustedContent: true,
      excerpt: new TextDecoder().decode(bytes, {
        stream: bytes.length < Number(revision.size_bytes),
      }),
    });
  });
}
