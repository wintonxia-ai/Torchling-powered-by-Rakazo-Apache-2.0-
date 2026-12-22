import { existsSync, lstatSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { verifyManifest } from "../../../yansheng/governance/stage-a/00-manifest/verify-manifest.mjs";
import { cli, ensure, equal, hex, options, record, regular, sha256, webGate } from "./web-gate.mjs";

export const validId = (value) =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(value);
export function exact(obj, names) {
  ensure(
    obj &&
      typeof obj === "object" &&
      !Array.isArray(obj) &&
      Object.keys(obj).length === names.length &&
      names.every((k) => Object.hasOwn(obj, k)),
    "inventory mismatch",
  );
}
function directory(path, items) {
  ensure(lstatSync(path).isDirectory() && realpathSync.native(path) === resolve(path));
  const names = readdirSync(path);
  ensure(
    names.length === items.length && items.every((i) => names.includes(i)),
    "unexpected release contents",
  );
}
export const entries = [
  "api.js",
  "worker.js",
  "health-check.js",
  "api.json",
  "worker.json",
  "Caddyfile.prod",
  "docker-compose.prod.yml",
];
export function sqlInventory(path) {
  const { verifiedFiles } = verifyManifest(path);
  ensure(verifiedFiles === 35);
  const order = regular(join(path, "00-manifest/order.json"));
  const sql = JSON.parse(order.toString("utf8")).files;
  ensure(sql.length === verifiedFiles);
  return {
    orderSha256: sha256(order),
    verifierSha256: sha256(regular(join(path, "00-manifest/verify-manifest.mjs"))),
    sql,
  };
}
export function buildInventory(root) {
  const archive = join(root, "archive"),
    app = join(root, "app"),
    web = join(root, "web");
  const old = existsSync(archive);
  directory(root, ["metadata.json", "app", "web", "stage-a", ...(old ? ["archive"] : [])]);
  directory(app, entries);
  const meta = regular(join(root, "metadata.json"));
  const m = JSON.parse(meta.toString("utf8"));
  exact(m, ["releaseId", "target", "gitSha", "configVersion", "previous", "images"]);
  exact(m.previous, ["releaseId", "sha256"]);
  exact(m.images, ["api", "worker", "web", "edge"]);
  ensure(
    [m.releaseId, m.target, m.configVersion, m.previous.releaseId].every(validId) &&
      m.releaseId !== m.previous.releaseId &&
      hex(m.previous.sha256),
  );
  ensure(
    typeof m.gitSha === "string" &&
      /^[a-f0-9]{40}$/.test(m.gitSha) &&
      Object.values(m.images).every(
        (v) => typeof v === "string" && /^sha256:[a-f0-9]{64}$/.test(v),
      ),
  );
  const assets = webGate(web, old ? archive : undefined);
  ensure(!old || assets.archive.length);
  const files = new Map(assets.files.map((v) => [v.path, v]));
  for (const path of ["index.html", "sw.js", "build-id", "stage-a-web.json"])
    ensure(files.get(path)?.size > 0);
  for (const suffix of [".js", ".css"])
    ensure(
      assets.files.some(
        (f) => f.path.startsWith("assets/") && f.path.endsWith(suffix) && f.size > 0,
      ),
    );
  const webBuildId = regular(join(web, "build-id")).toString().trim();
  const inventory = JSON.parse(regular(join(web, "stage-a-web.json")).toString("utf8"));
  ensure(validId(webBuildId) && inventory.buildId === webBuildId);
  exact(inventory.flags, ["VITE_TORCHLING_V3"]);
  ensure(
    inventory.flags.VITE_TORCHLING_V3 === "1" &&
      Array.isArray(inventory.testFlags) &&
      inventory.testFlags.length === 0,
  );
  ensure(Object.keys(inventory.files).length);
  for (const [name, digest] of Object.entries(inventory.files))
    ensure(equal(files.get(name)?.sha256, digest), "web inventory mismatch");
  const application = entries.map((name) => {
    const data = regular(join(app, name));
    ensure(data.length);
    if (name.endsWith(".json")) {
      const plan = JSON.parse(data.toString("utf8"));
      ensure(
        plan.profile === "production" &&
          equal(plan.webManifestDigest, files.get("stage-a-web.json").sha256),
        "plan binding mismatch",
      );
    }
    return record(name, data);
  });
  return {
    schemaVersion: 1,
    ...m,
    metadataSha256: sha256(meta),
    webBuildId,
    ...assets,
    application,
    ...sqlInventory(join(root, "stage-a")),
  };
}
if (import.meta.main)
  await cli("inventory", () => {
    const { root, out } = options(["root", "out"]);
    const dir = realpathSync.native(root),
      dest = realpathSync.native(dirname(resolve(out)));
    ensure(dest !== dir && !dest.startsWith(dir + sep));
    const manifest = buildInventory(dir),
      data = JSON.stringify(manifest) + "\n";
    writeFileSync(out, data, { flag: "wx", mode: 0o600 });
    return {
      releaseId: manifest.releaseId,
      webBuildId: manifest.webBuildId,
      sha256: sha256(data),
      assets: manifest.files.length,
      sql: manifest.sql.length,
    };
  });
