import { expect, it } from "vitest";
import { projectDispatch } from "./dispatch-state.js";

const fresh = {
  started: null,
  finished: null,
  pinned: false,
  current: false,
  phase: null,
  digest: null,
  revision: null,
};
const started = { ...fresh, started: new Date(), current: true };
const done = {
  ...started,
  pinned: true,
  finished: new Date(),
  phase: "dispatch-completed",
  digest: "a".repeat(64),
  revision: "1",
};
it("distinguishes an empty ledger from a missing lookup", () => {
  expect(projectDispatch(null, fresh).execState).toBe("not_dispatched");
  expect(projectDispatch(null).execState).toBe("unverified");
});
it("does not claim success from a pin or a stale start", () => {
  expect(projectDispatch(null, { ...fresh, pinned: true }).execState).toBe("unverified");
  expect(projectDispatch(null, { ...started, current: false }).execState).toBe("unverified");
});
it("keeps a live start running until its receipt", () =>
  expect(projectDispatch(null, started).execState).toBe("running"));
it("requires pin and receipt together", () => {
  expect(projectDispatch(null, { ...done, pinned: false }).execState).toBe("unverified");
  expect(projectDispatch(null, done)).toMatchObject({
    execState: "completed",
    executionReceipt: { digest: done.digest },
  });
});
it("gives the review block priority over a successful run", () =>
  expect(projectDispatch("conflict", done)).toEqual({ execState: "conflict" }));
it("reports failed runs even before a lock", () =>
  expect(projectDispatch(null, { ...started, phase: "dispatch-failed" }).execState).toBe("failed"));
