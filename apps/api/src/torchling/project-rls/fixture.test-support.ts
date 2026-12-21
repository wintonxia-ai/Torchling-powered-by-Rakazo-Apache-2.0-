import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Pool } from "@rakazo/db";
import { loginSchema } from "./company-login.test-support.js";

// Use the embedded PostgreSQL already installed by the workspace's Prisma CLI.
// No external database, fallback URL, subprocess or new runtime dependency.
const fromDb = createRequire(createRequire(import.meta.url).resolve("@rakazo/db"));
const fromPrisma = createRequire(fromDb.resolve("prisma/package.json"));
const fromDev = createRequire(fromPrisma.resolve("@prisma/dev"));
export const pg: { Pool: { prototype: Pick<Pool, "connect"> } } = fromDb("pg");

type Result = {
  rows: unknown[][];
  fields: { name: string; dataTypeID: number }[];
  affectedRows: number;
};
type Embedded = {
  exec(sql: string): Promise<unknown>;
  query(sql: string, values: unknown[], opts: { rowMode: "array" }): Promise<Result>;
  close(): Promise<void>;
};
const { PGlite }: { PGlite: new () => Embedded } = fromDev("@electric-sql/pglite");
export const db = new PGlite();

const dir = new URL("../../../../../yansheng/governance/", import.meta.url);
const governance = (name: string) => readFileSync(new URL(`${name}.sql`, dir), "utf8");
export const fileId = randomUUID();
export const workId = randomUUID();

export const legacyRequest = randomUUID();
const legacyHash = createHash("sha256")
  .update(JSON.stringify(["org", "grant", "q", "member", null]))
  .digest("hex");

export async function initialize() {
  await db.exec(`
CREATE ROLE rakazo_app LOGIN;
CREATE ROLE fixture_owner NOLOGIN;
CREATE ROLE torchling_workspace_reader NOLOGIN;
GRANT torchling_workspace_reader TO fixture_owner;
GRANT CREATE ON DATABASE postgres TO fixture_owner;
GRANT CREATE, USAGE ON SCHEMA public TO fixture_owner WITH GRANT OPTION;
SET ROLE fixture_owner;
CREATE TABLE public.organization(id text PRIMARY KEY);
CREATE TABLE public.spaces(id text PRIMARY KEY,name text,"organizationId" text,"pausedAt" timestamp,"deletingAt" timestamp,
  "createdByUserId" text,"createdAt" timestamptz DEFAULT now(),UNIQUE(id,"organizationId"));
CREATE TABLE public.space_members("spaceId" text,"userId" text,role text,"organizationId" text,
  id text PRIMARY KEY DEFAULT gen_random_uuid(),"createdAt" timestamptz DEFAULT now(),UNIQUE("spaceId","userId"));
CREATE TABLE public.member("organizationId" text,"userId" text,role text,id text UNIQUE DEFAULT gen_random_uuid(),PRIMARY KEY("organizationId","userId"));
CREATE TABLE public."user"(id text PRIMARY KEY, name text,"deactivatedAt" timestamp,email text,image text,"emailVerified" boolean DEFAULT false);
CREATE TABLE public.session(id text PRIMARY KEY,"userId" text,"expiresAt" timestamptz,"activeOrganizationId" text);
CREATE TABLE public.space_setting_overrides("spaceId" text,"userId" text,setting text,PRIMARY KEY("spaceId","userId",setting));
CREATE TABLE public.bots(id text PRIMARY KEY,"spaceId" text,"userId" text,name text,color text,description text,"avatarSet" text,"updatedAt" timestamptz,
  "createdAt" timestamptz DEFAULT now(),"crossSpaceCommunication" boolean,"archivedAt" timestamptz,instructions text,"computerId" text);
CREATE TABLE public.deployment_settings(id text PRIMARY KEY,"computerHost" text);
GRANT SELECT ON public.deployment_settings TO rakazo_app;
CREATE TABLE public.computers(id text PRIMARY KEY,"spaceId" text,"userId" text,scope text,"scopeKey" text UNIQUE,"homeKey" text,kind text,"updatedAt" timestamptz);
CREATE TABLE public.messages("threadId" text);
CREATE TABLE public.taught_skills(id text, name text,"spaceId" text,"userId" text,"botId" text,status text);
CREATE TABLE public.agent_imports(id text,"createdAt" timestamptz,source text,"botId" text,"spaceId" text,"userId" text,created jsonb);
ALTER TABLE public.bots ENABLE ROW LEVEL SECURITY;
CREATE POLICY bots_tenant ON public.bots TO rakazo_app USING (
  "spaceId"=current_setting('app.space_id',true) AND current_setting('app.rls_bypass',true)='off');
GRANT SELECT ON public.taught_skills,public.agent_imports,public.bots TO rakazo_app;
GRANT UPDATE(instructions,"updatedAt") ON public.bots TO rakazo_app;
CREATE TABLE public.threads(id text PRIMARY KEY,"spaceId" text,"userId" text,"botId" text UNIQUE);
CREATE TABLE public.organization_model_connections(id text PRIMARY KEY);
CREATE TABLE public.usage_records(id text PRIMARY KEY,"spaceId" text);
CREATE TABLE public.api_keys(id text PRIMARY KEY,"referenceId" text,enabled boolean,"expiresAt" timestamptz);
CREATE TABLE public.tasks(id text PRIMARY KEY,"botId" text,"userId" text,"spaceId" text,"threadId" text);
CREATE TABLE public.runs(id text PRIMARY KEY,"botId" text,"userId" text,"spaceId" text,"threadId" text,
  "taskId" text,"leaseOwner" text,"leaseFence" bigint,"leaseExpiresAt" timestamptz);
CREATE FUNCTION public.app_rls_bypass() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
GRANT SELECT ON public."user",public.session,public.member,public.spaces,public.space_members TO rakazo_app;
GRANT UPDATE(name) ON public."user" TO rakazo_app;
GRANT UPDATE(role) ON public.member TO rakazo_app;
GRANT UPDATE(name) ON public.spaces TO rakazo_app;
GRANT UPDATE("expiresAt") ON public.session TO rakazo_app;
INSERT INTO public.organization VALUES ('org'),('other-org');
`);
  for (const file of readdirSync(new URL("migrations/", dir)).sort()) {
    if (/^0(0[1-9]|1[0-3])-.+\.sql$/.test(file))
      await db.exec(governance(`migrations/${file.slice(0, -4)}`));
  }
  // The non-login migration owner in this database is named fixture_owner.
  const workspaces = governance("company-workspaces").replace(
    "OWNER TO tlowner;",
    "OWNER TO fixture_owner;",
  );
  await db.exec(workspaces);
  await db.exec(governance("private-positions"));
  await db.exec(workspaces);
  await db.exec(governance("torchling-governance-access"));
  for (let i = 0; i < 2; i++) {
    await db.exec(governance("torchling-governance-access"));
    await db.exec(governance("appointments/torchling-position-writes"));
  }
  await db.exec(governance("company-private-chat"));
  await db.exec(governance("torchling-bot-access"));

  await db.exec(`
 ALTER TABLE public.bots ADD COLUMN "parentBotId" text, ADD COLUMN "spawnKey" text, ADD COLUMN "computerSwitching" boolean DEFAULT false;
 ALTER TABLE public.organization ADD COLUMN name text;
 UPDATE public.organization SET name='Enterprise '||id;
 ALTER TABLE public.member ADD COLUMN "createdAt" timestamp DEFAULT now();
 CREATE TABLE public.invitation(id text,email text,"organizationId" text,"createdAt" timestamp,"expiresAt" timestamp,status text);
 ALTER TABLE public.spaces ADD COLUMN "isDefault" boolean DEFAULT false;
 CREATE TABLE public.plugin_submissions(id text,email text,name text,website text,logo text,claim text,"pageSubmissionId" text,"confirmToken" text,"confirmExpiresAt" timestamp,source text,description text,testing text,status text,reason text,"pinnedSource" text,"hasConnector" boolean,"skillCount" integer,"reviewedAt" timestamp,"createdAt" timestamp,"updatedAt" timestamp);
 GRANT SELECT ON public.organization,public.invitation,public.plugin_submissions TO rakazo_app;
 `);
  await db.exec(governance("workflow-drafts"));

  await db.exec(governance("torchling-work"));
  await db.exec(governance("torchling-work-review-guard"));
  await db.exec(`
INSERT INTO public."user" VALUES ('owner','Owner',null),('admin','Administrator',null),('lead','Lead',null),('peer','Peer',null),('other','Other',null),('left','Departed',now()),('member','Member',null);
INSERT INTO public.member VALUES ('org','owner','owner'),('org','admin','admin'),('org','lead','member'),('org','peer','member'),('org','member','member'),('org','left','member'),('other-org','other','owner'),('other-org','owner','admin');
INSERT INTO public.spaces(id,name,"organizationId") VALUES ('private','Home','org'),('shared','Shared','org'),('lead-home','Lead home','org'),('peer-home','Peer home','org'),('member-home','Member home','org'),('p','Project','org'),('q','Second','org'),('x','Other project','other-org'),('other-home','Other home','other-org');
INSERT INTO public.space_members VALUES ('private','owner','owner','org'),('shared','admin','member','org'),('lead-home','lead','owner','org'),('peer-home','peer','owner','org'),('member-home','member','owner','org'),('other-home','other','owner','other-org'),('other-home','owner','member','other-org');
INSERT INTO public.spaces(id,name,"organizationId") VALUES ('left-home','Inactive home','org');
INSERT INTO public.space_members VALUES ('left-home','left','owner','org');
INSERT INTO torchling_governance.personal_workspaces(org,space,uid) VALUES ('org','left-home','left');
INSERT INTO public.spaces(id,name,"organizationId") VALUES ('admin-home','Administrator home','org');
INSERT INTO public.space_members VALUES ('admin-home','admin','owner','org');
INSERT INTO torchling_governance.personal_workspaces(org,space,uid) VALUES ('org','admin-home','admin');
INSERT INTO public.space_members SELECT 'shared',id,'member','org' FROM public."user" WHERE id IN ('owner','lead','peer','member');
-- Legacy shared Bot predates catalog enrollment. The other Bots use isolated
-- resources with no human membership, including one in a second organization.
INSERT INTO public.bots(id,"spaceId","userId",name,instructions)
  VALUES ('local','shared','owner','Local','local settings');
INSERT INTO torchling_governance.company_workspaces VALUES ('org','shared'),('other-org','other-home');
INSERT INTO public.spaces(id,name,"organizationId") VALUES ('res-a','A','org'),('res-b','B','org'),('res-x','X','other-org');
INSERT INTO torchling_governance.public_bot_resource_spaces(bot,org,space)
  VALUES ('open','org','res-a'),('limited','org','res-b'),('foreign','other-org','res-x');
INSERT INTO public.bots(id,"spaceId","userId",name,instructions)
  VALUES ('open','res-a','owner','Open','open settings'),('limited','res-b','peer','Limited','limited settings'),
    ('foreign','res-x','other','Foreign','foreign settings');
INSERT INTO public.threads(id,"spaceId","userId","botId")
  SELECT 'service-thread-'||id,"spaceId","userId",id FROM public.bots WHERE id IN ('open','local','limited','foreign');
WITH approved AS (
  INSERT INTO torchling_governance.workspace_requests(id,org,result_id,kind,state,source,snapshot,applicant,audience,reason)
    SELECT gen_random_uuid(),CASE WHEN id='foreign' THEN 'other-org' ELSE 'org' END,id,'bot','approved',id,'{}',"userId",'{}','test'
    FROM public.bots WHERE id IN ('local','open','limited','foreign') RETURNING id,result_id)
INSERT INTO torchling_governance.representative_posts(bot,request,brief,skills,recipients,selected_at)
  SELECT result_id,id,result_id||' brief',result_id||' skills',
    CASE WHEN result_id='limited' THEN ARRAY['owner','peer'] END,
    CASE WHEN result_id='open' THEN now() END FROM approved;
WITH conversations AS (
  INSERT INTO torchling_governance.bot_dm(org,bot,member_id) VALUES ('org','open','lead'),('org','limited','owner') RETURNING id,bot)
INSERT INTO torchling_governance.bot_dm_turn(conversation,nonce,prompt,state)
  SELECT id,gen_random_uuid(),bot||' history','done' FROM conversations;
INSERT INTO torchling_governance.personal_workspaces(org,space,uid) VALUES ('org','private','owner'),('org','lead-home','lead'),('org','peer-home','peer'),('org','member-home','member');
INSERT INTO public.session SELECT id||'-session',id,now()+interval '1 hour','org' FROM public."user";
INSERT INTO public.session VALUES ('foreign-session','owner',now()+interval '1 hour','other-org');
INSERT INTO public.session VALUES ('expiring-session','owner',now()+interval '1 hour','org');
INSERT INTO public.spaces(id,name,"organizationId") VALUES ('other-private','Other private','other-org');
INSERT INTO public.space_members VALUES ('other-private','other','owner','other-org');
INSERT INTO torchling_governance.personal_workspaces(org,space,uid) VALUES ('other-org','other-private','other');
UPDATE public.session SET "activeOrganizationId"='other-org' WHERE "userId"='other';
INSERT INTO public.space_members SELECT 'p',"userId",'member','org' FROM public.member
  WHERE "organizationId"='org' AND "userId" IN ('owner','lead','member','peer');
INSERT INTO torchling_governance.workspace_requests(id,org,result_id,kind,state,source,snapshot,applicant,audience,reason)
  SELECT gen_random_uuid(),org,project,'project','approved',source,jsonb_build_object('name',name),'owner',ARRAY['lead','member','peer'],'test'
  FROM (VALUES ('org','p','alias','one'),('org','q','source-q','two'),('other-org','x','outside','other')) w(org,project,source,name);
INSERT INTO torchling_governance.work_orders(id,org,space_id,creator_id,creator_name,confirm_id,preview_revision,preview_digest,
  default_bot_id,command_hash,title,objective,scope,deliverable,criteria,lead_bot_id,lead_bot_name,reviewer_id,reviewer_name)
  VALUES ('${workId}','org','p','owner','Owner',gen_random_uuid(),1,'digest','bot','hash','Test','o','s','d','c','bot','Bot','lead','Lead');

-- Both earlier layouts: a principal-only revocation and a real request with
-- no response snapshot. The existing upgrade must keep both revision numbers.
INSERT INTO torchling_governance.rakazo_organization_binding VALUES ('yansheng','org');
INSERT INTO torchling_governance.principals(principal_id,organization_id,platform,kind,verification_reference,platform_account_id)
  VALUES ('11111111-1111-4111-8111-111111111111','yansheng','rakazo','human','fixture','member'),
         ('22222222-2222-4222-8222-222222222222','yansheng','rakazo','human','fixture','admin'),
         ('33333333-3333-4333-8333-333333333333','yansheng','rakazo','human','fixture','owner');
UPDATE torchling_governance.principals SET status='active';
INSERT INTO torchling_governance.principals(organization_id,platform,kind,platform_account_id)
  VALUES ('yansheng','rakazo','human','peer');
CREATE TABLE torchling_governance.project_admin_grant (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id text NOT NULL, revision int NOT NULL DEFAULT 1,
  project_id text NOT NULL, principal_id uuid NOT NULL, granted_by uuid NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT transaction_timestamp(), revoked_by uuid, revoked_at timestamptz,
  request_id uuid, command_hash text
);
CREATE UNIQUE INDEX project_admin_grant_request ON torchling_governance.project_admin_grant(org_id,request_id);
INSERT INTO torchling_governance.project_admin_grant(org_id,project_id,principal_id,granted_by,
    revoked_by,revoked_at,revision,request_id,command_hash)
  SELECT 'org','q',m.principal_id,a.principal_id,a.principal_id,clock_timestamp(),v.rev,v.rid,v.hash
    FROM torchling_governance.principals m CROSS JOIN torchling_governance.principals a
    CROSS JOIN (VALUES (6,NULL::uuid,NULL::text),(8,'${legacyRequest}'::uuid,'${legacyHash}')) v(rev,rid,hash)
    WHERE m.platform_account_id='member' AND a.platform_account_id='admin';
`);
  await db.exec(governance("torchling-project"));
  // An open, historical grant survives the target's deactivation.
  await db.exec(`INSERT INTO torchling_governance.project_admin_grant
    (org_id,project_id,user_id,granted_by_user_id,request_id,command_hash)
    VALUES ('org','p','left','admin',gen_random_uuid(),'pre-upgrade')`);
  await db.exec(governance("torchling-groups"));
  await db.exec(governance("torchling-project-group-access"));
  await db.exec(
    readFileSync(new URL("../../routes/torchling-groups/messaging.sql", import.meta.url), "utf8"),
  );
  const migration = governance("torchling-project-rls");
  await db.exec(migration);
  await db.exec(migration);
  await db.exec(governance("torchling-org"));
  await db.exec(governance("org/torchling-org-departments"));
  // Existing home bots already have their own computer in a migrated installation.
  await db.exec(`
    INSERT INTO public.computers(id,"spaceId","userId",scope,"scopeKey","homeKey",kind,"updatedAt")
    SELECT 'home-'||b.id,b."spaceId",b."userId",'team',b.id,b.id,'fake',now()
    FROM public.bots b JOIN torchling_governance.personal_workspaces h ON h.main_bot=b.id;
    UPDATE public.bots SET "computerId"='home-'||id WHERE EXISTS(
      SELECT FROM public.computers c WHERE c.id='home-'||public.bots.id);
  `);
  await db.exec(
    "ALTER TABLE torchling_governance.group_messages ALTER COLUMN created_at SET DEFAULT '2026-12-14T08:00:00Z'",
  );
  const bridge = governance("project/torchling-project-principal");
  await db.exec(bridge);
  await db.exec(bridge);
  await db.exec(`
    UPDATE public."user" SET email=id||'@example.test';
    UPDATE public."user" SET email='audit@example.test',"emailVerified"=true WHERE id='lead';
    INSERT INTO torchling_governance.public_bot_files(id,bot,name,contents,publisher) VALUES('${fileId}','limited','Spec.txt','offline','peer');
    INSERT INTO torchling_governance.bot_file_grants(org,file,bot,member_id,granted_by,request_id,command_hash)
      SELECT 'org','${fileId}','limited',id,'peer',gen_random_uuid(),'fixture' FROM public."user" WHERE id IN ('lead','owner')`);

  await db.exec(`
  INSERT INTO public.organization(id,name) VALUES('tl3-local','Offline fixture');
  CREATE TABLE public.connections(id text PRIMARY KEY,"spaceId" text,"userId" text,"organizationId" text,"connectorId" text,provider text,"displayName" text,status text,"secretId" text,"providerRef" text,metadata jsonb DEFAULT '{}');
  GRANT SELECT,UPDATE(status) ON public.connections TO rakazo_app;
  INSERT INTO public."user"(id,name,email) SELECT 'local-user-'||i,'Tester '||i,'tester'||i||'@example.invalid' FROM generate_series(0,1) i;
  INSERT INTO public.member("organizationId","userId",role) SELECT 'tl3-local',id,'member' FROM public."user" WHERE id LIKE 'local-user-%';
  INSERT INTO public.spaces(id,name,"organizationId") SELECT 'private-'||id,'Private','tl3-local' FROM public."user" WHERE id LIKE 'local-user-%';
  INSERT INTO public.space_members SELECT 'private-'||id,id,'owner','tl3-local' FROM public."user" WHERE id LIKE 'local-user-%';
  INSERT INTO public.spaces(id,name,"organizationId") VALUES('local-shared','Shared','tl3-local');
  INSERT INTO torchling_governance.company_workspaces VALUES ('tl3-local','local-shared');
  INSERT INTO public.space_members SELECT 'local-shared',id,'member','tl3-local' FROM public."user" WHERE id LIKE 'local-user-%';
  INSERT INTO torchling_governance.personal_workspaces(org,space,uid) SELECT 'tl3-local','private-'||id,id FROM public."user" WHERE id LIKE 'local-user-%';
  INSERT INTO public.session SELECT id||'-session',id,now()+interval '1 hour','tl3-local' FROM public."user" WHERE id LIKE 'local-user-%';
  INSERT INTO public.connections(id,"spaceId","userId","connectorId",provider,"displayName",status)
    SELECT 'tl34-'||p,'private-local-user-0','local-user-0',p,p,p,'connected' FROM (VALUES ('local-mail'),('local-calendar')) x(p);
  INSERT INTO public.connections(id,"spaceId","userId","connectorId",provider,"displayName",status) VALUES
    ('other','private-local-user-1','local-user-1','local-mail','local-mail','同名账号','connected');
  `);
  await db.exec(loginSchema);
  await db.exec(`
    ALTER TABLE torchling_governance.workspace_requests ADD COLUMN IF NOT EXISTS decision_reason text, ADD COLUMN IF NOT EXISTS prior_id uuid;
    GRANT SELECT(decision_reason,prior_id) ON torchling_governance.workspace_requests TO rakazo_app;
    ALTER TABLE torchling_governance.bot_dm_turn ADD COLUMN IF NOT EXISTS reply_to bigint, ADD COLUMN IF NOT EXISTS reply_answer boolean NOT NULL DEFAULT false;
    GRANT SELECT(reply_to,reply_answer) ON torchling_governance.bot_dm_turn TO rakazo_app;
    INSERT INTO public.computers(id,"spaceId","userId",scope,"scopeKey","homeKey",kind,"updatedAt")
    SELECT 'team-'||b.id,b."spaceId",b."userId",'team',b.id,b.id,'fake',now()
    FROM public.bots b WHERE b."computerId" IS NULL;
    GRANT SELECT ON public.computers TO rakazo_app;
    UPDATE public.bots SET "computerId"='team-'||id WHERE EXISTS(
      SELECT FROM public.computers c WHERE c.id='team-'||public.bots.id);
  `);
  await db.exec(
    "CREATE TABLE torchling_governance.appointment_approvers(org text, space_id text, principal_id uuid)",
  );
  await db.exec(governance("file-spaces/05-posts"));
  await db.exec(
    "CREATE TABLE IF NOT EXISTS torchling_governance.dialogue_files(seq bigint PRIMARY KEY,bytes bytea NOT NULL)",
  );
  await db.exec(
    readFileSync(new URL("../../routes/governance/rich-file-preview.sql", import.meta.url), "utf8"),
  );
  await initializeDebug();
  // Empty runtime relations queried by the real work, group and revocation handlers.
  await db.exec(`
    CREATE TABLE torchling_governance.a_doc_revocation_fences(org text,scope_kind text,scope_key text,
      fence_seq bigint DEFAULT 1,fenced_at timestamptz DEFAULT now(),reason text,actor_id text,
      PRIMARY KEY(org,scope_kind,scope_key));
    CREATE TABLE torchling_governance.a_w5_object_grants(org text,space_id text,object_type text,
      object_id uuid,grantee_user_id text,permission text,revoked_at timestamptz);
    CREATE TABLE torchling_governance.a_w5_work_extensions(org text,space_id text,work_id uuid,task_no text,parent_work_id uuid);
    INSERT INTO torchling_governance.a_w5_work_extensions(org,space_id,work_id,task_no)
      VALUES ('org','p','${workId}','T-1');
    CREATE TABLE torchling_governance.a_w5_work_dynamic_cards(org text,space_id text,host_kind text,
      thread_id text,message_id text,work_id uuid,intent_id uuid,latest_revision int,updated_at timestamptz);
    CREATE TABLE torchling_governance.a_w5_work_intents(id uuid,state text,lead_bot_id text,reserved_display_code text,intent_revision int);
    CREATE TABLE torchling_governance.a_w5_collab_configs(work_id uuid,mechanism text);
    GRANT SELECT ON torchling_governance.a_w5_collab_configs TO rakazo_app;
    CREATE TABLE torchling_governance.a_w5_work_decisions(org_id text,space_id text,work_item_id uuid,status text,version int,updated_at timestamptz);
    CREATE TABLE torchling_governance.a_w5_work_attempts(org text,space_id text,work_id uuid,is_current boolean,
      exec_state text,waiting_for_user_id text,waiting_question_id uuid,updated_at timestamptz);
    ALTER TABLE torchling_governance.work_orders ADD COLUMN IF NOT EXISTS showcase_archived_at timestamptz;
    GRANT SELECT,INSERT,UPDATE ON torchling_governance.a_doc_revocation_fences TO rakazo_app;
    GRANT SELECT ON torchling_governance.a_w5_object_grants,torchling_governance.a_w5_work_intents TO rakazo_app;
    GRANT SELECT,UPDATE ON torchling_governance.a_w5_work_extensions,torchling_governance.a_w5_work_dynamic_cards,
      torchling_governance.a_w5_work_decisions,torchling_governance.a_w5_work_attempts TO rakazo_app;
  `);
  await db.exec("RESET ROLE; SET SESSION AUTHORIZATION rakazo_app");
  await db.exec(`
    SET app.space_id='p'; SET app.user_id='owner'; SET app.rls_bypass='off';
    INSERT INTO torchling_governance.group_conversations
      (org,space_id,group_id,thread_id,name,creator_id,request_id)
      VALUES ('org','p','tlg_roster','tlt_roster','Roster','owner',gen_random_uuid());
  `);
  await admitLead();
}

// Reproduce the runtime's read/audit ACL before installing the debug increment.
// Neither grant writes nor direct access to the router plan are available.
async function initializeDebug() {
  await db.exec(`
    ALTER TABLE public.threads ADD COLUMN "groupId" text, ADD COLUMN "externalConversationId" text;
    ALTER TABLE public.messages ADD COLUMN id text PRIMARY KEY, ADD COLUMN seq int, ADD COLUMN role text,
      ADD COLUMN "authorUserId" text, ADD COLUMN "createdAt" timestamp DEFAULT now(), ADD COLUMN blocks jsonb,
      ADD COLUMN "runId" text;
    ALTER TABLE public.runs ADD COLUMN "sourceMessageId" text, ADD COLUMN status text,
      ADD COLUMN "createdAt" timestamp, ADD COLUMN "startedAt" timestamp, ADD COLUMN "completedAt" timestamp;
    GRANT SELECT ON public.messages,public.threads,public.runs TO rakazo_app;
    ALTER TABLE public.threads ENABLE ROW LEVEL SECURITY;
    CREATE POLICY threads_tenant ON public.threads USING ("spaceId"=current_setting('app.space_id',true));
    ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
    CREATE POLICY messages_tenant ON public.messages USING (EXISTS (SELECT FROM public.threads WHERE id="threadId"));
    INSERT INTO public.messages(id,"threadId",seq,role,"authorUserId",blocks)
      SELECT 'debug-message',id,1,'user','owner','[{"kind":"text","text":"Hello"}]'
      FROM public.threads WHERE "spaceId"='private' AND "userId"='owner';
    CREATE TABLE torchling_governance.router_plans(org text,member_id text,space text,conversation text,
      message_ref text,created_at timestamptz DEFAULT now(),plan jsonb);
    INSERT INTO torchling_governance.router_plans(org,member_id,space,conversation,message_ref,plan)
      SELECT org,'owner','private',"threadId",id,jsonb_build_object('intent',org)
      FROM public.messages CROSS JOIN (VALUES ('org'),('other-org')) tenant(org);
  `);
  const overview = governance("file-spaces/04-overview");
  const end = "GRANT SELECT ON torchling_governance.public_chat_state TO rakazo_app;";
  await db.exec(overview.split(end)[0] + end + "\nCOMMIT;");
  const hidden =
    "GRANT EXECUTE ON FUNCTION torchling_governance.workbench_hidden(text,text,text) TO rakazo_app;";
  await db.exec(governance("workbench/workbench").split(hidden)[0] + hidden + "\nCOMMIT;");
  await db.exec(governance("engineering-requests"));
  await db.exec(governance("bot-debug"));
  await db.exec(`
    GRANT SELECT ON torchling_governance.bot_debug_grants, torchling_governance.private_skill_workspaces,
      torchling_governance.active_bot_debuggers, torchling_governance.provider_dispatch_events,
      torchling_governance.task_delegations, torchling_governance.bot_dm_turn, torchling_governance.bot_dm,
      torchling_governance.workflow_design_events, torchling_governance.workflow_instances,
      torchling_governance.workflow_events, torchling_governance.workflow_releases,
      torchling_governance.engineering_requests TO rakazo_app;
    GRANT UPDATE(payload_sealed,payload_state) ON torchling_governance.provider_dispatch_events TO rakazo_app;
    GRANT SELECT,INSERT ON torchling_governance.bot_debug_accesses TO rakazo_app;
  `);
  await db.exec(governance("debug/torchling-bot-debug-access"));
  await db.exec(governance("debug/torchling-bot-debug-access"));
}

export async function admitLead() {
  await db.exec(`INSERT INTO torchling_governance.group_participants
    (org,space_id,group_id,kind,subject_id,member_key,display_name,visible_from)
    SELECT 'org','p','tlg_roster','human',id,member_key,name,0
    FROM torchling_governance.group_people('org','p','lead')`);
}

export async function rows(sql: string, values: unknown[] = []) {
  return (await db.query(sql, values, { rowMode: "array" })).rows;
}

export async function rollbackProbe() {
  const vars: Record<string, string> = {
    admin: "owner",
    home: "private",
    isolated_db: "postgres",
    org: "org",
    project: "p",
    control: "q",
    lead: "lead",
    lead_home: "lead-home",
    peer: "peer",
    other_org: "other-org",
    other_user: "other",
    other_home: "other-home",
  };
  const sql = readFileSync(new URL("project-rls.probe.sql", import.meta.url), "utf8")
    .replace("\\set ON_ERROR_STOP on", "")
    .replace(/:'(\w+)'/g, (_, key: string) => {
      if (!vars[key]) throw new Error(`Unknown fixture variable ${key}`);
      return `'${vars[key]}'`;
    });
  try {
    await db.exec(sql);
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }
}
