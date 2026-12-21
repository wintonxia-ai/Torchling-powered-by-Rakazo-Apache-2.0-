BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='4s';
CREATE TABLE IF NOT EXISTS torchling_governance.cross_org_workflows(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org text NOT NULL REFERENCES public.organization ON DELETE CASCADE,
 name text NOT NULL, initiators jsonb NOT NULL, stages jsonb NOT NULL, edges jsonb NOT NULL,
 paused boolean NOT NULL DEFAULT false, revision int NOT NULL DEFAULT 1, creator text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(jsonb_array_length(stages) BETWEEN 2 AND 12 AND jsonb_array_length(edges)=jsonb_array_length(stages)-1)
);
CREATE TABLE IF NOT EXISTS torchling_governance.cross_org_grants(
 workflow uuid NOT NULL REFERENCES torchling_governance.cross_org_workflows ON DELETE CASCADE,
 edge int NOT NULL, source_owner text, target_owner text, revoked boolean NOT NULL DEFAULT false,
 PRIMARY KEY(workflow,edge)
);
CREATE TABLE IF NOT EXISTS torchling_governance.cross_org_runs(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workflow uuid NOT NULL REFERENCES torchling_governance.cross_org_workflows ON DELETE CASCADE,
 starter text NOT NULL, position int NOT NULL DEFAULT 0, payload jsonb NOT NULL,
 completed boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS cross_org_runs_active ON torchling_governance.cross_org_runs(workflow,position) WHERE NOT completed;
ALTER TABLE torchling_governance.cross_org_runs
 ADD COLUMN IF NOT EXISTS start_revision int,
 ADD COLUMN IF NOT EXISTS starter_user text,
 ADD COLUMN IF NOT EXISTS starter_team uuid,
 ADD COLUMN IF NOT EXISTS artifact_scope jsonb,
 ADD COLUMN IF NOT EXISTS artifact_revoked_at timestamptz;
ALTER TABLE torchling_governance.workflow_access_events ADD COLUMN IF NOT EXISTS trace jsonb;
CREATE INDEX IF NOT EXISTS workflow_run_events ON torchling_governance.workflow_access_events
 (org,resource,(trace->>'runId'),seq DESC);

-- Department records have no authoritative department manager field. Only enterprise administrators
-- may authorize that side. A department member may still initiate or perform an authorized handoff.
CREATE OR REPLACE FUNCTION torchling_governance.wf_directory(enterprise text)
RETURNS TABLE(k text,label text,principal text) LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT 'user/'||u.id,u.name,u.id FROM public.member m JOIN public."user" u ON u.id=m."userId"
 WHERE m."organizationId"=enterprise AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')
 UNION ALL
 SELECT 'dept/'||d.id,d.name,NULL FROM torchling_governance.org_departments d WHERE d.org=enterprise AND d.deleted_at IS NULL
 UNION ALL
 SELECT 'ai/'||a.id,a.name,a.owner_id FROM torchling_governance.ai_organizations a
 JOIN public.spaces s ON s.id=a.space_id AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 JOIN public.bots b ON b.id=a.leader AND b."spaceId"=s.id AND b."archivedAt" IS NULL
 JOIN public.member m ON m."organizationId"=enterprise AND m."userId"=a.owner_id
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 WHERE a.org=enterprise
$$;
CREATE OR REPLACE FUNCTION torchling_governance.wf_admin(enterprise text, uid text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId"
 WHERE m."organizationId"=enterprise AND m."userId"=uid AND m.role IN ('owner','admin') AND u."deactivatedAt" IS NULL)
$$;
CREATE OR REPLACE FUNCTION torchling_governance.wf_owns(enterprise text, uid text, party text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM torchling_governance.wf_directory(enterprise) d WHERE d.k=party AND
 ((d.k LIKE 'ai/%' AND d.principal=uid) OR torchling_governance.wf_admin(enterprise,uid)))
$$;
CREATE OR REPLACE FUNCTION torchling_governance.wf_may_review(enterprise text,uid text,party text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT CASE WHEN party LIKE 'user/%' THEN party='user/'||uid
 ELSE torchling_governance.wf_owns(enterprise,uid,party) END
$$;
CREATE OR REPLACE FUNCTION torchling_governance.wf_represents(enterprise text, uid text, party text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM torchling_governance.wf_directory(enterprise) d WHERE d.k=party AND
 (d.principal=uid OR EXISTS(SELECT FROM torchling_governance.org_member_departments m
 WHERE m.org=enterprise AND m.member_kind='human' AND m.member_id=uid AND 'dept/'||m.department_id=party)))
$$;
CREATE OR REPLACE FUNCTION torchling_governance.wf_may_start(enterprise text, uid text, rights jsonb, bot_team uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM jsonb_array_elements_text(rights) k WHERE CASE WHEN bot_team IS NOT NULL
 THEN k='ai/'||bot_team ELSE k NOT LIKE 'ai/%' AND torchling_governance.wf_represents(enterprise,uid,k) END)
$$;
CREATE OR REPLACE FUNCTION torchling_governance.wf_edges(f torchling_governance.cross_org_workflows, uid text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_agg(e.item||jsonb_build_object('state',CASE WHEN g.revoked THEN 'revoked'
   WHEN x.s AND x.t THEN 'authorized' ELSE 'pending' END,'sourceApproved',x.s,'targetApproved',x.t,
   'canSource',torchling_governance.wf_owns(f.org,uid,f.stages->g.edge->>'party'),
   'canTarget',torchling_governance.wf_owns(f.org,uid,f.stages->(g.edge+1)->>'party')) ORDER BY e.i)
 FROM jsonb_array_elements(f.edges) WITH ORDINALITY e(item,i)
 JOIN torchling_governance.cross_org_grants g ON g.workflow=f.id AND g.edge=e.i-1
 CROSS JOIN LATERAL (SELECT
 torchling_governance.wf_owns(f.org,g.source_owner,f.stages->g.edge->>'party') s,
 torchling_governance.wf_owns(f.org,g.target_owner,f.stages->(g.edge+1)->>'party') t) x
$$;
CREATE OR REPLACE FUNCTION torchling_governance.wf_ready(f torchling_governance.cross_org_workflows)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT NOT f.paused AND (SELECT count(*)=jsonb_array_length(f.edges) FROM torchling_governance.cross_org_grants g
 WHERE g.workflow=f.id AND NOT g.revoked AND torchling_governance.wf_owns(f.org,g.source_owner,f.stages->g.edge->>'party')
 AND torchling_governance.wf_owns(f.org,g.target_owner,f.stages->(g.edge+1)->>'party'))
$$;
-- An instance is the grant boundary. Never follow the family's latest version.
CREATE OR REPLACE FUNCTION torchling_governance.wf_artifact(enterprise text,owner_id text,artifact text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('id',ar.id,'version',ar.version,'hash',ar.hash,'owner',ar."userId",'spaceId',s.id)
 FROM public.artifacts ar JOIN public.spaces s ON s.id=ar."spaceId"
 JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."userId"=ar."userId"
 JOIN public.member m ON m."organizationId"=enterprise AND m."userId"=ar."userId"
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 WHERE ar.id=artifact AND ar."userId"=owner_id AND s."organizationId"=enterprise
 AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL AND ar."groupId" IS NULL AND ar."meetingSessionId" IS NULL
 AND ar."mimeType" NOT LIKE '%;profile=%' AND ar.hash ~ '^[a-f0-9]{64}$' AND ar.size BETWEEN 0 AND 10485760
$$;
CREATE OR REPLACE FUNCTION torchling_governance.wf_live_resource(f torchling_governance.cross_org_workflows,
 r torchling_governance.cross_org_runs)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT NOT (r.payload ? 'artifactId') OR (r.artifact_revoked_at IS NULL AND r.artifact_scope IS NOT NULL
 AND coalesce(r.artifact_scope=torchling_governance.wf_artifact(f.org,r.starter_user,r.payload->>'artifactId'),false))
$$;
CREATE OR REPLACE FUNCTION torchling_governance.wf_bound_start(f torchling_governance.cross_org_workflows,
 r torchling_governance.cross_org_runs)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT torchling_governance.wf_may_start(f.org,coalesce(r.starter_user,r.starter),f.initiators,r.starter_team)
 AND (r.starter_team IS NULL OR EXISTS(SELECT FROM torchling_governance.ai_organizations a
 JOIN torchling_governance.wf_directory(f.org) d ON d.k='ai/'||a.id
 WHERE a.id=r.starter_team AND a.leader=r.starter AND a.owner_id=r.starter_user))
$$;
CREATE OR REPLACE FUNCTION torchling_governance.wf_party(enterprise text,party text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('party',party,'spaceId',(SELECT space_id FROM torchling_governance.ai_organizations
 WHERE org=enterprise AND 'ai/'||id=party),'principal',(SELECT principal FROM torchling_governance.wf_directory(enterprise) WHERE k=party))
$$;
-- Correlate policy decisions, failed attempts and the exact payload boundary without storing document contents.
CREATE OR REPLACE FUNCTION torchling_governance.wf_event(f torchling_governance.cross_org_workflows,
 r torchling_governance.cross_org_runs,actor_id text,cmd jsonb,code int,note text,data jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE op text:=cmd->>'action'; p int:=coalesce((cmd->>'position')::int,(cmd->>'edge')::int,0);
 item jsonb:=coalesce(r.payload,cmd->'payload','{}'); metadata jsonb;
BEGIN
 metadata:=jsonb_build_object('runId',coalesce(r.id::text,cmd->>'runId'),'starter',r.starter,
 'startRevision',r.start_revision,'policyRevision',f.revision,'position',p,'actualPosition',r.position,
 'edge',CASE WHEN f.edges->p IS NOT NULL THEN p END,'stage',f.stages->p->>'name',
 'taskId',CASE WHEN r.id IS NOT NULL THEN 'cross/'||r.id||'/'||p END,
 'source',torchling_governance.wf_party(f.org,f.stages->p->>'party'),
 'target',torchling_governance.wf_party(f.org,f.stages->(p+1)->>'party'),
 'contract',f.edges->p,'initiators',f.initiators,'approver',CASE WHEN op='approve' AND code=200 THEN actor_id END,
 'signatures',(SELECT jsonb_build_object('source',g.source_owner,'target',g.target_owner,'revoked',g.revoked)
  FROM torchling_governance.cross_org_grants g WHERE g.workflow=f.id AND g.edge=p),
 'inputHash',encode(sha256(convert_to(item::text,'UTF8')),'hex'),
 'inputs',(SELECT jsonb_agg(k ORDER BY k) FROM jsonb_object_keys(item) k),
 'delivered',CASE WHEN code=200 AND data ? 'payload' THEN
   (SELECT jsonb_agg(k ORDER BY k) FROM jsonb_object_keys(data->'payload') k) END,
 'artifact',r.artifact_scope,'revokedAt',r.artifact_revoked_at,'status',code);
 INSERT INTO torchling_governance.workflow_access_events(org,actor,action,resource,allowed,detail,trace)
 VALUES(f.org,actor_id,op,f.id::text,code=200,note,metadata);
 RETURN data||jsonb_build_object('status',code,'message',note);
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.wf_center(enterprise text,uid text,bot_team uuid)
RETURNS jsonb LANGUAGE sql SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('status',200,'canDesign',priv.manager,
 'directory',coalesce((SELECT jsonb_agg(jsonb_build_object('id',d.k,'name',
  CASE WHEN d.k LIKE 'ai/%' AND d.principal<>uid THEN d.label||'（'||(SELECT u.name FROM public."user" u WHERE u.id=d.principal)||'）'
  ELSE d.label END,'mine',d.principal=uid)
 ORDER BY d.k) FROM torchling_governance.wf_directory(enterprise) d
 WHERE bot_team IS NULL AND (priv.manager OR d.principal=uid OR d.k NOT LIKE 'ai/%')),'[]'),
 'flows',coalesce((SELECT jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'paused',f.paused,
 'revision',f.revision,'ready',g.ready,'canStart',g.may_start,'initiators',f.initiators,
 'stages',(SELECT jsonb_agg(s.item||jsonb_build_object('label',d.label) ORDER BY s.i)
 FROM jsonb_array_elements(f.stages) WITH ORDINALITY s(item,i) LEFT JOIN torchling_governance.wf_directory(enterprise) d ON d.k=s.item->>'party'),
 'edges',torchling_governance.wf_edges(f,uid),
 'runs',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'position',r.position,'startRevision',r.start_revision,
 'resourceBlocked',NOT access.valid,'artifactVersion',CASE WHEN access.valid AND access.current_party AND r.payload ? 'artifactId'
 THEN r.artifact_scope->'version' END,'canRevokeArtifact',r.artifact_scope IS NOT NULL AND r.artifact_revoked_at IS NULL
 AND (priv.manager OR r.starter_user=uid),'payload',
 CASE WHEN access.current_party THEN CASE WHEN access.valid THEN r.payload ELSE r.payload-'artifactId' END
 ELSE (SELECT jsonb_object_agg(key,value) FROM jsonb_each(r.payload) WHERE key<>'artifactId'
 AND (key='title' OR (access.valid AND f.edges->r.position->'fields' ? key))) END,
 'canApprove',torchling_governance.wf_may_review(enterprise,uid,f.stages->(r.position+1)->>'party'),
 'canAdvance',priv.manager OR torchling_governance.wf_represents(enterprise,uid,f.stages->r.position->>'party'))
 ORDER BY r.created_at DESC) FROM torchling_governance.cross_org_runs r
 CROSS JOIN LATERAL (SELECT g.ready AND torchling_governance.wf_bound_start(f,r)
 AND torchling_governance.wf_live_resource(f,r) valid,
 priv.manager OR torchling_governance.wf_represents(enterprise,uid,f.stages->r.position->>'party') current_party) access
 WHERE r.workflow=f.id AND NOT r.completed
 AND bot_team IS NULL AND (access.current_party OR (r.starter_user=uid AND r.artifact_scope IS NOT NULL)
 OR (g.ready AND f.edges->r.position->>'review'='true' AND torchling_governance.wf_may_review(enterprise,uid,f.stages->(r.position+1)->>'party')))),'[]'),
 'audit',coalesce((SELECT jsonb_agg(ev) FROM (SELECT action,detail,allowed,created_at AS at,trace,seq,
   coalesce((SELECT u.name FROM public."user" u WHERE u.id=actor),
    (SELECT b.name FROM public.bots b WHERE b.id=actor),'原成员') AS author
   FROM torchling_governance.workflow_access_events
 WHERE org=enterprise AND resource=f.id::text AND bot_team IS NULL AND priv.manager ORDER BY seq DESC LIMIT 100) ev),'[]'))
 ORDER BY f.created_at DESC) FROM torchling_governance.cross_org_workflows f
 CROSS JOIN LATERAL (SELECT torchling_governance.wf_ready(f) ready,
 torchling_governance.wf_may_start(enterprise,uid,f.initiators,bot_team) may_start) g
 WHERE f.org=enterprise AND (g.may_start OR (bot_team IS NULL AND (priv.manager OR EXISTS(
 SELECT FROM torchling_governance.cross_org_runs own WHERE own.workflow=f.id AND own.starter_user=uid
 AND own.artifact_scope IS NOT NULL AND NOT own.completed) OR EXISTS(
 SELECT FROM jsonb_array_elements(f.stages) n WHERE torchling_governance.wf_represents(enterprise,uid,n->>'party')))))),'[]'))
 FROM (SELECT bot_team IS NULL AND torchling_governance.wf_admin(enterprise,uid) manager) priv
$$;

-- Caller identity is derived from an authenticated session or a fenced Pi context. No endpoint accepts an actor.
CREATE OR REPLACE FUNCTION torchling_governance.wf_cross(enterprise text,p_session text,cmd jsonb,ctx jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE uid text:=current_setting('app.user_id',true); op text:=cmd->>'action'; resource text:=cmd->>'flowId';
 manager boolean:=false; actor text; bot_team uuid; f torchling_governance.cross_org_workflows;
 r torchling_governance.cross_org_runs; rights jsonb:=cmd->'initiators'; edge_index int; contract jsonb;
 src boolean; dst boolean; payload jsonb; target text; stage_count int; idx int; party text;
 before_run torchling_governance.cross_org_runs; attachment jsonb; receipt jsonb;
BEGIN
 IF ctx IS NULL THEN
  IF torchling_governance.wf_role(enterprise,p_session) IS NULL THEN RETURN '{"status":403}'; END IF;
  actor:=uid; manager:=torchling_governance.wf_admin(enterprise,uid);
 ELSE
  bot_team:=torchling_governance.wf_pi_identity(ctx); uid:=ctx->>'userId'; actor:=ctx->>'botId';
  IF op NOT IN ('start','list') OR NOT EXISTS(SELECT FROM torchling_governance.ai_organizations
   WHERE id=bot_team AND leader=actor AND org=enterprise AND owner_id=uid FOR SHARE) THEN
   RETURN torchling_governance.wf_result(enterprise,actor,op,resource,403,'仅限获授权的组织主 Bot'); END IF;
 END IF;
 IF op='list' THEN RETURN torchling_governance.wf_center(enterprise,uid,bot_team); END IF;
 IF op IN ('create','initiators','pause','resume') AND NOT manager THEN
  RETURN torchling_governance.wf_result(enterprise,actor,op,resource,403,'仅企业管理员可修改策略'); END IF;
 IF op IN ('create','initiators') AND (jsonb_typeof(rights) IS DISTINCT FROM 'array' OR
 EXISTS(SELECT FROM jsonb_array_elements_text(rights) k WHERE NOT EXISTS(
 SELECT FROM torchling_governance.wf_directory(enterprise) d WHERE d.k=k.value))) THEN
  RETURN torchling_governance.wf_result(enterprise,actor,op,resource,403,'发起方不属于当前企业'); END IF;
 IF op='create' THEN
  stage_count:=jsonb_array_length(cmd->'stages');
  IF stage_count NOT BETWEEN 2 AND 12 OR jsonb_array_length(cmd->'edges')<>stage_count-1
    OR coalesce(length(btrim(cmd->>'name')),0) NOT BETWEEN 1 AND 80 THEN RETURN '{"status":400}'; END IF;
  FOR idx IN 0..stage_count-1 LOOP
   party:=cmd->'stages'->idx->>'party'; contract:=cmd->'edges'->idx;
   IF NOT EXISTS(SELECT FROM torchling_governance.wf_directory(enterprise) d WHERE d.k=party)
    OR (idx>0 AND party=cmd->'stages'->(idx-1)->>'party') THEN
     RETURN torchling_governance.wf_result(enterprise,actor,op,resource,403,'请选择企业内不同的交接双方'); END IF;
   IF idx<stage_count-1 AND (coalesce(length(btrim(contract->>'contract')),0) NOT BETWEEN 1 AND 300
    OR jsonb_typeof(contract->'review') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(contract->'fields') IS DISTINCT FROM 'array'
    OR NOT (contract->'fields' <@ '["title","objective","artifactId"]'::jsonb)
    OR NOT (contract->'fields' ? 'title')) THEN RETURN '{"status":400}'; END IF;
  END LOOP;
  INSERT INTO torchling_governance.cross_org_workflows(org,name,initiators,stages,edges,creator)
  VALUES(enterprise,cmd->>'name',rights,cmd->'stages',cmd->'edges',actor) RETURNING * INTO f;
  INSERT INTO torchling_governance.cross_org_grants(workflow,edge) SELECT f.id,i FROM generate_series(0,stage_count-2) i;
  RETURN torchling_governance.wf_event(f,r,actor,cmd,200,'已创建，等待双方授权',jsonb_build_object('flowId',f.id));
 END IF;
 SELECT * INTO f FROM torchling_governance.cross_org_workflows WHERE org=enterprise AND id::text=resource FOR UPDATE;
 IF NOT FOUND THEN RETURN torchling_governance.wf_result(enterprise,actor,op,resource,403,'无权访问此流程'); END IF;
 IF op IN ('grant','revoke') THEN
   edge_index:=(cmd->>'edge')::int;
   src:=torchling_governance.wf_owns(enterprise,uid,f.stages->edge_index->>'party');
   dst:=torchling_governance.wf_owns(enterprise,uid,f.stages->(edge_index+1)->>'party');
   IF edge_index NOT BETWEEN 0 AND jsonb_array_length(f.edges)-1 OR NOT (src OR dst)
    OR (op='grant' AND NOT ((cmd->>'side'='source' AND src) OR (cmd->>'side'='target' AND dst)
     OR (cmd->>'side'='both' AND manager))) THEN
    RETURN torchling_governance.wf_event(f,r,actor,cmd,403,'仅交接方负责人或企业管理员可授权'); END IF;
 END IF;
 IF op IN ('grant','revoke','pause','resume','initiators') THEN
   IF f.revision::text IS DISTINCT FROM cmd->>'revision' THEN
     RETURN torchling_governance.wf_event(f,r,actor,cmd,409,'策略已变化，请刷新后重试'); END IF;
   IF op IN ('grant','revoke') THEN
     UPDATE torchling_governance.cross_org_grants SET revoked=op='revoke',
       source_owner=CASE WHEN op='revoke' THEN NULL WHEN cmd->>'side' IN ('both','source') THEN uid ELSE source_owner END,
       target_owner=CASE WHEN op='revoke' THEN NULL WHEN cmd->>'side' IN ('both','target') THEN uid ELSE target_owner END
       WHERE workflow=f.id AND edge=edge_index;
   END IF;
   UPDATE torchling_governance.cross_org_workflows SET revision=revision+1,
    paused=CASE WHEN op='pause' THEN true WHEN op='resume' THEN false ELSE paused END,
    initiators=CASE WHEN op='initiators' THEN rights ELSE initiators END WHERE id=f.id RETURNING * INTO f;
   RETURN torchling_governance.wf_event(f,r,actor,cmd,200,CASE op
    WHEN 'grant' THEN '已授权交接 '||(edge_index+1)||CASE cmd->>'side' WHEN 'source' THEN ' 发出方' WHEN 'target' THEN ' 接收方' ELSE ' 双方' END
    WHEN 'revoke' THEN '已撤销交接 '||(edge_index+1) WHEN 'pause' THEN '已暂停' WHEN 'resume' THEN '已恢复'
    ELSE '已更新发起权限' END);
 END IF;
 IF op IN ('advance','approve','revokeArtifact','openArtifact','confirmArtifact') THEN
   SELECT * INTO r FROM torchling_governance.cross_org_runs WHERE workflow=f.id AND id::text=cmd->>'runId' FOR UPDATE;
   IF NOT FOUND THEN RETURN torchling_governance.wf_event(f,r,actor,cmd,403,'无权访问此任务'); END IF;
   IF op='revokeArtifact' THEN
     IF r.artifact_scope IS NULL OR (NOT manager AND r.starter_user IS DISTINCT FROM uid) THEN
       RETURN torchling_governance.wf_event(f,r,actor,cmd,403,'仅产物授权人或企业管理员可撤销'); END IF;
     UPDATE torchling_governance.cross_org_runs SET artifact_revoked_at=coalesce(artifact_revoked_at,clock_timestamp())
      WHERE id=r.id RETURNING * INTO r;
     RETURN torchling_governance.wf_event(f,r,actor,cmd||jsonb_build_object('position',r.position),200,'已单独撤销本实例的产物授权');
   END IF;
 END IF;
 IF NOT torchling_governance.wf_ready(f) THEN
  RETURN torchling_governance.wf_event(f,r,actor,cmd,403,'流程已暂停或交接未获授权'); END IF;
 IF r.id IS NOT NULL THEN
   IF NOT torchling_governance.wf_bound_start(f,r) THEN
     RETURN torchling_governance.wf_event(f,r,actor,cmd,403,'发起授权已失效'); END IF;
   IF r.payload ? 'artifactId' THEN
     PERFORM FROM public.artifacts WHERE id=r.payload->>'artifactId' FOR SHARE;
     IF NOT torchling_governance.wf_live_resource(f,r) THEN
       RETURN torchling_governance.wf_event(f,r,actor,cmd,403,'产物已撤权或所选版本已失效'); END IF;
   END IF;
 END IF;
 IF op IN ('openArtifact','confirmArtifact') THEN
   IF r.completed OR NOT (r.payload ? 'artifactId') OR r.position::text IS DISTINCT FROM cmd->>'position'
    OR r.artifact_scope->>'version' IS DISTINCT FROM cmd->>'artifactVersion'
    OR NOT (manager OR torchling_governance.wf_represents(enterprise,uid,f.stages->r.position->>'party')) THEN
     RETURN torchling_governance.wf_event(f,r,actor,cmd,403,'无权读取该交接版本'); END IF;
   IF op='openArtifact' THEN
     SELECT jsonb_build_object('storageKey',ar."storageKey",'botId',ar."botId",'name',ar.name,'scope',r.artifact_scope)
       INTO receipt FROM public.artifacts ar WHERE ar.id=r.artifact_scope->>'id';
     RETURN torchling_governance.wf_event(f,r,actor,cmd,200,'核准读取产物',receipt);
   END IF;
   IF cmd->>'hash' IS DISTINCT FROM r.artifact_scope->>'hash' THEN
     RETURN torchling_governance.wf_event(f,r,actor,cmd,403,'无法验证产物内容'); END IF;
   RETURN torchling_governance.wf_event(f,r,actor,cmd,200,'已核验交付版本');
 END IF;
 IF op='start' THEN
   IF NOT torchling_governance.wf_may_start(enterprise,uid,f.initiators,bot_team) THEN
    RETURN torchling_governance.wf_event(f,r,actor,cmd,403,'未获发起授权'); END IF;
   payload:=cmd->'payload';
   IF payload ? 'artifactId' THEN
     PERFORM FROM public.artifacts WHERE id=payload->>'artifactId' FOR SHARE;
     attachment:=torchling_governance.wf_artifact(enterprise,uid,payload->>'artifactId');
     party:=f.stages->0->>'party';
     IF attachment IS NULL OR NOT torchling_governance.wf_represents(enterprise,uid,party)
      OR (party LIKE 'ai/%' AND attachment->>'spaceId' IS DISTINCT FROM torchling_governance.wf_party(enterprise,party)->>'spaceId')
      OR (bot_team IS NOT NULL AND attachment->>'spaceId' IS DISTINCT FROM ctx->>'spaceId')
      OR (cmd ? 'artifactVersion' AND cmd->>'artifactVersion' IS DISTINCT FROM attachment->>'version') THEN
       RETURN torchling_governance.wf_event(f,r,actor,cmd,403,'产物不属于发出方或版本不匹配'); END IF;
   END IF;
   IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR coalesce(length(btrim(payload->>'title')),0) NOT BETWEEN 1 AND 120
    OR EXISTS(SELECT FROM jsonb_object_keys(payload) k WHERE NOT (f.edges->0->'fields' ? k))
    OR (cmd ? 'artifactVersion' AND attachment IS NULL) THEN
    RETURN torchling_governance.wf_event(f,r,actor,cmd,403,'字段或产物引用未获授权'); END IF;
   INSERT INTO torchling_governance.cross_org_runs(workflow,starter,payload,start_revision,starter_user,starter_team,artifact_scope)
    VALUES(f.id,actor,payload,f.revision,uid,bot_team,attachment) RETURNING * INTO r;
   before_run:=r;
 ELSIF op IN ('advance','approve') THEN
   before_run:=r;
   IF r.completed OR r.position::text IS DISTINCT FROM cmd->>'position' THEN
     RETURN torchling_governance.wf_event(f,r,actor,cmd,409,'任务位置已变化'); END IF;
   contract:=f.edges->r.position; target:=f.stages->(r.position+1)->>'party';
   IF (contract->>'review'='true' AND (op<>'approve' OR NOT torchling_governance.wf_may_review(enterprise,uid,target)))
    OR (contract->>'review' IS DISTINCT FROM 'true' AND (op<>'advance' OR NOT (manager OR
      torchling_governance.wf_represents(enterprise,uid,f.stages->r.position->>'party')))) THEN
    RETURN torchling_governance.wf_event(f,r,actor,cmd,403,'须由授权负责人审批或交接'); END IF;
   -- Close the projection belonging to the outgoing AI stage, including final delivery.
   UPDATE torchling_governance.ai_org_workflow_task_states st
    SET status='completed',revision=st.revision+1,updated_at=clock_timestamp(),summary='跨组织交付已确认',
    history=history||jsonb_build_object('at',clock_timestamp(),'name',f.stages->r.position->>'name',
      'status','completed','summary','跨组织交付已确认')
    FROM torchling_governance.ai_organizations a
    WHERE a.id=st.team AND a.org=enterprise AND 'ai/'||a.id=f.stages->r.position->>'party'
      AND st.source='cross' AND st.task_id='cross/'||r.id||'/'||r.position AND st.status<>'completed';
   IF contract IS NULL THEN
    UPDATE torchling_governance.cross_org_runs SET completed=true WHERE id=r.id;
    RETURN torchling_governance.wf_event(f,r,actor,cmd,200,'已完成交付');
   END IF;
   UPDATE torchling_governance.cross_org_runs SET position=position+1,
    payload=(SELECT jsonb_object_agg(key,value) FROM jsonb_each(r.payload) WHERE contract->'fields' ? key)
    WHERE id=r.id RETURNING * INTO r;
   payload:=r.payload;
 ELSE RETURN '{"status":400}'; END IF;
 SELECT a.id INTO bot_team FROM torchling_governance.ai_organizations a
 WHERE a.org=enterprise AND 'ai/'||a.id=f.stages->r.position->>'party';
 IF FOUND THEN PERFORM torchling_governance.wf_track(bot_team,'cross/'||r.id||'/'||r.position,'cross',payload->>'title'); END IF;
 RETURN torchling_governance.wf_event(f,before_run,actor,cmd,200,'已进入阶段 '||(r.position+1),
 jsonb_build_object('runId',r.id,'position',r.position,'payload',payload));
END $$;
REVOKE ALL ON torchling_governance.cross_org_workflows,torchling_governance.cross_org_grants,
 torchling_governance.cross_org_runs FROM PUBLIC,rakazo_app;
REVOKE ALL ON FUNCTION torchling_governance.wf_directory(text),torchling_governance.wf_admin(text,text),
 torchling_governance.wf_artifact(text,text,text),torchling_governance.wf_party(text,text),
 torchling_governance.wf_live_resource(torchling_governance.cross_org_workflows,torchling_governance.cross_org_runs),
 torchling_governance.wf_bound_start(torchling_governance.cross_org_workflows,torchling_governance.cross_org_runs),
 torchling_governance.wf_event(torchling_governance.cross_org_workflows,torchling_governance.cross_org_runs,text,jsonb,int,text,jsonb),
 torchling_governance.wf_owns(text,text,text),torchling_governance.wf_represents(text,text,text),
 torchling_governance.wf_may_review(text,text,text),
 torchling_governance.wf_may_start(text,text,jsonb,uuid),torchling_governance.wf_edges(torchling_governance.cross_org_workflows,text),
 torchling_governance.wf_ready(torchling_governance.cross_org_workflows),torchling_governance.wf_center(text,text,uuid),
 torchling_governance.wf_cross(text,text,jsonb,jsonb) FROM PUBLIC,rakazo_app;
GRANT EXECUTE ON FUNCTION torchling_governance.wf_cross(text,text,jsonb,jsonb) TO rakazo_app;
COMMIT;
