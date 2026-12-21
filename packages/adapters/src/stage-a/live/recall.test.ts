import type { IncomingMessage } from "node:http";
import { PassThrough } from "node:stream";
import type { Scope, StageATx } from "@rakazo/contracts/stage-a";
import { deferred } from "@rakazo/core/test-async";
import { expect, it } from "vitest";
import { statusUpgrade } from "./fanout.js";
import type { LiveTransaction } from "./ports.js";
import { livePorts } from "./ports.js";
import type { Branch } from "./stop.js";
import { disposition, Interrupts } from "./stop.js";

const proof = { id: "exit", rev: "1", digest: "1".repeat(64) };
const receipt = { id: "mail:delivery", rev: "2", digest: "2".repeat(64) };
const branch: Branch = { runId: "current", phase: "queued", receipts: [] };
it("cancels before dequeue", () =>
  expect(disposition("d", [branch])).toEqual({
    state: "queuedCancelled",
    dispositionId: "d",
    neverStarted: true,
  }));
it("aborts only the selected holder and waits for exit plus release", () => {
  const bus = new Interrupts(),
    signal = new AbortController().signal;
  const first = bus.hold("current", signal),
    other = bus.hold("other", signal);
  expect(disposition("d", [{ ...branch, phase: "running" }]).state).toBe("stopping");
  bus.interrupt("current");
  expect(first.signal.aborted).toBe(true);
  expect(other.signal.aborted).toBe(false);
  first.release();
  other.release();
  const closed: Branch = { ...branch, phase: "exited", exitProof: [proof] };
  expect(disposition("d", [closed]).state).toBe("reconciling");
  expect(disposition("d", [{ ...closed, locksReleased: true }]).state).toBe("stopped");
});
it("does not replay irreversible delivery", () => {
  expect(
    disposition("d", [{ ...branch, phase: "completed", receipts: [receipt], irreversible: true }]),
  ).toMatchObject({ state: "completed", receipts: [receipt], irreversible: true });
});
it("shows delivery, verified exit and offline hold on one disposition", () => {
  expect(
    disposition("one", [
      { ...branch, phase: "completed", receipts: [receipt] },
      { ...branch, runId: "exit", phase: "exited", exitProof: [proof], locksReleased: true },
      { ...branch, runId: "lost", phase: "offline" },
    ]),
  ).toMatchObject({
    state: "reconciling",
    dispositionId: "one",
    pendingRuns: ["lost"],
    stoppedBranches: [{ runId: "exit" }],
    receipts: [receipt],
  });
});

it("links one confirmation to one notification and rejects changed authorization", async () => {
  const actor: Scope = {
    orgId: "o",
    userId: "u",
    botId: "b",
    threadId: "chat",
    channel: "native",
    spaceId: "s",
  };
  const key = {
    operationId: "attempt",
    action: "confirmOrganization",
    orgId: "o",
    actor: "u",
    rootId: proof.id,
    digest: proof.digest,
  };
  const out = new Map<string, string>();
  let version = proof.rev,
    changes = 0;
  const db = {
    preview: async () => ({ ...proof, rev: version }),
    apply: async () => {
      changes++;
      return receipt;
    },
    enqueueOnce: async (s: Scope, r: typeof receipt) => {
      out.set(r.id, s.userId);
      return r;
    },
  } as unknown as LiveTransaction;
  const ports = livePorts({
    transaction: () => db,
    open: async () => {
      throw Error();
    },
    readable: async () => false,
  });
  const tx = {} as StageATx,
    signal = new AbortController().signal;
  const commit = (s: Scope) => ports.confirmOrganization(s, proof, key, tx, signal);
  await expect(commit({ ...actor, userId: "other" })).rejects.toThrow();
  await expect(commit(actor)).resolves.toEqual(receipt);
  await ports.notify(actor, receipt, tx, signal);
  expect(out.size).toBe(1);
  version = "2";
  await expect(commit(actor)).rejects.toThrow();
  expect(changes).toBe(1);
});

import type { RevocationDomain, StatusFrame } from "@rakazo/contracts/stage-a";
import { afterCommit } from "./fanout.js";

const revoked = (domain: RevocationDomain, n: number): StatusFrame => ({
  kind: "revoked",
  subscriptionId: "scope",
  domain,
  seq: String(n),
  accessEpoch: String(n),
});
const snap: StatusFrame = {
  kind: "snapshot",
  seq: "1",
  subscriptionId: "scope",
  accessEpoch: "1",
  object: proof,
};
it.each([
  ["conversation", "debug"],
  ["debug", "conversation"],
  ["debug", "execution"],
  ["execution", "debug"],
] as const)(
  "retains pending %s and %s grants independently during a late snapshot",
  async (a, b) => {
    const ac = new AbortController();
    let fire!: (f: StatusFrame) => void;
    const late = deferred<readonly StatusFrame[]>();
    const feed = afterCommit<StatusFrame>(
      ac.signal,
      (push) => {
        fire = push;
        return () => {};
      },
      () => late.promise,
    );
    const next = feed.next();
    fire(revoked(a, 2));
    fire(revoked(b, 3));
    fire(revoked(a, 4));
    const first = await next;
    late.resolve([snap]);
    const second = await feed.next();
    expect([first.value, second.value]).toEqual(
      b === "conversation" ? [revoked(b, 3), revoked(a, 4)] : [revoked(a, 4), revoked(b, 3)],
    );
    ac.abort();
    expect((await feed.next()).done).toBe(true);
  },
);
it("prioritizes conversation over every other revoked domain in a batch and drops queued updates", async () => {
  let fire!: (f: StatusFrame) => void;
  const feed = afterCommit<StatusFrame>(
    new AbortController().signal,
    (p) => {
      fire = p;
      return () => {};
    },
    async () => [snap],
  );
  await feed.next();
  fire({ ...snap, kind: "changed", seq: "2" });
  fire(revoked("debug", 3));
  fire(revoked("conversation", 4));
  fire(revoked("execution", 5));
  for (const v of [revoked("conversation", 4), revoked("debug", 3), revoked("execution", 5)])
    expect((await feed.next()).value).toEqual(v);
  await feed.return(undefined);
});

it("flushes the 401 headers before ending an anonymous or expired status upgrade", async () => {
  const origin = "http://127.0.0.1";
  const route = statusUpgrade(
    origin,
    async () => null,
    async () => {
      throw Error("unexpected subscription");
    },
  );
  for (const cookie of [undefined, "invalid"]) {
    const socket = new PassThrough();
    let response = "";
    socket.on("data", (b) => {
      response += b.toString();
    });
    await route(
      {
        method: "GET",
        url: "/api/v1/torchling/stage-a/status",
        headers: { origin, cookie },
      } as IncomingMessage,
      socket,
      Buffer.alloc(0),
    );
    expect(response).toMatch(
      /^HTTP\/1\.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0/,
    );
    expect(response.endsWith("\r\n\r\n")).toBe(true);
    expect(socket.writableEnded).toBe(true);
  }
});
