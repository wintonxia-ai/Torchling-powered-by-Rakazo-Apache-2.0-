import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";

const [bin, parent] = process.argv.slice(2);
assert(bin && parent);
const root = mkdtempSync(join(resolve(parent), "fusion-pg-"));
const data = join(root, "data");
const server = createServer().listen(0, "127.0.0.1");
await once(server, "listening");
const { port } = server.address();
server.close();
await once(server, "close");
const run = (command, args, input) =>
  execFileSync(join(bin, command + (process.platform === "win32" ? ".exe" : "")), args, {
    cwd: root,
    windowsHide: true,
    input,
    encoding: "utf8",
    env: {
      // biome-ignore lint/suspicious/noUndeclaredEnvVars: local PG binaries require the Windows system directory.
      SystemRoot: process.env.SystemRoot,
      PATH: process.env.PATH,
      TMP: root,
      TEMP: root,
      PGCLIENTENCODING: "UTF8",
      PGOPTIONS: "-c client_min_messages=warning",
    },
    stdio: command === "pg_ctl" ? "ignore" : "pipe",
  })
    ?.trim()
    .replaceAll("\r\n", "\n");
const db = ["-h", "127.0.0.1", "-p", String(port), "-d", "postgres"];
const sql = (query, role = "tlowner") =>
  run("psql", [...db, "-U", role, "-X", "-qAt", "-v", "ON_ERROR_STOP=1"], query);
const file = (name) =>
  readFileSync(resolve("yansheng/governance/prod-install", name + ".sql"), "utf8");
assert.match(run("postgres", ["--version"]), /15\./);
run("initdb", ["-D", data, "-U", "bootstrap", "-A", "trust", "--locale=C", "-E", "UTF8"]);
run("pg_ctl", [
  "-w",
  "-D",
  data,
  "-l",
  join(root, "log"),
  "-o",
  "-h 127.0.0.1 -p " + port,
  "start",
]);
try {
  sql(
    "CREATE ROLE tlowner LOGIN; CREATE ROLE rakazo_app LOGIN; GRANT CREATE ON DATABASE postgres TO tlowner; GRANT CREATE ON SCHEMA public TO tlowner;",
    "bootstrap",
  );
  sql(`
CREATE TABLE public.spaces(id text,"organizationId" text,"pausedAt" timestamptz,"deletingAt" timestamptz,PRIMARY KEY(id,"organizationId"));
CREATE TABLE public."user"(id text PRIMARY KEY,"deactivatedAt" timestamptz,email text DEFAULT 'test@example.invalid');
CREATE TABLE public.session(id text PRIMARY KEY,"userId" text,"expiresAt" timestamptz,"activeOrganizationId" text);
CREATE TABLE public.threads(id text PRIMARY KEY,"userId" text,"spaceId" text,"botId" text,"groupId" text,"externalConversationId" text);
INSERT INTO public.session VALUES('sid','u',now()+interval '1 hour','o');
INSERT INTO public.threads VALUES('target','u','s','bot'),('another','v','s','bot');
CREATE TABLE public.member("organizationId" text,"userId" text,role text);
CREATE TABLE public.space_members("spaceId" text,"organizationId" text,"userId" text,role text);
INSERT INTO spaces VALUES ('s','o'),('p','o'),('t','other');
INSERT INTO "user" VALUES ('u'),('v'),('w'),('x');
INSERT INTO member VALUES ('o','u','member'),('o','v','member'),('o','w','member'),('other','x','member');
INSERT INTO space_members VALUES ('s','o','u','member'),('s','o','v','member'),('s','o','w','member'),('p','o','v','owner'),('t','other','x','owner');
INSERT INTO spaces VALUES ('q','o');
INSERT INTO "user" VALUES ('disabled',now());
INSERT INTO member VALUES ('o','disabled','member');
INSERT INTO space_members VALUES ('s','o','disabled','member'),('q','o','v','member'),('q','o','w','owner');
GRANT SELECT ON ALL TABLES IN SCHEMA public TO rakazo_app;
CREATE SCHEMA torchling_governance;
GRANT USAGE ON SCHEMA torchling_governance TO rakazo_app;
CREATE FUNCTION torchling_governance.visible_workspaces(o text,u text) RETURNS TABLE(id text) LANGUAGE sql AS $$
 SELECT "spaceId" FROM public.space_members WHERE "organizationId"=o AND "userId"=u $$;
`);
  sql(file("25-native-events"));
  const apply = () => {
    for (const name of [
      "43-schedule-collaboration",
      "44-fusion-delivery",
      "46-schedule-cross-space-busy",
    ])
      sql(file(name));
    const dump = run("pg_dump", [
      ...db,
      "-U",
      "tlowner",
      "--schema-only",
      "-n",
      "torchling_planner",
    ]).replace(/^\\(un)?restrict .+$/gm, "");
    return createHash("sha256").update(dump).digest("hex");
  };
  const first = apply();
  assert.equal(first, apply());
  assert.equal(
    sql(`SELECT count(*) FROM pg_proc p, LATERAL aclexplode(p.proacl) a
      WHERE p.oid='torchling_planner.event_busy_status(text,text,text,timestamptz,timestamptz)'::regprocedure
      AND a.grantee=0`),
    "0",
  );
  assert.equal(
    sql(
      `SELECT count(*) FROM pg_class WHERE relnamespace='torchling_planner'::regnamespace AND relkind='r' AND relrowsecurity AND relforcerowsecurity`,
    ),
    "9",
  );
  const app = (u, query, o = "o", s = "s") =>
    sql(
      `SET app.org_id='${o}';SET app.user_id='${u}';SET app.space_id='${s}';SET app.rls_bypass='off';${query}`,
      "rakazo_app",
    );
  const insert = (u, o, s) =>
    app(
      u,
      `INSERT INTO torchling_planner.native_events(org,space_id,owner_user_id,request_id,request_hash,title,time_zone,start_at,end_at) VALUES('${o}','${s}','${u}',gen_random_uuid(),'x','secret','UTC',now()+interval '10 minutes',now()+interval '30 minutes') RETURNING id`,
      o,
      s,
    );
  if (process.argv.includes("--services"))
    execFileSync(
      process.execPath,
      [
        resolve("node_modules/vitest/vitest.mjs"),
        "run",
        "apps/api/src/torchling/wave5/native-events.v112.test.ts",
        "apps/api/src/torchling/wave5/event-busy.test.ts",
        "apps/api/src/routes/torchlink/host-actions.test.ts",
      ],
      {
        env: { ...process.env, FUSION_PG_TEST_PORT: String(port) },
        stdio: "inherit",
        windowsHide: true,
      },
    );
  const id = insert("u", "o", "s");
  insert("v", "o", "p");
  insert("x", "other", "t");
  const grant = app(
    "u",
    "INSERT INTO torchling_planner.mail_reference_grants(org,space_id,owner_user_id,thread_id,mail_thread,message_id,content_digest) VALUES ('o','s','u','host','t','m','digest') RETURNING ref_id",
  );
  const refs =
    "SELECT source,tainted FROM torchling_planner.mail_reference_grants WHERE ref_id='" +
    grant +
    "' AND revoked_at IS NULL";
  assert.equal(app("u", refs), "external_mail|t");
  assert.equal(app("v", refs), "");
  assert.equal(app("u", refs, "o", "p"), "");
  assert.equal(app("x", refs, "other", "t"), "");
  assert.equal(
    app("v", "UPDATE torchling_planner.mail_reference_grants SET revoked_at=now() RETURNING 1"),
    "",
  );
  app("u", "UPDATE torchling_planner.mail_reference_grants SET revoked_at=now()");
  assert.equal(app("u", refs), "");
  assert.equal(
    sql(
      "SELECT count(*) FROM pg_class c, LATERAL aclexplode(c.relacl) acl WHERE c.relnamespace='torchling_planner'::regnamespace AND c.relkind IN ('v','r') AND acl.grantee=0",
    ),
    "0",
  );
  const busy = 'SELECT "userRef",status FROM torchling_planner.event_busy_v1';
  assert.equal(app("v", busy), "u|busy");
  assert.equal(app("v", "SELECT count(*) FROM torchling_planner.native_events"), "0");
  assert.equal(app("x", busy, "other", "t"), "x|busy");
  assert.equal(app("v", busy, "other", "t"), "");
  assert.equal(app("v", busy, "o", "p"), "v|busy");
  assert.equal(app("v", "SET app.rls_bypass='on';" + busy), "");
  assert.equal(
    sql(
      "SELECT string_agg(column_name,',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema='torchling_planner' AND table_name='event_busy_v1'",
    ),
    "userRef,start,end,status",
  );
  app(
    "u",
    `INSERT INTO torchling_planner.event_attendees(org,space_id,owner_user_id,event_id,user_ref) VALUES ('o','s','u','${id}','v')`,
  );
  assert.equal(
    app("u", "UPDATE torchling_planner.event_attendees SET response='accepted' RETURNING 1"),
    "",
  );
  assert.equal(
    app(
      "v",
      "UPDATE torchling_planner.event_attendees SET response='accepted',response_revision=1 RETURNING 1",
    ),
    "1",
  );
  assert.equal(app("v", "UPDATE torchling_planner.native_events SET revision=2 RETURNING 1"), "");
  assert.equal(app("w", "SELECT count(*) FROM torchling_planner.native_events"), "0");
  assert.equal(app("w", busy + " ORDER BY 1"), "u|busy\nv|busy");
  app(
    "u",
    `INSERT INTO torchling_planner.event_reminders(org,space_id,owner_user_id,event_id,occurrence_key,revision,recipient,fire_at,start_at)
 SELECT org,space_id,owner_user_id,id,start_at,revision,r,start_at-interval '15 minutes',start_at FROM torchling_planner.native_events CROSS JOIN unnest(ARRAY['u','v']) r`,
  );
  assert.throws(
    () => app("u", "UPDATE torchling_planner.event_reminders SET state='delivered'"),
    /row-level security/,
  );
  sql(`UPDATE public."user" SET "deactivatedAt"=now() WHERE id='v'`);
  const dispatch =
    "WITH tenant AS MATERIALIZED (SELECT set_config('app.org_id','o',true)) SELECT torchling_planner.deliver_due_events() FROM tenant";
  sql(dispatch, "rakazo_app");
  sql(dispatch, "rakazo_app");
  assert.equal(
    app("u", "SELECT recipient,state FROM torchling_planner.event_reminders ORDER BY recipient"),
    "u|delivered\nv|revoked",
  );
  assert.equal(app("v", busy), "");
  assert.equal(app("w", "SELECT count(*) FROM torchling_planner.event_reminders"), "0");
  console.log(
    JSON.stringify({
      pg: sql("SHOW server_version"),
      schemaSha256: first,
      passes: 2,
      forceRls: 9,
      tenantIsolation: true,
      inviteeIsolation: true,
      reminders: true,
      mailGrantIsolation: true,
      noPublicGrants: true,
    }),
  );
} finally {
  run("pg_ctl", ["-D", data, "-w", "-m", "fast", "stop"]);
}
