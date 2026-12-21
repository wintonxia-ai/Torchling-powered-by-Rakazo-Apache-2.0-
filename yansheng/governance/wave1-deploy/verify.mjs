import assert from "node:assert/strict";
import { withClone } from "../wave1/acl/fixture.mjs";
import { check, session } from "../wave1/acl/local.mjs";
import { exerciseSnapshot } from "../wave1/maintenance/batch.mjs";
import { audit } from "./audit.mjs";
import { loadBundle } from "./bundle.mjs";
import { baseline, installed, prerequisite } from "./controls.mjs";
import { parse, snapshotRun } from "./migration.mjs";
import { reference } from "./reference.mjs";

async function handoff(c, db, oid, until, preview) {
  const base = ["--offline-window", `--target=${db}`, `--oid=${oid}`, `--until=${until}`];
  const read = () => exerciseSnapshot(c, db, oid, [...base, "--preview"]);
  const initial = await read();
  assert.equal(initial.reviewed, preview.reviewed);
  assert.equal(initial.count, preview.pending);
  const archive = [];
  const seeds = [];
  for (const mode of ["apply", "apply", "seed", "seed", "restore", "restore"]) {
    const result = await exerciseSnapshot(c, db, oid, [
      ...base,
      `--${mode}=${initial.confirmation}`,
      "--confirm-stopped=writers-and-consumers",
      `--count=${initial.count}`,
      `--reviewed=${initial.reviewed}`,
    ]);
    if (mode === "seed") seeds.push([result.seeds.routerInserted, result.seeds.guideInserted]);
    else archive.push(result.changed);
    const {
      rows: [counts],
    } = await c.query(`SELECT count(*)::int AS pending,
   (SELECT count(*)::int FROM graphile_worker._private_jobs) AS jobs
   FROM torchling_governance.bot_dm_turn WHERE state='pending'`);
    assert.deepEqual(counts, { pending: mode === "restore" ? initial.count : 0, jobs: 0 });
  }
  assert.deepEqual(archive, [initial.count, 0, initial.count, 0]);
  assert.deepEqual(seeds, [
    [1, 1],
    [0, 0],
  ]);
  return { archive, seeds };
}

async function rejectionChecks(c, db, oid, times, p) {
  const { queue, stages } = loadBundle();
  const apply = (window = times, proof = p.confirmation) =>
    snapshotRun(c, db, oid, window, "apply", proof);
  assert.throws(() => parse([]));
  assert.throws(() => parse(["--offline-window", `--target=${db}`, `--oid=${oid}`]));
  assert.throws(() => parse(["--offline-window", "--target=torchling3", `--oid=${oid}`]));
  assert.throws(() =>
    parse(["--offline-window", "--target=torchling3", "--oid=16384", "--preview"]),
  );
  assert.throws(() => snapshotRun(c, "torchling3", 16384, times));
  await assert.rejects(snapshotRun(c, db, oid + 1, times), /identity/);
  await assert.rejects(apply({ ...times, expires: times.from }), /outside approved window/);
  await assert.rejects(apply({ ...times, from: times.expires }), /outside approved window/);
  await assert.rejects(
    apply({ ...times, expires: new Date(Date.parse(times.expires) + 1000).toISOString() }),
    /preview/,
  );
  await assert.rejects(apply(times, "invalid"), /preview/);
  await session(db, false, async () => await assert.rejects(apply(), /exclusive/));
  await assert.rejects(c.query(stages[0]), (error) => ["42883", "3F000"].includes(error.code));
  for (const statement of [
    "ALTER POLICY rakazo_app_queue ON graphile_worker._private_jobs RENAME TO offline_check",
    "UPDATE graphile_worker.migrations SET id=21 WHERE id=20",
  ]) {
    await c.query("BEGIN; SET LOCAL search_path=pg_catalog,pg_temp");
    try {
      await c.query(statement);
      await assert.rejects(prerequisite(c, queue), /Graphile/);
    } finally {
      await c.query("ROLLBACK");
    }
  }
  assert.deepEqual(await snapshotRun(c, db, oid, times), p);
  return [
    "missing-arguments",
    "clone-name-on-fixed-parser",
    "clone-oid-on-fixed-parser",
    "missing-window",
    "fixed-name-on-clone",
    "wrong-oid",
    "expired",
    "not-started",
    "changed-window",
    "wrong-confirmation",
    "second-session",
    "standalone-stage",
    "missing-policy",
    "unexpected-migration",
  ];
}
const report = { at: new Date().toISOString(), fixedEntryRun: false, servicesStarted: false };
async function exercise(db) {
  check(/^torchling_acl_[0-9a-f]{20}$/.test(db), "verified snapshot required");
  return session(db, false, async (c) => {
    const {
      rows: [r],
    } = await c.query(`SELECT oid,current_setting('server_version_num')::int AS version,
   round(extract(epoch FROM clock_timestamp())*1000)::float8 AS now FROM pg_database
   WHERE datname=current_database() AND oid>16384`);
    assert.notEqual(r.oid, report.reference.oid);
    const times = {
      from: new Date(r.now - 60000).toISOString(),
      expires: new Date(r.now + 300000).toISOString(),
    };
    const run = (mode, confirmation) => snapshotRun(c, db, r.oid, times, mode, confirmation);
    const first = await run();
    assert.equal(first.mode, "preview");
    assert.equal(first.before, baseline);
    report.test = {
      oid: r.oid,
      version: r.version,
      profile: first.profile,
      queue: first.queue,
      policies: first.policies,
      jobs: first.jobs,
      pending: first.pending,
      before: first.before,
    };
    report.test.refusals = await rejectionChecks(c, db, r.oid, times, first);
    const rolled = await run("rollback", first.confirmation);
    assert.equal(rolled.steps, 6);
    assert.equal(rolled.after, installed);
    assert.deepEqual(await run(), first);
    report.test.rollbackVerified = true;
    const after1 = await run("apply", first.confirmation);
    assert.equal(after1.after, installed);
    await assert.rejects(run("apply", first.confirmation), /preview/);
    report.test.refusals.push("stale-initial-approval");
    const second = await run();
    assert.equal(second.before, installed);
    const after2 = await run("apply", second.confirmation);
    assert.equal(after2.after, installed);
    assert.deepEqual(await run(), second);
    report.test.passes = [after1, after2].map((v) => ({ stages: v.steps, after: v.after }));
    assert.deepEqual(
      report.reference.checks.map((v) => v.fingerprint),
      [first.before, after1.after, after2.after],
    );
    report.test.handoff = await handoff(c, db, r.oid, times.from, second);
    await assert.rejects(run(), /pre-archive/);
    report.test.refusals.push("after-archive-ledger");
  });
}
try {
  check(
    process.argv.length === 3 && process.argv[2] === "--snapshot",
    "explicit snapshot flag required",
  );
  report.audit = audit();
  report.reference = await reference();
  await withClone(exercise);
  report.test.removed = true;
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.error = error.wave1 ?? error.code ?? "verification failed";
  report.where = error.stack
    ?.match(/(?:audit|verify|migration|controls|reference|batch|review|local|fixture)\.mjs:\d+/g)
    ?.slice(0, 4);
  process.exitCode = 1;
}
console.log("verification", JSON.stringify(report));
