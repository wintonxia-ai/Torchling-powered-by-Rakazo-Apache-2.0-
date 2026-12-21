import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkSql,
  verifyManifest,
} from "../../../yansheng/governance/stage-a/00-manifest/verify-manifest.mjs";
import {
  assertOwned,
  loadRules,
  measure,
  normalize,
  parseRules,
  sha256,
  verifyStatic,
} from "./paths.mjs";
import { patchPaths, reverseText, verify } from "./verify-whitelist.mjs";

const rules = loadRules();
const tempRoots = new Set();
afterEach(() => {
  function clear(dir) {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, e.name);
      if (e.isDirectory() && !e.isSymbolicLink()) clear(file);
      else unlinkSync(file);
    }
    rmdirSync(dir);
  }
  for (const root of tempRoots) {
    if (
      path.dirname(root) !== path.resolve(tmpdir()) ||
      !path.basename(root).startsWith("g0-fixture-")
    )
      throw new Error("Invalid test directory");
    clear(root);
  }
  tempRoots.clear();
});

function fixture() {
  const temp = mkdtempSync(path.join(tmpdir(), "g0-fixture-"));
  tempRoots.add(temp);
  const root = path.join(temp, "repo"),
    base = path.join(temp, "base.json");
  mkdirSync(root);
  writeFileSync(base, JSON.stringify({ files: [] }));
  function put(name, body = "export {};\n") {
    const file = path.join(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, body);
    return { path: name, before: null, after: sha256(body), op: "A" };
  }
  function pack(owner, changes) {
    const manifest = path.join(temp, `${owner}.json`);
    writeFileSync(manifest, JSON.stringify({ owner, changes }));
    return { owner, manifest };
  }
  return { root, base, put, pack, temp };
}
describe("appendix 66", () => {
  it("checks all 15 pairs, not just the five implementers", () => {
    expect(rules).toHaveLength(205);
    expect(verifyStatic(rules)).toHaveLength(15);
    expect(rules.filter((r) => r.directory)).toHaveLength(44);
    expect(normalize("a\\b")).toBe("a/b");
  });
  it.each([
    "A1 packages/contracts/package.json",
    "A1 packages/contracts/src/stage-a/x.ts",
    "A1 packages/contracts/src/**",
    "A1 packages/contracts/src/stage-A/**",
  ])("rejects static overlap %s", (entry) => {
    expect(() => verifyStatic([...rules, ...parseRules([entry])])).toThrow(/overlap/);
  });
  it.each([
    "/abs",
    "D:\\folder",
    "..\\escape",
    "a/../b",
    "a/./b",
    "a//b",
    "a/b.",
    "a/name:stream",
    "\\\\host\\share",
    "a/con.txt",
    "a/",
  ])("rejects %s", (name) => expect(() => normalize(name)).toThrow());
  it("rejects case aliases, prefix siblings and duplicate claims", () => {
    const seen = new Map();
    const name = "packages/contracts/src/stage-a/file.ts";
    assertOwned(rules, name, "G0", seen);
    for (const raw of [
      name,
      name.toUpperCase(),
      name.replace("stage-a/", "stage-ab/"),
      "packages/Contracts/package.json",
    ])
      expect(() => assertOwned(rules, raw, "G0", seen)).toThrow();
  });
  it("includes both rename paths and checks patch metadata", () => {
    const header = "diff --git a/a.ts b/b.ts\n";
    expect(patchPaths(`${header}rename from a.ts\nrename to b.ts\n`)).toEqual(["a.ts", "b.ts"]);
    expect(() => patchPaths(`${header}--- a/../../escape\n+++ b/b.ts\n`)).toThrow();
  });
  it("accepts two disjoint owners and refuses overlap, omitted paths and hash drift", () => {
    const { root, base, pack, put } = fixture();
    const a = put("packages/db/src/stage-a/access/x.ts"),
      b = put("packages/db/src/stage-a/intent/y.ts");
    const left = pack("A1", [a]),
      right = pack("A2", [b]);
    expect(verify({ root, base, bundles: [left, right] }).changed).toBe(2);
    expect(() => verify({ root, base, bundles: [left, left] })).toThrow(/intersect/);
    expect(() => verify({ root, base, bundles: [left] })).toThrow(/Unreported/);
    put(a.path, "changed");
    expect(() => verify({ root, base, bundles: [left, right] })).toThrow(/drift/);
  });

  it("reconstructs the exact prior text, including CRLF and missing final LF", () => {
    const patch =
      "a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n keep\r\n-old\n\\ No newline at end of file\n+new\n";
    expect(reverseText(patch, Buffer.from("keep\r\nnew\n"))).toBe("keep\r\nold");
    expect(() => reverseText(patch, Buffer.from("keep\r\nchanged\n"))).toThrow(/postimage/);
  });
  it("rejects nested junctions before walking outside", () => {
    const { root, base, temp } = fixture();
    const outer = path.join(temp, "external");
    mkdirSync(outer);
    symlinkSync(outer, path.join(root, "linked"), "junction");
    expect(() => verify({ root, base, bundles: [{ owner: "G0" }] })).toThrow(/Link/);
  });
  it("counts tests for length and direct source children for folder limits", () => {
    const { root, put } = fixture();
    const name = put("scripts/checks/stage-a/test.test.ts", "x\n".repeat(1001)).path;
    expect(() => measure(root, [name], [name])).toThrow(/1000/);
    expect(() =>
      measure(
        root,
        Array.from({ length: 41 }, (_, i) => `apps/api/src/routes/file${i}.ts`),
        [],
      ),
    ).toThrow(/40/);
  });
  it("returns non-zero from the real CLI on wrong owner and cross-package overlap", () => {
    const { root, base, put, pack } = fixture();
    const entry = put("packages/db/src/stage-a/access/check.ts");
    const bundle = pack("A1", [entry]);
    const cli = fileURLToPath(new URL("./verify-whitelist.mjs", import.meta.url));
    const run = (...args) =>
      execFileSync(process.execPath, [cli, "--root", root, "--base", base, ...args], {
        stdio: "pipe",
      });
    expect(() => run("--owner", "G0")).toThrow();
    expect(() =>
      run(
        "--owner",
        "A1",
        "--manifest",
        bundle.manifest,
        "--owner",
        "A2",
        "--manifest",
        pack("A2", [entry]).manifest,
      ),
    ).toThrow();
  });
});
describe("RT-18", () => {
  it.each([
    "CREATE FUNCTION x()",
    "create OR REPLACE /* x */ PROCEDURE run()",
    "create -- hi\n constraint TRIGGER t",
    "CREATE /* nested /* x */ comment */ event trigger abc",
    "DO $$ BEGIN END $$",
  ])("rejects %s", (sql) => expect(() => checkSql(sql)).toThrow());
  it("validates SQL inventory, phase order and every raw byte", () => {
    const { root, put } = fixture();
    const order = JSON.parse(
      readFileSync("yansheng/governance/stage-a/00-manifest/order.json", "utf8"),
    );
    const sql = put("10-access/01-position.sql", "CREATE TABLE fixture(id int);");
    order.files = [{ path: sql.path, sha256: sql.after }];
    put("00-manifest/order.json", JSON.stringify(order));
    expect(verifyManifest(root).verifiedFiles).toBe(1);
    order.phase1.reverse();
    put("00-manifest/order.json", JSON.stringify(order));
    expect(() => verifyManifest(root)).toThrow(/order/);
    order.phase1.reverse();
    put("00-manifest/order.json", JSON.stringify(order));
    put(sql.path, "CREATE TABLE fixture(id bigint);");
    expect(() => verifyManifest(root)).toThrow(/hash/);
    put("50-runtime/02-events.sql", "CREATE TABLE events(id int);");
    expect(() => verifyManifest(root)).toThrow(/Undeclared/);
  });
});
