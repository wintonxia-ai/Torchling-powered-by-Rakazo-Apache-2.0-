import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { withClone } from "../acl/fixture.mjs";
import { check, pgEnv, session, verifyOwner } from "../acl/local.mjs";
import { exerciseFixture, exerciseSnapshot, parseWindow } from "./batch.mjs";

const require = createRequire(new URL("../../../../packages/db/package.json", import.meta.url));
const { Client } = require("pg");
const log = { at: new Date().toISOString(), passed: false };
const cutoff = "--until=2026-12-14T14:50:00.000Z";
const mutations = ["apply", "restore", "seed"];
const zero = "0".repeat(64);
const stop = "--confirm-stopped=writers-and-consumers";
function testParser() {
  const fixed = ["--offline-window", "--target=torchling3", "--oid=16384", cutoff];
  assert.equal(parseWindow(fixed).mode, "preview");
  assert.equal(parseWindow([...fixed, "--preview"]).scope.kind, "approved-window");
  const cases = [
    [],
    fixed.slice(1),
    [...fixed.slice(0, 2), "--oid=1", cutoff],
    [fixed[0], "--target=other", ...fixed.slice(2)],
    [...fixed.slice(0, -1), "--until=bad"],
    [...fixed, "--preview", "--other"],
    ...mutations.map((mode) => [...fixed, `--${mode}=${zero}`]),
    [...fixed, `--apply=${zero}`, stop, "--count=12", "--reviewed=unknown"],
  ];
  for (const args of cases) assert.throws(() => parseWindow(args));
  log.badArguments = cases.length;
}

async function blank(fn) {
  const db = `torchling_window_${randomBytes(10).toString("hex")}`;
  await session("postgres", false, async (admin) => {
    check(
      !(await admin.query("SELECT FROM pg_database WHERE datname=$1", [db])).rowCount,
      "name conflict",
    );
    await admin.query(
      `CREATE DATABASE "${db}" TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C'`,
    );
    const {
      rows: [target],
    } = await admin.query(
      "SELECT oid FROM pg_database WHERE datname=$1 AND oid>16384 AND datdba=current_user::regrole",
      [db],
    );
    check(target?.oid, "fixture owner");
    try {
      const env = pgEnv(db);
      const c = new Client({
        database: db,
        host: env.PGHOST,
        port: Number(env.PGPORT),
        user: env.PGUSER,
        password: env.PGPASSWORD,
        ssl: false,
      });
      try {
        await c.connect();
        await verifyOwner(c, db);
        await c.query("SELECT set_config('wave1.fixture_oid',$1,false)", [String(target.oid)]);
        await c.query(readFileSync(new URL("./fixture.sql", import.meta.url), "utf8"));
      } finally {
        await c.end();
      }
      await fn(db);
    } finally {
      check(
        (
          await admin.query(
            "SELECT FROM pg_database WHERE datname=$1 AND oid=$2 AND datdba=current_user::regrole",
            [db, target.oid],
          )
        ).rowCount === 1,
        "fixture cleanup identity",
      );
      await admin.query(`DROP DATABASE "${db}"`);
      log.removed = !(
        await admin.query("SELECT FROM pg_database WHERE oid=$1 OR datname=$2", [target.oid, db])
      ).rowCount;
      check(log.removed, "fixture cleanup");
    }
  });
}

async function prerequisites(db) {
  const { queue } = await import("../acl/queue.mjs");
  for (const pass of [1, 2]) {
    await queue(db);
    await session(db, false, async (c) => {
      for (const file of [
        "acl/01-runtime",
        "acl/03-dispatch",
        "acl/04-publishing",
        "acl/05-appointments",
        "acl/06-appointment-reads",
        "organization/01-members",
      ]) {
        await c.query(readFileSync(new URL(`../${file}.sql`, import.meta.url), "utf8"));
      }
    });
    log.passes = pass;
  }
}

async function verify(db, synthetic) {
  if (!synthetic) await prerequisites(db);
  await session(db, false, async (c) => {
    const query = (sql, values) => c.query(sql, values);
    const {
      rows: [{ oid, version }],
    } = await query(
      "SELECT oid,current_setting('server_version_num')::int AS version FROM pg_database WHERE datname=current_database()",
    );
    log.oid = oid;
    log.version = version;
    const run = synthetic ? exerciseFixture : exerciseSnapshot;
    const args = (id) => ["--offline-window", `--target=${db}`, `--oid=${id}`, cutoff];
    const base = args(oid);
    const call = (tail = [], emit) => run(c, db, oid, [...base, ...tail], emit);
    const params = (mode, p) => [
      `--${mode}=${p.confirmation}`,
      stop,
      `--count=${p.count}`,
      `--reviewed=${p.reviewed}`,
    ];
    const read = async () => {
      const rows = [];
      const result = await call(["--preview"], (item) => rows.push(item));
      assert.equal(result.changed, 0);
      assert.equal(rows.length, result.count);
      assert.ok(
        rows.every(
          (row) =>
            row.eligible &&
            !row.linked &&
            /^[0-9a-f]{64}$/.test(row.source) &&
            !Object.keys(row).some((k) =>
              ["prompt", "email", "conversation", "nonce", "answer"].includes(k),
            ),
        ),
      );
      return result;
    };
    const state = async () =>
      (
        await query(`SELECT count(*) FILTER (WHERE state='pending')::int pending,
    count(*) FILTER(WHERE state='failed')::int failed,
    to_regclass('torchling_governance.wave1_maintenance') IS NOT NULL AS ledger
    FROM torchling_governance.bot_dm_turn`)
      ).rows[0];
    const initial = await state();
    let p = await read();
    assert.deepEqual(await call(), p);
    assert.deepEqual(await state(), initial);
    assert(!initial.ledger);
    log.profile = p.target.kind;
    log.initial = initial.pending;
    assert.equal(p.count, initial.pending);
    assert.throws(() => run(c, "torchling3", 16384, base), /isolated/);
    await assert.rejects(run(c, db, oid + 1, args(oid + 1)), /identity/);
    await session(db, false, async () => {
      await assert.rejects(call(params("apply", p)), /other connection/);
    });
    const bad = (part) => call(params("apply", { ...p, ...part }));
    await assert.rejects(bad({ confirmation: zero }), /wrong source/);
    await assert.rejects(bad({ reviewed: zero }), /wrong source/);
    await assert.rejects(bad({ count: p.count === 12 ? 13 : 12 }), /wrong source/);
    await assert.rejects(call(params("restore", p)), /no active/);
    await assert.rejects(call(params("seed", p)), /requires/);
    const oldCutoff = base[3];
    base[3] = "--until=2026-12-14T14:51:00.000Z";
    await assert.rejects(call(params("apply", p)), /wrong source/);
    base[3] = oldCutoff;
    assert.deepEqual(await state(), initial);
    log.refusals = [
      "wrong-name",
      "wrong-oid",
      "other-session",
      "wrong-confirmation",
      "wrong-review",
      "wrong-count",
      "premature-restore",
      "premature-seed",
      "changed-cutoff",
    ];
    if (synthetic) {
      const row = "torchling_governance.bot_dm_turn";
      const extra = `INSERT INTO ${row}(seq,conversation,nonce,prompt,created_at)
      VALUES($1,'00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000115','extra',timestamptz '2026-12-14 00:00:15+00')`;
      await query(extra, [16]);
      await assert.rejects(read(), /ineligible/);
      await query(`DELETE FROM ${row} WHERE seq=16`);
      await query(extra, [15]);
      await assert.rejects(call(params("apply", p)), /wrong source/);
      p = await read();
      assert.equal(p.count, 13);
      await query("UPDATE public.member SET role='admin' WHERE id='membership-m1'");
      await assert.rejects(call(params("apply", p)), /wrong source/);
      p = await read();
      await query(`UPDATE ${row} SET prompt=prompt||'!' WHERE seq=15`);
      await assert.rejects(call(params("apply", p)), /wrong source/);
      p = await read();
      await query("INSERT INTO graphile_worker._private_jobs VALUES(1,'bot_dm','{}')");
      await assert.rejects(call(params("apply", p)), /ineligible|jobs/);
      await query("DELETE FROM graphile_worker._private_jobs");
      await query("INSERT INTO torchling_governance.engineering_requests VALUES(1)");
      await assert.rejects(read(), /ineligible/);
      await query("DELETE FROM torchling_governance.engineering_requests");
      await query(
        "INSERT INTO torchling_governance.router_plans SELECT conversation::text||':'||seq FROM torchling_governance.bot_dm_turn WHERE seq=1",
      );
      await assert.rejects(read(), /ineligible/);
      await query("DELETE FROM torchling_governance.router_plans");
      await query("INSERT INTO torchling_governance.task_delegations VALUES(1)");
      await assert.rejects(read(), /ineligible/);
      await query("DELETE FROM torchling_governance.task_delegations");
      await query(
        "INSERT INTO public.runs SELECT 'example',conversation::text FROM torchling_governance.bot_dm_turn WHERE seq=1",
      );
      await assert.rejects(read(), /ineligible/);
      await query("DELETE FROM public.runs");
      await query("INSERT INTO graphile_worker._private_jobs VALUES(2,'unrelated','{}')");
      await assert.rejects(read(), /jobs/);
      await query("DELETE FROM graphile_worker._private_jobs");
      assert.equal((await state()).pending, 13);
      assert.equal((await state()).ledger, false);
      log.refusals.push(
        "unknown-source",
        "count-drift",
        "membership-drift",
        "prompt-drift",
        "linked-job",
        "engineering",
        "plan",
        "delegation",
        "native-run",
        "unrelated-job",
      );
    }
    const apply = async (mode) => call(params(mode, p));
    log.count = p.count;
    log.changed = [(await apply("apply")).changed, (await apply("apply")).changed];
    assert.equal((await state()).pending, 0);
    const verified = await read();
    assert.equal(verified.confirmation, p.confirmation);
    if (synthetic) {
      await query(
        "INSERT INTO torchling_governance.skill_center_guides VALUES('tl3-local','d1cd64b50408c34346243a8f047ed88bff62f2a24bf21280d300f7f13ad3e000','conflict','conflict')",
      );
      await assert.rejects(apply("seed"), /conflict/);
      assert.equal((await query("SELECT FROM torchling_governance.router_versions")).rowCount, 0);
      await query("DELETE FROM torchling_governance.skill_center_guides");
      log.refusals.push("guide-conflict-rollback");
    }
    log.seeds = [];
    for (const pass of [1, 2]) {
      const { seeds } = await apply("seed");
      log.seeds.push([seeds.routerInserted, seeds.guideInserted]);
      assert.equal(seeds.routerInserted, pass === 1 ? 1 : 0);
      assert.equal(seeds.guideInserted, pass === 1 ? 1 : 0);
    }
    if (synthetic) {
      await query("INSERT INTO torchling_governance.bot_dm_turn(seq) VALUES(16)");
      await assert.rejects(apply("restore"), /ineligible/);
      await query("DELETE FROM torchling_governance.bot_dm_turn WHERE seq=16");
      log.refusals.push("additional-pending-after-archive");
    }
    log.changed.push((await apply("restore")).changed, (await apply("restore")).changed);
    assert.deepEqual(log.changed, [p.count, 0, p.count, 0]);
    assert.equal((await state()).pending, p.count);
    assert.equal((await state()).failed, initial.failed);
    assert.notEqual((await read()).confirmation, p.confirmation);
    await assert.rejects(apply("apply"), /wrong source/);
    log.refusals.push("spent-confirmation");
    assert.equal((await query("SELECT FROM torchling_governance.wave1_maintenance")).rowCount, 2);
    log.restored = (await state()).pending;
    if (synthetic) {
      p = await read();
      await apply("apply");
      await query("UPDATE torchling_governance.bot_dm_turn SET prompt=prompt||'x' WHERE seq=15");
      await assert.rejects(apply("restore"), /archived batch changed/);
      assert.equal((await state()).pending, 0);
      log.refusals.push("archived-version-changed");
    }
  });
}

try {
  const [mode, ...rest] = process.argv.slice(2);
  check(
    !rest.length && ["--synthetic", "--snapshot"].includes(mode),
    "choose explicit fixture type",
  );
  testParser();
  if (mode === "--synthetic") await blank((db) => verify(db, true));
  else {
    await withClone((db) => verify(db, false));
    log.removed = true;
  }
  log.passed = log.removed;
} catch (error) {
  log.error = error.wave1 ?? error.code ?? "test failed";
  log.where = error.stack?.match(/(?:verify|batch|review|fixture|local)\.mjs:\d+/g)?.slice(0, 4);
  process.exitCode = 1;
} finally {
  console.log("offline-test", JSON.stringify(log));
}
