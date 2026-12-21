import { createHash } from "node:crypto";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { readonlyRoot, snapshotReadonly } from "./readonly.js";

const name = "codex-code-mode-host.exe";
const engine = Buffer.from("fixture engine");
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(realpathSync.native(tmpdir()), "companion-"));
  mkdirSync(join(dir, "work"));
  mkdirSync(join(dir, "bin"));
});
afterEach(() => rmSync(dir, { recursive: true, maxRetries: 3 }));

function stage(empty: boolean, sha256?: string) {
  return snapshotReadonly(readonlyRoot(join(dir, "work")), engine, empty, {
    install: readonlyRoot(join(dir, "bin")),
    sha256,
  });
}

it("stages a multi-chunk sibling outside the workspace for both probe and execution", () => {
  const bytes = Buffer.alloc(1024 * 1024 + 19, 23);
  bytes[bytes.length - 1] = 95;
  const hash = createHash("sha256").update(bytes).digest("hex");
  writeFileSync(join(dir, "bin", name), bytes);
  writeFileSync(join(dir, "work", name), "untrusted");
  for (const empty of [true, false]) {
    const snapshot = stage(empty, empty ? undefined : hash);
    try {
      expect(snapshot.companionDigest).toBe(hash);
      expect(readFileSync(join(snapshot.folder, name)).equals(bytes)).toBe(true);
      expect(readdirSync(snapshot.work)).toEqual(empty ? [] : [name]);
    } finally {
      snapshot.release();
    }
    expect(existsSync(snapshot.folder)).toBe(false);
  }
});

it("rejects a missing companion even if the workspace contains a namesake", () => {
  writeFileSync(join(dir, "work", name), "untrusted");
  expect(() => stage(false)).toThrow();
});

it("rejects a hard-linked executable even with a matching digest", () => {
  const source = join(dir, "other");
  writeFileSync(source, engine);
  linkSync(source, join(dir, "bin", name));
  expect(() => stage(false, createHash("sha256").update(engine).digest("hex"))).toThrow(
    "unsafe resource",
  );
});

it("rejects a replacement between admission and execution when no external pin was set", () => {
  const source = join(dir, "bin", name);
  writeFileSync(source, "original");
  const probe = stage(true);
  probe.release();
  writeFileSync(source, "modified");
  expect(() => stage(false, probe.companionDigest)).toThrow("unapproved code-mode host");
});
