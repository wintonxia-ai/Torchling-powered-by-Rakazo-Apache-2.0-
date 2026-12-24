import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const api = join(root, "apps/api");
const guard = join(root, "scripts/stage-a/v1130/collab-guard.mjs");
const unsettled = /unsettled top-level await/i;

function run(command, args, cwd, timeout) {
  return spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    timeout,
    shell: process.platform === "win32",
    env: process.env,
  });
}

test("collab-guard source has no module-top-level await and CLI without --watch stays idle", () => {
  const source = readFileSync(guard, "utf8");
  assert.doesNotMatch(source, /^if \(import\.meta\.main[\s\S]*await /m);
  assert.match(source, /void watch\(\)\.catch\(/);
  const cli = spawnSync(process.execPath, [guard], { encoding: "utf8", timeout: 5000 });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(cli.stdout, "");
  const imported = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(guard).href)});`],
    { encoding: "utf8", timeout: 5000 },
  );
  assert.equal(imported.status, 0, imported.stderr);
});

test("default API build initializes without unsettled top-level await or exit 13", {
  timeout: 180000,
}, () => {
  const built = run("pnpm", ["--filter", "@rakazo/api", "build"], root, 180000);
  assert.equal(built.status, 0, `${built.stdout}\n${built.stderr}`);

  const indexLoad = spawnSync(process.execPath, ["--enable-source-maps", "dist/index.js"], {
    cwd: api,
    encoding: "utf8",
    timeout: 20000,
  });
  assert.notEqual(indexLoad.status, 13, indexLoad.stderr);
  assert.doesNotMatch(`${indexLoad.stdout}\n${indexLoad.stderr}`, unsettled);

  const distIndex = join(api, "dist/index.js");
  const bundled = readFileSync(distIndex, "utf8");
  const initMatch = bundled.match(/\b(init_start\d*)\(\)/);
  assert.ok(initMatch, "default API bundle is missing the start initializer");
  assert.match(initMatch[1], /^init_start\d*$/);
  assert.match(bundled, /start_exports/);
  const probe = join(api, "dist/collab-guard-init-probe.js");
  const rewritten = bundled.replace(
    /init_snapshot\(\);\r?\nvar snapshot\d+ = checkSnapshot\("api"\);[\s\S]*$/,
    `${initMatch[1]}();\n`,
  );
  assert.notEqual(rewritten, bundled, "could not isolate the bundled start initializer");
  writeFileSync(probe, rewritten);
  try {
    const initLoad = spawnSync(process.execPath, [probe], {
      cwd: api,
      encoding: "utf8",
      timeout: 20000,
    });
    assert.notEqual(initLoad.status, 13, initLoad.stderr);
    assert.equal(initLoad.status, 0, `${initLoad.stdout}\n${initLoad.stderr}`);
    assert.doesNotMatch(`${initLoad.stdout}\n${initLoad.stderr}`, unsettled);
  } finally {
    rmSync(probe, { force: true });
  }
});
