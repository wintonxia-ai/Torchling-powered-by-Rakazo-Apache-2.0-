import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Static SQL contracts only. Real execution and privilege checks run against
// the isolated PostgreSQL database in the delivery verification.
const raw = readFileSync(
  new URL("../../../../../yansheng/governance/org/torchling-org-departments.sql", import.meta.url),
  "utf8",
);
const sql = raw.replace(/--[^\n]*/g, "").replace(/\s+/g, " ");

it("adds department, member placement, state and immutable event tables under RLS", () => {
  for (const table of [
    "org_departments",
    "org_member_departments",
    "org_structure_state",
    "org_structure_events",
  ]) {
    expect(sql).toContain(`CREATE TABLE IF NOT EXISTS torchling_governance.${table}`);
    expect(sql).toContain(`ALTER TABLE torchling_governance.${table} ENABLE ROW LEVEL SECURITY`);
  }
  expect(sql).toContain("REVOKE ALL ON torchling_governance.org_departments");
  expect(sql).toContain("FROM PUBLIC,rakazo_app");
  expect(sql).toContain("immutable_org_structure_event");
  expect(sql).toContain("EXECUTE FUNCTION torchling_governance.reject_event_change()");
  expect(sql).toContain("org_departments_sibling_name_uq");
  expect(sql).toContain("composition IN ('human','mixed','ai')");
});

it("projects department nodes, revision and separated department/business fields from org_view", () => {
  expect(sql).toContain("'dept/'||d.id::text");
  expect(sql).toContain("'department',d.name,d.composition");
  expect(sql).toContain("LEFT JOIN torchling_governance.org_member_departments md");
  expect(sql).toContain("'revision',rev");
  expect(sql).toContain("coalesce(rev,1)");
  expect(sql).toContain("'departmentId',n.department_id");
  expect(sql).toContain("'businessTitle'");
  // Bots in AI teams keep their team parent; department placement is a separate field.
  expect(sql).toContain("WHEN b.team_id IS NOT NULL THEN 'team/'||b.team_id::text");
  expect(sql).not.toContain(
    "SELECT 'bot/'||b.bot, coalesce('dept/'||dd.id::text, CASE WHEN b.team_id IS NOT NULL",
  );
});

it("installs torchling-org.sql before the departments migration and verifies the merged org_view", () => {
  const runner = readFileSync(
    new URL("../../../../../yansheng/governance/org/apply-org-structure.mjs", import.meta.url),
    "utf8",
  );
  const first = runner.indexOf('path.join(here, "..", "torchling-org.sql")');
  const second = runner.indexOf('path.join(here, "torchling-org-departments.sql")');
  expect(first).toBeGreaterThan(-1);
  expect(second).toBeGreaterThan(first);
  expect(runner).toContain("'departmentId'");
  expect(runner).toContain("'businessTitle'");
  expect(runner).toContain("pg_get_functiondef('torchling_governance.org_view");
});

it("validates administrators, idempotency, real members and parent cycles", () => {
  expect(sql).toContain("coalesce(title,'') NOT IN ('owner','admin')");
  expect(sql).toContain("WHERE e.org=p_org AND e.request_id=p_request_id");
  expect(sql).toContain("prev.payload_digest IS DISTINCT FROM digest");
  expect(sql).toContain('FROM public.member m JOIN public."user" u ON u.id=m."userId"');
  expect(sql).toContain(
    "FROM torchling_governance.org_services(p_org,actor) b WHERE b.bot=p_member_id",
  );
  expect(sql).toContain("WITH RECURSIVE subtree AS");
  expect(sql).toContain("id=parent_uuid");
  expect(sql).toContain("state_rev IS DISTINCT FROM p_expected_revision");
  expect(sql).toContain("企业根节点不可删除");
  expect(sql).toContain('"code":"NODE_NOT_EMPTY"');
});

it("grants only execute to rakazo_app and never direct table privileges", () => {
  expect(sql).toContain(
    "GRANT EXECUTE ON FUNCTION torchling_governance.org_view(text,text,boolean), torchling_governance.org_node_add(text,text,uuid,text,text,text,text,text,text), torchling_governance.org_node_adjust(text,text,uuid,text,text,text,text,integer), torchling_governance.org_node_delete(text,text,uuid,text,integer) TO rakazo_app",
  );
  expect(sql).toMatch(
    /has_table_privilege\('rakazo_app','torchling_governance\.org_departments','SELECT'\)/,
  );
  expect(sql).toMatch(
    /has_function_privilege\('rakazo_app', 'torchling_governance\.org_node_add\(text,text,uuid,text,text,text,text,text,text\)','EXECUTE'\)|has_function_privilege\('rakazo_app',\s*'torchling_governance\.org_node_add/,
  );
});
