import type { RoomBinding } from "@rakazo/contracts/doc-engine";
import { deferred } from "@rakazo/core/test-async";
import { expect, it, vi } from "vitest";
import * as Y from "yjs";
import type { NativeApi } from "./room.js";
import { NativeRoom } from "./room.js";
import { nativeBytes, restore, seedNative, snapshot } from "./schema.js";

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
