import { randomBytes, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { cadCapacity, cadIdentity, cadVictims, maxCadCache } from "./cad-cache.js";

it("separates content, org, key rotation and revision", () => {
  const secret = randomBytes(32),
    ids = [randomUUID(), randomUUID()] as const,
    d = "a".repeat(64);
  const item = (org: string, key = secret, rev = ids[1]) =>
    cadIdentity(key, 1, org, ids[0], rev, d, d, randomUUID());
  const a = item("a");
  expect(a.key).toBe(item("a").key);
  expect(item("b").tenant).not.toBe(a.tenant);
  for (const o of [item("b"), item("a", randomBytes(32)), item("a", secret, randomUUID())])
    expect(o.key).not.toBe(a.key);
  expect(() => item(" ")).toThrow();
});
it("reserves worst case plus metadata before admitting writes", () => {
  const cap = maxCadCache,
    m = 2 ** 20;
  expect(cadCapacity(cap, 72 * m, 32, 0, 100 * m)).toBe(true);
  expect(cadCapacity(cap, 72 * m, 32, 0, 100 * m, 1)).toBe(false);
  expect(cadCapacity(cap + 1, cap, 32, 0, 100 * m)).toBe(false);
  expect(cadCapacity(cap, cap, 32, 40 * m, 100 * m)).toBe(false);
});
it("honors active and pinned references and counts unknown disk use", () => {
  const e = {
    org: "a",
    key: "x",
    active: false,
    pinned: false,
    reproducible: true,
    bytes: 20,
    lastUsed: 1,
  };
  const entries = [e, { ...e, active: true, key: "y" }, { ...e, key: "z", pinned: true }];
  expect(cadVictims(entries, 30 * 86400000, 100, 60, 0).remove).toEqual([]);
  expect(cadVictims(entries, 30 * 86400000 + 1, 100, 60, 0).remove).toEqual(["x"]);
  expect(cadVictims(entries, 10, 100, 95, 30)).toMatchObject({ remove: ["x"], stop: true });
});
