import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isTestFile } from "./file-kinds.mjs";
import { loadRules } from "./ratchets.mjs";

const base = process.argv[2] ?? "HEAD";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const rules = await loadRules();
const files = git("diff", "--name-only", "--diff-filter=ACMR", base, "--")
  .trim()
  .split("\n")
  .filter(Boolean);
if (!files.length) throw Error("Pass the VS-0..VS-3 baseline commit as argument");
const known = new Set(git("ls-tree", "-r", "--name-only", base).split("\n"));
const required = [
  "no-middot-join",
  "no-control-height-classes",
  "no-raw-timers-and-listeners-in-components",
  "no-native-select-in-web",
  "max-file-lines",
];
let failures = 0;
let production = 0;
const lines =
  /#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b|window\.confirm|\x3cselect\b|\x3ciframe\b|:8446|\/api\/v4\/stt|SpeechRecognition/i;
for (const file of files) {
  const text = readFileSync(file, "utf8");
  const old = known.has(file) ? git("show", `${base}:${file}`) : "";
  if (file.startsWith("apps/web/src/") && !isTestFile(file)) {
    production++;
    if (lines.test(text)) {
      console.error(file, "static red line");
      failures++;
    }
  }
  for (const rule of rules.filter((r) => r.matches(file))) {
    const before = rule.hits(old, file).length;
    const hits = rule.hits(text, file);
    if (hits.length > before) {
      console.error(
        file,
        rule.name,
        before,
        "=>",
        hits.length,
        hits.map((h) => h.line),
      );
      failures++;
    }
  }
}
if (!required.every((name) => rules.some((rule) => rule.name === name)))
  throw Error("Missing required rule");
console.log(
  files.length,
  "changed files,",
  rules.length,
  "ratchets,",
  production,
  "production web files,",
  failures,
  "regressions",
);
const dist = "apps/web/dist/";
if (existsSync(`${dist}index.html`)) {
  const html = readFileSync(`${dist}index.html`, "utf8");
  const panes = readdirSync(`${dist}assets`).filter(
    (n) =>
      n.endsWith(".js") &&
      readFileSync(`${dist}assets/${n}`, "utf8").includes("visual-companion-pane"),
  );
  if (!panes.length || panes.some((name) => html.includes(name)))
    throw Error("Missing independent companion chunk or eagerly loaded");
  console.log("Deferred companion", panes);
}
if (failures) process.exitCode = 1;
