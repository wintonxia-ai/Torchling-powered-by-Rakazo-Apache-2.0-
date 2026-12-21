import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyOwner } from "../acl/local.mjs";
import { windowsEnvironment } from "./environment.cjs";

export const here = fileURLToPath(new URL(".", import.meta.url));
export const root = resolve(here, "../../../..");
const require = createRequire(join(root, "packages/db/package.json"));
const { Client } = require("pg");
export const local = require(resolve(root, "../.local.json"));
const source = "torchling3";
const admin = new URL(local.DATABASE_MIGRATION_URL);
const app = new URL(local.DATABASE_URL);
export const org = local.TORCHLING_COMPANY_WORKSPACE_ORG;
export const pgPort = Number(admin.port || 5432);
export function check(value, label) {
  if (!value) throw Object.assign(new Error(label), { step: label });
}
function address(base, db) {
  const url = new URL(base);
  url.pathname = "/" + db;
  return url;
}
async function connect(base, db, readOnly = false) {
  const client = new Client({
    connectionString: address(base, db).href,
    application_name: "wave1_verification",
    connectionTimeoutMillis: 5000,
    options: readOnly ? "-c default_transaction_read_only=on" : "",
  });
  await client.connect();
  try {
    const {
      rows: [identity],
    } = await client.query(
      `SELECT current_database()=$1 AS target, current_setting('server_version_num')::int AS version,
 inet_server_addr()='127.0.0.1' AND inet_client_addr()='127.0.0.1' AND inet_server_port()=$2 AS local,
 current_setting('transaction_read_only')='on' AS readonly, current_user='rakazo_app' AS app,
 rolsuper AS superuser,rolbypassrls AS bypass, rolcreatedb OR rolsuper AS can_create FROM pg_roles WHERE rolname=current_user`,
      [db, pgPort],
    );
    check(
      identity?.target &&
        identity.local &&
        Math.trunc(identity.version / 10000) === 15 &&
        identity.readonly === readOnly,
      "database identity",
    );
    if (base === app) check(identity.app && !identity.superuser && !identity.bypass, "app role");
    else check(identity.can_create, "clone owner");
    return { client, identity };
  } catch (e) {
    await client.end();
    throw e;
  }
}
function pg(command, db, args, input) {
  const bin = join("D:/Program Files/pg15/bin", command + ".exe");
  const env = {
    ...windowsEnvironment(process.env),
    PGHOST: "127.0.0.1",
    PGPORT: String(pgPort),
    PGDATABASE: db,
    PGUSER: decodeURIComponent(admin.username),
    PGPASSWORD: decodeURIComponent(admin.password),
    PGAPPNAME: "wave1_snapshot",
    PGCONNECT_TIMEOUT: "5",
    PGSSLMODE: "disable",
    PGOPTIONS: db === source ? "-c default_transaction_read_only=on" : "",
  };
  const exec = (argv, payload) =>
    spawnSync(bin, argv, {
      windowsHide: true,
      env,
      maxBuffer: 128 * 1024 * 1024,
      timeout: 90000,
      input: payload,
    });
  check(/PostgreSQL\) 15\./.test(exec(["--version"]).stdout?.toString()), command + " PG15");
  const r = exec(["--no-password", "--dbname", db, ...args], input);
  check(r.status === 0, command + " snapshot " + r.status);
  return r.stdout;
}
export async function withClone(report, fn) {
  for (const u of [admin, app])
    check(
      ["postgres:", "postgresql:"].includes(u.protocol) &&
        u.hostname === "127.0.0.1" &&
        u.host === admin.host &&
        u.pathname === "/" + source &&
        !u.search &&
        !u.hash &&
        ![53134, 54134].includes(pgPort),
      "local source",
    );
  check(app.username === "rakazo_app" && org, "local settings");
  const name = "torchling_wave1_c_" + randomBytes(10).toString("hex");
  const { client: origin, identity } = await connect(admin, source, true);
  try {
    await verifyOwner(origin, source);
    const {
      rows: [s],
    } = await origin.query(
      "select to_regnamespace('torchling_governance') is not null and (select oid=16384 and datdba=current_user::regrole from pg_database where datname=current_database()) as governance,pg_database_size(current_database())<536870912 as small",
    );
    check(s.governance && s.small, "source identity");
    report.source = {
      name: source,
      version: identity.version,
      readOnly: identity.readonly,
      local: identity.local,
      utc: (await origin.query("select current_setting('TimeZone')='UTC' as utc")).rows[0].utc,
    };
  } finally {
    await origin.end();
  }
  const dump = pg("pg_dump", source, [
    "--format=custom",
    "--no-subscriptions",
    "--no-publications",
    "--lock-wait-timeout=1500",
  ]);
  check(dump.subarray(0, 5).toString() === "PGDMP", "snapshot format");
  const { client: maintenance } = await connect(admin, "postgres");
  const identify = async () =>
    (
      await maintenance.query(
        "select oid from pg_database where datname=$1 and datdba=current_user::regrole",
        [name],
      )
    ).rows[0]?.oid;
  let owned = false,
    oid;
  try {
    await verifyOwner(maintenance, "postgres");
    await maintenance.query(
      "create database " + name + " template template0 encoding 'UTF8' lc_collate 'C' lc_ctype 'C'",
    );
    owned = true;
    oid = await identify();
    check(oid, "clone ownership");
    report.clone = { name, oid, dropped: false };
    check(report.source.utc, "source UTC");
    report.clone.maintenanceUtc = (
      await maintenance.query("select current_setting('TimeZone')='UTC' as utc")
    ).rows[0].utc;
    await maintenance.query("alter database " + name + " set timezone='UTC'");
    const { client: db } = await connect(admin, name);
    try {
      await verifyOwner(db, name);
      pg(
        "pg_restore",
        name,
        ["--exit-on-error", "--single-transaction", "--no-subscriptions", "--no-publications"],
        dump,
      );
      dump.fill(0);
      check(
        (
          await db.query(
            `select count(*)>=13 and bool_and(email like '%@example.invalid') as ok from public."user"`,
          )
        ).rows[0].ok,
        "synthetic fixture",
      );
      const { client: verify, identity: role } = await connect(app, name, true);
      try {
        report.clone.utc = (
          await verify.query("select current_setting('TimeZone')='UTC' as utc")
        ).rows[0].utc;
      } finally {
        await verify.end();
      }
      check(report.clone.utc, "database UTC");
      report.clone.role = {
        user: "rakazo_app",
        superuser: role.superuser,
        bypassRls: role.bypass,
        version: role.version,
      };
      await fn({ db, url: address(app, name).href, name });
    } finally {
      await db.end();
    }
  } finally {
    try {
      if (owned) {
        check(
          /^torchling_wave1_c_[a-f0-9]{20}$/.test(name) && oid && oid === (await identify()),
          "drop ownership",
        );
        await maintenance.query("drop database " + name);
        report.clone.dropped = !(
          await maintenance.query("select 1 from pg_database where datname=$1", [name])
        ).rowCount;
        check(report.clone.dropped, "drop verification");
      }
    } finally {
      await maintenance.end();
    }
  }
}
