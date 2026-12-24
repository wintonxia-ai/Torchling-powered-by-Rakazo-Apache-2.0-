import type { RoomBinding } from "@rakazo/contracts/doc-engine";
import * as Y from "yjs";
import type { Snapshot } from "./schema.js";
import { limits, restore, snapshot } from "./schema.js";

export interface Member {
  actorType: "human";
  binding: RoomBinding;
  displayName: string;
  color: string;
}

// The API resolves the opaque credential once, then checks the authoritative session,
// member, source fence, ticket, permission, generation and epochs for every call.
// cas repeats those checks with CollabWriteGuard inside the locked transaction.
export interface NativeApi {
  authenticate(roomId: string, credential: string): Promise<Member>;
  verify(binding: RoomBinding): Promise<RoomBinding>;
  load(binding: RoomBinding): Promise<Snapshot>;
  cas(binding: RoomBinding, next: Snapshot): Promise<number>;
}

export function assertBinding(binding: RoomBinding, expected: RoomBinding = binding) {
  for (const key of [
    "org",
    "docId",
    "roomId",
    "ticketId",
    "userId",
    "memberId",
    "sessionId",
    "baseRevisionId",
    "baseEtag",
    "expiresAt",
    "derivedPerm",
  ] as const) {
    if (!binding[key] || binding[key] !== expected[key]) throw new Error("STALE_BINDING");
  }
  if (
    !["read", "comment", "edit"].includes(binding.derivedPerm) ||
    binding.botId !== expected.botId ||
    binding.conversationId !== expected.conversationId ||
    !(Date.parse(binding.expiresAt) > Date.now()) ||
    !Number.isSafeInteger(binding.globalEpoch) ||
    binding.globalEpoch < 1 ||
    !Number.isSafeInteger(binding.userEpoch) ||
    binding.userEpoch < 1 ||
    binding.globalEpoch !== expected.globalEpoch ||
    binding.userEpoch !== expected.userEpoch
  )
    throw new Error("STALE_BINDING");
}

type Persist = (next: Snapshot) => Promise<number>;
export class NativeRoom {
  private tail = Promise.resolve();
  private frozen = false;
  private seq: number;
  private readonly base: RoomBinding;
  readonly document: Y.Doc;
  constructor(
    private readonly api: NativeApi,
    binding: RoomBinding,
    state: Snapshot,
    doc?: Y.Doc,
    private readonly onFreeze: () => void = () => {},
  ) {
    assertBinding(binding);
    if (state.globalEpoch !== binding.globalEpoch) throw new Error("STALE_ROOM");
    this.base = { ...binding };
    this.seq = state.stateSeq;
    this.document = restore(state, doc);
  }
  matches(room: Pick<RoomBinding, "org" | "docId" | "roomId">) {
    return (
      !this.frozen &&
      !this.document.isDestroyed &&
      room.roomId === this.base.roomId &&
      room.docId === this.base.docId &&
      room.org === this.base.org
    );
  }
  get stateSeq() {
    return this.seq;
  }
  freeze() {
    if (this.frozen) return;
    this.frozen = true;
    this.onFreeze();
  }
  private active() {
    if (this.frozen || this.document.isDestroyed) throw new Error("ROOM_FROZEN");
  }
  async verify(binding: RoomBinding) {
    this.active();
    assertBinding(binding);
    for (const k of [
      "org",
      "docId",
      "roomId",
      "globalEpoch",
      "baseRevisionId",
      "baseEtag",
    ] as const) {
      if (this.base[k] !== binding[k]) throw new Error("STALE_ROOM");
    }
    assertBinding(await this.api.verify(binding), binding);
    this.active();
  }

  // A refused batch must not poison the queue. An ambiguous storage outcome
  // instead fences the whole generation until it reloads the committed bytes.
  private enqueue<T>(work: () => Promise<T>) {
    const pending = this.tail.then(work);
    this.tail = pending.then(
      () => {},
      () => {},
    );
    return pending;
  }

  private async commit(copy: Y.Doc, origin: unknown, persist: Persist) {
    this.active();
    const next = snapshot(copy, this.seq, this.base.globalEpoch);
    try {
      const seq = await persist(next);
      if (seq !== this.seq + 1) throw new Error("Y_STATE_CONFLICT");
      this.active();
      this.seq = seq;
      Y.applyUpdate(this.document, next.update, origin);
      return seq;
    } catch (error) {
      this.freeze();
      throw error;
    }
  }

  update(
    binding: RoomBinding,
    bytes: Uint8Array,
    connected = () => true,
    origin: unknown = "human",
  ) {
    if (!bytes.length || bytes.length > limits.maxFrameBytes)
      return Promise.reject(new Error("FRAME_LIMIT"));
    const update = Uint8Array.from(bytes);
    return this.enqueue(async () => {
      if (binding.derivedPerm !== "edit") throw new Error("READ_ONLY");
      await this.verify(binding);
      if (!connected()) throw new Error("DISCONNECTED");
      if (Y.snapshotContainsUpdate(Y.snapshot(this.document), update)) return this.seq;
      const copy = new Y.Doc();
      try {
        Y.applyUpdate(copy, Y.encodeStateAsUpdate(this.document));
        Y.applyUpdate(copy, update, origin);
        return await this.commit(copy, origin, (next) => this.api.cas(binding, next));
      } finally {
        copy.destroy();
      }
    });
  }

  // Only the trusted server-side AI editor supplies this callback. No human
  // credential is sent on its write path. The API re-runs patchPlan at CAS.
  botBatch(
    prepare: (
      copy: Y.Doc,
      base: Pick<
        RoomBinding,
        "org" | "docId" | "roomId" | "baseRevisionId" | "baseEtag" | "globalEpoch"
      >,
    ) => Promise<Persist | null>,
  ) {
    return this.enqueue(async () => {
      this.active();
      const copy = new Y.Doc();
      try {
        Y.applyUpdate(copy, Y.encodeStateAsUpdate(this.document));
        const { org, docId, roomId, baseRevisionId, baseEtag, globalEpoch } = this.base;
        const persist = await prepare(copy, {
          org,
          docId,
          roomId,
          baseRevisionId,
          baseEtag,
          globalEpoch,
        });
        if (!persist) return null;
        return await this.commit(copy, "bot", persist);
      } finally {
        copy.destroy();
      }
    });
  }
}
