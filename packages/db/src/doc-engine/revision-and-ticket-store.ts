import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { cadExtension } from "@rakazo/contracts/cad-preview";
import type {
  CollabEngine,
  DocumentPermission,
  DocumentNamespace as Namespace,
  RoomBinding,
} from "@rakazo/contracts/doc-engine";
import { documentOpenTicket, scopeToken } from "@rakazo/contracts/doc-engine";
import type { Pool } from "pg";
import type { DocActor, DocTx, Locked, Projection, Scope, TicketRow } from "./asset-store.js";
import {
  audit,
  authorize,
  DocError,
  docLock,
  engineTx,
  fenceSource,
  lockDocument,
  lockFences,
  memberContext,
  rank,
  requireDoc,
  verifySpace,
  writeGrant,
} from "./asset-store.js";
import { collabWriteGuard, previewOnly, sealRooms } from "./collab-room-store.js";
export type Publication = {
  id: string;
  backend: "local_managed" | "s3_compatible" | "legacy_pg_bytea";
  key: string;
  sha256: string;
  size: number;
  mime: string;
};
export type Registration = Scope & {
  id: string;
  name: string;
  namespace: Namespace;
  ownerKind: string;
  ownerId: string;
  sourceKind: string;
  legacyRef?: string;
  customerExpiresAt?: Date;
};
export type Revision = {
  id: string;
  revision_no: number;
  etag: string;
  created_at: Date;
  size_bytes: string;
  content_sha256: string;
  actor_type: string;
  actor_id: string;
  storage_backend: Publication["backend"];
  storage_key: string;
  outline_json: unknown;
};
export function revisionInfo(r: Revision) {
  return {
    revisionId: r.id,
    revisionNo: r.revision_no,
    etag: r.etag,
    createdAt: r.created_at.toISOString(),
  };
}
export async function readRevision(d: Locked, id = d.asset.current_revision_id) {
  const r = (
    await d.tx.query<Revision>(
      "select * from a_doc_revisions where org=$1 and doc_id=$2 and id=$3 and purged_at is null",
      [d.a.org, d.asset.id, id],
    )
  ).rows[0];
  requireDoc(r);
  return r;
}
async function insertRevision(
  tx: DocTx,
  a: DocActor,
  id: string,
  p: Publication,
  n: number,
  parent: string | null,
  summary: string,
) {
  const etag = `rev-${n}-${p.sha256.slice(0, 24)}`;
  const result = await tx.query<Revision>(
    `insert into a_doc_revisions(id,org,doc_id,revision_no,parent_revision_id,etag,storage_backend,storage_key,content_sha256,size_bytes,actor_type,actor_id,actor_member_snapshot_id,actor_member_id,actor_bot_id,change_summary,work_id,attempt_id)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13,$14,$15,$16,$17) returning *`,
    [
      p.id,
      a.org,
      id,
      n,
      parent,
      etag,
      p.backend,
      p.key,
      p.sha256,
      p.size,
      a.actorType,
      a.actorType === "bot" ? a.botId : a.userId,
      a.memberId,
      a.botId,
      summary,
      a.workId,
      a.attemptId,
    ],
  );
  const row = result.rows[0];
  requireDoc(row);
  return revisionInfo(row);
}
export function registerAsset(
  pool: Pool,
  a: DocActor,
  s: Registration,
  p: Publication,
  source: (tx: DocTx) => Promise<Projection>,
) {
  return engineTx(pool, a.org, async (tx) => {
    await memberContext(tx, a);
    const f = await lockFences(tx, a, s, true);
    await verifySpace(tx, a, s);
    requireDoc(
      !!s.customer_id === !!s.customerExpiresAt &&
        (!s.customerExpiresAt || s.customerExpiresAt.getTime() > Date.now()),
    );
    const g = await source(tx);
    await docLock(tx, a.org, s.id);
    await tx.query(
      `insert into a_doc_assets(id,org,namespace,space_id,source_project_id,source_group_id,source_file_space_id,customer_id,owner_kind,owner_object_id,conversation_id,bot_id,source_kind,legacy_ref,quota_counted,file_name,ext,detected_mime,size_bytes,sha256,current_revision_id,current_etag,customer_expires_at,created_by,created_member_snapshot_id,created_member_id)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$25)`,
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
        p.backend !== "legacy_pg_bytea",
        s.name,
        s.name.split(".").pop()?.toLowerCase(),
        p.mime,
        p.size,
        p.sha256,
        p.id,
        `rev-1-${p.sha256.slice(0, 24)}`,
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
    const rev = await insertRevision(tx, a, s.id, p, 1, null, "");
    await audit(tx, a, s.id, "uploaded", p.id);
    return { docId: s.id, ...rev };
  });
}
export async function advanceEpochs(
  d: Locked,
  kind: "downgrade_readonly" | "downgrade_comment" | "revoke_read",
) {
  const { tx, a, asset } = d;
  const changed = await tx.query<{ subject_user_id: string; revocation_epoch: string }>(
    `insert into a_doc_acl_epochs as old(org,doc_id,subject_user_id,last_event_kind,updated_by,revocation_epoch)
 values($1,$2,'*',$4,$3,2),($1,$2,$3,$4,$3,2) on conflict(org,doc_id,subject_user_id) do update set revocation_epoch=old.revocation_epoch+1,last_event_kind=$4,updated_at=clock_timestamp(),updated_by=$3 returning subject_user_id,revocation_epoch`,
    [a.org, asset.id, a.userId, kind],
  );
  await tx.query(
    "update a_doc_open_tickets set revoked_at=clock_timestamp(),revoke_reason=$3 where org=$1 and doc_id=$2 and revoked_at is null",
    [a.org, asset.id, kind],
  );
  const rooms = await sealRooms(tx, a.org, asset.id);
  await tx.query("select pg_notify('doc_fence_changed','')");
  await audit(tx, a, asset.id, kind === "revoke_read" ? "access_revoked" : "perm_downgraded");
  return {
    rooms,
    globalAclEpoch: Number(changed.rows.find((r) => r.subject_user_id === "*")?.revocation_epoch),
    userAclEpoch: Number(
      changed.rows.find((r) => r.subject_user_id === a.userId)?.revocation_epoch,
    ),
  };
}
export type TicketProof =
  | { org: string; token: string }
  | { org: string; ticketId: string; shaPrefix: string };
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export async function withTicket<T>(
  pool: Pool,
  proof: TicketProof,
  id: string | undefined,
  need: DocumentPermission,
  work: (d: Locked, t: TicketRow, r: Revision) => Promise<T>,
) {
  return engineTx(pool, proof.org, async (tx) => {
    const api = "token" in proof;
    if (api) requireDoc(scopeToken.safeParse(proof.token).success);
    const t = (
      await tx.query<TicketRow>(
        "select * from a_doc_open_tickets where org=$1 and " +
          (api
            ? "token_hash=$2 and channel_kind='api_bearer'"
            : "id=$2 and channel_kind='media_stream'") +
          " and revoked_at is null and expires_at>clock_timestamp()",
        [proof.org, api ? digest(proof.token) : proof.ticketId],
      )
    ).rows[0];
    requireDoc(t && (!id || id === t.doc_id) && rank[t.derived_perm] >= rank[need]);
    const a: DocActor = {
      org: t.org,
      userId: t.user_id,
      memberId: t.member_id,
      sessionId: t.session_id,
      botId: t.bot_id,
      conversationId: t.conversation_id,
      actorType: "human",
    };
    const d = await lockDocument(tx, a, t.doc_id);
    if (cadExtension.safeParse(d.asset.ext).success)
      requireDoc(need === "read" && t.derived_perm === "read", "READ_ONLY_FORMAT", 403);
    const grant = await authorize(d, need);
    requireDoc(
      d.tickets.some((row) => row.id === t.id) &&
        Number(t.bound_user_epoch) === d.personal &&
        Number(t.bound_global_epoch) === d.global &&
        rank[grant.effective_perm] >= rank[t.derived_perm],
    );
    const r = await readRevision(d, t.bound_revision_id);
    requireDoc(
      r.etag === t.bound_etag && (api || r.content_sha256.slice(0, 24) === proof.shaPrefix),
    );
    return work(d, t, r);
  });
}
export type MediaConfig = { origin: string; mainOrigin: string; secret: string };
export function mediaOrigin(c: MediaConfig) {
  const origin = new URL(c.origin);
  requireDoc(
    c.secret.length >= 32 &&
      origin.hostname !== new URL(c.mainOrigin).hostname &&
      origin.origin === c.origin &&
      (origin.protocol === "https:" ||
        (origin.hostname === "doc-stream.localhost" && origin.protocol === "http:")),
    "INVALID_STREAM_ORIGIN",
    503,
  );
  return origin.origin;
}
const mac = (secret: string, value: string) =>
  createHmac("sha256", secret).update(value).digest("base64url");
export function verifyStream(token: string, config: MediaConfig): TicketProof {
  mediaOrigin(config);
  const [version, data, signature, ...tail] = token.split(".");
  requireDoc(
    version === "v1" &&
      data &&
      data.length < 1024 &&
      signature &&
      /^[A-Za-z0-9_-]{43}$/.test(signature) &&
      !tail.length &&
      timingSafeEqual(Buffer.from(signature), Buffer.from(mac(config.secret, `v1.${data}`))),
  );
  const { o, t, s, e } = JSON.parse(Buffer.from(data, "base64url").toString());
  const now = Math.floor(Date.now() / 1000);
  requireDoc(
    typeof o === "string" &&
      typeof t === "string" &&
      typeof s === "string" &&
      Number.isSafeInteger(e) &&
      e > now &&
      e <= now + 300,
  );
  return { org: o, ticketId: t, shaPrefix: s };
}
async function ticket(d: Locked, r: Revision, perm: DocumentPermission, media: boolean) {
  const { a, tx, asset } = d;
  const token = randomBytes(32).toString("base64url"),
    id = randomUUID();
  const result = await tx.query<{ expires_at: Date }>(
    `insert into a_doc_open_tickets(id,org,doc_id,user_id,member_id,session_id,bot_id,conversation_id,token_hash,channel_kind,derived_perm,bound_revision_id,bound_etag,bound_global_epoch,bound_user_epoch,issued_at,expires_at)
 select $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,ts,ts+$16::interval from (select clock_timestamp() ts) x returning expires_at`,
    [
      id,
      a.org,
      asset.id,
      a.userId,
      a.memberId,
      a.sessionId,
      a.botId,
      a.conversationId,
      digest(token),
      media ? "media_stream" : "api_bearer",
      perm,
      r.id,
      r.etag,
      d.global,
      d.personal,
      media ? "5 minutes" : "15 minutes",
    ],
  );
  const expires = result.rows[0]?.expires_at;
  requireDoc(expires);
  return { id, token, expires };
}
export function ticketPermission(
  asset: Locked["asset"],
  pinned: boolean,
  grant: DocumentPermission,
  mode?: DocumentPermission,
): DocumentPermission {
  if (pinned || cadExtension.safeParse(asset.ext).success || previewOnly(asset)) return "read";
  return mode && rank[mode] < rank[grant] ? mode : grant;
}
export function openTicket(
  pool: Pool,
  a: DocActor,
  id: string,
  revisionId?: string,
  media?: MediaConfig,
  mode?: DocumentPermission,
) {
  return engineTx(pool, a.org, async (tx) => {
    requireDoc(a.actorType === "human", "HUMAN_ONLY_ACTION");
    const d = await lockDocument(tx, a, id);
    const g = await authorize(d);
    const r = await readRevision(d, revisionId);
    const asset = d.asset,
      pinned = r.id !== asset.current_revision_id;
    const perm = ticketPermission(asset, pinned, g.effective_perm, mode);
    const api = await ticket(d, r, perm, false);
    let mediaStreamUrl: string | undefined;
    if (media && /^(audio|video)\//.test(asset.detected_mime)) {
      const m = await ticket(d, r, "read", true);
      const payload =
        "v1." +
        Buffer.from(
          JSON.stringify({
            o: a.org,
            t: m.id,
            s: r.content_sha256.slice(0, 24),
            e: Math.floor(m.expires.getTime() / 1000),
          }),
        ).toString("base64url");
      mediaStreamUrl = `${mediaOrigin(media)}/doc-stream/${payload}.${mac(media.secret, payload)}`;
    }
    await audit(tx, a, id, "opened", r.id);
    const base = `/api/v1/torchling/doc-stream/${id}`;
    const topic = ["doc.acl", a.org, id, a.userId, a.sessionId].join(":");
    return documentOpenTicket.parse({
      ticketId: api.id,
      docId: id,
      revisionId: r.id,
      revisionNo: r.revision_no,
      etag: r.etag,
      fileName: asset.file_name,
      ext: asset.ext,
      detectedMime: asset.detected_mime,
      sizeBytes: Number(r.size_bytes),
      namespace: asset.namespace,
      sourceLabel: asset.owner_kind,
      isPinnedHistoricalRevision: pinned,
      derivedPerm: perm,
      canDownload: g.can_download,
      canShare: g.can_share,
      canDelete: !pinned && g.can_delete,
      canPromote: !pinned && g.can_promote,
      canConvertNative: false,
      canAiPropose: perm !== "read",
      scopeToken: api.token,
      globalAclEpoch: d.global,
      userAclEpoch: d.personal,
      expiresAt: api.expires.toISOString(),
      contentUrl: `${base}/content?rev=${r.id}`,
      ...(mediaStreamUrl ? { mediaStreamUrl } : {}),
      ...(perm === "edit" ? { saveUrl: `${base}/revisions` } : {}),
      annotationsUrl: `${base}/annotations`,
      wsRevokeChannel: { topic, subscriptionToken: mac(digest(api.token), topic) },
      wopiEligible: false,
    });
  });
}
export type Base = { baseRevisionId: string; baseEtag: string };
export async function checkBase(d: Locked, base: Base) {
  const { asset } = d;
  if (asset.current_revision_id === base.baseRevisionId && asset.current_etag === base.baseEtag)
    return;
  const old = await readRevision(d, base.baseRevisionId),
    head = await readRevision(d);
  throw new DocError("DOC_REVISION_CONFLICT", 409, {
    ok: false,
    code: "DOC_REVISION_CONFLICT",
    docId: asset.id,
    message: "文档已更新，请核对差异后再提交。",
    baseRevision: revisionInfo(old),
    currentRevision: {
      ...revisionInfo(head),
      actorType: head.actor_type,
      actorName: head.actor_id,
    },
    threeWayDiff: [],
    nextActions: ["reload_current", "merge_and_resubmit", "discard_local"],
  });
}
export async function commitRevision(
  d: Locked,
  base: Base,
  p: Publication,
  action: "saved" | "restored" | "ai_patch_accepted" | "ai_patch_applied",
  summary = "",
  decide?: (tx: DocTx) => Promise<void>,
  writer?: { channel: CollabEngine; binding: RoomBinding } | { channel: "wopi" | "range" },
) {
  const { tx, a, asset } = d;
  requireDoc(!cadExtension.safeParse(asset.ext).success, "READ_ONLY_FORMAT", 403);
  await authorize(d, "edit");
  await collabWriteGuard.assertCanWrite(
    d,
    writer && "binding" in writer
      ? writer
      : {
          channel:
            writer?.channel ??
            (action === "restored" ? "restore" : action === "saved" ? "save" : "ai_apply"),
          baseRevisionId: base.baseRevisionId,
          baseEtag: base.baseEtag,
        },
  );
  await checkBase(d, base);
  requireDoc(
    p.mime === asset.detected_mime && p.backend !== "legacy_pg_bytea",
    "MAGIC_MISMATCH",
    415,
  );
  requireDoc(!a.recalled?.(), "MESSAGE_RECALLED", 409);
  const rev = await insertRevision(
    tx,
    a,
    asset.id,
    p,
    asset.current_revision_no + 1,
    asset.current_revision_id,
    summary,
  );
  const result = await tx.query(
    `update a_doc_assets set current_revision_id=$3,current_revision_no=$4,current_etag=$5,sha256=$6,size_bytes=$7,quota_counted=true,updated_at=clock_timestamp() where org=$1 and id=$2 and (customer_expires_at is null or customer_expires_at>clock_timestamp())`,
    [a.org, asset.id, p.id, rev.revisionNo, rev.etag, p.sha256, p.size],
  );
  requireDoc(result.rowCount);
  if (writer && "binding" in writer) {
    const moved = await tx.query(
      `update a_doc_collab_rooms set base_revision_id=$4,base_etag=$5,updated_at=clock_timestamp() where org=$1 and doc_id=$2 and room_id=$3 and base_revision_id=$6 and base_etag=$7`,
      [a.org, asset.id, writer.binding.roomId, p.id, rev.etag, base.baseRevisionId, base.baseEtag],
    );
    requireDoc(moved.rowCount, "COLLAB_CONFLICT", 409);
    await sealRooms(tx, a.org, asset.id, "closed");
    await tx.query(
      "update a_doc_open_tickets set revoked_at=clock_timestamp(),revoke_reason='collab_checkpoint' where org=$1 and doc_id=$2 and revoked_at is null",
      [a.org, asset.id],
    );
    await tx.query("select pg_notify('doc_fence_changed','')");
  }
  await decide?.(tx);
  await audit(tx, a, asset.id, action, p.id);
  requireDoc(!a.recalled?.(), "MESSAGE_RECALLED", 409);
  return { ok: true, docId: asset.id, ...rev };
}

/** Called only after the public catalog's live publisher/editor check. */
export async function removeBotDocument(pool: Pool, a: DocActor, bot: string, id: string) {
  requireDoc(a.actorType === "human" && a.botId === bot && !a.conversationId);
  return engineTx(pool, a.org, async (tx) => {
    await memberContext(tx, a);
    await verifySpace(tx, a, {});
    const args = [a.org, id, bot];
    const where =
      "org=$1 and id=$2 and bot_id=$3 and source_kind='public_bot_file' and owner_kind='bot_knowledge' and owner_object_id=$3 and conversation_id is null and deleted_at is null";
    if (!(await tx.query(`select 1 from a_doc_assets where ${where}`, args)).rowCount) return false;
    await fenceSource(
      tx,
      a.org,
      [["ref_target", `knowledge_source:${id}`]],
      a.userId,
      "public_file_removed",
    );
    await docLock(tx, a.org, id);
    requireDoc(
      (await tx.query(`select id from a_doc_assets where ${where} for update`, args)).rowCount,
    );
    const params = [a.org, id];
    requireDoc(
      !(
        await tx.query(
          "select 1 from a_doc_references where org=$1 and doc_id=$2 and removed_at is null",
          params,
        )
      ).rowCount,
      "DOCUMENT_REFERENCED",
      409,
    );
    await tx.query(
      "select id from a_doc_access_grants where org=$1 and doc_id=$2 order by id for update",
      params,
    );
    await tx.query(
      "select subject_user_id from a_doc_acl_epochs where org=$1 and doc_id=$2 order by subject_user_id for update",
      params,
    );
    await tx.query(
      "select id from a_doc_open_tickets where org=$1 and doc_id=$2 order by id for update",
      params,
    );
    await tx.query(
      "update a_doc_access_grants set revoked_at=clock_timestamp(),revoke_reason='deleted' where org=$1 and doc_id=$2 and revoked_at is null",
      params,
    );
    await tx.query(
      "update a_doc_acl_epochs set revocation_epoch=revocation_epoch+1,last_event_kind='deleted',updated_by=$3 where org=$1 and doc_id=$2",
      [...params, a.userId],
    );
    await tx.query(
      "update a_doc_open_tickets set revoked_at=clock_timestamp(),revoke_reason='deleted' where org=$1 and doc_id=$2 and revoked_at is null",
      params,
    );
    await tx.query(
      "update a_doc_assets set deleted_at=clock_timestamp(),deleted_by=$3 where org=$1 and id=$2",
      [...params, a.userId],
    );
    await sealRooms(tx, a.org, id);
    await tx.query("select pg_notify('doc_fence_changed','')");
    await audit(tx, a, id, "soft_deleted");
    return true;
  });
}
