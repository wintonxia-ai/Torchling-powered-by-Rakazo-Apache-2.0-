import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { folderCounts } from "../folder-size.mjs";

export const owners = ["A1", "A2", "A3", "A4", "A5", "G0"];
export const sha256 = (data) => createHash("sha256").update(data).digest("hex");
export const blueprintDigest = "c9075538e39076ea32fffff11ddb4c110a3f9e761cd720c43de3ff1a54ab1e56";
const appendixDigest = "b581f7182a4a0a6bf921f26021bef16662280885f2348a35ee5931a529e7dd81";
export function ensure(ok, reason) {
  if (!ok) throw new Error(reason);
}
export function normalize(input) {
  ensure(typeof input === "string" && input === input.normalize("NFC"), "Invalid path encoding");
  const value = input.replaceAll("\\", "/");
  for (const part of value.split("/")) {
    ensure(
      part &&
        part !== "." &&
        part !== ".." &&
        !/[\p{Cc}:*?"<>|]|[. ]$|~[0-9]/u.test(part) &&
        !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part) &&
        !/^(?:\.git|node_modules)$/i.test(part),
      `Unsafe path: ${input}`,
    );
  }
  return value;
}
export function parseRules(lines) {
  return lines.map((line) => {
    const match = /^(A[1-5]|G0) (\S+)$/.exec(line);
    ensure(match, "Invalid appendix rule");
    const [, owner, raw] = match;
    const directory = raw.endsWith("/**");
    const name = normalize(directory ? raw.slice(0, -3) : raw);
    return { owner, name, directory, key: name.toLowerCase() };
  });
}
export function loadRules(blueprint) {
  let lines = JSON.parse(readFileSync(new URL("./appendix.json", import.meta.url), "utf8"));
  if (blueprint) {
    const data = readFileSync(blueprint);
    ensure(sha256(data) === blueprintDigest, "Blueprint digest mismatch");
    lines = data
      .toString("utf8")
      .split(/\r?\n/)
      .filter((line) => /^(?:A[1-5]|G0) \S+$/.test(line));
  }
  ensure(sha256(`${lines.join("\n")}\n`) === appendixDigest, "Appendix drift");
  return parseRules(lines);
}
const covers = (rule, key) => (rule.directory ? key.startsWith(`${rule.key}/`) : key === rule.key);
export function verifyStatic(rules) {
  const pairs = [];
  for (const [i, left] of owners.entries()) {
    const mine = rules.filter((r) => r.owner === left);
    ensure(mine.length > 0, `Missing owner ${left}`);
    for (const right of owners.slice(i + 1)) {
      for (const a of mine)
        for (const b of rules.filter((r) => r.owner === right)) {
          ensure(
            a.key !== b.key && !covers(a, b.key) && !covers(b, a.key),
            `Rule overlap: ${left} / ${right} / ${a.name}`,
          );
        }
      pairs.push([left, right]);
    }
  }
  return pairs;
}
export function assertOwned(rules, raw, owner, seen) {
  const name = normalize(raw),
    key = name.toLowerCase();
  ensure(!seen.has(key), `Duplicate or intersecting path: ${name}`);
  const hits = rules.filter((r) => covers(r, key));
  ensure(hits.length === 1 && hits[0].owner === owner, `Ownership violation: ${owner} / ${name}`);
  const rule = hits[0];
  ensure(
    rule.directory ? name.startsWith(`${rule.name}/`) : name === rule.name,
    `Case alias: ${name}`,
  );
  seen.set(key, owner);
  return name;
}
function regular(file) {
  const stat = lstatSync(file);
  ensure(
    !stat.isSymbolicLink() && (stat.isFile() || stat.isDirectory()),
    `Link or special entry: ${file}`,
  );
  ensure(
    realpathSync.native(file) === path.resolve(file),
    `Non-canonical path or reparse point: ${file}`,
  );
  if (stat.isFile()) ensure(stat.nlink === 1, `Hardlinked source: ${file}`);
  return stat;
}
export function checkedRoot(root) {
  const dir = path.resolve(root);
  ensure(regular(dir).isDirectory(), `Expected directory: ${dir}`);
  return dir;
}
export function checkedFile(root, relative) {
  let dir = checkedRoot(root);
  for (const segment of normalize(relative).split("/")) {
    const entries = readdirSync(dir);
    ensure(
      entries.includes(segment) &&
        entries.filter((e) => e.toLowerCase() === segment.toLowerCase()).length === 1,
      `Missing file or case alias: ${relative}`,
    );
    dir = path.join(dir, segment);
    regular(dir);
  }
  ensure(lstatSync(dir).isFile(), `Expected file: ${relative}`);
  return dir;
}
export function sourcePaths(root, overlay = false) {
  const list = [];
  const generated = new Set([
    ".git",
    "packages/db/src/generated",
    "apps/www/.astro",
    "apps/web/dist",
    "apps/desktop/dist",
    "apps/desktop/out",
    "apps/mobile/.expo",
  ]);
  function walk(folder, prefix) {
    const seen = new Set();
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const raw = prefix + entry.name;
      if (
        !overlay &&
        (generated.has(raw) ||
          /^(?:(?:(?:packages|apps)\/[^/]+|infra\/(?:updater|sandboxes\/(?:supervisor|protected-browser)))\/)?node_modules$/.test(
            raw,
          ))
      )
        continue;
      const key = entry.name.toLowerCase();
      ensure(!seen.has(key), `Case alias: ${raw}`);
      seen.add(key);
      const name = normalize(raw);
      const file = path.join(folder, entry.name);
      ensure(!entry.isSymbolicLink(), `Link: ${raw}`);
      if (entry.isDirectory()) {
        regular(file);
        walk(file, `${name}/`);
      } else {
        ensure(entry.isFile(), `Special entry: ${raw}`);
        list.push(name);
      }
    }
  }
  walk(checkedRoot(root), "");
  return list.sort();
}
export function measure(root, paths, changed) {
  const counts = folderCounts(paths);
  const folders = {};
  for (const folder of new Set([
    "yansheng/governance",
    "apps/api/src/routes",
    ...changed.map((f) => path.posix.dirname(f)),
  ])) {
    const count = counts.get(folder) ?? 0;
    ensure(count <= 40, `Folder size over 40: ${folder}`);
    folders[folder] = count;
  }
  let maxLines = 0;
  for (const name of changed) {
    if (name === "pnpm-lock.yaml" || !paths.includes(name)) continue;
    const bytes = readFileSync(checkedFile(root, name));
    if (
      !/\.(?:[cm]?[jt]sx?|sql|css|less|scss|jsonc?|ya?ml|astro|py|sh|rs|swift|kt|c|h|m|mm|prisma|ps1|html|toml|vue|svelte|go|java)$/i.test(
        name,
      ) &&
      bytes.includes(0)
    )
      continue;
    const body = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const lines = body.split(/\r\n?|\n/).length - Number(/[\r\n]$/.test(body) || !body);
    ensure(lines <= 1000, `Over 1000 lines: ${name}`);
    maxLines = Math.max(lines, maxLines);
  }
  return { folders, maxLines };
}
