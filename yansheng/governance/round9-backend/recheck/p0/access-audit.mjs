import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

// Run from dev. Use the same native schema fixture and embedded PG as the HTTP suite.
// No external PostgreSQL driver, URL or workspace database credentials.
const fromApi = createRequire(resolve("apps/api/package.json"));
const fromDb = createRequire(fromApi.resolve("@rakazo/db"));
const fromPrisma = createRequire(fromDb.resolve("prisma/package.json"));
const fromDev = createRequire(fromPrisma.resolve("@prisma/dev"));
const { PGlite } = fromDev("@electric-sql/pglite");
const pg = new PGlite();
const dir = new URL("../../../", import.meta.url);
const statements = [];
const matrix = [];
const read = (f) => readFileSync(new URL(f, dir), "utf8");
const setup = readFileSync(
  resolve("apps/api/src/torchling/project-rls/fixture.test-support.ts"),
  "utf8",
)
  .split("export async function initialize()")[1]
  .split("await db.exec(`")[1]
  .split("`);")[0];
assert.match(setup, /CREATE ROLE rakazo_app LOGIN/);
async function apply(f) {
  const sql = read(f + ".sql");
  await pg.exec(sql);
  statements.push({
    file: f + ".sql",
    sha256: createHash("sha256").update(sql).digest("hex"),
    completed: true,
  });
}
async function query(sql) {
  return (await pg.query(sql)).rows;
}
const rights = `SELECT n.nspname||'.'||c.relname AS relation,c.relrowsecurity AS rls,c.relforcerowsecurity AS forced,
 coalesce((SELECT string_agg(polname,', ' ORDER BY polname) FROM pg_policy WHERE polrelid=c.oid),'') AS policies,
 coalesce((SELECT string_agg(tgname,', ' ORDER BY tgname) FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal),'') AS triggers,
 role_name,perm,
 CASE WHEN has_table_privilege(role_name,c.oid,perm) THEN '*'
 ELSE coalesce((SELECT string_agg(attname,',' ORDER BY attnum) FROM pg_attribute
 WHERE attrelid=c.oid AND attnum>0 AND NOT attisdropped AND perm<>'DELETE' AND CASE WHEN perm='DELETE' THEN false ELSE has_column_privilege(role_name,c.oid,attnum,perm) END),'') END AS cols
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 CROSS JOIN (VALUES ('rakazo_app'::name),('torchling_workspace_reader'::name)) r(role_name)
 CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE')) w(perm)
 WHERE c.relkind IN ('r','p','v') AND n.nspname IN ('public','torchling_governance')
 ORDER BY relation,role_name,perm`;
try {
  await pg.exec(setup);
  for (const file of readdirSync(new URL("migrations/", dir)).sort()) {
    if (/^0(0[1-9]|1[0-3])-.+\.sql$/.test(file)) await apply("migrations/" + file.slice(0, -4));
  }
  for (const file of [
    "company-workspaces",
    "private-positions",
    "company-workspaces",
    "torchling-governance-access",
  ])
    await apply(file);
  for (let pass = 1; pass <= 2; pass++) {
    await apply("torchling-governance-access");
    await apply("appointments/torchling-position-writes");
    const acl = await query(rights);
    matrix.push({
      pass,
      rows: acl.length,
      hash: createHash("sha256").update(JSON.stringify(acl)).digest("hex"),
    });
  }
  assert.equal(matrix[0].hash, matrix[1].hash);
  for (const file of [
    "company-private-chat",
    "torchling-bot-access",
    "workflow-drafts",
    "torchling-work",
    "torchling-work-review-guard",
  ])
    await apply(file);
  await pg.exec("RESET ROLE; SET SESSION AUTHORIZATION rakazo_app; SET app.rls_bypass='off'");
  const who = await query(
    "SELECT current_user,session_user,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user",
  );
  const acl = await query(rights);
  const sequences =
    await query(`SELECT c.relname,has_sequence_privilege(current_user,c.oid,'USAGE') AS app_usage,
 has_sequence_privilege('torchling_workspace_reader',c.oid,'USAGE') AS reader_usage FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE c.relkind='S' AND n.nspname='torchling_governance' ORDER BY c.relname`);
  const denies = {};
  for (const rel of ["project_sources", "principals", "rakazo_organization_binding"]) {
    try {
      await pg.query("SELECT * FROM torchling_governance." + rel + " LIMIT 1");
    } catch (error) {
      denies[rel] = error.code;
    }
    assert.equal(denies[rel], "42501");
  }
  const funcs =
    await query(`SELECT proname,proowner::regrole::text AS owner,prosecdef,proconfig,has_function_privilege(current_user,oid,'EXECUTE') AS executable
 FROM pg_proc WHERE pronamespace='torchling_governance'::regnamespace AND (proname LIKE 'gov_%' OR proname='work_review_ledger') ORDER BY proname`);
  const meta = { who, matrix, denies, statements, sequences, funcs };
  console.log(JSON.stringify({ who, matrix, denies, sequences }));
  const lines = [
    "# 内存 PostgreSQL 权限快照",
    "",
    "按实际有效权限统计。* 表示整表权限，空列表示无授权。仅对应本次测试夹具。",
    "",
    "| 表或视图 | 角色 | SELECT | INSERT | UPDATE | DELETE | RLS / FORCE | 策略 | 触发器 |",
    "|---|---|---|---|---|---|---|---|---|",
  ];
  for (let i = 0; i < acl.length; i += 4) {
    const block = acl.slice(i, i + 4),
      r = block[0];
    lines.push(
      "| " +
        [
          r.relation,
          r.role_name,
          ...["SELECT", "INSERT", "UPDATE", "DELETE"].map(
            (p) => block.find((s) => s.perm === p).cols,
          ),
          r.rls + " / " + r.forced,
          r.policies,
          r.triggers,
        ].join(" | ") +
        " |",
    );
  }
  lines.push(
    "",
    "## 双跑、对象摘要、序列与函数",
    "",
    "```json",
    JSON.stringify(meta, null, 1),
    "```",
    "",
  );
  writeFileSync(new URL("./acl.md", import.meta.url), lines.join("\n"));
} finally {
  await pg.close();
}
