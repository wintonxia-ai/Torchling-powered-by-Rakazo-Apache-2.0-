import type {
  AclRevokedEvent,
  CollabDescriptor,
  CollabPhase,
  CollabPort,
  CollabRoom,
  CollabWriteGuard,
  RoomBinding,
} from "@rakazo/contracts/doc-engine";
import type { NativeApi } from "../../doc-collab/room.js";
import { assertBinding } from "../../doc-collab/room.js";
import type { Snapshot } from "../../doc-collab/schema.js";
import { limits, nativeBytes, restore, seedNative, snapshot } from "../../doc-collab/schema.js";

type Head = { revisionId: string; etag: string; verified: boolean; ext: string; mime: string };
type ActiveRoom = CollabRoom & {
  baseRevisionId: string;
  baseEtag: string;
  globalEpoch: number;
  phase: CollabPhase;
};
export interface NativeStore<Locked, Publication> {
  // All operations receiving locked use this same transaction and tenant. lock
  // obtains the document lock even if the room row has not been created yet.
  lock<T>(room: CollabRoom, work: (locked: Locked) => Promise<T>): Promise<T>;
  verify(locked: Locked, binding: RoomBinding): Promise<RoomBinding>;
  head(locked: Locked): Promise<Head>;
  readHead(locked: Locked): Promise<Uint8Array>;
  room(locked: Locked): Promise<ActiveRoom | null>;
  initialize(locked: Locked, binding: RoomBinding, seed: Snapshot): Promise<void>;
  loadYState(locked: Locked, room: CollabRoom): Promise<Snapshot | null>;
  casYState(locked: Locked, room: CollabRoom, next: Snapshot): Promise<number>;
  phase(locked: Locked, room: CollabRoom, phase: CollabPhase): Promise<void>;
  publicationBinding(locked: Locked, room: CollabRoom): Promise<RoomBinding>;
  immutable(binding: RoomBinding, bytes: Uint8Array, mime: string): Promise<Publication>;
  // commitRevision advances the head and the room baseline in this transaction.
  commitRevision(
    locked: Locked,
    binding: RoomBinding,
    publication: Publication,
  ): Promise<{ revisionId: string; etag: string }>;
  disconnect(room: CollabRoom, event?: AclRevokedEvent): Promise<void>;
}
function check(value: unknown): asserts value {
  if (!value) throw new Error("NATIVE_ROOM_CONFLICT");
}
function matchRoom(row: ActiveRoom | null, room: CollabRoom): asserts row is ActiveRoom {
  check(row && row.org === room.org && row.docId === room.docId && row.roomId === room.roomId);
}
function matchBase(row: ActiveRoom | null, b: RoomBinding, draining = false) {
  matchRoom(row, b);
  check(
    (row.phase === "active" || (draining && row.phase === "draining")) &&
      row.baseEtag === b.baseEtag &&
      row.baseRevisionId === b.baseRevisionId &&
      row.globalEpoch === b.globalEpoch,
  );
}
function headMatches(head: Head, b: RoomBinding) {
  check(
    head.verified &&
      head.revisionId === b.baseRevisionId &&
      head.etag === b.baseEtag &&
      ["native", "tldoc", "torchdoc", "torchling"].includes(head.ext) &&
      ["text/plain", "application/json"].includes(head.mime),
  );
}

export function createNativePort<Locked, Publication>(
  store: NativeStore<Locked, Publication>,
  guard: CollabWriteGuard<Locked>,
): CollabPort & Pick<NativeApi, "load" | "verify" | "cas"> {
  async function authorized(locked: Locked, b: RoomBinding, draining = false) {
    assertBinding(await store.verify(locked, b), b);
    matchBase(await store.room(locked), b, draining);
    const head = await store.head(locked);
    headMatches(head, b);
    return head;
  }
  async function state(locked: Locked, b: RoomBinding) {
    const current = await store.loadYState(locked, b);
    check(current && current.globalEpoch === b.globalEpoch);
    return current;
  }
  async function writer(locked: Locked, b: RoomBinding) {
    check(b.derivedPerm === "edit");
    await guard.assertCanWrite(locked, { channel: "yjs", binding: b });
  }
  async function publish(room: CollabRoom, request?: RoomBinding) {
    const prepared = await store.lock(room, async (locked) => {
      const current = await store.room(locked);
      matchRoom(current, room);
      if (!request && current.phase === "closed") return null;
      check(current.phase === "active" || current.phase === "draining");
      const b = request ?? (await store.publicationBinding(locked, room));
      matchRoom(current, b);
      const head = await authorized(locked, b, true);
      await writer(locked, b);
      const s = await state(locked, b);
      const doc = restore(s);
      try {
        const bytes = nativeBytes(doc);
        await store.phase(locked, room, "draining");
        return { b, seq: s.stateSeq, bytes, mime: head.mime };
      } finally {
        doc.destroy();
      }
    });
    if (!prepared) return null;
    await store.disconnect(room);
    const { b, seq, bytes, mime } = prepared;
    const publication = await store.immutable(b, bytes, mime);
    return store.lock(room, async (locked) => {
      const head = await authorized(locked, b, true);
      check(
        head.mime === mime &&
          (await store.room(locked))?.phase === "draining" &&
          (await state(locked, b)).stateSeq === seq,
      );
      await writer(locked, b);
      const revision = await store.commitRevision(locked, b, publication);
      await store.phase(locked, room, "closed");
      return revision;
    });
  }

  async function stop(room: CollabRoom, event?: AclRevokedEvent & { targetUserId?: string }) {
    if (event) check(event.docId === room.docId);
    await store.lock(room, async (locked) => {
      const row = await store.room(locked);
      matchRoom(row, room);
      if (
        event?.targetUserId &&
        event.kind !== "refresh" &&
        event.newUserAclEpoch != null &&
        event.newGlobalAclEpoch === row.globalEpoch
      )
        return;
      if (row.phase === "active" || (event && row.phase === "draining"))
        await store.phase(locked, room, event ? "revoked" : "draining");
    });
    await store.disconnect(room, event);
  }
  return {
    engine: "yjs",
    async open(b): Promise<CollabDescriptor> {
      check(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(b.docId));
      await store.lock(b, async (locked) => {
        assertBinding(await store.verify(locked, b), b);
        headMatches(await store.head(locked), b);
        const current = await store.room(locked);
        if (current) {
          matchBase(current, b);
          restore(await state(locked, b)).destroy();
          return;
        }
        const doc = seedNative(await store.readHead(locked));
        try {
          await store.initialize(locked, b, snapshot(doc, 0, b.globalEpoch));
        } finally {
          doc.destroy();
        }
      });
      const mode = b.derivedPerm === "read" ? "readonly" : b.derivedPerm;
      return {
        engine: "yjs",
        mode,
        capabilities:
          mode === "edit"
            ? ["view", "comment", "edit", "presence"]
            : mode === "comment"
              ? ["view", "comment", "presence"]
              : ["view", "presence"],
        sessionUrl: `/api/v1/torchling/documents/${b.docId}/collab/session`,
        limits: { ...limits },
        expiresAt: b.expiresAt,
      };
    },
    verify: (b) =>
      store.lock(b, async (locked) => {
        await authorized(locked, b);
        return b;
      }),
    load: (b) =>
      store.lock(b, async (locked) => {
        await authorized(locked, b);
        return state(locked, b);
      }),
    cas: (b, next) =>
      store.lock(b, async (locked) => {
        await authorized(locked, b);
        check(next.globalEpoch === b.globalEpoch);
        restore(next).destroy();
        await writer(locked, b);
        return store.casYState(locked, b, next);
      }),
    freeze: (room) => stop(room),
    revoke: stop,
    async checkpoint(b) {
      const result = await publish(b, b);
      check(result);
      return { kind: "published", revisionId: result.revisionId, etag: result.etag };
    },
    async close(room) {
      await publish(room);
    },
  };
}
