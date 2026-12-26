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
type QueuedUpdate = {
  binding: RoomBinding;
  update: Uint8Array;
  connected: () => boolean;
  origin: unknown;
  resolve: (seq: number) => void;
  reject: (error: unknown) => void;
};

function bindingCacheKey(b: RoomBinding) {
  return [
    b.org,
    b.docId,
    b.roomId,
    b.ticketId,
    b.userId,
    b.memberId,
    b.sessionId,
    b.baseRevisionId,
    b.baseEtag,
    b.globalEpoch,
    b.userEpoch,
    b.derivedPerm,
    b.expiresAt,
    b.botId ?? "",
    b.conversationId ?? "",
  ].join("\0");
}

export class NativeRoom {
  private tail = Promise.resolve();
  private pendingUpdates: QueuedUpdate[] = [];
  private updateInFlight = false;
  private drainQueued = false;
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

  private async persistSnapshot(next: Snapshot, origin: unknown, persist: Persist) {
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

  private async commit(copy: Y.Doc, origin: unknown, persist: Persist) {
    this.active();
    const next = snapshot(copy, this.seq, this.base.globalEpoch);
    return await this.persistSnapshot(next, origin, persist);
  }

  private batchOrigin(entries: QueuedUpdate[]) {
    const first = entries[0]?.origin;
    return entries.every((entry) => entry.origin === first) ? first : "human";
  }

  private async commitIsolated(entries: QueuedUpdate[]) {
    const copy = new Y.Doc();
    const valid: QueuedUpdate[] = [];
    try {
      Y.applyUpdate(copy, Y.encodeStateAsUpdate(this.document));
      for (const entry of entries) {
        const probe = new Y.Doc();
        try {
          Y.applyUpdate(probe, Y.encodeStateAsUpdate(copy));
          Y.applyUpdate(probe, entry.update, entry.origin);
          this.active();
          snapshot(probe, this.seq, this.base.globalEpoch);
          Y.applyUpdate(copy, entry.update, entry.origin);
          valid.push(entry);
        } catch (error) {
          entry.reject(error);
        } finally {
          probe.destroy();
        }
      }
      if (!valid.length) return;
      const origin = this.batchOrigin(valid);
      const binding = valid[valid.length - 1]!.binding;
      const next = snapshot(copy, this.seq, this.base.globalEpoch);
      try {
        const seq = await this.persistSnapshot(next, origin, (candidate) =>
          this.api.cas(binding, candidate),
        );
        for (const entry of valid) entry.resolve(seq);
      } catch (error) {
        for (const entry of valid) entry.reject(error);
      }
    } finally {
      copy.destroy();
    }
  }

  private async processBatch(entries: QueuedUpdate[]) {
    try {
      const verified = new Map<string, unknown>();
      const admitted: QueuedUpdate[] = [];
      for (const entry of entries) {
        if (entry.binding.derivedPerm !== "edit") {
          entry.reject(new Error("READ_ONLY"));
          continue;
        }
        const key = bindingCacheKey(entry.binding);
        if (verified.has(key)) {
          const priorError = verified.get(key);
          if (priorError !== null) {
            entry.reject(priorError);
            continue;
          }
          try {
            this.active();
          } catch (error) {
            entry.reject(error);
            continue;
          }
        } else {
          try {
            await this.verify(entry.binding);
            verified.set(key, null);
          } catch (error) {
            verified.set(key, error);
            entry.reject(error);
            continue;
          }
        }
        if (!entry.connected()) {
          entry.reject(new Error("DISCONNECTED"));
          continue;
        }
        admitted.push(entry);
      }
      if (!admitted.length) return;

      const currentSnapshot = Y.snapshot(this.document);
      const active: QueuedUpdate[] = [];
      for (const entry of admitted) {
        if (Y.snapshotContainsUpdate(currentSnapshot, entry.update)) entry.resolve(this.seq);
        else active.push(entry);
      }
      if (!active.length) return;

      const merged =
        active.length === 1 ? active[0]!.update : Y.mergeUpdates(active.map((e) => e.update));
      const origin = this.batchOrigin(active);
      const binding = active[active.length - 1]!.binding;
      const copy = new Y.Doc();
      let next: Snapshot;
      try {
        Y.applyUpdate(copy, Y.encodeStateAsUpdate(this.document));
        Y.applyUpdate(copy, merged, origin);
        this.active();
        next = snapshot(copy, this.seq, this.base.globalEpoch);
      } catch (validationError) {
        copy.destroy();
        if (active.length === 1) {
          active[0]!.reject(validationError);
          return;
        }
        await this.commitIsolated(active);
        return;
      }
      copy.destroy();
      try {
        const seq = await this.persistSnapshot(next, origin, (candidate) =>
          this.api.cas(binding, candidate),
        );
        for (const entry of active) entry.resolve(seq);
      } catch (error) {
        for (const entry of active) entry.reject(error);
      }
    } finally {
      if (this.pendingUpdates.length > 0 && !this.drainQueued) {
        this.drainQueued = true;
        void this.enqueue(() => this.drainPending());
      } else if (!this.drainQueued) {
        this.updateInFlight = false;
      }
    }
  }

  private async drainPending() {
    this.drainQueued = false;
    const batch = this.pendingUpdates.splice(0);
    if (!batch.length) {
      this.updateInFlight = false;
      return;
    }
    await this.processBatch(batch);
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
    return new Promise<number>((resolve, reject) => {
      const entry: QueuedUpdate = { binding, update, connected, origin, resolve, reject };
      if (!this.updateInFlight) {
        this.updateInFlight = true;
        void this.enqueue(() => this.processBatch([entry]));
        return;
      }
      this.pendingUpdates.push(entry);
      if (!this.drainQueued) {
        this.drainQueued = true;
        void this.enqueue(() => this.drainPending());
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
