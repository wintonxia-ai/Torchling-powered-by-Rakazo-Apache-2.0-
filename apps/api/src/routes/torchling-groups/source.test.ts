import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Static contract checks only. Runtime execution and real locks require the isolated
// database. These checks exercise the shipped SQL, not a duplicate access function.
const migration = readFileSync(
  new URL("../../../../../yansheng/governance/torchling-groups.sql", import.meta.url),
  "utf8",
);
const sql = migration.replace(/--[^\n]*/g, "").replace(/\s+/g, " ");
const definition = (name: string) =>
  sql.split(`FUNCTION torchling_governance.${name}(`)[1]?.split("$$;")[0] ?? "";
const source = definition("group_work_source");
const history =
  sql.split("VIEW torchling_governance.group_readable_messages")[1]?.split(";")[0] ?? "";
const dir = new URL(".", import.meta.url);
const routes = readdirSync(dir)
  .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
  .map((file) => readFileSync(new URL(file, dir), "utf8"))
  .join("\n");

describe("managed source SQL boundary", () => {
  it("declares the four-argument result and rejects missing, mismatched and bypassed context", () => {
    expect(source).toContain(
      "p_org text,p_space text,p_thread text,p_message text) RETURNS TABLE(group_id text,origin_bot_id text,active boolean,bot_ids text[])",
    );
    expect(source).toContain("caller text := NULLIF(current_setting('app.user_id',true),'')");
    expect(source).toContain("IF caller IS NULL");
    expect(source).toContain(
      "p_space IS DISTINCT FROM NULLIF(current_setting('app.space_id',true),'')",
    );
    expect(source).toContain("current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'");
    expect(source).toContain(
      "group_people(p_org,p_space,caller) x WHERE x.id=caller; IF NOT FOUND THEN RETURN;",
    );
    expect(definition("group_people")).toContain("work_people(p_org,p_space,p_target)");
  });
  it("locks the exact tenant thread before separately verifying the message belongs to its group", () => {
    expect(source).toContain("left(p_thread,4)<>'tlt_' OR left(p_message,4)<>'tlm_' THEN RETURN;");
    expect(source).toContain(
      "c.org=p_org AND c.space_id=p_space AND c.thread_id=p_thread FOR SHARE; IF NOT FOUND THEN RETURN;",
    );
    expect(source).toContain(
      "IF NOT EXISTS (SELECT 1 FROM torchling_governance.group_readable_messages m WHERE m.org=p_org AND m.space_id=p_space AND m.group_id=gid AND m.message_id=p_message) THEN RETURN;",
    );
    expect(source.indexOf("FOR SHARE;")).toBeLessThan(source.indexOf("group_readable_messages"));
    expect(source.match(/RETURN QUERY/g)).toHaveLength(1);
  });
  it("requires an unrevoked period for that user, Space membership and message", () => {
    expect(history).toContain("m.revoked_at IS NULL AND EXISTS (");
    expect(history).toContain("sm.id=p.member_key");
    expect(history).toContain("p.org=m.org AND p.space_id=m.space_id AND p.group_id=m.group_id");
    expect(history).toContain(
      "p.kind='human' AND p.subject_id=NULLIF(current_setting('app.user_id',true),'')",
    );
    expect(history).toContain(
      "p.revoked_at IS NULL AND p.visible_from<=m.seq AND (p.left_at IS NULL OR m.seq<=p.last_visible_seq)",
    );
    expect(history).not.toMatch(/\b(min|max)\(/i);
  });
  it("yields an empty array for former members even if their historical source is readable", () => {
    expect(source).toContain(
      "p.member_key=login_key AND p.left_at IS NULL AND p.revoked_at IS NULL) INTO present",
    );
    expect(source).toContain("SELECT gid,NULL::text,present, CASE WHEN present THEN ARRAY(");
    expect(source).toContain(
      "b.participant_id IS NOT NULL ORDER BY b.joined_at,b.id) ELSE ARRAY[]::text[] END",
    );
  });
  it("revokes previous periods, outstanding invitations and owner shares in one locked group", () => {
    const close = definition("close_group_periods");
    expect(definition("close_group_access")).toContain(
      "close_group_periods(p_group,p_user,p_actor,NULL)",
    );
    expect(definition("revoke_group_access")).toContain(
      "c.org=p_org AND c.space_id=p_space ORDER BY c.group_id FOR UPDATE",
    );
    expect(close).toContain("i.inviter_id=p_user");
    expect(close).toContain("i.kind='human' AND i.target_id=p_user");
    expect(close).toContain("owner_id=p_user AND revoked_at IS NULL");
    expect(close).toContain(
      "revoked_at=stamp,revoked_by=p_actor WHERE group_id=p_group AND kind='human' AND subject_id=p_user AND revoked_at IS NULL",
    );
  });
  it("checks the current scope and grant expiry separately from the Bot's audience", () => {
    const bots = definition("group_bots");
    expect(bots).toContain("g.org=p_org AND g.user_id=caller AND g.revoked_at IS NULL");
    expect(bots).toContain("g.expires_at IS NULL OR g.expires_at>clock_timestamp()");
    expect(bots).toContain("g.bot_kind='public' AND g.project_space_id IS NULL");
    expect(bots).toContain("g.bot_kind='project' AND g.project_space_id=p_space");
    expect(bots).toContain("bot_access_workspace(p_org,caller,b.id,ws.id)=c.shared");
    expect(bots).toContain("bot_access_workspace(p_org,caller,b.id,ws.id)=p_space");
    expect(bots).toContain("a.id=s.owner_id AND a.member_key=s.owner_key");
    expect(bots).toContain("p.share_id IS NOT DISTINCT FROM v.share_id");
  });
  it("keeps grant management, unfiltered bodies and global revocation out of app grants", () => {
    const grants = sql.split("GRANT USAGE ON SCHEMA")[1];
    expect(grants).toContain("group_work_source(text,text,text,text)");
    expect(grants).not.toMatch(
      /\.revoke_group_access|\.close_group_access|\.group_bot_invite_grants/,
    );
    expect(grants).toContain(
      "SELECT (group_id,message_id,revoked_at),UPDATE (revoked_at,revoked_by)",
    );
    expect(grants).toContain("GRANT SELECT ON torchling_governance.group_readable_messages");
    expect(sql).toContain("REVOKE ALL ON FUNCTION torchling_governance.group_people");
  });
  it("contains no native communication references, side-effect publishers or delivery calls", () => {
    const code = `${sql} ${routes}`;
    expect(code).not.toMatch(
      /\bpublic\.(chat_groups|chat_group_members|threads|messages|thread_reads|events|runs|tasks|external_messages)\b/i,
    );
    expect(code).not.toMatch(
      /\b(pg_notify|notify|publishSpaceChange|publishEvent|dialogueScope|directMessage|notifications|wakeRun|createThreadMessage|searchTokens|threadRead|chatGroup)\b/,
    );
    const writes = [
      ...code.matchAll(/\b(?:INSERT\s+INTO|DELETE\s+FROM|UPDATE)\s+([a-z_][\w.]+)\s+(?:SET|\()/gi),
    ];
    expect(writes.length).toBeGreaterThan(12);
    for (const match of writes)
      expect(match[1]).toMatch(
        /^(?:torchling_governance\.group_|torchling_discussion\.(?:replies|switches)$)/,
      );
    expect(routes).not.toMatch(/FROM\s+torchling_governance\.group_messages\b/);
  });
});
