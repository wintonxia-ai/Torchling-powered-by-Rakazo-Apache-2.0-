BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='4s';
-- Only an authenticated owner conversation with an active Pi run may carry tool authority.
CREATE OR REPLACE FUNCTION torchling_governance.wf_pi_identity(ctx jsonb)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE team uuid;
BEGIN
 IF session_user<>'rakazo_app' OR public.app_rls_bypass() IS NOT TRUE
 OR NOT EXISTS (SELECT FROM rakazo_private.rls_bypass_keys) THEN RETURN NULL; END IF;
 SELECT a.id INTO team FROM public.runs r
 JOIN public.threads h ON h.id=r."threadId" AND h."spaceId"=r."spaceId" AND h."botId"=r."botId"
 JOIN public.tasks task ON task.id=r."taskId" AND task."spaceId"=h."spaceId" AND task."userId"=r."userId"
  AND task."botId"=r."botId" AND task."threadId"=h.id
 JOIN public.space_members sm ON sm."spaceId"=h."spaceId" AND sm."userId"=r."userId"
 JOIN public.attempts t ON t."runId"=r.id AND t.fence=r."leaseFence" AND t.status='running'
 JOIN torchling_governance.ai_organizations a ON a.space_id=r."spaceId" AND a.org=ctx->>'org' AND a.owner_id=r."userId"
 JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id AND m.bot=r."botId"
 JOIN public.bots b ON b.id=m.bot AND b."spaceId"=a.space_id AND b."archivedAt" IS NULL
 JOIN public.spaces s ON s.id=a.space_id AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 JOIN public.member u ON u."userId"=a.owner_id AND u."organizationId"=a.org
 JOIN public."user" p ON p.id=u."userId" AND p."deactivatedAt" IS NULL
 WHERE r.id=ctx->>'runId' AND r."botId"=ctx->>'botId' AND r."spaceId"=ctx->>'spaceId'
 AND r."userId"=ctx->>'userId' AND r."threadId"=ctx->>'threadId' AND r."taskId"=ctx->>'taskId'
 AND r.trigger='user' AND h."groupId" IS NULL AND h."externalConversationId" IS NULL AND r.status='running'
 AND r."leaseOwner"=ctx->>'leaseOwner' AND r."leaseFence"::text=ctx->>'leaseFence'
 AND h."userId"=a.owner_id AND b."userId"=a.owner_id
 AND (r."sourceMessageId" IS NULL OR EXISTS(SELECT FROM public.messages msg WHERE msg.id=r."sourceMessageId"
  AND msg."threadId"=h.id AND msg.role='user' AND (msg."authorUserId" IS NULL OR msg."authorUserId"=a.owner_id)))
 AND r."leaseExpiresAt">timezone('UTC',clock_timestamp()) FOR SHARE OF r,t,m,b,s,u,p,task,sm,h;
 RETURN team;
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.wf_snapshot(team_id uuid, p_bot text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('teamId',a.id,'spaceId',a.space_id,'name',a.name,'aiLeaderBotId',a.leader,
 'version',w.version,'nodes',w.nodes,'members',(
 SELECT jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,'color',b.color) ORDER BY b.name)
 FROM torchling_governance.ai_org_members m JOIN public.bots b ON b.id=m.bot
 WHERE m.ai_org=a.id AND b."spaceId"=a.space_id AND b."archivedAt" IS NULL),
 'tasks',coalesce((SELECT jsonb_agg(jsonb_build_object(
 'taskId',t.task_id,'instanceId',t.instance_id,'version',t.version,'nodes',locked.nodes,
 'title',t.title,'source',t.source,'currentNodeId',t.current_node_id,
 'status',t.status,'revision',t.revision,'summary',t.summary,'enteredAt',t.entered_at,'updatedAt',t.updated_at,
 'history',CASE WHEN p_bot IS NULL THEN t.history ELSE '[]'::jsonb END)
 ORDER BY t.updated_at DESC)
 FROM torchling_governance.ai_org_workflow_task_states t
 JOIN torchling_governance.ai_org_internal_workflows locked ON locked.team=t.team AND locked.version=t.version
 WHERE t.team=a.id AND (t.status<>'completed' OR (p_bot IS NULL AND t.updated_at>now()-interval '24 hours'))
 AND (p_bot IS NULL OR p_bot=a.leader OR EXISTS (SELECT FROM jsonb_array_elements(locked.nodes) n
 WHERE n->>'nodeId'=t.current_node_id AND n->>'assigneeBotId'=p_bot))), '[]'),
 'revisions',coalesce((SELECT jsonb_agg(jsonb_build_object('version',v.version,'reason',v.reason,
 'at',v.created_at,'nodes',v.nodes,'author',v.author) ORDER BY v.version DESC)
 FROM torchling_governance.ai_org_internal_workflows v WHERE v.team=a.id AND p_bot IS NULL),'[]'))
 FROM torchling_governance.ai_organizations a JOIN torchling_governance.ai_org_internal_workflows w ON w.team=a.id
 WHERE a.id=team_id ORDER BY w.version DESC LIMIT 1
$$;
-- Validate the current home/session independently of any selected project or project-lead privileges.
CREATE OR REPLACE FUNCTION torchling_governance.wf_role(enterprise text, sid text)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE role_name text;
BEGIN
 SELECT m.role INTO role_name FROM public.member m
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN public.session s ON s."userId"=u.id AND s.id=sid AND s."expiresAt">timezone('UTC',clock_timestamp())
 JOIN public.space_members sm ON sm."userId"=u.id AND sm."organizationId"=enterprise
 JOIN public.spaces p ON p.id=sm."spaceId" AND p."organizationId"=enterprise
 WHERE m."organizationId"=enterprise AND m.role IN ('owner','admin','member')
 AND m."userId"=current_setting('app.user_id',true) AND p.id=current_setting('app.space_id',true)
 AND current_setting('app.rls_bypass',true)='off' AND p."pausedAt" IS NULL AND p."deletingAt" IS NULL
 AND (s."activeOrganizationId" IS NULL OR s."activeOrganizationId"=enterprise)
 AND NOT EXISTS(SELECT FROM torchling_governance.principals who
 JOIN torchling_governance.rakazo_organization_binding ob ON ob.organization_id=who.organization_id
 WHERE ob.platform_organization_id=enterprise AND who.platform='rakazo' AND who.kind='human'
 AND who.platform_account_id=u.id AND who.status<>'active')
 FOR SHARE OF m,u,s,sm,p;
 RETURN role_name;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.wf_role(text,text) FROM PUBLIC,rakazo_app;
CREATE OR REPLACE FUNCTION torchling_governance.wf_read(p_org text,p_session text,p_team uuid,p_space text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE role_name text:=torchling_governance.wf_role(p_org,p_session);
BEGIN
 IF role_name IS NULL OR NOT EXISTS(
 SELECT FROM torchling_governance.ai_organizations a JOIN public.spaces s ON s.id=a.space_id
 WHERE a.org=p_org AND a.id=p_team AND a.space_id=p_space AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 AND (a.owner_id=current_setting('app.user_id',true) OR role_name IN ('admin','owner')))
 THEN RETURN jsonb_build_object('status',403,'message','无权查看本组织的内部工作流'); END IF;
 RETURN torchling_governance.wf_snapshot(p_team)||'{"status":200}'::jsonb;
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.wf_pi(ctx jsonb, op text, body jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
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
 IF op='inspect' THEN RETURN torchling_governance.wf_snapshot(tid,actor)||'{"status":200}'::jsonb; END IF;
 IF op='advance' THEN
   SELECT * INTO st FROM torchling_governance.ai_org_workflow_task_states WHERE team=tid AND task_id=body->>'taskId' FOR UPDATE;
   IF NOT FOUND THEN RETURN torchling_governance.wf_result(enterprise,actor,op,resource,403,'无权推进该任务'); END IF;
   SELECT * INTO STRICT v FROM torchling_governance.ai_org_internal_workflows WHERE team=tid AND version=st.version;
 ELSE
   SELECT * INTO v FROM torchling_governance.ai_org_internal_workflows WHERE team=tid ORDER BY version DESC LIMIT 1;
 END IF;
 IF body->>'version' IS DISTINCT FROM v.version::text THEN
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
   INSERT INTO torchling_governance.ai_org_internal_workflows(team,version,nodes,author,reason)
   VALUES(tid,v.version+1,nodes,actor,note);
   RETURN torchling_governance.wf_result(enterprise,actor,op,resource,200,'已发布内部流程',jsonb_build_object('version',v.version+1));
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
     'actor',actor,'summary',note,'version',v.version,'fromNodeId',st.current_node_id,
     'action',CASE WHEN pos<idx THEN 'return' WHEN pos>idx THEN 'advance' ELSE 'report' END,
     'assigneeBotId',dest->>'assigneeBotId','revision',st.revision+1)
    WHERE team=tid AND task_id=st.task_id;
   RETURN torchling_governance.wf_result(enterprise,actor,CASE WHEN pos<idx THEN 'return' ELSE op END,
     st.instance_id::text,200,format('v%s %s → %s',st.version,st.current_node_id,target),
     jsonb_build_object('instanceId',st.instance_id,'version',st.version,'currentNodeId',target,'revision',st.revision+1));
 END IF;
 RETURN '{"status":400}';
END $$;
REVOKE ALL ON FUNCTION torchling_governance.wf_pi_identity(jsonb),torchling_governance.wf_snapshot(uuid,text),
 torchling_governance.wf_read(text,text,uuid,text),torchling_governance.wf_pi(jsonb,text,jsonb) FROM PUBLIC,rakazo_app;
GRANT EXECUTE ON FUNCTION torchling_governance.wf_read(text,text,uuid,text),torchling_governance.wf_pi(jsonb,text,jsonb) TO rakazo_app;
COMMIT;
