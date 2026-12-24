import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { readonlyRoot } from "./readonly.js";
import { createWriteWorktree, recoverWriteWorktree } from "./write-worktree.js";

let dir: string, src: string, commit: string;
const git =
  process.platform === "win32"
    ? join(process.env.ProgramFiles ?? "C:/Program Files", "Git", "cmd", "git.exe")
    : "/usr/bin/git";
function run(...args: string[]) {
  return execFileSync(
    git,
    ["-c", "user.name=fixture", "-c", "user.email=test@localhost", ...args],
    {
      cwd: src,
      encoding: "utf8",
      windowsHide: true,
      env: {
        SystemRoot: process.env.SystemRoot,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
      },
    },
  ).trim();
}
beforeEach(() => {
  dir = mkdtempSync(join(realpathSync.native(tmpdir()), "worktree-"));
  src = join(dir, "repo");
  mkdirSync(src);
  run("init", "--template=", "-q");
  writeFileSync(join(src, "file.txt"), "initial");
  writeFileSync(join(src, "AGENTS.md"), "guidance");
  run("add", "-f", ".");
  run("commit", "-qm", "base");
  commit = run("rev-parse", "HEAD");
});
afterEach(() => rmSync(dir, { recursive: true, maxRetries: 3 }));
it("uses detached private metadata, recovers the exact receipt and never modifies the original", () => {
  const root = readonlyRoot(src),
    base = readonlyRoot(dir);
  const index = readFileSync(join(src, ".git", "index"));
  writeFileSync(join(src, "file.txt"), "uncommitted");
  const one = createWriteWorktree(root, commit, git, base);
  const two = createWriteWorktree(root, commit, git, base);
  expect(one.work).not.toBe(two.work);
  expect(existsSync(join(one.work, "AGENTS.md"))).toBe(false);
  expect(readFileSync(join(one.work, "file.txt"), "utf8")).toBe("initial");
  expect(run("--git-dir=" + one.meta, "--work-tree=" + one.work, "rev-parse", "HEAD")).toBe(commit);
  writeFileSync(join(one.work, "file.txt"), "changed");
  writeFileSync(join(one.work, "new.txt"), "added");
  const receipt = one.receipt();
  expect(receipt.changes.map((c) => c.kind)).toEqual(["modify", "add"]);
  expect(JSON.stringify(receipt)).not.toContain("file.txt");
  expect(recoverWriteWorktree(root, base, receipt).receipt()).toEqual(receipt);
  expect(two.receipt().changes).toEqual([]);
  expect(() => one.release(two.cleanupId)).toThrow();
  expect(readFileSync(join(src, ".git", "index"))).toEqual(index);
  expect(readFileSync(join(src, "file.txt"), "utf8")).toBe("uncommitted");
  one.release(one.cleanupId);
  two.release(two.cleanupId);
  expect(existsSync(one.folder)).toBe(false);
});
it("rejects base drift, protected output, and linked paths on export or cleanup", () => {
  const root = readonlyRoot(src);
  expect(() => createWriteWorktree(root, "a".repeat(40), git, readonlyRoot(dir))).toThrow();
  const tree = createWriteWorktree(root, commit, git, readonlyRoot(dir));
  const link = join(tree.work, "escape");
  writeFileSync(join(tree.work, ".env"), "fake");
  expect(() => tree.receipt()).toThrow();
  unlinkSync(join(tree.work, ".env"));
  symlinkSync(src, link, "junction");
  expect(() => tree.receipt()).toThrow();
  expect(() => tree.release(tree.cleanupId)).toThrow();
  unlinkSync(link);
  tree.release(tree.cleanupId);
});
