-- psql, disposable PostgreSQL 15 fixture administrator only.
\set ON_ERROR_STOP on
SELECT 1/(inet_server_addr()='127.0.0.1' AND current_database() LIKE 'test_%'
 AND current_setting('server_version_num')::int/10000=15 AND current_setting('port')::int NOT IN (53134,54134,55434,56134))::int AS isolated;
BEGIN;
SET LOCAL search_path=pg_catalog,torchling_governance,public;
SELECT 1/(count(*)=11)::int AS force_owner_and_acl FROM pg_class c JOIN pg_roles r ON r.oid=c.relowner
WHERE c.relnamespace='torchling_governance'::regnamespace AND c.relname IN ('a_cross_org_workflows','a_cross_org_workflow_layouts','a_cross_org_space_consents','a_cross_space_edge_grants','a_cross_org_audit_events','a_cross_space_block_events','a_cross_org_workflow_runs','a_cross_org_run_master_payloads','a_cross_org_run_deliveries','a_cross_org_run_delivery_payloads','a_cross_org_run_idempotency')
 AND r.rolname='tl_stage_a_migrator' AND NOT r.rolsuper AND NOT r.rolbypassrls
 AND has_schema_privilege(r.oid,c.relnamespace,'USAGE') AND NOT has_schema_privilege(r.oid,c.relnamespace,'CREATE')
 AND c.relrowsecurity AND c.relforcerowsecurity
 AND NOT EXISTS (SELECT FROM aclexplode(c.relacl) a WHERE a.grantee IN (0,'rakazo_stage_a_billing'::regrole,'rakazo_stage_a_evolution'::regrole))
 AND has_table_privilege('rakazo_app',c.oid,'SELECT') AND has_table_privilege('rakazo_app',c.oid,'INSERT')
 AND NOT has_table_privilege('rakazo_app',c.oid,'UPDATE,TRUNCATE,REFERENCES,TRIGGER')
 AND has_table_privilege('rakazo_app',c.oid,'DELETE')=(c.relname='a_cross_space_edge_grants');
INSERT INTO public.organization(id,name,slug,"createdAt") VALUES('cwfo','CWF','cwfo',now()),('other','Other','other',now());
INSERT INTO public."user"(id,name,email,"updatedAt")
 SELECT k,k,k||'@example.invalid',now() FROM unnest(ARRAY['aa','bb','cc','uu','vv','ww','ex','xx','boss']) k;
INSERT INTO public.member(id,"organizationId","userId",role,"createdAt")
 SELECT id,CASE WHEN id='ex' THEN 'other' ELSE 'cwfo' END,id,CASE WHEN id='boss' THEN 'admin' ELSE 'member' END,now()
 FROM public."user" WHERE id IN ('aa','bb','cc','uu','vv','ww','ex','xx','boss');
INSERT INTO public.spaces(id,name,"organizationId") SELECT k,k,'cwfo' FROM unnest(ARRAY['sa','sb','sc','sd']) k;
INSERT INTO public.space_members(id,"organizationId","spaceId","userId",role,"createdAt")
 SELECT u,'cwfo',s,u,r,now() FROM (VALUES ('aa','sa','owner'),('bb','sb','owner'),('cc','sc','owner'),
 ('uu','sa','member'),('vv','sb','member'),('ww','sc','member'),('boss','sd','owner')) m(u,s,r);
INSERT INTO public.bots(id,"spaceId","userId",name,color,"updatedAt")
 SELECT 'bot-'||k,'s'||k,k||k,k,'#abcdef',now() FROM unnest(ARRAY['a','b','c']) k;
INSERT INTO ai_organizations(id,org,owner_id,space_id,leader,kind,name,charter,request_id)
 SELECT ('aa000000-0000-4000-8000-00000000000'||k)::uuid,'cwfo',k||k,'s'||k,'bot-'||k,'custom',k,'test',gen_random_uuid()
 FROM unnest(ARRAY['a','b','c']) k;

CREATE ROLE cwf_constraint_probe NOLOGIN BYPASSRLS;
GRANT USAGE ON SCHEMA torchling_governance TO cwf_constraint_probe;
GRANT INSERT ON a_cross_space_edge_grants TO cwf_constraint_probe;
SET LOCAL ROLE cwf_constraint_probe;
SAVEPOINT denied;
\set ON_ERROR_STOP off
INSERT INTO a_cross_space_edge_grants VALUES(gen_random_uuid(),'cwfo','aa000000-0000-4000-8000-000000000001',1,repeat('a',64),'ab','sa','sa',ARRAY['title'],true,'test','cc');
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='23514')::int AS expected_23514;
RELEASE SAVEPOINT denied;

SET LOCAL ROLE rakazo_app;
SET LOCAL app.org_id='cwfo';
SET LOCAL app.rls_bypass='off';
SAVEPOINT reroute;
SET LOCAL app.user_id='aa'; SET LOCAL app.space_id='sa';

INSERT INTO a_cross_org_workflows(id,org,name,status,canonical_graph_json,graph_digest,involved_space_ids,created_by,updated_by,peer_expires_at)
VALUES('aa000000-0000-4000-8000-000000000002','cwfo','scope','pending_peer','{"nodes":[{"nodeId":"na","spaceId":"sa"},{"nodeId":"nb","spaceId":"sb"}],"edges":[{"edgeId":"ab","fromNodeId":"na","toNodeId":"nb"}]}',repeat('a',64),ARRAY['sa','sb'],'aa','aa',now()+interval '1 hour');
SET LOCAL app.user_id='aa'; SET LOCAL app.space_id='sa';
INSERT INTO a_cross_org_space_consents(id,org,workflow_id,auth_version,graph_digest,canonical_graph_json,involved_space_ids,space_id,decision,signer_user_id,signer_authority,current_space_ids)
SELECT gen_random_uuid(),org,id,auth_version,graph_digest,canonical_graph_json,involved_space_ids,'sa','approved','aa','space_owner',involved_space_ids FROM a_cross_org_workflows WHERE id='aa000000-0000-4000-8000-000000000002';
SET LOCAL app.user_id='bb'; SET LOCAL app.space_id='sb';
INSERT INTO a_cross_org_space_consents(id,org,workflow_id,auth_version,graph_digest,canonical_graph_json,involved_space_ids,space_id,decision,signer_user_id,signer_authority,current_space_ids)
SELECT gen_random_uuid(),org,id,auth_version,graph_digest,canonical_graph_json,involved_space_ids,'sb','approved','bb','space_owner',involved_space_ids FROM a_cross_org_workflows WHERE id='aa000000-0000-4000-8000-000000000002';
UPDATE a_cross_org_workflows SET status='active',enabled_by='bb',updated_by='bb',enabled_at=now() WHERE id='aa000000-0000-4000-8000-000000000002';
SELECT 1/(count(*)=2)::int AS b_initial_two FROM a_cross_org_space_consents WHERE workflow_id='aa000000-0000-4000-8000-000000000002';
SET LOCAL app.user_id='aa'; SET LOCAL app.space_id='sa';
UPDATE a_cross_org_workflows SET status='pending_peer',auth_version=2,updated_by='aa',canonical_graph_json='{"nodes":[{"nodeId":"na","spaceId":"sa"},{"nodeId":"nc","spaceId":"sc"}],"edges":[{"edgeId":"ac","fromNodeId":"na","toNodeId":"nc"}]}',
  graph_digest=repeat('c',64),involved_space_ids=ARRAY['sa','sc'] WHERE id='aa000000-0000-4000-8000-000000000002' AND status='active';
SET LOCAL app.user_id='bb'; SET LOCAL app.space_id='sb';
SELECT 1/(count(*)=0)::int AS b_old_zero FROM a_cross_org_space_consents WHERE workflow_id='aa000000-0000-4000-8000-000000000002' AND auth_version=1;
SET LOCAL app.user_id='aa'; SET LOCAL app.space_id='sa';
INSERT INTO a_cross_org_space_consents(id,org,workflow_id,auth_version,graph_digest,canonical_graph_json,involved_space_ids,space_id,decision,signer_user_id,signer_authority,current_space_ids)
SELECT gen_random_uuid(),org,id,auth_version,graph_digest,canonical_graph_json,involved_space_ids,'sa','approved','aa','space_owner',involved_space_ids FROM a_cross_org_workflows WHERE id='aa000000-0000-4000-8000-000000000002';
SET LOCAL app.user_id='cc'; SET LOCAL app.space_id='sc';
INSERT INTO a_cross_org_space_consents(id,org,workflow_id,auth_version,graph_digest,canonical_graph_json,involved_space_ids,space_id,decision,signer_user_id,signer_authority,current_space_ids)
SELECT gen_random_uuid(),org,id,auth_version,graph_digest,canonical_graph_json,involved_space_ids,'sc','approved','cc','space_owner',involved_space_ids FROM a_cross_org_workflows WHERE id='aa000000-0000-4000-8000-000000000002';
UPDATE a_cross_org_workflows SET status='active',enabled_by='cc',updated_by='cc',enabled_at=now() WHERE id='aa000000-0000-4000-8000-000000000002';
SELECT 1/(count(*)=1)::int AS ac_active FROM a_cross_org_workflows WHERE id='aa000000-0000-4000-8000-000000000002' AND auth_version=2 AND status='active' AND enabled_by='cc';
SELECT 1/(count(*)=2)::int AS c_current_two FROM a_cross_org_space_consents WHERE workflow_id='aa000000-0000-4000-8000-000000000002' AND auth_version=2;
SET LOCAL app.user_id='bb'; SET LOCAL app.space_id='sb';
SELECT 1/(count(*)=0)::int AS b_all_zero FROM a_cross_org_space_consents WHERE workflow_id='aa000000-0000-4000-8000-000000000002';
SET LOCAL app.user_id='boss'; SET LOCAL app.space_id='sd';
SELECT 1/(count(*)=4 AND count(*) FILTER (WHERE involved_space_ids=ARRAY['sa','sb'] AND current_space_ids=ARRAY['sa','sc'] AND canonical_graph_json='{"nodes":[{"nodeId":"na","spaceId":"sa"},{"nodeId":"nb","spaceId":"sb"}],"edges":[{"edgeId":"ab","fromNodeId":"na","toNodeId":"nb"}]}'::jsonb)=2)::int AS admin_four_preserved FROM a_cross_org_space_consents WHERE workflow_id='aa000000-0000-4000-8000-000000000002';
ROLLBACK TO SAVEPOINT reroute;
RELEASE SAVEPOINT reroute;
SET LOCAL app.user_id='aa'; SET LOCAL app.space_id='sa';

INSERT INTO a_cross_org_workflows(id,org,name,status,canonical_graph_json,graph_digest,involved_space_ids,created_by,updated_by,peer_expires_at)
VALUES('aa000000-0000-4000-8000-000000000001','cwfo','test','pending_peer',
'{"nodes":[{"nodeId":"na","spaceId":"sa","initiatorPolicy":{"mode":"designated_principals","principalIds":["uu","bot-a"]}},{"nodeId":"nb","spaceId":"sb"},{"nodeId":"nc","spaceId":"sc"}],
 "edges":[{"edgeId":"ab","fromNodeId":"na","toNodeId":"nb","requireReview":true,"contract":"test","allowedFields":["title"]},{"edgeId":"bc","fromNodeId":"nb","toNodeId":"nc","requireReview":true,"contract":"test","allowedFields":["title"]}]}',
repeat('a',64),ARRAY['sa','sb','sc'],'aa','aa',now()+interval '1 hour');
INSERT INTO a_cross_org_workflow_layouts VALUES('aa000000-0000-4000-8000-000000000001','cwfo',1,'{}','aa');
INSERT INTO a_cross_org_audit_events(event_id,org,workflow_id,actor_user_id,action,summary_zh) VALUES(gen_random_uuid(),'cwfo','aa000000-0000-4000-8000-000000000001','aa','flow_created','test');
SAVEPOINT denied;
\set ON_ERROR_STOP off
INSERT INTO a_cross_org_audit_events(event_id,org,workflow_id,actor_user_id,action,summary_zh) VALUES(gen_random_uuid(),'cwfo','aa000000-0000-4000-8000-000000000001','aa','legacy_imported','test');
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;

SAVEPOINT denied;
\set ON_ERROR_STOP off
INSERT INTO a_cross_org_space_consents SELECT gen_random_uuid(),org,id,auth_version,graph_digest,canonical_graph_json,involved_space_ids,'sb','approved','aa','space_owner',NULL,'',clock_timestamp(),involved_space_ids FROM a_cross_org_workflows WHERE id='aa000000-0000-4000-8000-000000000001';
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;

INSERT INTO a_cross_org_space_consents SELECT gen_random_uuid(),org,id,auth_version,graph_digest,canonical_graph_json,involved_space_ids,'sa','approved','aa','space_owner',NULL,'',clock_timestamp(),involved_space_ids FROM a_cross_org_workflows WHERE id='aa000000-0000-4000-8000-000000000001';
SET LOCAL app.user_id='bb'; SET LOCAL app.space_id='sb';
INSERT INTO a_cross_org_space_consents SELECT gen_random_uuid(),org,id,auth_version,graph_digest,canonical_graph_json,involved_space_ids,'sb','approved','bb','space_owner',NULL,'',clock_timestamp(),involved_space_ids FROM a_cross_org_workflows WHERE id='aa000000-0000-4000-8000-000000000001';
SET LOCAL app.user_id='cc'; SET LOCAL app.space_id='sc';
INSERT INTO a_cross_org_space_consents SELECT gen_random_uuid(),org,id,auth_version,graph_digest,canonical_graph_json,involved_space_ids,'sc','approved','cc','space_owner',NULL,'',clock_timestamp(),involved_space_ids FROM a_cross_org_workflows WHERE id='aa000000-0000-4000-8000-000000000001';
SELECT 1/(count(*)=3)::int AS expected_rows FROM a_cross_org_space_consents ;

SAVEPOINT expired;
UPDATE a_cross_org_workflows SET peer_expires_at=now(),updated_by='cc';
SAVEPOINT denied;
\set ON_ERROR_STOP off
UPDATE a_cross_org_workflows SET status='active',enabled_by='cc',updated_by='cc',enabled_at=now() WHERE id='aa000000-0000-4000-8000-000000000001';
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;

ROLLBACK TO expired;
SAVEPOINT transfer;
RESET ROLE;
UPDATE ai_organizations SET owner_id='uu' WHERE org='cwfo' AND space_id='sa';
SET LOCAL ROLE rakazo_app;
SAVEPOINT denied;
\set ON_ERROR_STOP off
UPDATE a_cross_org_workflows SET status='active',enabled_by='cc',updated_by='cc',enabled_at=now() WHERE id='aa000000-0000-4000-8000-000000000001';
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;

ROLLBACK TO transfer;
UPDATE a_cross_org_workflows SET status='active',enabled_by='cc',updated_by='cc',enabled_at=now() WHERE id='aa000000-0000-4000-8000-000000000001';
SAVEPOINT denied;
\set ON_ERROR_STOP off
INSERT INTO a_cross_space_edge_grants VALUES(gen_random_uuid(),'cwfo','aa000000-0000-4000-8000-000000000001',1,repeat('a',64),'ab','sb','sa',ARRAY['title'],true,'test','cc');
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;

SAVEPOINT denied;
\set ON_ERROR_STOP off
INSERT INTO a_cross_space_edge_grants VALUES(gen_random_uuid(),'cwfo','aa000000-0000-4000-8000-000000000001',1,repeat('a',64),'ab','sa','sb',ARRAY['summary','title'],true,'test','cc');
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;

INSERT INTO a_cross_space_edge_grants VALUES(gen_random_uuid(),'cwfo','aa000000-0000-4000-8000-000000000001',1,repeat('a',64),'ab','sa','sb',ARRAY['title'],true,'test','cc');
INSERT INTO a_cross_space_edge_grants VALUES(gen_random_uuid(),'cwfo','aa000000-0000-4000-8000-000000000001',1,repeat('a',64),'bc','sb','sc',ARRAY['title'],true,'test','cc');
SELECT 1/(count(*)=2)::int AS expected_rows FROM a_cross_space_edge_grants ;

SET LOCAL app.user_id='bb'; SET LOCAL app.space_id='sb';

UPDATE a_cross_org_workflow_layouts SET layout_json='{"na":{"x":12,"y":32}}',layout_revision=2,updated_by='bb';
SELECT 1/(count(*)=1)::int AS expected_rows FROM a_cross_org_workflow_layouts WHERE layout_revision=2;

SELECT 1/(count(*)=1)::int AS expected_rows FROM a_cross_org_workflows WHERE enabled_by='cc' AND enabled_at=now();

SET LOCAL app.user_id='aa'; SET LOCAL app.space_id='sa';

INSERT INTO a_cross_org_workflow_runs(id,org,workflow_id,workflow_auth_version,graph_digest,effective_auth_version,effective_graph_digest,graph_snapshot,starter_user_id,starter_space_id,starter_bot_id,start_node_id,title,active_node_ids,state) SELECT gen_random_uuid(),org,id,1,graph_digest,1,graph_digest,canonical_graph_json,'aa','sa','bot-a','na','task',ARRAY['na'],'running' FROM a_cross_org_workflows WHERE id='aa000000-0000-4000-8000-000000000001';
SET LOCAL app.user_id='uu'; SET LOCAL app.space_id='sa';

SAVEPOINT denied;
\set ON_ERROR_STOP off
INSERT INTO a_cross_org_workflow_runs(id,org,workflow_id,workflow_auth_version,graph_digest,effective_auth_version,effective_graph_digest,graph_snapshot,starter_user_id,starter_space_id,starter_bot_id,start_node_id,title,active_node_ids,state) SELECT 'aa000000-0000-4000-8000-000000000002',org,id,1,graph_digest,1,graph_digest,canonical_graph_json,'uu','sa','bot-a','na','task',ARRAY['na'],'running' FROM a_cross_org_workflows WHERE id='aa000000-0000-4000-8000-000000000001';
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;

INSERT INTO a_cross_org_workflow_runs(id,org,workflow_id,workflow_auth_version,graph_digest,effective_auth_version,effective_graph_digest,graph_snapshot,starter_user_id,starter_space_id,starter_bot_id,start_node_id,title,active_node_ids,state) SELECT 'aa000000-0000-4000-8000-000000000002',org,id,1,graph_digest,1,graph_digest,canonical_graph_json,'uu','sa',NULL,'na','task',ARRAY['na'],'running' FROM a_cross_org_workflows WHERE id='aa000000-0000-4000-8000-000000000001';
INSERT INTO a_cross_org_run_master_payloads VALUES('cwfo','aa000000-0000-4000-8000-000000000002','uu','sa','{"title":"private"}');
UPDATE a_cross_org_workflow_runs SET revision=2,active_node_ids=ARRAY['nb'] WHERE id='aa000000-0000-4000-8000-000000000002';
SET LOCAL app.user_id='vv'; SET LOCAL app.space_id='sb';

SAVEPOINT denied;
\set ON_ERROR_STOP off
INSERT INTO a_cross_org_run_deliveries(id,org,workflow_id,run_id,workflow_auth_version,graph_digest,edge_id,from_node_id,to_node_id,source_space_id,target_space_id,idempotency_key,allowed_fields,require_review,approval_state,delivery_state,actor_user_id) VALUES('aa000000-0000-4000-8000-000000000003','cwfo','aa000000-0000-4000-8000-000000000001','aa000000-0000-4000-8000-000000000002',1,repeat('a',64),'bc','nb','nc','sb','sc',gen_random_uuid(),ARRAY['title'],true,'approved','pending_review','vv');
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;

INSERT INTO a_cross_org_run_deliveries(id,org,workflow_id,run_id,workflow_auth_version,graph_digest,edge_id,from_node_id,to_node_id,source_space_id,target_space_id,idempotency_key,allowed_fields,require_review,approval_state,delivery_state,actor_user_id) VALUES('aa000000-0000-4000-8000-000000000003','cwfo','aa000000-0000-4000-8000-000000000001','aa000000-0000-4000-8000-000000000002',1,repeat('a',64),'bc','nb','nc','sb','sc',gen_random_uuid(),ARRAY['title'],true,'pending','pending_review','vv');
SAVEPOINT denied;
\set ON_ERROR_STOP off
INSERT INTO a_cross_org_run_delivery_payloads VALUES('cwfo','aa000000-0000-4000-8000-000000000003','sb','sc','{"artifactRef":"x","artifact_ref":"x"}');
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;

SAVEPOINT denied;
\set ON_ERROR_STOP off
INSERT INTO a_cross_org_run_delivery_payloads VALUES('cwfo','aa000000-0000-4000-8000-000000000003','sb','sc','{"private":"x"}');
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;

INSERT INTO a_cross_org_run_delivery_payloads VALUES('cwfo','aa000000-0000-4000-8000-000000000003','sb','sc','{"title":"private"}');
SELECT 1/(count(*)=1)::int AS expected_rows FROM a_cross_org_run_delivery_payloads ;

SET LOCAL app.user_id='cc'; SET LOCAL app.space_id='sc';

SELECT 1/(count(*)=0)::int AS expected_rows FROM a_cross_org_run_master_payloads ;

SAVEPOINT success;
UPDATE a_cross_org_run_deliveries SET approval_state='approved',delivery_state='delivered',approved_at=now(),approved_by='cc' WHERE id='aa000000-0000-4000-8000-000000000003';
SELECT 1/(count(*)=1)::int AS expected_rows FROM a_cross_org_run_deliveries WHERE approval_state='approved';

UPDATE a_cross_org_workflow_runs SET revision=3,active_node_ids=ARRAY['nc'] WHERE id='aa000000-0000-4000-8000-000000000002';
SET LOCAL app.user_id='ww'; SET LOCAL app.space_id='sc';

UPDATE a_cross_org_workflow_runs SET revision=4,state='completed',active_node_ids='{}' WHERE id='aa000000-0000-4000-8000-000000000002';
SELECT 1/(count(*)=1)::int AS expected_rows FROM a_cross_org_workflow_runs WHERE state='completed';

INSERT INTO a_cross_org_run_idempotency VALUES('cwfo','ww','aa000000-0000-4000-8000-000000000002','complete_node','nc',gen_random_uuid(),repeat('b',64),200,'{}');
ROLLBACK TO success;
SET LOCAL app.user_id='aa'; SET LOCAL app.space_id='sa';

INSERT INTO a_cross_space_block_events(event_id,org,actor_user_id,source_space_id,entry_point,reason_code,summary_zh,dedupe_key)
VALUES(gen_random_uuid(),'cwfo','aa','sa','workflow_api','DENIED','test','test');
SELECT 1/(count(*)=0)::int AS expected_rows FROM a_cross_org_run_delivery_payloads ;

DELETE FROM a_cross_space_edge_grants WHERE workflow_id='aa000000-0000-4000-8000-000000000001';
SELECT 1/(count(*)=0)::int AS expected_rows FROM a_cross_space_edge_grants ;

UPDATE a_cross_org_workflow_runs SET revision=revision+1,state='paused_by_revoke',pause_reason='workflow_paused';
UPDATE a_cross_org_run_deliveries SET delivery_state='paused_by_revoke';
UPDATE a_cross_org_workflows SET status='paused',updated_by='aa',paused_at=now();
SELECT 1/(count(*)=1)::int AS expected_rows FROM a_cross_org_run_deliveries WHERE delivery_state='paused_by_revoke';

SELECT 1/(count(*)=2)::int AS expected_rows FROM a_cross_org_workflow_runs WHERE state='paused_by_revoke';

SELECT 1/(count(*)=0)::int AS expected_rows FROM a_cross_org_run_delivery_payloads ;

SET LOCAL app.user_id='cc'; SET LOCAL app.space_id='sc';

SAVEPOINT denied;
\set ON_ERROR_STOP off
UPDATE a_cross_org_run_deliveries SET approval_state='approved',delivery_state='delivered',approved_at=now(),approved_by='cc' WHERE id='aa000000-0000-4000-8000-000000000003';
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;

SAVEPOINT denied;
\set ON_ERROR_STOP off
TRUNCATE a_cross_org_workflows;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
DELETE FROM a_cross_org_workflows WHERE false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
TRUNCATE a_cross_org_workflow_layouts;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
DELETE FROM a_cross_org_workflow_layouts WHERE false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
TRUNCATE a_cross_org_space_consents;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
DELETE FROM a_cross_org_space_consents WHERE false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
UPDATE a_cross_org_space_consents SET org=org WHERE false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
TRUNCATE a_cross_space_edge_grants;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
UPDATE a_cross_space_edge_grants SET org=org WHERE false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
TRUNCATE a_cross_org_audit_events;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
DELETE FROM a_cross_org_audit_events WHERE false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
UPDATE a_cross_org_audit_events SET org=org WHERE false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
TRUNCATE a_cross_space_block_events;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
DELETE FROM a_cross_space_block_events WHERE false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
UPDATE a_cross_space_block_events SET org=org WHERE false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
TRUNCATE a_cross_org_workflow_runs;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
DELETE FROM a_cross_org_workflow_runs WHERE false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
TRUNCATE a_cross_org_run_master_payloads;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
DELETE FROM a_cross_org_run_master_payloads WHERE false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
UPDATE a_cross_org_run_master_payloads SET org=org WHERE false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
TRUNCATE a_cross_org_run_deliveries;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
DELETE FROM a_cross_org_run_deliveries WHERE false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
TRUNCATE a_cross_org_run_delivery_payloads;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
DELETE FROM a_cross_org_run_delivery_payloads WHERE false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
UPDATE a_cross_org_run_delivery_payloads SET org=org WHERE false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
TRUNCATE a_cross_org_run_idempotency;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
DELETE FROM a_cross_org_run_idempotency WHERE false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
SAVEPOINT denied;
\set ON_ERROR_STOP off
UPDATE a_cross_org_run_idempotency SET org=org WHERE false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
DO $test$ DECLARE item text; n int; actor text; BEGIN
FOREACH actor IN ARRAY ARRAY['xx','ex','aa','uu','vv'] LOOP
RESET ROLE;
IF actor IN ('aa','vv') THEN UPDATE public."user" SET "deactivatedAt"=now() WHERE id=actor; END IF;
IF actor='uu' THEN DELETE FROM public.member WHERE "userId"=actor; END IF;
SET LOCAL ROLE rakazo_app;
PERFORM set_config('app.user_id',actor,true);
FOREACH item IN ARRAY ARRAY['a_cross_org_workflows','a_cross_org_workflow_layouts','a_cross_org_space_consents','a_cross_space_edge_grants','a_cross_org_audit_events','a_cross_space_block_events','a_cross_org_workflow_runs','a_cross_org_run_master_payloads','a_cross_org_run_deliveries','a_cross_org_run_delivery_payloads','a_cross_org_run_idempotency'] LOOP
EXECUTE format('SELECT count(*) FROM %I',item) INTO n; IF n<>0 THEN RAISE EXCEPTION 'Visible to %: %',actor,item; END IF;
END LOOP;END LOOP;END $test$;
SET LOCAL ROLE tl_stage_a_migrator; SET LOCAL app.cwf_legacy_import='on';
SAVEPOINT denied;
\set ON_ERROR_STOP off
INSERT INTO a_cross_org_audit_events(event_id,org,workflow_id,actor_user_id,action,summary_zh) VALUES(gen_random_uuid(),'cwfo','aa000000-0000-4000-8000-000000000001','aa','legacy_imported','test');
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
INSERT INTO a_cross_org_workflows(id,org,name,legacy_source_id,imported_by,created_by,updated_by,canonical_graph_json,graph_digest,involved_space_ids) VALUES(gen_random_uuid(),'cwfo','old',gen_random_uuid(),'aa','aa','aa','{}',repeat('a',64),ARRAY['sa','sb']);
SELECT 1/(count(*)=1)::int AS expected_rows FROM a_cross_org_workflows ;
SET LOCAL app.cwf_legacy_import='off';
SELECT 1/(count(*)=0)::int AS expected_rows FROM a_cross_org_workflows ;
SAVEPOINT denied;
\set ON_ERROR_STOP off
INSERT INTO a_cross_org_workflows(id,org,name,legacy_source_id,imported_by,created_by,updated_by,canonical_graph_json,graph_digest,involved_space_ids) VALUES(gen_random_uuid(),'cwfo','old',gen_random_uuid(),'aa','aa','aa','{}',repeat('a',64),ARRAY['sa','sb']);
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT denied;
SELECT 1/(:'actual'='42501')::int AS expected_42501;
RELEASE SAVEPOINT denied;
ROLLBACK;
SELECT 1/(count(*)=0)::int AS zero_residue FROM public.organization WHERE id='cwfo';
