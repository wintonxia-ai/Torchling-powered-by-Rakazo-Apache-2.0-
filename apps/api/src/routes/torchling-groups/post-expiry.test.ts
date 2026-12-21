import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Contract checks for the extra, opt-in isolated SQL scenario only. The
// production bridge's branch selection is already checked by expiry.test.ts.
const probe = readFileSync(new URL("./post-expiry.probe.sql", import.meta.url), "utf8")
  .replace(/--[^\n]*/g, "")
  .replace(/\s+/g, " ")
  .trim();
const compare = probe.split("DO $compare$")[1] ?? "";

describe("same-group readmission after source expiry", () => {
  it("uses the stored deadline, closes the old live period, then admits a new member in that group", () => {
    let previous = -1;
    for (const step of [
      "RETURNING valid_until INTO STRICT cutoff",
      "pg_sleep_until(cutoff+interval",
      "PERFORM expire_group_access(company,ws,lead_uid,cutoff)",
      "p.participant_id=prior AND p.left_at IS NOT NULL AND p.revoked_at IS NOT NULL",
      "SET LOCAL ROLE rakazo_app",
      "INSERT INTO group_invites",
      "UPDATE group_invites SET state='accepted'",
      "created_at>current_setting('probe.cutoff')::timestamptz",
      "INSERT INTO group_participants",
      "admission,c.next_seq FROM group_conversations c WHERE c.group_id='tlg_'||tag",
      "p.visible_from=1 AND p.joined_at>current_setting('probe.cutoff')::timestamptz",
      "group_work_source(company,ws,'tlt_'||tag,'tlm_'||tag) s WHERE s.active",
      "RESET ROLE",
      "DO $transition$",
      "SET LOCAL ROLE rakazo_app",
      "DO $compare$",
    ]) {
      const index = probe.indexOf(step, previous + 1);
      expect(index, step).toBeGreaterThan(previous);
      previous = index;
    }
    expect(probe.match(/expire_group_access\(/g)).toHaveLength(1);
    expect(probe).not.toMatch(/revoke_group_access\(|close_group_periods\(/);
  });
  it("compares one real source mutation per rollback without editing the authority ledger or bypassing its foreign keys", () => {
    const transition = probe.split("DO $transition$")[1]?.split("$transition$;")[0] ?? "";
    for (const [action, mutation] of [
      ["renew", "UPDATE project_sources SET valid_until="],
      ["replace", "UPDATE project_sources SET owner_id="],
      ["disable", "UPDATE project_sources SET enabled=false"],
      ["close", "UPDATE project_sources SET state='closed'"],
      ["stale", "UPDATE project_sources SET highest_seen=highest_seen+1"],
      ["delete", "DELETE FROM project_sources WHERE project_id=src"],
    ] as const)
      expect(transition).toContain(`WHEN '${action}' THEN ${mutation}`);
    expect(probe).toContain("current_setting('probe.disposable')<>'YES'");
    expect(probe).toContain("FROM source_owners x WHERE x.project_id=src");
    expect(probe).toContain("FROM project_events x WHERE x.project_id=src");
    expect(probe).toContain("p.platform_account_id<>lead_uid");
    expect(probe).not.toMatch(
      /\b(?:COMMIT|TRUNCATE|GRANT|CASCADE)\b|DISABLE TRIGGER|(?:INSERT INTO|UPDATE|DELETE FROM) (?:principals|source_owners|project_events|project_admin_grant)\b/i,
    );
    expect(probe).toMatch(/^\\set ON_ERROR_STOP on BEGIN; .* ROLLBACK;$/);
  });
  it("observes both read paths and the precise physical period, with conflicting evidence always rejected", () => {
    expect(probe).toContain("NOT IN ('observe','full','bounded')");
    expect(compare).toContain("p.participant_id=tag::uuid");
    expect(compare).toContain("p.subject_id=current_setting('probe.lead')");
    expect(compare).toContain("present AND readable AND source_count=1 AND active_count=1");
    expect(compare).toContain("closed AND NOT readable AND source_count=0");
    expect(compare).toContain("(action_name='renew' OR policy='bounded') AND NOT present");
    expect(compare).toContain("action_name<>'renew' AND policy='full' AND NOT closed");
    expect(compare).toContain(
      "RAISE NOTICE 'transition=% expectation=% present=% closed=% message=% sourceRows=% activeRows=%'",
    );
  });
  it("never accepts restored old history, damage to the independent owner or a cross-space revocation", () => {
    expect(compare).toContain(
      "group_readable_messages m WHERE m.message_id=current_setting('probe.old_mid')",
    );
    expect(compare).toContain(
      "group_work_source(company,ws,'tlt_'||tag,current_setting('probe.old_mid'))",
    );
    expect(compare).toContain("NOT group_management_open(company,ws,'tlg_'||tag)");
    expect(compare).toContain("NOT group_management_open(company,other_ws,'tlg_'||other_tag)");
    expect(compare).toContain("group_readable_messages m WHERE m.message_id='tlm_'||other_tag");
    expect(compare).toContain(
      "group_work_source(company,other_ws,'tlt_'||other_tag,'tlm_'||other_tag) s WHERE s.active",
    );
  });
});
