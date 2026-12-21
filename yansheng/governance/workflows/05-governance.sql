-- Install after 01..04. Existing (team,version) remains the immutable physical key for all old tasks.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='4s';
DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname=session_user AND current_user=session_user
 AND NOT rolsuper AND NOT rolbypassrls AND rolname<>'rakazo_app') THEN
 RAISE EXCEPTION 'expected unprivileged migration owner'; END IF;
END $$;

ALTER TABLE torchling_governance.ai_org_internal_workflows
 ADD COLUMN IF NOT EXISTS workflow_id uuid,
 ADD COLUMN IF NOT EXISTS edition int CHECK(edition>0),
 ADD COLUMN IF NOT EXISTS name text NOT NULL DEFAULT '需求研发交付流' CHECK(length(btrim(name)) BETWEEN 1 AND 80),
 ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT '从需求拆解到验证交付' CHECK(length(btrim(purpose)) BETWEEN 1 AND 400),
 ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT true,
 ADD COLUMN IF NOT EXISTS route_source text CHECK(route_source IN ('task','order','cross'));
UPDATE torchling_governance.ai_org_internal_workflows SET workflow_id=team,edition=version
 WHERE workflow_id IS NULL AND edition IS NULL;
ALTER TABLE torchling_governance.ai_org_internal_workflows ALTER COLUMN workflow_id SET NOT NULL, ALTER COLUMN edition SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS wf_editions ON torchling_governance.ai_org_internal_workflows(team,workflow_id,edition);
CREATE INDEX IF NOT EXISTS wf_runs_by_revision ON torchling_governance.ai_org_workflow_task_states(team,version);
CREATE OR REPLACE FUNCTION torchling_governance.wf_first_edition() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 NEW.workflow_id:=coalesce(NEW.workflow_id,NEW.team);
 NEW.edition:=coalesce(NEW.edition,NEW.version);
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER wf_first_edition BEFORE INSERT ON torchling_governance.ai_org_internal_workflows
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.wf_first_edition();

CREATE TABLE IF NOT EXISTS torchling_governance.workflow_feedback(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), team uuid NOT NULL, workflow_id uuid NOT NULL, edition int NOT NULL,
 actor text NOT NULL, score smallint NOT NULL CHECK(score BETWEEN 1 AND 5),
 comment text NOT NULL CHECK(length(comment)<=1000), requested boolean NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(team,workflow_id,edition) REFERENCES torchling_governance.ai_org_internal_workflows(team,workflow_id,edition) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS wf_rating_time ON torchling_governance.workflow_feedback(team,workflow_id,created_at DESC);
CREATE TABLE IF NOT EXISTS torchling_governance.workflow_lead_notifications(
 feedback_id uuid PRIMARY KEY REFERENCES torchling_governance.workflow_feedback(id) ON DELETE CASCADE,
 recipient text NOT NULL, metrics jsonb NOT NULL, response text, released_edition int, responded_at timestamptz,
 CHECK((released_edition IS NULL)=(response IS NULL) AND (response IS NULL)=(responded_at IS NULL))
);
ALTER TABLE torchling_governance.ai_org_internal_workflows ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.ai_org_workflow_task_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.workflow_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.workflow_lead_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.workflow_feedback,torchling_governance.workflow_lead_notifications FROM PUBLIC,rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.wf_heads(p_team uuid)
RETURNS SETOF torchling_governance.ai_org_internal_workflows LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT DISTINCT ON (workflow_id) w.* FROM torchling_governance.ai_org_internal_workflows w
 WHERE team=p_team ORDER BY workflow_id,edition DESC
$$;

-- Use measured intervals. Reports at the same node do not restart its clock.
CREATE OR REPLACE FUNCTION torchling_governance.wf_metrics(p_team uuid, flow uuid, rev int DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 WITH runs AS MATERIALIZED (
 SELECT t.*,w.edition FROM torchling_governance.ai_org_workflow_task_states t
 JOIN torchling_governance.ai_org_internal_workflows w USING(team,version)
 WHERE t.team=p_team AND w.workflow_id=flow AND (rev IS NULL OR w.edition=rev)
 ), events AS (
 SELECT instance_id,e->>'nodeId' node,e->>'name' label, (e->>'at')::timestamptz started,
 coalesce(lead((e->>'at')::timestamptz) OVER(PARTITION BY instance_id ORDER BY i),
 CASE WHEN status='completed' THEN updated_at ELSE statement_timestamp() END) ended
 FROM runs, jsonb_array_elements(history) WITH ORDINALITY item(e,i)
 WHERE i=1 OR e->>'action' IN ('advance','return')
 ), nodes AS (
 SELECT node,max(label) label,count(*) visits,round(avg(seconds)) seconds,
 round(min(seconds)) shortest, round(max(seconds)) longest
 FROM (SELECT node,label,greatest(0,extract(epoch FROM ended-started)) seconds FROM events WHERE node IS NOT NULL) s GROUP BY node
 )
 SELECT jsonb_build_object('usageCount',count(*),'inFlight',count(*) FILTER(WHERE status<>'completed'),
 'efficiency',jsonb_build_object(
 'averageSeconds',round(avg(greatest(0,extract(epoch FROM updated_at-(history->0->>'at')::timestamptz)))
 FILTER(WHERE status='completed' AND history->0->>'at' IS NOT NULL)),
 'firstPassRate',round(100*avg((NOT history @> '[{"action":"return"}]')::int) FILTER(WHERE status='completed'),1),
 'currentDwellSeconds',round(avg(greatest(0,extract(epoch FROM statement_timestamp()-entered_at))) FILTER(WHERE status<>'completed')),
 'bottleneck',(SELECT to_jsonb(n) FROM nodes n ORDER BY seconds DESC,node LIMIT 1),
 'distribution',coalesce((SELECT jsonb_agg(to_jsonb(n) ORDER BY seconds DESC,node) FROM nodes n),'[]')))
 FROM runs
$$;

CREATE OR REPLACE FUNCTION torchling_governance.wf_ratings(p_team uuid, flow uuid, max_rows int DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(jsonb_agg(record ORDER BY created_at DESC,id),'[]') FROM (
 SELECT f.created_at,f.id,jsonb_build_object('id',f.id,'version',f.edition,'score',f.score,'comment',f.comment,
 'at',f.created_at,'requested',f.requested,'recipient',n.recipient,'metrics',n.metrics,
 'state',CASE WHEN n.response IS NOT NULL THEN 'released' WHEN f.requested THEN 'pending' ELSE 'notified' END,
 'response',n.response,'releasedVersion',n.released_edition,'respondedAt',n.responded_at) AS record
 FROM torchling_governance.workflow_feedback f JOIN torchling_governance.workflow_lead_notifications n ON n.feedback_id=f.id
 WHERE f.team=p_team AND f.workflow_id=flow ORDER BY f.created_at DESC,f.id LIMIT max_rows) rows
$$;

CREATE OR REPLACE FUNCTION torchling_governance.wf_summary(w torchling_governance.ai_org_internal_workflows)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('workflowId',w.workflow_id,'version',w.edition,'name',w.name,'purpose',w.purpose,
 'enabled',w.enabled,'routeSource',w.route_source,'nodes',w.nodes,
 'roles',(SELECT jsonb_object_agg(m.bot,b.name) FROM torchling_governance.ai_org_members m
 JOIN torchling_governance.ai_organizations a ON a.id=m.ai_org JOIN public.bots b ON b.id=m.bot AND b."spaceId"=a.space_id
 WHERE m.ai_org=w.team AND b."archivedAt" IS NULL),'satisfaction',jsonb_build_object(
 'average',round(avg(score),1),'people',count(DISTINCT actor),'count',count(*),
 'latest',torchling_governance.wf_ratings(w.team,w.workflow_id,1)->0))
 ||torchling_governance.wf_metrics(w.team,w.workflow_id)
 FROM torchling_governance.workflow_feedback WHERE team=w.team AND workflow_id=w.workflow_id
$$;

CREATE OR REPLACE FUNCTION torchling_governance.wf_governance(enterprise text,sid text,tid uuid,flow uuid,op text,body jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE role_name text:=torchling_governance.wf_role(enterprise,sid); actor text:=current_setting('app.user_id',true);
 a torchling_governance.ai_organizations; w torchling_governance.ai_org_internal_workflows;
 feedback_id uuid; result jsonb;
BEGIN
 SELECT team.* INTO a FROM torchling_governance.ai_organizations team JOIN public.spaces s ON s.id=team.space_id
 AND s."organizationId"=team.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 WHERE team.id=tid AND team.org=enterprise FOR SHARE OF team,s;
 IF NOT FOUND OR role_name IS NULL OR (role_name NOT IN ('admin','owner') AND a.owner_id IS DISTINCT FROM actor
 AND NOT EXISTS(SELECT FROM public.space_members m WHERE m."spaceId"=a.space_id
 AND m."userId"=actor AND m."organizationId"=enterprise FOR SHARE)) THEN
 RETURN '{"status":403,"message":"无权访问本组织的工作流"}'; END IF;
 IF op='list' THEN
 SELECT jsonb_build_object('status',200,'teamId',a.id,'leader',b.name,'workflows',coalesce((
 SELECT jsonb_agg(torchling_governance.wf_summary(h) ORDER BY h.workflow_id=tid DESC,h.name,h.workflow_id)
 FROM torchling_governance.wf_heads(tid) h),'[]'))
 INTO result FROM public.bots b WHERE b.id=a.leader AND b."spaceId"=a.space_id AND b."archivedAt" IS NULL;
 RETURN coalesce(result,'{"status":409,"message":"请先确认组织负责人"}');
 END IF;
 SELECT * INTO w FROM torchling_governance.wf_heads(tid) WHERE workflow_id=flow;
 IF NOT FOUND THEN RETURN '{"status":403,"message":"工作流不可用"}'; END IF;
 IF op='rate' THEN
 IF jsonb_typeof(body->'score') IS DISTINCT FROM 'number' OR body->>'score' !~ '^[1-5]$'
 OR jsonb_typeof(body->'comment') IS DISTINCT FROM 'string' OR length(body->>'comment')>1000
 OR (body?'requestLeadBotOptimization' AND jsonb_typeof(body->'requestLeadBotOptimization')<>'boolean')
 THEN RETURN '{"status":400,"message":"请提交 1 至 5 星和有效建议"}'; END IF;
 IF body?'version' AND body->>'version' IS DISTINCT FROM w.edition::text
 THEN RETURN '{"status":409,"message":"工作流已更新，请刷新后重新评分"}'; END IF;
 INSERT INTO torchling_governance.workflow_feedback(team,workflow_id,edition,actor,score,comment,requested)
 VALUES(tid,flow,w.edition,actor,(body->>'score')::int,btrim(body->>'comment'),
 coalesce((body->>'requestLeadBotOptimization')::boolean,false)) RETURNING id INTO feedback_id;
 INSERT INTO torchling_governance.workflow_lead_notifications(feedback_id,recipient,metrics)
 VALUES(feedback_id,a.leader,torchling_governance.wf_metrics(tid,flow,w.edition));
 RETURN torchling_governance.wf_result(enterprise,actor,'feedback',flow::text,200,'已发送给主 Bot',
 jsonb_build_object('feedbackId',feedback_id,'workflow',torchling_governance.wf_summary(w)));
 ELSIF op='feedback' THEN
 RETURN jsonb_build_object('status',200,'feedback',torchling_governance.wf_ratings(tid,flow));
 ELSIF op='detail' THEN
 RETURN jsonb_build_object('status',200,'workflow',torchling_governance.wf_summary(w),
 'members',(SELECT jsonb_object_agg(b.id,b.name) FROM torchling_governance.ai_org_members m JOIN public.bots b
 ON b.id=m.bot AND b."spaceId"=a.space_id WHERE m.ai_org=tid),
 'revisions',(SELECT jsonb_agg(jsonb_build_object('version',v.edition,'reason',v.reason,'at',v.created_at,
 'nodes',v.nodes,'author',v.author,'metrics',torchling_governance.wf_metrics(tid,flow,v.edition)) ORDER BY v.edition DESC)
 FROM torchling_governance.ai_org_internal_workflows v WHERE v.team=tid AND v.workflow_id=flow),
 'tasks',coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.instance_id,'title',t.title,'version',v.edition,
 'node',t.current_node_id,'status',t.status,'summary',t.summary,'enteredAt',t.entered_at,
 'updatedAt',t.updated_at,'history',t.history) ORDER BY t.status='completed',t.updated_at DESC)
 FROM torchling_governance.ai_org_workflow_task_states t JOIN torchling_governance.ai_org_internal_workflows v USING(team,version)
 WHERE t.team=tid AND v.workflow_id=flow),'[]'),'feedback',torchling_governance.wf_ratings(tid,flow));
 END IF;
 RETURN '{"status":400}';
END $$;

REVOKE ALL ON FUNCTION torchling_governance.wf_first_edition(),torchling_governance.wf_heads(uuid),
 torchling_governance.wf_metrics(uuid,uuid,int),torchling_governance.wf_ratings(uuid,uuid,int),
 torchling_governance.wf_summary(torchling_governance.ai_org_internal_workflows),
 torchling_governance.wf_governance(text,text,uuid,uuid,text,jsonb) FROM PUBLIC,rakazo_app;
GRANT EXECUTE ON FUNCTION torchling_governance.wf_governance(text,text,uuid,uuid,text,jsonb) TO rakazo_app;
CREATE OR REPLACE FUNCTION torchling_governance.wf_track(
 p_team uuid, p_id text, p_source text, p_title text, p_status text DEFAULT 'pending')
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE v torchling_governance.ai_org_internal_workflows; t timestamptz:=clock_timestamp();
BEGIN
 PERFORM FROM torchling_governance.ai_organizations WHERE id=p_team FOR SHARE;
 PERFORM torchling_governance.wf_init(p_team);
 SELECT * INTO v FROM torchling_governance.wf_heads(p_team)
 WHERE enabled AND (route_source=p_source OR workflow_id=p_team)
 ORDER BY (route_source=p_source) DESC NULLS LAST,version DESC LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 INSERT INTO torchling_governance.ai_org_workflow_task_states
 (team,task_id,source,title,version,current_node_id,status,entered_at,updated_at,history)
 VALUES(p_team,p_id,p_source,p_title,v.version,v.nodes->0->>'nodeId',p_status,t,t,
 jsonb_build_array(jsonb_build_object('nodeId',v.nodes->0->>'nodeId','version',v.edition,
 'assigneeBotId',v.nodes->0->>'assigneeBotId','name',v.nodes->0->>'name','status',p_status,'at',t,'summary','已接入流程')))
 ON CONFLICT DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.wf_snapshot(team_id uuid, p_bot text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('teamId',a.id,'spaceId',a.space_id,'name',a.name,'aiLeaderBotId',a.leader,
 'version',w.edition,'nodes',w.nodes,'members',(
 SELECT jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,'color',b.color) ORDER BY b.name)
 FROM torchling_governance.ai_org_members m JOIN public.bots b ON b.id=m.bot
 WHERE m.ai_org=a.id AND b."spaceId"=a.space_id AND b."archivedAt" IS NULL),
 'tasks',coalesce((SELECT jsonb_agg(jsonb_build_object(
 'taskId',t.task_id,'instanceId',t.instance_id,'version',locked.edition,'workflowId',locked.workflow_id,'nodes',locked.nodes,
 'title',t.title,'source',t.source,'currentNodeId',t.current_node_id,
 'status',t.status,'revision',t.revision,'summary',t.summary,'enteredAt',t.entered_at,'updatedAt',t.updated_at,
 'history',CASE WHEN p_bot IS NULL THEN t.history ELSE '[]'::jsonb END)
 ORDER BY t.updated_at DESC)
 FROM torchling_governance.ai_org_workflow_task_states t
 JOIN torchling_governance.ai_org_internal_workflows locked ON locked.team=t.team AND locked.version=t.version
 WHERE t.team=a.id AND (t.status<>'completed' OR (p_bot IS NULL AND t.updated_at>now()-interval '24 hours'))
 AND (p_bot IS NULL OR p_bot=a.leader OR EXISTS (SELECT FROM jsonb_array_elements(locked.nodes) n
 WHERE n->>'nodeId'=t.current_node_id AND n->>'assigneeBotId'=p_bot))), '[]'),
 'revisions',coalesce((SELECT jsonb_agg(jsonb_build_object('version',v.edition,'reason',v.reason,
 'at',v.created_at,'nodes',v.nodes,'author',v.author) ORDER BY v.version DESC)
 FROM torchling_governance.ai_org_internal_workflows v WHERE v.team=a.id AND v.workflow_id=a.id AND p_bot IS NULL),'[]'))
 FROM torchling_governance.ai_organizations a JOIN torchling_governance.ai_org_internal_workflows w ON w.team=a.id AND w.workflow_id=a.id
 WHERE a.id=team_id ORDER BY w.version DESC LIMIT 1
$$;
CREATE OR REPLACE FUNCTION torchling_governance.wf_pi(ctx jsonb, op text, body jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 flow uuid; new_flow boolean; next_version int; reply uuid; route text; snapshot jsonb;
 tid uuid:=torchling_governance.wf_pi_identity(ctx); actor text:=ctx->>'botId'; enterprise text:=ctx->>'org';
 a torchling_governance.ai_organizations; v torchling_governance.ai_org_internal_workflows;
 st torchling_governance.ai_org_workflow_task_states; nodes jsonb:=body->'nodes'; dest jsonb;
 idx int; pos int; target text:=body->>'nodeId'; stage text:=body->>'status'; note text:=btrim(body->>'summary');
 moment timestamptz:=clock_timestamp(); resource text:=coalesce(body->>'teamId',tid::text);
BEGIN
 IF op='inspect' AND tid IS NULL THEN RETURN '{"status":403}'; END IF;
 IF op='inspect' THEN
   SELECT * INTO a FROM torchling_governance.ai_organizations WHERE id=tid FOR SHARE;
 ELSE
   SELECT * INTO a FROM torchling_governance.ai_organizations WHERE id=tid FOR UPDATE;
 END IF;
 IF NOT FOUND OR tid::text IS DISTINCT FROM resource OR (op='manage' AND a.leader<>actor) THEN
   RETURN torchling_governance.wf_result(enterprise,actor,op,resource,403,'仅限本组织获授权的 Bot'); END IF;
 IF op='inspect' THEN
   snapshot:=torchling_governance.wf_snapshot(tid,actor)||'{"status":200}'::jsonb;
   IF a.leader=actor THEN
     snapshot:=snapshot||jsonb_build_object('workflows',(SELECT jsonb_agg(torchling_governance.wf_summary(h)||
       jsonb_build_object('feedback',torchling_governance.wf_ratings(tid,h.workflow_id))) FROM torchling_governance.wf_heads(tid) h));
   END IF;
   RETURN snapshot;
 END IF;
 IF op='advance' THEN
   SELECT * INTO st FROM torchling_governance.ai_org_workflow_task_states WHERE team=tid AND task_id=body->>'taskId' FOR UPDATE;
   IF NOT FOUND THEN RETURN torchling_governance.wf_result(enterprise,actor,op,resource,403,'无权推进该任务'); END IF;
   SELECT * INTO STRICT v FROM torchling_governance.ai_org_internal_workflows WHERE team=tid AND version=st.version;
 ELSE
   new_flow:=body->>'version'='0' AND NOT body?'workflowId';
   flow:=CASE WHEN new_flow THEN gen_random_uuid() ELSE coalesce((body->>'workflowId')::uuid,tid) END;
   SELECT * INTO v FROM torchling_governance.wf_heads(tid) WHERE workflow_id=flow;
   IF NOT FOUND AND NOT new_flow THEN RETURN '{"status":403}'; END IF;
 END IF;
 IF body->>'version' IS DISTINCT FROM coalesce(v.edition,0)::text THEN
   RETURN torchling_governance.wf_result(enterprise,actor,op,resource,409,'流程已更新，请重新读取'); END IF;
 IF coalesce(length(note),0) NOT BETWEEN 1 AND 400 THEN RETURN '{"status":400,"message":"请填写交接摘要"}'; END IF;
 IF op='manage' THEN
   IF jsonb_typeof(nodes) IS DISTINCT FROM 'array' OR jsonb_array_length(nodes) NOT BETWEEN 1 AND 16
    OR (SELECT count(DISTINCT n->>'nodeId') FROM jsonb_array_elements(nodes) n)<>jsonb_array_length(nodes)
    OR EXISTS(SELECT FROM jsonb_array_elements(nodes) n WHERE NOT (n ?& ARRAY['nodeId','name','duty','entry','handoff','assigneeBotId'])
       OR EXISTS (SELECT FROM jsonb_each(n) f WHERE jsonb_typeof(f.value)<>'string' OR length(btrim(f.value#>>'{}')) NOT BETWEEN 1 AND 400))
   THEN RETURN '{"status":400,"message":"节点缺少信息或标识重复"}'; END IF;
   IF EXISTS(SELECT FROM jsonb_array_elements(nodes) n WHERE NOT EXISTS(
     SELECT FROM torchling_governance.ai_org_members m JOIN public.bots b ON b.id=m.bot
     WHERE m.ai_org=tid AND b.id=n->>'assigneeBotId' AND b."spaceId"=a.space_id AND b."archivedAt" IS NULL FOR SHARE OF b,m))
   THEN RETURN torchling_governance.wf_result(enterprise,actor,op,resource,403,'不可指派组织外成员'); END IF;
   route:=CASE WHEN body?'routeSource' THEN nullif(body->>'routeSource','default') ELSE v.route_source END;
   IF (new_flow AND (NOT (body ?& ARRAY['name','purpose']) OR route IS NULL))
    OR coalesce(length(btrim(coalesce(body->>'name',v.name))),0) NOT BETWEEN 1 AND 80
    OR coalesce(length(btrim(coalesce(body->>'purpose',v.purpose))),0) NOT BETWEEN 1 AND 400
    OR (route IS NOT NULL AND route NOT IN ('order','task','cross')) OR (flow<>tid AND route IS NULL)
    OR (body?'enabled' AND jsonb_typeof(body->'enabled')<>'boolean')
    THEN RETURN '{"status":400,"message":"请提供流程名称、用途与任务来源"}'; END IF;
   IF EXISTS (SELECT FROM torchling_governance.wf_heads(tid) h WHERE h.workflow_id<>flow
     AND (h.name=btrim(coalesce(body->>'name',v.name)) OR
     (h.route_source=route AND h.enabled AND coalesce((body->>'enabled')::boolean,v.enabled,true))))
   THEN RETURN '{"status":409,"message":"名称重复或来源已由其他流程接管"}'; END IF;
   reply:=(body->>'feedbackId')::uuid;
   IF reply IS NOT NULL AND NOT EXISTS (SELECT FROM torchling_governance.workflow_feedback f
    JOIN torchling_governance.workflow_lead_notifications n ON n.feedback_id=f.id
    WHERE f.team=tid AND f.workflow_id=flow AND f.id=reply AND n.response IS NULL FOR UPDATE OF n)
   THEN RETURN '{"status":409,"message":"反馈已处理或不属于该工作流"}'; END IF;
   SELECT max(version)+1 INTO next_version FROM torchling_governance.ai_org_internal_workflows WHERE team=tid;
   INSERT INTO torchling_governance.ai_org_internal_workflows(team,version,nodes,author,reason,workflow_id,edition,name,purpose,enabled,route_source)
   VALUES(tid,next_version,nodes,actor,note,flow,coalesce(v.edition,0)+1,btrim(coalesce(body->>'name',v.name)),
    btrim(coalesce(body->>'purpose',v.purpose)),coalesce((body->>'enabled')::boolean,v.enabled,true),route);
   UPDATE torchling_governance.workflow_lead_notifications SET response=note,released_edition=v.edition+1,responded_at=clock_timestamp()
    WHERE feedback_id=reply;
   RETURN torchling_governance.wf_result(enterprise,actor,op,flow::text,200,'已发布内部流程',
     jsonb_build_object('workflowId',flow,'version',coalesce(v.edition,0)+1));
 ELSIF op='advance' THEN
   SELECT ord INTO idx FROM jsonb_array_elements(v.nodes) WITH ORDINALITY n(item,ord)
    WHERE item->>'nodeId'=st.current_node_id;
   SELECT item,ord INTO dest,pos FROM jsonb_array_elements(v.nodes) WITH ORDINALITY n(item,ord)
    WHERE item->>'nodeId'=target;
   IF st.team IS NULL OR idx IS NULL OR pos IS NULL OR (actor<>a.leader AND
    (pos<>idx OR dest->>'assigneeBotId'<>actor OR stage NOT IN ('running','blocked','waiting_review'))) THEN
    RETURN torchling_governance.wf_result(enterprise,actor,op,resource,403,'成员仅能回报本人当前节点进度'); END IF;
   IF st.status='completed' OR body->>'revision' IS DISTINCT FROM st.revision::text OR pos NOT IN (idx-1,idx,idx+1)
    OR (pos<idx AND stage NOT IN ('pending','running','blocked'))
    OR (stage='completed' AND (idx<>pos OR pos<>jsonb_array_length(v.nodes))) THEN
    RETURN torchling_governance.wf_result(enterprise,actor,op,resource,409,'请刷新任务并按流程顺序推进'); END IF;
   moment:=clock_timestamp();
   UPDATE torchling_governance.ai_org_workflow_task_states SET current_node_id=target,status=stage,
    entered_at=CASE WHEN pos=idx THEN entered_at ELSE moment END,updated_at=moment,summary=note,revision=revision+1,
    history=history||jsonb_build_object('at',moment,'nodeId',target,'name',dest->>'name','status',stage,
     'actor',actor,'summary',note,'version',v.edition,'fromNodeId',st.current_node_id,
     'action',CASE WHEN pos<idx THEN 'return' WHEN pos>idx THEN 'advance' ELSE 'report' END,
     'assigneeBotId',dest->>'assigneeBotId','revision',st.revision+1)
    WHERE team=tid AND task_id=st.task_id;
   RETURN torchling_governance.wf_result(enterprise,actor,CASE WHEN pos<idx THEN 'return' ELSE op END,
     st.instance_id::text,200,format('v%s %s → %s',v.edition,st.current_node_id,target),
     jsonb_build_object('instanceId',st.instance_id,'version',v.edition,'currentNodeId',target,'revision',st.revision+1));
 END IF;
 RETURN '{"status":400}';
END $$;
COMMIT;
