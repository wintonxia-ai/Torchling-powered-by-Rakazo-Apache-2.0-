import { randomBytes, randomUUID } from "node:crypto";
import type {
  AclRevokedEvent,
  CollabEngine,
  CollabRoom,
  CollabWriteGuard,
  RoomBinding,
} from "@rakazo/contracts/doc-engine";
import type { Pool } from "pg";
import type { Asset, DocTx, Locked, TicketRow } from "./asset-store.js";
import { authorize, docLock, engineTx, lockDocument, rank, requireDoc } from "./asset-store.js";

export const sheetLimit = 20 * 1024 * 1024;
export function largeSheet(asset: Pick<Asset, "ext" | "size_bytes">) {
  return asset.ext === "xlsx" && Number(asset.size_bytes) > sheetLimit;
}

// Current policy is sampled again at commit, including tickets predating a breaker trip.
const brakes = new Map<string, (asset: Asset, existing: boolean) => boolean>();
export function installWriteBrake(
  org: string,
  brake: (asset: Asset, existing: boolean) => boolean,
) {
  requireDoc(!brakes.has(org), "DUPLICATE_WRITE_BRAKE", 503);
  brakes.set(org, brake);
  return () => brakes.delete(org);
}
export function previewOnly(asset: Asset, existing = false) {
  return largeSheet(asset) || brakes.get(asset.org)?.(asset, existing) === true;
}
export async function hasCollabSchema(tx: DocTx) {
  const row = (
    await tx.query(
      "select to_regclass('torchling_governance.a_doc_collab_rooms') is not null as ready",
    )
  ).rows[0];
  return !!row?.ready;
}
type LiveRoom = {
  room_id: string;
  engine: CollabEngine;
  phase: "active" | "draining";
  base_revision_id: string;
  base_etag: string;
  global_epoch: string;
  expires_at: Date;
  state_seq: string;
};
const roomLock = async ({ tx, a, asset }: Locked) =>
  (
    await tx.query<LiveRoom>(
      `select room_id,engine,phase,base_revision_id,base_etag,global_epoch,expires_at,state_seq from a_doc_collab_rooms
  where org=$1 and doc_id=$2 and phase in ('active','draining') for update`,
      [a.org, asset.id],
    )
  ).rows[0];

export async function sealRooms(
  tx: DocTx,
  org: string,
  docId: string,
  phase: "closed" | "revoked" = "revoked",
) {
  if (!(await hasCollabSchema(tx))) return [];
  const p = [org, docId];
  const sealed = await tx.query<{ room_id: string; engine: CollabEngine }>(
    `update a_doc_collab_rooms set phase=$3,updated_at=clock_timestamp()
 where org=$1 and doc_id=$2 and phase in ('active','draining') returning room_id,engine`,
    [...p, phase],
  );
  await tx.query(
    `update a_doc_collab_members set revoked_at=clock_timestamp() where org=$1 and doc_id=$2 and revoked_at is null`,
    p,
  );
  return sealed.rows.map(({ room_id, engine }) => ({ org, docId, roomId: room_id, engine }));
}

export type YSeed = { update: Buffer; vector: Buffer };
export async function joinRoom(
  d: Locked,
  t: TicketRow,
  engine: CollabEngine,
  seed?: YSeed,
  officeIds?: (roomId: string) => { key: string; participant: string },
): Promise<RoomBinding> {
  const { asset, tx, a } = d;
  const p = [a.org, asset.id];
  requireDoc(
    a.actorType === "human" &&
      d.tickets.some((v) => v.id === t.id) &&
      t.channel_kind === "api_bearer" &&
      t.user_id === a.userId &&
      t.member_id === a.memberId &&
      t.session_id === a.sessionId &&
      asset.current_revision_id === t.bound_revision_id &&
      asset.current_etag === t.bound_etag &&
      Number(t.bound_global_epoch) === d.global &&
      Number(t.bound_user_epoch) === d.personal &&
      !previewOnly(asset),
  );
  const now = Date.now();
  const expiresAt = new Date(
    Math.min(
      now + 240000,
      t.expires_at.getTime() - 1000,
      asset.customer_expires_at?.getTime() ?? Infinity,
    ),
  );
  requireDoc(expiresAt.getTime() > now + 5000, "RENEW_TICKET", 409);
  let room = await roomLock(d);
  if (room && room.expires_at.getTime() <= now) {
    await sealRooms(tx, a.org, asset.id);
    room = undefined;
  }
  const roomId = room?.room_id ?? randomUUID();
  const ids = engine === "office" ? officeIds?.(roomId) : undefined;
  if (room) {
    requireDoc(
      room.phase === "active" &&
        room.engine === engine &&
        room.base_revision_id === t.bound_revision_id &&
        room.base_etag === t.bound_etag &&
        Number(room.global_epoch) === d.global,
      "COLLAB_CONFLICT",
      409,
    );
    await tx.query(
      "update a_doc_collab_rooms set expires_at=greatest(expires_at,$4), updated_at=clock_timestamp() where org=$1 and doc_id=$2 and room_id=$3",
      [...p, roomId, expiresAt],
    );
  } else {
    // Only the already-authorized head can seed a new generation. Preserve unpublished state.
    const saved =
      engine === "yjs"
        ? (
            await tx.query<YSeed>(
              `select y_update as update,y_vector as vector from a_doc_collab_rooms where org=$1 and doc_id=$2
     and base_revision_id=$3 and base_etag=$4 and engine='yjs' order by created_at desc limit 1`,
              [...p, t.bound_revision_id, t.bound_etag],
            )
          ).rows[0]
        : undefined;
    const y = engine === "yjs" ? (saved ?? seed) : undefined;
    requireDoc(
      engine === "office" || (y?.update.length && y.vector.length),
      "NO_VALID_Y_STATE",
      409,
    );
    await tx.query(
      `insert into a_doc_collab_rooms(org,doc_id,room_id,engine,phase,base_revision_id,base_etag,global_epoch,y_update,y_vector,office_key,expires_at)
     values($1,$2,$3,$4,'active',$5,$6,$7,$8,$9,$10,$11)`,
      [
        ...p,
        roomId,
        engine,
        t.bound_revision_id,
        t.bound_etag,
        d.global,
        y?.update,
        y?.vector,
        engine === "office" ? (ids?.key ?? randomBytes(32).toString("base64url")) : null,
        expiresAt,
      ],
    );
  }
  await tx.query(
    `insert into a_doc_collab_members(org,doc_id,room_id,ticket_id,participant_id,user_epoch,permission,expires_at)
 values($1,$2,$3,$4,$5,$6,$7,$8) on conflict (org,doc_id,room_id,ticket_id) do nothing`,
    [
      ...p,
      roomId,
      t.id,
      ids?.participant ?? randomBytes(24).toString("base64url"),
      d.personal,
      t.derived_perm,
      expiresAt,
    ],
  );
  const member = (
    await tx.query<{ expires_at: Date }>(
      "select expires_at from a_doc_collab_members where org=$1 and doc_id=$2 and room_id=$3 and ticket_id=$4 and revoked_at is null and expires_at>clock_timestamp()",
      [...p, roomId, t.id],
    )
  ).rows[0];
  requireDoc(member);
  return {
    org: a.org,
    docId: asset.id,
    roomId,
    ticketId: t.id,
    userId: a.userId,
    memberId: a.memberId,
    sessionId: a.sessionId,
    ...(a.botId ? { botId: a.botId } : {}),
    ...(a.conversationId ? { conversationId: a.conversationId } : {}),
    baseRevisionId: t.bound_revision_id,
    baseEtag: t.bound_etag,
    globalEpoch: d.global,
    userEpoch: d.personal,
    derivedPerm: t.derived_perm,
    expiresAt: member.expires_at.toISOString(),
  };
}

export async function checkRoomBinding(
  d: Locked,
  engine: CollabEngine,
  b: RoomBinding,
  edit = false,
) {
  const { a, asset } = d;
  const t = d.tickets.find((ticket) => ticket.id === b.ticketId);
  requireDoc(
    t &&
      t.channel_kind === "api_bearer" &&
      t.org === b.org &&
      t.doc_id === b.docId &&
      a.actorType === "human" &&
      a.org === b.org &&
      asset.id === b.docId &&
      a.userId === b.userId &&
      a.memberId === b.memberId &&
      a.sessionId === b.sessionId &&
      t.user_id === b.userId &&
      t.member_id === b.memberId &&
      t.session_id === b.sessionId &&
      (a.botId ?? null) === (b.botId ?? null) &&
      (a.conversationId ?? null) === (b.conversationId ?? null) &&
      t.bot_id === (b.botId ?? null) &&
      t.conversation_id === (b.conversationId ?? null) &&
      b.derivedPerm === t.derived_perm &&
      (!edit || b.derivedPerm === "edit") &&
      Number(t.bound_global_epoch) === b.globalEpoch &&
      Number(t.bound_user_epoch) === b.userEpoch &&
      d.global === b.globalEpoch &&
      d.personal === b.userEpoch &&
      Date.parse(b.expiresAt) < t.expires_at.getTime() &&
      Date.parse(b.expiresAt) > Date.now(),
  );
  const grant = await authorize(d, b.derivedPerm);
  requireDoc(rank[grant.effective_perm] >= rank[b.derivedPerm]);
  const room = await roomLock(d);
  requireDoc(
    room &&
      room.room_id === b.roomId &&
      room.engine === engine &&
      Number(room.global_epoch) === b.globalEpoch &&
      room.expires_at.getTime() >= Date.parse(b.expiresAt) &&
      (edit || room.phase === "active") &&
      room.base_revision_id === b.baseRevisionId &&
      room.base_etag === b.baseEtag &&
      t.bound_revision_id === b.baseRevisionId &&
      t.bound_etag === b.baseEtag &&
      asset.current_revision_id === b.baseRevisionId &&
      asset.current_etag === b.baseEtag &&
      !previewOnly(asset, true),
    "COLLAB_CONFLICT",
    409,
  );
  requireDoc(
    (
      await d.tx.query(
        `select 1 from a_doc_collab_members where org=$1 and doc_id=$2 and room_id=$3 and ticket_id=$4
  and permission=$5 and user_epoch=$6 and expires_at=$7 and revoked_at is null and expires_at>clock_timestamp() for update`,
        [b.org, b.docId, b.roomId, b.ticketId, b.derivedPerm, b.userEpoch, b.expiresAt],
      )
    ).rowCount,
  );
  return room;
}

export const collabWriteGuard: CollabWriteGuard<Locked> = {
  async assertCanWrite(d, write) {
    if (write.binding) {
      await checkRoomBinding(d, write.channel, write.binding, true);
      return;
    }
    requireDoc(!previewOnly(d.asset), "COLLAB_READ_ONLY", 409);
    const ready = await hasCollabSchema(d.tx);
    requireDoc(ready || !brakes.has(d.a.org), "COLLAB_UNAVAILABLE", 503);
    if (ready) requireDoc(!(await roomLock(d)), "COLLAB_EXCLUSIVE", 409);
  },
};

export function withRoom<T>(
  pool: Pool,
  engine: CollabEngine,
  b: RoomBinding,
  edit: boolean,
  work: (doc: Locked, room: LiveRoom) => Promise<T>,
) {
  return engineTx(pool, b.org, async (tx) => {
    const doc = await lockDocument(tx, { ...b, actorType: "human" }, b.docId);
    const room = await checkRoomBinding(doc, engine, b, edit);
    return work(doc, room);
  });
}

export async function purgeRooms(tx: DocTx, org: string, docId: string) {
  if (!(await hasCollabSchema(tx))) return;
  await sealRooms(tx, org, docId);
  const p = [org, docId];
  await tx.query(
    "delete from a_doc_office_receipts where org=$1 and doc_id=$2 and kind='candidate'",
    p,
  );
  await tx.query("delete from a_doc_office_receipts where org=$1 and doc_id=$2", p);
  await tx.query("delete from a_doc_collab_members where org=$1 and doc_id=$2", p);
  await tx.query("delete from a_doc_collab_rooms where org=$1 and doc_id=$2", p);
}

export async function roomState(tx: DocTx, room: CollabRoom) {
  const row = (
    await tx.query<{ y_update: Buffer; y_vector: Buffer; state_seq: string }>(
      `select y_update,y_vector,state_seq from a_doc_collab_rooms
 where org=$1 and doc_id=$2 and room_id=$3 and engine='yjs' and phase='active'`,
      [room.org, room.docId, room.roomId],
    )
  ).rows[0];
  requireDoc(row);
  return { update: row.y_update, vector: row.y_vector, seq: Number(row.state_seq) };
}

// Projection sync usually sealed the room already. Direct engine notices use the same fence,
// scoped to this generation so a delayed notification cannot close a replacement room.
export async function retireCollabBinding(
  pool: Pool,
  room: CollabRoom,
  event: AclRevokedEvent & { targetUserId?: string },
) {
  requireDoc(room.docId === event.docId);
  await engineTx(pool, room.org, async (tx) => {
    await docLock(tx, room.org, room.docId);
    const p = [room.org, room.docId, room.roomId];
    const row = (
      await tx.query(
        "select global_epoch from a_doc_collab_rooms where org=$1 and doc_id=$2 and room_id=$3 and phase in ('active','draining') for update",
        p,
      )
    ).rows[0];
    if (!row) return;
    const personal =
      event.kind !== "refresh" &&
      event.targetUserId &&
      event.newUserAclEpoch != null &&
      Number(row.global_epoch) === event.newGlobalAclEpoch;
    if (!personal)
      await tx.query(
        "update a_doc_collab_rooms set phase='revoked',updated_at=clock_timestamp() where org=$1 and doc_id=$2 and room_id=$3",
        p,
      );
    await tx.query(
      `update a_doc_collab_members m set revoked_at=clock_timestamp()
      where m.org=$1 and m.doc_id=$2 and m.room_id=$3 and m.revoked_at is null
      and ($4::text is null or exists(select 1 from a_doc_open_tickets t where t.org=m.org and t.doc_id=m.doc_id and t.id=m.ticket_id and t.user_id=$4))`,
      [...p, personal ? event.targetUserId : null],
    );
  });
}
