import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, parse } from "node:path";
import { after, test } from "node:test";

const temp = mkdtempSync(join(tmpdir(), "sculta-ops-test-"));
const tools = join(temp, "tools"),
  root = join(temp, "space with spaces"),
  fake = join(temp, "fixture");
mkdirSync(root);
writeFileSync(fake, "fixture");
after(() => rmSync(temp, { recursive: true, force: true }));
const sha = createHash("sha256").update("fixture").digest("hex");
const run = (...args) =>
  spawnSync(process.execPath, [join(import.meta.dirname, "sculta-mcp-setup.mjs"), ...args], {
    encoding: "utf8",
    windowsHide: true,
  });
const config = ["--print-mcp-config", "--tools-dir", tools, "--root", root];

test("verify a regular file, separating the GPL notice from stdout", () => {
  const res = run("--verify-binary", fake, "--expected-sha256", sha.toUpperCase());
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).sha256, sha);
  assert.match(res.stderr, /GPL-3\.0-or-later/);
});
test("fail closed for malformed, missing and wrong SHA-256", () => {
  for (const tail of [[], ["--expected-sha256", "abcdef"], ["--expected-sha256", "0".repeat(64)]]) {
    const result = run("--verify-binary", fake, ...tail);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
  }
});
test("an uninstalled catalog template is inert, with exactly one sandbox", () => {
  const res = run(...config);
  assert.equal(res.status, 0, res.stderr);
  const data = JSON.parse(res.stdout);
  assert.equal(data.enabled, false);
  assert.equal(data.defaultExposureMode, "catalog");
  assert.equal(data.transport, "stdio");
  assert.equal(data.command, join(tools, "sculta-mcp.exe"));
  assert.deepEqual(data.args, ["--root", root]);
  assert.deepEqual(data.env, {});
});
test("reject unbounded, repeated, absent, indirect and overlapping roots", () => {
  const link = join(temp, "redirect");
  symlinkSync(root, link, "junction");
  for (const invalid of [
    parse(root).root,
    ".",
    `${root}/../space with spaces`,
    fake,
    link,
    join(temp, "missing"),
    temp,
  ]) {
    assert.equal(run(...config.slice(0, -1), invalid).status, 1);
  }
  assert.equal(run(...config, "--root", root).status, 1);
  assert.equal(run("--print-mcp-config").status, 1);
  assert.equal(
    run("--print-mcp-config", "--root", root, "--tools-dir", import.meta.dirname).status,
    1,
  );
});
test("reject an untrusted offline archive before writing", () => {
  const res = run("--install", "--tools-dir", tools, "--archive", fake);
  assert.equal(res.status, 1);
  if (process.platform === "win32" && process.arch === "x64") assert.match(res.stderr, /SHA-256/);
  assert.equal(existsSync(tools), false);
});
test("a caller-supplied matching digest cannot register an unofficial executable", () => {
  mkdirSync(tools);
  const exe = join(tools, "sculta-mcp.exe");
  writeFileSync(exe, "fixture");
  const res = run(
    "--verify-binary",
    exe,
    "--expected-sha256",
    sha,
    "--print-mcp-config",
    "--root",
    root,
  );
  assert.equal(res.status, 1);
  assert.match(res.stderr, /SHA-256/);
  assert.equal(res.stdout, "");
});
