import { expect, it, vi } from "vitest";
import { OrderedFeed } from "./reducer";

const delta = (seq: number, accessEpoch = "1") => ({
  kind: "delta",
  messageId: "m",
  turnId: "A",
  text: "片段",
  seq: String(seq),
  accessEpoch,
});
it("keeps two devices on the same continuous 11-message cursor", () => {
  for (const order of [
    [1, 3, 3, 2, 4, 5, 7, 6, 8, 9, 10, 11],
    [2, 4, 1, 4, 3, 5, 6, 7, 8, 11, 9, 10],
  ]) {
    const seen: string[] = [],
      gap = vi.fn();
    const stream = new OrderedFeed("A", (v) => seen.push(v.seq), gap);
    for (const seq of order) stream.accept(delta(seq));
    expect(seen).toEqual(Array.from({ length: 11 }, (_, i) => String(i + 1)));
    expect(gap).toHaveBeenCalled();
  }
});
it.each(["debug", "conversation", "execution"])(
  "preempts buffered data and stale A to B to A promises after %s loss",
  (domain) => {
    const deliver = vi.fn(),
      feed = new OrderedFeed("A", deliver, vi.fn());
    const canPublish = feed.ticket();
    feed.accept(delta(2));
    feed.accept({ ...delta(1), turnId: "B" });
    feed.accept({ kind: "revoked", subscriptionId: "A", seq: "15", accessEpoch: "2", domain });
    feed.accept(delta(1));
    feed.accept(delta(2, "1"));
    expect(canPublish()).toBe(false);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0]?.[0].kind).toBe("revoked");
  },
);
it("orders decimal cursors beyond safe integers and refuses body on status", () => {
  const seen = vi.fn(),
    feed = new OrderedFeed("A", seen, vi.fn());
  const frame = {
    kind: "snapshot",
    subscriptionId: "A",
    seq: "9007199254740993",
    accessEpoch: "4",
    object: { id: "m", digest: "a".repeat(64), rev: "3" },
  };
  feed.accept(frame);
  feed.accept({ ...frame, accessEpoch: "3" });
  expect(seen).toHaveBeenCalledTimes(1);
  expect(() => feed.accept({ ...frame, text: "拒绝" })).toThrow();
});

it("raises the epoch floor on a gap before requesting a snapshot", () => {
  const seen = vi.fn(),
    gap = vi.fn();
  const feed = new OrderedFeed("x", seen, gap);
  const data = {
    kind: "snapshot",
    accessEpoch: "2",
    seq: "1",
    subscriptionId: "x",
    object: { id: "r", rev: "1", digest: "1".repeat(64) },
  };
  feed.accept(data);
  feed.accept(data);
  const ticket = feed.ticket();
  feed.accept({ ...data, kind: "changed", accessEpoch: "3", seq: "2" });
  expect(gap).toHaveBeenCalledWith("1");
  expect(ticket()).toBe(false);
  feed.accept({ ...data, seq: "2" });
  feed.accept({ ...data, kind: "changed", seq: "2" });
  expect(seen).toHaveBeenCalledTimes(1);
  feed.accept({ ...data, accessEpoch: "3", seq: "2" });
  expect(seen).toHaveBeenCalledTimes(2);
  expect(feed.lastAck).toBe("2");
});
it("accepts a fresh same-sequence snapshot only after an explicit resync", () => {
  const seen = vi.fn(),
    feed = new OrderedFeed("x", seen, vi.fn());
  const f = {
    kind: "snapshot",
    seq: "2",
    accessEpoch: "2",
    subscriptionId: "x",
    object: { id: "r", rev: "1", digest: "2".repeat(64) },
  };
  feed.accept(f);
  feed.accept(f);
  feed.resync();
  feed.accept(f);
  expect(seen).toHaveBeenCalledTimes(2);
});
