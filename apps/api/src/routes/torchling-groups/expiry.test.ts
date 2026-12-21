import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const governance = "../../../../../yansheng/governance/";
function read(file: string) {
  return readFileSync(new URL(file, import.meta.url), "utf8")
    .replace(/--[^\n]*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
const sql = read(governance.concat("torchling-groups.sql"));
const bridge = read(governance.concat("torchling-project-group-access.sql"));
const project = read(governance.concat("torchling-project.sql"));
const probe = read("./expiry.probe.sql");
const gate = read("./source.probe.sql");
const fn = (name: string) =>
  sql.split("FUNCTION torchling_governance.".concat(name, "("))[1]?.split("$$;")[0] ?? "";
const valid = "project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE";
const history =
  sql.split("VIEW torchling_governance.group_readable_messages")[1]?.split(";")[0] ?? "";

// These checks verify the exact SQL shipped to operators. Wall clock, privileges
// and real trigger behavior are exercised separately by the isolated probe.
describe("A02-5 source expiry SQL", () => {
  it("uses the installed project interface, never a second mapping or an assumed clock instant", () => {
    expect(project).toContain("FUNCTION torchling_governance.project_group_period_valid(");
    expect(project).toContain("p_since<=ps.valid_until");
    expect(project).toContain("ps.valid_until<=clock_timestamp()");
    expect(sql).toContain(
      "to_regprocedure('torchling_governance.project_group_period_valid(text,text,text,timestamptz)')",
    );
    expect(sql).not.toMatch(
      /FUNCTION torchling_governance\.project_group_period_valid\(|torchling_governance\.project_sources|\.on_source_leader_revoked\(/,
    );
    for (const code of [
      sql,
      read("./reads.ts"),
      read("./store.ts"),
      read("./messages.ts"),
      read("./members.ts"),
      read("./invites.ts"),
    ]) {
      expect(code).not.toMatch(
        /project_group_period_valid\([^)]*(?:now\(|clock_timestamp\(|current_timestamp)/i,
      );
    }
  });
  it("checks the exact interval in the history view and rechecks it after the source lock", () => {
    expect(history).toContain(valid);
    expect(history).toContain("FOR SHARE OF p");
    const source = fn("group_work_source");
    expect(source.indexOf(valid)).toBeGreaterThan(source.indexOf("FOR SHARE;"));
    expect(source.match(/group_readable_messages m/g)).toHaveLength(2);
    expect(fn("guard_group_message")).toContain("NEW.author_period=p.participant_id");
    expect(fn("guard_group_message")).toContain(valid);
    expect(fn("group_management_open")).toContain(valid);
    expect(fn("group_set_admin")).toContain(valid);
    expect(fn("group_revoke_member")).toContain(valid);
    const restore = fn("recover_group_owner");
    expect(restore).toContain(valid);
    expect(restore.split("FOR UPDATE;")[1]).toContain(
      "project_group_period_valid(org,space_id,subject_id,joined_at) IS TRUE",
    );
  });
  it("retains both invitation timestamps, checks the original issuer and applies them again at admission", () => {
    const invite = fn("group_invite_valid");
    expect(invite).toContain("p.participant_id=p_issuer");
    expect(invite).toContain(valid);
    expect(invite).toContain(
      "project_group_period_valid(p.org,p.space_id,p.subject_id,p_created) IS TRUE",
    );
    expect(invite).toContain(
      "project_group_period_valid(p.org,p.space_id,p_target,p_created) IS TRUE",
    );
    const guard = fn("guard_group_admission");
    expect(guard).toContain(
      "group_invite_valid(NEW.group_id,NEW.inviter_period, CASE WHEN NEW.kind='human' THEN NEW.target_id END,NEW.created_at)",
    );
    expect(guard).toContain(
      "group_invite_valid(i.group_id,i.inviter_period, CASE WHEN i.kind='human' THEN i.target_id END,i.created_at)",
    );
    expect(guard).toContain("group_management_open(NEW.org,NEW.space_id,NEW.group_id)");
    expect(read("./invites.ts")).toContain(
      "group_invite_valid(group_id,inviter_period,target_id,created_at) RETURNING *",
    );
  });
  it("rejects a lapsed private share and its dependent Bot without dropping independent Bot grants", () => {
    const share = fn("group_share_valid");
    expect(share).toContain(
      "project_group_period_valid(s.org,s.space_id,s.owner_id,s.created_at) IS TRUE",
    );
    expect(share).toContain(valid);
    expect(share).toContain(
      "p.joined_at<=s.created_at AND (p.left_at IS NULL OR p.left_at>=s.created_at)",
    );
    expect(fn("group_bots")).toContain(valid);
    expect(fn("group_bots")).toContain("group_share_valid(s.group_id,s.share_id)");
    expect(fn("guard_group_admission")).toContain("group_share_valid(NEW.group_id,NEW.share_id)");
    expect(read("./reads.ts")).toContain(
      "share_id IS NULL OR torchling_governance.group_share_valid(group_id,share_id)",
    );
    expect(fn("expire_group_access")).not.toContain("group_bot_invite_grants");
  });
  it("separates bounded governance expiry from full revocation and rejects NULL and future cutoffs", () => {
    const expire = fn("expire_group_access");
    expect(expire).toContain(
      "p_org text,p_space text,p_user text,p_until timestamptz) RETURNS void",
    );
    expect(expire).toContain(
      "IF p_until IS NULL OR p_org IS NULL OR p_space IS NULL OR p_user IS NULL THEN RAISE",
    );
    expect(expire).toContain("IF p_until>clock_timestamp()");
    expect(expire).toContain("c.org=p_org AND c.space_id=p_space ORDER BY c.group_id FOR UPDATE");
    expect(expire).toContain("close_group_periods(gid,p_user,'project_expiry',NULL,p_until)");
    expect(expire).not.toMatch(
      /revoke_group_access\(|close_group_access\(|project_group_period_valid\(/,
    );
    expect(sql).toContain(
      "close_group_periods(p_group,p_user,p_actor,p_key,'infinity'::timestamptz)",
    );
    const close = fn("close_group_periods");
    expect(close).toContain("IF p_until IS NULL THEN RAISE");
    expect(close).toContain("i.created_at<=p_until OR a.joined_at<=p_until");
    expect(close).toContain("i.target_id=p_user AND i.created_at<=p_until");
    expect(close).toContain("owner_key=p_key) AND created_at<=p_until");
    expect(close).toContain("s.owner_key=p_key) AND s.created_at<=p_until");
    expect(close).toContain("member_key=p_key) AND joined_at<=p_until");
    expect(close).toContain(
      "IF FOUND OR changed THEN UPDATE torchling_governance.group_conversations SET visibility_epoch=visibility_epoch+1",
    );
    expect(sql).not.toMatch(/GRANT [^;]*(?:expire_group_access|close_group_periods)/i);
    expect(gate).toContain("has_function_privilege(current_user,expire_access,'EXECUTE')");
    expect(gate).toContain(
      "PERFORM torchling_governance.expire_group_access(company,ws,viewer,clock_timestamp())",
    );
  });
  it("does not skip the OLD boundary on direct renewal even when the new source is active", () => {
    expect(bridge).toContain("checked_at timestamptz := clock_timestamp()");
    expect(bridge).toContain("continuing boolean := false");
    expect(bridge).toContain(
      "IF TG_OP='UPDATE' THEN continuing := NEW.owner_id IS NOT DISTINCT FROM OLD.owner_id AND NEW.enabled AND NEW.state='active' AND NEW.version=NEW.highest_seen AND NEW.valid_until>checked_at;",
    );
    expect(bridge).toContain("IF continuing AND OLD.valid_until>checked_at THEN RETURN NEW;");
    expect(bridge).toMatch(
      /IF continuing THEN .*?expire_group_access\( .*?OLD.valid_until\); ELSE .*?revoke_group_access\(target.org,target.result_id,target.platform_account_id\); END IF;/,
    );
    expect(bridge).toContain(
      "expire_group_access( target.org,target.result_id,target.platform_account_id,OLD.valid_until)",
    );
    expect(gate).toContain("lower(p.prosrc) LIKE '%expire_group_access(%old.valid_until%'");
    expect(probe).toContain(
      "PERFORM pg_sleep_until(renewal+interval '5 milliseconds'); UPDATE torchling_governance.project_sources SET valid_until=",
    );
    expect(probe).toContain(
      "PERFORM pg_sleep_until(deadline+interval '5 milliseconds'); IF NOT EXISTS",
    );
    expect(probe).toContain("p.participant_id IN (owners[1],on_boundary,departed)");
    expect(probe).toContain("p.joined_at>deadline AND p.left_at IS NULL AND p.revoked_at IS NULL");
    expect(probe).toContain("company||'-foreign',ws,lead_uid,deadline");
    expect(probe).toContain("group_work_source(company,other_ws,tids[4],mids[4])");
    expect(probe).toMatch(/ROLLBACK;$/);
    expect(probe).not.toMatch(/\bCOMMIT\b/i);
  });
});
