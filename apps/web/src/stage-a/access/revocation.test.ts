import { expect, it, vi } from "vitest";
import { accessFence } from "./revocation";

it("purges both debug readers and discards delayed frames without revoking execution", () => {
  const clear = vi.fn();
  const [page, bubble, operation] = [
    accessFence("p", "debug", "4", clear),
    accessFence("b", "debug", "4", clear),
    accessFence("o", "execution", "4", clear),
  ] as const;
  for (const [id, reader] of [
    ["p", page],
    ["b", bubble],
    ["o", operation],
  ] as const)
    reader.observe({
      kind: "revoked",
      domain: "debug",
      subscriptionId: id,
      seq: "4",
      accessEpoch: "5",
    });
  expect(clear).toHaveBeenCalledTimes(2);
  expect(page.accept("p", "4")).toBe(false);
  expect(bubble.accept("b", "4")).toBe(false);
  expect(operation.accept("o", "4")).toBe(true);
});
