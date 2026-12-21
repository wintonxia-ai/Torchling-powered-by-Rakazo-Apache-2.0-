import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  createReadStream,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { cli, ensure, equal, options, sha256 } from "./web-gate.mjs";

const stageTables =
  "relnamespace='torchling_governance'::regnamespace AND relkind IN ('r','p') AND left(relname,2)='a_'";
const catalog =
  "WITH stage AS (SELECT * FROM pg_class WHERE " +
  stageTables +
  ")," +
  " f AS (SELECT c.* FROM pg_constraint c JOIN stage s ON s.oid=c.conrelid WHERE contype='f')," +
  " ix AS (SELECT i.* FROM pg_index i JOIN stage s ON s.oid=i.indrelid) " +
  "SELECT json_build_object('tables',count(*),'enabled',count(*) FILTER (WHERE relrowsecurity)," +
  "'forced',count(*) FILTER (WHERE relforcerowsecurity),'validatedFk',(SELECT count(*) FROM f WHERE convalidated)," +
  "'foreignKeys',(SELECT count(*) FROM f),'indexes',(SELECT count(*) FROM ix)," +
  "'validIndexes',(SELECT count(*) FROM ix WHERE indisvalid AND indisready)," +
  "'constraintsOK',(SELECT count(*)=2 FROM f WHERE conrelid='torchling_governance.a_evolution_decisions'::regclass AND " +
  "((conname='evolution_parent' AND confrelid='torchling_governance.a_evolution_proposals'::regclass) OR " +
  "(conname='evolution_event_scope' AND pg_get_constraintdef(oid)='FOREIGN KEY (org, space_id, actor_id, audit_event_id) REFERENCES torchling_governance.a_event(org, space_id, recipient_ref, event_id) ON DELETE RESTRICT')))," +
  "'roleOK',(SELECT rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)" +
  " AND NOT pg_has_role(oid,'tl_stage_a_migrator','MEMBER') AND NOT pg_has_role(oid,'rakazo_tl_outbox_worker','MEMBER')" +
  " AND NOT has_schema_privilege(oid,'torchling_governance','CREATE')" +
  " AND has_table_privilege(oid,'torchling_governance.a_event','SELECT')" +
  " AND NOT has_table_privilege(oid,'torchling_governance.a_event','DELETE')" +
  " AND NOT has_table_privilege(oid,'torchling_governance.a_evolution_decisions','INSERT')" +
  " FROM pg_roles WHERE rolname='rakazo_app')," +
  "'ownerOK',bool_and(NOT pg_has_role('rakazo_app',relowner,'MEMBER'))) FROM stage;";
// Pretty-print CHECK expressions to normalize equivalent AND nesting after pg_restore.
const fingerprint =
  "WITH stage AS (SELECT * FROM pg_class WHERE " +
  stageTables +
  ") " +
  "SELECT relname,pg_get_userbyid(relowner),coalesce((SELECT string_agg(x::text,',' ORDER BY x::text) FROM unnest(relacl) x),'') FROM stage ORDER BY 1;" +
  "SELECT tablename,policyname,permissive,roles,cmd,qual,with_check FROM pg_policies WHERE schemaname='torchling_governance' AND left(tablename,2)='a_' ORDER BY 1,2;" +
  "SELECT table_name,column_name,grantee,privilege_type,is_grantable FROM information_schema.column_privileges WHERE table_schema='torchling_governance' AND left(table_name,2)='a_' ORDER BY 1,2,3,4,5;" +
  "SELECT conrelid::regclass,conname,pg_get_constraintdef(c.oid,true) FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid WHERE " +
  stageTables +
  " ORDER BY conrelid::regclass::text,2,3;" +
  "SELECT indexdef FROM pg_indexes WHERE schemaname='torchling_governance' AND left(tablename,2)='a_' ORDER BY 1;";
const safe = /^[a-z][a-z0-9_]{0,47}$/;
export async function drill(args) {
  const { source, user } = args;
  ensure(
    typeof source === "string" &&
      typeof user === "string" &&
      safe.test(source) &&
      safe.test(user) &&
      isAbsolute(args["pg-bin"]) &&
      isAbsolute(args["data-dir"]),
  );
  const data = realpathSync.native(args["data-dir"]);
  const pid = readFileSync(join(data, "postmaster.pid"), "utf8").split(/\r?\n/);
  const port = Number(pid[3]);
  ensure(
    realpathSync.native(pid[1]) === data &&
      pid[5] === "127.0.0.1" &&
      pid[7].trim() === "ready" &&
      Number.isInteger(port) &&
      port > 1024 &&
      port <= 65535 &&
      ![5432, 53134, 54134, 55434, 56134].includes(port),
  );
  const db = "drill_" + randomUUID().replaceAll("-", "");
  const folder = mkdtempSync(join(tmpdir(), "tl-restore-")),
    dump = join(folder, "backup.dump");
  const env = {
    SystemRoot: Reflect.get(process.env, "SystemRoot"),
    Path: process.env.PATH,
    PGCONNECT_TIMEOUT: "5",
    PGCLIENTENCODING: "UTF8",
    PGPASSFILE: args.passfile ?? join(folder, "unused"),
    APPDATA: folder,
    HOME: folder,
    PGOPTIONS: "-c search_path=pg_catalog -c row_security=off",
  };
  const run = (exe, argv, input) =>
    execFileSync(join(args["pg-bin"], exe + (process.platform === "win32" ? ".exe" : "")), argv, {
      input,
      env,
      encoding: "utf8",
      stdio: "pipe",
      timeout: 3600000,
      windowsHide: true,
      maxBuffer: 16777216,
    }).trim();
  const connection = (name) => [
    "-w",
    "-h",
    "127.0.0.1",
    "-p",
    String(port),
    "-U",
    user,
    "-d",
    name,
  ];
  const sql = (name, query) =>
    run("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-Atq", ...connection(name)], query);
  const identity = () => {
    ensure(
      realpathSync.native(sql(source, "SHOW data_directory")) === data &&
        sql(source, "SHOW server_version_num").startsWith("15"),
    );
    ensure(readFileSync(join(data, "postmaster.pid"), "utf8").split(/\r?\n/)[0] === pid[0]);
  };
  const inspect = (name) => {
    const status = JSON.parse(sql(name, catalog));
    const expected = Number(args["expected-tables"] ?? 91);
    ensure(
      expected > 0 &&
        status.tables === expected &&
        status.enabled === expected &&
        status.forced === expected &&
        status.constraintsOK &&
        status.roleOK &&
        status.ownerOK &&
        status.foreignKeys === status.validatedFk &&
        status.indexes === status.validIndexes,
    );
    const counts = sql(
      name,
      "SELECT format('SELECT %L,count(*) FROM torchling_governance.%I;',relname,relname) FROM pg_class WHERE " +
        stageTables +
        " ORDER BY relname\n\\gexec\n",
    );
    ensure(counts.split(/\r?\n/).length === expected);
    return {
      ...status,
      catalogSha256: sha256(sql(name, fingerprint)),
      countsSha256: sha256(counts),
    };
  };
  let created = false;
  const startedAt = new Date().toISOString(),
    start = performance.now();
  try {
    for (const tool of ["psql", "pg_dump", "pg_restore"])
      ensure(/ 15\./.test(run(tool, ["--version"])));
    identity();
    const before = inspect(source);
    run("pg_dump", [...connection(source), "-Fc", "-f", dump]);
    const list = run("pg_restore", ["--list", dump]);
    ensure(list.includes(" TABLE DATA torchling_governance "));
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(dump)) hash.update(chunk);
    const begin = performance.now();
    identity();
    sql(source, "CREATE DATABASE " + db + " TEMPLATE template0;");
    created = true;
    run("pg_restore", [...connection(db), "--exit-on-error", dump]);
    const restored = inspect(db);
    ensure(
      equal(sha256(JSON.stringify(before)), sha256(JSON.stringify(restored))),
      "database drift",
    );
    return {
      verified: true,
      startedAt,
      version: run("pg_dump", ["--version"]),
      rtoMs: Math.ceil(performance.now() - begin),
      totalMs: Math.ceil(performance.now() - start),
      dumpBytes: statSync(dump).size,
      dumpSha256: hash.digest("hex"),
      tocEntries: list.split(/\r?\n/).filter((x) => /^\d+;/.test(x)).length,
      ...restored,
    };
  } finally {
    try {
      if (created) {
        identity();
        sql(source, "DROP DATABASE " + db + ";");
        ensure(sql(source, "SELECT count(*) FROM pg_database WHERE datname='" + db + "'") === "0");
      }
    } finally {
      if (existsSync(dump)) unlinkSync(dump);
      rmdirSync(folder);
    }
  }
}
if (import.meta.main)
  await cli("restore-drill", async () => {
    const args = options([
      "source",
      "user",
      "pg-bin",
      "data-dir",
      "passfile",
      "expected-tables",
      "out",
    ]);
    const result = { ...(await drill(args)), temporaryDatabaseRemoved: true };
    if (args.out)
      writeFileSync(args.out, JSON.stringify(result, null, 2), { flag: "wx", mode: 0o600 });
    return result;
  });
