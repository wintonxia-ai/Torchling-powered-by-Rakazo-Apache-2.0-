import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const dbRequire = createRequire(new URL("../../packages/db/package.json", import.meta.url));
const { Pool } = dbRequire("pg");
const { parseDocument } = createRequire(
  new URL("../../packages/core/package.json", import.meta.url),
)("yaml");
const org = process.env.TORCHLING_COMPANY_WORKSPACE_ORG,
  connectionString = process.env.DATABASE_URL;
if (!org || !connectionString)
  throw Error("Set the target DATABASE_URL and TORCHLING_COMPANY_WORKSPACE_ORG explicitly.");
const args = process.argv.slice(2);
const extraCatalogUrls = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--include-comfy") {
    extraCatalogUrls.push(new URL("./catalog.comfy.v1.json", import.meta.url));
  } else if (args[i] === "--extra" && args[i + 1]) {
    extraCatalogUrls.push(pathToFileURL(path.resolve(args[++i])));
  }
}
if (process.env.TORCHLING_SKILL_EXTRA_CATALOGS) {
  for (const raw of process.env.TORCHLING_SKILL_EXTRA_CATALOGS.split(",").map((s) => s.trim())) {
    if (raw) extraCatalogUrls.push(new URL(raw, import.meta.url));
  }
}
const file = new URL("./catalog.v1.json", import.meta.url);
const source = JSON.parse(await readFile(file, "utf8"));
const revisions = JSON.parse(
  await readFile(new URL("./catalog.v1.0.1.json", import.meta.url), "utf8"),
);
source.packages.push(...revisions.packages);
for (const extraUrl of extraCatalogUrls) {
  const extra = JSON.parse(await readFile(extraUrl, "utf8"));
  if (Array.isArray(extra.packages)) source.packages.push(...extra.packages);
}
const sha = (text) => createHash("sha256").update(text).digest("hex");
const yaml = (text) => {
  const doc = parseDocument(text, { uniqueKeys: true });
  assert.equal(doc.errors.length, 0);
  return doc.toJS({ maxAliasCount: 0 });
};
assert.equal(sha(source.guide), source.guideDigest);
const keys = new Set();
for (const p of source.packages) {
  const key = p.id + "@" + p.version;
  assert(!keys.has(key), key);
  keys.add(key);
  assert.equal(
    sha(JSON.stringify(Object.entries(p.files).map(([name, text]) => [name, sha(text)]))),
    p.digest,
  );
  assert.deepEqual(yaml(p.files["manifest.yaml"]), p.manifest);
  const spec = yaml(p.files["tests/test-cases.yaml"]);
  assert.deepEqual(spec.test_cases, p.cases);
  assert.equal(spec.skill_id, p.id);
  assert.equal(spec.version, p.version);
  assert.equal(p.id, p.manifest.skill_id);
  assert.equal(p.version, p.manifest.version);
  assert.equal(p.name, p.manifest.name);
  assert.equal(p.slug, p.manifest.name_en);
  assert.equal(p.description, p.manifest.metadata.description);
  assert.equal(p.category, p.manifest.metadata.category);
  if (
    p.manifest.constraints.may_change_role ||
    p.manifest.constraints.may_grant_permission ||
    p.manifest.constraints.may_approve_operation
  )
    assert(
      p.findings.some((f) => f.level === "block"),
      "Undeclared authority finding in " + key,
    );
  if (p.manifest.activation.mode === "mandatory" && p.manifest.dependencies.policies.length === 0)
    assert(
      p.findings.some((f) => f.code === "policy" && f.level === "block"),
      "Missing policy finding in " + key,
    );
}
const pool = new Pool({ connectionString, max: 1 });
const client = await pool.connect();
try {
  await client.query("BEGIN");
  assert.equal(
    (
      await client.query("SELECT 1 FROM torchling_governance.company_workspaces WHERE org=$1", [
        org,
      ])
    ).rowCount,
    1,
    "Target org is not registered in Torchling",
  );
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtextextended('torchling-skill-catalog-import',0))",
  );
  for (const ddl of ["skill-center.sql", "role-skills.sql"])
    await client.query(await readFile(new URL(ddl, import.meta.url), "utf8"));
  for (const p of source.packages) {
    await client.query(
      "INSERT INTO torchling_governance.skill_center_versions(org,skill,version,digest,package) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
      [org, p.id, p.version, p.digest, p],
    );
    const { rows } = await client.query(
      "SELECT digest=$4 AND package=$5::jsonb AS identical FROM torchling_governance.skill_center_versions WHERE org=$1 AND skill=$2 AND version=$3",
      [org, p.id, p.version, p.digest, p],
    );
    assert.equal(
      rows[0]?.identical,
      true,
      p.id + " already exists at this version with different content",
    );
  }
  await client.query(
    "INSERT INTO torchling_governance.skill_center_guides(org,digest,title,content) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
    [org, source.guideDigest, "Skill Engineering · 技能工程方法", source.guide],
  );
  await client.query("COMMIT");
  console.log(
    "Imported and verified " +
      source.packages.length +
      " official version snapshots for " +
      org +
      ".",
  );
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await pool.end();
}
