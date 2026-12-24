import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const hash = (b) => createHash("sha256").update(b).digest("hex");
const budgets = JSON.parse(
  readFileSync(new URL("../../checks/bundle-size.budgets.json", import.meta.url), "utf8"),
);
const forbidden =
  /cad-assets\/|file-preview\/(?:cad|bim|extra)|(?:dxf|step|ifc|msg|eml)-worker|occt-import-js|@kenjiuno\/msgreader|noto-sans-sc|dxf-parser|web-ifc\.wasm/i;

export function measure(dist) {
  const read = (file) => readFileSync(join(dist, file));
  const index = read("index.html");
  const buildId = read("build-id").toString().trim();
  const inventory = JSON.parse(read("stage-a-web.json").toString());
  if (!buildId || inventory.buildId !== buildId || inventory.flags?.VITE_TORCHLING_V3 !== "1")
    throw Error("Expected a V3 production build");
  const initial = new Map();
  const html = index.toString();
  if (forbidden.test(html) || forbidden.test(read("sw.js").toString()))
    throw Error("Unexpected eager resource");
  for (const [tag, name] of html.matchAll(/<(script|link)\b[^>]*>/gi)) {
    const attr = (key) => tag.match(new RegExp(`\\s${key}\\s*=\\s*['"]([^'"]*)['"]`, "i"))?.[1];
    const js = name.toLowerCase() === "script",
      rel = attr("rel");
    if (!js && !["modulepreload", "stylesheet"].includes(rel)) continue;
    const src = attr(js ? "src" : "href");
    if (!src && js) continue;
    if (!src || !/^\/(?:[\w.-]+\/)*[\w.-]+\.(?:js|css)$/.test(src) || src.includes(".."))
      throw Error("Invalid startup path");
    const file = src.slice(1);
    const main = js && attr("type") === "module";
    if (!initial.has(file) || main)
      initial.set(file, main ? "main" : file.endsWith(".js") ? "js" : "css");
  }
  const files = [];
  const totals = { main: 0, js: 0, startup: 0 };
  let entries = 0;
  for (const [file, kind] of initial) {
    const bytes = read(file);
    const gzip = gzipSync(bytes).length,
      sha256 = hash(bytes);
    if (
      forbidden.test(bytes.toString()) ||
      (inventory.files[file] && inventory.files[file] !== sha256)
    )
      throw Error(`Unexpected startup content ${file}`);
    if (kind === "main") {
      totals.main += gzip;
      entries++;
    }
    if (kind !== "css") totals.js += gzip;
    totals.startup += gzip;
    files.push({ file, kind, bytes: bytes.length, gzip, sha256 });
  }
  if (entries !== 1 || totals.startup === totals.js) throw Error("Incomplete startup inventory");
  return { buildId, indexSha256: hash(index), files, totals };
}
export function compare(baseline, candidate) {
  if (baseline.buildId !== candidate.buildId) throw Error("Use the same Vite build clock");
  const delta = Object.fromEntries(
    Object.keys(baseline.totals).map((k) => [k, candidate.totals[k] - baseline.totals[k]]),
  );
  const pass =
    Object.values(delta).every((n) => Number.isSafeInteger(n) && n <= 0) &&
    candidate.totals.startup <= 1000 * budgets["web-startup"];
  return { node: process.version, baseline, candidate, delta, pass };
}
if (import.meta.main) {
  const [, , base, current = "apps/web/dist"] = process.argv;
  if (!base) throw Error("Usage: node cad-startup-budget.mjs <baseline-dist> [candidate-dist]");
  const result = compare(measure(base), measure(current));
  console.log(JSON.stringify(result, null, 2));
  if (!result.pass) process.exitCode = 1;
}
