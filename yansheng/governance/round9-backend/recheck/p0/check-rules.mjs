// From dev. Keep the original rules, file matchers and baselines. Do not invoke the Git enumerator.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { loadRules, readBaseline, scan, violations } = await import(
  pathToFileURL(resolve("scripts/checks/ratchets.mjs")).href
);
const list = execFileSync(
  "rg",
  [
    "--files",
    "--hidden",
    "-g",
    "!**/.git/**",
    "-g",
    "!**/node_modules/**",
    "-g",
    "!**/round9-backend/**/tmp/**",
  ],
  { encoding: "utf8", maxBuffer: 33554432 },
);
const files = list.trim().replaceAll("\\", "/").split(/\r?\n/);
const rules = await loadRules();
const found = scan(rules, files);
const results = rules.map((rule) => ({
  rule: rule.name,
  offenders: violations(readBaseline(rule), found.get(rule.name)),
}));
const failures = results.filter((r) => r.offenders.length);
writeFileSync(
  new URL("./rules.json", import.meta.url),
  JSON.stringify({ files: files.length, results }),
);
console.log(JSON.stringify({ files: files.length, rules: rules.length, failures }));
if (rules.length !== 34 || failures.length) process.exitCode = 1;
