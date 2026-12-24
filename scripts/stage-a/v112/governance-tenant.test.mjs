import assert from "node:assert/strict";
import { hash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import {
  consumeCreation,
  issueCreation,
} from "../../../packages/db/src/stage-a/evolution/creation-ledger.ts";
import {
  compilePublishedPolicy,
  readPublishedPolicy,
} from "../../../packages/db/src/stage-a/evolution/policy-artifacts.ts";

const { Client } = createRequire(new URL("../../../packages/db/package.json", import.meta.url))(
  "pg",
);
const pgPort = Number(process.argv[2]);
const schema = "torchling_governance.";
const fixture = "v112b_fixture";
async function tx(role, fn, org = "org1", owner = "alice", space = "home") {
  assert.ok(Number.isInteger(pgPort) && pgPort >= 62000 && pgPort < 65000);
  const db = new Client({ host: "127.0.0.1", port: pgPort, database: fixture, user: "postgres" });
  await db.connect();
  try {
    await db.query("BEGIN");
    assert.equal(
      (await db.query("SHOW server_version_num")).rows[0].server_version_num.slice(0, 2),
      "15",
    );
    assert.ok(["rakazo_app", "rakazo_stage_a_evolution"].includes(role));
    await db.query("SET LOCAL ROLE " + role);
    await db.query(
      "SELECT set_config('app.org_id',$1,true),set_config('app.user_id',$2,true),set_config('app.space_id',$3,true),set_config('app.rls_bypass','off',true)",
      [org, owner, space],
    );
    const result = await fn(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    await db.end();
  }
}
const app = "rakazo_app",
  evo = "rakazo_stage_a_evolution";
const facts = (kind, space = "home") => ({
  org: "org1",
  space,
  owner: "alice",
  proposal: randomUUID(),
  kind,
  permissions: hash("sha256", "permissions"),
  preview: hash("sha256", "preview"),
  effectKey: randomUUID(),
  timeZone: "Asia/Shanghai",
});
const ticket = (f) => tx(evo, (db) => issueCreation(db, f), f.org, f.owner, f.space);
const apply = (f, token, fail = false) =>
  tx(
    evo,
    async (db) => {
      const complete = await consumeCreation(db, f, token, randomUUID());
      if (fail) throw Error("rollback");
      await complete("fixture:" + f.proposal);
    },
    f.org,
    f.owner,
    f.space,
  );
test("only a first-ever administrator seed is eligible, even under concurrent onboarding", async () => {
  const seed = (org, owner) =>
    tx(
      app,
      async (db) =>
        (await db.query("SELECT " + schema + "seed_standard_if_empty($1) AS changed", [org]))
          .rows[0].changed,
      org,
      owner,
    );
  assert.deepEqual((await Promise.all([seed("org1", "alice"), seed("org1", "alice")])).sort(), [
    false,
    true,
  ]);
  assert.equal(await seed("org2", "bob"), false);
  assert.equal(await seed("org3", "alice"), false);
  await assert.rejects(seed("org1", "eve"), { code: "42501" });
  const view = (org, owner) =>
    tx(
      app,
      async (db) => (await db.query("SELECT * FROM " + schema + "policy_current_v1")).rows,
      org,
      owner,
    );
  const [row] = await view("org1", "alice");
  assert.equal(row.content.length, 560);
  assert.equal(
    hash("sha256", row.content),
    "15a0b3b388223b286304006158727b3e32a6037edda0ae24ac3cbbd7c3dc459d",
  );
  assert.equal(row.compiled_digest.replaceAll("\n", "").length, 240);
  assert.equal((await view("org2", "bob"))[0].enabled, false);
  assert.deepEqual(await view("org2", "alice"), []);
  assert.deepEqual(await view("", "alice"), []);
});
test("single-use organization receipts, rollback, no extra Bot charge, shared last Bot slot", async () => {
  const a = facts("organization"),
    b = facts("organization");
  const ta = await ticket(a),
    tb = await ticket(b);
  await assert.rejects(apply({ ...a, preview: "a".repeat(64) }, ta.token), /过期/);
  await assert.rejects(apply(a, ta.token, true), /rollback/);
  const race = await Promise.allSettled([apply(a, ta.token), apply(b, tb.token)]);
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(race.find((r) => r.status === "rejected").reason.code, "META_DAILY_LIMIT");
  await assert.rejects(
    race[0].status === "fulfilled" ? apply(a, ta.token) : apply(b, tb.token),
    /过期/,
  );
  for (const remaining of [3, 2]) {
    const f = facts("bot");
    const t = await ticket(f);
    assert.equal(t.remaining, remaining);
    await apply(f, t.token);
  }
  const bots = await Promise.allSettled(
    ["team1", "team2"].map(async (space) => {
      const f = facts("bot", space);
      await apply(f, (await ticket(f)).token);
    }),
  );
  assert.equal(bots.filter((r) => r.status === "fulfilled").length, 1);
  const count = (table, org, owner, space) =>
    tx(
      evo,
      async (db) => (await db.query("SELECT count(*)::int AS n FROM " + schema + table)).rows[0].n,
      org,
      owner,
      space,
    );
  assert.equal(await count("meta_creation_daily", "org2", "bob", "home"), 0);
  assert.equal(await count("meta_creation_daily", "org1", "alice", "team2"), 2);
  assert.equal(await count("meta_creation_confirmations", "org1", "eve", "home"), 0);
  assert.equal(await count("meta_creation_effects", "org1", "alice", "elsewhere"), 0);
});

test("industry is first-write-wins, and ordinary members cannot select a profile", async () => {
  const set = (value, owner = "alice") =>
    tx(
      app,
      async (db) => {
        await db.query(
          "INSERT INTO torchling_governance.company_onboarding_profiles(org,industry,selected_by) VALUES ('org1',$1,$2) ON CONFLICT(org) DO NOTHING",
          [value, owner],
        );
        return (
          await db.query("SELECT industry FROM torchling_governance.company_onboarding_profiles")
        ).rows;
      },
      "org1",
      owner,
    );
  assert.deepEqual(await set("technology"), [{ industry: "technology" }]);
  assert.deepEqual(await set("project"), [{ industry: "technology" }]);
  await assert.rejects(set("office", "eve"), { code: "42501" });
});

test("verified publication round trip and database-side rejection of incomplete metadata", async () => {
  const baseline = await tx(app, (db) => readPublishedPolicy(db, "org1"));
  assert.equal(baseline.origin, "system_baseline");
  const policy = compilePublishedPolicy("check\r\nsource", {
    batchThreshold: 5,
    largeMiB: 8,
    overlays: ["contracts"],
  });
  const publish = (checksum) =>
    tx(app, async (db) => {
      await db.query(
        `INSERT INTO torchling_governance.enterprise_standard_versions
 (org,revision,version,content,published_by,publisher,origin,compiled_digest,compiled_digest_sha256,compiled_rules,rules_schema_version)
 VALUES('org1',2,'v2',$1,'alice','Alice',$2,$3,$4,$5::jsonb,$6)`,
        [
          policy.content,
          policy.origin,
          policy.digest,
          checksum,
          JSON.stringify(policy.rules),
          policy.rulesSchemaVersion,
        ],
      );
      return readPublishedPolicy(db, "org1");
    });
  await assert.rejects(publish("0".repeat(64)), { code: "23514" });
  const applied = await publish(policy.digestSha256);
  assert.equal(applied.origin, "enterprise_custom");
  assert.equal(applied.rules.batchThreshold, 5);
  assert.equal(applied.rules.mandatoryActions.includes("contract"), true);
  assert.notEqual(applied.basisDigest, baseline.basisDigest);
  const off = await tx(app, async (db) => {
    await db.query(
      "UPDATE torchling_governance.enterprise_standard_versions SET enabled=false WHERE org='org1' AND revision=2",
    );
    return readPublishedPolicy(db, "org1");
  });
  assert.equal(off.state, "disabled");
  assert.notEqual(off.basisDigest, applied.basisDigest);
  await assert.rejects(
    tx(app, (db) => readPublishedPolicy(db, "org3"), "org3"),
    { code: "LEGACY_POLICY" },
  );
});
test("reusing a Bot is quota-free and a duplicate effect cannot commit a second receipt", async () => {
  const f = facts("attach");
  const token = await ticket(f);
  assert.equal(token.remaining, null);
  await apply(f, token.token);
  const next = { ...f, proposal: randomUUID() };
  await assert.rejects(apply(next, (await ticket(next)).token), { code: "BASE_REVISION_DRIFT" });
  assert.equal((await ticket(facts("bot"))).remaining, 0);
});
