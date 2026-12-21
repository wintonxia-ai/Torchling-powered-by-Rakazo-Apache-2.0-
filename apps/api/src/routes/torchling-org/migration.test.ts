import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Static SQL contracts only. Lock behavior requires a separate two-connection test.
const sql = readFileSync(
  new URL("../../../../../yansheng/governance/torchling-org.sql", import.meta.url),
  "utf8",
)
  .replace(/--[^\n]*/g, "")
  .replace(/\s+/g, " ");
const transfer =
  sql
    .split("CREATE OR REPLACE FUNCTION torchling_governance.org_transfer(")[1]
    ?.split("END $$;")[0] ?? "";
it("limits the design projection to administrators, own teams and authorized Bot recipients", () => {
  expect(sql).toContain("p_design AND title NOT IN ('admin','owner')");
  expect(sql).toContain("a.org=p_org AND a.owner_id=actor");
  expect(sql).toContain(
    "torchling_governance.bot_access_workspace(p_org,p_actor,b.id,s.id) IS NOT NULL",
  );
  expect(sql).toContain("p_actor=ANY(rp.recipients)");
});
it("binds preview to the issuing session, administrator, tenant, deadline and original leader", () => {
  expect(transfer).toContain(
    "e.actor_id=actor AND e.session_digest=digest AND e.actor_space=tenant",
  );
  expect(transfer).toContain("a.leader IS DISTINCT FROM q.previous_bot");
  expect(transfer).toContain("q.expires_at<=stamp");
  expect(sql).toContain("PRIMARY KEY(confirmation_id,action)");
  expect(sql).toContain("EXECUTE FUNCTION torchling_governance.reject_event_change()");
});
it("locks and checks both authority rows before advancing either and auditing the decision", () => {
  expect(transfer).toMatch(
    /ai_organizations .*owner_id=actor FOR UPDATE;.*a.revision IS DISTINCT FROM p_revision.*workflow_coordinators .*space_id=a.space_id FOR UPDATE;.*w.revision IS DISTINCT FROM p_grant/,
  );
  expect(transfer).toMatch(
    /UPDATE torchling_governance.ai_organizations SET leader=p_next,revision=revision\+1.*IF NOT FOUND THEN RAISE EXCEPTION.*UPDATE torchling_governance.workflow_coordinators SET bot=p_next,revision=revision\+1.*IF NOT FOUND THEN RAISE EXCEPTION.*VALUES\(p_confirmation,'decided'/,
  );
  expect(transfer).not.toMatch(
    /DELETE FROM|public\.messages|public\.threads|memory_documents|project_admin_grant/,
  );
});
it("requires both current revisions before opening native history", () => {
  expect(sql).toMatch(
    /t.owner_id=actor AND t.space_id=tenant AND t.revision=p_revision FOR SHARE.*w.bot=a.leader AND w.revision=p_grant.*FOR SHARE OF w,mm,b/,
  );
});
