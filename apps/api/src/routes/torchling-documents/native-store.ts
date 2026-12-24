import { publish } from "@rakazo/adapters/doc-engine";
import type { CollabRoom, RoomBinding } from "@rakazo/contracts/doc-engine";
import { documentNamespace } from "@rakazo/contracts/doc-engine";
import type { DocTx, Locked, Publication } from "@rakazo/db/doc-engine";
import {
  casYState,
  checkRoomBinding,
  collabWriteGuard,
  commitRevision,
  docLock,
  engineTx,
  loadYState,
  lockDocument,
  readRevision,
  requireDoc,
  withRoom,
} from "@rakazo/db/doc-engine";
import type { Docs } from "./acl-and-tickets.js";
import type { NativeStore } from "./native-collab.js";
import { createNativePort } from "./native-collab.js";
import { readBytes } from "./revisions-and-stream.js";

type Lock = { tx: DocTx; room: CollabRoom; doc?: Locked };
const args = (r: CollabRoom) => [r.org, r.docId, r.roomId];
function document(lock: Lock) {
  requireDoc(lock.doc);
  return lock.doc;
}

export function nativePort(d: Docs, disconnect: NativeStore<Lock, Publication>["disconnect"]) {
  const store: NativeStore<Lock, Publication> = {
    lock(room, work) {
      requireDoc(room.org === d.org);
      return engineTx(d.pool, d.org, async (tx) => {
        if ("ticketId" in room) {
          const doc = await lockDocument(
            tx,
            { ...(room as RoomBinding), actorType: "human" },
            room.docId,
          );
          return work({ tx, doc, room });
        }
        // A revocation may arrive after all tickets have been invalidated.
        await docLock(tx, d.org, room.docId);
        return work({ tx, room });
      });
    },
    async room({ tx, room }) {
      const row = (
        await tx.query(
          `select base_revision_id,base_etag,global_epoch,phase from a_doc_collab_rooms
       where org=$1 and doc_id=$2 and room_id=$3 and engine='yjs'`,
          args(room),
        )
      ).rows[0];
      return row
        ? {
            ...room,
            baseRevisionId: row.base_revision_id,
            baseEtag: row.base_etag,
            globalEpoch: Number(row.global_epoch),
            phase: row.phase,
          }
        : null;
    },
    async verify(lock, b) {
      await checkRoomBinding(document(lock), "yjs", b, b.derivedPerm === "edit");
      return b;
    },
    async head(lock) {
      const { asset } = document(lock);
      return {
        verified: true,
        revisionId: asset.current_revision_id,
        etag: asset.current_etag,
        ext: asset.ext,
        mime: asset.detected_mime,
      };
    },
    async readHead(lock) {
      return readBytes(d, await readRevision(document(lock)));
    },
    // joinRoom creates and seeds under the same ticket lock. Never create an unbound row.
    async initialize() {
      throw Error("NO_BOUND_ROOM");
    },
    loadYState: ({ tx }, room) => loadYState(tx, room),
    casYState: ({ tx }, room, next) => casYState(tx, room, next),
    async phase({ tx }, room, phase) {
      if (phase === "closed") return; // commitRevision already sealed this generation.
      requireDoc(
        (
          await tx.query(
            `update a_doc_collab_rooms set phase=$4,updated_at=clock_timestamp()
       where org=$1 and doc_id=$2 and room_id=$3 and engine='yjs' and phase in ('active','draining')`,
            [...args(room), phase],
          )
        ).rowCount,
      );
    },
    async publicationBinding(lock) {
      return lock.room as RoomBinding;
    },
    async immutable(b, bytes) {
      const asset = await withRoom(d.pool, "yjs", b, true, async (doc) => doc.asset);
      return publish(d.store, {
        org: b.org,
        namespace: documentNamespace.parse(asset.namespace),
        docId: b.docId,
        name: asset.file_name,
        bytes: Buffer.from(bytes),
      });
    },
    commitRevision: (lock, b, p) =>
      commitRevision(document(lock), b, p, "saved", "", undefined, { channel: "yjs", binding: b }),
    disconnect,
  };
  const port = createNativePort(store, {
    assertCanWrite: (lock, write) => collabWriteGuard.assertCanWrite(document(lock), write),
  });
  return {
    ...port,
    async close(room: CollabRoom) {
      requireDoc(room.org === d.org);
      // Resolve a live human editor before taking document locks in the normal order.
      const b = await engineTx(d.pool, d.org, async (tx) => {
        const t = (
          await tx.query(
            `select t.*,m.expires_at as deadline from a_doc_collab_members m join a_doc_open_tickets t
        on t.org=m.org and t.doc_id=m.doc_id and t.id=m.ticket_id
        where m.org=$1 and m.doc_id=$2 and m.room_id=$3 and m.permission='edit' and m.revoked_at is null
        and t.revoked_at is null and m.expires_at>clock_timestamp() order by m.expires_at desc limit 1`,
            args(room),
          )
        ).rows[0];
        if (!t) return;
        return {
          ...room,
          ticketId: t.id,
          memberId: t.member_id,
          userId: t.user_id,
          sessionId: t.session_id,
          botId: t.bot_id ?? undefined,
          conversationId: t.conversation_id ?? undefined,
          derivedPerm: t.derived_perm,
          baseRevisionId: t.bound_revision_id,
          baseEtag: t.bound_etag,
          globalEpoch: Number(t.bound_global_epoch),
          userEpoch: Number(t.bound_user_epoch),
          expiresAt: t.deadline.toISOString(),
        } satisfies RoomBinding;
      });
      if (b) await port.close(b);
      else await disconnect(room);
    },
  };
}
