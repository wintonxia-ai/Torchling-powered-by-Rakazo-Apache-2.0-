import { expect, it, vi } from "vitest";
import type { DocTx } from "./asset-store.js";
import { casYState, loadYState } from "./yjs-state-store.js";

const room = { org: "tenant", docId: "document", roomId: "generation" };
const state = {
  stateSeq: 4,
  globalEpoch: 2,
  update: Uint8Array.of(0, 0),
  vector: Uint8Array.of(0),
};
function fixture() {
  const query = vi.fn(async (statement: string, args: unknown[]) => {
    expect(args.slice(0, 3)).toEqual(["tenant", "document", "generation"]);
    expect(statement).toContain("engine='yjs'");
    if (statement.startsWith("select"))
      return {
        rows: [
          { state_seq: "4", global_epoch: "2", y_update: state.update, y_vector: state.vector },
        ],
      };
    expect(statement).toContain("room_id=$3 and state_seq=$4 and global_epoch=$5");
    expect(statement).toContain("phase='active'");
    expect(statement).toContain("expires_at>clock_timestamp()");
    return args[3] === 4 && args[4] === 2
      ? { rowCount: 1, rows: [{ state_seq: "5" }] }
      : { rowCount: 0, rows: [] };
  });
  return { query, tx: { query } as unknown as DocTx };
}
it("loads tenant-scoped snapshots and persists only the two binary fields", async () => {
  const { query, tx } = fixture();
  const loaded = await loadYState(tx, room);
  expect(loaded?.stateSeq).toBe(4);
  expect(loaded?.globalEpoch).toBe(2);
  expect(Array.from(loaded!.update)).toEqual([0, 0]);
  const payload = { ...state, awareness: { private: true } };
  expect(await casYState(tx, room, payload)).toBe(5);
  expect(query.mock.calls[1]?.[1]).toEqual([
    "tenant",
    "document",
    "generation",
    4,
    2,
    Buffer.from([0, 0]),
    Buffer.from([0]),
  ]);
});
it("rejects stale sequence or epoch", async () => {
  const { tx } = fixture();
  await expect(casYState(tx, room, { ...state, stateSeq: 3 })).rejects.toThrow("CONFLICT");
  await expect(casYState(tx, room, { ...state, globalEpoch: 1 })).rejects.toThrow("CONFLICT");
});
it("enforces both inclusive byte limits before touching the driver", async () => {
  const { tx, query } = fixture();
  const update = new Uint8Array(8 * 1024 * 1024),
    vector = new Uint8Array(256 * 1024);
  await expect(
    casYState(tx, room, { ...state, update: new Uint8Array(update.length + 1) }),
  ).rejects.toThrow("SIZE");
  await expect(
    casYState(tx, room, { ...state, vector: new Uint8Array(vector.length + 1) }),
  ).rejects.toThrow("SIZE");
  expect(query).not.toHaveBeenCalled();
  expect(await casYState(tx, room, { ...state, update, vector })).toBe(5);
});
