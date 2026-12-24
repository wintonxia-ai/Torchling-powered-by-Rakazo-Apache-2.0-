import { expect, it } from "vitest";
import { CadQueue } from "./cad-queue.js";

const member = (org: string, ticket: string) => ({ org, doc: "d", ticket, expires: 1e7 });
it("keeps one turn per tenant and bounds pending work", () => {
  const q = new CadQueue(2);
  const a = q.submit("x", member("one", "a"), 0);
  q.submit("z", member("one", "b"), 0);
  expect(q.submit("full", member("one", "a"), 0)).toBeUndefined();
  const b = q.submit("x", member("two", "c"), 0);
  expect(q.next(1)).toBe(a);
  expect(q.next(2)).toBe(b);
  expect(q.next(3)?.key).toBe("z");
});
it("deduplicates only a matching source within a tenant, retains every subscriber until the last leaves", () => {
  const q = new CadQueue();
  const a = q.submit("x", member("one", "a"), 0);
  if (!a) throw Error();
  expect(q.submit("x", member("one", "b"), 0)).toBe(a);
  q.release(a, "a");
  expect(a.abort.signal.aborted).toBe(false);
  q.release(a, "b");
  expect(a.abort.signal.aborted).toBe(true);
  expect(q.next(1)).toBeUndefined();
});
it("expires old waits without dispatch", () => {
  const q = new CadQueue();
  const a = q.submit("x", member("one", "a"), 0);
  expect(q.next(180001)).toBeUndefined();
  expect(a?.job.status).toBe("blocked");
});
