import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

function read(file: string) {
  return readFileSync(new URL(`../../../../../${file}`, import.meta.url), "utf8").replace(
    /\s+/g,
    " ",
  );
}
const sql = read("yansheng/governance/live-meetings/01-live-meetings-core.sql");
const grants = read("yansheng/governance/live-meetings/01a-live-meetings-grants.sql");
const store = read("packages/db/src/live-meetings/meeting-store.ts");
const tables = [
  "a_live_meetings",
  "a_live_meeting_seats",
  "a_live_meeting_turns",
  "a_live_meeting_transcripts",
  "a_live_meeting_decisions",
];
it("the W5 increment grants only composite reference rights and the reverse link never alters planner SQL", () => {
  expect(grants).toContain("GRANT REFERENCES (org_id,space_id,decision_id)");
  expect(grants).not.toMatch(/GRANT (SELECT|UPDATE|ALL)/i);
  expect(sql).toContain(
    "REFERENCES torchling_governance.a_w5_work_decisions(org_id,space_id,decision_id)",
  );
  expect(sql).toContain("quick_work_id uuid UNIQUE REFERENCES torchling_planner.quick_work(id)");
  expect(sql).not.toMatch(/ALTER TABLE (torchling_planner|torchling_governance.a_ai)/);
});
it("five FORCE RLS tables, no self-referencing predicates or competing update policies", () => {
  expect(sql.match(/CREATE TABLE IF NOT EXISTS/g)).toHaveLength(5);
  const policies = sql.match(/CREATE POLICY [^;]+;/g) ?? [];
  for (const name of tables) {
    const table = `torchling_governance.${name}`;
    expect(sql).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
    expect(sql).toContain(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
    const own = policies.filter((p) => p.includes(` ON ${table} `));
    expect(own.filter((p) => p.includes("FOR SELECT"))).toHaveLength(1);
    expect(own.filter((p) => /FOR (ALL|UPDATE)/.test(p))).toHaveLength(
      name.endsWith("transcripts") ? 0 : 1,
    );
    for (const p of own) {
      expect(p).not.toContain(`FROM ${table} `);
      expect(p).toContain("live_actor(org_id,space_id)");
      if (name.endsWith("seats") && p.includes("FOR SELECT"))
        expect(p).not.toMatch(/live_attended| FROM /);
    }
  }
  expect(sql).toContain("current_setting('app.rls_bypass',true)='off'");
  expect(sql).not.toMatch(/SECURITY DEFINER|GRANT DELETE/);
});
it("pins owner, non-reusable turns, unique active seats and append-only sequence", () => {
  for (const fragment of [
    "BEFORE UPDATE ON torchling_governance.a_live_meeting_seats",
    "NEW.brought_by_user_id IS DISTINCT FROM OLD.brought_by_user_id",
    "UNIQUE (meeting_id,seat_id,idempotency_key)",
    "PRIMARY KEY (meeting_id,seq)",
    "pg_notify('a_live_meeting_revoke'",
    "live_one_per_owner",
    "live_one_per_bot",
    "live_one_speaker",
    "GRANT SELECT,INSERT ON torchling_governance.a_live_meeting_transcripts",
  ])
    expect(sql).toContain(fragment);
  expect(store).toContain("speaking_fencing_epoch=speaking_fencing_epoch+1");
  expect(store).toContain("speaking_lock_expires_at<=clock_timestamp()");
  expect(store).toContain("speaking_turn_id=$2 AND speaking_fencing_epoch=$3");
});
it("requires signed audio provenance and an organization-only glossary", () => {
  const bridge = read("apps/api/src/torchling/live-meetings/bridge-auth.ts");
  expect(bridge).toContain("AND user_id IS NULL");
  expect(bridge).not.toMatch(/readAsrGlossary|correctVoiceTranscript/);
  expect(bridge).toContain("localVocabulary(entries)");
  expect(bridge).toContain("applyAsrGlossary(result.text, entries)");
  expect(sql).toContain("track_sid=ANY(s.track_sids)");
  expect(sql).toContain("m.room_sid=a_live_meeting_transcripts.room_sid");
});

it("turn RLS allows the current host one public interruption and keeps all previews owner-only", () => {
  const read = sql.match(/CREATE POLICY live_turns_read [^;]+;/)?.[0] ?? "";
  const update = sql.match(/CREATE POLICY live_turns_update [^;]+;/)?.[0] ?? "";
  const [using, check] = update.split(" WITH CHECK");
  for (const rule of [read, using, check]) {
    expect(rule).toContain("owner_user_id=torchling_governance.live_actor(org_id,space_id)");
    expect(rule).toContain("OR (NOT private_only AND");
    expect(rule).toContain("m.meeting_id=a_live_meeting_turns.meeting_id");
    expect(rule).toContain("m.host_user_id=torchling_governance.live_actor(m.org_id,m.space_id)");
    expect(rule).not.toContain("FROM torchling_governance.a_live_meeting_turns");
  }
  expect(check).toContain("NOT private_only AND state='interrupted'");
  expect(sql).toContain("(to_jsonb(NEW)-'state') IS DISTINCT FROM (to_jsonb(OLD)-'state')");
  expect(store).toMatch(/available\(interrupted\.rowCount\s*===\s*1\)/);
  expect(store).toMatch(/SpokenSummarySchema\.nullable\(\)\.parse\(saved\.spoken_summary\)/);
});
