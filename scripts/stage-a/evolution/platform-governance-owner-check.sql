\set ON_ERROR_STOP on
\encoding UTF8
SELECT current_user AS admin,current_database() AS db,
 1/((inet_server_addr()='127.0.0.1'::inet AND current_setting('server_version_num')::int/10000=15
 AND current_database() ~ '^(ep_|test_|torchling_test_)' AND current_user=session_user AND current_setting('port') NOT IN ('55434','56134','53134','54134'))::int) AS isolated
\gset
SET search_path=torchling_governance,public;
\echo Phase 0 - committed synthetic parents
SELECT jsonb_build_array((SELECT count(*) FROM public.spaces),(SELECT count(*) FROM public.space_members),(SELECT count(*) FROM public.space_setting_overrides),(SELECT count(*) FROM public.memory_documents),(SELECT count(*) FROM public.notification_preferences),(SELECT count(*) FROM public.bots),(SELECT count(*) FROM public.threads),(SELECT count(*) FROM public.agent_imports),(SELECT count(*) FROM public.computers),(SELECT count(*) FROM ai_organizations),(SELECT count(*) FROM ai_org_members),(SELECT count(*) FROM workflow_coordinators),(SELECT count(*) FROM private_bot_positions),(SELECT count(*) FROM ai_org_internal_workflows),(SELECT count(*) FROM a_position_version),(SELECT count(*) FROM a_event WHERE kind='confirm')) AS initial \gset
BEGIN;
SELECT 1/((NOT EXISTS(SELECT FROM public.organization WHERE id LIKE 'pgpa-%') AND NOT EXISTS(SELECT FROM public."user" WHERE id LIKE 'pgpa-%'))::int) AS reserved;
INSERT INTO public.organization(id,name,slug,"createdAt") SELECT v,v,v,now() FROM unnest(ARRAY['pgpa-org','pgpa-other']) v;
CREATE TEMP TABLE people AS SELECT u,CASE WHEN u='pgpa-away' THEN 'pgpa-other' ELSE 'pgpa-org' END AS o FROM unnest(ARRAY['pgpa-admin','pgpa-member','pgpa-away']) u;
INSERT INTO public."user"(id,name,email,"updatedAt") SELECT u,u,u||'@example.invalid',now() FROM people;
INSERT INTO public.member(id,"organizationId","userId",role,"createdAt") SELECT u,o,u,CASE WHEN u='pgpa-member' THEN 'member' ELSE 'admin' END,now() FROM people;
INSERT INTO public.session(id,token,"userId","activeOrganizationId","expiresAt","updatedAt") SELECT u,gen_random_uuid()::text,u,o,now()+interval '6 hours',now() FROM people;
INSERT INTO public.spaces(id,"organizationId",name,"createdByUserId") SELECT u||v,o,u||v,u FROM people CROSS JOIN unnest(ARRAY['-home','-team','-default']) v;
INSERT INTO public.space_members(id,"organizationId","spaceId","userId",role,"createdAt") SELECT id,"organizationId",id,"createdByUserId",'owner',now() FROM public.spaces WHERE id LIKE 'pgpa-%';
INSERT INTO public.bots(id,"spaceId","userId",name,color,"updatedAt") SELECT id||'-bot',id,"createdByUserId",id,'#abcdef',now() FROM public.spaces WHERE id LIKE 'pgpa-%';
INSERT INTO public.threads(id,"spaceId","userId","botId") SELECT "spaceId"||'-thread',"spaceId","userId",id FROM public.bots WHERE id LIKE 'pgpa-%';
INSERT INTO personal_workspaces(org,uid,space,main_bot) SELECT o,u,u||'-home',u||'-home-bot' FROM people;
INSERT INTO ai_organizations(id,org,owner_id,space_id,leader,kind,is_default,name,charter,request_id)
 SELECT overlay(overlay(md5(u||v) placing '4' from 13 for 1) placing 'a' from 17 for 1)::uuid,o,u,u||v,u||v||'-bot',CASE WHEN v='-default' THEN 'evolution' ELSE 'custom' END,v='-default',u||v,'初始纲领',gen_random_uuid()
 FROM people CROSS JOIN unnest(ARRAY['-team','-default']) v;
INSERT INTO ai_org_members(ai_org,bot,template_id,template_revision) SELECT id,leader,'BOT-004',1 FROM ai_organizations WHERE org LIKE 'pgpa-%';
INSERT INTO a_governance_rollout(org,space_id,enabled,updated_by) SELECT o,u||'-home',true,u FROM people;
INSERT INTO a_evolution_rollout(org,space_id,ai_org_id,enabled,allowed_kinds,updated_by) SELECT org,space_id,id,true,ARRAY['org_charter'],owner_id FROM ai_organizations WHERE org LIKE 'pgpa-%';
COMMIT;

BEGIN;
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,diff_summary,diff_digest,idempotency_key,expires_at,scope_kind,admin_epoch)
 VALUES('77777777-0000-4000-8000-000000000001'::uuid,'pgpa-org','pgpa-admin-home',NULL,'pgpa-admin-home-thread','run','1','create_ai_org','target-1','pgpa-admin','pgpa-admin-home-bot','pgpa-admin','pgpa-admin','1',repeat('a',64),'{}',repeat('a',64),'{}',repeat('a',64),'77777777-0000-4000-8000-000000000001'::uuid,now()+interval '1 hour','personal_home',NULL);
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,diff_summary,diff_digest,idempotency_key,expires_at,scope_kind,admin_epoch)
 VALUES('77777777-0000-4000-8000-000000000002'::uuid,'pgpa-org','pgpa-admin-home',NULL,'pgpa-admin-home-thread','run','2','create_ai_org','target-2','pgpa-admin','pgpa-admin-home-bot','pgpa-admin','pgpa-admin','1',repeat('a',64),'{}',repeat('a',64),'{}',repeat('a',64),'77777777-0000-4000-8000-000000000002'::uuid,now()+interval '1 hour','personal_home',NULL);
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,diff_summary,diff_digest,idempotency_key,expires_at,scope_kind,admin_epoch)
 VALUES('77777777-0000-4000-8000-000000000003'::uuid,'pgpa-org','pgpa-admin-home','08d94998-e16d-4e97-a55b-fdfead8b5810'::uuid,'pgpa-admin-home-thread','run','3','org_charter','target-3','pgpa-admin','pgpa-admin-home-bot','pgpa-admin','pgpa-admin','1',repeat('a',64),'{}',repeat('a',64),'{}',repeat('a',64),'77777777-0000-4000-8000-000000000003'::uuid,now()+interval '1 hour','personal_home',NULL);
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,diff_summary,diff_digest,idempotency_key,expires_at,scope_kind,admin_epoch)
 VALUES('77777777-0000-4000-8000-000000000004'::uuid,'pgpa-org','pgpa-admin-home','08d94998-e16d-4e97-a55b-fdfead8b5810'::uuid,'pgpa-admin-home-thread','run','4','org_charter','target-4','pgpa-admin','pgpa-admin-home-bot','pgpa-admin','pgpa-admin','1',repeat('a',64),'{}',repeat('a',64),'{}',repeat('a',64),'77777777-0000-4000-8000-000000000004'::uuid,now()+interval '1 hour','personal_home',NULL);
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,diff_summary,diff_digest,idempotency_key,expires_at,scope_kind,admin_epoch)
 VALUES('77777777-0000-4000-8000-000000000005'::uuid,'pgpa-org','pgpa-admin-home',NULL,'pgpa-admin-home-thread','run','5','enterprise_standard','target-5','pgpa-admin','pgpa-admin-home-bot','pgpa-admin','pgpa-admin','0',repeat('a',64),'{}',repeat('a',64),'{}',repeat('a',64),'77777777-0000-4000-8000-000000000005'::uuid,now()+interval '1 hour','personal_home',1);
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,diff_summary,diff_digest,idempotency_key,expires_at,scope_kind,admin_epoch)
 VALUES('77777777-0000-4000-8000-000000000006'::uuid,'pgpa-org','pgpa-admin-home',NULL,'pgpa-admin-home-thread','run','6','enterprise_standard','target-6','pgpa-admin','pgpa-admin-home-bot','pgpa-admin','pgpa-admin','1',repeat('a',64),'{}',repeat('a',64),'{}',repeat('a',64),'77777777-0000-4000-8000-000000000006'::uuid,now()+interval '1 hour','personal_home',1);
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,diff_summary,diff_digest,idempotency_key,expires_at,scope_kind,admin_epoch)
 VALUES('77777777-0000-4000-8000-000000000007'::uuid,'pgpa-org','pgpa-admin-home','ee035917-161b-4a37-a789-a1d7a882e3ca'::uuid,'pgpa-admin-home-thread','run','7','org_charter','target-7','pgpa-admin','pgpa-admin-home-bot','pgpa-admin','pgpa-admin','1',repeat('a',64),'{}',repeat('a',64),'{}',repeat('a',64),'77777777-0000-4000-8000-000000000007'::uuid,now()+interval '1 hour','personal_home',NULL);
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,diff_summary,diff_digest,idempotency_key,expires_at,scope_kind,admin_epoch)
 VALUES('77777777-0000-4000-8000-000000000008'::uuid,'pgpa-org','pgpa-admin-home',NULL,'pgpa-admin-home-thread','run','8','enterprise_standard','target-8','pgpa-admin','pgpa-admin-home-bot','pgpa-admin','pgpa-admin','1',repeat('a',64),'{}',repeat('a',64),'{}',repeat('a',64),'77777777-0000-4000-8000-000000000008'::uuid,now()+interval '1 hour','personal_home',1);
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,diff_summary,diff_digest,idempotency_key,expires_at,scope_kind,admin_epoch)
 VALUES('77777777-0000-4000-8000-000000000009'::uuid,'pgpa-org','pgpa-admin-home',NULL,'pgpa-admin-home-thread','run','9','enterprise_standard','target-9','pgpa-admin','pgpa-admin-home-bot','pgpa-admin','pgpa-admin','1',repeat('a',64),'{}',repeat('a',64),'{}',repeat('a',64),'77777777-0000-4000-8000-000000000009'::uuid,now()+interval '1 hour','personal_home',1);
COMMIT;
\echo Phase 1 - ownership and scoped privileges
SELECT 1/(((SELECT count(*)=4 FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relname IN ('a_evolution_proposals','a_evolution_decisions','a_governance_rollout','a_enterprise_admin_epochs') AND relowner='tl_stage_a_migrator'::regrole AND relrowsecurity AND relforcerowsecurity)
 AND has_schema_privilege('tl_stage_a_migrator','torchling_governance','USAGE') AND NOT has_schema_privilege('tl_stage_a_migrator','torchling_governance','CREATE'))::int) AS ownership;
SELECT 1/(((SELECT count(*)=3 FROM pg_class c JOIN pg_policy p ON p.polrelid=c.oid WHERE p.polname='evolution_legacy' AND c.relname IN ('ai_organizations','ai_org_changes','enterprise_standard_versions') AND c.relrowsecurity))::int) AS legacy;
SELECT 1/((NOT EXISTS(SELECT FROM unnest(ARRAY['public.session','public."user"','public.member','public.organization','a_evolution_decisions','a_governance_rollout','a_enterprise_admin_epochs','public.memory_documents']) t WHERE has_any_column_privilege('rakazo_stage_a_evolution',t,'UPDATE')))::int) AS no_row_lock;
SELECT jsonb_build_array((SELECT count(*) FROM public.spaces),(SELECT count(*) FROM public.space_members),(SELECT count(*) FROM public.space_setting_overrides),(SELECT count(*) FROM public.memory_documents),(SELECT count(*) FROM public.notification_preferences),(SELECT count(*) FROM public.bots),(SELECT count(*) FROM public.threads),(SELECT count(*) FROM public.agent_imports),(SELECT count(*) FROM public.computers),(SELECT count(*) FROM ai_organizations),(SELECT count(*) FROM ai_org_members),(SELECT count(*) FROM workflow_coordinators),(SELECT count(*) FROM private_bot_positions),(SELECT count(*) FROM ai_org_internal_workflows),(SELECT count(*) FROM a_position_version),(SELECT count(*) FROM a_event WHERE kind='confirm')) AS fixtures \gset
\echo Phase 2 - independent tenant submission
\connect :db rakazo_app
BEGIN;
SET LOCAL search_path=torchling_governance,public;
SELECT set_config('app.org_id','pgpa-org',true),set_config('app.space_id','pgpa-admin-home',true),set_config('app.user_id','pgpa-admin',true),set_config('app.rls_bypass','off',true);
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,diff_summary,diff_digest,idempotency_key,expires_at,scope_kind,admin_epoch)
 VALUES('77777777-0000-4000-8000-000000000011'::uuid,'pgpa-org','pgpa-admin-home',NULL,'pgpa-admin-home-thread','run','11','create_ai_org','target-11','pgpa-admin','pgpa-admin-home-bot','pgpa-admin','pgpa-admin','1',repeat('a',64),'{}',repeat('a',64),'{}',repeat('a',64),'77777777-0000-4000-8000-000000000011'::uuid,now()+interval '1 hour','personal_home',NULL);
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,diff_summary,diff_digest,idempotency_key,expires_at,scope_kind,admin_epoch)
 VALUES('77777777-0000-4000-8000-000000000012'::uuid,'pgpa-org','pgpa-admin-home','08d94998-e16d-4e97-a55b-fdfead8b5810'::uuid,'pgpa-admin-home-thread','run','12','org_charter','target-12','pgpa-admin','pgpa-admin-home-bot','pgpa-admin','pgpa-admin','1',repeat('a',64),'{}',repeat('a',64),'{}',repeat('a',64),'77777777-0000-4000-8000-000000000012'::uuid,now()+interval '1 hour','personal_home',NULL);
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,diff_summary,diff_digest,idempotency_key,expires_at,scope_kind,admin_epoch)
 VALUES('77777777-0000-4000-8000-000000000013'::uuid,'pgpa-org','pgpa-admin-home',NULL,'pgpa-admin-home-thread','run','13','enterprise_standard','target-13','pgpa-admin','pgpa-admin-home-bot','pgpa-admin','pgpa-admin','1',repeat('a',64),'{}',repeat('a',64),'{}',repeat('a',64),'77777777-0000-4000-8000-000000000013'::uuid,now()+interval '1 hour','personal_home',1);
SAVEPOINT reuse;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,diff_summary,diff_digest,idempotency_key,expires_at,scope_kind,admin_epoch)
 VALUES('77777777-0000-4000-8000-000000000014'::uuid,'pgpa-org','pgpa-admin-home','ee035917-161b-4a37-a789-a1d7a882e3ca'::uuid,'pgpa-admin-home-thread','run','14','org_charter','target-14','pgpa-admin','pgpa-admin-home-bot','pgpa-admin','pgpa-admin','1',repeat('a',64),'{}',repeat('a',64),'{}',repeat('a',64),'77777777-0000-4000-8000-000000000012'::uuid,now()+interval '1 hour','personal_home',NULL);
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO reuse;
\echo reuse expected 23505 actual :got
SELECT 1/((:'got'='23505')::int) AS verified;
RELEASE reuse;
SAVEPOINT cross_target;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,diff_summary,diff_digest,idempotency_key,expires_at,scope_kind,admin_epoch)
 VALUES('77777777-0000-4000-8000-000000000015'::uuid,'pgpa-org','pgpa-admin-home','ebcbd40c-424c-4d6d-a354-267bfaeccbdb'::uuid,'pgpa-admin-home-thread','run','15','org_charter','target-15','pgpa-admin','pgpa-admin-home-bot','pgpa-admin','pgpa-admin','1',repeat('a',64),'{}',repeat('a',64),'{}',repeat('a',64),'77777777-0000-4000-8000-000000000015'::uuid,now()+interval '1 hour','personal_home',NULL);
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO cross_target;
\echo cross_target expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE cross_target;
SAVEPOINT rollout;
\set ON_ERROR_STOP off
UPDATE a_governance_rollout SET enabled=false;
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO rollout;
\echo rollout expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE rollout;
SAVEPOINT epoch;
\set ON_ERROR_STOP off
INSERT INTO a_enterprise_admin_epochs(org,user_id,epoch) VALUES('pgpa-org','pgpa-admin',2);
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO epoch;
\echo epoch expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE epoch;
SAVEPOINT tenant_close;
\set ON_ERROR_STOP off
UPDATE a_evolution_proposals SET state='confirmed';
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO tenant_close;
\echo tenant_close expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE tenant_close;
SELECT set_config('app.org_id','pgpa-org',true),set_config('app.space_id','pgpa-member-home',true),set_config('app.user_id','pgpa-member',true),set_config('app.rls_bypass','off',true);
SELECT 1/((NOT EXISTS(SELECT FROM a_evolution_proposals))::int) AS other_person;
SAVEPOINT member_standard;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,diff_summary,diff_digest,idempotency_key,expires_at,scope_kind,admin_epoch)
 VALUES('77777777-0000-4000-8000-000000000016'::uuid,'pgpa-org','pgpa-member-home',NULL,'pgpa-member-home-thread','run','16','enterprise_standard','target-16','pgpa-member','pgpa-member-home-bot','pgpa-member','pgpa-member','1',repeat('a',64),'{}',repeat('a',64),'{}',repeat('a',64),'77777777-0000-4000-8000-000000000016'::uuid,now()+interval '1 hour','personal_home',1);
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO member_standard;
\echo member_standard expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE member_standard;
SAVEPOINT member_default;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,diff_summary,diff_digest,idempotency_key,expires_at,scope_kind,admin_epoch)
 VALUES('77777777-0000-4000-8000-000000000017'::uuid,'pgpa-org','pgpa-member-home','6ed78499-28b7-49f4-a13d-d41ca507ba5c'::uuid,'pgpa-member-home-thread','run','17','org_charter','target-17','pgpa-member','pgpa-member-home-bot','pgpa-member','pgpa-member','1',repeat('a',64),'{}',repeat('a',64),'{}',repeat('a',64),'77777777-0000-4000-8000-000000000017'::uuid,now()+interval '1 hour','personal_home',NULL);
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO member_default;
\echo member_default expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE member_default;
SELECT set_config('app.org_id','pgpa-other',true),set_config('app.space_id','pgpa-away-home',true),set_config('app.user_id','pgpa-away',true),set_config('app.rls_bypass','off',true);
SELECT 1/((NOT EXISTS(SELECT FROM a_evolution_proposals))::int) AS other_org;
ROLLBACK;
\echo Phase 3 - independent confirmation login
\connect :db rakazo_stage_a_evolution
BEGIN;
SET LOCAL search_path=torchling_governance,public;
SELECT set_config('app.org_id','pgpa-org',true),set_config('app.space_id','pgpa-admin-home',true),set_config('app.user_id','pgpa-admin',true),set_config('app.rls_bypass','off',true);
SELECT id FROM a_evolution_proposals ORDER BY id FOR UPDATE;
SELECT set_config('app.planned_space_id','pgpa-created',true),set_config('app.evolution_proposal_id','77777777-0000-4000-8000-000000000001'::uuid::text,true);
SELECT pg_advisory_xact_lock(hashtextextended('organization-spaces:pgpa-org',0));
INSERT INTO public.spaces(id,"organizationId",name,"createdByUserId") VALUES('pgpa-created','pgpa-org','设计中心','pgpa-admin');
SAVEPOINT second_space;
\set ON_ERROR_STOP off
SELECT set_config('app.planned_space_id','pgpa-extra',true);
INSERT INTO public.spaces(id,"organizationId",name,"createdByUserId") VALUES('pgpa-extra','pgpa-org','其他','pgpa-admin');
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO second_space;
\echo second_space expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE second_space;
SAVEPOINT existing_space;
\set ON_ERROR_STOP off
SELECT set_config('app.planned_space_id','pgpa-member-home',true);
INSERT INTO public.space_members(id,"spaceId","organizationId","userId",role,"createdAt") VALUES('pgpa-extra','pgpa-member-home','pgpa-org','pgpa-admin','owner',now());
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO existing_space;
\echo existing_space expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE existing_space;
INSERT INTO public.space_members(id,"spaceId","organizationId","userId",role,"createdAt") VALUES('pgpa-created','pgpa-created','pgpa-org','pgpa-admin','owner',now());
SELECT set_config('app.space_id','pgpa-created',true);
INSERT INTO public.memory_documents(id,"spaceId","userId",scope,path,content,"updatedAt") VALUES('pgpa-md','pgpa-created','pgpa-admin','user','MEMORY.md','初始',now());
INSERT INTO public.notification_preferences(id,"spaceId","userId") VALUES('pgpa-n','pgpa-created','pgpa-admin');
INSERT INTO public.space_setting_overrides("spaceId","userId",setting) VALUES('pgpa-created','pgpa-admin','credentials');
SAVEPOINT memory_locked;
\set ON_ERROR_STOP off
UPDATE public.memory_documents SET content='修改';
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO memory_locked;
\echo memory_locked expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE memory_locked;
INSERT INTO public.bots(id,"spaceId","userId",name,color,"updatedAt") VALUES('pgpa-lead','pgpa-created','pgpa-admin','设计主助手','#abcdef',now());
INSERT INTO public.threads(id,"spaceId","userId","botId") VALUES('pgpa-thread','pgpa-created','pgpa-admin','pgpa-lead');
INSERT INTO public.agent_imports(id,"botId","spaceId","userId",source,created) VALUES('pgpa-import','pgpa-lead','pgpa-created','pgpa-admin','template','{"templateOrigin":{"templateId":"BOT-004","revision":1,"role":{"id":"ROLE-004"}}}');
SELECT 1/(torchling_governance.register_private_team('pgpa-admin','77777777-0000-4000-8000-000000000099'::uuid,'77777777-0000-4000-8000-000000000001'::uuid,'custom','设计中心','初始纲领','[{"bot":"pgpa-lead","name":"设计主助手","template":"BOT-004","version":1,"role":"ROLE-004"}]')::int) AS registered;
SET CONSTRAINTS torchling_governance.wf_new_team IMMEDIATE;
SELECT 1/((EXISTS(SELECT FROM ai_org_internal_workflows WHERE team='77777777-0000-4000-8000-000000000099'::uuid) AND EXISTS(SELECT FROM public.threads WHERE id='pgpa-thread' AND "botId"='pgpa-lead') AND EXISTS(SELECT FROM public.bots WHERE id='pgpa-lead'))::int) AS initialized;
SELECT set_config('app.org_id','pgpa-org',true),set_config('app.space_id','pgpa-admin-home',true),set_config('app.user_id','pgpa-admin',true),set_config('app.rls_bypass','off',true);
SELECT 1/((current_setting('app.space_id')='pgpa-admin-home' AND NOT EXISTS(SELECT FROM public.bots WHERE id LIKE 'pgpa-member-%') AND NOT EXISTS(SELECT FROM public.threads WHERE id LIKE 'pgpa-member-%') AND NOT EXISTS(SELECT FROM ai_organizations WHERE owner_id<>'pgpa-admin'))::int) AS restored;
SELECT id FROM ai_organizations WHERE id IN ('08d94998-e16d-4e97-a55b-fdfead8b5810'::uuid,'ee035917-161b-4a37-a789-a1d7a882e3ca'::uuid) ORDER BY id FOR UPDATE;
SELECT pg_advisory_xact_lock(hashtextextended('enterprise-standards:pgpa-org',0));
SELECT pg_advisory_xact_lock(hashtextextended('["pgpa-org","pgpa-admin-home","pgpa-admin-home-thread"]',0));
INSERT INTO a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,detail_ref,recipient_ref,part)
 SELECT org,space_id,thread_id,1,'77777777-0000-4000-8000-000000000101'::uuid,id::text,'confirm',owner_id,'77777777-0000-4000-8000-000000000099'::uuid::text,diff_digest,id::text,owner_id,0 FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000001'::uuid;
INSERT INTO a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,detail_ref,recipient_ref,part)
 SELECT org,space_id,thread_id,2,'77777777-0000-4000-8000-000000000102'::uuid,id::text,'evolution-rejected',owner_id,coalesce(ai_org_id::text,target_ref),diff_digest,id::text,owner_id,0 FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000002'::uuid;
INSERT INTO a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,detail_ref,recipient_ref,part)
 SELECT org,space_id,thread_id,3,'77777777-0000-4000-8000-000000000103'::uuid,id::text,'confirm',owner_id,coalesce(ai_org_id::text,target_ref),diff_digest,id::text,owner_id,0 FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000003'::uuid;
INSERT INTO a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,detail_ref,recipient_ref,part)
 SELECT org,space_id,thread_id,4,'77777777-0000-4000-8000-000000000104'::uuid,id::text,'evolution-rejected',owner_id,coalesce(ai_org_id::text,target_ref),diff_digest,id::text,owner_id,0 FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000004'::uuid;
INSERT INTO a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,detail_ref,recipient_ref,part)
 SELECT org,space_id,thread_id,5,'77777777-0000-4000-8000-000000000105'::uuid,id::text,'confirm',owner_id,coalesce(ai_org_id::text,target_ref),diff_digest,id::text,owner_id,0 FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000005'::uuid;
INSERT INTO a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,detail_ref,recipient_ref,part)
 SELECT org,space_id,thread_id,6,'77777777-0000-4000-8000-000000000106'::uuid,id::text,'evolution-rejected',owner_id,coalesce(ai_org_id::text,target_ref),diff_digest,id::text,owner_id,0 FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000006'::uuid;
INSERT INTO a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,detail_ref,recipient_ref,part)
 SELECT org,space_id,thread_id,7,'77777777-0000-4000-8000-000000000107'::uuid,id::text,'confirm',owner_id,coalesce(ai_org_id::text,target_ref),diff_digest,id::text,owner_id,0 FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000007'::uuid;
INSERT INTO a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,detail_ref,recipient_ref,part)
 SELECT org,space_id,thread_id,8,'77777777-0000-4000-8000-000000000108'::uuid,id::text,'confirm',owner_id,coalesce(ai_org_id::text,target_ref),diff_digest,id::text,owner_id,0 FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000008'::uuid;
INSERT INTO a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,detail_ref,recipient_ref,part)
 SELECT org,space_id,thread_id,101,'77777777-0000-4000-8000-000000000201'::uuid,'77777777-0000-4000-8000-000000000201'::uuid::text,'confirm',owner_id,'wrong',diff_digest,id::text,owner_id,1 FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000001'::uuid;
SAVEPOINT object_1;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,org,space_id,ai_org_id,owner_id,'confirmed','77777777-0000-4000-8000-000000000201'::uuid,diff_digest,'77777777-0000-4000-8000-000000000201'::uuid,scope_kind,kind,'ai_org:'||'77777777-0000-4000-8000-000000000099'::uuid::text,NULL,NULL,NULL,NULL,NULL FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000001'::uuid;
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO object_1;
\echo object_1 expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE object_1;
INSERT INTO a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,detail_ref,recipient_ref,part)
 SELECT org,space_id,thread_id,102,'77777777-0000-4000-8000-000000000202'::uuid,'77777777-0000-4000-8000-000000000202'::uuid::text,'evolution-rejected',owner_id,'wrong',diff_digest,id::text,owner_id,1 FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000002'::uuid;
SAVEPOINT object_2;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,org,space_id,ai_org_id,owner_id,'rejected','77777777-0000-4000-8000-000000000202'::uuid,diff_digest,'77777777-0000-4000-8000-000000000202'::uuid,scope_kind,kind,NULL,NULL,NULL,NULL,NULL,NULL FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000002'::uuid;
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO object_2;
\echo object_2 expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE object_2;
INSERT INTO a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,detail_ref,recipient_ref,part)
 SELECT org,space_id,thread_id,105,'77777777-0000-4000-8000-000000000205'::uuid,'77777777-0000-4000-8000-000000000205'::uuid::text,'confirm',owner_id,'wrong',diff_digest,id::text,owner_id,1 FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000005'::uuid;
SAVEPOINT object_5;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,org,space_id,ai_org_id,owner_id,'confirmed','77777777-0000-4000-8000-000000000205'::uuid,diff_digest,'77777777-0000-4000-8000-000000000205'::uuid,scope_kind,kind,'enterprise_standard:r1',NULL,1,'v1',true,encode(sha256(convert_to(jsonb_build_object('title','规范','scope','全企','content','原文')::text,'UTF8')),'hex') FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000005'::uuid;
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO object_5;
\echo object_5 expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE object_5;
INSERT INTO a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,detail_ref,recipient_ref,part)
 SELECT org,space_id,thread_id,106,'77777777-0000-4000-8000-000000000206'::uuid,'77777777-0000-4000-8000-000000000206'::uuid::text,'evolution-rejected',owner_id,'wrong',diff_digest,id::text,owner_id,1 FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000006'::uuid;
SAVEPOINT object_6;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,org,space_id,ai_org_id,owner_id,'rejected','77777777-0000-4000-8000-000000000206'::uuid,diff_digest,'77777777-0000-4000-8000-000000000206'::uuid,scope_kind,kind,NULL,NULL,NULL,NULL,NULL,NULL FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000006'::uuid;
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO object_6;
\echo object_6 expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE object_6;
SAVEPOINT mixed_event;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,org,space_id,ai_org_id,owner_id,'confirmed',id,diff_digest,'77777777-0000-4000-8000-000000000104'::uuid,scope_kind,kind,'ai_org_charter:'||ai_org_id::text||':r2',encode(sha256(convert_to('修订','UTF8')),'hex'),NULL,NULL,NULL,NULL FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000003'::uuid;
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO mixed_event;
\echo mixed_event expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE mixed_event;
SAVEPOINT other_target;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,org,space_id,'ee035917-161b-4a37-a789-a1d7a882e3ca'::uuid,owner_id,'confirmed',id,diff_digest,'77777777-0000-4000-8000-000000000103'::uuid,scope_kind,kind,'ai_org_charter:'||ai_org_id::text||':r2',encode(sha256(convert_to('修订','UTF8')),'hex'),NULL,NULL,NULL,NULL FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000003'::uuid;
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO other_target;
\echo other_target expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE other_target;
SAVEPOINT wrong_parent;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,'77777777-0000-4000-8000-000000000004'::uuid,org,space_id,ai_org_id,owner_id,'confirmed',id,diff_digest,'77777777-0000-4000-8000-000000000103'::uuid,scope_kind,kind,'ai_org_charter:'||ai_org_id::text||':r2',encode(sha256(convert_to('修订','UTF8')),'hex'),NULL,NULL,NULL,NULL FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000003'::uuid;
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO wrong_parent;
\echo wrong_parent expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE wrong_parent;
SAVEPOINT wrong_org;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,'pgpa-other',space_id,ai_org_id,owner_id,'confirmed',id,diff_digest,'77777777-0000-4000-8000-000000000103'::uuid,scope_kind,kind,'ai_org_charter:'||ai_org_id::text||':r2',encode(sha256(convert_to('修订','UTF8')),'hex'),NULL,NULL,NULL,NULL FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000003'::uuid;
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO wrong_org;
\echo wrong_org expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE wrong_org;
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,org,space_id,ai_org_id,owner_id,'confirmed',id,diff_digest,'77777777-0000-4000-8000-000000000101'::uuid,scope_kind,kind,'ai_org:'||'77777777-0000-4000-8000-000000000099'::uuid::text,NULL,NULL,NULL,NULL,NULL FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000001'::uuid;
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,org,space_id,ai_org_id,owner_id,'rejected',id,diff_digest,'77777777-0000-4000-8000-000000000102'::uuid,scope_kind,kind,NULL,NULL,NULL,NULL,NULL,NULL FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000002'::uuid;
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,org,space_id,ai_org_id,owner_id,'confirmed',id,diff_digest,'77777777-0000-4000-8000-000000000103'::uuid,scope_kind,kind,'ai_org_charter:'||ai_org_id::text||':r2',encode(sha256(convert_to('修订','UTF8')),'hex'),NULL,NULL,NULL,NULL FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000003'::uuid;
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,org,space_id,ai_org_id,owner_id,'rejected',id,diff_digest,'77777777-0000-4000-8000-000000000104'::uuid,scope_kind,kind,NULL,NULL,NULL,NULL,NULL,NULL FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000004'::uuid;
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,org,space_id,ai_org_id,owner_id,'confirmed',id,diff_digest,'77777777-0000-4000-8000-000000000105'::uuid,scope_kind,kind,'enterprise_standard:r1',NULL,1,'v1',true,encode(sha256(convert_to(jsonb_build_object('title','规范','scope','全企','content','原文')::text,'UTF8')),'hex') FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000005'::uuid;
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,org,space_id,ai_org_id,owner_id,'rejected',id,diff_digest,'77777777-0000-4000-8000-000000000106'::uuid,scope_kind,kind,NULL,NULL,NULL,NULL,NULL,NULL FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000006'::uuid;
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,org,space_id,ai_org_id,owner_id,'confirmed',id,diff_digest,'77777777-0000-4000-8000-000000000107'::uuid,scope_kind,kind,'ai_org_charter:'||ai_org_id::text||':r2',encode(sha256(convert_to('修订','UTF8')),'hex'),NULL,NULL,NULL,NULL FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000007'::uuid;
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,org,space_id,ai_org_id,owner_id,'confirmed',id,diff_digest,'77777777-0000-4000-8000-000000000108'::uuid,scope_kind,kind,'enterprise_standard:r1',NULL,1,'v1',false,encode(sha256(convert_to(jsonb_build_object('title','规范','scope','全企','content','原文')::text,'UTF8')),'hex') FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000008'::uuid;
SAVEPOINT jump;
\set ON_ERROR_STOP off
UPDATE ai_organizations SET charter='修订',revision=revision+2 WHERE id='08d94998-e16d-4e97-a55b-fdfead8b5810'::uuid;
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO jump;
\echo jump expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE jump;
SAVEPOINT charter_text;
\set ON_ERROR_STOP off
UPDATE ai_organizations SET charter='修订改',revision=revision+1 WHERE id='08d94998-e16d-4e97-a55b-fdfead8b5810'::uuid;
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO charter_text;
\echo charter_text expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE charter_text;
UPDATE ai_organizations SET charter='修订',revision=revision+1 WHERE id='08d94998-e16d-4e97-a55b-fdfead8b5810'::uuid;
UPDATE ai_organizations SET charter='修订',revision=revision+1 WHERE id='ee035917-161b-4a37-a789-a1d7a882e3ca'::uuid;
SAVEPOINT mixed_revision;
\set ON_ERROR_STOP off
INSERT INTO ai_org_changes(ai_org,author,base_revision,charter,approved_message,approved_at) VALUES('08d94998-e16d-4e97-a55b-fdfead8b5810'::uuid,'pgpa-admin',1,'修订','77777777-0000-4000-8000-000000000107'::uuid::text,clock_timestamp());
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO mixed_revision;
\echo mixed_revision expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE mixed_revision;
INSERT INTO ai_org_changes(ai_org,author,base_revision,charter,approved_message,approved_at) VALUES('08d94998-e16d-4e97-a55b-fdfead8b5810'::uuid,'pgpa-admin',1,'修订','77777777-0000-4000-8000-000000000103'::uuid::text,clock_timestamp());
INSERT INTO ai_org_changes(ai_org,author,base_revision,charter,approved_message,approved_at) VALUES('ee035917-161b-4a37-a789-a1d7a882e3ca'::uuid,'pgpa-admin',1,'修订','77777777-0000-4000-8000-000000000107'::uuid::text,clock_timestamp());
SAVEPOINT standard_author;
\set ON_ERROR_STOP off
INSERT INTO enterprise_standard_versions(org,revision,version,title,scope,content,published_by,publisher) VALUES('pgpa-org',1,'v1','规范','全企','原文','pgpa-member','测试');
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO standard_author;
\echo standard_author expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE standard_author;
SAVEPOINT standard_digest;
\set ON_ERROR_STOP off
INSERT INTO enterprise_standard_versions(org,revision,version,title,scope,content,published_by,publisher) VALUES('pgpa-org',1,'v1','规范','全企','新文','pgpa-admin','测试');
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO standard_digest;
\echo standard_digest expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE standard_digest;
SAVEPOINT standard_version;
\set ON_ERROR_STOP off
INSERT INTO enterprise_standard_versions(org,revision,version,title,scope,content,published_by,publisher) VALUES('pgpa-org',1,'v2','规范','全企','原文','pgpa-admin','测试');
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO standard_version;
\echo standard_version expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE standard_version;
SAVEPOINT standard_revision;
\set ON_ERROR_STOP off
INSERT INTO enterprise_standard_versions(org,revision,version,title,scope,content,published_by,publisher) VALUES('pgpa-org',2,'v1','规范','全企','原文','pgpa-admin','测试');
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO standard_revision;
\echo standard_revision expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE standard_revision;
INSERT INTO enterprise_standard_versions(org,revision,version,title,scope,content,published_by,publisher) VALUES('pgpa-org',1,'v1','规范','全企','原文','pgpa-admin','测试');
SAVEPOINT standard_toggle;
\set ON_ERROR_STOP off
SAVEPOINT prior_toggle;
UPDATE a_evolution_proposals SET state='confirmed' WHERE id='77777777-0000-4000-8000-000000000008'::uuid;
UPDATE enterprise_standard_versions SET enabled=false WHERE org='pgpa-org';
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO standard_toggle;
\echo standard_toggle expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE standard_toggle;
UPDATE enterprise_standard_versions SET enabled=false WHERE org='pgpa-org';
UPDATE a_evolution_proposals SET state='confirmed',updated_at=clock_timestamp() WHERE id='77777777-0000-4000-8000-000000000001'::uuid;
UPDATE a_evolution_proposals SET state='rejected',updated_at=clock_timestamp() WHERE id='77777777-0000-4000-8000-000000000002'::uuid;
UPDATE a_evolution_proposals SET state='confirmed',updated_at=clock_timestamp() WHERE id='77777777-0000-4000-8000-000000000003'::uuid;
UPDATE a_evolution_proposals SET state='rejected',updated_at=clock_timestamp() WHERE id='77777777-0000-4000-8000-000000000004'::uuid;
UPDATE a_evolution_proposals SET state='confirmed',updated_at=clock_timestamp() WHERE id='77777777-0000-4000-8000-000000000005'::uuid;
UPDATE a_evolution_proposals SET state='rejected',updated_at=clock_timestamp() WHERE id='77777777-0000-4000-8000-000000000006'::uuid;
UPDATE a_evolution_proposals SET state='confirmed',updated_at=clock_timestamp() WHERE id='77777777-0000-4000-8000-000000000007'::uuid;
UPDATE a_evolution_proposals SET state='confirmed',updated_at=clock_timestamp() WHERE id='77777777-0000-4000-8000-000000000008'::uuid;
SELECT 1/(((SELECT count(*)=8 FROM a_evolution_decisions) AND (SELECT count(*)=8 FROM a_evolution_proposals WHERE state IN ('confirmed','rejected')))::int) AS all_decisions;
SAVEPOINT immutable_update;
\set ON_ERROR_STOP off
UPDATE a_evolution_decisions SET reason='修改';
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO immutable_update;
\echo immutable_update expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE immutable_update;
SAVEPOINT immutable_delete;
\set ON_ERROR_STOP off
DELETE FROM a_evolution_decisions;
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO immutable_delete;
\echo immutable_delete expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE immutable_delete;
ROLLBACK;
\connect :db :admin
SET search_path=torchling_governance,public;
SELECT 1/((jsonb_build_array((SELECT count(*) FROM public.spaces),(SELECT count(*) FROM public.space_members),(SELECT count(*) FROM public.space_setting_overrides),(SELECT count(*) FROM public.memory_documents),(SELECT count(*) FROM public.notification_preferences),(SELECT count(*) FROM public.bots),(SELECT count(*) FROM public.threads),(SELECT count(*) FROM public.agent_imports),(SELECT count(*) FROM public.computers),(SELECT count(*) FROM ai_organizations),(SELECT count(*) FROM ai_org_members),(SELECT count(*) FROM workflow_coordinators),(SELECT count(*) FROM private_bot_positions),(SELECT count(*) FROM ai_org_internal_workflows),(SELECT count(*) FROM a_position_version),(SELECT count(*) FROM a_event WHERE kind='confirm'))=:'fixtures'::jsonb)::int) AS rolled_back_16;
BEGIN;
UPDATE a_evolution_proposals SET ai_org_id='ee035917-161b-4a37-a789-a1d7a882e3ca'::uuid WHERE id='77777777-0000-4000-8000-000000000004'::uuid;
INSERT INTO a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,detail_ref,recipient_ref)
 SELECT org,space_id,thread_id,4,'77777777-0000-4000-8000-000000000104'::uuid,id::text,'evolution-rejected',owner_id,coalesce(ai_org_id::text,target_ref),diff_digest,id::text,owner_id FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000004'::uuid;
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,org,space_id,ai_org_id,owner_id,'rejected',id,diff_digest,'77777777-0000-4000-8000-000000000104'::uuid,scope_kind,kind,NULL,NULL,NULL,NULL,NULL,NULL FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000004'::uuid;
UPDATE a_evolution_proposals SET state='rejected',updated_at=clock_timestamp() WHERE id='77777777-0000-4000-8000-000000000004'::uuid;
INSERT INTO a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,detail_ref,recipient_ref)
 SELECT org,space_id,thread_id,5,'77777777-0000-4000-8000-000000000105'::uuid,id::text,'confirm',owner_id,coalesce(ai_org_id::text,target_ref),diff_digest,id::text,owner_id FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000005'::uuid;
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,org,space_id,ai_org_id,owner_id,'confirmed',id,diff_digest,'77777777-0000-4000-8000-000000000105'::uuid,scope_kind,kind,'enterprise_standard:r1',NULL,1,'v1',true,encode(sha256(convert_to(jsonb_build_object('title','规范','scope','全企','content','原文')::text,'UTF8')),'hex') FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000005'::uuid;
UPDATE a_evolution_proposals SET state='confirmed',updated_at=clock_timestamp() WHERE id='77777777-0000-4000-8000-000000000005'::uuid;
INSERT INTO a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,detail_ref,recipient_ref)
 SELECT org,space_id,thread_id,6,'77777777-0000-4000-8000-000000000106'::uuid,id::text,'evolution-rejected',owner_id,coalesce(ai_org_id::text,target_ref),diff_digest,id::text,owner_id FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000006'::uuid;
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,org,space_id,ai_org_id,owner_id,'rejected',id,diff_digest,'77777777-0000-4000-8000-000000000106'::uuid,scope_kind,kind,NULL,NULL,NULL,NULL,NULL,NULL FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000006'::uuid;
UPDATE a_evolution_proposals SET state='rejected',updated_at=clock_timestamp() WHERE id='77777777-0000-4000-8000-000000000006'::uuid;
INSERT INTO a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,detail_ref,recipient_ref)
 SELECT org,space_id,thread_id,7,'77777777-0000-4000-8000-000000000107'::uuid,id::text,'confirm',owner_id,coalesce(ai_org_id::text,target_ref),diff_digest,id::text,owner_id FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000007'::uuid;
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,scope_kind,proposal_kind,result_ref,charter_content_digest,standard_target_revision,standard_target_version,standard_target_enabled,standard_content_digest)
 SELECT id,id,org,space_id,ai_org_id,owner_id,'confirmed',id,diff_digest,'77777777-0000-4000-8000-000000000107'::uuid,scope_kind,kind,'ai_org_charter:'||ai_org_id::text||':r2',encode(sha256(convert_to('修订','UTF8')),'hex'),NULL,NULL,NULL,NULL FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000007'::uuid;
UPDATE a_evolution_proposals SET state='confirmed',updated_at=clock_timestamp() WHERE id='77777777-0000-4000-8000-000000000007'::uuid;
COMMIT;
\connect :db rakazo_app
BEGIN;
SET LOCAL search_path=torchling_governance,public;
SELECT set_config('app.org_id','pgpa-org',true),set_config('app.space_id','pgpa-admin-home',true),set_config('app.user_id','pgpa-admin',true),set_config('app.rls_bypass','off',true);
SELECT 1/(((SELECT count(*)=4 FROM a_evolution_decisions))::int) AS both_kinds_visible;
ROLLBACK;
\connect :db rakazo_stage_a_evolution
BEGIN;
SET LOCAL search_path=torchling_governance,public;
SELECT set_config('app.org_id','pgpa-org',true),set_config('app.space_id','pgpa-admin-home',true),set_config('app.user_id','pgpa-admin',true),set_config('app.rls_bypass','off',true);
SELECT 1/(((SELECT count(*)=4 FROM a_evolution_decisions))::int) AS both_kinds_visible;
ROLLBACK;
\connect :db :admin
SET search_path=torchling_governance,public;
BEGIN;
UPDATE public.member SET role='member' WHERE id='pgpa-admin';
INSERT INTO a_enterprise_admin_epochs(org,user_id,epoch) VALUES('pgpa-org','pgpa-admin',2);
COMMIT;
\connect :db rakazo_app
BEGIN;
SET LOCAL search_path=torchling_governance,public;
SELECT set_config('app.org_id','pgpa-org',true),set_config('app.space_id','pgpa-admin-home',true),set_config('app.user_id','pgpa-admin',true),set_config('app.rls_bypass','off',true);
SELECT 1/((NOT EXISTS(SELECT FROM a_evolution_decisions WHERE proposal_kind='enterprise_standard' OR ai_org_id='ee035917-161b-4a37-a789-a1d7a882e3ca'::uuid))::int) AS hidden;
SELECT 1/((NOT EXISTS(SELECT FROM a_evolution_proposals WHERE kind='enterprise_standard'))::int) AS hidden_standards;
ROLLBACK;
\connect :db rakazo_stage_a_evolution
BEGIN;
SET LOCAL search_path=torchling_governance,public;
SELECT set_config('app.org_id','pgpa-org',true),set_config('app.space_id','pgpa-admin-home',true),set_config('app.user_id','pgpa-admin',true),set_config('app.rls_bypass','off',true);
SELECT 1/((NOT EXISTS(SELECT FROM a_evolution_decisions WHERE proposal_kind='enterprise_standard' OR ai_org_id='ee035917-161b-4a37-a789-a1d7a882e3ca'::uuid))::int) AS hidden;
ROLLBACK;
\connect :db :admin
SET search_path=torchling_governance,public;
UPDATE public.member SET role='admin' WHERE id='pgpa-admin';
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,diff_summary,diff_digest,idempotency_key,expires_at,scope_kind,admin_epoch)
 VALUES('77777777-0000-4000-8000-000000000010'::uuid,'pgpa-org','pgpa-admin-home',NULL,'pgpa-admin-home-thread','run','10','enterprise_standard','target-10','pgpa-admin','pgpa-admin-home-bot','pgpa-admin','pgpa-admin','1',repeat('a',64),'{}',repeat('a',64),'{}',repeat('a',64),'77777777-0000-4000-8000-000000000010'::uuid,now()+interval '1 hour','personal_home',2);
\connect :db rakazo_stage_a_evolution
BEGIN;
SET LOCAL search_path=torchling_governance,public;
SELECT set_config('app.org_id','pgpa-org',true),set_config('app.space_id','pgpa-admin-home',true),set_config('app.user_id','pgpa-admin',true),set_config('app.rls_bypass','off',true);
SAVEPOINT demotion_confirm;
\set ON_ERROR_STOP off
UPDATE a_evolution_proposals SET state='confirmed' WHERE id='77777777-0000-4000-8000-000000000009'::uuid;
\set got :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO demotion_confirm;
\echo demotion_confirm expected 42501 actual :got
SELECT 1/((:'got'='42501')::int) AS verified;
RELEASE demotion_confirm;
SELECT id FROM a_evolution_proposals WHERE kind='enterprise_standard' AND state='pending' AND admin_epoch<2 ORDER BY id ASC FOR UPDATE;
UPDATE a_evolution_proposals SET state='revoked',updated_at=statement_timestamp() WHERE kind='enterprise_standard' AND state='pending' AND admin_epoch<2;
SELECT 1/((EXISTS(SELECT FROM a_evolution_proposals WHERE id='77777777-0000-4000-8000-000000000010'::uuid AND state='pending'))::int) AS fresh_survives;
ROLLBACK;
\connect :db :admin
\echo Phase 4 - remove only the isolated fixtures
SET search_path=torchling_governance,public;
BEGIN;
DELETE FROM a_evolution_decisions WHERE org IN ('pgpa-org','pgpa-other');
DELETE FROM a_evolution_proposals WHERE org IN ('pgpa-org','pgpa-other');
DELETE FROM a_event WHERE org IN ('pgpa-org','pgpa-other');
DELETE FROM a_enterprise_admin_epochs WHERE org IN ('pgpa-org','pgpa-other');
DELETE FROM a_governance_rollout WHERE org IN ('pgpa-org','pgpa-other');
DELETE FROM a_evolution_rollout WHERE org IN ('pgpa-org','pgpa-other');
DELETE FROM enterprise_standard_versions WHERE org IN ('pgpa-org','pgpa-other');
DELETE FROM a_position_version WHERE org IN ('pgpa-org','pgpa-other');
DELETE FROM workflow_coordinators WHERE org IN ('pgpa-org','pgpa-other');
DELETE FROM ai_organizations WHERE org IN ('pgpa-org','pgpa-other');
DELETE FROM personal_workspaces WHERE org IN ('pgpa-org','pgpa-other');
DELETE FROM public.spaces WHERE "organizationId" IN ('pgpa-org','pgpa-other');
DELETE FROM public.organization WHERE id IN ('pgpa-org','pgpa-other');
DELETE FROM public."user" WHERE id IN ('pgpa-admin','pgpa-member','pgpa-away');
SELECT 1/((NOT EXISTS(SELECT FROM a_evolution_proposals WHERE org IN ('pgpa-org','pgpa-other')) AND NOT EXISTS(SELECT FROM public.spaces WHERE "organizationId" IN ('pgpa-org','pgpa-other')) AND NOT EXISTS(SELECT FROM public."user" WHERE id IN ('pgpa-admin','pgpa-member','pgpa-away')))::int) AS zero_residue;
COMMIT;

SELECT 1/((jsonb_build_array((SELECT count(*) FROM public.spaces),(SELECT count(*) FROM public.space_members),(SELECT count(*) FROM public.space_setting_overrides),(SELECT count(*) FROM public.memory_documents),(SELECT count(*) FROM public.notification_preferences),(SELECT count(*) FROM public.bots),(SELECT count(*) FROM public.threads),(SELECT count(*) FROM public.agent_imports),(SELECT count(*) FROM public.computers),(SELECT count(*) FROM ai_organizations),(SELECT count(*) FROM ai_org_members),(SELECT count(*) FROM workflow_coordinators),(SELECT count(*) FROM private_bot_positions),(SELECT count(*) FROM ai_org_internal_workflows),(SELECT count(*) FROM a_position_version),(SELECT count(*) FROM a_event WHERE kind='confirm'))=:'initial'::jsonb)::int) AS zero_residue;
