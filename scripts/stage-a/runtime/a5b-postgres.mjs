import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";

import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { verifyManifest } from "../../../yansheng/governance/stage-a/00-manifest/verify-manifest.mjs";

const dir = mkdtempSync(join(realpathSync(tmpdir()), "a5b-pg-"));
const bin = resolve(process.argv[2]);
const data = join(dir, "data");
const owner = `a5b${randomUUID().replaceAll("-", "")}`;
const system = process.env;
const env = {
  SystemRoot: system.SystemRoot,
  Path: `${bin};${join(system.SystemRoot, "System32")}`,
  ComSpec: system.ComSpec,
  WINDIR: system.SystemRoot,
  USERNAME: system.USERNAME,
  USERDOMAIN: system.USERDOMAIN,
  PATHEXT: system.PATHEXT,
  TEMP: dir,
  TMP: dir,
  USERPROFILE: dir,
  APPDATA: dir,
  PGPASSFILE: join(dir, "none"),
  PGCONNECT_TIMEOUT: "3",
};
function run(exe, args, input) {
  return execFileSync(join(bin, `${exe}.exe`), args, {
    input,
    encoding: "utf8",
    env,
    windowsHide: true,
    stdio: exe === "pg_ctl" ? "ignore" : ["pipe", "pipe", "pipe"],
    timeout: 30000,
  })?.trim();
}
const src = resolve("yansheng/governance/stage-a");
const list = ["50-runtime/01-run.sql", "50-runtime/02-events.sql"];
const order = JSON.parse(readFileSync(join(src, "00-manifest/order.json"), "utf8"));
const stage = join(dir, "stage");
for (const part of ["00-manifest", "50-runtime"]) mkdirSync(join(stage, part), { recursive: true });
copyFileSync(
  join(src, "00-manifest/verify-manifest.mjs"),
  join(stage, "00-manifest/verify-manifest.mjs"),
);
order.files = list.map((path) => {
  copyFileSync(join(src, path), join(stage, path));
  return {
    path,
    sha256: createHash("sha256")
      .update(readFileSync(join(stage, path)))
      .digest("hex"),
  };
});
writeFileSync(join(stage, "00-manifest/order.json"), JSON.stringify(order));
const guard = verifyManifest(stage);
const version = run("initdb", ["--version"]);
assert.match(version, /15\./);
const reserve = createServer();
reserve.listen(0, "127.0.0.1");
await once(reserve, "listening");
const port = reserve.address().port;
assert(![55434, 56134, 54134, 53134].includes(port));
reserve.close();
await once(reserve, "close");
let started = false;
try {
  run("initdb", ["-D", data, "-U", owner, "-A", "trust", "--locale=C", "-E", "UTF8"]);
  run("pg_ctl", [
    "-D",
    data,
    "-l",
    join(dir, "pg.log"),
    "-o",
    `-p ${port} -h 127.0.0.1`,
    "-w",
    "start",
  ]);
  started = true;
  function sql(input, as = owner) {
    return run(
      "psql",
      [
        "-X",
        "-w",
        "-h",
        "127.0.0.1",
        "-p",
        String(port),
        "-d",
        "postgres",
        "-U",
        as,
        "-Atq",
        "-v",
        "ON_ERROR_STOP=1",
      ],
      input,
    );
  }
  const original = readFileSync(resolve("yansheng/governance/torchling-devices.sql"), "utf8");
  const t23 = original.slice(
    original.indexOf("CREATE TABLE IF NOT EXISTS torchling_governance.bot_device_binding"),
    original.indexOf("CREATE OR REPLACE TRIGGER immutable_device_event"),
  );
  assert(
    t23.includes("device_one_open_per_bot") && !/CREATE.*(?:FUNCTION|PROCEDURE|TRIGGER)/i.test(t23),
  );
  const id = randomUUID();
  sql(`CREATE ROLE rakazo_app LOGIN NOSUPERUSER NOBYPASSRLS;
 CREATE SCHEMA torchling_governance;
 GRANT USAGE ON SCHEMA torchling_governance TO rakazo_app;
 SET search_path= torchling_governance;
 CREATE TABLE work_orders(org text,space_id text,id uuid, PRIMARY KEY(org,space_id,id));
 CREATE TABLE company_workspaces(org text PRIMARY KEY);
 INSERT INTO company_workspaces VALUES('o');
 CREATE TABLE public.bots(id text PRIMARY KEY,"archivedAt" timestamptz);
 INSERT INTO public.bots(id) VALUES('first'),('second');
 ${t23}
 ALTER TABLE bot_device_binding ADD COLUMN harness_host_id text, ADD COLUMN harness_bot_id text;
 CREATE ROLE binding_test LOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA torchling_governance TO binding_test;
 GRANT SELECT,UPDATE ON public.bots TO binding_test;
 GRANT SELECT,INSERT,UPDATE(ends_at) ON bot_device_binding TO binding_test;
 GRANT SELECT,INSERT ON device_binding_events TO binding_test;
 INSERT INTO work_orders VALUES('o','s','${id}');
 INSERT INTO bot_device_binding(org,space_id,user_id,bot_id,id,device_id,binding_version,proof_ref) VALUES('o','s','u','b','${id}','d',1,'proof');`);
  execFileSync(
    process.execPath,
    ["--import", "tsx", "packages/db/src/stage-a/runtime/pg-binding.mts", String(port)],
    { env, windowsHide: true, timeout: 15000 },
  );
  // Both migrations commit twice in a single psql connection. Include policies,
  // constraints, column grants and FORCE state in the repeatability check.
  const ddl = list.map((path) => readFileSync(join(src, path), "utf8")).join("\n");
  const inspect = `SELECT jsonb_build_object(
    'pid',pg_backend_pid(),
    'schema',jsonb_build_object(
      'indexes',(SELECT jsonb_agg(indexdef ORDER BY indexname) FROM pg_indexes WHERE schemaname='torchling_governance'),
      'policies',(SELECT jsonb_agg(p ORDER BY tablename,policyname) FROM pg_policies p WHERE schemaname='torchling_governance'),
      'columns',(SELECT jsonb_agg(c ORDER BY table_name,ordinal_position) FROM information_schema.columns c WHERE table_schema='torchling_governance'),
      'grants',(SELECT jsonb_agg(c ORDER BY table_name,column_name,privilege_type,grantee) FROM information_schema.column_privileges c WHERE table_schema='torchling_governance'),
      'constraints',(SELECT jsonb_agg(pg_get_constraintdef(oid) ORDER BY conname,conrelid) FROM pg_constraint WHERE connamespace='torchling_governance'::regnamespace),
      'rls',(SELECT jsonb_agg(jsonb_build_array(relname,relrowsecurity,relforcerowsecurity) ORDER BY relname) FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relkind='r')
    ));`;
  const passes = sql([ddl, inspect, ddl, inspect].join("\n"))
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  assert.equal(passes.length, 2);
  assert(Number.isSafeInteger(passes[0].pid));
  assert.deepEqual(passes[0], passes[1]);
  const schema = JSON.stringify(passes[0].schema);
  assert.equal(
    sql(
      "select count(*) from pg_class where relname in ('a_local_event','a_local_run') and relrowsecurity and relforcerowsecurity",
    ),
    "2",
  );
  const ctx =
    "SET search_path=torchling_governance; SET app.org_id='o';SET app.user_id='u';SET app.space_id='s'; SET app.rls_bypass='off';";
  const app = (q) => sql(ctx + q, "rakazo_app");
  assert.equal(
    app("SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user"),
    "f",
  );
  app(`INSERT INTO a_local_run VALUES ('r','o','s','u','b','${id}','d','c','${id}',1,'i','a','e',NULL,NULL,'w',repeat('a',40),'running');
 INSERT INTO a_local_event VALUES ('o','s','u','r',1,'v','c','op','ok',repeat('a',64),'ref');
 UPDATE a_local_run SET receipt_cursor=1 WHERE run_id='r';`);
  const count = "select count(*) from a_local_run;select count(*) from a_local_event";
  assert.equal(app(count).replace(/\s/g, ""), "11");
  for (const key of ["user_id", "space_id", "org_id", "rls_bypass"])
    assert.equal(app(`SET app.${key}='x';${count}`).replace(/\s/g, ""), "00");
  for (const q of [
    "DELETE FROM a_local_run",
    "UPDATE a_local_event SET kind='x'",
    "UPDATE a_local_run SET engine_ref='x'",
    "SET app.space_id='x';INSERT INTO a_local_event VALUES ('o','s','u','r',2,'y','c','op','ok',repeat('a',64),'ref')",
  ]) {
    assert.throws(
      () => app(q),
      (e) => /permission denied|row-level security/i.test(String(e.stderr)),
    );
  }
  sql(
    "delete from torchling_governance.a_local_event;update torchling_governance.a_local_run set receipt_cursor=0",
  );
  const acks = JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "tsx", "packages/db/src/stage-a/runtime/pg-probe.mts", String(port)],
      { env, windowsHide: true, encoding: "utf8", timeout: 15000 },
    ),
  );
  assert.equal(app("SELECT state FROM a_local_run"), "frozen");
  console.log(
    JSON.stringify({
      acks,
      t23: "concurrent 1/2, preview unchanged, revision 2, delayed rejected, shared device",
      version,
      port,
      guard,
      passes: 2,
      backendPids: passes.map((pass) => pass.pid),
      cursorReadback: true,
      schema: createHash("sha256").update(schema).digest("hex"),
      forced: 2,
      nonPrivileged: true,
      denied: 8,
    }),
  );
} finally {
  if (started || existsSync(join(data, "postmaster.pid")))
    run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
  assert(!existsSync(join(data, "postmaster.pid")));
  assert.equal(realpathSync(dir), dir);
  rmSync(dir, { recursive: true, force: false });
  console.log("Cluster removed", !existsSync(dir));
}
