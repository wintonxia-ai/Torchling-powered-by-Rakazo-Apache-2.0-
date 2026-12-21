import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { verifyManifest } from "../../../yansheng/governance/stage-a/00-manifest/verify-manifest.mjs";

const [bin, parent] = process.argv.slice(2);
assert(bin && parent && path.isAbsolute(parent));
const root = mkdtempSync(path.join(realpathSync(parent), "pg-test-"));
const source = "yansheng/governance/stage-a",
  meta = "00-manifest",
  phase = "30-schedule";
const overlay = path.join(root, "overlay");
mkdirSync(path.join(overlay, meta), { recursive: true });
mkdirSync(path.join(overlay, phase));
const order = JSON.parse(readFileSync(path.join(source, meta, "order.json"), "utf8"));
assert.equal(order.files.length, 0);
const sha = (b) => createHash("sha256").update(b).digest("hex");
const parts = ["01-mode.sql", "02-trace.sql"].map((n) => `${phase}/${n}`);
for (const file of parts) {
  const from = path.join(source, file);
  copyFileSync(from, path.join(overlay, file));
  order.files.push({ path: file, sha256: sha(readFileSync(from)) });
}
copyFileSync(
  path.join(source, meta, "verify-manifest.mjs"),
  path.join(overlay, meta, "verify-manifest.mjs"),
);
writeFileSync(path.join(overlay, meta, "order.json"), JSON.stringify(order, null, 2));
const manifest = verifyManifest(overlay);
assert.equal(manifest.verifiedFiles, 2);
const env = {
  ...Object.fromEntries(["SystemRoot"].map((name) => [name, process.env[name]])),
  PATH: process.env.PATH,
  TEMP: root,
  TMP: root,
  PGCLIENTENCODING: "UTF8",
  PGPASSFILE: path.join(root, "unused"),
  PGCONNECT_TIMEOUT: "5",
};
const run = (tool, args, input) =>
  execFileSync(path.join(bin, `${tool}.exe`), args, {
    env,
    input,
    cwd: root,
    windowsHide: true,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
const version = run("pg_ctl", ["--version"]);
assert.match(version, /15\./);
async function portNumber() {
  const server = createServer();
  await new Promise((ok, no) => server.on("error", no).listen(0, "127.0.0.1", ok));
  const port = server.address().port;
  await new Promise((ok) => server.close(ok));
  assert(![55434, 56134, 54134, 53134].includes(port));
  return port;
}
const port = await portNumber();
const data = path.join(root, "cluster");
const ctl = (...args) =>
  execFileSync(path.join(bin, "pg_ctl.exe"), ["-D", data, "-w", ...args], {
    env,
    windowsHide: true,
    stdio: "ignore",
  });
const sql = (q, user = "a3_owner", db = "a3_test") =>
  run(
    "psql",
    [
      "-X",
      "-w",
      "-qAt",
      "-v",
      "ON_ERROR_STOP=1",
      "-h",
      "127.0.0.1",
      "-p",
      String(port),
      "-U",
      user,
      "-d",
      db,
    ],
    q,
  );
const app = (q) => sql(q, "rakazo_app");
const schema = "torchling_governance";
const ctx =
  "SET app.org_id='o';SET app.space_id='s';SET app.user_id='u';SET app.bot_id='b';SET app.thread_id='t';";
const mode =
  "INSERT INTO torchling_governance.a_bot_mode VALUES ('o','s','b',1,'{\"exploration\":0,\"focus\":25,\"action\":50,\"verification\":75,\"caution\":100,\"collaboration\":25}','1','{}','u');";
const trace =
  "INSERT INTO torchling_governance.a_inference_trace (org,space_id,inference_id,phase,turn_id,reply_id,ordinal,run_id,uid,bot_id,thread_id,metrics,snapshot_ref,provider_attempt) VALUES ('o','s','I1','sent','turn','R',1,'run','u','b','t','{}','{}','a1');";
const count =
  "SELECT (SELECT count(*) FROM torchling_governance.a_bot_mode),(SELECT count(*) FROM torchling_governance.a_inference_trace);";
const fingerprint = `SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity,c.relacl,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid WHERE relnamespace='torchling_governance'::regnamespace AND relkind='r' AND a.attnum>0 ORDER BY 1,6;
 SELECT * FROM pg_policies WHERE schemaname='torchling_governance' ORDER BY tablename;
 SELECT indexdef FROM pg_indexes WHERE schemaname='torchling_governance' ORDER BY indexname;`;
let running = false;
const evidence = { version, port, manifest, sql: order.files, denied: [] };
function reject(name, query, match = /row-level security/i) {
  assert.throws(
    () => app(query),
    (err) => match.test(String(err.stderr)),
  );
  evidence.denied.push(name);
}
function clean(dir) {
  const absolute = realpathSync(dir);
  assert(absolute.startsWith(root + path.sep) && !lstatSync(dir).isSymbolicLink());
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    const stat = lstatSync(file);
    assert(!stat.isSymbolicLink());
    if (stat.isDirectory()) clean(file);
    else {
      assert(stat.isFile());
      unlinkSync(file);
    }
  }
  rmdirSync(dir);
}
try {
  run("initdb", [
    "-D",
    data,
    "-U",
    "a3_owner",
    "-A",
    "trust",
    "-E",
    "UTF8",
    "--locale=C",
    "--no-sync",
  ]);
  ctl("-l", path.join(root, "server.log"), "-o", `-h 127.0.0.1 -p ${port}`, "start");
  running = true;
  assert.equal(
    realpathSync(sql("SHOW data_directory;", "a3_owner", "postgres")),
    realpathSync(data),
  );
  sql(
    "CREATE ROLE rakazo_app LOGIN NOSUPERUSER NOBYPASSRLS;CREATE DATABASE a3_test;",
    "a3_owner",
    "postgres",
  );
  sql(`CREATE SCHEMA ${schema};GRANT USAGE ON SCHEMA ${schema} TO rakazo_app;`);
  const apply = () => {
    for (const f of parts) sql(readFileSync(path.join(overlay, f), "utf8"));
    return sha(sql(fingerprint));
  };
  evidence.first = apply();
  assert.equal(
    app("SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user;"),
    "f|f",
  );
  assert.equal(app(ctx + mode + trace + count), "1|1");
  evidence.second = apply();
  assert.equal(evidence.first, evidence.second);
  assert.equal(
    sql(
      "SELECT count(*) FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relkind='r' AND relrowsecurity AND relforcerowsecurity;",
    ),
    "2",
  );
  assert.equal(
    sql("SELECT count(*) FROM pg_proc WHERE pronamespace='torchling_governance'::regnamespace;"),
    "0",
  );
  for (const key of ["none", "org_id", "space_id", "user_id", "bot_id", "thread_id"]) {
    const wrong = key === "none" ? "" : `${ctx}SET app.${key}='wrong';`;
    assert.equal(app(wrong + count), key === "thread_id" ? "1|0" : "0|0");
    if (key !== "thread_id") reject(`mode ${key}`, wrong + mode);
    reject(`trace ${key}`, wrong + trace);
  }
  reject(
    "mode bad level",
    ctx + mode.replace("25", "35").replace("'b',1", "'b',2"),
    /check constraint/i,
  );
  reject("mode duplicate", ctx + mode, /duplicate key/i);
  reject("trace duplicate", ctx + trace, /duplicate key/i);
  for (const table of ["a_bot_mode", "a_inference_trace"])
    reject(`delete ${table}`, `${ctx}DELETE FROM ${schema}.${table};`, /permission denied/i);
  assert.equal(app(ctx + count), "1|1");
  const wire = execFileSync(
    process.execPath,
    ["--import", "tsx", "packages/adapters/src/stage-a/schedule/trace.test-support.mjs"],
    { env, encoding: "utf8", windowsHide: true, timeout: 20000 },
  );
  evidence.repository = JSON.parse(
    execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "packages/db/src/stage-a/schedule/db-case.test-support.mjs",
        String(port),
      ],
      { input: wire, env, encoding: "utf8", windowsHide: true, timeout: 20000 },
    ),
  );
  sql("DROP DATABASE a3_test;", "a3_owner", "postgres");
  evidence.dropped =
    sql("SELECT count(*) FROM pg_database WHERE datname='a3_test';", "a3_owner", "postgres") ===
    "0";
  assert(evidence.dropped);
} finally {
  if (running && existsSync(path.join(data, "postmaster.pid"))) ctl("-m", "fast", "stop");
  if (!existsSync(path.join(data, "postmaster.pid")) && existsSync(data)) clean(data);
  evidence.clusterRemoved = !existsSync(data);
  assert(evidence.clusterRemoved);
}
const free = createServer();
await new Promise((ok, no) => free.on("error", no).listen(port, "127.0.0.1", ok));
await new Promise((ok) => free.close(ok));
console.log(
  JSON.stringify(
    {
      ...evidence,
      portReleased: true,
      superuser: false,
      bypassRls: false,
      forcedRls: 2,
      routines: 0,
      overlay,
    },
    null,
    2,
  ),
);
