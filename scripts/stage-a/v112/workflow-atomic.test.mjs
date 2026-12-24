import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";

const { Client } = createRequire(new URL("../../../packages/db/package.json", import.meta.url))(
  "pg",
);
test("generic workflow initializes once, leaves a standalone bot and a prior edition alone", async () => {
  const port = Number(process.argv[2]);
  assert.ok(Number.isInteger(port) && port >= 62000 && port < 65000);
  const db = new Client({ host: "127.0.0.1", port, database: "v112b_fixture", user: "postgres" });
  await db.connect();
  try {
    await db.query("BEGIN");
    await db.query(
      "SET LOCAL search_path=torchling_governance,public; SET LOCAL ROLE track_b_owner",
    );
    const id = randomUUID();
    await db.query(
      "INSERT INTO bots(id,\"spaceId\",\"userId\") VALUES ('lead','space','alice'),('standalone','home','alice'),('publisher','space','alice')",
    );
    await db.query("SELECT wf_init($1)", [id]);
    assert.equal(
      (await db.query("SELECT FROM ai_org_internal_workflows WHERE team=$1", [id])).rowCount,
      0,
    );
    await db.query(
      "INSERT INTO ai_organizations(id,org,owner_id,space_id,leader) VALUES($1,'org1','alice','space','lead')",
      [id],
    );
    await db.query("SELECT wf_init($1)", [id]);
    await db.query("SELECT wf_init($1)", [id]);
    const result = await db.query("SELECT * FROM ai_org_internal_workflows WHERE team=$1", [id]);
    assert.equal(result.rowCount, 1);
    const [row] = result.rows;
    // The migration owner may initialize the gate, but FORCE RLS prevents reading it back directly.
    assert.equal(
      (await db.query("SELECT FROM workflow_human_gates WHERE team=$1", [id])).rowCount,
      0,
    );
    await db.query("RESET ROLE");
    assert.deepEqual(
      (
        await db.query(
          "SELECT reviewer_ref FROM workflow_human_gates WHERE team=$1 AND node_id='verify'",
          [id],
        )
      ).rows,
      [{ reviewer_ref: "alice" }],
    );
    await db.query("INSERT INTO spaces VALUES ('space','org1')");
    await db.query(
      "INSERT INTO bot_specs(id,publisher,title,payload) VALUES ($1,'publisher','guide','{}')",
      [randomUUID()],
    );
    const subjects = await db.query(
      "SELECT subject_kind,compiled_digest FROM policy_subject_artifacts ORDER BY subject_kind",
    );
    assert.deepEqual(subjects.rows, [
      { subject_kind: "bot_specs", compiled_digest: "guide" },
      { subject_kind: "charter", compiled_digest: "charter" },
    ]);
    assert.equal(row.name, "标准协作交付流");
    assert.equal(row.edition, 1);
    assert.deepEqual(
      row.nodes.map((n) => n.name),
      ["目标澄清与分工", "方案与执行交付", "独立复核与把关", "汇总签收与归档"],
    );
    await db.query(`INSERT INTO space_members VALUES ('alice','org1','space');INSERT INTO ai_org_members SELECT id,'lead',NULL FROM ai_organizations;INSERT INTO bot_spec_grants(spec,owner_id,space_id,consumer,state,reason) SELECT id,'alice','space','lead','approved','fixture' FROM bot_specs;
 SET LOCAL app.org_id='org1';SET LOCAL app.space_id='space';SET LOCAL app.user_id='alice';SET LOCAL app.rls_bypass='off'; SET LOCAL ROLE rakazo_app;`);
    const refs = () => db.query("SELECT * FROM policy_refs_v1('org1','lead')");
    assert.equal((await refs()).rowCount, 2);
    assert.equal((await db.query("SELECT reviewer_ref FROM workflow_human_gates")).rowCount, 1);
    await db.query("SET LOCAL app.org_id='org2'");
    assert.equal((await db.query("SELECT reviewer_ref FROM workflow_human_gates")).rowCount, 0);
    await db.query("SET LOCAL app.org_id='org1'");
    await db.query(
      "RESET ROLE; UPDATE bot_spec_grants SET state='revoked';SET LOCAL ROLE rakazo_app",
    );
    assert.equal((await refs()).rowCount, 1);
  } finally {
    await db.query("ROLLBACK");
    await db.end();
  }
});
