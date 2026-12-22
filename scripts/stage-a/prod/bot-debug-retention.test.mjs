// @ts-check
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "../../..");
const install = resolve(root, "yansheng/governance/prod-install");

test("the production plan pins the retention step and all frozen Stage-A files", () => {
  const result = JSON.parse(
    execFileSync(process.execPath, [resolve(install, "install.mjs"), "--check"], {
      encoding: "utf8",
    }),
  );
  assert.equal(result.stageA, 35);
  assert.equal(result.tables, 117);
  const sql = readFileSync(resolve(install, "10-validate.sql"), "utf8");
  const grants = sql.match(/GRANT\s+[^;]+;/gi)?.map((s) => s.replace(/\s+/g, " "));
  assert.deepEqual(grants, [
    "GRANT SELECT(org,attempt,phase,payload_sealed,payload_expires,uid,space,run), UPDATE(payload_sealed,payload_state) ON torchling_governance.provider_dispatch_events TO rakazo_app;",
    "GRANT INSERT(org,uid,space,operation,reason,attempt,run,result) ON torchling_governance.bot_debug_accesses TO rakazo_app;",
  ]);
});

// Opt in only with a disposable, installed local PG15 database. Never use DATABASE_URL
// implicitly. The transaction rolls back its synthetic events and the audit together.
const { TEST_BOT_DEBUG_DATABASE_URL: url } = process.env;
if (url) {
  test("rakazo_app can expire once, cannot see other tenants or read the audit", async () => {
    const target = new URL(url);
    assert.equal(target.protocol, "postgresql:");
    assert.equal(target.hostname, "127.0.0.1");
    assert.equal(target.username, "rakazo_app");
    assert.ok(target.port && !target.search && target.pathname.length > 1);
    const { Client } = createRequire(resolve(root, "packages/db/package.json"))("pg");
    const { tsImport } = await import("tsx/esm/api");
    const { rlsBypassKey } = await tsImport(
      "../../../packages/db/src/database/row-security.ts",
      import.meta.url,
    );
    // Use the route's statement, including its locks and RETURNING projection.
    const route = readFileSync(
      resolve(root, "apps/api/src/routes/operations/bot-debug.ts"),
      "utf8",
    );
    const sql = route.match(/db\.\$executeRaw`(WITH due AS [^`]+)`/)?.[1];
    assert.ok(sql && !sql.includes("${"));
    const db = new Client({ connectionString: url });
    await db.connect();
    try {
      await db.query("BEGIN");
      const {
        rows: [role],
      } = await db.query(`
        SELECT session_user = 'rakazo_app' AND current_user = session_user
          AND NOT (rolsuper OR rolbypassrls OR pg_has_role(current_user,'tlowner','MEMBER'))
          AND current_setting('server_version_num')::int / 10000 = 15 AS ok
        FROM pg_roles WHERE rolname=current_user
          AND NOT has_any_column_privilege('torchling_governance.workflow_coordinators','SELECT')
          AND NOT has_any_column_privilege('torchling_governance.company_workspaces','UPDATE')
          AND NOT has_any_column_privilege('torchling_governance.bot_debug_grants','INSERT,UPDATE')
          AND NOT has_any_column_privilege('torchling_governance.router_plans','SELECT')`);
      assert.equal(role.ok, true);
      const key = rlsBypassKey(url);
      const system = () =>
        db.query(
          "SELECT set_config('app.rls_bypass','on',true),set_config('app.rls_bypass_key',$1,true)",
          [key],
        );
      await system();
      assert.equal((await db.query(sql)).rowCount, 0);
      const attempt = randomUUID();
      await db.query(
        `
        INSERT INTO torchling_governance.provider_dispatch_events
          (org,uid,space,bot,task,run,attempt,phase,provider,model,fields,payload_sealed,payload_state,payload_expires)
        VALUES ('one','u','s','b','t','r',$1,'dispatch','local','none','[]','old','captured',now()-interval '1 hour'),
               ('two','v','p','b','t','r',$1,'dispatch','local','none','[]','live','captured',now()+interval '1 hour')`,
        [attempt],
      );
      await db.query(`SET LOCAL app.rls_bypass_key=''; SET LOCAL app.user_id='v';
        SET LOCAL app.space_id='p'; SET LOCAL app.org_id='two'`);
      const visible = () =>
        db.query(
          "SELECT org,payload_sealed FROM torchling_governance.provider_dispatch_events WHERE attempt=$1",
          [attempt],
        );
      assert.equal((await visible()).rowCount, 0);
      await db.query("SET LOCAL app.rls_bypass='off'");
      assert.equal((await visible()).rowCount, 0);
      assert.equal((await db.query(sql)).rowCount, 0);
      await db.query(`DO $negative$
        BEGIN
          BEGIN
            PERFORM reason FROM torchling_governance.bot_debug_accesses;
            RAISE EXCEPTION 'audit read unexpectedly allowed';
          EXCEPTION WHEN insufficient_privilege THEN NULL; END;
          BEGIN
            INSERT INTO torchling_governance.bot_debug_accesses(org,uid,space,operation,reason,attempt,run,result)
            VALUES ('one','u','s','expire','forged',gen_random_uuid(),'r','expired');
            RAISE EXCEPTION 'cross-tenant audit unexpectedly allowed';
          EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END $negative$`);
      await system();
      assert.deepEqual((await visible()).rows, [{ org: "one", payload_sealed: "old" }]);
      assert.equal((await db.query(sql)).rowCount, 1);
      assert.deepEqual((await visible()).rows, [{ org: "one", payload_sealed: null }]);
      assert.equal((await db.query(sql)).rowCount, 0);
    } finally {
      try {
        await db.query("ROLLBACK");
      } finally {
        await db.end();
      }
    }
  });
}
