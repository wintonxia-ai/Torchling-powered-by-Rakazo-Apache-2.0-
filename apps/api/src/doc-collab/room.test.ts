import type { RoomBinding } from "@rakazo/contracts/doc-engine";
import { deferred } from "@rakazo/core/test-async";
import { expect, it, vi } from "vitest";
import * as Y from "yjs";
import type { NativeApi } from "./room.js";
import { NativeRoom } from "./room.js";
import { limits, nativeBytes, restore, seedNative, snapshot } from "./schema.js";
import {
  PEER_MAX_FRAMES_PER_WINDOW,
  PEER_MAX_QUEUED_FRAMES,
  PEER_MAX_UPDATES_PER_WINDOW,
  PEER_RATE_WINDOW_MS,
} from "./server.js";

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
const seed = snapshot(seedNative(bytes), 0, 1);
function fixture(overrides: Partial<NativeApi> = {}) {
  const api: NativeApi = {
    authenticate: vi.fn(),
    verify: async (b) => b,
    load: async () => seed,
    cas: vi.fn(async (_b, s) => s.stateSeq + 1),
    ...overrides,
  };
  const freeze = vi.fn();
  const room = new NativeRoom(api, binding, seed, undefined, freeze);
  return { room, api, freeze };
}
function change(edit: (p: Y.XmlElement) => void) {
  const copy = restore(seed);
  edit(copy.getXmlFragment("default").get(0) as Y.XmlElement);
  return Y.encodeStateAsUpdate(copy, seed.vector);
}
const edit = change((p) => (p.get(0) as Y.XmlText).insert(0, "A"));
it("serializes competing clients and exposes nothing before persistence", async () => {
  const gate = deferred<number>();
  const cas = vi.fn<NativeApi["cas"]>().mockReturnValueOnce(gate.promise).mockResolvedValueOnce(2);
  const { room } = fixture({ cas });
  const first = room.update(binding, edit);
  const second = room.update(
    binding,
    change((p) => (p.get(0) as Y.XmlText).insert(5, "B")),
  );
  await vi.waitFor(() => expect(cas).toHaveBeenCalledTimes(1));
  expect(nativeBytes(room.document).toString()).toContain('"hello"');
  gate.resolve(1);
  expect(await Promise.all([first, second])).toEqual([1, 2]);
  const saved = cas.mock.calls[1]![1];
  expect(saved.stateSeq).toBe(1);
  expect(nativeBytes(restore(saved)).toString()).toContain("AhelloB");
});
it("a CAS failure freezes the room and cannot be acknowledged or published", async () => {
  const { room, freeze } = fixture({ cas: vi.fn().mockRejectedValue(Error("CONFLICT")) });
  await expect(room.update(binding, edit)).rejects.toThrow("CONFLICT");
  expect(freeze).toHaveBeenCalledOnce();
  expect(room.stateSeq).toBe(0);
  expect(nativeBytes(room.document).toString()).toContain('"hello"');
  await expect(room.update(binding, edit)).rejects.toThrow("FROZEN");
});
it("checks read, comment, disconnect and the generation before any CAS", async () => {
  const { room, api } = fixture();
  for (const derivedPerm of ["read", "comment"] as const)
    await expect(room.update({ ...binding, derivedPerm }, edit)).rejects.toThrow("READ_ONLY");
  await expect(room.update({ ...binding, roomId: "old" }, edit)).rejects.toThrow("STALE");
  await expect(room.update(binding, edit, () => false)).rejects.toThrow("DISCONNECTED");
  expect(api.cas).not.toHaveBeenCalled();
});
it("a user epoch change during recheck fences a queued write", async () => {
  const { room, api } = fixture({ verify: async (b) => ({ ...b, userEpoch: b.userEpoch + 1 }) });
  await expect(room.update(binding, edit)).rejects.toThrow("STALE");
  expect(api.cas).not.toHaveBeenCalled();
});
it("refuses corrupt or mismatched snapshots on reload", () => {
  expect(() => restore({ ...seed, vector: Uint8Array.of(0) })).toThrow();
  expect(() => restore({ ...seed, update: Uint8Array.of(0xff) })).toThrow();
});
it("rejects invalid content on a private copy without changing the active room", async () => {
  const { room, api } = fixture();
  for (const update of [
    change((p) => (p.get(0) as Y.XmlText).format(0, 2, { link: { href: "javascript:void(0)" } })),
    change((p) => {
      const img = new Y.XmlElement("image");
      img.setAttribute("src", "https://example.test/img.png");
      p.push([img]);
    }),
    change((p) => p.push([new Y.XmlElement("untrusted")])),
    change((p) => p.doc!.getMap("awareness").set("name", "ignored")),
    new Uint8Array(1024 * 1024 + 1),
  ])
    await expect(room.update(binding, update)).rejects.toThrow();
  expect(api.cas).not.toHaveBeenCalled();
  expect(await room.update(binding, edit)).toBe(1);
});
it("round trips image, link, task and table through the same native schema", () => {
  const paragraph = {
    type: "paragraph",
    content: [
      { type: "image", attrs: { src: "data:image/png;base64,iVBORw0KGgo=" } },
      {
        type: "text",
        text: "example",
        marks: [{ type: "link", attrs: { href: "https://example.test" } }],
      },
    ],
  };
  const doc = seedNative(
    Buffer.from(
      JSON.stringify({
        type: "doc",
        content: [
          {
            type: "taskList",
            content: [{ type: "taskItem", attrs: { checked: true }, content: [paragraph] }],
          },
          {
            type: "table",
            content: [{ type: "tableRow", content: [{ type: "tableCell", content: [paragraph] }] }],
          },
        ],
      }),
    ),
  );
  expect(nativeBytes(restore(snapshot(doc, 0, 1)))).toEqual(nativeBytes(doc));
});
it("coalesces queued dual-tab high-frequency updates into a single verify-per-peer and single CAS with zero character loss", async () => {
  const gate = deferred<number>();
  const verify = vi.fn<NativeApi["verify"]>(async (b) => b);
  const cas = vi
    .fn<NativeApi["cas"]>()
    .mockReturnValueOnce(gate.promise)
    .mockImplementation(async (_b, s) => s.stateSeq + 1);
  const { room } = fixture({ verify, cas });

  const tabA = binding;
  const tabB: RoomBinding = {
    ...binding,
    ticketId: "ticket-tab-b",
    sessionId: "session-tab-b",
  };

  // Start first in-flight write to hold the serial queue open while 60 burst edits arrive from two tabs.
  const first = room.update(tabA, edit, () => true, "conn-a");
  await vi.waitFor(() => expect(cas).toHaveBeenCalledTimes(1));

  const docA = restore(seed);
  const docB = restore(seed);
  const queued: Promise<number>[] = [];
  for (let i = 0; i < 30; i++) {
    const prevA = Y.encodeStateVector(docA);
    const textA = (docA.getXmlFragment("default").get(0) as Y.XmlElement).get(0) as Y.XmlText;
    textA.insert(textA.length, String(i % 10));
    queued.push(room.update(tabA, Y.encodeStateAsUpdate(docA, prevA), () => true, "conn-a"));

    const prevB = Y.encodeStateVector(docB);
    const textB = (docB.getXmlFragment("default").get(0) as Y.XmlElement).get(0) as Y.XmlText;
    textB.insert(0, String.fromCharCode(97 + (i % 26)));
    queued.push(room.update(tabB, Y.encodeStateAsUpdate(docB, prevB), () => true, "conn-b"));
  }

  gate.resolve(1);
  const [firstSeq, ...queuedSeqs] = await Promise.all([first, ...queued]);
  expect(firstSeq).toBe(1);
  expect(queuedSeqs.every((seq) => seq === 2)).toBe(true);
  // 1 in-flight CAS + 1 coalesced CAS for all 60 queued updates (instead of 61).
  expect(cas).toHaveBeenCalledTimes(2);
  // 1 verify for the in-flight update + 1 verify per distinct peer binding (tabA, tabB) in the coalesced batch.
  expect(verify).toHaveBeenCalledTimes(3);

  const finalText = nativeBytes(room.document).toString();
  expect(finalText).toContain("hello");
  expect(finalText).toContain("012345678901234567890123456789");
  // All 30 characters from tabB + 1 from first edit + 5 from "hello" + 30 from tabA = 66 chars total.
  const parsed = JSON.parse(finalText) as {
    content: { content: { text: string }[] }[];
  };
  expect(parsed.content[0]!.content[0]!.text).toHaveLength(66);
});
it("isolates an invalid update inside a coalesced batch without freezing the room or dropping valid edits", async () => {
  const gate = deferred<number>();
  const cas = vi
    .fn<NativeApi["cas"]>()
    .mockReturnValueOnce(gate.promise)
    .mockImplementation(async (_b, s) => s.stateSeq + 1);
  const { room, freeze } = fixture({ cas });

  const first = room.update(binding, edit);
  await vi.waitFor(() => expect(cas).toHaveBeenCalledTimes(1));

  const valid = room.update(
    binding,
    change((p) => (p.get(0) as Y.XmlText).insert(5, "Z")),
  );
  const invalid = room.update(
    binding,
    change((p) => p.push([new Y.XmlElement("untrusted")])),
  );

  gate.resolve(1);
  expect(await first).toBe(1);
  expect(await valid).toBe(2);
  await expect(invalid).rejects.toThrow("INVALID_NATIVE_DOCUMENT");
  expect(freeze).not.toHaveBeenCalled();
  expect(nativeBytes(room.document).toString()).toContain("AhelloZ");
});
it("aligns server burst rate limits with 40ms client batching while preserving maxFrameBytes", () => {
  expect(PEER_RATE_WINDOW_MS).toBe(1000);
  expect(PEER_MAX_UPDATES_PER_WINDOW).toBeGreaterThanOrEqual(120);
  expect(PEER_MAX_FRAMES_PER_WINDOW).toBeGreaterThanOrEqual(PEER_MAX_UPDATES_PER_WINDOW * 2);
  expect(PEER_MAX_QUEUED_FRAMES).toBeGreaterThanOrEqual(PEER_MAX_UPDATES_PER_WINDOW * 2);
  expect(limits.maxFrameBytes).toBe(1024 * 1024);
});
