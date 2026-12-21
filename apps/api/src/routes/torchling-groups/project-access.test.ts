import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { GrantWithMember, ProjectAdminTransaction } from "../torchling-project/grants.js";
import { createProjectAdminRoutes } from "../torchling-project/mount.js";

function sql(path: string) {
  return readFileSync(new URL(path, import.meta.url), "utf8")
    .replace(/--[^\n]*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
const base = "../../../../../yansheng/governance/";
const project = sql(`${base}torchling-project.sql`);
const bridge = sql(`${base}torchling-project-group-access.sql`);
const groups = sql(`${base}torchling-groups.sql`);
const preflight = sql("./source.probe.sql");
const access = sql("./project-access.probe.sql");
const lifecycle = sql("./lifecycle.probe.sql");
const repeat = sql("./repeat.probe.sql");
const caller = "admin";
const org = "enterprise-a";
const space = "approved-a";
const memberId = "reader";

function projectRoute() {
  const actor = {
    userId: caller,
    spaceId: space,
    email: "admin@example.test",
    isDeploymentOwner: false,
  };
  const grant: GrantWithMember = {
    id: randomUUID(),
    userId: memberId,
    projectId: space,
    revision: 1,
    grantedByUserId: caller,
    grantedAt: new Date(0),
    revokedAt: null,
    revokedByUserId: null,
    memberName: "Test",
    grantedByName: "Admin",
    revokedByName: null,
    requestId: randomUUID(),
    commandHash: "test",
    revokeCommandHash: null,
    revokeRequestId: null,
  };
  const resolveProject = vi.fn(async (_org: string, id: string, _who: string) =>
    [space, "source-a"].includes(id) ? space : null,
  );
  const lockRelationship = vi.fn(async () => {});
  const revokeGrant = vi.fn<ProjectAdminTransaction["revokeGrant"]>(async (command) => ({
    ...grant,
    revokedByUserId: caller,
    revokeRequestId: command.requestId,
    revokedAt: new Date(1),
    revision: 2,
  }));
  const tx: ProjectAdminTransaction = {
    enterpriseAdmin: async () => ({ userId: caller, name: "Operator", role: "admin" }),
    lockRequest: async () => {},
    requestReceipt: async () => null,
    insertReceipt: async (input) => input,
    resolveProject,
    lockRelationship,
    revokeGrant,
    lockActiveGrant: async (tenant, id, uid) =>
      tenant === org && id === space && uid === memberId ? grant : null,
    projectInEnterprise: async (tenant, id) => tenant === org && id === space,
    enterpriseMember: async () => null,
    activeGrant: async () => null,
    insertGrant: async () => null,
    activeGrants: async () => [],
    revokedGrants: async () => [],
    enterpriseProjects: async () => [],
  };
  const origin = "https://fixture.test";
  const app = createProjectAdminRoutes({
    org,
    origin,
    sessionFor: async () => ({ actor }),
    store: { transaction: async (run) => run(tx) },
  });
  const revoke = (projectId: string) =>
    app.request("/api/v1/torchling/project-admins/revoke", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({ projectId, memberId, expectedRevision: 1, requestId: randomUUID() }),
    });
  return { resolveProject, lockRelationship, revokeGrant, revoke };
}

describe("A02-5 real project revoke handler with a transaction double", () => {
  it.each([space, "source-a"])(
    "normalizes %s before locking and writing the T47 row",
    async (id) => {
      const route = projectRoute();
      const response = await route.revoke(id);
      expect(response.status).toBe(200);
      expect(route.resolveProject).toHaveBeenCalledWith(org, id, caller);
      expect(route.resolveProject).toHaveBeenCalledBefore(route.lockRelationship);
      expect(route.lockRelationship).toHaveBeenCalledWith(org, space, memberId);
      expect(route.revokeGrant).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          org,
          projectId: space,
          userId: memberId,
          expectedRevision: 1,
          revokedByUserId: caller,
        }),
      );
    },
  );
  it("does not act on an ambiguous, unmapped or foreign source", async () => {
    const route = projectRoute();
    expect((await route.revoke("unresolved")).status).toBe(404);
    expect(route.lockRelationship).not.toHaveBeenCalled();
    expect(route.revokeGrant).not.toHaveBeenCalled();
  });
});

describe("A02-5 shipped migrations and executable probe contracts (no database)", () => {
  it("runs the actual migration and bridge in order and compares both directions on repeat", () => {
    expect(repeat).toContain("current_setting('probe.disposable')<>'YES'");
    expect(repeat).toContain("c.relowner=current_user::regrole");
    expect(repeat).toContain(
      "\\ir ../../../../../yansheng/governance/torchling-groups.sql \\ir ../../../../../yansheng/governance/torchling-project-group-access.sql",
    );
    expect(repeat.match(/EXCEPT ALL/g)).toHaveLength(2);
    expect(repeat).toContain("cardinality(owners)+cardinality(admins)+cardinality(pending)");
  });
  it("checks enabled row triggers on exact relations and permissions before any fixture write", () => {
    const gate = preflight.split("$install$;")[0] ?? "";
    expect(gate).not.toContain("INSERT INTO");
    for (const text of [
      "t.tgrelid=grants_table",
      "t.tgtype=17",
      "t.tgattr::text=a.attnum::text",
      "t.tgfoid=hook",
      "t.tgenabled IN ('O','A')",
      "p.prosecdef",
      "t.tgname='require_canonical_project'",
      "t.tgname='source_leader_group_access'",
      "t.tgname='project_leader_group_access'",
      "missing, disabled or misbound",
      "invalid runtime permissions",
      "has_column_privilege(current_user,'torchling_governance.group_participants','role','INSERT,UPDATE')",
      "close_old_group_membership",
      "freeze_after_owner_exit",
      "guard_group_invitation",
      "guard_group_period",
      "guard_group_share",
      "repair_group_memberships()",
      "recover_group_owner(text,text,text,uuid,uuid,uuid)",
    ])
      expect(gate).toContain(text);
  });
  it("resolves approved enterprise mappings only and rejects ambiguous or historical alias grants", () => {
    expect(project).toContain(
      "w.org=p_org AND w.kind='project' AND w.state='approved' AND (w.result_id=p_project OR w.source=p_project)",
    );
    expect(project).toContain("resolved IS NOT NULL AND resolved <> candidate THEN RETURN NULL");
    expect(bridge).toContain(
      "HAVING count(DISTINCT w.result_id)=1 AND min(w.result_id)=g.project_id",
    );
    expect(bridge).toContain("active noncanonical project grants require reconciliation");
    expect(bridge).toContain("require_canonical_project BEFORE INSERT");
    expect(bridge).toContain("OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL");
    expect(bridge).toContain("revoke_group_access(OLD.org_id,OLD.project_id,OLD.user_id)");
    expect(bridge).toContain("w.org=b.platform_organization_id");
    expect(bridge).toContain("w.source=OLD.project_id");
    expect(bridge).toContain(
      "revoke_group_access(target.org,target.result_id,target.platform_account_id)",
    );
  });
  it("drives both identifiers through the real T47 transition and checks both read paths and control space", () => {
    expect(access).toContain("\\ir source.probe.sql");
    expect(access).toContain(
      "(1,'space',ws,space_reader), (2,'source',project_source,source_reader)",
    );
    expect(access).toContain("project_sources ps ON ps.project_id=w.source");
    expect(access).toContain("resolve_admin_space(company,route.project_id,admin_uid)");
    expect(access).toContain("UPDATE torchling_governance.project_admin_grant");
    expect(access).not.toMatch(
      /INSERT INTO torchling_governance.project_admin_grant|revoke_group_access\(/,
    );
    expect(access).toContain("which=2 AND (NOT msg_ok OR NOT source_ok OR NOT still_present)");
    expect(access).toContain("which=1 AND (msg_ok OR source_ok OR still_present)");
    for (const probe of [preflight, access, lifecycle]) {
      expect(probe).toContain("\\set ON_ERROR_STOP on");
      expect(probe).toMatch(/ROLLBACK;$/);
      expect(probe).not.toMatch(/\bCOMMIT\b/i);
    }
  });
  it("locks old keys, including departed history, invitations in both directions and dependent shares", () => {
    expect(groups).toContain(
      'AFTER DELETE OR UPDATE OF id,"organizationId","spaceId","userId" ON public.space_members',
    );
    expect(groups).toContain('b.uid=OLD."userId" AND b.binding=OLD.id');
    expect(groups).toContain(
      "ORDER BY c.group_id FOR UPDATE LOOP PERFORM torchling_governance.close_group_periods(gid,OLD.",
    );
    for (const field of ["i.target_key", "owner_key", "s.owner_key", "member_key"]) {
      expect(groups).toContain(`(p_key IS NULL OR ${field}=p_key)`);
    }
    expect(groups).toContain("a.member_key=p_key");
    expect(groups).toContain("g.project_member_key=login_key");
    expect(groups).toContain("project_member_key=OLD.id AND revoked_at IS NULL");
    expect(groups).toContain('sm."userId"=b.uid AND sm.id=b.binding');
    expect(groups).toContain("SELECT torchling_governance.repair_group_memberships();");
    expect(lifecycle).toContain("DELETE FROM public.space_members");
    expect(lifecycle).toContain("INSERT INTO public.space_members");
    expect(
      lifecycle.match(/PERFORM torchling_governance.repair_group_memberships\(\)/g),
    ).toHaveLength(4);
    expect(lifecycle).toContain(
      "p.participant_id=orphan_period AND p.left_at IS NOT NULL AND p.revoked_at IS NOT NULL",
    );
    expect(lifecycle).toContain("p.member_key=new_key AND p.role='member' AND p.left_at IS NULL");
  });
  it("closes all pending invitations and admin roles when the sole owner leaves, preserving a stable freeze id", () => {
    expect(groups).toContain(
      "OLD.role='owner' AND OLD.left_at IS NULL AND NEW.left_at IS NOT NULL",
    );
    expect(groups).toContain(
      "SET freeze_id=gen_random_uuid(),visibility_epoch=visibility_epoch+1 WHERE group_id=p_group AND freeze_id IS NULL",
    );
    expect(groups).toContain("decided_by='governance' WHERE group_id=p_group AND state='pending'");
    expect(groups).toContain(
      "SET role='member' WHERE group_id=p_group AND left_at IS NULL AND role='admin'",
    );
    expect(groups).toContain("OLD.state<>'pending' OR NEW.state='pending'");
    expect(groups).toContain("IF frozen IS NOT NULL THEN RAISE EXCEPTION 'Frozen group'");
    expect(groups).toContain("inviter_period=p_period AND state='pending'");
    expect(lifecycle).toContain("UPDATE torchling_governance.project_sources SET enabled=false");
    expect(lifecycle).toContain("c.freeze_id=frozen AND c.visibility_epoch=epoch");
  });
  it("allows only an isolated recovery of an existing live human, never an old period or a client-selected role", () => {
    const restore =
      groups.split("FUNCTION torchling_governance.recover_group_owner(")[1]?.split("$$;")[0] ?? "";
    for (const check of [
      "session_user='rakazo_app'",
      "e.role IN ('owner','admin') FOR SHARE",
      "p.subject_id<>caller",
      "group_people(p_org,p_space,target)",
      "c.freeze_id=p_freeze FOR UPDATE",
      "participant_id=p_period AND subject_id=target AND member_key=login_key",
      "kind='human' AND role='member' AND left_at IS NULL AND revoked_at IS NULL",
      "INSERT INTO torchling_governance.group_owner_recoveries",
      "SET freeze_id=NULL,visibility_epoch=visibility_epoch+1",
    ])
      expect(restore).toContain(check);
    expect(restore).not.toMatch(
      /SET (?:visible_from|revoked_at|left_at)|INSERT INTO torchling_governance.group_participants/,
    );
    const grants = groups.split("GRANT USAGE ON SCHEMA")[1]?.split("DO $protected$")[0] ?? "";
    expect(grants).not.toMatch(
      /GRANT [^;]*(?:recover_group_owner|repair_group_memberships|freeze_group_management|\brole\b|freeze_id)/,
    );
    expect(groups).toContain("REVOKE UPDATE(role),INSERT(role)");
    expect(lifecycle).toContain("gid,frozen,old_period,approval");
    expect(lifecycle).toContain("gid,gen_random_uuid(),live_period,approval");
    expect(lifecycle).toContain("gid,frozen,live_period,approval");
  });
});
