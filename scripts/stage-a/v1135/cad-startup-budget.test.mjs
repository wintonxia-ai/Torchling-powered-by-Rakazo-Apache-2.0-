import assert from "node:assert/strict";
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { compare, measure } from "./cad-startup-budget.mjs";

test("rejects a single extra byte in each independent measurement", () => {
  const b = { buildId: "a", totals: { main: 500, js: 800, startup: 950 } };
  for (const k of Object.keys(b.totals))
    assert.equal(compare(b, { ...b, totals: { ...b.totals, [k]: b.totals[k] + 1 } }).pass, false);
  assert.equal(compare(b, b).pass, true);
  assert.throws(() => compare(b, { ...b, buildId: "b" }));
});
test("counts scripts, modulepreload and CSS once each with file-level gzip and flags eager engines", () => {
  const dir = mkdtempSync(join(tmpdir(), "startup-"));
  const files = {
    "stage-a-web.json": JSON.stringify({
      buildId: "1",
      flags: { VITE_TORCHLING_V3: "1" },
      files: {},
    }),
    "build-id": "1",
    "sw.js": "sw",
    "theme.js": "theme",
    "a.js": "module",
    "b.js": "chunk",
    "c.css": "style",
    "index.html":
      '<script src="/theme.js"></script><script type="module" src="/a.js"></script><link rel="modulepreload" href="/b.js"><link rel="modulepreload" href="/a.js"><link rel="stylesheet" href="/c.css">',
  };
  try {
    for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
    const total = (...names) => names.reduce((n, key) => n + gzipSync(files[key]).length, 0);
    const js = ["theme.js", "a.js", "b.js"];
    assert.deepEqual(measure(dir).totals, {
      main: total("a.js"),
      js: total(...js),
      startup: total(...js, "c.css"),
    });
    writeFileSync(join(dir, "sw.js"), "/cad-assets/abc.wasm");
    assert.throws(() => measure(dir));
  } finally {
    for (const name of Object.keys(files)) unlinkSync(join(dir, name));
    rmdirSync(dir);
  }
});
