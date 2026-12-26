BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='4s';

ALTER TABLE torchling_governance.ai_org_internal_workflows
 ALTER COLUMN name SET DEFAULT '标准协作交付流',
 ALTER COLUMN purpose SET DEFAULT '明确目标与分工，执行交付，独立复核后签收归档';
CREATE TABLE IF NOT EXISTS torchling_governance.workflow_human_gates (
 org text NOT NULL, space_id text NOT NULL, team uuid NOT NULL, workflow_id uuid NOT NULL,
 edition int NOT NULL, node_id text NOT NULL CHECK(length(node_id) BETWEEN 1 AND 48),
 reviewer_ref text NOT NULL CHECK(length(btrim(reviewer_ref))>0),
 PRIMARY KEY(team,workflow_id,edition,node_id),
 FOREIGN KEY(team,workflow_id,edition) REFERENCES torchling_governance.ai_org_internal_workflows(team,workflow_id,edition) ON DELETE CASCADE
);
ALTER TABLE torchling_governance.workflow_human_gates ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.workflow_human_gates FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.workflow_human_gates FROM PUBLIC;

DROP POLICY IF EXISTS workflow_owner ON torchling_governance.workflow_human_gates;
CREATE POLICY workflow_owner ON torchling_governance.workflow_human_gates FOR SELECT TO rakazo_app, rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND EXISTS (SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')) AND space_id=nullif(current_setting('app.space_id',true),'') AND reviewer_ref=nullif(current_setting('app.user_id',true),'') AND EXISTS(SELECT FROM torchling_governance.ai_organizations a WHERE a.id=team AND a.org=nullif(current_setting('app.org_id',true),'') AND a.space_id=nullif(current_setting('app.space_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')));

DROP POLICY IF EXISTS workflow_gate ON torchling_governance.workflow_human_gates;
CREATE POLICY workflow_gate ON torchling_governance.workflow_human_gates FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND EXISTS (SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')) AND space_id=nullif(current_setting('app.space_id',true),'') AND reviewer_ref=nullif(current_setting('app.user_id',true),'') AND EXISTS(SELECT FROM torchling_governance.ai_organizations a WHERE a.id=team AND a.org=nullif(current_setting('app.org_id',true),'') AND a.space_id=nullif(current_setting('app.space_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')) AND EXISTS (SELECT FROM torchling_governance.ai_org_internal_workflows w CROSS JOIN LATERAL jsonb_array_elements(w.nodes) n WHERE (w.team,w.workflow_id,w.edition)=(workflow_human_gates.team,workflow_human_gates.workflow_id,workflow_human_gates.edition) AND n->>'nodeId'=node_id));

GRANT SELECT(org,space_id,team,workflow_id,edition,node_id,reviewer_ref) ON torchling_governance.workflow_human_gates TO rakazo_app, rakazo_stage_a_evolution;
GRANT INSERT(org,space_id,team,workflow_id,edition,node_id,reviewer_ref) ON torchling_governance.workflow_human_gates TO rakazo_stage_a_evolution;

DROP POLICY IF EXISTS workflow_initial_gate ON torchling_governance.workflow_human_gates;
CREATE POLICY workflow_initial_gate ON torchling_governance.workflow_human_gates FOR INSERT TO CURRENT_USER
 WITH CHECK (edition=1 AND workflow_id=team AND node_id='verify' AND EXISTS (
 SELECT FROM torchling_governance.ai_organizations a WHERE a.id=team AND a.org=workflow_human_gates.org
 AND a.space_id=workflow_human_gates.space_id AND a.owner_id=reviewer_ref));

-- The existing deferred trigger runs as the migration owner. It sees the final roster.
CREATE OR REPLACE FUNCTION torchling_governance.wf_init(p_team uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE a torchling_governance.ai_organizations; roster text[]; workers int;
BEGIN
 SELECT * INTO a FROM torchling_governance.ai_organizations WHERE id=p_team;
 IF NOT FOUND OR a.service_scope IS DISTINCT FROM 'internal' OR EXISTS(SELECT FROM torchling_governance.ai_org_internal_workflows WHERE team=p_team) THEN RETURN; END IF;
 SELECT array_agg(m.bot ORDER BY m.created_at,b."createdAt",m.bot) INTO roster FROM torchling_governance.ai_org_members m
 JOIN public.bots b ON b.id=m.bot AND b."spaceId"=a.space_id AND b."userId"=a.owner_id AND b."archivedAt" IS NULL
 WHERE m.ai_org=p_team AND m.bot<>a.leader AND m.link_space_id IS NULL
 AND torchling_governance.bot_principal_active(a.org,m.bot);
 workers:=coalesce(cardinality(roster),0);
 -- A full 16-seat team has room for one leader node. Keep final sign-off and
 -- include goal clarification in the first handoff instead of dropping a seat.
 INSERT INTO torchling_governance.ai_org_internal_workflows(team,version,nodes,author,reason)
 SELECT p_team,1,jsonb_agg(jsonb_build_object('nodeId',k,'name',n,'duty',d,'assigneeBotId',b,
 'entry',e,'handoff',h) ORDER BY i),a.leader,'组织初始分工' FROM (
 SELECT * FROM (VALUES
 (1,'goal','目标澄清与分工','确认目标、边界和验收标准',a.leader,'已收到任务','确认分工和验收标准'),
 (2,'build',CASE WHEN workers=15 THEN '目标澄清与方案执行' ELSE '方案与执行交付' END,
  '按授权执行并记录依据',CASE WHEN workers>=3 THEN roster[1] ELSE coalesce(roster[2],a.leader) END,
  CASE WHEN workers=15 THEN '已收到任务' ELSE '分工已确认' END,'提交成果与证据'),
 (workers+3,'verify','独立复核与把关','由独立复核人核对证据，不通过则退回',CASE WHEN workers>=3 THEN roster[workers] ELSE coalesce(roster[1],a.leader) END,'成果已提交','提交复核结论并请负责人签收'),
 (workers+4,'deliver','汇总签收与归档','核对签收记录并归档',a.leader,'已复核并签收','交付并归档')
 ) base(i,k,n,d,b,e,h) WHERE i<>1 OR workers<15
 UNION ALL
 SELECT j+1,'build-'||j,'协作交付 · '||j,'接续上一环节并补充交付证据',roster[j],'已收到上一步成果','提交协作成果与证据'
 FROM generate_series(2,workers-1) j
 ) n(i,k,n,d,b,e,h) ON CONFLICT DO NOTHING;
 IF FOUND THEN
 INSERT INTO torchling_governance.workflow_human_gates(org,space_id,team,workflow_id,edition,node_id,reviewer_ref)
 VALUES(a.org,a.space_id,p_team,p_team,1,'verify',a.owner_id);
 END IF;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.wf_init(uuid) FROM PUBLIC;
COMMIT;
