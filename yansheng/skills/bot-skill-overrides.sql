-- Install after personal-custom-positions.sql. No runtime writes outside guarded procedures.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE TABLE IF NOT EXISTS torchling_governance.bot_skill_bindings(
 org text NOT NULL,space_id text NOT NULL,user_id text NOT NULL,bot_id text NOT NULL REFERENCES public.bots ON DELETE CASCADE,
 skill text NOT NULL,version text NOT NULL,source_kind text NOT NULL CHECK(source_kind IN ('official','custom','trained')),
 bind_kind text NOT NULL CHECK(bind_kind IN ('direct','role_override')),state text NOT NULL CHECK(state IN ('enabled','paused','unbound')),
 param_overrides jsonb NOT NULL DEFAULT '{}',revision integer NOT NULL CHECK(revision>0),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(org,space_id,bot_id,skill));
CREATE TABLE IF NOT EXISTS torchling_governance.bot_skill_events(
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,org text NOT NULL,space_id text NOT NULL,bot_id text NOT NULL,skill text NOT NULL,
 version text NOT NULL,action text NOT NULL CHECK(action IN ('mount','pause','resume','unbind','update_params','read','blocked')),
 actor_id text NOT NULL,reason text NOT NULL DEFAULT '',revision integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE torchling_governance.bot_skill_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.bot_skill_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.bot_skill_bindings,torchling_governance.bot_skill_events FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER immutable_bot_skill_history BEFORE UPDATE OR DELETE OR TRUNCATE ON torchling_governance.bot_skill_events
 FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.reject_event_change();

-- Resolve the current storage Space and live audience even for a worker. Native text
-- stays with its private owner. Never import the native file map as trusted tool access.
CREATE OR REPLACE FUNCTION torchling_governance.bot_skill_rows(o text,u text,s text,b text)
RETURNS TABLE(role_key text,role_name text,skill text,version text,mode text,active boolean,item jsonb,
 source_kind text,state text,revision int,params jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH allowed AS (
 SELECT x.id,x."userId" AS owner FROM public.bots x JOIN public.member m ON m."organizationId"=o AND m."userId"=u
 WHERE x.id=b AND x."spaceId"=s AND x."archivedAt" IS NULL AND session_user='rakazo_app'
 AND (public.app_rls_bypass() OR (u=current_setting('app.user_id',true) AND (s=current_setting('app.space_id',true) OR EXISTS(
 SELECT FROM torchling_governance.public_bot_catalog origin WHERE origin.org=o AND origin.bot=b AND origin.space=s
 AND origin.catalog=current_setting('app.space_id',true)))
 AND current_setting('app.rls_bypass',true)='off'))
 AND torchling_governance.bot_access_workspace(o,u,b,s) IS NOT NULL
 ), roles AS (
 SELECT r.id,c.name FROM allowed CROSS JOIN torchling_governance.skill_center_bot_roles(o,u,s,b) r
 JOIN torchling_governance.skill_center_role_catalog(o) c ON c.id=r.id
 ), inherited AS (
 SELECT r.id,r.name,k.skill,k.version,k.mode,'official'::text AS src,'{}'::jsonb AS params,0 AS revision FROM roles r JOIN torchling_governance.skill_center_role_bindings k ON k.org=o AND k.role_key=r.id
 UNION ALL SELECT r.id,r.name,j->>'skill',j->>'version','recommended',coalesce(j->>'sourceKind','official'),coalesce(j->'paramOverrides','{}'),p.revision FROM roles r
 JOIN torchling_governance.personal_positions p ON p.org=o AND p.owner_id=u AND p.space_id=s AND p.status='active' AND r.id='personal/'||p.id::text
 CROSS JOIN LATERAL jsonb_array_elements(p.skill_refs) j
 ), overrides AS (
 SELECT x.* FROM allowed a JOIN torchling_governance.bot_skill_bindings x ON x.bot_id=a.id AND x.space_id=s AND x.org=o
 )
 SELECT i.id,i.name,i.skill,i.version,i.mode,a.version IS NOT NULL,v.package,'official',
 CASE WHEN i.mode='required' THEN 'enabled' ELSE coalesce(x.state,'enabled') END,coalesce(x.revision,i.revision),i.params||coalesce(x.param_overrides,'{}'::jsonb)
 FROM inherited i JOIN torchling_governance.skill_center_versions v ON v.org=o AND v.skill=i.skill AND v.version=i.version
 LEFT JOIN torchling_governance.skill_center_active a ON a.org=o AND a.skill=i.skill AND a.version=i.version
 LEFT JOIN overrides x ON x.skill=i.skill AND x.state<>'unbound' AND x.source_kind=i.src AND x.version=i.version
 WHERE i.src='official'
 UNION ALL
 SELECT i.id,i.name,i.skill,i.version,i.mode,c.skill IS NOT NULL,
 jsonb_build_object('id',i.skill,'name',n.name,'description',n.description,'slug','native-'||left(encode(sha256(convert_to(i.skill,'UTF8')),'hex'),40),
 'version',i.version,'digest',i.version,'files',jsonb_build_object('SKILL.md',CASE WHEN c.skill IS NOT NULL THEN n.content END),'findings','[]'::jsonb,
 'manifest','{"activation":{"mode":"manual","triggers":[]},"dependencies":{"skills":[],"policies":[]},"tool_requirements":{"required":[]}}'::jsonb),
 i.src,coalesce(x.state,'enabled'),coalesce(x.revision,i.revision),i.params||coalesce(x.param_overrides,'{}'::jsonb)
 FROM inherited i JOIN allowed z ON z.owner=u
 LEFT JOIN torchling_governance.position_catalog(o,u,s) c ON c.skill=i.skill AND c.version=i.version AND c.source=i.src
 LEFT JOIN public.agent_skills n ON n.id=c.skill AND n."userId"=u AND n."spaceId"=s
 LEFT JOIN overrides x ON x.skill=i.skill AND x.state<>'unbound' AND x.user_id=u AND x.source_kind=i.src AND x.version=i.version
 WHERE i.src IN ('custom','trained')
 UNION ALL
 SELECT 'direct/'||b,'单 Bot 挂载',x.skill,x.version,'recommended',a.version IS NOT NULL,v.package,x.source_kind,x.state,x.revision,x.param_overrides
 FROM overrides x JOIN torchling_governance.skill_center_versions v ON v.org=o AND v.skill=x.skill AND v.version=x.version
 LEFT JOIN torchling_governance.skill_center_active a ON a.org=o AND a.skill=x.skill AND a.version=x.version
 WHERE x.bind_kind='direct' AND x.source_kind='official' AND x.state<>'unbound'
 UNION ALL
 SELECT 'direct/'||b,'单 Bot 挂载',x.skill,x.version,'recommended',x.version=encode(sha256(convert_to(n.content,'UTF8')),'hex'),
 jsonb_build_object('id',n.id,'name',n.name,'description',n.description,'slug','native-'||left(encode(sha256(convert_to(n.id,'UTF8')),'hex'),40),
 'version',x.version,'digest',x.version,'files',jsonb_build_object('SKILL.md',n.content),'findings','[]'::jsonb,
 'manifest','{"activation":{"mode":"manual","triggers":[]},"dependencies":{"skills":[],"policies":[]},"tool_requirements":{"required":[]}}'::jsonb),
 x.source_kind,x.state,x.revision,x.param_overrides
 FROM overrides x JOIN public.agent_skills n ON n.id=x.skill AND n.source='user' AND n."spaceId"=s
 JOIN allowed z ON z.id=b AND z.owner=u AND x.user_id=u AND n."userId"=u AND n."organizationId" IS NULL
 WHERE x.source_kind IN ('custom','trained') AND x.bind_kind='direct' AND x.state<>'unbound'
 AND EXISTS(SELECT FROM torchling_governance.position_catalog(o,u,s) c WHERE c.skill=x.skill AND c.source=x.source_kind)
 AND NOT EXISTS(SELECT FROM torchling_governance.skill_center_installs i WHERE i.native_id=n.id)
$$;

CREATE OR REPLACE FUNCTION torchling_governance.bot_skill_command(sid text,b text,cmd jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE h record; o text; s text; u text; owner_id text; public_post boolean; manager boolean; rev int; items jsonb; catalog jsonb;
 prev record; act text:=cmd->>'action'; k text:=cmd->>'skill'; ver text:=cmd->>'version'; src text:=cmd->>'sourceKind'; row_kind text; next_state text;
BEGIN
 SELECT * INTO h FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR session_user<>'rakazo_app' THEN RETURN NULL; END IF;
 o:=h.org_id; u:=h.user_id; s:=h.scope_id;
 -- Dedicated public Bots live in a resource Space. Only resolve the
 -- catalog linked to the employee's current Space, without changing GUCs.
 SELECT coalesce((SELECT cat.space FROM torchling_governance.public_bot_catalog cat
   WHERE cat.org=o AND cat.catalog=h.scope_id AND cat.bot=b),h.scope_id) INTO s;
 PERFORM FROM torchling_governance.representative_posts rp WHERE rp.bot=b FOR SHARE;
 SELECT x."userId",p.bot IS NOT NULL,(h.admin OR w.applicant=u) INTO owner_id,public_post,manager FROM public.bots x
 LEFT JOIN torchling_governance.representative_posts p ON p.bot=b
 LEFT JOIN torchling_governance.workspace_requests w ON w.org=o AND w.id=p.request AND w.state='approved' AND w.result_id=b
 WHERE x.id=b AND x."spaceId"=s AND x."archivedAt" IS NULL AND x."parentBotId" IS NULL
 AND torchling_governance.bot_access_workspace(o,u,b,s) IS NOT NULL FOR UPDATE OF x;
 IF NOT FOUND OR (public_post AND manager IS NOT TRUE) OR (NOT public_post AND
   (owner_id<>u OR NOT torchling_governance.workspace_private_bot(o,u,s,b))) THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(o,s,b)::text,0));
 SELECT coalesce(max(revision),0) INTO rev FROM torchling_governance.bot_skill_bindings WHERE org=o AND space_id=s AND bot_id=b;
 SELECT coalesce(jsonb_agg(jsonb_build_object('skill',r.skill,'version',r.version,'sourceKind',r.source_kind,
 'name',r.item->>'name','role',r.role_name,'kind',CASE WHEN r.mode='required' THEN 'role_required'
 WHEN r.role_key='direct/'||b THEN 'direct' ELSE 'role_optional' END,'state',r.state,'active',r.active,
 'canToggle',NOT r.necessary,'lockReason',CASE WHEN r.necessary THEN '岗位必需技能不可单 Bot 停用' END,
 'paramOverrides',r.params,'botParams',coalesce((SELECT x.param_overrides FROM torchling_governance.bot_skill_bindings x WHERE x.org=o AND x.space_id=s AND x.bot_id=b AND x.skill=r.skill AND x.version=r.version AND x.source_kind=r.source_kind AND x.state<>'unbound'),'{}')) ORDER BY r.skill,r.role_key),'[]') INTO items FROM
 (SELECT t.*,bool_or(mode='required') OVER(PARTITION BY skill) necessary FROM torchling_governance.bot_skill_rows(o,u,s,b) t) r;
 IF act='list' OR act IN ('mount','resume','update_params') THEN
 SELECT coalesce(jsonb_agg(jsonb_build_object('skill',x.id,'version',x.version,'sourceKind',x.source,'name',x.name)
 ORDER BY x.name),'[]') INTO catalog FROM (
 SELECT v.skill id,v.version,'official' source,v.package->>'name' name FROM torchling_governance.skill_center_versions v
 JOIN torchling_governance.skill_center_active a USING(org,skill,version) WHERE v.org=o
 AND NOT EXISTS(SELECT FROM jsonb_array_elements(v.package->'findings') f WHERE f->>'level'='block')
 AND v.package#>'{manifest,dependencies,skills}'='[]' AND v.package#>'{manifest,dependencies,policies}'='[]'
 AND v.package#>'{manifest,tool_requirements,required}'='[]' AND v.package#>>'{manifest,activation,mode}'<>'mandatory'
 UNION ALL SELECT n.id,encode(sha256(convert_to(n.content,'UTF8')),'hex'),CASE WHEN t.skill IS NULL THEN 'custom' ELSE 'trained' END,n.name
 FROM public.agent_skills n LEFT JOIN torchling_governance.personal_skill_training t ON t.skill=n.id AND t.org=o AND t.uid=u AND t.space=s
 WHERE NOT public_post AND n."userId"=u AND n."spaceId"=s AND n."organizationId" IS NULL AND n.source='user'
 AND NOT EXISTS(SELECT FROM torchling_governance.skill_center_installs i WHERE i.native_id=n.id)) x
 WHERE act IN ('resume','update_params') OR NOT EXISTS(SELECT FROM jsonb_array_elements(items) j WHERE j->>'skill'=x.id);
 END IF;
 IF act='list' THEN RETURN jsonb_build_object('revision',rev,'items',items,'catalog',catalog,'affectedTasks',
 (SELECT count(*) FROM torchling_governance.task_role_bindings t WHERE t.org=o AND t.space=s AND t.bot=b AND t.uid=u)); END IF;
 IF rev IS DISTINCT FROM (cmd->>'expectedRevision')::int THEN RETURN '{"code":"VERSION_CONFLICT"}'; END IF;
 IF act IN ('mount','resume','update_params') AND NOT EXISTS(SELECT FROM jsonb_array_elements(catalog) j WHERE j->>'skill'=k
 AND j->>'version'=ver AND j->>'sourceKind'=src) THEN RETURN '{"code":"SKILL_UNAVAILABLE"}'; END IF;
 IF act IN ('pause','unbind') AND EXISTS(SELECT FROM jsonb_array_elements(items) j WHERE j->>'skill'=k AND j->>'kind'='role_required')
 THEN RETURN '{"code":"REQUIRED_BY_ROLE"}'; END IF;
 SELECT * INTO prev FROM torchling_governance.bot_skill_bindings WHERE org=o AND space_id=s AND bot_id=b AND skill=k FOR UPDATE;
 IF act IN ('mount','update_params') THEN
  IF jsonb_typeof(coalesce(cmd->'paramOverrides','{}'))<>'object' THEN RETURN '{"code":"INVALID_PARAMS"}'; END IF;
  IF (SELECT count(*)>16 OR coalesce(bool_or(key !~ '^[a-zA-Z][a-zA-Z0-9_]{0,39}$' OR key IN ('constructor','prototype')
     OR jsonb_typeof(value) NOT IN ('boolean','number','string') OR length(value#>>'{}')>200),false)
     FROM jsonb_each(coalesce(cmd->'paramOverrides','{}'))) THEN RETURN '{"code":"INVALID_PARAMS"}'; END IF;
 END IF;
 IF act='mount' THEN row_kind:='direct';
 ELSIF act='update_params' THEN
  IF NOT EXISTS(SELECT FROM jsonb_array_elements(items) j WHERE j->>'skill'=k AND j->>'version'=ver AND j->>'sourceKind'=src
   AND j->>'state'='enabled' AND j->>'active'='true')
   OR EXISTS(SELECT FROM jsonb_array_elements(items) j WHERE j->>'skill'=k AND j->>'kind'='role_required')
   THEN RETURN '{"code":"INVALID_TRANSITION"}'; END IF;
  row_kind:=CASE WHEN prev.bind_kind='direct' AND prev.state='enabled' AND prev.version=ver AND prev.source_kind=src THEN 'direct' ELSE 'role_override' END;
 ELSE
  row_kind:=coalesce(prev.bind_kind,'role_override');
  IF act IS NULL OR act NOT IN ('pause','resume','unbind') OR (act='unbind' AND row_kind<>'direct')
   OR NOT EXISTS(SELECT FROM jsonb_array_elements(items) j WHERE j->>'skill'=k AND j->>'version'=ver AND j->>'sourceKind'=src
    AND (act='unbind' OR (j->>'state'='paused')=(act='resume')))
   THEN RETURN '{"code":"INVALID_TRANSITION"}'; END IF;
 END IF;
 next_state:=CASE act WHEN 'unbind' THEN 'unbound' WHEN 'pause' THEN 'paused' ELSE 'enabled' END;
 IF src='official' AND next_state='enabled' AND NOT EXISTS(SELECT FROM torchling_governance.skill_center_active
  WHERE org=o AND skill=k AND version=ver FOR SHARE) THEN RETURN '{"code":"SKILL_UNAVAILABLE"}'; END IF;
 INSERT INTO torchling_governance.bot_skill_bindings(org,space_id,user_id,bot_id,skill,version,source_kind,bind_kind,state,param_overrides,revision)
 VALUES(o,s,u,b,k,ver,src,row_kind,next_state,CASE WHEN act IN ('mount','update_params') THEN coalesce(cmd->'paramOverrides','{}') ELSE coalesce(prev.param_overrides,'{}') END,rev+1)
 ON CONFLICT(org,space_id,bot_id,skill) DO UPDATE SET user_id=u,version=ver,source_kind=src,bind_kind=row_kind,state=next_state,
 param_overrides=excluded.param_overrides,revision=rev+1,updated_at=clock_timestamp();
 INSERT INTO torchling_governance.bot_skill_events(org,space_id,bot_id,skill,version,action,actor_id,reason,revision)
 VALUES(o,s,b,k,ver,act,u,coalesce(cmd->>'reason',''),rev+1);
 RETURN jsonb_build_object('revision',rev+1,'state',next_state);
END $$;
REVOKE ALL ON FUNCTION torchling_governance.bot_skill_rows(text,text,text,text),torchling_governance.bot_skill_command(text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.bot_skill_rows(text,text,text,text),torchling_governance.bot_skill_command(text,text,jsonb) TO rakazo_app;
COMMIT;
