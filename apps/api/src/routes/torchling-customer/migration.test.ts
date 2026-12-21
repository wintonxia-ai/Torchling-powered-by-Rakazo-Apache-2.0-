import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Static SQL contracts only. No connection, migration or privileged role.
function sql(name: string) {
  return readFileSync(
    new URL(`../../../../../yansheng/governance/torchling-customer-${name}.sql`, import.meta.url),
    "utf8",
  )
    .replace(/--[^\n]*/g, "")
    .replace(/\s+/g, " ");
}
const access = sql("access");
const retention = sql("retention");

it("binds the exclusive deadline to the original authority and Shanghai day in SQL", () => {
  expect(access).toContain(
    "least(p_until,s.expires_at, ((stamp AT TIME ZONE 'Asia/Shanghai')::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')",
  );
  expect(access).toContain("src.authority_epoch=s.epoch AND src.valid_until>clock_timestamp()");
  expect(access).toContain("src.version=src.highest_seen");
  expect(access).toContain("IF clock_timestamp()>=s.expires_at THEN RAISE EXCEPTION");
  expect(access).toContain("matched=cardinality(p_ids) AND clock_timestamp()<cutoff");
});
it("uses the current member and session in both the original and final admin check", () => {
  expect(access).toContain(
    "se.id=p_session AND se.\"userId\"=nullif(current_setting('app.user_id',true),'')",
  );
  expect(access).toContain("torchling_governance.t47_role(p_org) IN ('owner','admin')");
  expect(access).toContain("p.status='active'");
  expect(access.match(/NOT torchling_governance\.customer_admin\(p_org,p_session\)/g)).toHaveLength(
    2,
  );
});
it("keeps customer tables and privileged maintenance inaccessible to the HTTP role", () => {
  expect(access.match(/ENABLE ROW LEVEL SECURITY/g)).toHaveLength(4);
  expect(access.split("GRANT EXECUTE ON FUNCTION")[1]?.match(/customer_\w+/g)).toEqual([
    "customer_delivery",
    "customer_exchange",
  ]);
  expect(retention).not.toContain("GRANT EXECUTE");
  expect(access).toContain("customer_identity(s) IS DISTINCT FROM p_scope");
  expect(access).toContain("OR p_line<>1");
});
it("deletes records with their revoked scope and rolls back a failed residual check", () => {
  expect(access).toContain("REFERENCES torchling_governance.customer_scope(id) ON DELETE CASCADE");
  expect(retention).toContain(
    "DELETE FROM torchling_governance.customer_scope WHERE org=p_org AND id=p_id",
  );
  expect(retention).toMatch(
    /WHERE org=p_org AND id=ANY\(invalid\).*r.scope_id=ANY\(invalid\).*IF residual<>0 THEN RAISE EXCEPTION.*SET state='purged'/,
  );
});
it("requires a fresh isolated generation and a clean scope before release", () => {
  expect(access).toContain("g.state='open' AND g.started=pg_postmaster_start_time()");
  expect(retention).toMatch(
    /g.generation=p_generation AND g.state='purged'.*g.database_oid=.*FOR UPDATE.*IF NOT FOUND OR EXISTS.*THEN RETURN false; END IF; UPDATE .*SET state='open'/,
  );
});
