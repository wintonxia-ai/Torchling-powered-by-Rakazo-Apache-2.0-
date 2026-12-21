// Run from dev after the two complete offline runs. Emit one row per occurrence,
// retaining duplicate Vitest display names and distinguishing unproven causes.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const at = (name) => new URL(name + ".json", import.meta.url);
const data = (name) => JSON.parse(readFileSync(at(name), "utf8"));
const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const before = data("../before");
const locked = data("final-snapshot");
const drift = Object.keys(locked).filter((f) => sha(f) !== locked[f]);
if (drift.length) throw Error("Frozen file changed");
const names = [
  "../finalD",
  "../finalE",
  "proxy-before",
  "proxy-after",
  "intersection",
  "controls",
  "commands",
  "full1",
  "roundA",
  "roundB",
  "path-order",
];
const detail = new Map();
const results = {};
const fileSets = {};
for (const run of names) {
  const group = data(run);
  const counts = { passed: 0, failed: 0, skipped: 0 };
  const items = {};
  const perPackage = {};
  const files = Object.keys(group).sort();
  fileSets[run] = files;
  for (const [file, v] of Object.entries(group)) {
    if (!v.errors || v.errors.length !== v.failed) throw Error("Missing test results " + file);
    const f = file.split("/dev/").at(-1);
    const pkg = f.split("/src/")[0];
    perPackage[pkg] ??= { passed: 0, failed: 0, skipped: 0 };
    const sub = perPackage[pkg];
    items[v.state] = (items[v.state] ?? 0) + 1;
    for (const k of Object.keys(counts)) {
      counts[k] += v[k];
      sub[k] += v[k];
    }
    const seen = new Map();
    v.errors.forEach((test, i) => {
      const n = (seen.get(test) ?? 0) + 1;
      seen.set(test, n);
      const key = JSON.stringify([f, test, n]);
      const entry = detail.get(key) ?? {
        file: f,
        test,
        occurrence: n,
        sameTestSourceAsFirstSnapshot: before[f] === sha(f),
        runs: [],
        diagnostics: {},
      };
      entry.runs.push(run);
      if (v.reasons?.[i]) entry.diagnostics[run] = v.reasons[i];
      detail.set(key, entry);
    });
  }
  results[run] = { tests: counts, files: items, totalFiles: files.length, perPackage };
}
for (const run of ["../finalE", "full1", "roundA", "roundB"])
  if (JSON.stringify(fileSets[run]) !== JSON.stringify(fileSets["../finalD"]))
    throw Error("File set drift");
const has = (e, r) => e.runs.includes(r);
const entries = [...detail.values()];
const group = (a, b) => {
  const both = entries.filter((e) => has(e, a) && has(e, b));
  const onlyA = entries.filter((e) => has(e, a) && !has(e, b));
  const onlyB = entries.filter((e) => has(e, b) && !has(e, a));
  return {
    both: both.length,
    files: new Set(both.map((e) => e.file)).size,
    onlyA: onlyA.length,
    onlyB: onlyB.length,
    distinctA: entries.filter((e) => has(e, a) && e.occurrence === 1).length,
    distinctB: entries.filter((e) => has(e, b) && e.occurrence === 1).length,
  };
};
const original = group("../finalD", "../finalE");
const final = group("roundA", "roundB");
const isInitial = (e) => has(e, "../finalD") || has(e, "../finalE");
const isFinal = (e) => has(e, "roundA") || has(e, "roundB");
const delta = entries.filter((e) => has(e, "../finalD") !== has(e, "../finalE"));
const stats = {
  original,
  final,
  drift,
  proxyExact:
    delta.every((e) => has(e, "proxy-before") && !has(e, "proxy-after")) &&
    delta.length === results["proxy-before"].tests.failed,
  initialUnion: entries.filter(isInitial).length,
  removed: entries.filter((e) => isInitial(e) && !isFinal(e)).length,
  finalOnly: entries.filter((e) => !isInitial(e) && isFinal(e)).length,
  finalUnion: entries.filter(isFinal).length,
};
const categories = {};
const fileSummary = {};
for (const entry of entries) {
  const e = entry,
    f = e.file;
  const reason = JSON.stringify(e.diagnostics.roundA ?? e.diagnostics.roundB ?? []);
  let kind = "unconfirmed";
  if (!isFinal(e)) {
    if (has(e, "proxy-before")) kind = "controlled-proxy";
    else if (
      has(e, "intersection") &&
      /plugin-connectors|lark-|prompt-version|computer-reuse|host-aware|child-bots|coding-agent-activity/.test(
        f,
      )
    )
      kind = "controlled-fixture-path";
    else if (has(e, "intersection") && /composio-catalog-cache/.test(f))
      kind = "controlled-promisify";
    else if (
      has(e, "intersection") &&
      /apple-container|mcp-package-installer|sandbox-conformance/.test(f)
    )
      kind = "fixture-recheck";
    else kind = "not-reproduced";
  } else if (/EPERM.*symlink/i.test(reason)) kind = "permission-symlink";
  else if (/sandbox-shell-environment.test/.test(f) && /cannot be read/.test(e.test))
    kind = "controlled-PATH-conflict";
  else if (/fcntl/.test(reason)) kind = "python-fcntl";
  else if (/outside isolated output/.test(reason)) kind = "write-boundary";
  else if (/ENAMETOOLONG|EFTYPE|spawn(Sync)? (npm|sh) ENOENT/.test(reason)) kind = "windows-exec";
  else if (/expected 438 to be (384|493)/.test(reason)) kind = "posix-mode";
  else if (/ENOENT:.*(new\\nline|and\\nnewline)/.test(reason)) kind = "windows-filename";
  else if (/mcp-connector.test|mcp-package-installer.test/.test(f) && /D:/.test(reason))
    kind = "windows-path";
  entry.classification = kind;
  categories[kind] = (categories[kind] ?? 0) + 1;
  fileSummary[f] ??= {};
  const row = fileSummary[f];
  for (const run of e.runs) row[run] = (row[run] ?? 0) + 1;
}
const payload = { results, stats, categories, fileSummary, entries };
writeFileSync(at("comparison"), JSON.stringify(payload));
console.log(JSON.stringify({ stats, categories, roundA: results.roundA, roundB: results.roundB }));
