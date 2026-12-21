-- Empty-database counterpart of yansheng/governance/wave1/organization/01-members.sql.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '30s';
DO $empty$
BEGIN
 IF current_user <> 'tlowner' OR session_user <> current_user OR pg_is_in_recovery()
    OR NOT EXISTS (SELECT FROM pg_database d JOIN pg_namespace n ON n.nspowner=d.datdba
       WHERE d.datname=current_database() AND d.datdba=current_user::regrole
       AND d.encoding=6 AND n.nspname='torchling_governance')
    OR EXISTS (SELECT FROM public.organization) OR EXISTS (SELECT FROM public."user")
    OR EXISTS (SELECT FROM public.bots)
 THEN RAISE EXCEPTION 'Requires an empty database owned by the migration login'; END IF;
END
$empty$;

DO $guard$
BEGIN
 IF to_regprocedure('torchling_governance.pi_draft_admit()') IS NULL
    OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='torchling_governance.ai_org_members'::regclass
      AND tgname='a01_home_guard' AND tgenabled='O') THEN
   RAISE EXCEPTION 'Expected dispatch and home guards';
 END IF;
 IF to_regprocedure('public.signal_lease_topic(text)') IS NULL OR to_regprocedure('public.signal_bot_computer_change()') IS NULL
   OR has_schema_privilege('rakazo_app','torchling_governance','CREATE')
   OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='public.bots'::regclass AND tgenabled='O'
       AND tgfoid='public.signal_bot_computer_change()'::regprocedure)
 THEN RAISE EXCEPTION 'Expected trusted governance schema and native computer lease trigger'; END IF;
 PERFORM torchling_governance.check_home_role();
 PERFORM torchling_governance.check_workspace_reader();
END
$guard$;

ALTER TABLE torchling_governance.ai_organizations ADD COLUMN IF NOT EXISTS member_revision integer NOT NULL DEFAULT 1 CHECK(member_revision>0);
GRANT SELECT(member_revision) ON torchling_governance.ai_organizations TO rakazo_app;

CREATE TABLE IF NOT EXISTS torchling_governance.member_proposals(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ai_org uuid NOT NULL, org text NOT NULL, space_id text NOT NULL,
 author text NOT NULL, leader text NOT NULL, thread_id text NOT NULL, revision integer NOT NULL,
 member_revision integer NOT NULL, grant_revision integer NOT NULL, change jsonb NOT NULL,
 proposed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '15 minutes'
);
CREATE INDEX IF NOT EXISTS member_proposals_team ON torchling_governance.member_proposals(ai_org,member_revision,expires_at);
CREATE TABLE IF NOT EXISTS torchling_governance.member_decisions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), proposal uuid NOT NULL UNIQUE REFERENCES torchling_governance.member_proposals(id),
 author text NOT NULL, nonce uuid NOT NULL, bot text NOT NULL, revision integer NOT NULL, member_revision integer NOT NULL,
 decided_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(author,nonce)
);
REVOKE ALL ON torchling_governance.member_proposals,torchling_governance.member_decisions FROM PUBLIC,rakazo_app;

-- A freshly inserted bot must belong to this transaction, carry an immutable template
-- receipt and have an independent personal thread. Never convert another space or bot.
CREATE OR REPLACE FUNCTION torchling_governance.team_admit_template(
 team uuid, uid text, scope text, spec jsonb, fresh boolean
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE target text:=spec->>'bot'; job text:=spec->>'role';
BEGIN
 PERFORM FROM public.bots b JOIN public.threads t ON t."botId"=b.id AND t."spaceId"=scope
 JOIN public.agent_imports i ON i."botId"=b.id AND i."userId"=uid AND i."spaceId"=scope AND i.source='template'
 WHERE b.id=target AND b."spaceId"=scope AND b."userId"=uid AND b."archivedAt" IS NULL
 AND t."userId"=uid AND t."groupId" IS NULL AND t."externalConversationId" IS NULL
 AND b.name=spec->>'name' AND (NOT fresh OR b.xmin=pg_current_xact_id()::xid)
 AND i.created#>>'{templateOrigin,templateId}'=spec->>'template'
 AND i.created#>>'{templateOrigin,revision}'=spec->>'version'
 AND i.created#>>'{templateOrigin,role,id}'=job
 AND spec->>'template'<>'BOT-001' AND job ~ '^ROLE-0(0[1-8]|1[1-5])$'
 AND NOT EXISTS(SELECT FROM torchling_governance.ai_org_members m WHERE m.bot=target)
 AND NOT EXISTS(SELECT FROM torchling_governance.representative_posts WHERE bot=target)
 AND NOT EXISTS(SELECT FROM torchling_governance.principals WHERE bot_id=target AND platform='rakazo' AND kind='public_ai')
 FOR UPDATE OF b;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invalid team bot' USING ERRCODE='42501'; END IF;
 INSERT INTO torchling_governance.ai_org_members(ai_org,bot,template_id,template_revision)
 VALUES(team,target,spec->>'template',(spec->>'version')::integer);
 INSERT INTO torchling_governance.private_bot_positions(bot,owner_id,space_id,roles,revision)
 VALUES(target,uid,scope,ARRAY[job],1) ON CONFLICT(bot) DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.team_admit_template(uuid,text,text,jsonb,boolean) FROM PUBLIC,rakazo_app;

-- The new space is not yet in visible_workspaces. Require the original live login,
-- newly inserted space, its sole owner, and that owner's existing home instead.
CREATE OR REPLACE FUNCTION torchling_governance.register_private_team(
 sid text,team uuid,req uuid,category text,label text,goal text,roster jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor record; spec jsonb; lead text:=roster->0->>'bot';
BEGIN
 IF current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off' OR category NOT IN ('custom','coding','evolution')
  OR length(btrim(label)) NOT BETWEEN 1 AND 60 OR length(btrim(goal)) NOT BETWEEN 1 AND 4000
  OR jsonb_array_length(roster) NOT BETWEEN 1 AND 16 THEN RETURN false; END IF;
 SELECT s.id AS scope,sm."userId" AS uid,s."organizationId" AS org INTO actor
 FROM public.session ss JOIN public."user" u ON u.id=ss."userId" AND u."deactivatedAt" IS NULL
 JOIN public.space_members sm ON sm."userId"=u.id AND sm.role='owner'
 JOIN public.spaces s ON s.id=sm."spaceId" AND s."organizationId"=sm."organizationId"
 JOIN public.member m ON m."organizationId"=s."organizationId" AND m."userId"=u.id
 JOIN torchling_governance.personal_workspaces h ON h.org=m."organizationId" AND h.uid=u.id AND h.space<>s.id
 WHERE ss.id=sid AND ss."expiresAt">clock_timestamp() AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=s."organizationId")
 AND u.id=current_setting('app.user_id',true) AND s.id=current_setting('app.space_id',true)
 AND s.xmin=pg_current_xact_id()::xid AND NOT s."isDefault" AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 AND m.role IN ('owner','admin','member') AND NOT EXISTS (SELECT FROM public.space_members others WHERE others."spaceId"=s.id AND others."userId"<>u.id)
 FOR SHARE OF u,ss,s,sm,m;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO torchling_governance.ai_organizations(id,org,owner_id,space_id,leader,kind,is_default,name,charter,request_id)
 VALUES(team,actor.org,actor.uid,actor.scope,lead,category,false,label,goal,req);
 INSERT INTO torchling_governance.workflow_coordinators(org,owner_id,space_id,bot,revision,active)
 VALUES(actor.org,actor.uid,actor.scope,lead,1,true);
 FOR spec IN SELECT value FROM jsonb_array_elements(roster) LOOP
   PERFORM torchling_governance.team_admit_template(team,actor.uid,actor.scope,spec,true);
 END LOOP;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.register_private_team(text,uuid,uuid,text,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.register_private_team(text,uuid,uuid,text,text,text,jsonb) TO rakazo_app;

-- A private position is otherwise writable through gov_save_roles. Its definer is the
-- workspace reader. It may neither replace team positions nor drop legacy assignments.
CREATE OR REPLACE FUNCTION torchling_governance.team_position_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF current_user='torchling_workspace_reader' THEN
  IF EXISTS (SELECT FROM torchling_governance.ai_organizations a WHERE a.space_id=NEW.space_id)
  THEN RAISE EXCEPTION 'Team confirmation required' USING ERRCODE='42501'; END IF;
  IF TG_OP='UPDATE' THEN
   NEW.roles:=NEW.roles||ARRAY(SELECT r FROM unnest(OLD.roles) r WHERE r IN ('ROLE-009','ROLE-010') AND NOT r=ANY(NEW.roles));
  END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.team_position_guard() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER a02_team_position BEFORE INSERT OR UPDATE OF roles ON torchling_governance.private_bot_positions
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.team_position_guard();

-- The native signal_bot_computer_change() trigger calls signal_lease_topic(text)
-- without a schema. Resolve that one name without trusting public in a definer
-- search path or changing any native function, trigger or global setting.
CREATE OR REPLACE FUNCTION torchling_governance.signal_lease_topic(topic text)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT public.signal_lease_topic(topic)
$$;
REVOKE ALL ON FUNCTION torchling_governance.signal_lease_topic(text) FROM PUBLIC,rakazo_app;
CREATE OR REPLACE FUNCTION torchling_governance.archive_member_bot(target text,uid text,scope text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 UPDATE public.bots SET "archivedAt"=clock_timestamp()
  WHERE id=target AND "spaceId"=scope AND "userId"=uid AND "archivedAt" IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Team member changed' USING ERRCODE='40001'; END IF;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.archive_member_bot(text,text,text) FROM PUBLIC,rakazo_app;

-- Only the owner in the live team space may propose or review a decision.
-- Lock order matches owner transfer: team, coordinator, target, position.
CREATE OR REPLACE FUNCTION torchling_governance.team_members(
 sid text, team uuid, operation text, payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 employee record; a torchling_governance.ai_organizations; grant_no integer; chat text;
 q torchling_governance.member_proposals; d torchling_governance.member_decisions;
 spec jsonb; kind text; target text; current_name text; jobs text[]; previous text[]; position_no integer;
 invalid constant jsonb:='{"code":"INVALID"}'; denied constant jsonb:='{"code":"FORBIDDEN"}';
 stale constant jsonb:='{"code":"CONFLICT"}'; nonce_id uuid; pending jsonb;
BEGIN
 -- Fence concurrent space membership inserts (composite FK) before gov_employee takes shared locks.
 IF operation IN ('propose','inspect','apply') THEN
   PERFORM FROM public.spaces s JOIN torchling_governance.ai_organizations x
    ON x.space_id=s.id AND x.org=s."organizationId"
    WHERE x.id=team AND x.owner_id=current_setting('app.user_id',true)
      AND s.id=current_setting('app.space_id',true) FOR UPDATE OF s;
   IF NOT FOUND THEN RETURN denied; END IF;
 END IF;
 SELECT * INTO employee FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR employee.mandate NOT IN ('owner','admin','member') THEN RETURN denied; END IF;
 SELECT * INTO a FROM torchling_governance.ai_organizations
 WHERE id=team AND owner_id=employee.user_id AND space_id=employee.scope_id AND org=employee.org_id FOR UPDATE;
 -- Private ownership never confers enterprise design, transfer or default-team rights.
 IF NOT FOUND OR (a.is_default IS NOT FALSE AND employee.admin IS NOT TRUE)
    OR NOT EXISTS(SELECT FROM torchling_governance.visible_workspaces(a.org,a.owner_id) v
      WHERE v.id=a.space_id AND v.kind='ai-organization')
    OR NOT EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=a.space_id
      AND sm."organizationId"=a.org AND sm."userId"=a.owner_id AND sm.role='owner')
    OR EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=a.space_id AND sm."userId"<>a.owner_id)
 THEN RETURN denied; END IF;
 SELECT w.revision INTO grant_no FROM torchling_governance.workflow_coordinators w
 WHERE w.org=a.org AND w.owner_id=a.owner_id AND w.space_id=a.space_id AND w.bot=a.leader AND w.active FOR UPDATE;
 IF NOT FOUND THEN RETURN stale; END IF;
 SELECT t.id INTO chat FROM public.threads t JOIN public.bots b ON b.id=t."botId" AND b."archivedAt" IS NULL
 JOIN torchling_governance.ai_org_members m ON m.bot=b.id AND m.ai_org=a.id
 WHERE b.id=a.leader AND b."userId"=a.owner_id AND b."spaceId"=a.space_id
   AND t."spaceId"=a.space_id AND t."userId"=a.owner_id AND t."groupId" IS NULL AND t."externalConversationId" IS NULL
 FOR SHARE OF t,b;
 IF NOT FOUND THEN RETURN denied; END IF;
 IF operation='capability' THEN RETURN jsonb_build_object('canManageMembers',true); END IF;
 IF (operation<>'propose' AND (payload->>'leader' IS DISTINCT FROM a.leader
      OR payload->>'threadId' IS DISTINCT FROM chat)) THEN RETURN denied; END IF;
 IF operation='read' THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'summary',p.change->>'summary','expiresAt',p.expires_at)
          ORDER BY p.proposed_at DESC),'[]'::jsonb) INTO pending
   FROM torchling_governance.member_proposals p
   WHERE p.ai_org=a.id AND p.author=a.owner_id AND p.org=a.org AND p.space_id=a.space_id AND p.leader=a.leader
     AND p.thread_id=chat AND p.revision=a.revision AND p.member_revision=a.member_revision AND p.grant_revision=grant_no
     AND p.expires_at>clock_timestamp() AND NOT EXISTS(SELECT FROM torchling_governance.member_decisions x WHERE x.proposal=p.id);
   RETURN jsonb_build_object('teamId',a.id,'name',a.name,'items',pending);
 ELSIF operation='propose' THEN
   IF a.revision IS DISTINCT FROM (payload->>'revision')::integer OR a.member_revision IS DISTINCT FROM (payload->>'memberRevision')::integer
   THEN RETURN stale; END IF;
   spec:=payload->'change';
 ELSIF operation IN ('inspect','apply') THEN
   SELECT * INTO q FROM torchling_governance.member_proposals
    WHERE id=(payload->>'proposalId')::uuid AND ai_org=a.id AND org=a.org AND space_id=a.space_id
    AND author=a.owner_id AND leader=a.leader AND thread_id=chat FOR UPDATE;
   IF NOT FOUND THEN RETURN denied; END IF;
   nonce_id:=(payload->>'nonce')::uuid;
   IF nonce_id IS NULL OR payload->'confirm' IS DISTINCT FROM 'true'::jsonb THEN RETURN invalid; END IF;
   SELECT * INTO d FROM torchling_governance.member_decisions WHERE proposal=q.id;
   IF FOUND THEN
     IF d.nonce<>nonce_id THEN RETURN stale; END IF;
     RETURN jsonb_build_object('applied',true,'proposalId',q.id,'auditId',d.id,'revision',d.revision,
       'memberRevision',d.member_revision,'bot',d.bot);
   END IF;
   IF q.revision<>a.revision OR q.member_revision<>a.member_revision OR q.grant_revision<>grant_no
      OR q.expires_at<=clock_timestamp() OR EXISTS (SELECT FROM torchling_governance.member_decisions
      WHERE author=a.owner_id AND nonce=nonce_id) THEN RETURN stale; END IF;
   spec:=q.change;
 ELSE RETURN invalid;
 END IF;
 kind:=spec->>'op'; target:=spec->>'bot';
 IF kind IN ('add','attach') THEN
   IF (SELECT count(*) FROM torchling_governance.ai_org_members WHERE ai_org=a.id)>=16
      OR EXISTS(SELECT FROM torchling_governance.ai_org_members m JOIN public.bots b ON b.id=m.bot
        WHERE m.ai_org=a.id AND lower(btrim(b.name))=lower(btrim(spec->>'name'))) THEN RETURN stale; END IF;
   IF spec->>'template' IS NULL OR spec->>'template'='BOT-001'
      OR coalesce(spec->>'role','') !~ '^ROLE-0(0[1-8]|1[1-5])$'
      OR coalesce(length(btrim(spec->>'name')),0) NOT BETWEEN 1 AND 80 THEN RETURN invalid; END IF;
   IF kind='attach' AND (NOT torchling_governance.workspace_private_bot(a.org,a.owner_id,a.space_id,target)
      OR EXISTS(SELECT FROM torchling_governance.ai_org_members WHERE bot=target)) THEN RETURN denied; END IF;
 ELSIF kind IN ('assign','remove') THEN
   IF target=a.leader THEN RETURN denied; END IF;
   SELECT b.name INTO current_name FROM public.bots b JOIN torchling_governance.ai_org_members m ON m.bot=b.id
   WHERE m.ai_org=a.id AND b.id=target AND b."userId"=a.owner_id AND b."spaceId"=a.space_id
     AND b."archivedAt" IS NULL AND NOT EXISTS(SELECT FROM torchling_governance.representative_posts WHERE bot=b.id)
   FOR UPDATE OF b;
   IF NOT FOUND THEN RETURN denied; END IF;
   IF current_name IS DISTINCT FROM spec->>'name' THEN RETURN stale; END IF;
   SELECT p.roles,p.revision INTO previous,position_no FROM torchling_governance.private_bot_positions p
    WHERE p.bot=target AND p.owner_id=a.owner_id AND p.space_id=a.space_id FOR UPDATE;
   IF operation='propose' AND kind='remove' THEN
     spec:=spec||jsonb_build_object('positionRevision',coalesce(position_no,0));
   END IF;
   IF coalesce(position_no,0) IS DISTINCT FROM (spec->>'positionRevision')::integer THEN RETURN stale; END IF;
   IF kind='assign' THEN
     jobs:=ARRAY(SELECT jsonb_array_elements_text(spec->'roles'));
     IF cardinality(jobs) NOT BETWEEN 1 AND 100 OR cardinality(jobs)<>(SELECT count(DISTINCT k) FROM unnest(jobs) k)
       OR EXISTS(SELECT FROM unnest(jobs) k WHERE k !~ '^ROLE-0(0[1-8]|1[1-5])$'
         AND NOT EXISTS(SELECT FROM torchling_governance.bot_role_proposals p
          WHERE p.id::text=k AND p.org=a.org AND p.status='published')) THEN RETURN invalid; END IF;
     -- The client can never see, request or remove a protected legacy role.
     jobs:=jobs||ARRAY(SELECT r FROM unnest(previous) r WHERE r IN ('ROLE-009','ROLE-010'));
     IF previous @> jobs AND jobs @> previous THEN RETURN stale; END IF;
   END IF;
 ELSE RETURN invalid; END IF;
 IF operation='propose' THEN
   INSERT INTO torchling_governance.member_proposals(ai_org,org,space_id,author,leader,thread_id,revision,member_revision,grant_revision,change)
   VALUES(a.id,a.org,a.space_id,a.owner_id,a.leader,chat,a.revision,a.member_revision,grant_no,spec) RETURNING * INTO q;
   RETURN jsonb_build_object('id',q.id,'expiresAt',q.expires_at,'summary',q.change->>'summary');
 END IF;
 IF operation='inspect' THEN RETURN jsonb_build_object('change',spec); END IF;
 IF q.expires_at<=clock_timestamp() THEN RETURN stale; END IF;
 IF kind IN ('add','attach') THEN
   IF kind='add' THEN target:=payload->>'createdBot'; END IF;
   PERFORM torchling_governance.team_admit_template(a.id,a.owner_id,a.space_id,spec||jsonb_build_object('bot',target),kind='add');
 ELSIF kind='assign' THEN
   IF position_no IS NULL THEN
    INSERT INTO torchling_governance.private_bot_positions(bot,owner_id,space_id,roles,revision)
     VALUES(target,a.owner_id,a.space_id,jobs,1);
   ELSE
    UPDATE torchling_governance.private_bot_positions SET roles=jobs,revision=position_no+1 WHERE bot=target AND revision=position_no;
    IF NOT FOUND THEN RAISE EXCEPTION 'Position conflict' USING ERRCODE='40001'; END IF;
   END IF;
 ELSE
   -- Retain the native bot, thread, computer, historical roles and evidence.
   -- Both privateRoutingPeers and bot_access_workspace require an active bot.
   PERFORM torchling_governance.archive_member_bot(target,a.owner_id,a.space_id);
   DELETE FROM torchling_governance.ai_org_members WHERE bot=target AND ai_org=a.id;
 END IF;
 UPDATE torchling_governance.ai_organizations SET revision=revision+1,member_revision=member_revision+1 WHERE id=a.id;
 INSERT INTO torchling_governance.member_decisions(proposal,author,nonce,bot,revision,member_revision)
 VALUES(q.id,a.owner_id,nonce_id,target,a.revision+1,a.member_revision+1) RETURNING * INTO d;
 RETURN jsonb_build_object('applied',true,'proposalId',q.id,'auditId',d.id,'revision',d.revision,
    'memberRevision',d.member_revision,'bot',d.bot);
END $$;
REVOKE ALL ON FUNCTION torchling_governance.team_members(text,uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.team_members(text,uuid,text,jsonb) TO rakazo_app;
-- Only the fixed-search-path owner functions can read or write these records.
-- Tenant clients set the space and actor. Native spaces bind the organization.
ALTER TABLE torchling_governance.member_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.member_proposals FORCE ROW LEVEL SECURITY;
CREATE POLICY member_proposal_scope ON torchling_governance.member_proposals TO tlowner
 USING (current_setting('app.rls_bypass',true)='off'
   AND author=nullif(current_setting('app.user_id',true),'')
   AND space_id=nullif(current_setting('app.space_id',true),'')
   AND org=coalesce(nullif(current_setting('app.org_id',true),''),org)
   AND EXISTS (SELECT FROM public.spaces s WHERE s.id=space_id AND s."organizationId"=org));
ALTER TABLE torchling_governance.member_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.member_decisions FORCE ROW LEVEL SECURITY;
CREATE POLICY member_decision_scope ON torchling_governance.member_decisions TO tlowner
 USING (author=nullif(current_setting('app.user_id',true),'')
   AND EXISTS (SELECT FROM torchling_governance.member_proposals p
               WHERE p.id=proposal AND p.author=member_decisions.author));
COMMIT;
