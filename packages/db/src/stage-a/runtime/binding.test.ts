import { expect, it, vi } from "vitest";
import type { T23Transaction } from "./binding.js";
import { changeBinding, pinRoute, selectEngine } from "./binding.js";

it("preserves T23 while pending, checks locks, then invalidates all prior tickets", async () => {
  const change = { botId: "b", deviceId: "new", revision: "4", requestId: "req" };
  let locked = true;
  const tx: T23Transaction = {
    async lockAuthorizedBot() {
      return {
        revision: "4",
        binding: null,
        pending: [{ workId: "w", writer: "stopped", lockReleased: !locked }],
      };
    },
    async pairing() {
      return { deviceId: "new", installationId: "i", accountRef: "a", engines: [] };
    },
    async prepare() {
      return "confirmation";
    },
    consumeConfirmation: vi.fn(async () => {}),
    replaceAndAppendEvent: vi.fn(async () => {}),
    invalidateTicketsAndDelayed: vi.fn(async () => {}),
  };
  expect(await changeBinding(tx, change)).toEqual({ pending: ["w"], confirmation: "confirmation" });
  await expect(changeBinding(tx, change, "confirmation")).rejects.toThrow();
  expect(tx.replaceAndAppendEvent).not.toHaveBeenCalled();
  locked = false;
  expect(await changeBinding(tx, change, "confirmation")).toEqual({ revision: "5" });
  expect(tx.invalidateTicketsAndDelayed).toHaveBeenCalledWith("b", "4");
  await expect(changeBinding(tx, { ...change, revision: "3" }, "confirmation")).rejects.toThrow();
});
it("refuses unproven legacy exclusion, a pinned path change and an explicit missing engine", async () => {
  const engine = { id: "one", isDefault: true, available: true };
  expect(() => selectEngine([engine], "missing")).toThrow();
  expect(() => selectEngine([engine, { ...engine, id: "two" }])).toThrow();
  const tx = {
    lockWork: async () => ({
      legacyClear: true,
      allProducersFenced: true,
      openAttempt: false,
      pin: "remote" as const,
      binding: null,
    }),
    pin: vi.fn(),
  };
  await expect(pinRoute(tx, "w", "local")).rejects.toThrow();
  await expect(
    pinRoute(
      { ...tx, lockWork: async () => ({ ...(await tx.lockWork()), legacyClear: false }) },
      "w",
      "remote",
    ),
  ).rejects.toThrow();
  expect(tx.pin).not.toHaveBeenCalled();
});
