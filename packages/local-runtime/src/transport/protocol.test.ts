import { afterEach, expect, it } from "vitest";
import { Sessions } from "../harness/session.js";
import { command, header, identity, live } from "../queue/fixtures.js";
import { Queue } from "../queue/store.js";
import { PermitWindow, verify, writeGrant } from "./protocol.js";

it("bounds duplicate renewals, delayed frames and wall clock rollback by monotonic time", () => {
  let wall = 10000,
    tick = 0;
  const permit = new PermitWindow(
    () => wall,
    () => tick,
  );
  expect(() => permit.renew(14001, 20000)).toThrow();
  expect(permit.renew(14000, 20000)).toBe(true);
  wall -= 1000;
  tick = 3900;
  expect(permit.renew(14000, 20000)).toBe(false);
  expect(permit.remaining()).toBe(100);
  tick = 4000;
  expect(permit.valid()).toBe(false);
  expect(() => permit.renew(15000, 20000)).toThrow();
  expect(permit.deadline()).toBe(0);
});
it.each(["3.0.8", "3.0.10", "3.0.9-rc"])(
  "does not infer write authority from version %s",
  (runtimeVersion) => {
    expect(() =>
      writeGrant({
        ...command(),
        grant: { mode: "approve_writes", runtimeVersion },
      } as unknown as ReturnType<typeof command>),
    ).toThrow();
  },
);
let q: Queue;
function setup() {
  q = new Queue(":memory:");
  q.accept(command(), live, identity);
  return q;
}
afterEach(() => q?.close());
it("requires an unmodified, authoritative, unexpired lease", () => {
  for (const lease of [
    { ...live, fence: "2" },
    { ...live, bindingRevision: "1" },
    { ...live, installationId: "other" },
  ])
    expect(() => verify(command({ lease }), live, identity, Date.now())).toThrow();
  expect(() => verify(command(), live, identity, Date.parse(live.expiresAt))).toThrow();
  expect(() => verify({ ...command(), dispatchId: "x" }, live, identity, Date.now())).toThrow(
    "digest",
  );
});
it("returns the original receipt and freezes a conflicting operation", () => {
  const store = setup();
  expect(store.accept(command(), live, identity).accepted.commandId).toBe("c");
  expect(() => store.accept(command({ commandId: "new" }), live, identity)).toThrow("frozen");
  expect(store.status("r")).toBe("frozen");
  expect(store.claim("r")).toBe(false);
});
it("cancels queued commands without starting any process", () => {
  const store = setup();
  const stop = {
    ...header,
    kind: "cancel",
    fence: live.fence,
    commandId: "c",
    dispositionId: "stop",
  };
  expect(() => store.control({ ...stop, fence: "1" }, live, identity)).toThrow();
  store.control(stop, live, identity);
  expect(store.claim("r")).toBe(false);
  expect(store.status("r")).toBe("cancelled");
});
it("requires lock, cursor, authority, process, session and version before replay", () => {
  const store = setup();
  store.claim("r");
  const proof = {
    identity,
    session: "s",
    turn: "t",
    lock: "l",
    process: "p",
    fence: live.fence,
    authorized: true,
    throughSeq: "0",
  };
  store.checkpoint("r", proof);
  expect(store.reconcile("r", proof, live)).toBe(true);
  expect(store.reconcile("r", { ...proof, lock: "unknown" }, live)).toBe(false);
  expect(store.status("r")).toBe("unknown");
  expect(store.active()).toContain("r");
});
it("rejects renewals after expiry and holds sessions without exit evidence", async () => {
  const store = setup();
  expect(() =>
    store.control(
      { ...header, kind: "renew", lease: live },
      live,
      identity,
      Date.parse(live.expiresAt),
    ),
  ).toThrow();
  const sessions = new Sessions();
  const append = (engine: string, id = "t") =>
    sessions.append(
      id,
      identity,
      { ...identity, engine },
      async () => 1,
      async () => false,
    );
  await expect(append("other")).rejects.toThrow();
  expect(await append("e")).toBe(1);
  await expect(append("e")).rejects.toThrow();
  sessions.suspend("e");
  await expect(append("e", "new")).rejects.toThrow();
  expect(() => sessions.restore("e", false)).toThrow();
  sessions.restore("e", true);
  expect(await append("e", "new")).toBe(1);
});
