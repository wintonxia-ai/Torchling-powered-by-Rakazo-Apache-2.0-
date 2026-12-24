import type { CollabPhase, RoomBinding } from "@rakazo/contracts/doc-engine";
import { expect, it, vi } from "vitest";
import type { Snapshot } from "../../doc-collab/schema.js";
import type { NativeStore } from "./native-collab.js";
import { createNativePort } from "./native-collab.js";

const binding: RoomBinding = {
  org: "tenant",
  docId: "f58f67fd-4283-43b4-a847-78f0d160dc46",
  roomId: "11111111-8910-4012-8abc-123456789012",
  ticketId: "ticket",
  userId: "user",
  memberId: "member",
  sessionId: "session",
  baseRevisionId: "revision",
  baseEtag: "rev-123456",
  globalEpoch: 1,
  userEpoch: 2,
  derivedPerm: "edit",
  expiresAt: new Date(Date.now() + 60000).toISOString(),
};
const bytes = Buffer.from(
  JSON.stringify({
    type: "doc",
    content: [
      { type: "paragraph", attrs: { blockId: "p" }, content: [{ type: "text", text: "hello" }] },
    ],
  }),
);
function fixture() {
  let phase: CollabPhase | null = null;
  let state: Snapshot;
  const locked = {};
  const head = {
    verified: true,
    ext: "tldoc",
    mime: "text/plain",
    revisionId: binding.baseRevisionId,
    etag: binding.baseEtag,
  };
  const store: NativeStore<typeof locked, Uint8Array> = {
    lock: async (_room, work) => work(locked),
    verify: vi.fn(async (_locked, b) => b),
    head: async () => head,
    readHead: vi.fn(async () => bytes),
    room: async () => (phase ? { ...binding, phase } : null),
    initialize: vi.fn(async (_locked, _b, s) => {
      phase = "active";
      state = s;
    }),
    loadYState: async () => state,
    casYState: vi.fn(async (_locked, _room, next) => {
      state = { ...next, stateSeq: next.stateSeq + 1 };
      return state.stateSeq;
    }),
    phase: async (_locked, _room, p) => {
      phase = p;
    },
    publicationBinding: async () => binding,
    immutable: vi.fn(async (_b, bytes) => bytes),
    commitRevision: vi.fn(async () => ({ revisionId: "new", etag: "new-etag" })),
    disconnect: vi.fn(),
  };
  const guard = { assertCanWrite: vi.fn(async () => {}) };
  const port = createNativePort(store, guard);
  return { store, port, guard, head, phase: () => phase };
}
it("seeds a verified master once and exposes no internal binding", async () => {
  const { port, store } = fixture();
  const descriptor = await port.open(binding);
  expect(descriptor).toMatchObject({
    engine: "yjs",
    mode: "edit",
    sessionUrl: `/api/v1/torchling/documents/${binding.docId}/collab/session`,
  });
  expect(descriptor).not.toHaveProperty("roomId");
  expect((await port.open({ ...binding, derivedPerm: "read" })).mode).toBe("readonly");
  expect(store.initialize).toHaveBeenCalledOnce();
  expect(store.readHead).toHaveBeenCalledOnce();
});
it("refuses markdown, stale or unverified heads and incompatible MIME", async () => {
  for (const changes of [
    { ext: "md" },
    { verified: false },
    { mime: "image/png" },
    { etag: "other" },
  ]) {
    const { head, port, store } = fixture();
    Object.assign(head, changes);
    await expect(port.open(binding)).rejects.toThrow();
    expect(store.initialize).not.toHaveBeenCalled();
  }
});
it("guards each snapshot and publishes an immutable checkpoint before retiring its generation", async () => {
  const { port, store, guard, phase } = fixture();
  await port.open(binding);
  const saved = await port.load(binding);
  expect(await port.cas(binding, saved)).toBe(1);
  expect(store.commitRevision).not.toHaveBeenCalled();
  expect(await port.checkpoint(binding)).toEqual({
    kind: "published",
    revisionId: "new",
    etag: "new-etag",
  });
  expect(guard.assertCanWrite).toHaveBeenCalledTimes(3);
  expect(store.immutable).toHaveBeenCalledWith(binding, expect.any(Uint8Array), "text/plain");
  expect(phase()).toBe("closed");
  await port.close(binding);
  expect(store.commitRevision).toHaveBeenCalledOnce();
  await expect(port.open(binding)).rejects.toThrow();
});
it("does not commit if the write guard fails after creating the immutable object", async () => {
  const { port, store, guard, phase } = fixture();
  await port.open(binding);
  guard.assertCanWrite.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error("REVOKED"));
  await expect(port.close(binding)).rejects.toThrow("REVOKED");
  expect(store.immutable).toHaveBeenCalledOnce();
  expect(store.commitRevision).not.toHaveBeenCalled();
  expect(phase()).toBe("draining");
});
it("fences before dropping sockets and refuses publication after revocation", async () => {
  const { port, store, phase } = fixture();
  await port.open(binding);
  const saved = await port.load(binding);
  await port.freeze(binding);
  expect(phase()).toBe("draining");
  await expect(port.cas(binding, saved)).rejects.toThrow();
  await port.revoke(binding, {
    type: "acl.revoked",
    kind: "revoke_read",
    docId: binding.docId,
    newGlobalAclEpoch: 2,
    topic: "test",
    clientDirective: "purge_and_blank_immediately",
  });
  expect(phase()).toBe("revoked");
  await expect(port.close(binding)).rejects.toThrow();
  expect(store.disconnect).toHaveBeenCalledTimes(2);
  expect(store.immutable).not.toHaveBeenCalled();
});
