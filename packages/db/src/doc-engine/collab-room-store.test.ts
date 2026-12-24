import { expect, it, vi } from "vitest";
import type { Locked } from "./asset-store.js";
import {
  collabWriteGuard,
  installWriteBrake,
  largeSheet,
  previewOnly,
} from "./collab-room-store.js";

it.each(["save", "restore", "wopi", "range", "ai_apply"] as const)(
  "blocks %s while a room is draining",
  async (channel) => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ ready: true }] })
      .mockResolvedValueOnce({ rows: [{ phase: "draining" }] });
    const d = { tx: { query }, asset: { ext: "native" }, a: { org: "test" } } as unknown as Locked;
    await expect(
      collabWriteGuard.assertCanWrite(d, { channel, baseRevisionId: "id", baseEtag: "rev-test" }),
    ).rejects.toMatchObject({ status: 409, code: "COLLAB_EXCLUSIVE" });
    expect(query.mock.calls[1]?.[0]).toMatch(/for update/);
  },
);
it("blocks existing sheet tickets on breaker change and applies a strict byte threshold", () => {
  const asset = { org: "test", ext: "xlsx", size_bytes: "20971520" } as Locked["asset"];
  expect(largeSheet(asset)).toBe(false);
  expect(largeSheet({ ...asset, size_bytes: "20971521" })).toBe(true);
  const remove = installWriteBrake("test", () => true);
  try {
    expect(previewOnly(asset)).toBe(true);
  } finally {
    remove();
  }
  expect(previewOnly(asset)).toBe(false);
});
