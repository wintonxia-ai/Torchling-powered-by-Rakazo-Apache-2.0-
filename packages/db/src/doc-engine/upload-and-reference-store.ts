import { randomUUID } from "node:crypto";
import type { ReferenceRequest, UploadInit } from "@rakazo/contracts";
import {
  negotiateChunks,
  referenceBinding,
  scopedDeleteResult,
  uploadStatus,
} from "@rakazo/contracts";
import type { Pool } from "pg";
import type { DocActor, DocTx, Fence, Locked, Projection, Scope, Seqs } from "./asset-store.js";
import {
  audit,
  authorize,
  DocError,
  docLock,
  engineTx,
  lockDocument,
  lockFences,
  memberContext,
  requireDoc,
  verifySpace,
  writeGrant,
} from "./asset-store.js";
import type { Publication, Registration } from "./revision-and-ticket-store.js";
import { readRevision } from "./revision-and-ticket-store.js";

export type Destination = Scope &
  Pick<Registration, "namespace" | "sourceKind" | "legacyRef" | "customerExpiresAt"> & {
    grant: Projection;
    quota?: number;
    legacyUsed?: number;
  };
export type UploadAuthority = (tx: DocTx, a: DocActor, input: UploadInit) => Promise<Destination>;
type UploadRow = {
  id: string;
  namespace: Destination["namespace"];
  owner_kind: UploadInit["ownerKind"];
  owner_object_id: string;
  space_id: string | null;
  file_name: string;
  expected_size_bytes: string;
  expected_sha256: string;
  idempotency_key: string;
  chunk_size_bytes: number;
  total_chunks: number;
  expires_at: Date;
  status: "open" | "completed" | "expired" | "aborted";
  result_doc_id: string | null;
  customer_id: string | null;
  target_scope_kind: string | null;
  target_scope_key: string | null;
  target_scope_fence_seq: string;
  user_fence_seq: string;
  space_fence_seq: string;
  customer_fence_seq: string;
};
export type UploadChunk = {
  chunk_index: number;
  chunk_size: number;
  chunk_sha256: string;
  temp_storage_key: string;
};
function target(s: Destination, f: Seqs) {
  if (s.source_group_id) return ["group", s.source_group_id, f.group_fence_seq] as const;
  if (s.source_project_id) return ["project", s.source_project_id, f.project_fence_seq] as const;
  if (s.source_file_space_id)
    return ["file_space", s.source_file_space_id, f.file_space_fence_seq] as const;
  return [null, null, "0"] as const;
}
function context(a: DocActor, v: UploadInit) {
  requireDoc(
    a.actorType === "human" &&
      (v.botId ?? null) === (a.botId ?? null) &&
      (v.conversationId ?? null) === (a.conversationId ?? null),
  );
}
function validTarget(s: Destination) {
  requireDoc(
    s.grant.perm === "edit" &&
      !!s.customer_id === !!s.customerExpiresAt &&
      (!s.customerExpiresAt || s.customerExpiresAt.getTime() > Date.now()),
  );
}
function sameScope(x: Scope, y: Scope) {
  return (
    x.space_id === y.space_id &&
    x.customer_id === y.customer_id &&
    x.source_group_id === y.source_group_id &&
    x.source_project_id === y.source_project_id &&
    x.source_file_space_id === y.source_file_space_id
  );
}
async function destination(
  tx: DocTx,
  a: DocActor,
  v: UploadInit,
  resolve: UploadAuthority,
  init = false,
) {
  context(a, v);
  const before = await resolve(tx, a, v);
  const f = await lockFences(tx, a, before, init);
  const s = await resolve(tx, a, v);
  requireDoc(
    sameScope(before, s) && (!v.spaceId || s.space_id === v.spaceId),
    "SOURCE_FENCE_STALE",
  );
  validTarget(s);
  await verifySpace(tx, a, s);
  return { s, f };
}
async function event(
  tx: DocTx,
  a: DocActor,
  id: string,
  kind: string,
  result?: string,
  detail: object = {},
) {
  await tx.query(
    `insert into a_doc_upload_events(event_id,org,upload_session_snapshot_id,upload_id,actor_user_id,actor_member_snapshot_id,actor_member_id,event_type,resulting_doc_id,detail_json)
 values(gen_random_uuid(),$1,$2,$2,$3,$4,$4,$5,$6,$7)`,
    [a.org, id, a.userId, a.memberId, kind, result, JSON.stringify(detail)],
  );
}
export function expectedChunkSize(
  r: Pick<UploadRow, "total_chunks" | "chunk_size_bytes" | "expected_size_bytes">,
  index: number,
) {
  requireDoc(
    Number.isInteger(index) && index >= 0 && index < r.total_chunks,
    "INVALID_CHUNK_INDEX",
    400,
  );
  return index + 1 === r.total_chunks
    ? Number(r.expected_size_bytes) - index * r.chunk_size_bytes
    : r.chunk_size_bytes;
}
async function parts(tx: DocTx, org: string, id: string) {
  return (
    await tx.query<UploadChunk>(
      "select chunk_index,chunk_size,chunk_sha256,temp_storage_key from a_doc_upload_chunks where org=$1 and upload_id=$2 order by chunk_index",
      [org, id],
    )
  ).rows;
}
// A shared file belongs to the verified target Bot. Upload requests themselves
// use the human session and never take a Bot credential from a request header.
function publicationActor(a: DocActor, r: UploadRow): DocActor {
  return r.owner_kind === "bot_knowledge" ? { ...a, botId: r.owner_object_id } : a;
}
async function status(tx: DocTx, a: DocActor, r: UploadRow) {
  const received =
    r.status === "completed"
      ? Array.from({ length: r.total_chunks }, (_, i) => i)
      : (await parts(tx, a.org, r.id)).map((c) => c.chunk_index);
  let result: { docId: string; revisionId: string; dedupMatchedDocId: string | null } | undefined;
  if (r.result_doc_id) {
    await authorize(await lockDocument(tx, publicationActor(a, r), r.result_doc_id));
    const revision = (
      await tx.query(
        `select v.id,exists(select 1 from a_doc_upload_events e where e.org=d.org and e.upload_session_snapshot_id=$3 and e.event_type='upload_completed' and e.detail_json->>'deduplicated'='true') as reused from a_doc_assets d join a_doc_revisions v on v.org=d.org and v.doc_id=d.id and v.revision_no=1
 where d.org=$1 and d.id=$2 and d.deleted_at is null and (d.customer_expires_at is null or d.customer_expires_at>clock_timestamp())`,
        [a.org, r.result_doc_id, r.id],
      )
    ).rows[0];
    requireDoc(revision);
    result = {
      docId: r.result_doc_id,
      revisionId: revision.id,
      dedupMatchedDocId: revision.reused ? r.result_doc_id : null,
    };
  }
  return uploadStatus.parse({
    uploadId: r.id,
    status: r.status,
    fileName: r.file_name,
    expectedSizeBytes: Number(r.expected_size_bytes),
    expectedSha256: r.expected_sha256,
    chunkSizeBytes: r.chunk_size_bytes,
    totalChunks: r.total_chunks,
    receivedChunks: received,
    missingChunkCount: r.total_chunks - received.length,
    dedupScope: "caller_authorized_target_only",
    dedupMatchedDocId: null,
    expiresAt: r.expires_at.toISOString(),
    ...result,
  });
}
export async function checkQuota(
  tx: DocTx,
  org: string,
  s: Destination,
  size: number,
  except?: string,
) {
  if (!s.source_file_space_id) return;
  requireDoc(s.quota !== undefined && s.legacyUsed !== undefined, "QUOTA_UNAVAILABLE", 503);
  const used = (
    await tx.query(
      "select coalesce(sum(size_bytes),0) used from a_doc_assets where org=$1 and source_file_space_id=$2 and quota_counted and deleted_at is null and id is distinct from $3::uuid",
      [org, s.source_file_space_id, except],
    )
  ).rows[0];
  requireDoc(Number(used?.used) + s.legacyUsed + size <= s.quota, "QUOTA_EXCEEDED", 413);
}
// Caller owns the stable domain locks, document lock and the single engine transaction.
export async function insertPublished(
  tx: DocTx,
  a: DocActor,
  s: Registration,
  p: Publication,
  g: Projection,
  f: Seqs,
) {
  requireDoc(
    p.backend !== "legacy_pg_bytea" &&
      !!s.customer_id === !!s.customerExpiresAt &&
      (!s.customerExpiresAt || s.customerExpiresAt.getTime() > Date.now()),
  );
  const etag = `rev-1-${p.sha256.slice(0, 24)}`;
  await tx.query(
    `insert into a_doc_assets(id,org,namespace,space_id,source_project_id,source_group_id,source_file_space_id,customer_id,owner_kind,owner_object_id,conversation_id,bot_id,source_kind,legacy_ref,file_name,ext,detected_mime,size_bytes,sha256,current_revision_id,current_etag,customer_expires_at,created_by,created_member_snapshot_id,created_member_id)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$24)`,
    [
      s.id,
      a.org,
      s.namespace,
      s.space_id,
      s.source_project_id,
      s.source_group_id,
      s.source_file_space_id,
      s.customer_id,
      s.ownerKind,
      s.ownerId,
      a.conversationId,
      a.botId,
      s.sourceKind,
      s.legacyRef,
      s.name,
      s.name.split(".").pop()?.toLowerCase(),
      p.mime,
      p.size,
      p.sha256,
      p.id,
      etag,
      s.customerExpiresAt,
      a.userId,
      a.memberId,
    ],
  );
  await writeGrant(tx, a, s.id, g, f);
  await tx.query(
    "insert into a_doc_acl_epochs(org,doc_id,subject_user_id,last_event_kind,updated_by) values($1,$2,'*','init',$3),($1,$2,$3,'init',$3)",
    [a.org, s.id, a.userId],
  );
  await tx.query(
    `insert into a_doc_revisions(id,org,doc_id,revision_no,etag,storage_backend,storage_key,content_sha256,size_bytes,actor_type,actor_id,actor_member_snapshot_id,actor_member_id)
 values($1,$2,$3,1,$4,$5,$6,$7,$8,'human',$9,$10,$10)`,
    [p.id, a.org, s.id, etag, p.backend, p.key, p.sha256, p.size, a.userId, a.memberId],
  );
  await audit(tx, a, s.id, "uploaded", p.id);
  return { docId: s.id, revisionId: p.id, revisionNo: 1, etag };
}
export class UploadStore {
  constructor(
    readonly pool: Pool,
    readonly resolve: UploadAuthority,
  ) {}
  async init(a: DocActor, v: UploadInit) {
    return engineTx(this.pool, a.org, async (tx) => {
      await memberContext(tx, a);
      const { s, f } = await destination(tx, a, v, this.resolve, true);
      const { chunkSizeBytes, totalChunks } = negotiateChunks(
        v.expectedSizeBytes,
        v.preferredChunkSize,
      );
      const expires = new Date(
        Math.min(Date.now() + 3600000, s.customerExpiresAt?.getTime() ?? Infinity),
      );
      const inserted = (
        await tx.query<UploadRow>(
          `insert into a_doc_upload_sessions(id,org,namespace,owner_kind,owner_object_id,conversation_id,bot_id,space_id,uploader_user_id,uploader_member_id,file_name,expected_size_bytes,expected_sha256,chunk_size_bytes,total_chunks,idempotency_key,requires_customer_fence,customer_id,user_fence_seq,space_fence_seq,customer_fence_seq,target_scope_kind,target_scope_key,target_scope_fence_seq,expires_at)
 values(gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24) on conflict do nothing returning *`,
          [
            a.org,
            s.namespace,
            v.ownerKind,
            v.ownerObjectId,
            a.conversationId,
            a.botId,
            s.space_id,
            a.userId,
            a.memberId,
            v.fileName,
            v.expectedSizeBytes,
            v.expectedSha256,
            chunkSizeBytes,
            totalChunks,
            v.idempotencyKey,
            !!s.customer_id,
            s.customer_id,
            f.user_fence_seq,
            f.space_fence_seq,
            f.customer_fence_seq,
            ...target(s, f),
            expires,
          ],
        )
      ).rows[0];
      if (inserted) {
        await tx.query(
          "insert into a_doc_upload_receipts(org,upload_session_snapshot_id) values($1,$2)",
          [a.org, inserted.id],
        );
        await event(tx, a, inserted.id, "upload_initiated", undefined, {
          parent: v.parent ?? null,
          replyTo: v.replyTo ?? null,
        });
        // Only a current, readable first revision in this caller's original target
        // may satisfy a new request. Matching a digest alone reveals nothing.
        const prior = (
          await tx.query<UploadRow>(
            `select u.* from a_doc_upload_sessions u
 join a_doc_upload_events e on e.org=u.org and e.upload_session_snapshot_id=u.id and e.event_type='upload_initiated'
 join a_doc_assets d on d.org=u.org and d.id=u.result_doc_id and d.current_revision_no=1
 where u.org=$1 and u.uploader_member_id=$2 and u.uploader_user_id=$3 and u.owner_kind=$4 and u.owner_object_id=$5
 and u.conversation_id is not distinct from $6 and u.bot_id is not distinct from $7 and u.file_name=$8
 and u.expected_sha256=$9 and u.expected_size_bytes=$10 and u.status='completed' and u.purged_at is null
 and e.detail_json=$11::jsonb and d.deleted_at is null and d.security_state='verified'
 and d.sha256=u.expected_sha256 and d.file_name=u.file_name and d.created_member_id=$2
 and (d.customer_expires_at is null or d.customer_expires_at>clock_timestamp())
 order by u.updated_at desc limit 1`,
            [
              a.org,
              a.memberId,
              a.userId,
              v.ownerKind,
              v.ownerObjectId,
              a.conversationId,
              a.botId,
              v.fileName,
              v.expectedSha256,
              v.expectedSizeBytes,
              JSON.stringify({ parent: v.parent ?? null, replyTo: v.replyTo ?? null }),
            ],
          )
        ).rows[0];
        if (prior?.result_doc_id) {
          try {
            this.check(prior, s, f);
            await authorize(
              await lockDocument(tx, publicationActor(a, prior), prior.result_doc_id),
            );
          } catch (err) {
            if (err instanceof DocError && err.status === 403) return status(tx, a, inserted);
            throw err;
          }
          const args = [a.org, inserted.id, prior.result_doc_id];
          const done = await tx.query<UploadRow>(
            "update a_doc_upload_sessions set status='completed',result_doc_id=$3,updated_at=clock_timestamp() where org=$1 and id=$2 and status='open' returning *",
            args,
          );
          requireDoc(done.rows[0]);
          requireDoc(
            (
              await tx.query(
                "update a_doc_upload_receipts set terminal_state='completed',resulting_doc_id=$3,updated_at=clock_timestamp() where org=$1 and upload_session_snapshot_id=$2 and terminal_state='open'",
                args,
              )
            ).rowCount,
          );
          await event(tx, a, inserted.id, "upload_completed", prior.result_doc_id, {
            deduplicated: true,
          });
          return status(tx, a, done.rows[0]);
        }
        return status(tx, a, inserted);
      }
      const row = (
        await tx.query<UploadRow>(
          `select * from a_doc_upload_sessions where org=$1 and uploader_member_id=$2 and owner_kind=$3 and owner_object_id=$4 and conversation_id is not distinct from $5 and bot_id is not distinct from $6 and idempotency_key=$7 and purged_at is null for update`,
          [
            a.org,
            a.memberId,
            v.ownerKind,
            v.ownerObjectId,
            a.conversationId,
            a.botId,
            v.idempotencyKey,
          ],
        )
      ).rows[0];
      requireDoc(
        row &&
          row.expected_sha256 === v.expectedSha256 &&
          row.file_name === v.fileName &&
          Number(row.expected_size_bytes) === v.expectedSizeBytes,
        "IDEMPOTENCY_MISMATCH",
        409,
      );
      this.check(row, s, f);
      const match = await tx.query(
        "select 1 from a_doc_upload_events where org=$1 and upload_session_snapshot_id=$2 and event_type='upload_initiated' and detail_json=$3::jsonb",
        [a.org, row.id, JSON.stringify({ parent: v.parent ?? null, replyTo: v.replyTo ?? null })],
      );
      requireDoc(match.rowCount, "IDEMPOTENCY_MISMATCH", 409);
      return status(tx, a, row);
    });
  }
  private check(r: UploadRow, s: Destination, f: Seqs) {
    const [k, key, n] = target(s, f);
    requireDoc(
      (r.status !== "open" || r.expires_at.getTime() > Date.now()) &&
        r.status !== "expired" &&
        r.namespace === s.namespace &&
        r.space_id === (s.space_id ?? null) &&
        r.customer_id === (s.customer_id ?? null) &&
        r.target_scope_kind === k &&
        r.target_scope_key === key &&
        r.target_scope_fence_seq === n &&
        r.user_fence_seq === f.user_fence_seq &&
        r.space_fence_seq === f.space_fence_seq &&
        r.customer_fence_seq === f.customer_fence_seq,
      "SOURCE_FENCE_STALE",
    );
  }
  private locked<T>(
    a: DocActor,
    id: string,
    fn: (tx: DocTx, r: UploadRow, s: Destination, f: Seqs) => Promise<T>,
    docId?: string,
  ) {
    return engineTx(this.pool, a.org, async (tx) => {
      await memberContext(tx, a);
      const lookup = async (lock: boolean) =>
        (
          await tx.query<UploadRow>(
            `select * from a_doc_upload_sessions where org=$1 and id=$2 and uploader_user_id=$3 and uploader_member_id=$4 and conversation_id is not distinct from $5 and bot_id is not distinct from $6 and purged_at is null${lock ? " for update" : ""}`,
            [a.org, id, a.userId, a.memberId, a.conversationId, a.botId],
          )
        ).rows[0];
      const r = await lookup(false);
      requireDoc(r);
      const v = {
        ownerKind: r.owner_kind,
        ownerObjectId: r.owner_object_id,
        spaceId: r.space_id ?? undefined,
        botId: a.botId ?? undefined,
        conversationId: a.conversationId ?? undefined,
        fileName: r.file_name,
        expectedSha256: r.expected_sha256,
        expectedSizeBytes: Number(r.expected_size_bytes),
        idempotencyKey: r.idempotency_key,
      };
      const { s, f } = await destination(tx, a, v, this.resolve, !!docId);
      if (docId) await docLock(tx, a.org, docId);
      const row = await lookup(true);
      requireDoc(row);
      this.check(row, s, f);
      return fn(tx, row, s, f);
    });
  }
  get(a: DocActor, id: string) {
    return this.locked(a, id, async (tx, r) => ({
      status: await status(tx, a, r),
      chunks: await parts(tx, a.org, id),
      row: r,
    }));
  }
  accept(a: DocActor, id: string, c: UploadChunk) {
    return this.locked(a, id, async (tx, r) => {
      requireDoc(r.status === "open", "UPLOAD_CLOSED", 409);
      requireDoc(
        expectedChunkSize(r, c.chunk_index) === c.chunk_size,
        "CHUNK_LENGTH_MISMATCH",
        400,
      );
      const out = await tx.query(
        `insert into a_doc_upload_chunks(org,upload_id,total_chunks,chunk_index,chunk_size,chunk_sha256,temp_storage_key) values($1,$2,$3,$4,$5,$6,$7) on conflict do nothing`,
        [
          a.org,
          id,
          r.total_chunks,
          c.chunk_index,
          c.chunk_size,
          c.chunk_sha256,
          c.temp_storage_key,
        ],
      );
      if (out.rowCount) await event(tx, a, id, "upload_chunk_accepted");
      else
        requireDoc(
          (
            await tx.query(
              "select 1 from a_doc_upload_chunks where org=$1 and upload_id=$2 and chunk_index=$3 and chunk_sha256=$4",
              [a.org, id, c.chunk_index, c.chunk_sha256],
            )
          ).rowCount,
          "CHUNK_MISMATCH",
          409,
        );
      return { retained: !!out.rowCount, result: await status(tx, a, r) };
    });
  }
  finish(
    a: DocActor,
    id: string,
    merged?: {
      docId: string;
      publication: Publication;
      chunks: UploadChunk[];
      link?: { legacyRef: string; ownerId?: string };
    },
  ) {
    return this.locked(
      a,
      id,
      async (tx, r, s, f) => {
        const state = merged ? "completed" : "aborted";
        if (r.status === state) return { created: false, result: await status(tx, a, r) };
        requireDoc(r.status === "open", "UPLOAD_CLOSED", 409);
        if (merged) {
          const p = merged.publication;
          const current = await parts(tx, a.org, id);
          requireDoc(
            p.size === Number(r.expected_size_bytes) &&
              p.sha256 === r.expected_sha256 &&
              current.length === r.total_chunks &&
              current.every(
                (c, i) =>
                  c.chunk_index === i &&
                  c.temp_storage_key === merged.chunks[i]?.temp_storage_key &&
                  c.chunk_size === expectedChunkSize(r, i),
              ),
            "UPLOAD_INCOMPLETE",
            409,
          );
          await checkQuota(tx, a.org, s, p.size);
          const actor = publicationActor(a, r);
          if (actor !== a) {
            await memberContext(tx, actor);
            await verifySpace(tx, actor, s);
          }
          await insertPublished(
            tx,
            actor,
            {
              ...s,
              id: merged.docId,
              name: r.file_name,
              ownerKind: r.owner_kind,
              ownerId: merged.link?.ownerId ?? r.owner_object_id,
              legacyRef:
                r.owner_kind === "bot_knowledge"
                  ? merged.docId
                  : (merged.link?.legacyRef ?? s.legacyRef),
            },
            p,
            r.owner_kind === "bot_knowledge" ? { ...s.grant, perm: "read" } : s.grant,
            f,
          );
        }
        const values = [a.org, id, state, merged?.docId];
        const updated = await tx.query<UploadRow>(
          "update a_doc_upload_sessions set status=$3,result_doc_id=$4,updated_at=clock_timestamp() where org=$1 and id=$2 and status='open' and expires_at>clock_timestamp() returning *",
          values,
        );
        requireDoc(updated.rows[0], "UPLOAD_EXPIRED", 409);
        requireDoc(
          (
            await tx.query(
              "update a_doc_upload_receipts set terminal_state=$3,resulting_doc_id=$4,updated_at=clock_timestamp() where org=$1 and upload_session_snapshot_id=$2 and terminal_state='open'",
              values,
            )
          ).rowCount,
        );
        await event(tx, a, id, merged ? "upload_completed" : "upload_aborted", merged?.docId);
        return { created: true, result: await status(tx, a, updated.rows[0]) };
      },
      merged?.docId,
    );
  }
}
// Keep chunk rows until physical deletion succeeds. A failed sweep is retryable.
export async function sweepUploads(
  pool: Pool,
  org: string,
  remove: (key: string) => Promise<void>,
  id?: string,
) {
  const chunks = await engineTx(pool, org, async (tx) => {
    const expired = await tx.query(
      `update a_doc_upload_sessions set status='expired',updated_at=clock_timestamp()
 where org=$1 and status='open' and expires_at<=clock_timestamp() and ($2::uuid is null or id=$2) returning *`,
      [org, id],
    );
    for (const r of expired.rows) {
      await tx.query(
        "update a_doc_upload_receipts set terminal_state='expired' where org=$1 and upload_session_snapshot_id=$2 and terminal_state='open'",
        [org, r.id],
      );
      await tx.query(
        `insert into a_doc_upload_events(org,event_id,upload_session_snapshot_id,upload_id,actor_user_id,actor_member_snapshot_id,actor_member_id,event_type) values($1,gen_random_uuid(),$2,$2,$3,$4,$4,'upload_expired')`,
        [org, r.id, r.uploader_user_id, r.uploader_member_id],
      );
    }
    await tx.query(
      `update a_doc_upload_receipts r set terminal_state='member_departed_incomplete',updated_at=clock_timestamp()
 where org=$1 and terminal_state='open' and not exists(select from a_doc_upload_sessions s where s.org=r.org and s.id=r.upload_session_snapshot_id)`,
      [org],
    );
    return (
      await tx.query<{ temp_storage_key: string }>(
        `select c.temp_storage_key from a_doc_upload_chunks c join a_doc_upload_sessions s on c.org=s.org and s.id=c.upload_id where s.org=$1 and s.status<>'open' and ($2::uuid is null or s.id=$2)`,
        [org, id],
      )
    ).rows;
  });
  for (const c of chunks) await remove(c.temp_storage_key);
  await engineTx(pool, org, async (tx) => {
    if (chunks.length)
      await tx.query(
        "delete from a_doc_upload_chunks where org=$1 and temp_storage_key=any($2::text[])",
        [org, chunks.map((c) => c.temp_storage_key)],
      );
    await tx.query(
      `update a_doc_upload_sessions s set file_name='[PURGED_EXPIRED]',purged_at=clock_timestamp() where org=$1 and purged_at is null and
 (status in ('expired','aborted') or exists(select from a_doc_assets a where a.org=s.org and a.id=s.result_doc_id and a.customer_expires_at<=clock_timestamp()))`,
      [org],
    );
    await tx.query(
      `update a_doc_upload_events e set detail_json='{"redacted":true}',redacted_expired_event=true from a_doc_upload_receipts r
 where e.org=$1 and not e.redacted_expired_event and r.org=e.org and r.upload_session_snapshot_id=e.upload_session_snapshot_id
 and (r.terminal_state in ('expired','aborted','rejected','member_departed_incomplete') or exists(select from a_doc_assets a where a.org=r.org and a.id=r.resulting_doc_id and a.customer_expires_at<=clock_timestamp()))`,
      [org],
    );
    await tx.query(
      `update a_doc_promotion_grants g set reason='[PURGED_EXPIRED]',purged_at=clock_timestamp() where org=$1 and purged_at is null and exists(select from a_doc_assets a where a.org=g.org and a.id in(g.source_doc_id,g.target_doc_id) and a.customer_expires_at<=clock_timestamp())`,
      [org],
    );
  });
}

type LinkRow = ReferenceRequest & {
  referenceId: string;
  docId: string;
  pinnedRevisionNo: number;
  createdMember: string | null;
};
const linkFields = `r.id as "referenceId", r.doc_id as "docId",r.pinned_revision_id as "pinnedRevisionId",v.revision_no as "pinnedRevisionNo",r.target_kind as "targetKind",r.target_id as "targetId",r.target_space_id as "targetSpaceId",r.relation_kind as "relationKind",r.business_version as "businessVersion",r.batch_no as "batchNo",r.created_member_id as "createdMember"`;
export type TargetAccess =
  | "read"
  | "manage"
  | "collaborate"
  | "deliver"
  | "edit"
  | "write"
  | "approved";
export type TargetAuthority = (a: DocActor, v: ReferenceRequest) => Promise<TargetAccess | null>;
export const targetPermission = {
  private_bookmark: "manage",
  file_space_folder: "manage",
  work_order_input: "collaborate",
  work_delivery_t32: "deliver",
  goal_evidence: "edit",
  milestone: "edit",
  workflow: "write",
  skill: "write",
  knowledge_source: "write",
  local_engineering: "write",
  enterprise_standard_version: "approved",
  ai_org_charter: "approved",
} as const;
function scopedTarget(v: ReferenceRequest): Fence {
  return v.targetKind === "file_space_folder"
    ? ["file_space", v.targetId]
    : ["ref_target", `${v.targetKind}:${v.targetId}`];
}
// Acquire the union before L1, including the target-specific fence, even on first bind.
export async function lockDomains(
  tx: DocTx,
  a: DocActor,
  id: string,
  extra: Fence[],
  ids: string[] = [],
) {
  await memberContext(tx, a);
  const s = (
    await tx.query<Scope>(
      "select space_id,source_group_id,source_project_id,source_file_space_id,customer_id from a_doc_assets where org=$1 and id=$2",
      [a.org, id],
    )
  ).rows[0];
  requireDoc(s);
  const all: Fence[] = [["role_subject", a.userId], ["user_all", a.userId], ...extra];
  if (s.space_id) all.push(["space", s.space_id]);
  if (s.source_group_id) all.push(["group", s.source_group_id]);
  if (s.source_project_id) all.push(["project", s.source_project_id]);
  if (s.source_file_space_id) all.push(["file_space", s.source_file_space_id]);
  if (s.customer_id) all.push(["customer", s.customer_id]);
  const water = new Map<string, string>();
  for (const [k, key] of all.sort((x, y) =>
    Buffer.compare(Buffer.from(x.join(":")), Buffer.from(y.join(":"))),
  )) {
    const name = `${k}:${key}`;
    if (water.has(name)) continue;
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
      `doc-fence:${a.org}:${name}`,
    ]);
    if (extra.some((t) => t[0] === k && t[1] === key))
      await tx.query(
        "insert into a_doc_revocation_fences(org,scope_kind,scope_key,reason,actor_id) values($1,$2,$3,'init',$4) on conflict do nothing",
        [a.org, k, key, a.userId],
      );
    const seq = (
      await tx.query(
        "select fence_seq from a_doc_revocation_fences where org=$1 and scope_kind=$2 and scope_key=$3 for share",
        [a.org, k, key],
      )
    ).rows[0]?.fence_seq;
    requireDoc(seq, "SOURCE_FENCE_STALE");
    water.set(name, seq);
  }
  for (const key of [id, ...ids].sort()) await docLock(tx, a.org, key);
  return water;
}
function visibleBinding(row: LinkRow) {
  const { createdMember: _m, targetSpaceId: _s, ...data } = row;
  return referenceBinding.parse({ ...data, grantsDocumentReadAccess: false });
}
function extraTargets(refs: ReferenceRequest[]) {
  return refs.flatMap((v): Fence[] =>
    v.targetSpaceId ? [["space", v.targetSpaceId], scopedTarget(v)] : [],
  );
}
async function linkRows(tx: DocTx, a: DocActor, id: string) {
  return (
    await tx.query<LinkRow>(
      `select ${linkFields} from a_doc_references r join a_doc_revisions v on r.org=v.org and r.doc_id=v.doc_id and r.pinned_revision_id=v.id where r.org=$1 and r.doc_id=$2 and r.removed_at is null and not r.redacted_expired_ref and v.purged_at is null and (r.target_kind<>'private_bookmark' or (r.created_by=$3 and r.created_member_id=$4 and r.target_space_id is null)) order by r.id`,
      [a.org, id, a.userId, a.memberId],
    )
  ).rows;
}
async function targetAccess(
  doc: Locked,
  v: ReferenceRequest,
  water: Map<string, string>,
  authority: TargetAuthority,
  bind = false,
) {
  const { tx, a } = doc;
  // P1 bookmarks used user ids. Only read them after linkRows verified both creator identities.
  if (v.targetKind === "private_bookmark")
    return v.targetId === a.memberId || (!bind && v.targetId === a.userId) ? "manage" : null;
  if (!v.targetSpaceId) return null;
  const [k, key] = scopedTarget(v);
  const current = water.get(`${k}:${key}`),
    space = water.get(`space:${v.targetSpaceId}`),
    user = water.get(`user_all:${a.userId}`);
  if (!current || !space || !user) return null;
  const access = await authority(a, v);
  if (!access) return null;
  if (
    !(
      await tx.query(
        `select 1 from public.spaces s join public.space_members m on s.id=m."spaceId" and m."organizationId"=s."organizationId" where s."organizationId"=$1 and s.id=$2 and m."userId"=$3 and s."pausedAt" is null and s."deletingAt" is null`,
        [a.org, v.targetSpaceId, a.userId],
      )
    ).rowCount
  )
    return null;
  const values = [
    a.org,
    a.memberId,
    a.userId,
    v.targetKind,
    v.targetId,
    v.targetSpaceId,
    k,
    key,
    user,
    space,
    current,
  ];
  if (bind && access === targetPermission[v.targetKind]) {
    const written = await tx.query(
      `insert into a_doc_ref_target_grants as g(id,org,member_id,subject_user_id,target_kind,target_id,target_space_id,target_scope_kind,target_scope_key,user_fence_seq,space_fence_seq,target_scope_fence_seq)
 values(gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
 on conflict(org,member_id,target_kind,target_id) do update set user_fence_seq=greatest(g.user_fence_seq,excluded.user_fence_seq),space_fence_seq=greatest(g.space_fence_seq,excluded.space_fence_seq),target_scope_fence_seq=greatest(g.target_scope_fence_seq,excluded.target_scope_fence_seq),revoked_at=null,updated_at=clock_timestamp() where g.target_space_id=excluded.target_space_id`,
      values,
    );
    requireDoc(written.rowCount);
  } else if (
    !(
      await tx.query(
        `select 1 from a_doc_ref_target_grants where org=$1 and member_id=$2 and subject_user_id=$3 and target_kind=$4 and target_id=$5 and target_space_id=$6 and target_scope_kind=$7 and target_scope_key=$8 and user_fence_seq>=$9 and space_fence_seq>=$10 and target_scope_fence_seq>=$11 and revoked_at is null`,
        values,
      )
    ).rowCount
  )
    return null;
  return access;
}
export function bindReference(
  pool: Pool,
  a: DocActor,
  id: string,
  v: ReferenceRequest,
  authority: TargetAuthority,
) {
  return engineTx(pool, a.org, async (tx) => {
    const water = await lockDomains(tx, a, id, extraTargets([v]));
    const doc = await lockDocument(tx, a, id);
    await authorize(doc);
    const rev = await readRevision(doc, v.pinnedRevisionId);
    requireDoc(
      (await targetAccess(doc, v, water, authority, true)) === targetPermission[v.targetKind],
      "REF_TARGET_DENIED",
    );
    const relation = (
      {
        private_bookmark: "bookmark",
        file_space_folder: "folder_entry",
        work_order_input: "input",
        work_delivery_t32: "delivery",
        goal_evidence: "evidence",
        milestone: "evidence",
      } as Record<string, string>
    )[v.targetKind];
    requireDoc(!relation || relation === v.relationKind, "INVALID_RELATION", 400);
    const rid = randomUUID();
    const inserted = await tx.query(
      `insert into a_doc_references(id,org,doc_id,pinned_revision_id,target_kind,target_id,target_space_id,business_version,batch_no,relation_kind,created_by,created_member_snapshot_id,created_member_id)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12) on conflict do nothing`,
      [
        rid,
        a.org,
        id,
        rev.id,
        v.targetKind,
        v.targetId,
        v.targetSpaceId,
        v.businessVersion,
        v.batchNo,
        v.relationKind,
        a.userId,
        a.memberId,
      ],
    );
    const row = (await linkRows(tx, a, id)).find(
      (r) =>
        r.pinnedRevisionId === rev.id &&
        r.targetKind === v.targetKind &&
        r.targetId === v.targetId &&
        r.targetSpaceId === (v.targetSpaceId ?? null) &&
        r.businessVersion === (v.businessVersion ?? null) &&
        r.batchNo === (v.batchNo ?? null) &&
        r.relationKind === v.relationKind,
    );
    requireDoc(row, "REFERENCE_CONFLICT", 409);
    if (inserted.rowCount) await audit(tx, a, id, "ref_linked", rev.id);
    return visibleBinding(row);
  });
}
export function scopedReferences(
  pool: Pool,
  a: DocActor,
  id: string,
  authority: TargetAuthority,
  remove?: string[] | "all",
) {
  return engineTx(pool, a.org, async (tx) => {
    await memberContext(tx, a);
    const water = await lockDomains(tx, a, id, extraTargets(await linkRows(tx, a, id)));
    const doc = await lockDocument(tx, a, id);
    await authorize(doc);
    const rows = await linkRows(tx, a, id);
    const visible = [],
      removed = [];
    for (const row of rows) {
      if (row.targetKind === "private_bookmark" && row.createdMember !== a.memberId) continue;
      const access = await targetAccess(doc, row, water, authority);
      if (!access) continue;
      const canRemove =
        row.createdMember === a.memberId &&
        access === targetPermission[row.targetKind] &&
        [
          "private_bookmark",
          "file_space_folder",
          "work_order_input",
          "knowledge_source",
          "local_engineering",
        ].includes(row.targetKind);
      visible.push({
        ...visibleBinding(row),
        canRemove,
        id: row.referenceId,
        label: row.targetId,
        kindLabel: row.targetKind,
        revisionNo: row.pinnedRevisionNo,
      });
      if (canRemove && (remove === "all" || remove?.includes(row.referenceId))) {
        await tx.query(
          "update a_doc_references set removed_by=$3,removed_at=clock_timestamp() where org=$1 and id=$2 and removed_at is null",
          [a.org, row.referenceId, a.userId],
        );
        removed.push(row.targetKind);
      }
    }
    if (!remove) return { references: visible };
    requireDoc(removed.length, "REF_TARGET_DENIED");
    const auditEventId = randomUUID();
    await tx.query(
      "insert into a_doc_audit_events(event_id,org,doc_id,actor_type,actor_id,actor_member_snapshot_id,actor_member_id,action) values($1,$2,$3,'human',$4,$5,$5,'ref_unlinked')",
      [auditEventId, a.org, id, a.userId, a.memberId],
    );
    return scopedDeleteResult.parse({
      ok: true,
      docId: id,
      removedScopes: removed,
      preservedReferencesCount: rows.length - removed.length,
      globalAssetDeleted: false,
      auditEventId,
    });
  });
}
export async function promotionSource(doc: Locked, revisionId: string) {
  const { asset, a } = doc;
  const grant = await authorize(doc);
  requireDoc(
    a.actorType === "human" &&
      asset.owner_kind === "public_bot_conversation" &&
      asset.created_by === a.userId &&
      asset.created_member_id === a.memberId &&
      grant.can_promote,
  );
  requireDoc(
    (
      await doc.tx.query(
        "select 1 from a_doc_assets where id=$1 and org=$2 and created_member_snapshot_id=$3",
        [asset.id, a.org, a.memberId],
      )
    ).rowCount,
  );
  return readRevision(doc, revisionId);
}
export async function consumePromotion(
  doc: Locked,
  p: Publication,
  revisionId: string,
  target: Registration,
  grant: Projection,
  f: Seqs,
  action: string,
  tokenHash: string,
  reason: string,
) {
  const { a, tx, asset } = doc;
  await promotionSource(doc, revisionId);
  const actor = { ...a, botId: null, conversationId: null };
  await insertPublished(tx, actor, target, p, grant, f);
  const result = await tx.query(
    `insert into a_doc_promotion_grants(id,org,source_doc_id,source_revision_id,target_namespace,target_space_id,target_owner_kind,target_owner_object_id,action,granted_by,granted_member_snapshot_id,granted_member_id,source_conversation_id,confirm_token_hash,reason,target_doc_id)
 values(gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$11,$12,$13,$14) on conflict do nothing`,
    [
      a.org,
      asset.id,
      revisionId,
      target.namespace,
      target.space_id,
      target.ownerKind,
      target.ownerId,
      action,
      a.userId,
      a.memberId,
      a.conversationId,
      tokenHash,
      reason,
      target.id,
    ],
  );
  requireDoc(result.rowCount, "CONFIRM_TOKEN_REUSED", 409);
  await audit(tx, a, asset.id, "promoted", revisionId);
  return { ok: true, docId: target.id, revisionId: p.id };
}
