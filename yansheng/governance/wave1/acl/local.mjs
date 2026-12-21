import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { windowsEnvironment } from "../rehearsal/environment.cjs";

const root = fileURLToPath(new URL("../../../../../", import.meta.url));
const require = createRequire(new URL("../../../../packages/db/package.json", import.meta.url));
const { Client, Pool } = require("pg");

export function check(ok, label) {
  if (!ok) throw Object.assign(new Error(label), { wave1: label });
}

function config(database, app) {
  const cfg = require(resolve(root, ".local.json"));
  const u = new URL(app ? cfg.DATABASE_URL : cfg.DATABASE_MIGRATION_URL);
  const user = app ? "rakazo_app" : "tlowner";
  check(
    ["postgres:", "postgresql:"].includes(u.protocol) &&
      u.hostname === "127.0.0.1" &&
      u.port === "55434" &&
      u.pathname === "/torchling3" &&
      u.username === user,
    "local fixture configuration",
  );
  return {
    host: u.hostname,
    port: 55434,
    user,
    password: decodeURIComponent(u.password),
    database,
    ssl: false,
    options: "-c lock_timeout=2s -c statement_timeout=30s",
    application_name: "wave1_acl",
    connectionTimeoutMillis: 5000,
  };
}

export function checkName(db) {
  check(
    typeof db === "string" && db.length <= 63 && /^torchling_[a-z0-9_]*[a-f0-9]{10,}$/.test(db),
    "expected unique clone",
  );
}

export async function verifyOwner(client, db) {
  const {
    rows: [r],
  } = await client.query(
    `SELECT current_user='tlowner' AND session_user=current_user
 AND current_database()=$1 AND current_setting('server_version_num')::int/10000=15 AND NOT pg_is_in_recovery()
 AND inet_server_addr()='127.0.0.1' AND inet_server_port()=55434 AND
 (SELECT system_identifier::text FROM pg_control_system())='7718798608938556652'
 AS ok,current_setting('data_directory') AS dir FROM pg_database WHERE datname=current_database()`,
    [db],
  );
  check(
    r?.ok && resolve(r.dir).toLowerCase() === resolve(root, "pgdata").toLowerCase(),
    "local PG15 identity",
  );
}

export async function session(db, app, fn) {
  if (db !== "postgres" || app) checkName(db);
  const client = new Client(config(db, app));
  try {
    await client.connect();
    if (!app) await verifyOwner(client, db);
    if (db !== "postgres") {
      const {
        rows: [r],
      } = await client.query(
        `SELECT current_database()=$1 AND session_user=current_user AND current_user=$2
 AND datdba='tlowner'::regrole AND datcollate='C' AND datctype='C' AND encoding=6
 AND EXISTS (SELECT FROM pg_namespace WHERE nspname='torchling_governance' AND nspowner=datdba)
 AND (SELECT count(*)=1 AND bool_and(id='tl3-local') FROM public.organization) AS ok
 FROM pg_database WHERE datname=current_database()`,
        [db, app ? "rakazo_app" : "tlowner"],
      );
      check(r?.ok, "clone identity");
      await client.query("SELECT set_config('wave1.target_db',$1,false)", [db]);
    }
    return await fn(client);
  } finally {
    await client.end();
  }
}

export function ownerPool(db) {
  checkName(db);
  const pool = new Pool({ ...config(db, false), max: 1 });
  pool.on("error", fail);
  pool.on("connect", (client) => client.on("error", fail));
  return pool;
}

export async function withRuntime(db, createDb, fn) {
  checkName(db);
  const conf = config(db, true);
  const endpoint = new URL(require(resolve(root, ".local.json")).DATABASE_URL);
  endpoint.search = "";
  endpoint.pathname = "/" + db;
  check(
    endpoint.username === conf.user &&
      endpoint.hostname === conf.host &&
      endpoint.port === String(conf.port),
    "runtime config",
  );
  const { prisma, pool } = createDb(endpoint.href, {
    encryptContent: false,
    poolMax: 4,
    applicationName: "wave1_acl_test",
  });
  try {
    const {
      rows: [r],
    } = await pool.query(
      "SELECT session_user=current_user AND current_user='rakazo_app' AND current_database()=$1 AS ok",
      [db],
    );
    check(r?.ok, "runtime login");
    return await fn({ prisma, pool });
  } finally {
    try {
      await prisma.$disconnect();
    } finally {
      await pool.end();
    }
  }
}

export function pgEnv(db) {
  const c = config(db, false);
  return {
    ...windowsEnvironment(process.env),
    PGHOST: c.host,
    PGPORT: String(c.port),
    PGUSER: c.user,
    PGPASSWORD: c.password,
    PGDATABASE: db,
    PGCONNECT_TIMEOUT: "5",
    PGSSLMODE: "disable",
  };
}

export function fail(error) {
  console.error("Wave 1 refused", error.wave1 ?? error.code ?? "unexpected failure");
  process.exitCode = 1;
}
