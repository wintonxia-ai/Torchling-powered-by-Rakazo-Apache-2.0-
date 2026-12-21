import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Text-level contract only. These checks neither execute PL/pgSQL nor exercise locks.
function source(relative: string) {
  return readFileSync(new URL(relative, import.meta.url), "utf8")
    .replace(/--[^\n]*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
const migration = source("../../../../../yansheng/governance/torchling-execution.sql");
const write = migration.split("AS $record$")[1]?.split("$record$;")[0] ?? "";
const authorize = migration.split("AS $authorize$")[1]?.split("$authorize$;")[0] ?? "";

describe("A07 PostgreSQL contract", () => {
  it("locks T14 before checking occupancy, T17 and the originally pinned T23", () => {
    expect(write).toMatch(
      /work_orders o WHERE o\.org=p_org AND o\.space_id=p_space AND o\.creator_id=p_user AND o\.id=p_work FOR UPDATE;.*execution_route x .*closed_at IS NULL FOR UPDATE;.*work_assignments x .*x\.bot_id=w\.lead_bot_id AND x\.granted_by=p_user FOR SHARE;.*device_current_binding\( p_org,p_space,p_session,a\.bot_id,t\.device_id,t\.binding_id,t\.binding_version\)/,
    );
  });

  it("rechecks the caller, reviewer, source, actual assignment and holds before replay", () => {
    expect(write).toContain("current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'");
    expect(write).toMatch(
      /execution_authorized\(w,a\) IS NOT TRUE.*public\.session s .*FOR SHARE;.*INTO prior FROM/,
    );
    expect(authorize).toContain("work_people(w.org,w.space_id,w.creator_id)");
    expect(authorize).toContain("work_people(w.org,w.space_id,w.reviewer_id)");
    expect(authorize).toContain(
      "review.delivery_id=w.current_delivery_id AND review.criteria_version=w.criteria_version AND review.decision='return'",
    );
    expect(authorize).toContain(
      "g.active AND left(g.group_id,4)='tlg_' AND a.bot_id=ANY(g.bot_ids)",
    );
    expect(authorize).toContain("b.leader_revision IS NOT DISTINCT FROM a.leader_revision");
    expect(authorize).toContain("execution_hold(source_id,a.bot_id)");
    expect(authorize).toContain("project_guard(source_id,source_owner,authority_version)");
  });

  it("reserves a single open slot and does not install an unlock operation", () => {
    expect(migration).toContain(
      "UNIQUE INDEX IF NOT EXISTS execution_route_open_uq ON torchling_governance.execution_route(work_id) WHERE closed_at IS NULL",
    );
    expect(migration).toContain("closed_at timestamptz CHECK (closed_at IS NULL)");
    expect(write).toContain("p_action NOT IN ('read','reserve','unknown','preflight')");
    expect(write).toMatch(
      /r\.work_revision<>w\.revision.*prior\.digest<>command_hash.*ROUTE_OCCUPIED.*INSERT INTO torchling_governance\.execution_route .*INSERT INTO torchling_governance\.execution_attempt /,
    );
    expect(write).toMatch(
      /r\.generation<>p_generation OR r\.fence<>p_fence .*t\.id<>p_attempt.*execution_route SET state='unknown'.*execution_attempt SET state='unknown'.*INSERT INTO torchling_governance\.execution_command /,
    );
  });

  it("locks and revalidates T14 before preflight, with no dispatch write or legacy backfill", () => {
    expect(write).toMatch(
      /execution_authorized\(w,a\) IS NOT TRUE.*login_expires<=.*w\.criteria_version<1.*translate\(w\.criteria.*w\.reviewer_id,w\.criteria_version,w\.criteria.*IF p_action='preflight'/,
    );
    expect(write).toContain("END,acceptance_hash) RETURNING * INTO STRICT r");
    const check = write.split("IF p_action='preflight' THEN")[1]?.split("ELSIF p_action<>")[0];
    expect(check).toMatch(
      /r\.id<>p_route.*r\.generation<>p_generation.*r\.fence<>p_fence.*t\.id<>p_attempt.*r\.state<>'active'.*t\.state<>'registered'.*r\.acceptance_digest IS DISTINCT FROM acceptance_hash/,
    );
    expect(check).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|EXECUTE)\b/);
    expect(migration).not.toMatch(/UPDATE .*?SET acceptance_digest/);
  });

  it("cannot bind another work order, generation, path or lead to an attempt", () => {
    expect(migration).toContain(
      "FOREIGN KEY (org,space_id,work_id,route_id,bot_id,creator_id,path,epoch,fence) REFERENCES torchling_governance.execution_route(org,space_id,work_id,id,bot_id,creator_id,path,generation,fence)",
    );
    expect(migration).toContain(
      "REFERENCES torchling_governance.work_assignments(org,space_id,work_id,bot_id,granted_by)",
    );
    expect(migration).toContain(
      "REFERENCES torchling_governance.bot_device_binding(org,space_id,user_id,bot_id,id)",
    );
    expect(migration).toContain(
      "path='gateway_remote' AND device_id IS NULL AND binding_id IS NULL AND binding_version IS NULL",
    );
  });

  it("uses one restricted function and never writes the upstream work, device or receipt tables", () => {
    expect(migration).toMatch(
      /^BEGIN; .*ENABLE ROW LEVEL SECURITY.*REVOKE ALL ON TABLE .*FROM PUBLIC,rakazo_app.* COMMIT;$/,
    );
    expect(migration.match(/GRANT [^;]+;/g)).toEqual([
      expect.stringMatching(
        /^GRANT EXECUTE ON FUNCTION torchling_governance\.execution_record\(.* TO rakazo_app;$/,
      ),
    ]);
    expect(migration).toContain("UNIQUE (org,producer,event_key)");
    expect(migration).toContain("path<>'orca_local' OR local_run_id<>orca_session_id");
    expect(migration).toContain(
      "gateway_task_id IS NOT NULL AND local_run_id IS NULL AND orca_session_id IS NULL",
    );
    expect(migration).toContain("IF t IN ('execution_command','runtime_receipt')");
    expect(migration).not.toMatch(
      /(?:INSERT INTO|UPDATE|DELETE FROM) (?:public\.|torchling_governance\.(?:work_|bot_device_binding|runtime_receipt))/i,
    );
  });

  it("guards the rollback-only probe before accessing its synthetic order", () => {
    const probe = source("./execution.probe.sql");
    expect(probe).toMatch(
      /ROLLBACK_ONLY.*current_database\(\).*torchling-a07-disposable-v1.*session_user<>current_user.*NOT rolsuper.*NOT rolbypassrls.*w\.confirm_id=confirmation.*execution_record\(/,
    );
    expect(probe).toContain("EXCEPTION WHEN SQLSTATE 'Z0701'");
    expect(probe).toContain("Preflight pin mismatch");
    expect(probe).toContain("ARRAY['child','switch','receipt','dispatch']");
    expect(probe).toContain("ROLLBACK;");
    expect(probe).not.toMatch(/\bCOMMIT;|\bSET ROLE\b/i);
  });
});
