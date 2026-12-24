import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { tsImport } from "tsx/esm/api";

const [bin, parent] = process.argv.slice(2);
assert(bin && parent);
const root = mkdtempSync(join(resolve(parent), "approvals-pg-"));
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
assert.notEqual(port, 53134);
const db = ["-h", "127.0.0.1", "-p", String(port), "-d", "postgres"];
const sql = (query, role = "tlowner") =>
  run("psql", [...db, "-U", role, "-X", "-qAt", "-v", "ON_ERROR_STOP=1"], query);
const file = (name) =>
  readFileSync(resolve("yansheng/governance/prod-install", `${name}.sql`), "utf8");
assert.match(run("postgres", ["--version"]), /15\./);
run("initdb", ["-D", data, "-U", "bootstrap", "-A", "trust", "--locale=C", "-E", "UTF8"]);
run("pg_ctl", [
  "-w",
  "-D",
  data,
  "-l",
  join(root, "log"),
  "-o",
  `-h 127.0.0.1 -p ${port}`,
  "start",
]);

try {
  sql(
    "CREATE ROLE tlowner LOGIN NOSUPERUSER NOBYPASSRLS; CREATE ROLE tl_runtime_binding LOGIN; CREATE ROLE rakazo_app LOGIN; GRANT CREATE ON DATABASE postgres TO tlowner; GRANT CREATE ON SCHEMA public TO tlowner;",
    "bootstrap",
  );
  sql(`
 CREATE SCHEMA torchling_governance;
 GRANT USAGE ON SCHEMA torchling_governance TO tl_runtime_binding,rakazo_app;
 CREATE TABLE public.member("organizationId" text,"userId" text,role text);
 CREATE TABLE public.spaces(id text,"organizationId" text);
 CREATE TABLE public.space_members("organizationId" text,"spaceId" text,"userId" text);
 SET search_path=torchling_governance;
 CREATE TABLE enterprise_standard_versions(org text,revision int,enabled boolean);
 CREATE TABLE ai_organizations(org text,space_id text,revision int);
 CREATE TABLE org_permissions(org text,space_id text,revision int);
 CREATE TABLE a_bot_harness_profiles(org text,space_id text);
 CREATE TABLE bot_device_binding(id uuid,org text,space_id text);
 CREATE TABLE policy_subject_artifacts(org text,space_id text);
 CREATE TABLE bot_spec_grants(space_id text);
 CREATE TABLE harness_auth(binding uuid);
 `);
  const apply = () => {
    sql(file("45-runtime-write-authority"));
    const dump = run("pg_dump", [...db, "-U", "tlowner", "--schema-only"]).replace(
      /^\\(un)?restrict .+$/gm,
      "",
    );
    return createHash("sha256").update(dump).digest("hex");
  };
  const hash = apply();
  assert.equal(hash, apply());
  assert.equal(
    sql("SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user"),
    "f",
  );
  assert.equal(
    sql(
      "SELECT count(*) FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relname LIKE 'runtime_%' AND relkind='r' AND relrowsecurity AND relforcerowsecurity",
    ),
    "4",
  );
  assert.equal(
    sql(
      "SELECT reloptions @> ARRAY['security_invoker=true','security_barrier=true'] FROM pg_class WHERE oid='torchling_governance.runtime_policy_head_v1'::regclass",
    ),
    "t",
  );
  assert.equal(
    sql(
      "SELECT count(*) FROM pg_class c, lateral aclexplode(c.relacl) a WHERE c.relnamespace='torchling_governance'::regnamespace AND c.relname LIKE 'runtime_%' AND a.grantee=0",
    ),
    "0",
  );
  const ctx = (org = "o", space = "s", user = "u") =>
    `SET search_path=torchling_governance; SET app.org_id='${org}'; SET app.space_id='${space}'; SET app.user_id='${user}'; SET app.rls_bypass='off';`;
  const binding = (cmd, scope = ctx()) => sql(scope + cmd, "tl_runtime_binding");
  const epoch = () => Number(binding("SELECT policy_epoch FROM runtime_policy_head_v1"));
  sql(`${ctx()}INSERT INTO enterprise_standard_versions VALUES ('o',1,true)`);
  assert.equal(epoch(), 1);
  sql(`${ctx()}BEGIN; UPDATE enterprise_standard_versions SET enabled=false; ROLLBACK;`);
  assert.equal(epoch(), 1);
  for (const change of [
    "UPDATE enterprise_standard_versions SET enabled=false",
    "INSERT INTO ai_organizations VALUES ('o','s',1)",
    "INSERT INTO org_permissions VALUES ('o','s',1)",
    "INSERT INTO public.member VALUES ('o','u','owner')",
    "INSERT INTO public.space_members VALUES ('o','s','u')",
    "INSERT INTO bot_device_binding VALUES ('00000000-0000-4000-8000-000000000008','o','s')",
    "INSERT INTO harness_auth VALUES ('00000000-0000-4000-8000-000000000008')",
    "INSERT INTO a_bot_harness_profiles VALUES ('o','s')",
    "INSERT INTO policy_subject_artifacts VALUES ('o','s')",
    "INSERT INTO public.spaces VALUES ('s','o'); INSERT INTO bot_spec_grants VALUES ('s')",
  ]) {
    const before = epoch();
    sql(ctx() + change);
    assert(epoch() > before);
  }
  assert.equal(binding("SELECT count(*) FROM runtime_policy_head_v1", ctx("other")), "0");
  assert.equal(sql(`${ctx()}SELECT count(*) FROM runtime_policy_epochs`), "0");
  assert.equal(
    sql(`${ctx()}SELECT policy_epoch FROM runtime_policy_head_v1`, "rakazo_app"),
    String(epoch()),
  );
  const d = "repeat('a',64)";
  const id = "'00000000-0000-4000-8000-000000000001'";
  const keys = "'o','s','u','r','c','1'";
  const grant = `INSERT INTO runtime_write_grants(org,space_id,user_id,run_id,command_id,fence,bot_id,mode,scope_digest,policy_epoch,policy_digest,worktree_ref,grant_digest,max_count,max_bytes,expires_at)
 VALUES(${keys},'b','approve_writes',${d},${epoch()},${d},${d},${d},5,10485760,now()+interval '90 seconds')`;
  binding(grant);
  const insert = `INSERT INTO runtime_write_approvals(org,space_id,user_id,run_id,command_id,fence,approval_id,request_digest,rpc_id,policy_epoch,policy_digest,content_digest,target_digest,item_count,byte_count,review,expires_at)
 VALUES(${keys},${id},${d},'rpc',${epoch()},${d},${d},${d},1,4,'ask',now()+interval '60 seconds')`;
  binding(insert);
  assert.throws(() => binding(insert.replace("'rpc'", "'other'")));
  assert.throws(() => binding(insert.replace("000001'", "000002'")));
  assert.throws(() =>
    binding(
      insert.replace("000001'", "000002'").replace("'rpc'", "'other'").replace(",1,4,", ",6,4,"),
    ),
  );
  for (const tenant of [
    ctx("other"),
    ctx("o", "other"),
    ctx("o", "s", "other"),
    `${ctx()}SET app.rls_bypass='on';`,
  ]) {
    assert.equal(binding("SELECT count(approval_id) FROM runtime_write_approvals", tenant), "0");
    assert.throws(() => binding(grant, tenant));
  }
  assert.throws(() => sql(`${ctx()}SELECT approval_id FROM runtime_write_approvals`, "rakazo_app"));
  assert.throws(() => binding("UPDATE runtime_policy_epochs SET epoch=1"));
  const answer =
    "UPDATE runtime_write_approvals SET decision='allow',decided_by='u',decided_at=clock_timestamp()";
  assert.throws(() => binding(answer.replace("='u'", "='v'")));
  binding(answer);
  assert.throws(() => binding(answer));
  const consume = "UPDATE runtime_write_approvals SET consumed_at=clock_timestamp()";
  binding(consume);
  assert.throws(() => binding(consume));
  assert.throws(() => binding("UPDATE runtime_write_approvals SET consumed_at=NULL"));
  const receipt = `INSERT INTO runtime_worktree_receipts(org,space_id,user_id,run_id,command_id,fence,base_commit,changed_files,patch_digest,verification,cleanup_ref,delivery_digest)
 VALUES(${keys},repeat('b',40),ARRAY[${d}],${d},'passed',${d},${d})`;
  binding(receipt);
  assert.throws(() => binding(receipt));
  binding("UPDATE runtime_write_grants SET revoked_at=clock_timestamp()");
  assert.throws(() => binding("UPDATE runtime_write_grants SET revoked_at=NULL"));

  // Exercise the actual parameterized repository queries with the restricted
  // role. A psql-only fixture would miss parameter inference and column ACLs.
  const { Client } = createRequire(resolve("packages/db/package.json"))("pg");
  const repo = await tsImport(
    "../../../packages/db/src/stage-a/runtime/write-approvals.ts",
    import.meta.url,
  );
  const client = new Client({
    host: "127.0.0.1",
    port,
    database: "postgres",
    user: "tl_runtime_binding",
    ssl: false,
  });
  const sum = "c".repeat(64);
  sql(
    ctx() +
      "CREATE TABLE harness_requests(org text,uid text,bot text,target jsonb,result jsonb); GRANT SELECT ON harness_requests TO tl_runtime_binding; INSERT INTO harness_requests VALUES('o','u','b',jsonb_build_object('writeProof',repeat('c',64)),jsonb_build_object('bindingId','bid','revision',1));",
  );
  await client.connect();
  try {
    await client.query(ctx());
    const scope = { orgId: "o", userId: "u", spaceId: "s", botId: "b" };
    const policy = { policyEpoch: String(epoch()), policyDigest: sum };
    const expiresAt = new Date(Date.now() + 90000).toISOString();
    const grant = {
      policy,
      expiresAt,
      budget: { maxCount: 1, maxBytes: 16 },
      bindingProof: sum,
      rootRef: sum,
      isolation: { worktreeRef: sum },
      mode: "approve_writes",
    };
    const f = {
      lease: { bindingId: "bid", bindingRevision: "1", scopeDigest: sum, fence: "1" },
      runId: "run",
      commandId: "cmd",
      decision: "pending",
      rpcId: "rpc",
      approvalId: "00000000-0000-4000-8000-000000000010",
    };
    const card = {
      ...policy,
      ...f,
      expiresAt,
      review: "ask",
      effect: { contentDigest: sum, target: { id: sum }, count: 1, bytes: 16 },
    };
    await repo.registerWriteGrant(client, scope, f, grant);
    const lock = () => repo.lockWriteGrant(client, scope, "run", "cmd", "1", grant);
    await client.query("BEGIN");
    await lock();
    await repo.savePending(client, scope, f, card, grant);
    await client.query("COMMIT");
    await assert.rejects(
      repo.savePending(
        client,
        scope,
        f,
        { ...card, rpcId: "other", approvalId: "00000000-0000-4000-8000-000000000011" },
        grant,
      ),
      /budget/,
    );
    const allowed = { ...f, decision: "allow" };
    await repo.transitionApproval(client, scope, allowed, false);
    await assert.rejects(
      repo.transitionApproval(client, scope, { ...allowed, rpcId: "other" }, true),
    );
    await repo.transitionApproval(client, scope, allowed, true);
    await assert.rejects(repo.transitionApproval(client, scope, allowed, true));
    const receipt = {
      baseCommit: "c".repeat(40),
      changedFiles: [sum],
      patchDigest: sum,
      verification: "passed",
      worktreeRef: sum,
      cleanupRef: sum,
    };
    const save = (r) => repo.saveWorktreeReceipt(client, scope, "run", "cmd", "1", r);
    await assert.rejects(save({ ...receipt, changedFiles: ["f".repeat(64)] }), /unapproved/);
    await save(receipt);
    await save(receipt);
    await assert.rejects(save({ ...receipt, cleanupRef: "b".repeat(64) }), /conflict/);
    sql(`${ctx()}UPDATE enterprise_standard_versions SET enabled=true`);
    await assert.rejects(lock(), /revoked/);
    await repo.revokeWriteGrant(client, scope, "run");
  } finally {
    await client.end();
  }
  console.log(
    JSON.stringify({
      postgres: run("postgres", ["--version"]),
      hash,
      forced: 4,
      epoch: epoch(),
      replay: "blocked",
    }),
  );
} finally {
  run("pg_ctl", ["-D", data, "-w", "-m", "fast", "stop"]);
}
