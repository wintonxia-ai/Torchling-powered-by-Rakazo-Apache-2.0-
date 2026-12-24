import assert from "node:assert/strict";
import { test } from "node:test";
import { safeProjection, status } from "./sync-skills.mjs";

test("SSOT drift is distinct from source rejection", () => {
  assert.equal(status("a\r\n", "a\n"), 0);
  assert.equal(status("a", "b"), 2);
  const item = {
    skill: "local",
    name: "guide",
    revision: "1",
    body: "check",
    runtime_capability: "local-harness",
  };
  assert.equal(safeProjection(item, "local", () => false).cloudSha256, null);
  assert.throws(() => safeProjection(item, "local", () => true), /L0/);
  assert.throws(
    () => safeProjection({ ...item, body: "file:///sensitive" }, "local", () => false),
    /L0/,
  );
});
