import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { digest } from "./history.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
export const prefix = "yansheng/governance/wave1-recheck/";
const base = resolve(root, prefix);
export const read = (path) => readFileSync(resolve(root, path));
const frozen = [
  ["wave1", 163, "d60dd26135694ae823051ef5c5db91046f317084ee729aac8a2ee1e0bf9673a8"],
  ["wave1-deploy", 19, "baddbdff5177bb42bce0d58c6147ad4b1914bc52f9429b5c3c80af0fdf44f647"],
];
export function verifyList(dir, n, hash) {
  const buf = read(`yansheng/governance/${dir}/SHA256SUMS`);
  const sha = digest(buf);
  if (hash) assert.equal(sha, hash);
  const paths = new Set();
  for (const line of buf.toString("utf8").trimEnd().split(/\r?\n/)) {
    const [expected, path] = line.split("  dev/");
    assert.match(expected, /^[a-f0-9]{64}$/);
    assert.match(path, /^(apps\/(api|worker)|packages|yansheng)\//);
    assert.ok(!path.includes("..") && !paths.has(path));
    if (!hash) assert.ok(path.startsWith(prefix));
    assert.equal(digest(read(path)), expected, path);
    paths.add(path);
  }
  if (hash) assert.equal(paths.size, n);
  else {
    const disk = readdirSync(base, { recursive: true, withFileTypes: true });
    assert.ok(disk.every((d) => d.isFile() && d.parentPath === base));
    assert.deepEqual(
      paths,
      new Set(disk.filter((d) => d.name !== "SHA256SUMS").map((d) => prefix + d.name)),
    );
  }
  return { dir, verified: paths.size, sha };
}
export function snapshot() {
  const inputs = {};
  for (const path of [
    ...[
      "access",
      "cases",
      "conversation",
      "history",
      "inputs",
      "integrate",
      "model",
      "native",
      "services",
      "training",
    ].map((f) => `${prefix}${f}.mjs`),
    "yansheng/skills/catalog.v1.json",
    "yansheng/skills/import-catalog.mjs",
    "apps/api/src/routes/company-private-chat.ts",
    "apps/api/src/routes/skills/personal-skill-training.ts",
    "apps/api/src/threads/thread-snapshot.ts",
    "packages/db/src/spaces/personal-skill-training.ts",
    "packages/adapters/src/runs/assembly/run-assembly-context.ts",
    "yansheng/governance/wave1/rehearsal/appointment-reads.mjs",
    "yansheng/governance/wave1/rehearsal/quarantine.mjs",
  ])
    inputs[path] = digest(read(path));
  return { inputs, frozen: frozen.map((entry) => verifyList(...entry)) };
}
