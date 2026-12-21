BEGIN;
SET LOCAL lock_timeout='3s';
CREATE TABLE IF NOT EXISTS torchling_governance.org_template_versions(
 org text NOT NULL, id uuid NOT NULL, revision int NOT NULL CHECK(revision>0),
 family text NOT NULL CHECK(family IN ('norms','bot-templates','role-templates','ai-org-templates')),
 design jsonb NOT NULL, origin jsonb, archived boolean NOT NULL,
 author text NOT NULL, saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org,id,revision)
);
CREATE TABLE IF NOT EXISTS torchling_governance.org_created_bots(
 org text NOT NULL, author text NOT NULL, request_id uuid NOT NULL, space text NOT NULL,
 spec jsonb NOT NULL, bot text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org,author,request_id)
);
ALTER TABLE torchling_governance.org_template_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.org_created_bots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.org_template_versions,torchling_governance.org_created_bots FROM PUBLIC,rakazo_app;

-- Same transaction-level lock as save/archive. Resolve the tenant from the active workspace.
CREATE OR REPLACE FUNCTION torchling_governance.org_template_enabled(design_id uuid,category text,version_no int,base_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='3s' AS $guard$
DECLARE tenant text; v torchling_governance.org_template_versions;
BEGIN
 IF session_user<>'rakazo_app' OR public.app_rls_bypass() OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off' THEN RETURN false; END IF;
 SELECT s."organizationId" INTO tenant FROM public.spaces s JOIN public.member m ON m."organizationId"=s."organizationId"
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 WHERE s.id=current_setting('app.space_id',true) AND m."userId"=current_setting('app.user_id',true)
 AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL AND m.role IN ('owner','admin','member');
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(tenant||design_id::text,0));
 SELECT * INTO v FROM torchling_governance.org_template_versions
 WHERE org=tenant AND id=design_id ORDER BY revision DESC LIMIT 1;
 RETURN FOUND AND v.family=category AND v.revision=version_no AND NOT v.archived
   AND (base_id IS NULL OR (v.design->>'base') IS NOT DISTINCT FROM base_id);
END $guard$;
REVOKE ALL ON FUNCTION torchling_governance.org_template_enabled(uuid,text,int,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.org_template_enabled(uuid,text,int,text) TO rakazo_app;

-- Approved catalogue entries only. The catalogue space is the management scope,
-- never the private resource space. Visibility still respects restricted recipients.
CREATE OR REPLACE FUNCTION torchling_governance.org_services(company text, uid text)
RETURNS TABLE(bot text,catalog text) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT c.bot,c.catalog FROM torchling_governance.public_bot_catalog c
 JOIN torchling_governance.company_workspaces w ON w.org=c.org AND w.shared=c.catalog
 JOIN torchling_governance.representative_posts p ON p.bot=c.bot
 JOIN torchling_governance.workspace_requests r ON r.id=p.request AND r.org=c.org AND r.kind='bot'
  AND r.state='approved' AND r.result_id=c.bot
 JOIN public.spaces s ON s.id=c.space AND s."organizationId"=company AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 JOIN public.bots b ON b.id=c.bot AND b."spaceId"=c.space AND b."parentBotId" IS NULL AND b."archivedAt" IS NULL
 WHERE c.org=company AND (p.recipients IS NULL OR uid=ANY(p.recipients) OR r.applicant=uid)
 AND NOT EXISTS (SELECT FROM torchling_governance.personal_workspaces h WHERE h.space=c.space)
 AND NOT EXISTS (SELECT FROM torchling_governance.ai_organizations a WHERE a.space_id=c.space)
 AND NOT EXISTS (SELECT FROM torchling_governance.rakazo_organization_binding ob
       JOIN torchling_governance.principals f ON f.organization_id=ob.organization_id
       WHERE ob.platform_organization_id=company AND f.platform='rakazo' AND f.bot_id=c.bot AND f.status<>'active')
 AND torchling_governance.bot_access_workspace(company,uid,c.bot,c.space) IS NOT NULL
 FOR SHARE OF c,p,r,s,b
$$;
REVOKE ALL ON FUNCTION torchling_governance.org_services(text,text) FROM PUBLIC,rakazo_app;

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
     ((actor.admin OR NOT a.is_default) AND EXISTS(SELECT FROM torchling_governance.current_private_coordinators w
       WHERE w.org=a.org AND w.space_id=a.space_id AND w.owner_id=actor.user_id AND w.bot=a.leader)
      AND NOT EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=a.space_id AND sm."userId"<>actor.user_id)) AS edit
    FROM torchling_governance.ai_organizations a JOIN visible vis ON vis.id=a.space_id AND vis.kind='ai-organization'
    WHERE a.org=company AND a.owner_id=actor.user_id),
   entries AS (
    SELECT b.id,'private' AS kind,h.space,h.main_bot=b.id AS main,NULL::uuid AS team,true AS edit,false AS pending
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
    SELECT b.id,'project',vis.id,false,NULL::uuid,actor.admin AND vis.manager,false
     FROM visible vis JOIN public.bots b ON b."spaceId"=vis.id
     WHERE vis.kind='project' AND torchling_governance.bot_access_workspace(company,actor.user_id,b.id,vis.id)=vis.id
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
     'linked',m.link_space_id IS NOT NULL,'roles',CASE WHEN e.edit THEN coalesce(m.link_roles,p.roles,ARRAY[]::text[]) ELSE ARRAY[]::text[] END,'positionRevision',CASE WHEN e.edit THEN coalesce(m.link_revision,p.revision,0) ELSE 0 END,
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
       WHERE ob.platform_organization_id=company AND f.platform='rakazo' AND f.bot_id=e.id AND f.status='active' AND e.edit AND e.kind IN ('project','public') AND f.kind='public_ai' LIMIT 1)) AS item
    FROM entries e JOIN public.bots b ON b.id=e.id
    LEFT JOIN torchling_governance.ai_org_members m ON m.ai_org=e.team AND m.bot=b.id AND m.link_space_id IS NOT NULL
    LEFT JOIN torchling_governance.private_bot_positions p ON p.bot=b.id AND p.space_id=b."spaceId" AND p.owner_id=b."userId"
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
REVOKE ALL ON FUNCTION torchling_governance.org_studio(text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.org_studio(text,text,jsonb) TO rakazo_app;
COMMIT;
