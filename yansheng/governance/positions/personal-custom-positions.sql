BEGIN;
SET LOCAL lock_timeout='3s';
CREATE TABLE IF NOT EXISTS torchling_governance.personal_positions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org text NOT NULL REFERENCES public.organization ON DELETE CASCADE,
 owner_id text NOT NULL REFERENCES public."user" ON DELETE CASCADE,space_id text NOT NULL REFERENCES public.spaces ON DELETE CASCADE,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 80),duties text NOT NULL CHECK(length(btrim(duties)) BETWEEN 1 AND 1500),
 role_prompt text NOT NULL DEFAULT '' CHECK(length(role_prompt)<=16000),default_model_connection text,
 skill_refs jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(skill_refs)='array'),
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','archived')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS personal_positions_owner_name_uq ON torchling_governance.personal_positions(org,owner_id,space_id,lower(name))
 WHERE status<>'archived';
CREATE TABLE IF NOT EXISTS torchling_governance.personal_position_history(
 position_id uuid NOT NULL,revision int NOT NULL,snapshot jsonb NOT NULL,PRIMARY KEY(position_id,revision)
);
ALTER TABLE torchling_governance.personal_position_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.personal_positions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.personal_positions,torchling_governance.personal_position_history FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER immutable_position_history BEFORE UPDATE OR DELETE OR TRUNCATE ON torchling_governance.personal_position_history
 FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.reject_event_change();
DROP POLICY IF EXISTS position_owner ON torchling_governance.personal_positions;
CREATE POLICY position_owner ON torchling_governance.personal_positions FOR SELECT TO rakazo_app,torchling_workspace_reader
 USING(current_setting('app.rls_bypass',true)='off' AND owner_id=current_setting('app.user_id',true)
 AND space_id=current_setting('app.space_id',true) AND EXISTS(SELECT FROM public.member m
 WHERE m."organizationId"=org AND m."userId"=owner_id));
GRANT SELECT ON torchling_governance.personal_positions TO rakazo_app,torchling_workspace_reader;

ALTER TABLE torchling_governance.personal_positions ADD COLUMN IF NOT EXISTS workflow_ref jsonb;
-- Only the definer commands below can call these owner-scoped projections.
CREATE OR REPLACE FUNCTION torchling_governance.position_catalog(o text,u text,s text)
RETURNS TABLE(skill text,version text,name text,source text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $catalog$
 SELECT a.skill,a.version,v.package->>'name','official'
 FROM torchling_governance.skill_center_active a JOIN torchling_governance.skill_center_versions v USING(org,skill,version)
 WHERE a.org=o AND NOT EXISTS(SELECT FROM jsonb_array_elements(v.package->'findings') f WHERE f->>'level'='block')
 AND v.package#>'{manifest,dependencies,skills}'='[]' AND v.package#>'{manifest,dependencies,policies}'='[]'
 AND v.package#>'{manifest,tool_requirements,required}'='[]' AND v.package#>>'{manifest,activation,mode}'<>'mandatory'
 UNION ALL
 SELECT n.id,encode(sha256(convert_to(n.content,'UTF8')),'hex'),n.name,CASE WHEN t.skill IS NULL THEN 'custom' ELSE 'trained' END
 FROM public.agent_skills n LEFT JOIN torchling_governance.personal_skill_training t ON t.skill=n.id
 WHERE n.source='user' AND n."userId"=u AND n."spaceId"=s AND n."organizationId" IS NULL AND length(n.content) BETWEEN 1 AND 100000
 AND (t.skill IS NULL OR (t.org=o AND t.uid=u AND t.space=s))
 AND NOT EXISTS(SELECT FROM torchling_governance.skill_center_installs i WHERE i.native_id=n.id)
$catalog$;
CREATE OR REPLACE FUNCTION torchling_governance.position_references(o text,u text,s text,k text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $refs$
 WITH latest AS (
  SELECT DISTINCT ON(draft_id) draft_id,revision,definition FROM torchling_governance.workflow_draft_revisions
  WHERE org=o AND owner_id=u AND (space_id=s OR (space_id IS NULL AND EXISTS(
    SELECT FROM torchling_governance.personal_workspaces h WHERE h.org=o AND h.uid=u AND h.space=s)))
  ORDER BY draft_id,revision DESC
 ), revisions AS (
  SELECT * FROM latest UNION SELECT draft_id,revision,definition FROM torchling_governance.workflow_releases
  WHERE org=o AND owner_id=u AND space_id=s
 )
 SELECT jsonb_build_object('inUseBots',coalesce((SELECT jsonb_agg(b.name ORDER BY b.id)
 FROM torchling_governance.private_bot_positions bp JOIN public.bots b ON b.id=bp.bot
 WHERE bp.owner_id=u AND bp.space_id=s AND k=ANY(bp.roles)),'[]'),
 'openWorks',coalesce((SELECT jsonb_agg(w.title ORDER BY w.id) FROM torchling_governance.work_orders w
 WHERE w.org=o AND w.space_id=s AND w.creator_id=u AND w.state<>'approved' AND (
 EXISTS(SELECT FROM torchling_governance.task_role_bindings t WHERE t.org=w.org AND t.space=w.space_id
 AND t.uid=w.creator_id AND t.bot=w.lead_bot_id AND t.role_key=k AND t.task=w.id::text)
 OR EXISTS(SELECT FROM torchling_governance.private_position_records pr WHERE pr.bot=w.lead_bot_id AND pr.role_id=k
 AND w.created_at BETWEEN coalesce(pr.created_at,'-infinity') AND CASE WHEN pr.active THEN 'infinity' ELSE pr.updated_at END))),'[]'),
 'workflows',coalesce((SELECT jsonb_agg(coalesce(definition->>'name',draft_id::text)||' · V'||revision ORDER BY draft_id,revision)
 FROM revisions WHERE jsonb_path_exists(definition,'$.**.assignmentRoleId ? (@ == $key || @ == $short)',jsonb_build_object('key',k,'short',substr(k,10)))
 OR jsonb_path_exists(definition,'$.**.roleKey ? (@ == $key)',jsonb_build_object('key',k))),'[]'))
$refs$;
REVOKE ALL ON FUNCTION torchling_governance.position_catalog(text,text,text),torchling_governance.position_references(text,text,text,text) FROM PUBLIC,rakazo_app;
CREATE OR REPLACE FUNCTION torchling_governance.position_workflow(o text,u text,s text,ref jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $wf$
 SELECT jsonb_build_object('id',r.draft_id,'revision',r.revision,'name',r.definition->>'name')
 FROM torchling_governance.workflow_releases r WHERE r.org=o AND r.owner_id=u AND r.space_id=s
 AND r.draft_id::text=ref->>'id' AND r.revision::text=ref->>'revision'
 AND length(btrim(r.definition->>'name')) BETWEEN 1 AND 180
 AND (public.app_rls_bypass() OR (current_setting('app.user_id',true)=u AND current_setting('app.space_id',true)=s))
 AND EXISTS(SELECT FROM public.member m JOIN public."user" p ON p.id=m."userId" AND p."deactivatedAt" IS NULL
 WHERE m."organizationId"=o AND m."userId"=u)
$wf$;
REVOKE ALL ON FUNCTION torchling_governance.position_workflow(text,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.position_workflow(text,text,text,jsonb) TO rakazo_app;

-- Only the current coordinator may resolve an entry. No release body or execution authority.
CREATE OR REPLACE FUNCTION torchling_governance.position_flow_entry(o text,u text,s text,b text,label text,rev int,draft text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $entry$
 SELECT jsonb_build_object('active',EXISTS(SELECT FROM torchling_governance.current_private_coordinators c
 WHERE c.org=o AND c.owner_id=u AND c.space_id=s AND c.bot=b),
 'matches',coalesce((SELECT jsonb_agg(q.revision) FROM (
 SELECT revision FROM torchling_governance.workflow_releases r
 WHERE r.org=o AND r.owner_id=u AND r.space_id=s AND r.definition->>'name'=label
 AND (rev IS NULL OR r.revision=rev) AND (draft IS NULL OR r.draft_id::text=draft) LIMIT 2) q),'[]'))
 FROM torchling_governance.private_skill_workspaces h
 WHERE h.org=o AND h.uid=u AND h.space=s AND h.main_bot=b AND session_user='rakazo_app'
 AND (public.app_rls_bypass() OR (current_setting('app.user_id',true)=u AND current_setting('app.space_id',true)=s))
 AND torchling_governance.bot_access_workspace(o,u,b,s) IS NOT NULL
$entry$;
REVOKE ALL ON FUNCTION torchling_governance.position_flow_entry(text,text,text,text,text,int,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.position_flow_entry(text,text,text,text,text,int,text) TO rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.personal_command(sid text,cmd jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a record; p torchling_governance.personal_positions%ROWTYPE; act text:=cmd->>'action'; k text; refs jsonb;
 model text; botid text:=cmd->>'assignBotId'; assigned text[]; rev int; links jsonb; wf jsonb;
BEGIN
 SELECT * INTO a FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR session_user<>'rakazo_app' OR EXISTS(SELECT FROM torchling_governance.ai_organizations team WHERE team.org=a.org_id AND team.space_id=a.scope_id) OR NOT EXISTS(SELECT FROM torchling_governance.private_skill_workspaces h
   WHERE h.org=a.org_id AND h.uid=a.user_id AND h.space=a.scope_id) THEN RETURN NULL; END IF;
 IF act='list' THEN
  RETURN jsonb_build_object('positions',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,
   'duties',x.duties,'rolePrompt',x.role_prompt,'defaultModelConnection',x.default_model_connection,
   'modelAvailable',x.default_model_connection IS NULL OR EXISTS(SELECT FROM torchling_governance.platform_reply_models m
    WHERE m."organizationId"=x.org AND m.id=x.default_model_connection),
   'workflowRef',x.workflow_ref,'references',torchling_governance.position_references(x.org,x.owner_id,x.space_id,'personal/'||x.id),
   'skillRefs',x.skill_refs,'revision',x.revision,'status',x.status,'bots',coalesce((SELECT jsonb_agg(b.name ORDER BY b.id)
    FROM torchling_governance.private_bot_positions bp JOIN public.bots b ON b.id=bp.bot
    WHERE bp.owner_id=x.owner_id AND bp.space_id=x.space_id AND 'personal/'||x.id::text=ANY(bp.roles)),'[]')) ORDER BY x.name)
   FROM torchling_governance.personal_positions x WHERE x.org=a.org_id AND x.space_id=a.scope_id AND x.owner_id=a.user_id AND x.status<>'archived'),'[]'),
   'models',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',"modelId") ORDER BY position)
     FROM torchling_governance.platform_reply_models WHERE "organizationId"=a.org_id),'[]'),
   'workflows',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.draft_id,'revision',r.revision,'name',r.definition->>'name') ORDER BY r.published_at DESC)
   FROM torchling_governance.workflow_releases r WHERE r.org=a.org_id AND r.owner_id=a.user_id AND r.space_id=a.scope_id
   AND length(btrim(r.definition->>'name')) BETWEEN 1 AND 180),'[]'),
   'catalog',coalesce((SELECT jsonb_agg(jsonb_build_object('skill',v.skill,'version',v.version,'name',v.name,'sourceKind',v.source) ORDER BY v.skill)
    FROM torchling_governance.position_catalog(a.org_id,a.user_id,a.scope_id) v),'[]'));
 END IF;
 IF act IS NULL OR act NOT IN ('create','update','pause','resume','archive') THEN RETURN NULL; END IF;
 IF act<>'create' THEN
   SELECT * INTO p FROM torchling_governance.personal_positions WHERE org=a.org_id AND owner_id=a.user_id
    AND space_id=a.scope_id AND id=(cmd->>'id')::uuid AND status<>'archived' FOR UPDATE;
   IF NOT FOUND THEN RETURN NULL; END IF;
   IF p.revision IS DISTINCT FROM (cmd->>'expectedRevision')::int OR (act='pause' AND p.status<>'active')
     OR (act='resume' AND p.status<>'paused') THEN RETURN '{"code":"VERSION_CONFLICT"}'; END IF;
   k:='personal/'||p.id;
 END IF;
 IF act='archive' THEN
   LOCK TABLE torchling_governance.workflow_draft_revisions,torchling_governance.workflow_releases,
    torchling_governance.task_role_bindings,torchling_governance.work_orders IN SHARE MODE;
   links:=torchling_governance.position_references(a.org_id,a.user_id,a.scope_id,k);
   IF EXISTS(SELECT FROM jsonb_each(links) t WHERE jsonb_array_length(t.value)>0)
    THEN RETURN links||'{"code":"POSITION_IN_USE"}'; END IF;
 END IF;
 IF act IN ('create','update','resume') THEN
   model:=CASE WHEN act='resume' THEN p.default_model_connection ELSE cmd->>'defaultModelConnection' END;
   refs:=CASE WHEN act='resume' THEN p.skill_refs ELSE coalesce(cmd->'skillRefs','[]') END;
   wf:=CASE WHEN act='resume' THEN p.workflow_ref ELSE nullif(cmd->'workflowRef','null'::jsonb) END;
   IF wf IS NOT NULL AND torchling_governance.position_workflow(a.org_id,a.user_id,a.scope_id,wf) IS NULL
    THEN RETURN '{"code":"INVALID_WORKFLOW"}'; END IF;
   IF model IS NOT NULL AND NOT EXISTS(SELECT FROM torchling_governance.platform_reply_models m
      WHERE m."organizationId"=a.org_id AND m.id=model) THEN RETURN '{"code":"INVALID_MODEL"}'; END IF;
   IF jsonb_array_length(refs)>50 OR jsonb_array_length(refs)<>(SELECT count(DISTINCT x->>'skill') FROM jsonb_array_elements(refs) x)
     OR EXISTS(SELECT FROM jsonb_array_elements(refs) x WHERE NOT EXISTS(SELECT FROM torchling_governance.position_catalog(a.org_id,a.user_id,a.scope_id) v
     WHERE v.skill=x->>'skill' AND v.version=x->>'version' AND v.source=coalesce(x->>'sourceKind','official'))
     OR CASE WHEN jsonb_typeof(coalesce(x->'paramOverrides','{}'))<>'object' THEN true ELSE
       (SELECT count(*)>16 OR coalesce(bool_or(key !~ '^[a-zA-Z][a-zA-Z0-9_]{0,39}$' OR key IN ('constructor','prototype')
        OR jsonb_typeof(value) NOT IN ('boolean','number','string') OR length(value#>>'{}')>200),false)
        FROM jsonb_each(coalesce(x->'paramOverrides','{}'))) END)
     THEN RETURN '{"code":"INVALID_SKILL"}'; END IF;
 END IF;
 IF act='create' THEN
   INSERT INTO torchling_governance.personal_positions(org,owner_id,space_id,name,duties,role_prompt,default_model_connection,skill_refs,workflow_ref)
    VALUES(a.org_id,a.user_id,a.scope_id,btrim(cmd->>'name'),cmd->>'duties',coalesce(cmd->>'rolePrompt',''),model,refs,wf)
    RETURNING * INTO p;
   IF botid IS NOT NULL THEN
     PERFORM FROM public.bots WHERE id=botid AND "userId"=a.user_id AND "spaceId"=a.scope_id AND "archivedAt" IS NULL FOR UPDATE;
     IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
     SELECT roles,revision INTO assigned,rev FROM torchling_governance.private_bot_positions WHERE bot=botid FOR UPDATE;
     IF assigned IS NULL THEN SELECT array_agg(id) INTO assigned FROM torchling_governance.private_roles_for(a.org_id,a.user_id,a.scope_id,botid); END IF;
     IF torchling_governance.gov_save_roles(sid,botid,array_append(assigned,'personal/'||p.id),coalesce(rev,0))
        IS DISTINCT FROM coalesce(rev,0)+1 THEN RAISE insufficient_privilege; END IF;
   END IF;
 ELSIF act='update' THEN
   UPDATE torchling_governance.personal_positions SET name=btrim(cmd->>'name'),duties=cmd->>'duties',role_prompt=coalesce(cmd->>'rolePrompt',''),
    default_model_connection=model,skill_refs=refs,workflow_ref=wf,revision=revision+1,updated_at=clock_timestamp() WHERE id=p.id RETURNING * INTO p;
 ELSE
   UPDATE torchling_governance.personal_positions SET status=CASE act WHEN 'pause' THEN 'paused' WHEN 'resume' THEN 'active' ELSE 'archived' END,
    revision=revision+1,updated_at=clock_timestamp() WHERE id=p.id RETURNING * INTO p;
 END IF;
 INSERT INTO torchling_governance.personal_position_history VALUES(p.id,p.revision,to_jsonb(p));
 RETURN jsonb_build_object('id',p.id,'status',p.status,'revision',p.revision);
END $$;
REVOKE ALL ON FUNCTION torchling_governance.personal_command(text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.personal_command(text,jsonb) TO rakazo_app;
DROP POLICY IF EXISTS lock_personal_position ON torchling_governance.personal_positions;
CREATE POLICY lock_personal_position ON torchling_governance.personal_positions FOR UPDATE TO torchling_workspace_reader
 USING(owner_id=current_setting('app.user_id',true) AND space_id=current_setting('app.space_id',true)) WITH CHECK(false);
GRANT UPDATE(id) ON torchling_governance.personal_positions TO torchling_workspace_reader;
CREATE OR REPLACE FUNCTION torchling_governance.gov_save_roles(sid text,wanted text,chosen text[],expected integer)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a record; saved integer;
BEGIN
 SELECT * INTO a FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM FROM public.bots WHERE id=wanted AND "spaceId"=a.scope_id AND "userId"=a.user_id FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM FROM torchling_governance.personal_positions p WHERE p.org=a.org_id AND p.owner_id=a.user_id AND p.space_id=a.scope_id
   AND 'personal/'||p.id::text=ANY(chosen) ORDER BY p.id FOR SHARE;
 IF EXISTS (SELECT FROM torchling_governance.ai_organizations team WHERE team.org=a.org_id AND team.space_id=a.scope_id) OR NOT torchling_governance.workspace_private_bot(a.org_id,a.user_id,a.scope_id,wanted)
   OR EXISTS(SELECT FROM torchling_governance.representative_posts WHERE bot=wanted)
   OR expected IS NULL OR expected NOT BETWEEN 0 AND 2147483646
   OR chosen IS NULL OR cardinality(chosen)>100 OR array_ndims(chosen)>1
   OR cardinality(chosen)<>(SELECT count(DISTINCT k) FROM unnest(chosen) k)
   OR EXISTS(SELECT FROM unnest(chosen) k WHERE k !~ '^ROLE-0(0[1-8]|1[1-5])$'
       AND NOT EXISTS(SELECT FROM torchling_governance.personal_positions p WHERE p.org=a.org_id AND p.owner_id=a.user_id
         AND p.space_id=a.scope_id AND p.status='active' AND 'personal/'||p.id::text=k)
       AND NOT EXISTS(SELECT FROM torchling_governance.bot_role_proposals p
         WHERE p.id::text=k AND p.org=a.org_id AND p.status='published'))
 THEN RETURN NULL; END IF;
 IF expected=0 THEN
   INSERT INTO torchling_governance.private_bot_positions(bot,owner_id,space_id,roles,revision)
    VALUES(wanted,a.user_id,a.scope_id,chosen,1) ON CONFLICT(bot) DO NOTHING RETURNING revision INTO saved;
 ELSE
   UPDATE torchling_governance.private_bot_positions SET roles=chosen,revision=expected+1
    WHERE bot=wanted AND owner_id=a.user_id AND space_id=a.scope_id AND revision=expected
    RETURNING revision INTO saved;
 END IF;
 RETURN coalesce(saved,0);
END
$$;

CREATE OR REPLACE FUNCTION torchling_governance.skill_center_bot_roles(orgid text,uid text,spaceid text,botid text)
RETURNS TABLE(id text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
 WITH visible AS (
 SELECT b.id FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId"
 JOIN public."user" u ON u.id=uid AND u."deactivatedAt" IS NULL

 WHERE (public.app_rls_bypass() OR ($2=current_setting('app.user_id',true) AND $3=current_setting('app.space_id',true))) AND torchling_governance.bot_access_workspace(orgid,uid,b.id,s.id) IS NOT NULL AND b.id=botid AND s.id=spaceid AND s."organizationId"=orgid AND b."archivedAt" IS NULL AND s."pausedAt" IS NULL
 )
 SELECT CASE WHEN r.id='ROLE-001' THEN 'personal-main' WHEN r.id LIKE 'personal/%' THEN r.id ELSE 'private/'||r.id END FROM torchling_governance.private_roles_for(orgid,uid,spaceid,botid) r JOIN visible ON true WHERE r.id NOT LIKE 'personal/%' OR EXISTS(SELECT FROM torchling_governance.personal_positions x WHERE x.org=orgid AND x.owner_id=$2 AND x.space_id=$3 AND x.status='active' AND 'personal/'||x.id::text=r.id)
 UNION ALL
 SELECT 'position/'||v.id::text FROM visible b JOIN torchling_governance.principals p ON p.bot_id=b.id
 JOIN torchling_governance.rakazo_organization_binding o ON o.organization_id=p.organization_id AND o.platform_organization_id=orgid
 JOIN torchling_governance.public_roster r ON r.principal_id=p.principal_id
 JOIN torchling_governance.position_versions v ON v.id=r.position_id
 WHERE p.kind='public_ai' AND p.platform='rakazo' AND p.status='active'
$body$;

CREATE OR REPLACE FUNCTION torchling_governance.skill_center_role_catalog(orgid text)
RETURNS TABLE(id text,name text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT * FROM (
 SELECT 'personal/'||x.id::text,x.name FROM torchling_governance.personal_positions x WHERE x.org=orgid
  AND x.status='active' AND x.owner_id=current_setting('app.user_id',true) AND x.space_id=current_setting('app.space_id',true)
 UNION ALL
 SELECT * FROM (VALUES ('personal-main','私人主助手'),
    ('private/ROLE-002','项目经理 / 项目协调员'),
    ('private/ROLE-003','研究分析师'),
    ('private/ROLE-004','产品经理'),
    ('private/ROLE-005','软件开发工程师'),
    ('private/ROLE-006','UIUX 设计师'),
    ('private/ROLE-007','测试工程师 / 质量验证员'),
    ('private/ROLE-008','文档与内容专员'),
    ('private/ROLE-011','进化官'),
    ('private/ROLE-012','进化评测官'),
    ('private/ROLE-013','进化工程师'),
    ('private/ROLE-014','进化研究员'),
    ('private/ROLE-015','OpenHands 执行控制员')) AS builtin_role(id,name)
 UNION ALL
 SELECT 'private/'||p.id::text,p.name FROM torchling_governance.bot_role_proposals p WHERE p.org=orgid AND p.status='published'
 UNION ALL
 SELECT 'position/'||v.id::text,v.name||' · 第 '||v.revision::text||' 版'
 FROM torchling_governance.position_versions v JOIN torchling_governance.principals p ON p.principal_id=v.owner_id
 JOIN torchling_governance.rakazo_organization_binding o ON o.organization_id=p.organization_id
 WHERE o.platform_organization_id=orgid
 ) all_roles WHERE public.app_rls_bypass() OR EXISTS(SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId"
 WHERE m."organizationId"=orgid AND u.id=current_setting('app.user_id',true) AND u."deactivatedAt" IS NULL)
$$;

REVOKE ALL ON FUNCTION torchling_governance.skill_center_bot_roles(text,text,text,text),torchling_governance.skill_center_role_catalog(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.skill_center_bot_roles(text,text,text,text),torchling_governance.skill_center_role_catalog(text) TO rakazo_app;
-- Narrow projection for runtime, never grant the app access to position_versions or principals.
CREATE OR REPLACE FUNCTION torchling_governance.execution_role_details(o text,u text,s text,b text)
RETURNS TABLE(key text,name text,duties text,boundaries text,output text,criteria text)
LANGUAGE sql SECURITY DEFINER STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT r.id,c.name,coalesce(v.responsibilities,p.duties,person.duties),coalesce(v.exclusions,p.definition->>'boundaries'),
 coalesce(array_to_string(v.deliverables,chr(10)),p.definition->>'deliverables') AS output,p.definition->>'quality'
 FROM torchling_governance.skill_center_bot_roles(o,u,s,b) r JOIN torchling_governance.skill_center_role_catalog(o) c ON c.id=r.id
 LEFT JOIN torchling_governance.personal_positions person ON person.org=o AND person.owner_id=u AND person.space_id=s AND person.status='active' AND 'personal/'||person.id::text=r.id
 LEFT JOIN torchling_governance.position_versions v ON 'position/'||v.id::text=r.id
 LEFT JOIN torchling_governance.bot_role_proposals p ON p.org=o AND p.status='published' AND 'private/'||p.id::text=r.id
 ORDER BY r.id
$$;
REVOKE ALL ON FUNCTION torchling_governance.execution_role_details(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.execution_role_details(text,text,text,text) TO rakazo_app;
-- Required columns on the existing deployment projections, no write authority.
GRANT SELECT(org,membership) ON torchling_governance.platform_reply_source TO rakazo_app;
GRANT SELECT(org,version,content,revision) ON torchling_governance.enterprise_standard_versions TO rakazo_app;
GRANT SELECT(org,uid,space,initiator,thread,return_run) ON torchling_governance.task_delegations TO rakazo_app;
GRANT SELECT(revision,charter) ON torchling_governance.ai_organizations TO rakazo_app;
-- Runtime access required by role resolution and model selection.
GRANT SELECT,INSERT(org,uid,space,bot,task,role_key,role_name),UPDATE(skill_manifest) ON torchling_governance.task_role_bindings TO rakazo_app;
GRANT SELECT,INSERT(org,role_key,skill,version,uid,bot,run,task,event,reason) ON torchling_governance.skill_center_role_events TO rakazo_app;
GRANT SELECT ON torchling_governance.private_skill_workspaces,torchling_governance.personal_skill_training,
 torchling_governance.platform_reply_models,torchling_governance.chat_reply_choice TO rakazo_app;
GRANT USAGE ON SEQUENCE torchling_governance.skill_center_role_events_seq_seq TO rakazo_app;
COMMIT;
