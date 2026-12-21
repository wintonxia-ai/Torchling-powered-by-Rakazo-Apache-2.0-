import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { seedTorchlingRouter } from "../../../router/install.mjs";
import { check, verifyOwner } from "../acl/local.mjs";
import releases from "../seeds/guide-releases.json" with { type: "json" };
import { scan } from "./review.mjs";

const target = Object.freeze({ db: "torchling3", oid: 16384, kind: "approved-window" });
const ledger = "torchling_governance.wave1_maintenance";
const digest = /^[0-9a-f]{64}$/;

function parse(args, identity) {
  const [window, name, oid, cutoff, action = "--preview", stop, count, review, ...rest] = args;
  check(
    window === "--offline-window" &&
      name === `--target=${identity.db}` &&
      oid === `--oid=${identity.oid}`,
    "explicit offline window, target and OID required",
  );
  const until = cutoff?.slice(8);
  check(
    cutoff?.startsWith("--until=") &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(until) &&
      Number.isFinite(Date.parse(until)) &&
      new Date(until).toISOString() === until,
    "invalid UTC cutoff",
  );
  const scope = Object.freeze({ ...identity, until, format: 3 });
  if (action === "--preview") {
    check(args.length === 4 || args.length === 5, "unexpected preview arguments");
    return Object.freeze({ scope, mode: "preview" });
  }
  const command = /^--(apply|restore|seed)=([a-f0-9]{64})$/.exec(action);
  check(
    command &&
      args.length === 8 &&
      !rest.length &&
      stop === "--confirm-stopped=writers-and-consumers" &&
      /^--count=(12|13)$/.test(count) &&
      review?.startsWith("--reviewed=") &&
      digest.test(review.slice(11)),
    "explicit action, batch, stopped writers and consumers, count and reviewed sources required",
  );
  return Object.freeze({
    scope,
    mode: command[1],
    confirmation: command[2],
    count: Number(count.slice(8)),
    review: review.slice(11),
  });
}

export function parseWindow(args) {
  return parse(args, target);
}

export function applyWindow(client, args, emit) {
  return run(client, parseWindow(args), emit);
}

// In-process integration checks have no deployment switch. Even a matching
// owner can't use this path against the test space or any non-fixture name.
export function exerciseFixture(client, db, oid, args, emit) {
  check(
    /^torchling_window_[0-9a-f]{20}$/.test(db) && Number.isSafeInteger(oid) && oid > 16384,
    "isolated fixture only",
  );
  return run(client, parse(args, { db, oid, kind: "fixture-clone" }), emit);
}

// PG15 snapshots created by acl/fixture.mjs retain the actual source fingerprints.
// This test-only function never opens a connection or accepts a source database.
export function exerciseSnapshot(client, db, oid, args, emit) {
  check(
    /^torchling_acl_[0-9a-f]{20}$/.test(db) && Number.isSafeInteger(oid) && oid > 16384,
    "isolated snapshot only",
  );
  return run(client, parse(args, { db, oid, kind: "snapshot-clone" }), emit);
}

async function identity(c, scope) {
  await verifyOwner(c, scope.db);
  const {
    rows: [r],
  } = await c.query(
    `SELECT d.oid=$1 AND d.datdba=current_user::regrole
 AND d.datcollate='C' AND d.datctype='C' AND d.encoding=6 AND NOT d.datistemplate
 AND inet_client_addr()='127.0.0.1'::inet AND $2::timestamptz<=clock_timestamp()
 AND EXISTS(SELECT FROM pg_namespace WHERE nspname='torchling_governance' AND nspowner=d.datdba)
 AS ok FROM pg_database d WHERE d.datname=current_database()`,
    [scope.oid, scope.until],
  );
  check(r?.ok, "target identity or cutoff mismatch");
}

async function alone(c) {
  await c.query("SELECT pg_stat_clear_snapshot()");
  const {
    rows: [r],
  } = await c.query(`SELECT
  NOT EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid())
  AND NOT EXISTS(SELECT FROM pg_prepared_xacts WHERE database=current_database()) AS ok`);
  check(r.ok, "other connection or prepared transaction");
}

async function idle(c) {
  const {
    rows: [r],
  } = await c.query(`SELECT
   NOT EXISTS(SELECT FROM graphile_worker._private_jobs)
   AND (SELECT count(*)=1 AND bool_and(id='tl3-local') FROM public.organization)
   AND (SELECT count(*)>=13 AND bool_and(email IS NOT NULL AND email LIKE '%@example.invalid') FROM public."user")
   AS ok`);
  check(r.ok, "jobs present or unexpected tenant data");
}

async function history(c, write) {
  const {
    rows: [r],
  } = await c.query(`SELECT
   to_regclass('torchling_governance.wave1_scripted_archive') IS NULL
   AND to_regclass('torchling_governance.wave1_cutover') IS NULL AS isolated,
   to_regclass('torchling_governance.wave1_maintenance') IS NOT NULL AS present`);
  check(r.isolated, "incompatible archive exists");
  if (!r.present) return null;
  if (write) await c.query(`LOCK TABLE ${ledger} IN EXCLUSIVE MODE NOWAIT`);
  const { rowCount } =
    await c.query(`SELECT FROM pg_class t WHERE t.oid='torchling_governance.wave1_maintenance'::regclass
  AND t.relowner=current_user::regrole AND relkind='r' AND NOT (relhastriggers OR relhasrules OR relhassubclass OR relrowsecurity)
  AND NOT EXISTS(SELECT FROM aclexplode(coalesce(t.relacl,acldefault('r',t.relowner))) a WHERE a.grantee<>t.relowner)
  AND NOT has_any_column_privilege('rakazo_app',t.oid,'SELECT,INSERT,UPDATE,REFERENCES')`);
  check(rowCount === 1, "unsafe ledger permissions");
  const {
    rows: [last],
  } = await c.query(`SELECT event,confirmation,after_hash,review,seqs,db_oid
    FROM ${ledger} ORDER BY ordinal DESC LIMIT 1`);
  check(last, "empty audit history");
  return last;
}

async function archive(c, opts, last, batch) {
  const { mode, scope, confirmation } = opts;
  if (!last) {
    await c.query(`CREATE TABLE ${ledger} (
    ordinal bigint PRIMARY KEY,event text NOT NULL CHECK(event IN ('apply','restore')),
    confirmation text NOT NULL, review text NOT NULL, cutoff timestamptz NOT NULL,
    db_oid oid NOT NULL, seqs bigint[] NOT NULL, before_hash text NOT NULL, after_hash text NOT NULL,
    sources jsonb NOT NULL, actor name NOT NULL DEFAULT session_user,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp());
    REVOKE ALL ON ${ledger} FROM PUBLIC,rakazo_app`);
  }
  const states = mode === "apply" ? ["pending", "failed"] : ["failed", "pending"];
  const changed = await c.query(
    `UPDATE torchling_governance.bot_dm_turn SET state=$2
   WHERE state=$1 AND seq=ANY($3::bigint[]) AND answer IS NULL AND model_connection IS NULL`,
    [...states, batch.seqs],
  );
  check(changed.rowCount === batch.seqs.length, "archive count mismatch");
  const after = await scan(c, scope, { seqs: batch.seqs, event: mode });
  check(batch.review === after.review && batch.invariant === after.invariant, "source drift");
  await c.query(
    `INSERT INTO ${ledger}(ordinal,event,confirmation,review,cutoff,db_oid,seqs,before_hash,after_hash,sources)
 SELECT coalesce(max(ordinal),0)+1,$1,$2,$3,$4,$5,$6,$7,$8,$9 FROM ${ledger}`,
    [
      mode,
      confirmation,
      batch.review,
      scope.until,
      scope.oid,
      batch.seqs,
      batch.digest,
      after.digest,
      JSON.stringify(batch.sources),
    ],
  );
  const current = await history(c, true);
  check(
    current.after_hash === after.digest && current.event === mode && current.db_oid === scope.oid,
    "ledger mismatch",
  );
  return changed.rowCount;
}

async function run(c, opts, emit) {
  const { scope, mode } = opts;
  const write = mode !== "preview";
  await c.query(write ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    await c.query(
      "SET LOCAL search_path=pg_catalog,pg_temp; SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='30s'",
    );
    await identity(c, scope);
    if (!write)
      check(
        (await c.query("SHOW transaction_read_only")).rows[0].transaction_read_only === "on",
        "read-only preview required",
      );
    await alone(c);
    if (write)
      await c.query(`LOCK TABLE torchling_governance.bot_dm_turn,torchling_governance.bot_dm,
    torchling_governance.engineering_requests,torchling_governance.task_delegations,
    torchling_governance.router_plans,graphile_worker._private_jobs,graphile_worker._private_tasks,
    public.runs,public.spaces,public.bots,public."user",public.member,public.organization,
    torchling_governance.public_bot_catalog IN EXCLUSIVE MODE NOWAIT`);
    const last = await history(c, write);
    const saved =
      last?.event === "apply" || (last?.event === "restore" && mode === "restore") ? last : null;
    const batch = await scan(c, scope, saved, emit);
    await idle(c);
    if (saved)
      check(
        saved.db_oid === scope.oid &&
          saved.after_hash === batch.digest &&
          saved.review === batch.review,
        "archived batch changed",
      );
    const confirmation = saved?.confirmation ?? batch.digest;
    let changed = 0;
    let seeds;
    if (write) {
      check(
        opts.review === batch.review &&
          opts.confirmation === confirmation &&
          opts.count === batch.seqs.length,
        "wrong source review, batch or count",
      );
      if (mode === "seed") {
        check(saved?.event === "apply", "seeding requires an archived batch");
        seeds = await installReviewedBuiltins(c);
        check((await scan(c, scope, saved)).digest === batch.digest, "batch changed during seed");
      } else if (mode !== saved?.event) {
        check(mode === "apply" || saved?.event === "apply", "no active archive");
        changed = await archive(c, opts, last, batch);
      }
      await idle(c);
    }
    await alone(c);
    await c.query("COMMIT");
    return {
      target: scope,
      mode,
      count: batch.seqs.length,
      changed,
      reviewed: batch.review,
      confirmation,
      seeds,
    };
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  }
}

// Match the reviewed data-only seed transaction without making the clone CLI
// accept a deployment database. No DDL or grants in this operation.
async function installReviewedBuiltins(c) {
  await c.query(
    "LOCK TABLE torchling_governance.company_workspaces,torchling_governance.router_versions,torchling_governance.skill_center_guides IN EXCLUSIVE MODE NOWAIT",
  );
  const { rows } = await c.query(
    "SELECT org FROM torchling_governance.company_workspaces LIMIT 2 FOR SHARE",
  );
  check(
    rows.length === 1 && rows[0].org === "tl3-local",
    "expected single registered test company",
  );
  const router = await seedTorchlingRouter(c);
  check(
    router.routerDigest === "b5d33fcb7a11607a747302505d77f43317ca39448a3570e48bce020ec9cd9be8",
    "unapproved router source",
  );
  const guide = await seedGuide(c, "tl3-local");
  check(
    guide.guideDigest === "d1cd64b50408c34346243a8f047ed88bff62f2a24bf21280d300f7f13ad3e000",
    "unapproved guide",
  );
  return { ...router, ...guide };
}
async function seedGuide(client, org) {
  const file = new URL("../../../skills/catalog.v1.json", import.meta.url);
  const { guide, guideDigest } = JSON.parse(await readFile(file, "utf8"));
  check(
    typeof guide === "string" &&
      guide.trim() &&
      releases.digests.at(-1) === guideDigest &&
      createHash("sha256").update(guide).digest("hex") === guideDigest,
    "invalid skill engineering snapshot",
  );
  // Serialize with import-catalog.mjs. Preserve the real import time. Both readers
  // distinguish reviewed releases from local methods by verified content.
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtextextended('torchling-skill-catalog-import',0))",
  );
  const result = await client.query(
    `INSERT INTO torchling_governance.skill_center_guides(org,digest,title,content)
     SELECT $1,$2,$4,$3 WHERE NOT EXISTS (
       SELECT FROM torchling_governance.skill_center_guides WHERE org=$1 AND content=$3
     )
     ON CONFLICT(org,digest) DO NOTHING`,
    [org, guideDigest, guide, releases.title],
  );
  const { rows } = await client.query(
    `SELECT content=$3 AS identical FROM torchling_governance.skill_center_guides
     WHERE org=$1 AND digest=$2 FOR SHARE`,
    [org, guideDigest, guide],
  );
  check(rows[0]?.identical, "skill engineering content or digest conflict");
  return { guideInserted: result.rowCount, guideDigest };
}
