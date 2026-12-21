BEGIN;
SET LOCAL lock_timeout='3s';
ALTER TABLE torchling_governance.ai_organizations
 ADD COLUMN IF NOT EXISTS archived_at timestamptz,
 ADD COLUMN IF NOT EXISTS archived_by text;
GRANT SELECT(archived_at,archived_by) ON torchling_governance.ai_organizations TO rakazo_app;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='rakazo_stage_a_evolution') THEN
  GRANT SELECT(archived_at,archived_by) ON torchling_governance.ai_organizations TO rakazo_stage_a_evolution;
 END IF;
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.record_bot_lifecycle()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE company text;
BEGIN
 SELECT w.org INTO company FROM public.spaces s JOIN torchling_governance.company_workspaces w
 ON w.org=s."organizationId" WHERE s.id=OLD."spaceId";
 IF NOT FOUND THEN RETURN NEW; END IF;
 -- A link and a private archive can race. team_members holds the same bot
 -- row lock on link; recheck after acquiring it, before committing any effects.
 IF NEW."archivedAt" IS NOT NULL AND (
    EXISTS(SELECT FROM torchling_governance.ai_org_members m WHERE m.bot=OLD.id AND m.link_space_id IS NOT NULL)
    OR EXISTS(SELECT FROM torchling_governance.ai_organizations a WHERE a.leader=OLD.id AND a.archived_at IS NULL)
    OR EXISTS(SELECT FROM torchling_governance.principals f WHERE f.platform='rakazo' AND f.bot_id=OLD.id
       AND f.kind='public_ai' AND f.status='active')
 ) THEN RAISE EXCEPTION 'Bot still assigned' USING ERRCODE='42501'; END IF;
 INSERT INTO torchling_governance.bot_lifecycle_events(org,space_id,bot,actor,archived)
 VALUES(company,OLD."spaceId",OLD.id,coalesce(nullif(current_setting('app.user_id',true),''),session_user),NEW."archivedAt" IS NOT NULL);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.record_bot_lifecycle() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER record_bot_lifecycle AFTER UPDATE OF "archivedAt" ON public.bots
 FOR EACH ROW WHEN ((OLD."archivedAt" IS NULL)<>(NEW."archivedAt" IS NULL))
 EXECUTE FUNCTION torchling_governance.record_bot_lifecycle();



-- The team row serializes all version allocators. Keep task and decision snapshots immutable.
CREATE OR REPLACE FUNCTION torchling_governance.disable_team_workflows_append_only(p_team uuid,p_actor text)
RETURNS integer LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE head record; next_ver integer; changed integer:=0;
BEGIN
 PERFORM FROM torchling_governance.ai_organizations WHERE id=p_team AND owner_id=p_actor FOR UPDATE;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 SELECT coalesce(max(version),0)+1 INTO next_ver FROM torchling_governance.ai_org_internal_workflows WHERE team=p_team;
 FOR head IN SELECT * FROM torchling_governance.wf_heads(p_team) WHERE enabled ORDER BY workflow_id LOOP
   INSERT INTO torchling_governance.ai_org_internal_workflows
    (team,version,workflow_id,edition,name,purpose,enabled,route_source,nodes,author,reason,evolution_decision_id)
   VALUES(p_team,next_ver,head.workflow_id,head.edition+1,head.name,head.purpose,false,head.route_source,
    head.nodes,p_actor,'整组归档 AI 组织自动停用内部工作流',NULL);
   changed:=changed+1;
   next_ver:=next_ver+1;
 END LOOP;
 RETURN changed;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.disable_team_workflows_append_only(uuid,text) FROM PUBLIC,rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.rebind_team_workflow_removed_bot(
 p_team uuid,p_removed_bot text,p_leader text,p_actor text
) RETURNS integer LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE head record; next_ver integer; changed integer:=0; rebound_nodes jsonb;
BEGIN
 PERFORM FROM torchling_governance.ai_organizations WHERE id=p_team AND leader=p_leader AND owner_id=p_actor
    AND archived_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 SELECT coalesce(max(version),0)+1 INTO next_ver FROM torchling_governance.ai_org_internal_workflows WHERE team=p_team;
 FOR head IN SELECT w.* FROM torchling_governance.wf_heads(p_team) w
   WHERE w.enabled AND EXISTS(SELECT FROM jsonb_array_elements(w.nodes) n WHERE n->>'assigneeBotId'=p_removed_bot)
   ORDER BY workflow_id LOOP
   SELECT jsonb_agg(CASE WHEN n->>'assigneeBotId'=p_removed_bot
       THEN jsonb_set(n,'{assigneeBotId}',to_jsonb(p_leader)) ELSE n END ORDER BY seq)
    INTO rebound_nodes FROM jsonb_array_elements(head.nodes) WITH ORDINALITY element(n,seq);
   INSERT INTO torchling_governance.ai_org_internal_workflows
    (team,version,workflow_id,edition,name,purpose,enabled,route_source,nodes,author,reason,evolution_decision_id)
   VALUES(p_team,next_ver,head.workflow_id,head.edition+1,head.name,head.purpose,head.enabled,head.route_source,
    rebound_nodes,p_actor,'成员移除自动转交负责人兜底',NULL);
   changed:=changed+1;
   next_ver:=next_ver+1;
 END LOOP;
 RETURN changed;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.rebind_team_workflow_removed_bot(uuid,text,text,text) FROM PUBLIC,rakazo_app;

-- Compatibility entry point for the optional three-argument member-links hook.
CREATE OR REPLACE FUNCTION torchling_governance.rebind_team_workflow_removed_bot(
 p_team uuid,p_removed_bot text,p_leader text
) RETURNS integer LANGUAGE sql SET search_path=pg_catalog,pg_temp AS $$
 SELECT torchling_governance.rebind_team_workflow_removed_bot(p_team,p_removed_bot,p_leader,a.owner_id)
 FROM torchling_governance.ai_organizations a WHERE a.id=p_team AND a.leader=p_leader
$$;
REVOKE ALL ON FUNCTION torchling_governance.rebind_team_workflow_removed_bot(uuid,text,text) FROM PUBLIC,rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.archive_ai_organization(
 company text,sid text,team uuid,expected_revision int,expected_member_revision int,confirm_name text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='3s' AS $$
DECLARE
 actor record; a torchling_governance.ai_organizations; denied constant jsonb:='{"code":"FORBIDDEN"}';
 disabled integer; closed integer; retired text[]:='{}'; detached text[]; stamp timestamptz; target text;
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off' THEN RETURN denied; END IF;
 PERFORM FROM public.spaces s JOIN torchling_governance.ai_organizations x
  ON x.space_id=s.id AND x.org=s."organizationId"
  WHERE x.id=$3 AND x.org=company AND x.owner_id=current_setting('app.user_id',true)
  AND s.id=current_setting('app.space_id',true) AND s."deletingAt" IS NULL FOR UPDATE OF s;
 IF NOT FOUND THEN RETURN denied; END IF;
 SELECT * INTO actor FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR actor.org_id IS DISTINCT FROM company THEN
  -- gov_employee excludes paused spaces. Permit only a valid owner's stale receipt.
  IF EXISTS(SELECT FROM torchling_governance.ai_organizations x JOIN public.session ss ON ss."userId"=x.owner_id
    JOIN public."user" u ON u.id=x.owner_id AND u."deactivatedAt" IS NULL
    JOIN public.member m ON m."userId"=u.id AND m."organizationId"=x.org
    WHERE x.id=$3 AND x.archived_at IS NOT NULL AND x.org=company AND x.owner_id=current_setting('app.user_id',true)
    AND x.space_id=current_setting('app.space_id',true) AND ss.id=sid AND ss."expiresAt">clock_timestamp()
    AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=company))
  THEN RETURN '{"code":"ALREADY_ARCHIVED"}'; END IF;
  RETURN denied;
 END IF;
 SELECT * INTO a FROM torchling_governance.ai_organizations WHERE id=$3 AND org=company FOR UPDATE;
 IF NOT FOUND OR a.owner_id IS DISTINCT FROM actor.user_id OR a.space_id IS DISTINCT FROM actor.scope_id THEN RETURN denied; END IF;
 IF a.is_default THEN RETURN '{"code":"DEFAULT_ORG_PROTECTED"}'; END IF;
 IF a.archived_at IS NOT NULL THEN RETURN '{"code":"ALREADY_ARCHIVED"}'; END IF;
 IF a.revision IS DISTINCT FROM expected_revision OR a.member_revision IS DISTINCT FROM expected_member_revision THEN RETURN '{"code":"CONFLICT"}'; END IF;
 IF btrim(coalesce(confirm_name,''))<>btrim(a.name) THEN RETURN '{"code":"NAME_MISMATCH"}'; END IF;
 PERFORM FROM public.bots b JOIN torchling_governance.ai_org_members m ON m.bot=b.id
  WHERE m.ai_org=a.id AND m.link_space_id IS NULL ORDER BY b.id FOR UPDATE OF b;
 IF EXISTS(SELECT FROM public.runs r JOIN torchling_governance.ai_org_members m ON r."botId"=m.bot
  WHERE m.ai_org=a.id AND m.link_space_id IS NULL AND r.status IN ('queued','running','leased','waiting_input','waiting_takeover'))
 THEN RETURN '{"code":"ACTIVE_RUNS_EXIST"}'; END IF;
 stamp:=clock_timestamp();
 disabled:=torchling_governance.disable_team_workflows_append_only(a.id,actor.user_id);
 UPDATE torchling_governance.ai_org_workflow_task_states w SET status='completed',revision=w.revision+1,
   updated_at=stamp,summary='组织已归档，流程任务自动收敛',
   history=w.history||jsonb_build_array(jsonb_build_object('action','org_archived','actor',actor.user_id,'at',stamp))
   WHERE w.team=a.id AND w.status<>'completed';
 GET DIAGNOSTICS closed=ROW_COUNT;
 UPDATE torchling_governance.workflow_coordinators SET active=false,revision=revision+1,changed_at=stamp
  WHERE org=a.org AND space_id=a.space_id AND owner_id=a.owner_id AND active;
 UPDATE public.routines SET active=false,"nextRunAt"=NULL WHERE "spaceId"=a.space_id AND "userId"=a.owner_id;
 UPDATE torchling_governance.ai_organizations SET archived_at=stamp,archived_by=actor.user_id,
  revision=revision+1,member_revision=member_revision+1 WHERE id=a.id;
 UPDATE public.spaces SET "pausedAt"=stamp WHERE id=a.space_id AND "organizationId"=a.org AND "pausedAt" IS NULL;
 IF NOT FOUND THEN RAISE serialization_failure; END IF;
 WITH links AS (DELETE FROM torchling_governance.ai_org_members WHERE ai_org=a.id AND link_space_id IS NOT NULL RETURNING bot)
 SELECT coalesce(array_agg(bot ORDER BY bot),'{}') INTO detached FROM links;
 FOR target IN SELECT b.id FROM public.bots b JOIN torchling_governance.ai_org_members m ON m.bot=b.id
  WHERE m.ai_org=a.id AND m.link_space_id IS NULL AND b."archivedAt" IS NULL AND b."spaceId"=a.space_id AND b."userId"=a.owner_id
    AND NOT EXISTS(SELECT FROM torchling_governance.personal_workspaces h WHERE h.main_bot=b.id)
    AND NOT EXISTS(SELECT FROM torchling_governance.principals f WHERE f.bot_id=b.id AND f.platform='rakazo' AND f.kind='public_ai' AND f.status='active')
  ORDER BY b.id FOR UPDATE OF b LOOP
  PERFORM torchling_governance.archive_member_bot(target,a.owner_id,a.space_id);
  retired:=array_append(retired,target);
 END LOOP;
 RETURN torchling_governance.wf_result(a.org,actor.user_id,'org.archive',a.id::text,200,'整组归档 AI 组织',
  jsonb_build_object('archived',true,'teamId',a.id,'spaceId',a.space_id,'archivedAt',stamp,
    'archivedBotIds',retired,'unlinkedBotIds',detached,'disabledWorkflows',disabled,'closedTaskStates',closed));
END $$;
REVOKE ALL ON FUNCTION torchling_governance.archive_ai_organization(text,text,uuid,int,int,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.archive_ai_organization(text,text,uuid,int,int,text) TO rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.team_members(
 sid text, team uuid, operation text, payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 source_space text; employee record; a torchling_governance.ai_organizations; grant_no integer; chat text;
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
 IF kind='link' OR (kind IN ('assign','remove') AND EXISTS(SELECT FROM torchling_governance.ai_org_members m WHERE m.bot=target AND m.ai_org=a.id AND m.link_space_id IS NOT NULL)) THEN
   -- The member keeps its identity and private workspace. Recheck both scopes at confirmation.
   SELECT b.name,h.space INTO current_name,source_space FROM torchling_governance.personal_workspaces h
     JOIN public.bots b ON b.id=target AND b."spaceId"=h.space AND b."userId"=h.uid AND b."parentBotId" IS NULL
     JOIN public.spaces s ON s.id=h.space AND s."organizationId"=a.org
     JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."userId"=a.owner_id AND sm.role='owner'
     WHERE h.org=a.org AND h.uid=a.owner_id AND h.main_bot IS DISTINCT FROM b.id AND b."archivedAt" IS NULL
      AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL AND b."spawnKey" IS NULL
      AND EXISTS(SELECT FROM torchling_governance.visible_workspaces(a.org,a.owner_id) v WHERE v.id=h.space AND v.kind='private')
      AND EXISTS(SELECT FROM public.threads t WHERE t."botId"=b.id AND t."userId"=h.uid AND t."spaceId"=h.space AND t."groupId" IS NULL AND t."externalConversationId" IS NULL)
      AND NOT EXISTS(SELECT FROM torchling_governance.representative_posts r WHERE r.bot=b.id)
      AND NOT EXISTS(SELECT FROM torchling_governance.public_bot_catalog c WHERE c.bot=b.id)
     FOR UPDATE OF b FOR SHARE OF h,s,sm;
   IF NOT FOUND THEN RETURN denied; END IF;
   IF operation='propose' THEN
     spec:=spec||jsonb_build_object('name',current_name,'source',source_space,'summary',CASE kind WHEN 'link' THEN '编入已有 Bot「'||current_name||'」，只建立组织关系，保留原身份和私人数据' WHEN 'remove' THEN '解除「'||current_name||'」的组织关系，保留私人实例' ELSE '调整「'||current_name||'」的组织岗位和职责：'||coalesce(spec->>'duties',spec->>'roles') END);
   ELSIF spec->>'name' IS DISTINCT FROM current_name OR spec->>'source' IS DISTINCT FROM source_space THEN RETURN stale; END IF;
   IF kind='link' THEN
     IF EXISTS(SELECT FROM torchling_governance.ai_org_members WHERE bot=target) OR
       (SELECT count(*) FROM torchling_governance.ai_org_members WHERE ai_org=a.id)>=16 THEN RETURN stale; END IF;
   ELSE
     SELECT m.link_revision INTO position_no FROM torchling_governance.ai_org_members m WHERE m.ai_org=a.id AND m.bot=target AND m.link_space_id=source_space FOR UPDATE;
     IF NOT FOUND THEN RETURN denied; END IF;
     IF kind='assign' THEN
       jobs:=ARRAY(SELECT jsonb_array_elements_text(spec->'roles'));
       IF position_no IS DISTINCT FROM (spec->>'positionRevision')::int THEN RETURN stale; END IF;
       IF cardinality(jobs) NOT BETWEEN 1 AND 100 OR EXISTS(SELECT FROM unnest(jobs) k WHERE k !~ '^ROLE-0(0[1-8]|1[1-5])$') THEN RETURN invalid; END IF;
     END IF;
   END IF;
 ELSIF kind IN ('add','attach') THEN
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
 IF kind='link' THEN
   INSERT INTO torchling_governance.ai_org_members(ai_org,bot,template_id,template_revision,link_space_id)
     VALUES(a.id,target,'linked',1,source_space);
 ELSIF kind='remove' AND source_space IS NOT NULL THEN
   DELETE FROM torchling_governance.ai_org_members WHERE ai_org=a.id AND bot=target AND link_space_id=source_space;
 ELSIF kind='assign' AND source_space IS NOT NULL THEN
   UPDATE torchling_governance.ai_org_members SET link_roles=jobs,link_revision=link_revision+1,link_duties=spec->>'duties'
     WHERE bot=target AND ai_org=a.id AND link_revision=position_no;
 ELSIF kind IN ('add','attach') THEN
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
 IF kind='remove' AND to_regprocedure('torchling_governance.rebind_team_workflow_removed_bot(uuid,text,text)') IS NOT NULL THEN
   PERFORM torchling_governance.rebind_team_workflow_removed_bot(a.id,target,a.leader);
 END IF;
 UPDATE torchling_governance.ai_organizations SET revision=revision+1,member_revision=member_revision+1 WHERE id=a.id;
 INSERT INTO torchling_governance.member_decisions(proposal,author,nonce,bot,revision,member_revision)
 VALUES(q.id,a.owner_id,nonce_id,target,a.revision+1,a.member_revision+1) RETURNING * INTO d;
 RETURN jsonb_build_object('applied',true,'proposalId',q.id,'auditId',d.id,'revision',d.revision,
    'memberRevision',d.member_revision,'bot',d.bot);
END $$;
REVOKE ALL ON FUNCTION torchling_governance.team_members(text,uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.team_members(text,uuid,text,jsonb) TO rakazo_app;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='rakazo_stage_a_evolution') THEN
  GRANT EXECUTE ON FUNCTION torchling_governance.team_members(text,uuid,text,jsonb) TO rakazo_stage_a_evolution;
 END IF;
END $$;

COMMIT;
