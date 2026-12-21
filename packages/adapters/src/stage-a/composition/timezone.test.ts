import { deferred } from "@rakazo/core/test-async";
import { expect, it, vi } from "vitest";
import type { PhaseOneServices } from "./mount.js";
import { timezoneGate } from "./timezone.js";

const signal = new AbortController().signal;
function setup() {
  const gate = timezoneGate();
  const open = vi.fn(async () => ({ release: vi.fn() }));
  const turn = gate.wrap(open as unknown as PhaseOneServices["resolveTurn"]);
  const start = (userId: string) =>
    turn(...([{ userId }, "run", "thread", signal, {}] as unknown as Parameters<typeof turn>));
  return { start, open, gate };
}
it("defers only the same account's timezone adoption until both active turns finish", async () => {
  const { start, gate, open } = setup();
  const first = await start("alice"),
    second = await start("alice");
  const write = vi.fn(async () => {});
  const result = gate.adopt("alice", signal, write);
  await gate.adopt("bob", signal, async () => {});
  await first.release?.();
  expect(write).not.toHaveBeenCalled();
  await second.release?.();
  await result;
  expect(open).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenCalledOnce();
});
it("reads fresh authorization after first-load timezone adoption without resubmitting", async () => {
  const { start, gate, open } = setup();
  const finish = deferred<void>();
  const writing = gate.adopt("alice", signal, () => finish.promise);
  const pending = start("alice");
  expect(open).not.toHaveBeenCalled();
  finish.resolve();
  await writing;
  await (await pending).release?.();
  expect(open).toHaveBeenCalledOnce();
});
it("propagates revocation and releases the gate without retrying a denied turn", async () => {
  const { start, gate, open } = setup();
  open.mockRejectedValueOnce(Error("执行授权已撤回"));
  await expect(start("alice")).rejects.toThrow("执行授权已撤回");
  await gate.adopt("alice", signal, async () => {});
  expect(open).toHaveBeenCalledOnce();
});
it("does not write abandoned profile updates", async () => {
  const { start, gate } = setup();
  const active = await start("alice");
  const write = vi.fn(async () => {});
  await expect(gate.adopt("alice", AbortSignal.abort(), write)).rejects.toBeDefined();
  await active.release?.();
  expect(write).not.toHaveBeenCalled();
});
