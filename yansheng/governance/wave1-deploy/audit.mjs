import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { frozen, loadBundle, sha } from "./bundle.mjs";
import order from "./order.json" with { type: "json" };

// Offline comparison only. No connection, execution, code generation or file writes.
const bytes = (file) => readFileSync(new URL(file, import.meta.url));
export function audit() {
  const sources = bytes("../wave1/SHA256SUMS");
  assert.equal(sha(sources), frozen);
  const names = new Set();
  for (const line of sources.toString().trim().split(/\r?\n/)) {
    const [digest, name] = line.split("  dev/");
    assert.match(name, /^(apps|packages|yansheng)\/[A-Za-z0-9._/-]+$/);
    assert(!name.includes("..") && !names.has(name));
    assert.equal(sha(bytes(`../../../${name}`)), digest);
    names.add(name);
  }
  assert.equal(names.size, 163);
  const bundle = loadBundle();
  const comparisons = [];
  for (const [i, item] of order.entries()) {
    const full = bytes(`../wave1/${item.origin}`);
    assert.equal(sha(full), item.sourceSha256);
    const lines = full.toString().split("\n");
    assert.equal(lines[item.mainTo], "COMMIT;");
    const business = `${lines.slice(item.mainFrom - 1, item.mainTo).join("\n")}\n`;
    assert.equal(sha(business), item.businessSha256);
    const sql = bundle.stages[i];
    const parts = sql.split("$wave1_body$");
    assert.equal(parts.length, 3);
    assert(parts[0].endsWith(`SELECT pg_temp.wave1_stage(${i + 1}, `));
    assert.equal(parts[2], ");\n");
    assert.equal(sha(parts[1]), item.payloadSha256);
    assert(parts[1].endsWith(business));
    if (i < 5) assert.equal(parts[1].length, business.length + 1);
    else {
      const prefix = parts[1].slice(0, -business.length);
      assert(prefix.startsWith("\nDO $guard$\nBEGIN\n IF "));
      const start = lines[14].indexOf("to_regprocedure");
      assert(start > 0);
      assert.equal(
        prefix.slice("\nDO $guard$\nBEGIN\n IF ".length),
        `${lines.slice(14, 29).join("\n").slice(start)}\n`,
      );
    }
    comparisons.push({ file: item.file, bytes: Buffer.byteLength(business), equal: true });
  }
  assert.equal(comparisons.length, 6);
  return { main: sha(sources), files: names.size, bundle: bundle.id, comparisons };
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    console.log(JSON.stringify(audit()));
  } catch {
    console.error("Input comparison failed");
    process.exitCode = 1;
  }
}
