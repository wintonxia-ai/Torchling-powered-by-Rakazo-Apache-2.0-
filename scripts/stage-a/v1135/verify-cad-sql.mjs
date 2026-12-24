import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const dir = "yansheng/governance/prod-install/";
const name = "49-cad-derivative-cache.sql";
const bytes = read(dir + name);
assert.equal(sha(bytes), "62be58dc2dbca8d8b8a9fb2bf365d08177f8668acbd7ca2338f877454be885bd");
const sql = bytes.toString("utf8");
const plan = read(`${dir}prod-sql-manifest.json`);
assert.equal(sha(plan), "f75a4aeb6f94901f9846dab24aa03edc23687c3df62ff6cc005167d0a304c553");
const frozen = JSON.parse(plan).steps.filter((s) => s.phase === "stage-a");
assert.equal(frozen.length, 35);
for (const step of frozen) assert.equal(sha(read(step.path)), step.sha256);
const names = ["a_doc_cad_jobs", "a_doc_cad_derivatives", "a_doc_cad_refs"];
const numbered = readdirSync(new URL(dir, root))
  .filter((n) => /^(?:[0-3]\d|4[0-8])-.*\.sql$/.test(n))
  .sort();
assert.equal(
  sha(numbered.map((n) => `${sha(read(dir + n))}  ${n}\n`).join("")),
  "1a4e4a905212ed5da0183cec6f891b50eeff9254a606c4b827c446ffae72eb9f",
);
assert.equal(
  sha(read(`${dir}install.mjs`)),
  "6e0101199e474cdf8b075b6397ed5d4ab28e55307d038526d57f3f04a6878691",
);
assert.equal(
  sha(read("yansheng/governance/stage-a/00-manifest/order.json")),
  "6867b87e16f679813b55989a2f094f375724f59e7ff7bdbf7526f62b63d19a80",
);
assert.deepEqual(
  Array.from(sql.matchAll(/CREATE TABLE torchling_governance\.(\w+)/g), (m) => m[1]),
  names,
);
assert.doesNotMatch(sql, /security\s+definer|\btruncate\b|drop\s+table|scope_token|callback_url/i);
for (const required of [
  "lock_timeout = '4s'",
  "statement_timeout = '60s'",
  "ENABLE ROW LEVEL SECURITY",
  "FORCE ROW LEVEL SECURITY",
  "AS RESTRICTIVE",
  "app.org_id",
  "app.rls_bypass",
  "ON DELETE RESTRICT",
  "pg_try_advisory_xact_lock",
])
  assert.ok(sql.includes(required), required);
const fingerprint = sql.match(/digest IS DISTINCT FROM '([a-f0-9]{64})'/)?.[1];
assert.ok(fingerprint);
const summary = {
  name,
  numbered: numbered.length,
  sha256: sha(bytes),
  frozen: frozen.length,
  fingerprint,
};
if (process.argv.includes("--apply-local")) {
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: explicit one-shot local verification outside Turbo
  const connectionString = process.env.DATABASE_MIGRATION_URL;
  const url = new URL(connectionString);
  assert.ok(
    url.hostname === "127.0.0.1" &&
      url.username === "tlowner" &&
      /^\/doc49[\w-]*$/.test(url.pathname) &&
      Number(url.port) > 0 &&
      Number(url.port) !== 53134 &&
      !url.search,
    "Use a disposable doc49 database on a dedicated loopback port",
  );
  const { Client } = createRequire(new URL("packages/db/package.json", root))("pg");
  const db = new Client({ connectionString });
  await db.connect();
  try {
    assert.equal(
      (
        await db.query(
          "select count(*) from pg_class where relnamespace='torchling_governance'::regnamespace and relname in ('a_doc_collab_rooms','a_doc_collab_members','a_doc_office_receipts') and relforcerowsecurity",
        )
      ).rows[0].count,
      "3",
    );
    const runs = [];
    for (let i = 0; i < 2; i++) {
      await db.query(sql);
      const { rows } = await db.query(
        `select relname,relowner::regrole::text as owner,relrowsecurity and relforcerowsecurity as forced,
 has_table_privilege('rakazo_app',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as app,
 has_table_privilege('rakazo_doc_engine',oid,'UPDATE,TRUNCATE,TRIGGER') as excessive,
 (select count(*) from pg_policy where polrelid=c.oid) as policies
 from pg_class c where relnamespace='torchling_governance'::regnamespace and relname=any($1::text[]) order by relname`,
        [names],
      );
      assert.equal(rows.length, 3);
      assert.ok(
        rows.every(
          (r) =>
            r.owner === "tlowner" && r.forced && !r.app && !r.excessive && Number(r.policies) === 4,
        ),
      );
      runs.push(rows);
    }
    assert.deepEqual(runs[0], runs[1]);
    // Deliberate drift exists only inside this transaction and must abort the replay.
    await db.query("begin");
    try {
      await db.query("alter table torchling_governance.a_doc_cad_refs disable row level security");
      await assert.rejects(
        db.query(sql.replace(/^BEGIN;/m, "").replace(/COMMIT;\s*$/, "")),
        /catalog drift/,
      );
    } finally {
      await db.query("rollback");
    }
    Object.assign(summary, { runs, drift: 0, rejectedDrift: true, forced: 3 });
  } finally {
    await db.end();
  }
}
console.log(JSON.stringify(summary));
