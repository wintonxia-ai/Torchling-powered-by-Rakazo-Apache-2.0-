// @ts-check
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "../../..");
const routes = "apps/api/src/routes/";
test("production pins every non-probe route migration before its ACL", () => {
  const manifest = JSON.parse(
    readFileSync(resolve(root, "yansheng/governance/prod-install/prod-sql-manifest.json"), "utf8"),
  );
  const paths = manifest.steps.map((s) => s.path);
  const files = readdirSync(resolve(root, routes), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".sql") && !file.endsWith(".probe.sql"))
    .map((file) => routes + file.replaceAll("\\", "/"));
  assert.equal(paths.length, 530);
  assert.deepEqual(paths.filter((p) => p.startsWith(routes)).sort(), files.sort());
  assert.ok(paths.at(-5).endsWith("/15-force.sql"));
  assert.ok(paths.at(-4).endsWith("/16-runtime-binding-grants.sql"));
  assert.ok(paths.at(-3).endsWith("/17-runtime-four-harnesses.sql"));
  assert.ok(paths.at(-2).endsWith("/18-runtime-full-access.sql"));
  assert.ok(paths.at(-1).endsWith("/19-w5-schedule-role-grants.sql"));
  const online = readFileSync(resolve(root, paths.at(-1)), "utf8");
  const prepare = readFileSync(resolve(root, paths[499]), "utf8");
  const grants = online.slice(online.indexOf("GRANT USAGE"), online.indexOf("DO $verify$")).trim();
  assert.equal(grants.match(/AS RESTRICTIVE FOR SELECT TO rakazo_w5_schedule/g)?.length, 2);
  assert.ok(prepare.includes(grants));
  for (const channel of ["torchling-dialogues", "torchling-groups"]) {
    assert.ok(
      paths.indexOf(routes + channel + "/messaging.sql") <
        paths.indexOf(routes + "governance/rich-file-preview.sql"),
    );
  }
});

const { TEST_BOT_DEBUG_DATABASE_URL: url } = process.env;
if (url) {
  test("fresh PG15 runtime grants preserve tenant, debug and immutable-column boundaries", async () => {
    const target = new URL(url);
    assert.equal(target.protocol, "postgresql:");
    assert.equal(target.hostname, "127.0.0.1");
    assert.equal(target.username, "rakazo_app");
    assert.ok(target.port && !target.search && target.pathname.length > 1);
    const { Client } = createRequire(resolve(root, "packages/db/package.json"))("pg");
    const db = new Client({ connectionString: url });
    await db.connect();
    try {
      await db.query("BEGIN");
      const [role] = (
        await db.query(
          "SELECT current_user,rolsuper,rolbypassrls,pg_has_role('tlowner','MEMBER') AS owner FROM pg_roles WHERE rolname=current_user",
        )
      ).rows;
      assert.deepEqual(role, {
        current_user: "rakazo_app",
        rolsuper: false,
        rolbypassrls: false,
        owner: false,
      });
      const [tables] = (
        await db.query(
          "SELECT count(*)::int AS total, count(*) FILTER (WHERE relrowsecurity AND relforcerowsecurity)::int AS forced FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relkind IN ('r','p')",
        )
      ).rows;
      assert.deepEqual(tables, { total: 311, forced: 311 });
      assert.deepEqual(
        (
          await db.query(`SELECT has_schema_privilege('rakazo_w5_schedule','torchling_governance','USAGE')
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
    JOIN pg_class c ON c.oid=expected.rel`)
        ).rows,
        [{ ready: true }],
      );
      for (const [rel, access] of [
        ["bot_device_binding", "SELECT,INSERT,UPDATE,DELETE"],
        ["device_binding_events", "SELECT,INSERT,UPDATE,DELETE"],
        ["harness_requests", "SELECT,INSERT,UPDATE,DELETE"],
        ["workflow_coordinators", "SELECT"],
        ["company_workspaces", "UPDATE"],
        ["ai_org_members", "UPDATE"],
        ["bot_debug_grants", "INSERT,UPDATE,DELETE"],
        ["bot_debug_accesses", "SELECT,UPDATE,DELETE"],
        ["group_files", "SELECT,INSERT"],
        ["chat_uploads", "SELECT,INSERT"],
      ]) {
        const [r] = (
          await db.query(
            "SELECT has_any_column_privilege($1,'SELECT') AS s,has_any_column_privilege($1,'INSERT') AS i,has_any_column_privilege($1,'UPDATE') AS u,has_table_privilege($1,'DELETE') AS d",
            ["torchling_governance." + rel],
          )
        ).rows;
        for (const op of access.split(","))
          assert.equal(r[op[0].toLowerCase()], false, rel + " " + op);
      }
      for (const col of ["org", "scope_kind", "scope_key"]) {
        const [r] = (
          await db.query(
            "SELECT has_column_privilege('torchling_governance.a_doc_revocation_fences',$1::text,'UPDATE') AS allowed",
            [col],
          )
        ).rows;
        assert.equal(r.allowed, false, col);
      }
      for (const projection of [
        "reply_to,reply_answer FROM bot_dm_turn",
        "reply_to FROM direct_messages",
        "seq,bytes FROM dialogue_files",
        "pinned,muted FROM dialogue_preferences",
        "reply_to FROM group_readable_messages",
        "bytes FROM visible_group_files",
        "bytes FROM authored_group_files",
        "bytes FROM own_chat_uploads",
        "org,uid FROM active_bot_debuggers",
        "capture_until FROM bot_debug_grants",
        "payload_sealed FROM personal_debug_events",
        "space_id,published_at FROM workflow_releases",
        "revision FROM workflow_design_events",
        "actor FROM workflow_events",
        "node,state,lease FROM workflow_node_runs",
        "decision,child_run FROM task_delegations",
        "tries,next_at,created_at FROM engineering_requests",
        "request_id,workflow_state FROM current_workflow_engineering_jobs",
      ]) {
        const sql =
          "SELECT " + projection.replace(" FROM ", " FROM torchling_governance.") + " LIMIT 1";
        assert.equal((await db.query(sql)).rowCount, 0, projection);
      }
    } finally {
      await db.query("ROLLBACK");
      await db.end();
    }
  });
}
