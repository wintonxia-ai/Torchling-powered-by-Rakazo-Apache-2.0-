-- Run after 36 as tlowner in one transaction. Existing function ACLs and owners survive replacement.
-- The frozen proposal/decision policies consume is_default as an admin-only gate.
-- In this policy view only, a verified sole owner's internal evolution team no longer
-- requires admin. The canonical shell flag in ai_organizations stays unchanged.
CREATE OR REPLACE VIEW torchling_governance.evolution_owned_targets WITH (security_barrier=true) AS
 SELECT a.id,a.org,a.space_id,a.owner_id,(a.is_default AND a.kind<>'evolution') AS is_default
 FROM torchling_governance.ai_organizations a
 JOIN public.spaces sp ON sp.id=a.space_id AND sp."organizationId"=a.org AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL
 JOIN public.space_members sm ON sm."spaceId"=sp.id AND sm."organizationId"=a.org AND sm."userId"=a.owner_id AND sm.role='owner'
 JOIN public.member m ON m."organizationId"=a.org AND m."userId"=a.owner_id AND m.role IN ('member','owner','admin')
 JOIN public."user" u ON u.id=a.owner_id AND u."deactivatedAt" IS NULL
 WHERE current_setting('app.rls_bypass',true)='off' AND a.org=nullif(current_setting('app.org_id',true),'')
 AND a.owner_id=nullif(current_setting('app.user_id',true),'') AND a.service_scope='internal' AND a.archived_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM public.space_members other WHERE other."spaceId"=sp.id AND other."userId"<>a.owner_id)
 AND (a.space_id=nullif(current_setting('app.space_id',true),'') OR EXISTS(
   SELECT FROM torchling_governance.personal_workspaces h
   JOIN public.space_members hs ON hs."spaceId"=h.space AND hs."organizationId"=h.org AND hs."userId"=h.uid AND hs.role='owner'
   WHERE h.org=a.org AND h.uid=a.owner_id AND h.space=nullif(current_setting('app.space_id',true),'')
     AND NOT EXISTS(SELECT FROM public.space_members other WHERE other."spaceId"=h.space AND other."userId"<>h.uid)));

-- Keep the frozen charter policy for ordinary teams. A default charter additionally
-- needs a same-transaction decision and event, checked under the confirmation role's
-- own FORCE RLS policies. Only the two versions in that decision pass the view check.
CREATE OR REPLACE FUNCTION torchling_governance.confirmed_default_charter(
 team uuid, company text, uid text, rev integer, body text
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $guard$
 SELECT current_user='rakazo_stage_a_evolution' AND session_user=current_user
 AND current_setting('app.rls_bypass',true)='off'
 AND company=nullif(current_setting('app.org_id',true),'') AND uid=nullif(current_setting('app.user_id',true),'')
 AND EXISTS(
  SELECT FROM torchling_governance.a_evolution_decisions d
  JOIN torchling_governance.a_evolution_proposals p ON p.id=d.proposal_id AND p.org=d.org AND p.space_id=d.space_id
   AND p.scope_kind=d.scope_kind AND p.kind=d.proposal_kind
  JOIN torchling_governance.a_event e ON e.event_id=d.audit_event_id AND e.org=d.org AND e.space_id=d.space_id
   AND e.kind='confirm' AND e.actor=d.actor_id AND e.detail_ref=p.id::text AND e.digest=d.diff_digest
  JOIN torchling_governance.evolution_owned_targets target ON target.id=p.ai_org_id AND target.org=d.org AND target.owner_id=d.actor_id
  JOIN torchling_governance.ai_organizations current_team ON current_team.id=target.id AND current_team.org=d.org
   AND current_team.owner_id=uid AND current_team.revision=p.base_revision::int
   AND encode(sha256(convert_to(current_team.charter,'UTF8')),'hex')=p.diff_summary->>'beforeDigest'
  WHERE d.decision='confirmed' AND d.xmin=pg_current_xact_id()::xid AND e.xmin=pg_current_xact_id()::xid
   AND p.state='pending' AND d.org=company AND d.actor_id=uid AND p.owner_id=uid
   AND p.kind='org_charter' AND p.ai_org_id=team AND e.object_ref=team::text
   AND d.result_ref='ai_org_charter:'||team::text||':r'||(p.base_revision::int+1)::text
   AND d.charter_content_digest=p.diff_summary->>'afterDigest'
   AND ((rev=p.base_revision::int AND encode(sha256(convert_to(body,'UTF8')),'hex')=p.diff_summary->>'beforeDigest')
     OR (rev=p.base_revision::int+1 AND encode(sha256(convert_to(body,'UTF8')),'hex')=d.charter_content_digest))
 );
$guard$;

CREATE OR REPLACE VIEW torchling_governance.confirmed_default_charters WITH (security_barrier=true) AS
 SELECT id,org,owner_id,revision,charter FROM torchling_governance.ai_organizations
 WHERE is_default AND kind='evolution' AND archived_at IS NULL AND service_scope='internal'
 AND torchling_governance.confirmed_default_charter(id,org,owner_id,revision,charter)
 WITH LOCAL CHECK OPTION;
GRANT SELECT,UPDATE(charter,revision) ON torchling_governance.confirmed_default_charters TO rakazo_stage_a_evolution;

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
 -- A default shell remains protected by archive_ai_organization.
 IF NOT FOUND OR a.archived_at IS NOT NULL OR a.service_scope IS DISTINCT FROM 'internal'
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
 IF kind='remove' AND target=a.leader THEN RETURN denied; END IF;
 IF kind='link' OR (kind IN ('assign','remove') AND EXISTS(SELECT FROM torchling_governance.ai_org_members m WHERE m.bot=target AND m.ai_org=a.id AND m.link_space_id IS NOT NULL)) THEN
   -- The member keeps its identity and private workspace. Recheck both scopes at confirmation.
   SELECT b.name,h.space INTO current_name,source_space FROM torchling_governance.personal_workspaces h
     JOIN public.bots b ON b.id=target AND b."spaceId"=h.space AND b."userId"=h.uid AND b."parentBotId" IS NULL
     JOIN public.spaces s ON s.id=h.space AND s."organizationId"=a.org
     JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."userId"=a.owner_id AND sm.role='owner'
     WHERE h.org=a.org AND h.uid=a.owner_id AND NOT EXISTS(SELECT FROM public.space_members other WHERE other."spaceId"=h.space AND other."userId"<>h.uid)
      AND h.main_bot IS DISTINCT FROM b.id AND b."archivedAt" IS NULL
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

CREATE OR REPLACE FUNCTION torchling_governance.profile_workflow(sid text, target text, op jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $profile$
DECLARE actor record; org_key text; actor_uid text; space_key text; previous bigint; entries jsonb;
BEGIN
 SELECT * INTO actor FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR session_user<>'rakazo_app' THEN RETURN NULL; END IF;
 org_key:=actor.org_id; actor_uid:=actor.user_id; space_key:=actor.scope_id;
 PERFORM 1 FROM public.bots b
 JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=org_key
 JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."userId"=actor_uid AND sm.role='owner'
 WHERE b.id=target AND b."userId"=actor_uid AND s.id=space_key AND b."archivedAt" IS NULL
   AND b."parentBotId" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
   AND torchling_governance.workspace_private_bot(org_key,actor_uid,space_key,target)
   AND (EXISTS(SELECT FROM torchling_governance.personal_workspaces h WHERE h.org=org_key AND h.uid=actor_uid AND h.space=space_key)
     OR EXISTS(SELECT FROM torchling_governance.ai_organizations a
       JOIN torchling_governance.ai_org_members am ON am.ai_org=a.id AND am.bot=target
       WHERE a.org=org_key AND a.owner_id=actor_uid AND a.space_id=space_key
         AND a.archived_at IS NULL AND a.service_scope='internal' FOR SHARE OF a,am))
   AND NOT EXISTS(SELECT FROM public.space_members x WHERE x."spaceId"=s.id AND x."userId"<>actor_uid)
 FOR UPDATE OF b FOR SHARE OF s,sm;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF op->>'action' IS DISTINCT FROM 'read' THEN
   IF op->>'action' IS DISTINCT FROM 'set' THEN RETURN NULL; END IF;
   IF (op->>'draft') IS NOT NULL AND NOT EXISTS(
     SELECT FROM torchling_governance.workflow_releases r
     WHERE r.org=org_key AND r.owner_id=actor_uid AND r.space_id=space_key
       AND r.draft_id=(op->>'draft')::uuid AND r.revision=(op->>'revision')::integer
   ) THEN RETURN NULL; END IF;
   SELECT stamp INTO previous FROM torchling_governance.profile_workflow_refs
     WHERE org=org_key AND owner_id=actor_uid AND space_id=space_key AND bot=target FOR UPDATE;
   IF coalesce(previous,0) IS DISTINCT FROM (op->>'stamp')::bigint THEN RETURN '{"code":"CONFLICT"}'; END IF;
   INSERT INTO torchling_governance.profile_workflow_refs AS refs(org,owner_id,space_id,bot,draft_id,revision)
     VALUES(org_key,actor_uid,space_key,target,(op->>'draft')::uuid,(op->>'revision')::integer)
     ON CONFLICT (org,owner_id,space_id,bot) DO UPDATE
     SET draft_id=excluded.draft_id,revision=excluded.revision,stamp=refs.stamp+1;
   RETURN '{"ok":true}';
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.draft_id,'revision',r.revision,
   'name',r.definition->>'name') ORDER BY r.published_at DESC),'[]') INTO entries
 FROM torchling_governance.workflow_releases r
 WHERE r.org=org_key AND r.owner_id=actor_uid AND r.space_id=space_key;
 RETURN jsonb_build_object('versions',entries,'link',(
   SELECT jsonb_build_object('id',draft_id,'revision',revision,'stamp',stamp)
   FROM torchling_governance.profile_workflow_refs
   WHERE org=org_key AND owner_id=actor_uid AND space_id=space_key AND bot=target));
END
$profile$;

CREATE OR REPLACE FUNCTION torchling_governance.org_studio(company text,sid text,cmd jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='3s' AS $$
DECLARE
 actor record; uid text; scope text; op text:=cmd->>'action'; target text:=cmd->>'bot';
 denied constant jsonb:='{"code":"FORBIDDEN"}'; stale constant jsonb:='{"code":"CONFLICT"}';
 v torchling_governance.org_template_versions; next_id uuid; ver int; spec jsonb; origin_ref jsonb;
 prior torchling_governance.org_created_bots; req uuid; team_id uuid; listing jsonb; editor boolean;
BEGIN
 SELECT * INTO actor FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR session_user<>'rakazo_app' OR actor.org_id IS DISTINCT FROM company
    OR torchling_governance.org_role(company,sid) IS NULL THEN RETURN denied; END IF;
 uid:=actor.user_id; scope:=actor.scope_id;
 IF op='catalog' THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'family',e.family,'revision',e.revision,
     'archived',e.archived,'origin',e.origin,'design',e.design) ORDER BY e.saved_at DESC),'[]') INTO listing
   FROM (SELECT DISTINCT ON (id) * FROM torchling_governance.org_template_versions WHERE org=company ORDER BY id,revision DESC) e
   WHERE actor.admin OR NOT e.archived;
   RETURN jsonb_build_object('editable',actor.admin,'items',listing);
 ELSIF op='history' THEN
   next_id:=(cmd->>'id')::uuid;
   SELECT * INTO v FROM torchling_governance.org_template_versions WHERE org=company AND id=next_id ORDER BY revision DESC LIMIT 1;
   IF NOT FOUND OR v.family IS DISTINCT FROM cmd->>'family' OR (v.archived AND NOT actor.admin) THEN RETURN denied; END IF;
   SELECT jsonb_agg(jsonb_build_object('revision',e.revision,'name',e.design->>'name','archived',e.archived,
     'savedAt',e.saved_at,'design',CASE WHEN cmd?'revision' THEN e.design END) ORDER BY e.revision DESC) INTO listing
   FROM torchling_governance.org_template_versions e WHERE e.org=company AND e.id=next_id AND e.family=v.family
    AND (NOT cmd?'revision' OR e.revision=(cmd->>'revision')::int);
   IF listing IS NULL THEN RETURN stale; END IF;
   RETURN jsonb_build_object('versions',listing);
 ELSIF op IN ('save','archive','derive') THEN
   IF actor.admin IS NOT TRUE THEN RETURN denied; END IF;
   next_id:=coalesce((cmd->>'id')::uuid,gen_random_uuid());
   PERFORM pg_advisory_xact_lock(hashtextextended(company||next_id::text,0));
   SELECT * INTO v FROM torchling_governance.org_template_versions WHERE org=company AND id=next_id ORDER BY revision DESC LIMIT 1;
   IF coalesce(v.revision,0) IS DISTINCT FROM (cmd->>'revision')::int
    OR (v.id IS NOT NULL AND v.family IS DISTINCT FROM cmd->>'family') THEN RETURN stale; END IF;
   IF op='archive' THEN
     IF v.id IS NULL THEN RETURN stale; END IF;
     spec:=v.design;
   ELSE
     IF v.archived THEN RETURN stale; END IF;
     spec:=cmd->'design';
     IF coalesce(length(btrim(spec->>'name')),0) NOT BETWEEN 1 AND 80 OR coalesce(length(btrim(spec->>'body')),0) NOT BETWEEN 1 AND 32000
        OR octet_length(spec::text)>180000 THEN RETURN denied; END IF;
   END IF;
   ver:=coalesce(v.revision,0)+1;
   origin_ref:=CASE WHEN op='derive' AND v.id IS NULL THEN cmd->'origin' ELSE v.origin END;
   INSERT INTO torchling_governance.org_template_versions(org,id,revision,family,design,origin,archived,author)
     VALUES(company,next_id,ver,cmd->>'family',spec,origin_ref,op='archive' AND (cmd->>'archived')::boolean,uid);
   RETURN jsonb_build_object('id',next_id,'revision',ver);
 ELSIF op='placement' THEN
   IF actor.admin AND EXISTS(SELECT FROM torchling_governance.org_services(company,uid) service WHERE service.bot=target)
   THEN RETURN '{"allowed":true}'; END IF;
   RETURN denied;
 ELSIF op IN ('reserve','record') THEN
   req:=(cmd->>'requestId')::uuid;
   SELECT a.id INTO team_id FROM torchling_governance.ai_organizations a
   WHERE a.org=company AND a.owner_id=actor.user_id AND a.space_id=scope FOR SHARE;
   IF team_id IS NOT NULL THEN
     IF (torchling_governance.team_members(sid,team_id,'capability','{}')->>'canManageMembers')::boolean IS NOT TRUE THEN RETURN denied; END IF;
   ELSIF NOT EXISTS(SELECT FROM torchling_governance.personal_workspaces h WHERE h.org=company AND h.uid=actor.user_id AND h.space=scope)
     OR EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=scope AND sm."userId"<>actor.user_id) THEN RETURN denied;
   END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended(company||uid||req::text,1));
   SELECT * INTO prior FROM torchling_governance.org_created_bots b WHERE b.org=company AND b.author=actor.user_id AND b.request_id=req;
   IF FOUND THEN
     IF prior.space<>scope OR prior.spec IS DISTINCT FROM cmd->'spec' OR NOT EXISTS(SELECT FROM public.bots b WHERE b.id=prior.bot AND b."archivedAt" IS NULL AND b."spaceId"=scope AND b."userId"=actor.user_id)
       THEN RETURN stale; END IF;
     RETURN jsonb_build_object('bot',prior.bot,'replayed',true,'team',team_id);
   END IF;
   IF op='reserve' THEN RETURN jsonb_build_object('team',team_id); END IF;
   IF NOT EXISTS(SELECT FROM public.bots b JOIN public.threads t ON t."botId"=b.id AND t."spaceId"=scope AND t."userId"=actor.user_id
     WHERE b.id=target AND b."spaceId"=scope AND b."userId"=actor.user_id AND b.xmin=pg_current_xact_id()::xid
      AND b."parentBotId" IS NULL AND b."archivedAt" IS NULL) THEN RETURN denied; END IF;
   INSERT INTO torchling_governance.org_created_bots(org,author,request_id,space,spec,bot)
     VALUES(company,uid,req,scope,cmd->'spec',target);
   RETURN jsonb_build_object('bot',target,'replayed',false,'team',team_id);
 ELSIF op='specIndex' THEN
   WITH allowed AS (
     SELECT services.bot, 'public'::text AS kind, actor.admin OR w.applicant=uid AS manage
       FROM torchling_governance.org_services(company,uid) services
       JOIN torchling_governance.representative_posts post ON post.bot=services.bot
       JOIN torchling_governance.workspace_requests w ON w.id=post.request AND w.state='approved' AND w.org=company
     UNION ALL
     SELECT b.id,'project',actor.admin OR (vw.manager AND b."userId"=uid)
       FROM torchling_governance.visible_workspaces(company,uid) vw JOIN public.bots b ON b."spaceId"=vw.id
       WHERE vw.kind='project' AND b."parentBotId" IS NULL AND b."spawnKey" IS NULL
        AND torchling_governance.bot_access_workspace(company,uid,b.id,vw.id)=vw.id
        AND NOT EXISTS(SELECT FROM torchling_governance.rakazo_organization_binding ob
       JOIN torchling_governance.principals f ON f.organization_id=ob.organization_id
       WHERE ob.platform_organization_id=company AND f.platform='rakazo' AND f.bot_id=b.id AND f.status<>'active')
   )
   SELECT coalesce(jsonb_agg(jsonb_build_object('bot',b.id,'name',b.name,'kind',a.kind,'id',s.id,'title',s.title,
    'version',s.version,'active',s.active) ORDER BY b.name,s.title,s.id),'[]') INTO listing
   FROM allowed a JOIN public.bots b ON b.id=a.bot AND b."archivedAt" IS NULL
    JOIN torchling_governance.bot_specs s ON s.publisher=a.bot AND (s.active OR a.manage)
   WHERE EXISTS(SELECT FROM public.threads t WHERE t."botId"=b.id AND t."spaceId"=b."spaceId" AND t."groupId" IS NULL AND t."externalConversationId" IS NULL);
   RETURN jsonb_build_object('items',listing);
 ELSIF op IN ('roster','detail') THEN
   WITH visible AS MATERIALIZED (SELECT * FROM torchling_governance.visible_workspaces(company,actor.user_id)),
   groups AS MATERIALIZED (
    SELECT a.id,a.name,a.leader,a.space_id,a.revision,a.member_revision,a.is_default,
     (EXISTS(SELECT FROM public.space_members own WHERE own."spaceId"=a.space_id AND own."organizationId"=a.org
       AND own."userId"=a.owner_id AND own.role='owner')
      AND NOT EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=a.space_id AND sm."userId"<>actor.user_id)) AS edit
    FROM torchling_governance.ai_organizations a JOIN visible vis ON vis.id=a.space_id AND vis.kind='ai-organization'
    WHERE a.org=company AND a.owner_id=actor.user_id AND a.archived_at IS NULL AND a.service_scope='internal'),
   entries AS (
    SELECT b.id,'private' AS kind,h.space,h.main_bot=b.id AS main,NULL::uuid AS team,
     (EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=h.space AND sm."userId"=h.uid AND sm.role='owner')
      AND NOT EXISTS(SELECT FROM public.space_members other WHERE other."spaceId"=h.space AND other."userId"<>h.uid)) AS edit,false AS pending
    FROM torchling_governance.personal_workspaces h JOIN visible vis ON vis.id=h.space
    JOIN public.bots b ON b."spaceId"=h.space AND b."userId"=h.uid
    WHERE h.org=company AND h.uid=actor.user_id AND NOT EXISTS(SELECT FROM torchling_governance.representative_posts p WHERE p.bot=b.id)
    UNION ALL
    SELECT b.id,'team',a.space_id,b.id=a.leader,a.id,a.edit,m.bot IS NULL
    FROM groups a JOIN public.bots b ON b."spaceId"=a.space_id AND b."userId"=actor.user_id
    LEFT JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id AND m.bot=b.id
    WHERE m.bot IS NOT NULL OR (a.edit AND EXISTS(SELECT FROM public.agent_imports i WHERE i."botId"=b.id AND i.source='template' AND i."spaceId"=a.space_id))
    UNION ALL
    SELECT b.id,'team',a.space_id,false,a.id,a.edit,false
    FROM groups a JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id AND m.link_space_id IS NOT NULL
    JOIN public.bots b ON b.id=m.bot AND b."spaceId"=m.link_space_id AND b."userId"=uid
    JOIN visible h ON h.kind='private' AND h.id=b."spaceId"
    WHERE op='roster'
    UNION ALL
    SELECT b.id,'project',vis.id,false,NULL::uuid,(vis.manager OR actor.admin) AND NOT torchling_governance.project_read_only(company,vis.id),false
     FROM visible vis JOIN public.bots b ON b."spaceId"=vis.id
     WHERE vis.kind='project' AND b."spawnKey" IS NULL
     AND NOT EXISTS(SELECT FROM torchling_governance.representative_posts post WHERE post.bot=b.id)
     AND NOT EXISTS(SELECT FROM torchling_governance.public_bot_catalog c WHERE c.bot=b.id)
     AND torchling_governance.bot_access_workspace(company,actor.user_id,b.id,vis.id)=vis.id
     AND NOT EXISTS(SELECT FROM torchling_governance.personal_workspaces p WHERE p.space=vis.id)
     AND NOT EXISTS(SELECT FROM torchling_governance.ai_organizations a WHERE a.space_id=vis.id)
     AND NOT EXISTS(SELECT FROM torchling_governance.rakazo_organization_binding ob
       JOIN torchling_governance.principals f ON f.organization_id=ob.organization_id
       WHERE ob.platform_organization_id=company AND f.platform='rakazo' AND f.bot_id=b.id AND f.status<>'active')
    UNION ALL
    SELECT c.bot,'public',c.catalog,false,NULL::uuid,actor.admin,false FROM torchling_governance.org_services(company,actor.user_id) c
   ), roster AS (
    SELECT e.id,e.main,b.name,jsonb_build_object('id',e.id,'kind',e.kind,'name',b.name,'color',b.color,'main',e.main,
     'space',e.space,'team',e.team,'edit',e.edit,'pending',e.pending,
     'linked',m.link_space_id IS NOT NULL,'roles',
       CASE WHEN seat.id IS NOT NULL THEN ARRAY['position/'||seat.id::text]
            WHEN e.kind='private' AND e.main AND p.bot IS NULL THEN ARRAY['ROLE-001']
            ELSE coalesce(m.link_roles,p.roles,ARRAY[]::text[]) END,
     'roleNames',CASE WHEN seat.id IS NOT NULL THEN ARRAY[seat.name] ELSE ARRAY[]::text[] END,'positionRevision',CASE WHEN e.edit THEN coalesce(m.link_revision,p.revision,0) ELSE 0 END,
     'projectProfile',CASE WHEN op='detail' AND e.kind='project' AND e.edit THEN jsonb_build_object(
       'skills',coalesce((SELECT jsonb_agg(jsonb_build_object('id',sk.skill,'version',sk.version,'state',sk.state) ORDER BY sk.skill)
        FROM torchling_governance.bot_skill_bindings sk WHERE sk.org=company AND sk.bot_id=e.id AND sk.space_id=e.space),'[]'),
       'workflows',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.draft_id,'revision',r.revision))
        FROM torchling_governance.profile_workflow_refs r WHERE r.org=company AND r.bot=e.id AND r.space_id=e.space),'[]'),
       'routines',(SELECT count(*) FROM public.routines r WHERE r."spaceId"=e.space AND r."botId"=e.id AND r.active),
       'bound',EXISTS(SELECT FROM torchling_governance.bot_device_binding d WHERE d.org=company AND d.space_id=e.space AND d.bot_id=e.id AND d.ends_at IS NULL))
     END,
     'subject',(SELECT f.principal_id FROM torchling_governance.rakazo_organization_binding ob
       JOIN torchling_governance.principals f ON f.organization_id=ob.organization_id
       WHERE ob.platform_organization_id=company AND f.platform='rakazo' AND f.bot_id=e.id AND f.status='active' AND actor.admin AND e.edit AND e.kind IN ('project','public') AND f.kind='public_ai' LIMIT 1)) AS item
    FROM entries e JOIN public.bots b ON b.id=e.id
    LEFT JOIN torchling_governance.ai_org_members m ON m.ai_org=e.team AND m.bot=b.id AND m.link_space_id IS NOT NULL
    LEFT JOIN torchling_governance.private_bot_positions p ON p.bot=b.id AND p.space_id=b."spaceId" AND p.owner_id=b."userId"
    LEFT JOIN LATERAL (
     SELECT pos.id,pos.name FROM torchling_governance.rakazo_organization_binding ob
     JOIN torchling_governance.principals principal ON principal.organization_id=ob.organization_id
     JOIN torchling_governance.public_roster r ON r.principal_id=principal.principal_id
     JOIN torchling_governance.position_versions pos ON pos.id=r.position_id
     WHERE ob.platform_organization_id=company AND principal.platform='rakazo' AND principal.bot_id=e.id
      AND principal.kind='public_ai' AND principal.status='active'
     ORDER BY r.version DESC,pos.id LIMIT 1
    ) seat ON e.kind IN ('project','public')
    WHERE b."archivedAt" IS NULL AND b."parentBotId" IS NULL AND (op='roster' OR e.id=target)
      AND EXISTS(SELECT FROM public.threads t WHERE t."botId"=b.id AND t."spaceId"=b."spaceId" AND t."groupId" IS NULL AND t."externalConversationId" IS NULL)
   )
   SELECT jsonb_build_object('bots',coalesce((SELECT jsonb_agg(item ORDER BY main DESC,name,id) FROM roster),'[]'),
    'teams',coalesce((SELECT jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'space',g.space_id,'leader',g.leader,
       'revision',g.revision,'memberRevision',g.member_revision,'edit',g.edit) ORDER BY g.is_default DESC,g.name) FROM groups g),'[]')) INTO listing;
   IF op='detail' THEN
    IF listing#>>'{bots,0,id}' IS DISTINCT FROM target THEN RETURN denied; END IF;
    RETURN listing#>'{bots,0}';
   END IF;
   RETURN listing;
 END IF;
 RETURN denied;
END $$;
