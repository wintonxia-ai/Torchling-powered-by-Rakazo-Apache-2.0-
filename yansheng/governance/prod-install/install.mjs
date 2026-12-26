// Node 24. Run from the reviewed, read-only release with its built database CLI.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runtimeProfileReady } from "../../../scripts/stage-a/prod/runtime-profile.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const fromDb = createRequire(join(root, "packages/db/package.json"));
const planHash = "c6ef5e9a72e4a1bee60930b54d399b22f335d7f69a5cbeab85c237ca3cc70cd3";
const count = 377;
const cli = "apps/api/dist/cli/migrate-database.js";
const read = (path) => readFileSync(join(root, path));
const log = (event, fields = {}) => console.log(JSON.stringify({ event, ...fields }));

function verified({ path, sha256 }) {
  const bytes = read(path);
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    sha256,
    `SHA-256 mismatch: ${path}`,
  );
  return bytes.toString("utf8");
}

function inventory() {
  const plan = JSON.parse(
    verified({ path: "yansheng/governance/prod-install/prod-sql-manifest.json", sha256: planHash }),
  );
  verified(plan.prerequisiteRoles);
  verified(plan.provider);
  const frozen = JSON.parse(verified(plan.order)).files;
  assert.equal(frozen.length, 35);
  assert.deepEqual(
    plan.steps.filter((s) => s.phase === "stage-a").map(({ path, sha256 }) => ({ path, sha256 })),
    frozen.map((f) => ({ path: `yansheng/governance/stage-a/${f.path}`, sha256: f.sha256 })),
  );
  const migrations = "packages/db/prisma/migrations";
  assert.deepEqual(
    readdirSync(join(root, migrations))
      .filter((n) => n !== "migration_lock.toml")
      .sort(),
    plan.steps.slice(0, count).map((s) => s.path.split("/").at(-2)),
    "Unexpected Prisma migration set",
  );
  const steps = plan.steps.map((step, i) => {
    assert.equal(step.step, i + 1);
    const sql = verified(step);
    return { ...step, sql };
  });
  const bootstrap = verified(plan.bootstrap);
  assert.equal(new Set(plan.tables).size, 117);
  log("inventory", {
    planHash,
    steps: steps.length,
    stageA: frozen.length,
    tables: plan.tables.length,
  });
  return { steps, bootstrap, tables: plan.tables };
}

function settings(database) {
  assert.ok(
    database && !["postgres", "template0", "template1"].includes(database),
    "Specify --database <empty DB name>",
  );
  const urls = ["DATABASE_MIGRATION_URL", "DATABASE_URL", "TORCHLING_W5_DBA_URL"].map((name) => {
    const value = process.env[name];
    if (!value && name === "TORCHLING_W5_DBA_URL") return undefined;
    assert.ok(value, `Missing ${name}`);
    const u = new URL(value);
    assert.ok(
      ["postgresql:", "postgres:"].includes(u.protocol) &&
        u.hostname &&
        u.username &&
        u.password &&
        !u.hash,
      "Explicit PostgreSQL credentials required",
    );
    assert.ok(
      [...u.searchParams.keys()].every((k) =>
        ["sslmode", "sslrootcert", "sslcert", "sslkey"].includes(k),
      ),
      "Unexpected URL option",
    );
    assert.equal(decodeURIComponent(u.pathname.slice(1)), database, "Wrong database");
    return u;
  });
  const [owner, app, dba] = urls;
  for (const u of urls) if (u) assert.equal(u.host, owner.host, "Different PostgreSQL endpoints");
  assert.ok(
    owner.username === "tlowner" &&
      app.username === "rakazo_app" &&
      (!dba ||
        !["tlowner", "rakazo_app", "tl_stage_a_migrator"].includes(
          decodeURIComponent(dba.username),
        )),
    "Separate owner, runtime and DBA required",
  );
  return { owner, app, dba };
}

async function one(db, sql, params = []) {
  const r = await db.query(sql, params);
  assert.equal(r.rowCount, 1, "Expected one verification row");
  return r.rows[0];
}

async function preflight(db, database) {
  const target = await one(
    db,
    `SELECT current_database() db, current_user login, pg_is_in_recovery() standby,
 current_setting('server_version_num')::int /10000 major, pg_get_userbyid(datdba) owner,
 pg_try_advisory_lock(195326,681) locked, to_regnamespace('torchling_install') IS NOT NULL initialized
 FROM pg_database WHERE datname=current_database()`,
  );
  assert.ok(
    target.db === database &&
      target.login === "tlowner" &&
      target.owner === "tlowner" &&
      !target.standby &&
      target.major === 15 &&
      target.locked,
    "Wrong PG15 primary, identity or concurrent installation",
  );
  const roles = await one(
    db,
    `SELECT count(*)::int n FROM pg_roles
 WHERE (rolname,rolcanlogin,rolinherit) IN (('tlowner',true,true),('tl_stage_a_migrator',false,false),('rakazo_app',true,false))
 AND NOT (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)
 AND pg_has_role('tlowner','tl_stage_a_migrator','MEMBER')
 AND pg_has_role('tlowner','torchling_workspace_reader','MEMBER')
 AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member IN ('rakazo_app'::regrole,'tl_stage_a_migrator'::regrole))
 AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member='tlowner'::regrole
   AND roleid NOT IN ('tl_stage_a_migrator'::regrole,'torchling_workspace_reader'::regrole))
 AND NOT has_schema_privilege('rakazo_app','public','CREATE')`,
  );
  assert.equal(roles.n, 3, "Invalid owner or runtime privileges");
  if (!target.initialized) {
    const { empty } = await one(
      db,
      `SELECT NOT EXISTS (SELECT FROM pg_namespace
   WHERE nspname !~ '^pg_' AND nspname NOT IN ('public','information_schema'))
   AND NOT EXISTS(SELECT FROM pg_class WHERE relnamespace='public'::regnamespace)
   AND NOT EXISTS(SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace) empty`,
    );
    assert.ok(empty, "Refusing an existing database without an install ledger");
  } else {
    const { valid } = await one(
      db,
      `SELECT c.relkind='r' AND c.relowner='tlowner'::regrole
   AND n.nspowner=c.relowner AND c.relrowsecurity AND c.relforcerowsecurity
   AND NOT has_schema_privilege('rakazo_app',n.oid,'USAGE,CREATE')
   AND NOT has_any_column_privilege('rakazo_app',c.oid,'SELECT,INSERT,UPDATE,REFERENCES') valid
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.oid='torchling_install.migrations'::regclass`,
    );
    assert.ok(valid, "Unsafe install ledger");
    await emptyBusiness(db);
  }
  return target.initialized;
}

async function emptyBusiness(db) {
  for (const name of ['public."user"', "public.organization", "public.bots", "public.spaces"]) {
    if ((await one(db, "SELECT to_regclass($1) IS NOT NULL present", [name])).present) {
      const { empty } = await one(db, `SELECT NOT EXISTS(SELECT FROM ${name}) empty`);
      assert.ok(empty, `Refusing populated ${name}`);
    }
  }
}

async function ledger(db, steps) {
  const { rows } = await db.query(
    "SELECT step,path,role_name,sha256,plan_sha256 FROM torchling_install.migrations ORDER BY step",
  );
  for (const [i, r] of rows.entries()) {
    const s = steps[count + i];
    assert.ok(
      s &&
        r.step === s.step &&
        r.path === s.path &&
        r.role_name === s.role &&
        r.sha256 === s.sha256 &&
        r.plan_sha256 === planHash,
      `Install ledger mismatch at ${count + i + 1}`,
    );
  }
  return rows.length;
}

async function prismaLedger(db, steps, complete) {
  const present = (
    await one(db, "SELECT to_regclass('public._prisma_migrations') IS NOT NULL present")
  ).present;
  if (!present && !complete) return;
  const { rows } =
    await db.query(`SELECT migration_name, checksum, finished_at IS NOT NULL AND rolled_back_at IS NULL ok
   FROM public._prisma_migrations ORDER BY migration_name COLLATE "C"`);
  if (complete) assert.equal(rows.length, count, "Incomplete Prisma ledger");
  for (const [i, r] of rows.entries()) {
    const s = steps[i];
    assert.ok(
      i < count && r.ok && r.migration_name === s.path.split("/").at(-2) && r.checksum === s.sha256,
      `Prisma ledger mismatch at ${i + 1}`,
    );
  }
}

// Some Prisma migrations call add_job whenever the queue schema exists.
// Install the complete pinned queue before exposing that schema to Prisma.
async function initializeQueue(owner) {
  const fromAdapters = createRequire(join(root, "packages/adapters/package.json"));
  const { makeWorkerUtils, Logger } = fromAdapters("graphile-worker");
  const utils = await makeWorkerUtils({
    connectionString: owner.href,
    logger: new Logger(() => (level) => {
      if (level === "error") log("graphile-error");
    }),
  });
  try {
    await utils.migrate();
  } finally {
    await utils.release();
  }
}

function nativeMigration({ owner, app }) {
  // Never pass the DBA connection to Prisma or load a developer env file.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(PATH|PATHEXT|SystemRoot|SystemDrive|ComSpec|windir|USERPROFILE|APPDATA|LOCALAPPDATA|HOME|TEMP|TMP|TMPDIR|NODE_EXTRA_CA_CERTS)$/i.test(
        key,
      ),
    ),
  );
  const result = spawnSync(process.execPath, [cli], {
    cwd: root,
    windowsHide: true,
    encoding: "utf8",
    env: {
      ...env,
      NODE_ENV: "production",
      RAKAZO_ENV_FILE: "none",
      CHECKPOINT_DISABLE: "1",
      DATABASE_MIGRATION_URL: owner.href,
      DATABASE_URL: app.href,
    },
  });
  // Avoid logging the child environment, connection strings or raw driver errors.
  log("native-cli", {
    exit: result.status,
    pendingNone: result.stdout?.includes("No pending migrations"),
    appliedAll: result.stdout?.includes("All migrations have been successfully applied"),
    runtimeReady: result.stdout?.includes("Runtime login is ready"),
  });
  assert.ok(
    result.status === 0 && result.stdout.includes("Runtime login is ready"),
    "Migration CLI failed or runtime not ready",
  );
}

// Only two transaction shapes occur in the pinned release. Keep all file bytes,
// sending a file's final COMMIT separately to insert its ledger row atomically.
async function apply(db, s) {
  const wrapped = /^(?:\s*--[^\n]*\n)*\s*BEGIN\s*;/i.exec(s.sql);
  const end = /^[ \t]*COMMIT\s*;\s*$/im.exec(s.sql);
  assert.ok(
    !!wrapped === !!end && (!end || end.index + end[0].length === s.sql.length),
    "Unknown transaction shape",
  );
  const body = s.sql.slice(wrapped?.[0].length ?? 0, end?.index);
  assert.ok(!/^\s*(?:BEGIN|COMMIT|ROLLBACK)\s*;/im.test(body), "Unexpected transaction boundary");
  await db.query(wrapped?.[0] ?? "BEGIN");
  try {
    await db.query("SET LOCAL lock_timeout='4s'; SET LOCAL statement_timeout='120s'");
    if (s.prepareMigrator)
      await db.query("GRANT USAGE, CREATE ON SCHEMA torchling_governance TO tl_stage_a_migrator");
    if (s.role === "tl_stage_a_migrator") await db.query("SET LOCAL ROLE tl_stage_a_migrator");
    if (s.role !== "DBA")
      assert.equal((await one(db, "SELECT current_user AS login")).login, s.role);
    await db.query(body);
    // Legacy groups DDL sets LOCAL row_security=off. The ledger always enforces RLS.
    await db.query("SET LOCAL row_security=on");
    if (s.role !== "tlowner") await db.query("SET LOCAL ROLE tlowner");
    const result = await db.query(
      "INSERT INTO torchling_install.migrations(step,path,role_name,sha256,plan_sha256) VALUES ($1,$2,$3,$4,$5)",
      [s.step, s.path, s.role, s.sha256, planHash],
    );
    assert.equal(result.rowCount, 1);
    assert.equal((await db.query(end?.[0] ?? "COMMIT")).command, "COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

async function audit(db, tables) {
  await emptyBusiness(db);
  await db.query("SELECT torchling_governance.check_workspace_reader()");
  const r = await one(
    db,
    `SELECT count(*)::int n, bool_and(relname=ANY($1::text[]) AND relrowsecurity AND relforcerowsecurity) forced
 FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relkind IN ('r','p') AND left(relname,2)='a_'`,
    [tables],
  );
  assert.ok(r.n === tables.length && r.forced, "Unexpected a_* inventory or RLS");
  // Verify effective ACLs again even when the ledger skips every SQL step.
  await db.query("SELECT torchling_governance.check_governance_access()");
  const { secured } = await one(
    db,
    `SELECT count(*)=311 AND bool_and(relrowsecurity AND relforcerowsecurity)
      AND NOT has_any_column_privilege('rakazo_app','torchling_governance.workflow_coordinators','SELECT')
      AND NOT has_any_column_privilege('rakazo_app','torchling_governance.company_workspaces','UPDATE')
      AND NOT has_any_column_privilege('rakazo_app','torchling_governance.bot_debug_grants','INSERT,UPDATE')
      AND NOT has_table_privilege('rakazo_app','torchling_governance.bot_debug_grants','DELETE,TRUNCATE')
      AND NOT EXISTS (SELECT FROM unnest(ARRAY['org','scope_kind','scope_key']) k
        WHERE has_column_privilege('rakazo_app','torchling_governance.a_doc_revocation_fences',k,'UPDATE'))
      AND (SELECT count(*)=8 AND bool_and('security_barrier=true'=ANY(reloptions))
        FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relkind='v'
          AND relname IN ('personal_debug_events','active_bot_debuggers','group_readable_messages',
          'visible_group_files','authored_group_files','own_chat_uploads','own_coordinator','current_workflow_engineering_jobs')) AS secured
     FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relkind IN ('r','p')`,
  );
  assert.ok(secured, "Unexpected runtime privileges, view barriers or governance RLS");
  const { binding } = await one(
    db,
    `SELECT has_schema_privilege('tl_runtime_binding','torchling_governance','USAGE')
       AND has_column_privilege('tl_runtime_binding','torchling_governance.harness_requests','result','UPDATE')
       AND has_column_privilege('tl_runtime_binding','torchling_governance.bot_device_binding','ends_at','UPDATE')
       AND has_column_privilege('tl_runtime_binding','public.user_devices','tokenHash','INSERT')
       AND NOT has_column_privilege('tl_runtime_binding','public.user_devices','tokenHash','SELECT,UPDATE')
       AND NOT has_column_privilege('tl_runtime_binding','public.session','token','SELECT')
       AND NOT has_any_column_privilege('tl_runtime_binding','torchling_governance.a_local_event','SELECT,INSERT,UPDATE')
       AND NOT has_any_column_privilege('rakazo_app','torchling_governance.bot_device_binding','SELECT,INSERT,UPDATE')
       AND NOT has_any_column_privilege('rakazo_app','torchling_governance.harness_requests','SELECT,INSERT,UPDATE')
       AND (SELECT relrowsecurity FROM pg_class WHERE oid='public.user_devices'::regclass)
       AND (SELECT count(*)=15 FROM pg_policy WHERE polroles=ARRAY['tl_runtime_binding'::regrole::oid]
         AND left(polname,3)='rb_') AS binding`,
  );
  assert.ok(binding, "Unexpected runtime binding privileges or policies");
  assert.ok((await one(db, runtimeProfileReady)).ready, "Unexpected full access constraints");
  assert.ok(
    (
      await one(
        db,
        `SELECT has_schema_privilege('rakazo_w5_schedule','torchling_governance','USAGE')
      AND NOT has_schema_privilege('rakazo_w5_schedule','torchling_governance','CREATE')
      AND bool_and(c.relrowsecurity
        AND NOT has_table_privilege('rakazo_w5_schedule',c.oid,'SELECT,DELETE,TRUNCATE,TRIGGER')
        AND NOT has_any_column_privilege('rakazo_w5_schedule',c.oid,'INSERT,UPDATE,REFERENCES')
        AND ARRAY(SELECT attname::text FROM pg_attribute
          WHERE attrelid=c.oid AND attnum>0 AND NOT attisdropped
            AND has_column_privilege('rakazo_w5_schedule',c.oid,attnum,'SELECT')
          ORDER BY attname COLLATE "C") = expected.columns
        AND EXISTS (SELECT FROM pg_policy WHERE polrelid=c.oid AND polname='narrow_w5_schedule'
          AND NOT polpermissive AND polcmd='r' AND polroles=ARRAY['rakazo_w5_schedule'::regrole::oid]))
      AS ready
    FROM (VALUES ('public.member'::regclass,ARRAY['organizationId','role','userId']),
                 ('public."user"'::regclass,ARRAY['deactivatedAt','id'])) AS expected(rel,columns)
    JOIN pg_class c ON c.oid=expected.rel`,
      )
    ).ready,
    "Unexpected W5 schedule privileges or policies",
  );
  const { retention } = await one(
    db,
    `SELECT bool_and(c.relrowsecurity AND c.relforcerowsecurity
       AND NOT has_table_privilege('rakazo_app',c.oid,'DELETE,TRUNCATE,TRIGGER')
       AND NOT has_any_column_privilege('rakazo_app',c.oid,'REFERENCES')
       AND (SELECT count(*) FROM pg_policy WHERE polrelid=c.oid) = expected.policies
       AND ARRAY(SELECT attname::text FROM pg_attribute
         WHERE attrelid=c.oid AND attnum>0 AND NOT attisdropped
           AND has_column_privilege('rakazo_app',c.oid,attnum,expected.action)
         ORDER BY attname COLLATE "C") = expected.columns) AS retention
     FROM (VALUES
       ('provider_dispatch_events',4,'SELECT',ARRAY['attempt','org','payload_expires','payload_sealed','phase','run','space','uid']),
       ('provider_dispatch_events',4,'UPDATE',ARRAY['payload_sealed','payload_state']),
       ('bot_debug_accesses',2,'INSERT',ARRAY['attempt','operation','org','reason','result','run','space','uid']),
       ('bot_debug_accesses',2,'SELECT',ARRAY[]::text[]),
       ('bot_debug_accesses',2,'UPDATE',ARRAY[]::text[])
     ) expected(relation,policies,action,columns)
     JOIN pg_class c ON c.oid=('torchling_governance.'||expected.relation)::regclass`,
  );
  assert.ok(retention, "Unexpected Bot debug retention privileges or RLS");
  const { safe } = await one(
    db,
    `SELECT EXISTS (SELECT FROM rakazo_private.rls_bypass_keys)
 AND NOT EXISTS (SELECT FROM pg_constraint WHERE connamespace='torchling_governance'::regnamespace AND NOT convalidated)
 AND (SELECT array_agg(id ORDER BY id)=ARRAY(SELECT generate_series(1,20)) FROM graphile_worker.migrations)
 AND NOT has_schema_privilege('tl_stage_a_migrator','torchling_governance','CREATE')
 AND NOT has_schema_privilege('rakazo_app','torchling_governance','CREATE')
 AND has_function_privilege('tl_w5_base','torchling_governance.workspace_lead(text,text,text,bigint)','EXECUTE')
 AND NOT EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind IN ('r','p','v','m','f') AND (
   EXISTS (SELECT FROM aclexplode(c.relacl) WHERE grantee=0)
   OR EXISTS (SELECT FROM pg_attribute a, LATERAL aclexplode(a.attacl) x WHERE a.attrelid=c.oid AND x.grantee=0))) safe`,
  );
  assert.ok(safe, "Unsafe runtime ACL or missing system key");
}

let currentStep;
async function main() {
  const { steps, bootstrap, tables } = inventory();
  if (process.argv.length === 3 && process.argv[2] === "--check") return;
  assert.ok(
    process.argv.length === 4 && process.argv[2] === "--database",
    "Expected --check or --database <name>",
  );
  const database = process.argv[3],
    urls = settings(database);
  const { Client } = fromDb("pg");
  const connect = async (url) => {
    const c = new Client({
      connectionString: url.href,
      application_name: "torchling-empty-install",
      connectionTimeoutMillis: 10000,
    });
    await c.connect();
    return c;
  };
  const owner = await connect(urls.owner);
  let dba;
  try {
    const initialized = await preflight(owner, database);
    const done = initialized ? await ledger(owner, steps) : 0;
    await prismaLedger(owner, steps, done > 0);
    if (steps.slice(count + done).some((s) => s.role === "DBA")) {
      assert.ok(urls.dba, "Missing TORCHLING_W5_DBA_URL for W5 preparation");
      dba = await connect(urls.dba);
      const { ok } = await one(
        dba,
        "SELECT current_database()=$1 AND current_user=$2 AND pg_has_role('tlowner','MEMBER') ok",
        [database, decodeURIComponent(urls.dba.username)],
      );
      assert.ok(ok, "DBA cannot record W5 migration");
    }
    if (!initialized) await owner.query(`BEGIN;\n${bootstrap}\nCOMMIT;`);
    if (!done) await initializeQueue(urls.owner);
    const queue = await one(
      owner,
      "SELECT array_agg(id ORDER BY id)=ARRAY(SELECT generate_series(1,20)) ok FROM graphile_worker.migrations",
    );
    assert.ok(queue.ok, "Incomplete Graphile ledger");
    log("queue", { versions: 20 });
    nativeMigration(urls);
    await prismaLedger(owner, steps, true);
    await emptyBusiness(owner);
    assert.ok(
      (await one(owner, "SELECT EXISTS(SELECT FROM rakazo_private.rls_bypass_keys) keyed")).keyed,
      "Keyed system context required",
    );
    for (const s of steps.slice(count)) {
      currentStep = s.step;
      const skip = s.step <= count + done;
      if (!skip) await apply(s.role === "DBA" ? dba : owner, s);
      log(skip ? "verified" : "applied", {
        step: s.step,
        path: s.path,
        role: s.role,
        sha256: s.sha256,
      });
    }
    currentStep = undefined;
    const recorded = await ledger(owner, steps);
    assert.equal(recorded, steps.length - count);
    await audit(owner, tables);
    log("complete", {
      prisma: count,
      recorded,
      skipped: done,
      applied: recorded - done,
      forced: tables.length,
      governanceForced: 311,
    });
  } finally {
    await Promise.all([owner.end(), dba?.end()]);
  }
}

main().catch((error) => {
  console.error(
    JSON.stringify({
      event: "failed",
      step: currentStep,
      code: error.code,
      reason: error instanceof assert.AssertionError ? error.message : "Installation stopped",
      constraint: error.constraint,
    }),
  );
  process.exitCode = 1;
});
