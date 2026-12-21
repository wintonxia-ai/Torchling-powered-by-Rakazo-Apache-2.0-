import { describe, expect, it } from "vitest";
import type { ReceiptFacts } from "./receipt.js";
import { reviewReceipt } from "./receipt.js";

// Synthetic post-verification inputs only. These calls exercise the T27 decision,
// never a signer, a live receipt, a database or a grant.
const scope = {
  org: "org",
  spaceId: "space",
  workId: "00000000-0000-4000-8000-000000000001",
  revision: 5,
  workState: "open",
  route: {
    routeId: "00000000-0000-4000-8000-000000000002",
    workRevision: 5,
    generation: 2,
    fence: 4,
    path: "gateway_remote",
    state: "active",
  },
  attemptId: "00000000-0000-4000-8000-000000000003",
  evidenceId: "00000000-0000-4000-8000-000000000004",
} as const;
const facts: ReceiptFacts = {
  evidenceId: scope.evidenceId,
  now: 100,
  grantExpiresAt: 130,
  producer: "producer",
  instanceId: "host",
  event: {
    org: scope.org,
    spaceId: scope.spaceId,
    workId: scope.workId,
    revision: scope.revision,
    attemptId: scope.attemptId,
    producer: "producer",
    instanceId: "host",
    kind: "progress",
    eventKey: "event",
    eventSeq: 7,
    generation: 2,
    fence: 4,
    occurredAt: 95,
    expiresAt: 110,
    bodyHash: "c".repeat(64),
    run: { path: "gateway_remote", gatewayTaskId: "task" },
  },
  previous: null,
  pinned: null,
  lastSequence: 0,
};
const event = facts.event;
const local = { ...scope, route: { ...scope.route, path: "orca_local" } } as const;
const run = { path: "orca_local", localRunId: "local", orcaSessionId: "session" } as const;

function replay() {
  const first = reviewReceipt(scope, facts);
  return {
    ...facts,
    previous: first.record,
    pinned: first.pinned,
    lastSequence: first.lastSequence,
  };
}

describe("T27 offline receipt policy", () => {
  it("pins only a remote task and makes an exact replay side-effect free after freezing", () => {
    const original = replay();
    expect(original).toMatchObject({
      previous: { receipt: "recorded" },
      lastSequence: 7,
      pinned: event.run,
    });
    const again = reviewReceipt(
      { ...scope, route: { ...scope.route, state: "unknown" } },
      { ...original, now: 111 },
    );
    expect(again).toEqual({
      record: original.previous,
      replayed: true,
      lastSequence: 7,
      pinned: event.run,
    });
  });

  it("rejects an event-key collision even when the original body digest is reused", () => {
    expect(() => reviewReceipt(scope, { ...replay(), event: { ...event, eventSeq: 8 } })).toThrow(
      expect.objectContaining({ code: "RECEIPT_CONFLICT" }),
    );
  });

  it("rejects a changed body under the same key", () => {
    expect(() =>
      reviewReceipt(scope, { ...replay(), event: { ...event, bodyHash: "d".repeat(64) } }),
    ).toThrow(expect.objectContaining({ code: "RECEIPT_CONFLICT" }));
  });

  it("revalidates authorization before returning a previous receipt", () => {
    expect(() => reviewReceipt(scope, { ...replay(), grantExpiresAt: 100 })).toThrow(
      expect.objectContaining({ code: "FORBIDDEN" }),
    );
  });

  it("does not accept a verified event for another tenant or its assignment", () => {
    expect(() => reviewReceipt({ ...scope, spaceId: "elsewhere" }, facts)).toThrow(
      expect.objectContaining({ code: "FORBIDDEN" }),
    );
    expect(() => reviewReceipt({ ...scope, attemptId: scope.workId }, facts)).toThrow(
      expect.objectContaining({ code: "FORBIDDEN" }),
    );
  });

  it("rejects mismatched producer instances even with matching runtime identifiers", () => {
    expect(() => reviewReceipt(scope, { ...facts, instanceId: "other-host" })).toThrow(
      expect.objectContaining({ code: "FORBIDDEN" }),
    );
  });

  it("binds both local identifiers on the first timely report and refuses a different session", () => {
    const first = reviewReceipt(local, { ...facts, event: { ...event, run } });
    expect(first.pinned).toEqual(run);
    expect(() =>
      reviewReceipt(local, {
        ...facts,
        pinned: first.pinned,
        lastSequence: first.lastSequence,
        event: {
          ...event,
          eventSeq: 8,
          eventKey: "next",
          run: { ...run, orcaSessionId: "different" },
        },
      }),
    ).toThrow(expect.objectContaining({ code: "RECEIPT_CONFLICT" }));
  });

  it("refuses a different remote task on a later event", () => {
    expect(() =>
      reviewReceipt(scope, {
        ...facts,
        pinned: event.run,
        lastSequence: 1,
        event: {
          ...event,
          run: { path: "gateway_remote", gatewayTaskId: "other" },
        },
      }),
    ).toThrow(expect.objectContaining({ code: "RECEIPT_CONFLICT" }));
  });

  it("does not accept local placeholders or mixed remote identifiers", () => {
    expect(() =>
      reviewReceipt(local, {
        ...facts,
        event: { ...event, run: { ...run, localRunId: "placeholder" } },
      }),
    ).toThrow(expect.objectContaining({ code: "UNVERIFIED_RECEIPT" }));
    const mixed = { ...event.run, localRunId: "unrelated" };
    expect(() => reviewReceipt(scope, { ...facts, event: { ...event, run: mixed } })).toThrow(
      expect.objectContaining({ code: "UNVERIFIED_RECEIPT" }),
    );
  });

  it.each([{ expiresAt: 100 }, { generation: 1 }, { fence: 3 }, { revision: 4 }])(
    "archives %j without fixing an identity or sequence",
    (change) => {
      expect(reviewReceipt(scope, { ...facts, event: { ...event, ...change } })).toMatchObject({
        record: { receipt: "archived" },
        lastSequence: 0,
        pinned: null,
      });
    },
  );

  it("archives late sequence numbers without rewinding the attempt", () => {
    expect(reviewReceipt(scope, { ...facts, lastSequence: 9, pinned: event.run })).toMatchObject({
      record: { receipt: "archived" },
      lastSequence: 9,
      pinned: event.run,
    });
  });

  it("a frozen route cannot resume on a new receipt", () => {
    expect(
      reviewReceipt({ ...scope, route: { ...scope.route, state: "unknown" } }, facts),
    ).toMatchObject({ record: { receipt: "archived" }, lastSequence: 0, pinned: null });
  });

  it("a receipt cannot advance an approved work order", () => {
    expect(reviewReceipt({ ...scope, workState: "approved" }, facts)).toMatchObject({
      record: { receipt: "archived" },
      lastSequence: 0,
      pinned: null,
    });
  });

  it("a future fence is a conflict, not authority to open another generation", () => {
    expect(() => reviewReceipt(scope, { ...facts, event: { ...event, fence: 5 } })).toThrow(
      expect.objectContaining({ code: "RECEIPT_CONFLICT" }),
    );
  });
});
