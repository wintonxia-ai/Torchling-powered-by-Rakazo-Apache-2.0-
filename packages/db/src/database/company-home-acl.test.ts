import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Socket } from "node:net";
import { Pool } from "pg";
import { expect, it, vi } from "vitest";
import {
  createPrivateAiTeam,
  ensureCompanyHome,
  evolutionCharter,
  evolutionMembers,
} from "../spaces/private-ai-organizations.js";
import { createDb } from "./client.js";
import { runAsSystem, runAsTenant } from "./row-security.js";

// Prisma's installed development engine includes PostgreSQL in WASM. No URL,
// network listener, filesystem-backed cluster or credentials are involved.
const fromPrisma = createRequire(createRequire(import.meta.url).resolve("prisma/package.json"));
const fromDev = createRequire(fromPrisma.resolve("@prisma/dev"));
type MemoryDb = {
  exec(sql: string): Promise<unknown>;
  query(sql: string): Promise<{ rows: Record<string, unknown>[] }>;
  query(
    sql: string,
    values: unknown[],
    options: { rowMode: "array" },
  ): Promise<{
    rows: unknown[][];
    fields: { name: string; dataTypeID: number }[];
    affectedRows: number;
  }>;
  close(): Promise<void>;
};
const { PGlite }: { PGlite: new () => MemoryDb } = fromDev("@electric-sql/pglite");
const sql = (name: string) =>
  readFileSync(new URL(`../../../../yansheng/governance/${name}.sql`, import.meta.url), "utf8");
const company = sql("company-workspaces");
const positions = sql("private-positions");
const workflow = sql("workflow-drafts");
const provisioning = company.slice(
  company.indexOf("DO $company_bot_acl$"),
  company.lastIndexOf("COMMIT;"),
);
const dependencies = [
  workflow.slice(
    workflow.indexOf("CREATE TABLE IF NOT EXISTS torchling_governance.workflow_coordinators"),
    workflow.indexOf("CREATE TABLE IF NOT EXISTS torchling_governance.workflow_instances"),
  ),
  positions.slice(
    positions.indexOf("CREATE TABLE IF NOT EXISTS torchling_governance.private_bot_positions"),
    positions.indexOf("CREATE TABLE IF NOT EXISTS torchling_governance.bot_role_proposals"),
  ),
  positions.slice(
    positions.indexOf("CREATE OR REPLACE FUNCTION torchling_governance.private_roles_for"),
    positions.indexOf("CREATE OR REPLACE FUNCTION torchling_governance.skill_center_bot_roles"),
  ),
  positions.slice(
    positions.indexOf("CREATE TABLE IF NOT EXISTS torchling_governance.private_position_records"),
    positions.indexOf("-- Older selections"),
  ),
].join("\n");

// Only the native platform and the proof of system context are simulated.
// The role, grants, constraints, trigger functions and policies run in Postgres.
const nativeTables = `
CREATE SCHEMA torchling_governance;
CREATE TABLE organization(id text PRIMARY KEY);
CREATE TABLE "user"(id text PRIMARY KEY,name text,"deactivatedAt" timestamptz);
CREATE TABLE member("organizationId" text,"userId" text,role text,PRIMARY KEY("organizationId","userId"));
CREATE TABLE spaces(id text PRIMARY KEY,"organizationId" text,name text,"createdByUserId" text,
  "createdAt" timestamptz DEFAULT now(),"pausedAt" timestamptz,"deletingAt" timestamptz,UNIQUE(id,"organizationId"));
CREATE TABLE space_members(id text PRIMARY KEY,"organizationId" text,"spaceId" text,"userId" text,
  role text,"createdAt" timestamptz,UNIQUE("spaceId","userId"));
CREATE TABLE space_setting_overrides("spaceId" text,"userId" text,setting text,PRIMARY KEY("spaceId","userId",setting));
CREATE TABLE bots(id text PRIMARY KEY,"spaceId" text,"userId" text,name text,color text,"updatedAt" timestamptz,
  "createdAt" timestamptz DEFAULT now(),"crossSpaceCommunication" boolean,"archivedAt" timestamptz);
CREATE TABLE threads(id text PRIMARY KEY,"spaceId" text,"userId" text,"botId" text,"isHome" boolean NOT NULL DEFAULT true);
CREATE UNIQUE INDEX "threads_botId_home_key" ON threads("botId") WHERE "botId" IS NOT NULL AND "isHome";
CREATE TABLE organization_model_connections(id text PRIMARY KEY);
CREATE TABLE usage_records(id text PRIMARY KEY,"spaceId" text);
CREATE TABLE torchling_governance.principals(principal_id uuid,owner_id uuid,organization_id text,
  kind text,platform text,status text,platform_account_id text,bot_id text,verification_reference text);
CREATE TABLE torchling_governance.project_sources(owner_id uuid,project_id text,enabled boolean,public_key_pem text,
  version bigint,highest_seen bigint,state text,valid_until timestamptz,authority_epoch bigint);
CREATE TABLE torchling_governance.rakazo_organization_binding(organization_id text,platform_organization_id text);
CREATE FUNCTION public.app_rls_bypass() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT current_setting('fixture.system',true)='on'
$$;
ALTER TABLE bots ENABLE ROW LEVEL SECURITY;
CREATE POLICY bots_system ON bots USING (public.app_rls_bypass());
INSERT INTO organization VALUES('company'),('other');
INSERT INTO "user" VALUES('me','Test',NULL),('inactive','Test',now()),('guest','Test',NULL);
INSERT INTO member VALUES('company','me','member'),('company','inactive','member'),('company','guest','guest');
INSERT INTO spaces(id,"organizationId",name) VALUES('shared','company','Company'),('foreign','other','Other');
`;
const native = `
CREATE ROLE tlowner NOLOGIN;
CREATE ROLE rakazo_app NOLOGIN;
CREATE ROLE torchling_workspace_reader NOLOGIN;
${nativeTables}`;
const role = `
GRANT USAGE ON SCHEMA public TO rakazo_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON public."user",member,spaces,space_members,
  bots,threads,space_setting_overrides TO rakazo_app;
`;

const initialize = "SELECT torchling_governance.ensure_workspaces('company','me')";
const repair = `
  UPDATE torchling_governance.personal_workspaces SET main_bot=NULL
    WHERE org='company' AND uid='me' AND main_bot IS NULL;
  INSERT INTO torchling_governance.workflow_coordinators(org,owner_id,space_id,bot,revision,active)
    SELECT org,uid,space,main_bot,1,true FROM torchling_governance.personal_workspaces
    WHERE org='company' AND uid='me' ON CONFLICT DO NOTHING;
`;
const team = `
INSERT INTO spaces(id,"organizationId","createdByUserId") VALUES('team','company','me');
INSERT INTO space_members(id,"organizationId","spaceId","userId",role) VALUES('sm','company','team','me','owner');
INSERT INTO bots(id,"spaceId","userId") VALUES('first','team','me'),('second','team','me');
INSERT INTO torchling_governance.ai_organizations(id,org,owner_id,space_id,leader,kind,is_default,name,charter,request_id)
 VALUES('00000000-0000-4000-8000-000000000001','company','me','team','first','evolution',true,'Test','Fixture',gen_random_uuid());
INSERT INTO torchling_governance.workflow_coordinators(org,owner_id,space_id,bot,revision,active)
 VALUES('company','me','team','first',1,true);
INSERT INTO torchling_governance.ai_org_members(ai_org,bot,template_id,template_revision)
 VALUES('00000000-0000-4000-8000-000000000001','first','BOT-E01',1),
       ('00000000-0000-4000-8000-000000000001','second','BOT-E02',1);
INSERT INTO torchling_governance.private_bot_positions(bot,owner_id,space_id,roles,revision)
 VALUES('first','me','team',ARRAY['ROLE-002'],1),('second','me','team',ARRAY['ROLE-003'],1);
SELECT a.id FROM torchling_governance.ai_organizations a
 WHERE a.org='company' AND a.owner_id='me' AND (a.request_id=gen_random_uuid() OR a.is_default);
SELECT b.id FROM bots b JOIN torchling_governance.ai_org_members m ON m.bot=b.id
 JOIN torchling_governance.ai_organizations a ON a.id=m.ai_org AND a.owner_id=b."userId" AND a.space_id=b."spaceId"
 WHERE a.org='company' AND a.owner_id='me' AND a.space_id='team' ORDER BY b.id FOR UPDATE OF b;
`;

it("installs on a restored company, repairs once as the runtime role and rejects unrelated writes", async () => {
  const db = new PGlite();
  const refused = async (operation: string) => {
    await expect(db.exec(operation)).rejects.toMatchObject({ code: "42501" });
  };
  try {
    await db.exec(native);
    // Company before runtime grants, then optional modules after the company ACL.
    await db.exec(company);
    await db.exec("INSERT INTO torchling_governance.company_workspaces VALUES('company','shared')");
    await db.exec(role);
    await db.exec(provisioning);
    await db.exec(dependencies);
    await db.exec(provisioning);
    await db.exec(company);
    await db.exec("SET ROLE rakazo_app");
    await refused(initialize);
    await refused(
      "INSERT INTO torchling_governance.personal_workspaces(org,uid,space) VALUES('company','me','shared')",
    );
    await db.exec("SET fixture.system='on'");
    await db.exec("SET app.user_id='guest'");
    await refused(initialize);
    await db.exec("SET app.user_id=''");
    await db.exec(
      "SELECT torchling_governance.ensure_workspaces('company','guest');SELECT torchling_governance.ensure_workspaces('company','inactive')",
    );
    await db.exec(`BEGIN; ${initialize}; ${repair} ${team} COMMIT;`);
    const home = "SELECT space,main_bot FROM torchling_governance.personal_workspaces";
    const before = (await db.query(home)).rows;
    expect(before).toHaveLength(1);
    expect(before[0]?.main_bot).toBeTruthy();
    await refused("UPDATE torchling_governance.personal_workspaces SET main_bot=NULL");
    await refused("UPDATE torchling_governance.personal_workspaces SET uid='guest'");
    await refused("UPDATE torchling_governance.company_workspaces SET shared='foreign'");
    await refused(
      "INSERT INTO torchling_governance.workflow_coordinators(org,owner_id,space_id,bot,revision,active) VALUES ('other','me','foreign','first',1,true)",
    );
    await refused(
      "INSERT INTO torchling_governance.private_position_records(bot,role_id,active) VALUES ('first','other',true)",
    );
    await refused("DELETE FROM torchling_governance.ai_organizations");
    // Simulate a historical nullable main_bot and missing memberships, never
    // disabling any production constraint on the actual deployment.
    await db.exec(`RESET ROLE;
     ALTER TABLE torchling_governance.personal_workspaces ALTER COLUMN main_bot DROP NOT NULL;
     ALTER TABLE torchling_governance.personal_workspaces DISABLE TRIGGER bind_main_bot;
     UPDATE torchling_governance.personal_workspaces SET main_bot=NULL;
     ALTER TABLE torchling_governance.personal_workspaces ENABLE TRIGGER bind_main_bot;
     DELETE FROM space_members WHERE "spaceId"='shared';
     DELETE FROM torchling_governance.workflow_coordinators WHERE space_id<>'team';
     SET ROLE rakazo_app;`);
    await db.exec(`BEGIN; ${initialize}; ${repair} ${initialize}; ${repair} COMMIT;`);
    expect((await db.query(home)).rows).toEqual(before);
    await db.exec("SET fixture.system='off'; SET app.user_id='me'; SET app.space_id='team'");
    await refused(
      "INSERT INTO torchling_governance.ai_org_members(ai_org,bot,template_id,template_revision) VALUES (gen_random_uuid(),'first','BOT-E01',1)",
    );
    expect((await db.query("SELECT id FROM bots")).rows).toEqual([]);
    await db.exec("RESET ROLE; RESET app.user_id; RESET app.space_id");
    await db.exec(company);
    expect(
      (
        await db.query(`SELECT
     (SELECT count(*)::int FROM bots) bots,
     (SELECT count(*)::int FROM threads) threads,
     (SELECT count(*)::int FROM space_members) memberships,
     (SELECT count(*)::int FROM torchling_governance.workflow_coordinators) coordinators,
     (SELECT count(*)::int FROM torchling_governance.ai_organizations) teams,
     (SELECT count(*)::int FROM torchling_governance.ai_org_members) members,
     (SELECT count(*)::int FROM torchling_governance.private_bot_positions) positions,
     (SELECT count(*)::int FROM torchling_governance.private_position_records WHERE active) history`)
      ).rows,
    ).toEqual([
      {
        bots: 3,
        threads: 1,
        memberships: 3,
        coordinators: 2,
        teams: 1,
        members: 2,
        positions: 2,
        history: 3,
      },
    ]);
    await db.exec("GRANT UPDATE(uid) ON torchling_governance.personal_workspaces TO rakazo_app");
    await expect(db.exec(provisioning)).rejects.toThrow(/Unexpected company column privileges/);
  } finally {
    await db.close();
  }
}, 30000);

it("isolates project managers on fresh install and detects missing reader or execute grants", async () => {
  const db = new PGlite();
  try {
    await db.exec(native + role);
    await db.exec(company);
    await db.exec(`INSERT INTO torchling_governance.company_workspaces VALUES('company','shared');
      INSERT INTO spaces(id,"organizationId",name) VALUES('project','company','Project');
      INSERT INTO space_members(id,"spaceId","organizationId","userId",role) VALUES('sm','project','company','me','member');
      INSERT INTO torchling_governance.workspace_requests
        (id,org,applicant,kind,source,snapshot,audience,reason,authority_epoch,state,result_id)
        VALUES(gen_random_uuid(),'company','me','project','source','{}','{}','fixture',2,'approved','project');
      INSERT INTO torchling_governance.principals(principal_id,organization_id,kind,platform,platform_account_id,status)
        VALUES('00000000-0000-4000-8000-000000000003','binding','human','rakazo','me','active');
      INSERT INTO torchling_governance.rakazo_organization_binding VALUES('binding','company');
      INSERT INTO torchling_governance.project_sources(owner_id,project_id,enabled,version,highest_seen,state,valid_until,authority_epoch)
        VALUES('00000000-0000-4000-8000-000000000003','source',true,1,1,'active',now()+interval '1 day',2);
      SET ROLE rakazo_app; SET app.rls_bypass='off'; SET app.user_id='me'; SET app.space_id='project';`);
    const read = "SELECT id,manager FROM torchling_governance.visible_workspaces('company','me')";
    expect((await db.query(read)).rows).toEqual([{ id: "project", manager: true }]);
    expect(
      (await db.query("SELECT manager FROM torchling_governance.visible_workspaces('other','me')"))
        .rows,
    ).toEqual([]);
    for (const query of [
      "SELECT public_key_pem FROM torchling_governance.project_sources",
      "SELECT verification_reference FROM torchling_governance.principals",
      "UPDATE torchling_governance.project_sources SET enabled=false",
    ]) {
      await expect(db.exec(query)).rejects.toMatchObject({ code: "42501" });
    }
    await db.exec(
      "RESET ROLE; UPDATE torchling_governance.rakazo_organization_binding SET platform_organization_id='other'; SET ROLE rakazo_app",
    );
    expect((await db.query(read)).rows).toEqual([{ id: "project", manager: false }]);
    await db.exec(
      "RESET ROLE; UPDATE torchling_governance.rakazo_organization_binding SET platform_organization_id='company'; UPDATE torchling_governance.project_sources SET authority_epoch=3; REVOKE SELECT(version) ON torchling_governance.project_sources FROM torchling_workspace_reader; SET ROLE rakazo_app",
    );
    await expect(db.query(read)).rejects.toMatchObject({ code: "42501" });
    await db.exec("RESET ROLE");
    await expect(db.exec(provisioning)).rejects.toThrow(/workspace reader grants/);
    await db.exec(company);
    await db.exec(
      "REVOKE EXECUTE ON FUNCTION torchling_governance.workspace_lead(text,text,text,bigint) FROM rakazo_app; SET ROLE rakazo_app",
    );
    await expect(db.query(read)).rejects.toMatchObject({ code: "42501" });
    await db.exec("RESET ROLE");
    await db.exec(provisioning);
    await db.exec(provisioning);
    await db.exec("SET ROLE rakazo_app");
    expect((await db.query(read)).rows).toEqual([{ id: "project", manager: false }]);
  } finally {
    await db.close();
  }
}, 30000);

it("assigns exactly the six customer functions to separate groups and fails closed on drift", async () => {
  const db = new PGlite();
  const access = sql("torchling-customer-access");
  const retention = sql("torchling-customer-retention");
  const assignments = sql("torchling-customer-roles");
  const operator = "torchling_customer_operator",
    maintenance = "torchling_customer_maintenance";
  const stamp = "'00000000-0000-4000-8000-000000000005'::uuid";
  const scope = `'company',${stamp}`;
  const calls = [
    [
      operator,
      `customer_enroll(${scope},'service','home','client','member','project','review','bot','revision',now(),now())`,
    ],
    [
      operator,
      `customer_append(${scope},'{}'::jsonb,1,'assistant',gen_random_uuid(),gen_random_uuid(),'rkz1:fixture')`,
    ],
    [operator, `customer_revoke(${scope})`],
    [maintenance, `customer_quarantine(${scope})`],
    [maintenance, `customer_sweep(${scope},true)`],
    [maintenance, `customer_release(${scope})`],
  ] as const;
  try {
    await db.exec(native + role);
    await db.exec(company);
    await db.exec(`INSERT INTO torchling_governance.company_workspaces VALUES('company','shared');
    CREATE ROLE fixture_owner NOLOGIN;
    CREATE ROLE fixture_public NOLOGIN;
    GRANT USAGE ON SCHEMA torchling_governance TO fixture_public;
    ALTER SCHEMA torchling_governance OWNER TO fixture_owner;
    GRANT REFERENCES ON torchling_governance.company_workspaces TO fixture_owner;
    SET ROLE fixture_owner;
    CREATE FUNCTION torchling_governance.t47_role(text) RETURNS text LANGUAGE SQL AS 'SELECT NULL::text';
    CREATE FUNCTION torchling_governance.reject_event_change() RETURNS trigger LANGUAGE plpgsql AS
      $$BEGIN RAISE EXCEPTION 'immutable'; END;$$;`);
    await db.exec(access);
    await db.exec(retention);
    await expect(db.exec(assignments)).rejects.toThrow(/NOLOGIN/);
    await db.exec(`ROLLBACK;RESET ROLE; CREATE ROLE ${operator} NOLOGIN; CREATE ROLE ${maintenance} NOLOGIN;
    SET ROLE fixture_owner;`);
    await db.exec(assignments);
    await db.exec(access);
    await db.exec(retention);
    await db.exec(assignments);
    for (const role of ["rakazo_app", "fixture_public", operator, maintenance]) {
      await db.exec(`RESET ROLE; SET ROLE ${role}`);
      for (const [grantee, call] of calls) {
        const query = `SELECT * FROM torchling_governance.${call}`;
        if (grantee === role) {
          const result = await db.query(query);
          expect(result.rows).toHaveLength(1);
          if (call.startsWith("customer_release"))
            expect(result.rows[0]).toEqual({ customer_release: true });
          if (call.startsWith("customer_sweep"))
            expect(result.rows[0]).toEqual({ removed: 0, residual: 0 });
        } else await expect(db.exec(query)).rejects.toMatchObject({ code: "42501" });
      }
      for (const table of ["customer_gate", "customer_scope", "customer_record", "customer_audit"])
        await expect(db.exec(`SELECT * FROM torchling_governance.${table}`)).rejects.toMatchObject({
          code: "42501",
        });
      const { rows } = await db.query(`SELECT proname FROM pg_proc
        WHERE pronamespace='torchling_governance'::regnamespace AND proname LIKE 'customer_%'
          AND has_function_privilege(current_user,oid,'EXECUTE') ORDER BY proname`);
      const expected =
        role === "rakazo_app"
          ? ["customer_delivery", "customer_exchange"]
          : calls
              .filter(([grantee]) => grantee === role)
              .map(([, call]) => call.split("(")[0])
              .sort();
      expect(rows.map((row) => row.proname)).toEqual(expected);
    }
    await db.exec(`RESET ROLE;GRANT ${operator} TO rakazo_app; SET ROLE fixture_owner`);
    await expect(db.exec(assignments)).rejects.toThrow(/membership/);
    await db.exec(`ROLLBACK; RESET ROLE; REVOKE ${operator} FROM rakazo_app; SET ROLE fixture_owner;
     GRANT EXECUTE ON FUNCTION torchling_governance.customer_release(text,uuid) TO fixture_public`);
    await expect(db.exec(assignments)).rejects.toThrow(/Unexpected existing grantee/);
  } finally {
    await db.close();
  }
}, 30000);

// Native deployments currently enroll a single governance identity. Two
// bindings in this isolated fixture exercise the stricter multi-org boundary.
const twoCompanies = `
INSERT INTO "user" VALUES('peer','Peer',NULL),('boss','Boss',NULL),('them','Them',NULL);
INSERT INTO member VALUES('company','peer','member'),('company','boss','admin'),('other','them','member'),
  ('other','me','member');
INSERT INTO spaces(id,"organizationId") VALUES
  ('project','company'),('home','company'),('review','company'),('other-project','other');
INSERT INTO torchling_governance.company_workspaces VALUES ('company','shared'),('other','foreign');
INSERT INTO space_members(id,"spaceId","organizationId","userId",role) VALUES
 ('p1','project','company','me','owner'),('p2','project','company','peer','member'),
 ('p3','other-project','other','them','owner'),('p4','other-project','other','me','member'),
 ('p5','home','company','me','owner'),('p6','review','company','boss','owner');
INSERT INTO torchling_governance.workspace_requests
  (id,org,applicant,kind,source,snapshot,audience,reason,authority_epoch,state,result_id) VALUES
 (gen_random_uuid(),'company','me','project','first','{}','{peer}','test',2,'approved','project'),
 (gen_random_uuid(),'other','them','project','second','{}','{me}','test',4,'approved','other-project'),
 ('00000000-0000-4000-8000-000000000009','company','me','project','next','{}','{}','test',7,'pending',NULL);
INSERT INTO torchling_governance.principals(principal_id,organization_id,kind,platform,platform_account_id,status) VALUES
 ('00000000-0000-4000-8000-000000000001','alpha','human','rakazo','me','active'),
 ('00000000-0000-4000-8000-000000000002','beta','human','rakazo','them','active');
INSERT INTO torchling_governance.rakazo_organization_binding VALUES('alpha','company'),('beta','other');
INSERT INTO torchling_governance.project_sources
 (project_id,owner_id,enabled,version,highest_seen,state,valid_until,authority_epoch) VALUES
 ('first','00000000-0000-4000-8000-000000000001',true,1,1,'active',now()+interval '1 day',2),
 ('next','00000000-0000-4000-8000-000000000001',true,1,1,'active',now()+interval '1 day',7),
 ('second','00000000-0000-4000-8000-000000000002',true,1,1,'active',now()+interval '1 day',4);
`;

it("keeps pre-selection discovery while binding decisions, source lists and locks to the active member", async () => {
  const db = new PGlite();
  try {
    await db.exec(native + role);
    await db.exec(company);
    await db.exec(twoCompanies);
    await db.exec(company);
    await db.exec(provisioning);
    await db.exec("SET ROLE rakazo_app; SET app.rls_bypass='off'");
    const rows = async (query: string) => (await db.query(query)).rows;
    const manager =
      "SELECT manager FROM torchling_governance.visible_workspaces('company','me') WHERE id='project'";
    const sources =
      "SELECT project_id FROM torchling_governance.workspace_sources('company','me') ORDER BY project_id";
    const lead = "SELECT torchling_governance.workspace_lead('company','me','first',2) AS ok";
    const lock =
      "SELECT authority_epoch::int AS epoch FROM torchling_governance.lock_workspace_source";
    const approval = "00000000-0000-4000-8000-000000000009";
    // The membership resolver has no GUC identity yet. Project discovery must
    // not throw or turn function arguments into proof of source authority.
    expect(await rows(manager)).toEqual([{ manager: false }]);
    expect(await rows(sources)).toEqual([]);
    expect(await rows(lead)).toEqual([{ ok: false }]);
    expect(await rows(`${lock}('company','me','first',2,NULL)`)).toEqual([]);
    await db.exec("SET app.user_id='me'; SET app.space_id='home'");
    expect(await rows(manager)).toEqual([{ manager: true }]);
    expect(await rows(sources)).toEqual([{ project_id: "first" }, { project_id: "next" }]);
    expect(await rows(`${lock}('company','me','next',NULL,NULL)`)).toEqual([{ epoch: 7 }]);
    expect(await rows(`${lock}('company','me','first',2,NULL)`)).toEqual([{ epoch: 2 }]);
    expect(await rows(`${lock}('company','me','first',3,NULL)`)).toEqual([]);
    expect(await rows(`${lock}('other','them','second',4,NULL)`)).toEqual([]);
    expect(
      await rows("SELECT * FROM torchling_governance.workspace_sources('other','them')"),
    ).toEqual([]);
    expect(
      await rows(
        "SELECT manager FROM torchling_governance.visible_workspaces('other','them') WHERE id='other-project'",
      ),
    ).toEqual([{ manager: false }]);
    for (const sql of [
      "SELECT project_id,owner_id FROM torchling_governance.project_sources",
      "SELECT bot_id,kind,platform FROM torchling_governance.principals",
      "SELECT platform_account_id FROM torchling_governance.principals",
      "SELECT platform_organization_id FROM torchling_governance.rakazo_organization_binding",
    ])
      await expect(db.exec(sql)).rejects.toMatchObject({ code: "42501" });
    expect(
      await rows("SELECT pg_has_role(current_user,'torchling_workspace_reader','MEMBER') AS holds"),
    ).toEqual([{ holds: false }]);
    await db.exec("SET app.space_id='other-project'");
    expect(await rows(manager)).toEqual([{ manager: false }]);
    await db.exec("SET app.user_id='them'");
    expect(
      await rows(
        "SELECT manager FROM torchling_governance.visible_workspaces('other','them') WHERE id='other-project'",
      ),
    ).toEqual([{ manager: true }]);
    expect(await rows(sources)).toEqual([]);
    await db.exec("SET app.user_id='peer'; SET app.space_id='project'");
    expect(
      await rows(
        "SELECT manager FROM torchling_governance.visible_workspaces('company','peer') WHERE id='project'",
      ),
    ).toEqual([{ manager: false }]);
    expect(await rows(lead)).toEqual([{ ok: false }]);
    expect(await rows(`${lock}('company','me','next',7,'${approval}')`)).toEqual([]);
    await db.exec("SET app.user_id='boss'; SET app.space_id='review'");
    expect(await rows(`${lock}('company','me','next',7,'${approval}')`)).toEqual([{ epoch: 7 }]);
    expect(await rows(`${lock}('company','me','first',2,'${approval}')`)).toEqual([]);
    expect(await rows(`${lock}('company','me','next',8,'${approval}')`)).toEqual([]);
    expect(await rows(`${lock}('company','me','next',NULL,NULL)`)).toEqual([]);
    await db.exec("SET app.user_id='me'; SET app.space_id='home'; SET app.rls_bypass='on'");
    expect(await rows(sources)).toEqual([]);
    await db.exec("SET app.rls_bypass='off'");
    for (const change of [
      "UPDATE torchling_governance.project_sources SET enabled=false",
      "UPDATE torchling_governance.project_sources SET valid_until=now()",
      "UPDATE torchling_governance.project_sources SET highest_seen=2",
      "UPDATE torchling_governance.project_sources SET state='closed'",
      "UPDATE torchling_governance.project_sources SET authority_epoch=9",
      "UPDATE torchling_governance.principals SET status='suspended'",
      "UPDATE torchling_governance.principals SET platform='other'",
      "UPDATE torchling_governance.workspace_requests SET state='rejected'",
      "UPDATE torchling_governance.workspace_requests SET authority_epoch=NULL",
      "UPDATE spaces SET \"pausedAt\"=now() WHERE id='project'",
      "UPDATE spaces SET \"deletingAt\"=now() WHERE id='home'",
      'UPDATE "user" SET "deactivatedAt"=now() WHERE id=\'me\'',
      "DELETE FROM member WHERE \"userId\"='me' AND \"organizationId\"='company'",
      "DELETE FROM space_members WHERE id='p1'",
      "DELETE FROM space_members WHERE id='p5'",
    ]) {
      await db.exec(`BEGIN; RESET ROLE; ${change}; SET ROLE rakazo_app;`);
      expect(await rows(lead), change).toEqual([{ ok: false }]);
      expect(await rows(`${lock}('company','me','first',2,NULL)`), change).toEqual([]);
      await db.exec("ROLLBACK");
    }
    expect(await rows(manager)).toEqual([{ manager: true }]);
  } finally {
    await db.close();
  }
}, 30000);

it("rejects inherited, login-only and historical authority grants without removing them", async () => {
  const db = new PGlite();
  try {
    await db.exec(native + role);
    await db.exec(company);
    await db.exec(
      "CREATE ROLE previous_login NOLOGIN; CREATE ROLE legacy_group NOLOGIN; GRANT SELECT ON torchling_governance.project_sources TO previous_login",
    );
    await expect(
      db.exec("SELECT torchling_governance.check_workspace_reader('previous_login')"),
    ).rejects.toThrow(/Review existing authority grants/);
    await db.exec("GRANT rakazo_app TO previous_login");
    await expect(db.exec(provisioning)).rejects.toThrow(/Review existing authority grants/);
    await expect(db.exec(company)).rejects.toThrow(/Review existing authority grants/);
    await db.exec("ROLLBACK");
    expect(
      (
        await db.query(
          "SELECT has_table_privilege('previous_login','torchling_governance.project_sources','SELECT') AS preserved",
        )
      ).rows,
    ).toEqual([{ preserved: true }]);
    await db.exec(
      "REVOKE SELECT ON torchling_governance.project_sources FROM previous_login; GRANT legacy_group TO previous_login",
    );
    for (const [grant, error] of [
      [
        "GRANT SELECT(bot_id,platform,kind) ON torchling_governance.principals TO rakazo_app",
        /Review existing authority grants/,
      ],
      [
        "GRANT SELECT(organization_id) ON torchling_governance.rakazo_organization_binding TO legacy_group",
        /Review existing authority grants/,
      ],
      [
        "GRANT SELECT(project_id) ON torchling_governance.project_sources TO PUBLIC",
        /Review existing authority grants/,
      ],
      ["GRANT torchling_workspace_reader TO previous_login", /workspace reader membership/],
      ["ALTER ROLE torchling_workspace_reader LOGIN", /Unsafe or missing workspace reader owner/],
      [
        "GRANT SELECT(public_key_pem) ON torchling_governance.project_sources TO torchling_workspace_reader",
        /workspace reader grants/,
      ],
      [
        "GRANT EXECUTE ON FUNCTION torchling_governance.workspace_sources(text,text) TO PUBLIC",
        /Unsafe workspace function/,
      ],
      [
        "ALTER FUNCTION torchling_governance.workspace_lead(text,text,text,bigint) SET search_path TO public",
        /Unsafe workspace function/,
      ],
    ] as const) {
      await db.exec(`BEGIN;${grant}`);
      await expect(db.exec(provisioning)).rejects.toThrow(error);
      await db.exec("ROLLBACK");
    }
    await db.exec(company);
    await db.exec(provisioning);
    await db.exec(
      "CREATE ROLE ordinary NOLOGIN;GRANT USAGE ON SCHEMA torchling_governance TO ordinary; SET ROLE ordinary",
    );
    for (const call of [
      "workspace_lead('company','me','first',2)",
      "workspace_sources('company','me')",
      "lock_workspace_source('company','me','first',2,NULL)",
      "workspace_private_bot('company','me','home','first')",
      "private_position_eligible('company','me','home','first')",
    ])
      await expect(db.exec(`SELECT * FROM torchling_governance.${call}`)).rejects.toMatchObject({
        code: "42501",
      });
  } finally {
    await db.close();
  }
}, 30000);

it("repairs the known private-position trigger dependency without exposing Bot principals", async () => {
  const db = new PGlite();
  try {
    await db.exec(native + role);
    await db.exec(company);
    await db.exec("INSERT INTO torchling_governance.company_workspaces VALUES('company','shared')");
    await db.exec(dependencies);
    await db.exec(provisioning);
    await db.exec("SET ROLE rakazo_app; SET fixture.system='on'");
    await db.exec(`BEGIN; ${initialize}; ${repair} ${team} COMMIT;`);
    const choices =
      "SELECT id FROM torchling_governance.private_roles_for('company','me','team','first')";
    expect((await db.query(choices)).rows).toEqual([{ id: "ROLE-002" }]);
    await expect(
      db.exec("SELECT bot_id FROM torchling_governance.principals"),
    ).rejects.toMatchObject({ code: "42501" });
    await db.exec(
      "SET fixture.system='off'; SET app.rls_bypass='off'; SET app.user_id='me'; SET app.space_id='team'",
    );
    const eligible = (org: string, user: string, space: string) =>
      db.query(
        `SELECT torchling_governance.workspace_private_bot('${org}','${user}','${space}','first') AS eligible`,
      );
    // The fixture's public.bots policy initially permits only a verified system.
    expect((await eligible("company", "me", "team")).rows).toEqual([{ eligible: false }]);
    await db.exec(
      `RESET ROLE; CREATE POLICY bots_tenant ON bots FOR SELECT USING ("spaceId"=current_setting('app.space_id',true)); SET ROLE rakazo_app`,
    );
    expect((await eligible("company", "me", "team")).rows).toEqual([{ eligible: true }]);
    expect((await eligible("other", "me", "team")).rows).toEqual([{ eligible: false }]);
    expect((await eligible("company", "guest", "team")).rows).toEqual([{ eligible: false }]);
    await db.exec("SET app.space_id='foreign'");
    expect((await eligible("company", "me", "team")).rows).toEqual([{ eligible: false }]);
    await db.exec(
      `RESET ROLE; INSERT INTO torchling_governance.principals(bot_id,platform,kind) VALUES('first','rakazo','public_ai'); SET app.space_id='team'; SET ROLE rakazo_app`,
    );
    expect((await db.query(choices)).rows).toEqual([]);
    await db.exec("RESET ROLE");
    await db.exec(dependencies);
    await db.exec(provisioning);
    await db.exec(provisioning);
    await db.exec("SET ROLE rakazo_app");
    expect((await db.query(choices)).rows).toEqual([]);
    await db.exec(
      "RESET ROLE; ALTER FUNCTION torchling_governance.private_roles_for(text,text,text,text) SECURITY DEFINER",
    );
    await expect(db.exec(provisioning)).rejects.toThrow(/Review custom private_roles_for/);
  } finally {
    await db.close();
  }
}, 30000);

it("installs twice with a restricted migration owner and fails on a missing reader", async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE ROLE tlowner NOLOGIN;
      GRANT CREATE ON DATABASE postgres TO tlowner;
      GRANT CREATE ON SCHEMA public TO tlowner;
      CREATE ROLE rakazo_app NOLOGIN;
      SET ROLE tlowner;`);
    await db.exec(nativeTables);
    await expect(db.exec(company)).rejects.toThrow(/torchling_workspace_reader/);
    await db.exec(`ROLLBACK; RESET ROLE;
      CREATE ROLE torchling_workspace_reader NOLOGIN;
      GRANT torchling_workspace_reader TO tlowner;
      SET ROLE tlowner;`);
    await db.exec(company);
    await db.exec(company);
    await db.exec(provisioning);
    expect(
      (
        await db.query(`SELECT count(*)::int AS routines FROM pg_proc
       WHERE pronamespace='torchling_governance'::regnamespace AND proowner='torchling_workspace_reader'::regrole
       AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
       AND has_function_privilege('rakazo_app',oid,'EXECUTE')`)
      ).rows,
    ).toEqual([{ routines: 4 }]);
    expect(
      (
        await db.query(
          `SELECT has_schema_privilege('torchling_workspace_reader','torchling_governance','CREATE') AS writable`,
        )
      ).rows,
    ).toEqual([{ writable: false }]);
  } finally {
    await db.close();
  }
}, 30000);

// These extra scalar columns let the real generated Prisma client create Space
// defaults, Bots, imports and computer records against the minimal native schema.
const homeModels = `
ALTER TABLE spaces ADD "isDefault" boolean DEFAULT false, ADD "deletionClaimId" text,
 ADD "deletionAttemptId" text, ADD "computerSize" text;
ALTER TABLE space_members ADD "organizationModelConnectionId" text, ADD "organizationModelProvider" text,
 ADD "organizationModelId" text;
ALTER TABLE space_setting_overrides ADD "createdAt" timestamp DEFAULT now();
ALTER TABLE bots ADD description text DEFAULT '', ADD instructions text DEFAULT '',
 ADD "screenGeneration" int DEFAULT 0, ADD "instructionHistory" jsonb DEFAULT '[]',
 ADD "avatarSet" text DEFAULT '', ADD "avatarSetPinned" boolean DEFAULT false, ADD "notifyOnFinish" boolean DEFAULT false,
 ADD pinned boolean DEFAULT false, ADD position int DEFAULT 0, ADD "sectionId" text, ADD "parentBotId" text,
 ADD "spawnKey" text, ADD "memoryScope" text, ADD "computerId" text, ADD "computerSwitching" boolean DEFAULT false,
 ADD "voiceId" text, ADD "autoSpeak" boolean DEFAULT false, ADD "modelProvider" text, ADD "modelId" text,
 ADD "modelCredentialId" text, ADD "thinkingLevel" text, ADD "disabledBuiltinTools" text[] DEFAULT '{}',
 ADD "webhookSecretId" text, ADD "teamChatAmbientEnabled" boolean DEFAULT false, ADD "teamChatRules" text DEFAULT '',
 ADD "dailyCheckIns" boolean DEFAULT false, ADD "fleetManagement" boolean DEFAULT false, ADD "replyMode" text DEFAULT '';
ALTER TABLE threads ADD "helperBotId" text, ADD "groupId" text, ADD "externalConversationId" text,
 ADD "createdAt" timestamp DEFAULT now(), ADD "nextEventSeq" int DEFAULT 0, ADD "nextMessageSeq" int DEFAULT 0,
 ADD "historyCompactedUpToSeq" int, ADD "historyCompactionSummary" text,
 ADD "historyCompactionGeneration" int DEFAULT 0, ADD "historyCompactionRetryAfterSeq" int;
CREATE TABLE agent_imports(id text PRIMARY KEY, "spaceId" text, "userId" text, "botId" text,
 source text, created jsonb, "importKey" text, "requestDigest" text, "createdAt" timestamp DEFAULT now());
CREATE TABLE memory_documents(id text PRIMARY KEY, "spaceId" text, "userId" text, "botId" text,
 scope text, path text, content text, revision int DEFAULT 1, "createdAt" timestamp DEFAULT now(),"updatedAt" timestamp DEFAULT now());
CREATE TABLE notification_preferences(id text PRIMARY KEY,"spaceId" text,"userId" text,
 finish boolean DEFAULT true,help boolean DEFAULT true,takeover boolean DEFAULT true);
CREATE TABLE deployment_settings(id text PRIMARY KEY, "computerHost" text);
CREATE TABLE computers(id text PRIMARY KEY, "spaceId" text,"userId" text,scope text,"scopeKey" text UNIQUE,
 "homeKey" text UNIQUE, "homeRevision" text DEFAULT '',"homeRevisionAt" timestamp,"autoRecoveredAt" timestamp,
 "restorePending" boolean DEFAULT false,"homeStorageId" text,"homeStorageKey" text,"homeStorageRevision" text,
 kind text, "providerRef" text, state text DEFAULT 'stopped',"controlHolder" text DEFAULT '',
 "controlLeaseId" text,"controlLeaseExpiresAt" timestamp,"controlBotId" text,"controlUserId" text,
 "controlFence" int DEFAULT 0,"screenGeneration" int DEFAULT 0,"screenUrl" text,"runningSince" timestamp,
 size text DEFAULT '',"runningSize" text,"runningSizeSince" timestamp,"diskUsedBytes" bigint,
 "diskFreeBytes" bigint,"diskDismissedPercent" int,"ownConnection" boolean DEFAULT false,
 "createdAt" timestamp DEFAULT now(),"updatedAt" timestamp DEFAULT now(),"maintenanceId" text);
GRANT SELECT, INSERT, UPDATE ON agent_imports, memory_documents, notification_preferences, computers, deployment_settings TO rakazo_app;
CREATE OR REPLACE FUNCTION public.app_rls_bypass() RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT current_setting('app.rls_bypass',true)='on' AND current_setting('fixture.system',true)='on'
$$;
CREATE POLICY bots_tenant ON bots USING ("spaceId"=current_setting('app.space_id',true) AND "userId"=current_setting('app.user_id',true));
INSERT INTO torchling_governance.company_workspaces VALUES ('company','shared');
SET ROLE rakazo_app;
SET fixture.system='on';
`;
const contextSql = `SELECT current_setting('app.space_id',true) AS space,
 current_setting('app.user_id',true) AS uid,current_setting('app.rls_bypass',true) AS bypass,
 public.app_rls_bypass() AS verified`;
const systemRow = { space: "", uid: "", bypass: "on", verified: true };

async function withHomeConnection(
  run: (args: {
    db: MemoryDb;
    prisma: ReturnType<typeof createDb>["prisma"];
    events: { step: string; scope: Record<string, unknown> }[];
  }) => Promise<void>,
) {
  const db = new PGlite();
  const events: { step: string; scope: Record<string, unknown> }[] = [];
  const conn = Object.assign(new EventEmitter(), {
    release: () => {},
    async query(
      q: string | { text: string; values?: unknown[] },
      args?: unknown[],
      callback?: (error: unknown, result?: unknown) => void,
    ) {
      const text = typeof q === "string" ? q : q.text;
      const values = typeof q === "string" ? args : q.values;
      const step = text.match(/INSERT INTO (?:torchling_governance\.|"public"\.")([a-z_]+)/i)?.[1];
      if (step) events.push({ step, scope: (await db.query(contextSql)).rows[0]! });
      const pending = db.query(text, values ?? [], { rowMode: "array" }).then((result) => ({
        fields: result.fields,
        rowCount: result.affectedRows || result.rows.length,
        rows: result.rows.map((row) =>
          row.map((value, i) => {
            if (value instanceof Date) return value.toISOString();
            return result.fields[i]?.dataTypeID === 3802 ? JSON.stringify(value) : value;
          }),
        ),
      }));
      if (callback)
        return pending.then(
          (value) => callback(null, value),
          (error) => callback(error),
        );
      return pending;
    },
  });
  // Keep the real checkout hook, PrismaPg and interactive transaction. Only the
  // transport is replaced, and every checkout reuses this one connection.
  vi.spyOn(Socket.prototype, "connect").mockImplementation(() => {
    throw new Error("Offline test");
  });
  vi.spyOn(Pool.prototype, "connect").mockImplementation(
    (async () => conn) as unknown as Pool["connect"],
  );
  vi.stubEnv("MASTER_KEY_PROVIDER", "local");
  vi.stubEnv("SANDBOX_MAX_COMPUTERS_PER_USER", "0");
  const client = createDb("postgresql://rakazo_app@fixture.invalid/fixture", {
    encryptContent: false,
  });
  try {
    await db.exec(native + role);
    await db.exec(company);
    await db.exec(dependencies);
    await db.exec(provisioning);
    // This reduced WASM fixture stops before the online archive and lifecycle migrations.
    await db.exec(`CREATE FUNCTION torchling_governance.sync_company_human(text,text,text)
      RETURNS void LANGUAGE sql AS 'SELECT torchling_governance.check_home_context()';
      ALTER TABLE torchling_governance.ai_organizations ADD COLUMN archived_at timestamptz;
      ALTER TABLE torchling_governance.personal_workspaces ADD COLUMN evolution_init_state text NOT NULL DEFAULT 'active';
      GRANT SELECT(archived_at) ON torchling_governance.ai_organizations TO rakazo_app;
      GRANT SELECT(evolution_init_state) ON torchling_governance.personal_workspaces TO rakazo_app;`);
    await db.exec(homeModels);
    await run({ db, prisma: client.prisma, events });
  } finally {
    await client.prisma.$disconnect();
    await client.pool.end();
    await db.close();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }
}

const teamInput = () => ({
  kind: "evolution" as const,
  name: "Home Team",
  charter: evolutionCharter,
  members: evolutionMembers,
  requestId: randomUUID(),
});
const actor = { userId: "me", spaceId: "shared" };
const tenantRow = { uid: "me", space: "shared", bypass: "off", verified: false };
const blankRow = { uid: "", space: "", bypass: "off", verified: false };

it("restores the verified home transaction after scoping Space defaults", async () => {
  await withHomeConnection(async ({ prisma, events, db }) => {
    const bootstrap = () =>
      runAsSystem("invited company home", () => ensureCompanyHome(prisma, "company", "me"));
    await bootstrap();
    const snapshot = async () => {
      // The app deliberately cannot read the coordinator table. Audit separately.
      await db.exec("RESET ROLE");
      try {
        return (
          await db.query(`
    SELECT a.id,a.space_id,
      (SELECT count(*)::int FROM torchling_governance.ai_org_members) AS members,
      (SELECT count(*)::int FROM torchling_governance.workflow_coordinators) AS coordinators,
      (SELECT count(*)::int FROM torchling_governance.private_bot_positions) AS positions,
      (SELECT count(*)::int FROM torchling_governance.private_position_records WHERE active) AS history,
      (SELECT count(*)::int FROM agent_imports) AS imports,
      (SELECT count(*)::int FROM bots WHERE "computerId" IS NOT NULL) AS assigned,
      (SELECT count(*)::int FROM threads) AS threads
    FROM torchling_governance.ai_organizations a WHERE is_default`)
        ).rows;
      } finally {
        await db.exec("SET ROLE rakazo_app");
      }
    };
    const first = await snapshot();
    expect(first).toEqual([
      {
        id: expect.any(String),
        space_id: expect.any(String),
        members: 2,
        coordinators: 2,
        positions: 2,
        history: 3,
        imports: 3,
        assigned: 2,
        threads: 3,
      },
    ]);
    for (const step of ["memory_documents", "notification_preferences"]) {
      expect(events.find((e) => e.step === step)?.scope).toEqual({
        ...tenantRow,
        space: first[0]!.space_id,
      });
    }
    for (const step of [
      "ai_organizations",
      "workflow_coordinators",
      "ai_org_members",
      "private_bot_positions",
      "agent_imports",
    ]) {
      const inserts = events.filter((e) => e.step === step);
      expect(inserts.length).toBeGreaterThan(0);
      for (const event of inserts) expect(event.scope).toEqual(systemRow);
    }
    await bootstrap();
    expect(await snapshot()).toEqual(first);
    expect(await runAsTenant(actor, () => prisma.$queryRawUnsafe(contextSql))).toEqual([tenantRow]);
    expect(await prisma.$queryRawUnsafe(contextSql)).toEqual([blankRow]);
  });
}, 30000);

it("repairs the missing default team for the owner only and never promotes a mapped member", async () => {
  await withHomeConnection(async ({ prisma, db, events }) => {
    await runAsSystem(
      "seed incomplete home",
      () => prisma.$executeRaw`SELECT torchling_governance.ensure_workspaces('company','me')`,
    );
    // Same home coordinator insert and default-team call as reset-init's repairHome.
    const resume = () =>
      runAsSystem("repair incomplete home", () =>
        prisma.$transaction(async (tx) => {
          await tx.$executeRaw`INSERT INTO torchling_governance.workflow_coordinators(org,owner_id,space_id,bot,revision,active)
      SELECT org,uid,space,main_bot,1,true FROM torchling_governance.personal_workspaces
      WHERE org='company' AND uid='me' ON CONFLICT DO NOTHING`;
          const id = await createPrivateAiTeam(tx, "company", "me", teamInput(), true);
          expect(await tx.$queryRawUnsafe(contextSql)).toEqual([systemRow]);
          return id;
        }),
      );
    const target = "FROM torchling_governance.personal_workspaces WHERE org='company' AND uid='me'";
    const filter = `WHERE "spaceId"=(SELECT space ${target}) AND "userId"='me'`;
    const before = (await db.query(`SELECT space,main_bot ${target}`)).rows;
    await db.exec(`UPDATE space_members SET role='member' ${filter}`);
    await expect(resume()).rejects.toThrow(/42501.*Invalid home owner or Space/);
    expect((await db.query(`SELECT role FROM space_members ${filter}`)).rows).toEqual([
      { role: "member" },
    ]);
    await db.exec(`INSERT INTO space_members(id,"spaceId","organizationId","userId",role)
    SELECT 'other-owner',space,org,'guest','owner' ${target}`);
    await expect(resume()).rejects.toThrow(/42501.*Invalid home owner or Space/);
    expect(events.some((e) => e.step === "ai_organizations")).toBe(false);
    // Restore the fixture's original, independently established owner.
    await db.exec(
      `DELETE FROM space_members WHERE id='other-owner';UPDATE space_members SET role='owner' ${filter}`,
    );
    const teamId = await resume();
    expect(await resume()).toBe(teamId);
    expect((await db.query(`SELECT space,main_bot ${target}`)).rows).toEqual(before);
    expect(events.filter((e) => e.step === "ai_organizations")).toHaveLength(1);
    expect((await db.query("SELECT id FROM torchling_governance.ai_organizations")).rows).toEqual([
      { id: teamId },
    ]);
  });
}, 30000);

it("does not provision a dissolved default even when the previous team row is absent", async () => {
  await withHomeConnection(async ({ prisma, db, events }) => {
    await runAsSystem(
      "seed existing home",
      () => prisma.$executeRaw`SELECT torchling_governance.ensure_workspaces('company','me')`,
    );
    await db.exec(
      "RESET ROLE; UPDATE torchling_governance.personal_workspaces SET evolution_init_state='dissolved'; SET ROLE rakazo_app",
    );
    await runAsSystem("login after archive", () => ensureCompanyHome(prisma, "company", "me"));
    await expect(
      runAsSystem("automatic repair", () =>
        prisma.$transaction((tx) => createPrivateAiTeam(tx, "company", "me", teamInput(), true)),
      ),
    ).rejects.toThrow(/不能自动创建/);
    expect(events.some((e) => e.step === "ai_organizations")).toBe(false);
  });
}, 30000);

it("rejects sessionless team creation, tenant promotion and leaked initialization across checkouts", async () => {
  await withHomeConnection(async ({ prisma, db, events }) => {
    await runAsSystem(
      "seed incomplete home",
      () => prisma.$executeRaw`SELECT torchling_governance.ensure_workspaces('company','me')`,
    );
    const create = (isDefault: boolean) =>
      prisma.$transaction((tx) => createPrivateAiTeam(tx, "company", "me", teamInput(), isDefault));
    await expect(runAsTenant(actor, () => create(true))).rejects.toThrow(/42501.*system context/);
    await expect(runAsSystem("ordinary team", () => create(false))).rejects.toThrow(
      /请重新登录后创建组织/,
    );
    const attempts = events.filter((e) => e.step === "ai_organizations");
    // Only the attempted system initialization reaches the original home guard.
    expect(attempts).toHaveLength(1);
    for (const { scope } of attempts)
      expect(scope).toMatchObject({ uid: "me", bypass: "off", verified: false });
    // The async context cannot authorize a transaction checked out as a tenant.
    await expect(
      runAsTenant(actor, () =>
        prisma.$transaction((tx) =>
          runAsSystem("mismatched context", () =>
            createPrivateAiTeam(tx, "company", "me", teamInput(), true),
          ),
        ),
      ),
    ).rejects.toThrow(/42501.*system context/);
    expect(events.filter((e) => e.step === "ai_organizations")).toHaveLength(1);
    const incomplete = { ...teamInput(), members: [evolutionMembers[0]!, { template: "invalid" }] };
    await expect(
      runAsSystem("failed second template", () =>
        prisma.$transaction((tx) => createPrivateAiTeam(tx, "company", "me", incomplete, true)),
      ),
    ).rejects.toThrow(/成员模板/);
    expect(events.find((e) => e.step === "ai_org_members")?.scope).toEqual(systemRow);
    expect((await db.query("SELECT id FROM torchling_governance.ai_organizations")).rows).toEqual(
      [],
    );
    expect((await db.query("SELECT id FROM memory_documents")).rows).toEqual([]);
    expect(await runAsTenant(actor, () => prisma.$queryRawUnsafe(contextSql))).toEqual([tenantRow]);
    expect(await prisma.$queryRawUnsafe(contextSql)).toEqual([blankRow]);
    expect((await db.query("SELECT id FROM bots")).rows).toEqual([]);
  });
}, 30000);
