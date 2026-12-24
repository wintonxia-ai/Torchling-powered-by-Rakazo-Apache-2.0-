-- 建议源仓追加为 yansheng/governance/prod-install/50-external-public-wf-init-fix.sql
-- Run as tlowner.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL search_path=pg_catalog,pg_temp;

CREATE OR REPLACE FUNCTION torchling_governance.wf_init(p_team uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE a torchling_governance.ai_organizations; roster text[];
BEGIN
 SELECT * INTO a FROM torchling_governance.ai_organizations WHERE id=p_team;
 IF NOT FOUND OR a.service_scope <> 'internal' OR EXISTS(SELECT FROM torchling_governance.ai_org_internal_workflows WHERE team=p_team) THEN RETURN; END IF;
 SELECT array_agg(m.bot ORDER BY m.bot) INTO roster FROM torchling_governance.ai_org_members m
 JOIN public.bots b ON b.id=m.bot AND b."spaceId"=a.space_id AND b."userId"=a.owner_id AND b."archivedAt" IS NULL
 WHERE m.ai_org=p_team AND m.bot<>a.leader AND m.link_space_id IS NULL;
 INSERT INTO torchling_governance.ai_org_internal_workflows(team,version,nodes,author,reason)
 SELECT p_team,1,jsonb_agg(jsonb_build_object('nodeId',k,'name',n,'duty',d,'assigneeBotId',b,
 'entry',e,'handoff',h) ORDER BY i),a.leader,'组织初始分工' FROM (VALUES
 (1,'goal','目标澄清与分工','确认目标、边界和验收标准',a.leader,'已收到任务','确认分工和验收标准'),
 (2,'build','方案与执行交付','按授权执行并记录依据',coalesce(roster[2],a.leader),'分工已确认','提交成果与证据'),
 (3,'verify','独立复核与把关','由独立复核人核对证据，不通过则退回',coalesce(roster[1],a.leader),'成果已提交','提交复核结论并请负责人签收'),
 (4,'deliver','汇总签收与归档','核对签收记录并归档',a.leader,'已复核并签收','交付并归档')
 ) n(i,k,n,d,b,e,h) ON CONFLICT DO NOTHING;
 IF FOUND THEN
 INSERT INTO torchling_governance.workflow_human_gates(org,space_id,team,workflow_id,edition,node_id,reviewer_ref)
 VALUES(a.org,a.space_id,p_team,p_team,1,'verify',a.owner_id);
 END IF;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.wf_init(uuid) FROM PUBLIC;
COMMIT;
