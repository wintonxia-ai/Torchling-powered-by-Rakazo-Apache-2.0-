import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertOwned,
  checkedFile,
  checkedRoot,
  ensure,
  loadRules,
  measure,
  normalize,
  owners,
  sha256,
  sourcePaths,
  verifyStatic,
} from "./paths.mjs";

const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const hash = (file) => sha256(readFileSync(file));
const git = (root, ...args) =>
  execFileSync("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "-C", root, ...args], {
    maxBuffer: 1 << 27,
    stdio: ["ignore", "pipe", "pipe"],
  });
const fingerprint = (files) =>
  sha256(
    [...files.keys()]
      .sort()
      .map((name) => `${files.get(name)}  ${name}\n`)
      .join(""),
  );
function baseline(root, base, paths) {
  const before = new Map(),
    after = new Map();
  if (base) {
    checkedFile(path.dirname(base), path.basename(base));
    const manifest = json(base);
    const aliases = new Set();
    for (const row of manifest.files) {
      const name = normalize(row.path);
      ensure(
        !aliases.has(name.toLowerCase()) && /^[0-9a-f]{64}$/.test(row.sha256),
        `Invalid baseline entry: ${name}`,
      );
      aliases.add(name.toLowerCase());
      before.set(name, row.sha256);
    }
    if (manifest.treeSha256)
      ensure(manifest.treeSha256 === fingerprint(before), "Base fingerprint mismatch");
    for (const name of paths) after.set(name, hash(path.join(root, name)));
  } else {
    // Compare raw bytes, including ignored source additions and both sides of renames.
    const tracked = git(root, "ls-tree", "-rz", "HEAD").toString().split("\0").filter(Boolean);
    const blobs = new Map();
    for (const record of tracked) {
      const [meta, name] = record.split("\t");
      ensure(/^100(?:644|755) blob /.test(meta), "Non-regular base entry");
      blobs.set(normalize(name), meta.split(" ")[2]);
    }
    const existing = new Set(paths);
    for (const name of paths) {
      const bytes = readFileSync(path.join(root, name));
      const oid = gitBlob(bytes, blobs.get(name)?.length === 64 ? "sha256" : "sha1");
      if (oid === blobs.get(name)) continue;
      after.set(name, sha256(bytes));
      if (blobs.has(name)) before.set(name, sha256(git(root, "cat-file", "blob", blobs.get(name))));
    }
    for (const [name, oid] of blobs)
      if (!existing.has(name)) before.set(name, sha256(git(root, "cat-file", "blob", oid)));
  }
  const delta = new Map();
  for (const name of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(name) ?? null,
      b = after.get(name) ?? null;
    if (a !== b) delta.set(name, { before: a, after: b, op: !a ? "A" : !b ? "D" : "M" });
  }
  return { delta, before, after };
}

function gitBlob(data, algorithm) {
  return createHash(algorithm).update(`blob ${data.length}\0`).update(data).digest("hex");
}

// --reverse --check alone proves the postimage can be patched. Reconstruct the
// preimage in memory too: even deleted lines and missing final LFs must agree.
export function reverseText(block, afterBytes) {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const after = decoder.decode(afterBytes).match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const before = [];
  const hunks = block.split(/^@@ /m).slice(1);
  let index = 0;
  for (const hunk of hunks) {
    const [range, ...lines] = hunk.split("\n");
    const match = /^-(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(range);
    ensure(match, "Invalid hunk");
    const count = Number(match[4] ?? 1),
      target = Number(match[3]) - Number(count > 0);
    ensure(index <= target && target <= after.length, "Invalid hunk offset");
    while (index < target) before.push(after[index++]);
    for (const [i, line] of lines.entries()) {
      if (!line || line === "\\ No newline at end of file") continue;
      const data = line.slice(1) + (lines[i + 1] === "\\ No newline at end of file" ? "" : "\n");
      ensure([" ", "+", "-"].includes(line[0]), "Invalid patch line");
      if (line[0] !== "-") ensure(after[index++] === data, "Patch postimage drift");
      if (line[0] !== "+") before.push(data);
    }
    ensure(index === target + count, "Invalid hunk range");
  }
  return before.join("") + after.slice(index).join("");
}
export function patchPaths(text, compare) {
  const blocks = text.split(/^diff --git /m);
  ensure(blocks.shift() === "" && blocks.length > 0, "Expected git patch");
  const names = [];
  for (const block of blocks) {
    const [line] = block.split(/\r?\n/, 1);
    const header = /^a\/(.+?) b\/(.+)$/.exec(line);
    ensure(header, "Unrecognized patch header");
    const from = normalize(header[1]),
      to = normalize(header[2]);
    ensure(
      !/^(?:(?:new|old|deleted file|new file) mode (?!100(?:644|755))|copy (?:from|to) |GIT binary patch|Binary files )/m.test(
        block,
      ),
      "Unsupported patch entry",
    );
    const metadata = block.split(/^@@ /m, 1)[0];
    for (const [, prefix, raw] of metadata.matchAll(
      /^(--- |\+\+\+ |rename from |rename to )([^\r\n]+)$/gm,
    )) {
      if (raw === "/dev/null") continue;
      const expected = prefix === "--- " || prefix === "rename from " ? from : to;
      const value = prefix === "--- " || prefix === "+++ " ? raw.slice(2) : raw;
      ensure(normalize(value) === expected, "Inconsistent patch path");
    }
    compare?.(from, to, block);
    if (from !== to) names.push(from);
    names.push(to);
  }
  return names;
}
function readBundle(root, bundle, actual) {
  const { manifest, patch } = bundle;
  let rows,
    patchFile = patch;
  if (manifest) {
    ensure(!lstatSync(manifest).isSymbolicLink(), "Linked manifest");
    const directory = lstatSync(manifest).isDirectory();
    if (!directory) checkedFile(path.dirname(manifest), path.basename(manifest));
    const location = directory ? checkedFile(manifest, "manifest.json") : manifest;
    const doc = json(location);
    ensure(!doc.owner || doc.owner === bundle.owner, "Wrong manifest owner");
    rows = doc.changes;
    ensure(Array.isArray(rows) && rows.length, "Empty manifest");
    const byName = new Map(rows.map((r) => [normalize(r.path), r]));
    for (const [name, row] of byName) {
      const current = actual.get(name);
      ensure(
        current &&
          row.before === current.before &&
          row.after === current.after &&
          (!row.op || row.op === current.op),
        `Hash or operation drift: ${name}`,
      );
    }
    if (directory) {
      const overlay = path.join(manifest, "files");
      if (existsSync(overlay)) {
        const listed = sourcePaths(overlay, true);
        ensure(
          listed.length === rows.filter((r) => r.after !== null).length,
          "Missing or additional overlay files",
        );
        for (const name of listed)
          ensure(
            byName.get(name)?.after === hash(checkedFile(overlay, name)),
            `Overlay drift: ${name}`,
          );
      }
      if (!patchFile && existsSync(path.join(manifest, "forward.patch")))
        patchFile = checkedFile(manifest, "forward.patch");
    }
    if (patchFile && doc.patches?.forward?.sha256)
      ensure(hash(patchFile) === doc.patches.forward.sha256, "Patch hash drift");
  }
  if (patchFile) {
    ensure(!lstatSync(patchFile).isSymbolicLink(), "Linked patch");
    checkedFile(path.dirname(patchFile), path.basename(patchFile));
    const names = patchPaths(readFileSync(patchFile, "utf8"), (from, to, block) => {
      const old = actual.get(from),
        next = actual.get(to);
      ensure(old && next, "Patch contains unreported paths");
      const bytes = next.after ? readFileSync(checkedFile(root, to)) : Buffer.alloc(0);
      const original = reverseText(block, bytes);
      ensure(
        old.before ? sha256(original) === old.before : original.length === 0,
        "Patch preimage drift",
      );
    });
    if (rows)
      ensure(
        JSON.stringify(names.sort()) === JSON.stringify(rows.map((r) => normalize(r.path)).sort()),
        "Patch and manifest diverged",
      );
    git(
      root,
      "apply",
      "--reverse",
      "--check",
      "--whitespace=nowarn",
      "--",
      path.resolve(patchFile),
    );
    return names;
  }
  return rows ? rows.map((r) => r.path) : [...actual.keys()];
}
export function verify({ root = process.cwd(), base, blueprint, bundles }) {
  root = checkedRoot(root);
  const rules = loadRules(blueprint),
    pairs = verifyStatic(rules);
  const paths = sourcePaths(root);
  const { delta, before, after } = baseline(root, base, paths);
  const seen = new Map();
  ensure(bundles.length > 0 && delta.size > 0, "Missing owner or empty diff");
  for (const bundle of bundles) {
    ensure(owners.includes(bundle.owner), "Unknown owner");
    ensure(
      bundles.length === 1 || bundle.manifest || bundle.patch,
      "Specify one manifest or patch per owner",
    );
    const list = readBundle(root, bundle, delta);
    for (const raw of list) {
      const name = assertOwned(rules, raw, bundle.owner, seen);
      ensure(delta.has(name), `No matching change: ${name}`);
      if (delta.get(name).after) checkedFile(root, name);
    }
  }
  ensure(seen.size === delta.size, "Unreported changes in integration tree");
  const stats = measure(root, paths, [...delta.keys()]);
  return {
    rules: rules.length,
    staticPairs: pairs.length,
    staticIntersections: 0,
    actualIntersections: 0,
    changed: delta.size,
    ...stats,
    ...(base ? { baseSha256: fingerprint(before), treeSha256: fingerprint(after) } : {}),
  };
}
export function argumentsFor(args) {
  const options = { bundles: [] };
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index],
      value = args[index + 1];
    ensure(value && !value.startsWith("--"), "Missing option value");
    if (flag === "--owner") options.bundles.push({ owner: value });
    else if (["--root", "--base", "--blueprint"].includes(flag)) options[flag.slice(2)] = value;
    else if (["--manifest", "--patch"].includes(flag) && options.bundles.length) {
      const bundle = options.bundles.at(-1),
        key = flag.slice(2);
      ensure(!bundle[key], "Repeated input");
      bundle[key] = value;
    } else throw new Error(`Unexpected option: ${flag}`);
  }
  return options;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(verify(argumentsFor(process.argv.slice(2)))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
