\set ON_ERROR_STOP on
\encoding UTF8
-- Run only against a disposable local PG15 clone as fixture administrator.
SELECT current_user AS admin, current_database() AS db, current_setting('port') AS port,
 1/((inet_server_addr()='127.0.0.1'::inet AND current_setting('server_version_num')::int/10000=15
 AND current_database() ~ '^(ep_|test_|torchling_test_)' AND current_user=session_user)::int) AS isolated
\gset
\set team 'ea000000-0000-4000-8000-000000000001'
\set a 'ea000000-0000-4000-8000-00000000000a'
\set b 'ea000000-0000-4000-8000-00000000000b'
\set c 'ea000000-0000-4000-8000-00000000000c'
\set reuse 'ea000000-0000-4000-8000-00000000000d'
\set wa 'ea000000-0000-4000-8000-000000000011'
\set wb 'ea000000-0000-4000-8000-000000000012'
\set nodes '[{"nodeId":"review","name":"复核","assigneeBotId":"evo-owner-bot","duty":"复核","entry":"交付","handoff":"核验"}]'
\echo phase 0 committed parents
SET search_path=torchling_governance,public;
SELECT 1/((NOT EXISTS(SELECT FROM a_event WHERE org='evo-org') AND NOT EXISTS(SELECT FROM a_intent_review WHERE org='evo-org')
 AND NOT EXISTS(SELECT FROM a_evolution_rollout WHERE ai_org_id=:'team'))::int) AS reserved_namespace_unused;
SELECT jsonb_build_array(
 (SELECT count(*) FROM public."user"),
 (SELECT count(*) FROM public.organization),
 (SELECT count(*) FROM public.member),
 (SELECT count(*) FROM public.spaces),
 (SELECT count(*) FROM public.space_members),
 (SELECT count(*) FROM public.bots),
 (SELECT count(*) FROM public.threads),
 (SELECT count(*) FROM ai_organizations),
 (SELECT count(*) FROM ai_org_members),
 (SELECT count(*) FROM ai_org_internal_workflows),
 (SELECT count(*) FROM a_evolution_proposals),
 (SELECT count(*) FROM a_evolution_decisions),
 (SELECT count(*) FROM a_bot_position_profiles),
 (SELECT count(*) FROM a_evolution_rollout),
 (SELECT count(*) FROM a_intent_review),
 (SELECT count(*) FROM a_event)
) AS baseline \gset
BEGIN;
INSERT INTO public."user"(id,name,email,"updatedAt") VALUES('evo-owner','合成负责人','ep-a@example.invalid',now());
INSERT INTO public.organization(id,name,slug,"createdAt") VALUES('evo-org','验收企业','evo-org',now());
INSERT INTO public.member(id,"organizationId","userId",role,"createdAt") VALUES('evo-owner-member','evo-org','evo-owner','owner',now());
INSERT INTO public.spaces(id,name,"organizationId") VALUES('evo-space','我的进化组织','evo-org');
INSERT INTO public.space_members(id,"organizationId","spaceId","userId",role,"createdAt") VALUES('evo-owner-space','evo-org','evo-space','evo-owner','owner',now());
INSERT INTO public.bots(id,"spaceId","userId",name,color,"updatedAt") VALUES('evo-owner-bot','evo-space','evo-owner','进化官','#abcdef',now());
INSERT INTO public.threads(id,"spaceId","userId","botId") VALUES('evo-thread','evo-space','evo-owner','evo-owner-bot');
INSERT INTO ai_organizations(id,org,owner_id,space_id,leader,kind,name,charter,request_id)
 VALUES(:'team','evo-org','evo-owner','evo-space','evo-owner-bot','evolution','我的进化组织','验证交付',gen_random_uuid());
INSERT INTO ai_org_members(ai_org,bot,template_id,template_revision) VALUES(:'team','evo-owner-bot','BOT-E01',1);
INSERT INTO a_evolution_rollout(org,space_id,ai_org_id,enabled,updated_by) VALUES('evo-org','evo-space',:'team',true,'offline');
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,
 original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,
 diff_summary,diff_digest,idempotency_key,expires_at)
 SELECT id,'evo-org','evo-space',:'team','evo-thread','evo-run',id::text,kind,id::text,
 'evo-owner','evo-owner-bot','evo-owner','evo-owner','1',repeat('a',64),'{}',repeat('b',64),'{}',repeat('c',64),id,now()+interval '1 hour'
 FROM (VALUES (:'a'::uuid,'workflow'),(:'b'::uuid,'workflow'),(:'c'::uuid,'position'),(:'reuse'::uuid,'workflow')) v(id,kind);
INSERT INTO a_intent_review(org,space_id,actor,id,subject_kind,subject_id,subject_rev,basis_digest,delta_digest,trigger_ids,status,decision_ref,preview_digest)
 SELECT 'evo-org','evo-space','evo-owner',rid,'workflow',pid,'1',repeat('a',64),rid,ARRAY['05'],status,'{}',repeat('b',64)
 FROM (VALUES ('evo-pass-a',:'a','pass'),('evo-pass-reuse',:'reuse','pass'),('evo-pass-b',:'b','pass'),('evo-conflict',:'b','conflict')) v(rid,pid,status);
INSERT INTO a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,detail_ref,recipient_ref)
 SELECT org,space_id,subject_id,row_number() OVER(PARTITION BY subject_id ORDER BY id),gen_random_uuid(),id,'review-confirmed',actor,subject_id,repeat('d',64),id,actor
 FROM a_intent_review WHERE org='evo-org';
-- Seed an occupied decision key as administrator only in the disposable fixture.
-- The real confirmation must match the new physical version and edition under RLS.
INSERT INTO ai_org_internal_workflows(team,version,nodes,author,reason,workflow_id,edition,name,purpose,enabled,route_source,evolution_decision_id)
 VALUES(:'team',8100,:'nodes','evo-owner','唯一键占位',:'team',1,'历史版','验证',true,'order',:'reuse');
COMMIT;
\echo phase 1 rakazo_app
\connect :db rakazo_app
BEGIN;
SET LOCAL search_path=torchling_governance,public;
SET LOCAL app.org_id='evo-org';
SET LOCAL app.space_id='evo-space';
SET LOCAL app.user_id='evo-owner';
SET LOCAL app.rls_bypass='off';
SELECT 1/((current_user=session_user AND current_user='rakazo_app' AND bool_and(row_security_active(t::regclass)))::int) AS active
 FROM unnest(ARRAY['a_evolution_proposals','a_evolution_decisions','a_bot_position_profiles','a_evolution_rollout']) t;
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,
 original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,
 diff_summary,diff_digest,idempotency_key,expires_at)
 SELECT id,'evo-org','evo-space',:'team','evo-thread','evo-run',id::text,kind,id::text,
 'evo-owner','evo-owner-bot','evo-owner','evo-owner','1',repeat('a',64),'{}',repeat('b',64),'{}',repeat('c',64),id,now()+interval '1 hour'
 FROM (VALUES (gen_random_uuid(),'skill')) v(id,kind);
SAVEPOINT sp_app_wf;
\set ON_ERROR_STOP off
INSERT INTO ai_org_internal_workflows(team,version,nodes,author,reason,workflow_id,edition,name,purpose,enabled,route_source,evolution_decision_id)
 VALUES(:'team',8101,:'nodes','evo-owner','验证',:'wa',1,'双审交付流','验证',true,'order',:'a');
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_app_wf;
\echo app_wf expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_app_wf;
SAVEPOINT sp_app_dec;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_decisions DEFAULT VALUES;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_app_dec;
\echo app_dec expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_app_dec;
SAVEPOINT sp_app_rollout;
\set ON_ERROR_STOP off
UPDATE a_evolution_rollout SET enabled=false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_app_rollout;
\echo app_rollout expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_app_rollout;
SAVEPOINT sp_app_upd;
\set ON_ERROR_STOP off
UPDATE a_evolution_proposals SET state='expired';
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_app_upd;
\echo app_upd expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_app_upd;
SAVEPOINT sp_app_profile;
\set ON_ERROR_STOP off
INSERT INTO a_bot_position_profiles DEFAULT VALUES;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_app_profile;
\echo app_profile expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_app_profile;
SET LOCAL app.space_id='evo-other';
SELECT 1/((NOT EXISTS(SELECT FROM a_evolution_proposals) AND NOT EXISTS(SELECT FROM a_evolution_rollout)
 AND NOT EXISTS(SELECT FROM a_evolution_decisions) AND NOT EXISTS(SELECT FROM a_bot_position_profiles)
 AND NOT EXISTS(SELECT FROM ai_org_internal_workflows))::int) AS no_space_id;
SAVEPOINT sp_app_space_id;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,
 original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,
 diff_summary,diff_digest,idempotency_key,expires_at)
 SELECT id,'evo-org','evo-space',:'team','evo-thread','evo-run',id::text,kind,id::text,
 'evo-owner','evo-owner-bot','evo-owner','evo-owner','1',repeat('a',64),'{}',repeat('b',64),'{}',repeat('c',64),id,now()+interval '1 hour'
 FROM (VALUES (gen_random_uuid(),'skill')) v(id,kind);
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_app_space_id;
\echo app_space_id expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_app_space_id;
SET LOCAL app.org_id='evo-org';
SET LOCAL app.space_id='evo-space';
SET LOCAL app.user_id='evo-owner';
SET LOCAL app.rls_bypass='off';
SET LOCAL app.user_id='evo-other';
SELECT 1/((NOT EXISTS(SELECT FROM a_evolution_proposals) AND NOT EXISTS(SELECT FROM a_evolution_rollout)
 AND NOT EXISTS(SELECT FROM a_evolution_decisions) AND NOT EXISTS(SELECT FROM a_bot_position_profiles)
 AND NOT EXISTS(SELECT FROM ai_org_internal_workflows))::int) AS no_user_id;
SAVEPOINT sp_app_user_id;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,
 original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,
 diff_summary,diff_digest,idempotency_key,expires_at)
 SELECT id,'evo-org','evo-space',:'team','evo-thread','evo-run',id::text,kind,id::text,
 'evo-owner','evo-owner-bot','evo-owner','evo-owner','1',repeat('a',64),'{}',repeat('b',64),'{}',repeat('c',64),id,now()+interval '1 hour'
 FROM (VALUES (gen_random_uuid(),'skill')) v(id,kind);
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_app_user_id;
\echo app_user_id expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_app_user_id;
SET LOCAL app.org_id='evo-org';
SET LOCAL app.space_id='evo-space';
SET LOCAL app.user_id='evo-owner';
SET LOCAL app.rls_bypass='off';
SET LOCAL app.org_id='evo-other';
SELECT 1/((NOT EXISTS(SELECT FROM a_evolution_proposals) AND NOT EXISTS(SELECT FROM a_evolution_rollout)
 AND NOT EXISTS(SELECT FROM a_evolution_decisions) AND NOT EXISTS(SELECT FROM a_bot_position_profiles)
 AND NOT EXISTS(SELECT FROM ai_org_internal_workflows))::int) AS no_org_id;
SAVEPOINT sp_app_org_id;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_proposals(id,org,space_id,ai_org_id,thread_id,run_id,tool_call_id,kind,target_ref,
 original_human_id,proposer_bot_id,owner_id,required_approver_id,base_revision,base_digest,payload_json,payload_digest,
 diff_summary,diff_digest,idempotency_key,expires_at)
 SELECT id,'evo-org','evo-space',:'team','evo-thread','evo-run',id::text,kind,id::text,
 'evo-owner','evo-owner-bot','evo-owner','evo-owner','1',repeat('a',64),'{}',repeat('b',64),'{}',repeat('c',64),id,now()+interval '1 hour'
 FROM (VALUES (gen_random_uuid(),'skill')) v(id,kind);
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_app_org_id;
\echo app_org_id expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_app_org_id;
SET LOCAL app.org_id='evo-org';
SET LOCAL app.space_id='evo-space';
SET LOCAL app.user_id='evo-owner';
SET LOCAL app.rls_bypass='off';
SELECT 1/((count(*)=5)::int) AS visible FROM a_evolution_proposals;
ROLLBACK;
\echo phase 2 rakazo_stage_a_evolution
\connect :db rakazo_stage_a_evolution
BEGIN;
SET LOCAL search_path=torchling_governance,public;
SET LOCAL app.org_id='evo-org';
SET LOCAL app.space_id='evo-space';
SET LOCAL app.user_id='evo-owner';
SET LOCAL app.rls_bypass='off';
SELECT 1/((current_user=session_user AND current_user='rakazo_stage_a_evolution' AND bool_and(row_security_active(t::regclass)))::int) AS active
 FROM unnest(ARRAY['a_evolution_proposals','a_evolution_decisions','a_bot_position_profiles','a_evolution_rollout']) t;
INSERT INTO a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,digest,recipient_ref)
 SELECT org,space_id,thread_id,row_number() OVER(ORDER BY id),id,id::text,'confirm',owner_id,ai_org_id::text,diff_digest,owner_id
 FROM a_evolution_proposals;
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,
 review_decision_id,review_basis_digest,review_preview_digest,workflow_target_id,workflow_target_edition,workflow_target_version,workflow_content_digest,result_ref)
 VALUES(:'a',:'a','evo-org','evo-space',:'team','evo-owner','confirmed',:'a',repeat('c',64),:'a','evo-pass-a',repeat('a',64),repeat('b',64),
 :'wa',1,8101,encode(sha256(convert_to(jsonb_build_object('name','双审交付流','purpose','验证','enabled',true,
 'route_source','order','nodes',:'nodes'::jsonb)::text,'UTF8')),'hex'),'bot:evo-owner-bot');
INSERT INTO ai_org_internal_workflows(team,version,nodes,author,reason,workflow_id,edition,name,purpose,enabled,route_source,evolution_decision_id)
 VALUES(:'team',8101,:'nodes','evo-owner','验证',:'wa',1,'双审交付流','验证',true,'order',:'a');
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,
 review_decision_id,review_basis_digest,review_preview_digest,workflow_target_id,workflow_target_edition,workflow_target_version,workflow_content_digest,result_ref)
 VALUES(:'c',:'c','evo-org','evo-space',:'team','evo-owner','confirmed',:'c',repeat('c',64),:'c',NULL,repeat('a',64),repeat('b',64),
 NULL,1,8103,encode(sha256(convert_to(jsonb_build_object('name','双审交付流','purpose','验证','enabled',true,
 'route_source','order','nodes',:'nodes'::jsonb)::text,'UTF8')),'hex'),'bot:evo-owner-bot');
INSERT INTO a_bot_position_profiles(org,space_id,ai_org_id,bot_id,role_key,membership_kind,membership_instance_id,owner_id,
 positioning,responsibilities,boundaries,acceptance_criteria,content_digest,updated_from_proposal_id)
 SELECT 'evo-org','evo-space',ai_org,bot,'bot:'||bot,'native',membership_instance_id,'evo-owner','负责人','["审核"]','["限本组"]','["交付"]',repeat('a',64),:'c'
 FROM ai_org_members WHERE ai_org=:'team';
SELECT 1/((count(*)=1)::int) AS profile FROM a_bot_position_profiles;
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,
 review_decision_id,review_basis_digest,review_preview_digest,workflow_target_id,workflow_target_edition,workflow_target_version,workflow_content_digest,result_ref)
 VALUES(:'reuse',:'reuse','evo-org','evo-space',:'team','evo-owner','confirmed',:'reuse',repeat('c',64),:'reuse','evo-pass-reuse',repeat('a',64),repeat('b',64),
 :'wb',1,8102,encode(sha256(convert_to(jsonb_build_object('name','双审交付流','purpose','验证','enabled',true,
 'route_source','order','nodes',:'nodes'::jsonb)::text,'UTF8')),'hex'),'bot:evo-owner-bot');
SAVEPOINT sp_wf_reuse;
\set ON_ERROR_STOP off
INSERT INTO ai_org_internal_workflows(team,version,nodes,author,reason,workflow_id,edition,name,purpose,enabled,route_source,evolution_decision_id)
 VALUES(:'team',8102,:'nodes','evo-owner','验证',:'wb',1,'双审交付流','验证',true,'order',:'reuse');
\set actual :SQLSTATE
\set reuse_message :LAST_ERROR_MESSAGE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_wf_reuse;
\echo wf_reuse expected 23505 actual :actual
SELECT 1/((:'actual'='23505' AND strpos(:'reuse_message','ai_org_internal_workflows_evolution_decision_id_key')>0)::int) AS verified;
RELEASE SAVEPOINT sp_wf_reuse;
SAVEPOINT sp_wf_missing;
\set ON_ERROR_STOP off
INSERT INTO ai_org_internal_workflows(team,version,nodes,author,reason,workflow_id,edition,name,purpose,enabled,route_source,evolution_decision_id)
 VALUES(:'team',8102,:'nodes','evo-owner','验证',:'wb',1,'双审交付流','验证',true,'order',:'b');
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_wf_missing;
\echo wf_missing expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_wf_missing;
SAVEPOINT sp_fk;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,
 review_decision_id,review_basis_digest,review_preview_digest,workflow_target_id,workflow_target_edition,workflow_target_version,workflow_content_digest,result_ref)
 VALUES(:'b',:'b','evo-org','evo-space',:'team','evo-owner','confirmed',:'b',repeat('c',64),gen_random_uuid(),'evo-pass-b',repeat('a',64),repeat('b',64),
 :'wb',1,8102,encode(sha256(convert_to(jsonb_build_object('name','双审交付流','purpose','验证','enabled',true,
 'route_source','order','nodes',:'nodes'::jsonb)::text,'UTF8')),'hex'),'bot:evo-owner-bot');
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_fk;
\echo fk expected 23503 actual :actual
SELECT 1/((:'actual'='23503')::int) AS verified;
RELEASE SAVEPOINT sp_fk;
SAVEPOINT before_no_review;
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,
 review_decision_id,review_basis_digest,review_preview_digest,workflow_target_id,workflow_target_edition,workflow_target_version,workflow_content_digest,result_ref)
 VALUES(:'b',:'b','evo-org','evo-space',:'team','evo-owner','confirmed',:'b',repeat('c',64),:'b',NULL,repeat('a',64),repeat('b',64),
 :'wb',1,8102,encode(sha256(convert_to(jsonb_build_object('name','双审交付流','purpose','验证','enabled',true,
 'route_source','order','nodes',:'nodes'::jsonb)::text,'UTF8')),'hex'),'bot:evo-owner-bot');
SAVEPOINT sp_wf_no_review;
\set ON_ERROR_STOP off
INSERT INTO ai_org_internal_workflows(team,version,nodes,author,reason,workflow_id,edition,name,purpose,enabled,route_source,evolution_decision_id)
 VALUES(:'team',8102,:'nodes','evo-owner','验证',:'wb',1,'双审交付流','验证',true,'order',:'b');
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_wf_no_review;
\echo wf_no_review expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_wf_no_review;
ROLLBACK TO SAVEPOINT before_no_review;
SAVEPOINT before_conflict_review;
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,
 review_decision_id,review_basis_digest,review_preview_digest,workflow_target_id,workflow_target_edition,workflow_target_version,workflow_content_digest,result_ref)
 VALUES(:'b',:'b','evo-org','evo-space',:'team','evo-owner','confirmed',:'b',repeat('c',64),:'b','evo-conflict',repeat('a',64),repeat('b',64),
 :'wb',1,8102,encode(sha256(convert_to(jsonb_build_object('name','双审交付流','purpose','验证','enabled',true,
 'route_source','order','nodes',:'nodes'::jsonb)::text,'UTF8')),'hex'),'bot:evo-owner-bot');
SAVEPOINT sp_wf_conflict_review;
\set ON_ERROR_STOP off
INSERT INTO ai_org_internal_workflows(team,version,nodes,author,reason,workflow_id,edition,name,purpose,enabled,route_source,evolution_decision_id)
 VALUES(:'team',8102,:'nodes','evo-owner','验证',:'wb',1,'双审交付流','验证',true,'order',:'b');
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_wf_conflict_review;
\echo wf_conflict_review expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_wf_conflict_review;
ROLLBACK TO SAVEPOINT before_conflict_review;
INSERT INTO a_evolution_decisions(id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,audit_event_id,
 review_decision_id,review_basis_digest,review_preview_digest,workflow_target_id,workflow_target_edition,workflow_target_version,workflow_content_digest,result_ref)
 VALUES(:'b',:'b','evo-org','evo-space',:'team','evo-owner','confirmed',:'b',repeat('c',64),:'b','evo-pass-b',repeat('a',64),repeat('b',64),
 :'wb',1,8102,encode(sha256(convert_to(jsonb_build_object('name','双审交付流','purpose','验证','enabled',true,
 'route_source','order','nodes',:'nodes'::jsonb)::text,'UTF8')),'hex'),'bot:evo-owner-bot');
SAVEPOINT sp_wf_rename_only;
\set ON_ERROR_STOP off
INSERT INTO ai_org_internal_workflows(team,version,nodes,author,reason,workflow_id,edition,name,purpose,enabled,route_source,evolution_decision_id)
 VALUES(:'team',8102,:'nodes','evo-owner','验证',:'wb',1,'仅修改流程名','验证',true,'order',:'b');
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_wf_rename_only;
\echo wf_rename_only expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_wf_rename_only;
SAVEPOINT sp_wf_wrong_obj;
\set ON_ERROR_STOP off
INSERT INTO ai_org_internal_workflows(team,version,nodes,author,reason,workflow_id,edition,name,purpose,enabled,route_source,evolution_decision_id)
 VALUES(:'team',8102,:'nodes','evo-owner','验证',:'wa',1,'双审交付流','验证',true,'order',:'b');
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_wf_wrong_obj;
\echo wf_wrong_obj expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_wf_wrong_obj;
SAVEPOINT sp_wf_version;
\set ON_ERROR_STOP off
INSERT INTO ai_org_internal_workflows(team,version,nodes,author,reason,workflow_id,edition,name,purpose,enabled,route_source,evolution_decision_id)
 VALUES(:'team',8104,:'nodes','evo-owner','验证',:'wb',1,'双审交付流','验证',true,'order',:'b');
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_wf_version;
\echo wf_version expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_wf_version;
SAVEPOINT sp_wf_content;
\set ON_ERROR_STOP off
INSERT INTO ai_org_internal_workflows(team,version,nodes,author,reason,workflow_id,edition,name,purpose,enabled,route_source,evolution_decision_id)
 VALUES(:'team',8102,:'nodes','evo-owner','验证',:'wb',1,'双审交付流','不同用途',true,'order',:'b');
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_wf_content;
\echo wf_content expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_wf_content;
SAVEPOINT sp_dec_upd;
\set ON_ERROR_STOP off
UPDATE a_evolution_decisions SET reason='更新';
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_dec_upd;
\echo dec_upd expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_dec_upd;
SAVEPOINT sp_dec_del;
\set ON_ERROR_STOP off
DELETE FROM a_evolution_decisions;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_dec_del;
\echo dec_del expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_dec_del;
SAVEPOINT sp_evo_rollout;
\set ON_ERROR_STOP off
UPDATE a_evolution_rollout SET enabled=false;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_evo_rollout;
\echo evo_rollout expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_evo_rollout;
SET LOCAL app.space_id='evo-other';
SELECT 1/((NOT EXISTS(SELECT FROM a_evolution_proposals) AND NOT EXISTS(SELECT FROM a_evolution_rollout)
 AND NOT EXISTS(SELECT FROM a_evolution_decisions) AND NOT EXISTS(SELECT FROM a_bot_position_profiles)
 AND NOT EXISTS(SELECT FROM ai_org_internal_workflows))::int) AS no_space_id;
SAVEPOINT sp_evo_space_id;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_rollout DEFAULT VALUES;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_evo_space_id;
\echo evo_space_id expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_evo_space_id;
SET LOCAL app.org_id='evo-org';
SET LOCAL app.space_id='evo-space';
SET LOCAL app.user_id='evo-owner';
SET LOCAL app.rls_bypass='off';
SET LOCAL app.user_id='evo-other';
SELECT 1/((NOT EXISTS(SELECT FROM a_evolution_proposals) AND NOT EXISTS(SELECT FROM a_evolution_rollout)
 AND NOT EXISTS(SELECT FROM a_evolution_decisions) AND NOT EXISTS(SELECT FROM a_bot_position_profiles)
 AND NOT EXISTS(SELECT FROM ai_org_internal_workflows))::int) AS no_user_id;
SAVEPOINT sp_evo_user_id;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_rollout DEFAULT VALUES;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_evo_user_id;
\echo evo_user_id expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_evo_user_id;
SET LOCAL app.org_id='evo-org';
SET LOCAL app.space_id='evo-space';
SET LOCAL app.user_id='evo-owner';
SET LOCAL app.rls_bypass='off';
SET LOCAL app.org_id='evo-other';
SELECT 1/((NOT EXISTS(SELECT FROM a_evolution_proposals) AND NOT EXISTS(SELECT FROM a_evolution_rollout)
 AND NOT EXISTS(SELECT FROM a_evolution_decisions) AND NOT EXISTS(SELECT FROM a_bot_position_profiles)
 AND NOT EXISTS(SELECT FROM ai_org_internal_workflows))::int) AS no_org_id;
SAVEPOINT sp_evo_org_id;
\set ON_ERROR_STOP off
INSERT INTO a_evolution_rollout DEFAULT VALUES;
\set actual :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT sp_evo_org_id;
\echo evo_org_id expected 42501 actual :actual
SELECT 1/((:'actual'='42501')::int) AS verified;
RELEASE SAVEPOINT sp_evo_org_id;
SET LOCAL app.org_id='evo-org';
SET LOCAL app.space_id='evo-space';
SET LOCAL app.user_id='evo-owner';
SET LOCAL app.rls_bypass='off';
ROLLBACK;
\echo phase 3 remove only the committed synthetic parents
\connect :db :admin
SET search_path=torchling_governance,public;
BEGIN;
DELETE FROM ai_org_internal_workflows WHERE team=:'team' AND version=8100 AND evolution_decision_id=:'reuse';
DELETE FROM a_event WHERE org='evo-org';
DELETE FROM a_intent_review WHERE org='evo-org';
DELETE FROM a_evolution_rollout WHERE ai_org_id=:'team';
DELETE FROM a_evolution_proposals WHERE ai_org_id=:'team';
DELETE FROM ai_organizations WHERE id=:'team';
DELETE FROM public.bots WHERE id='evo-owner-bot';
DELETE FROM public.spaces WHERE id='evo-space';
DELETE FROM public.organization WHERE id='evo-org';
DELETE FROM public."user" WHERE id='evo-owner';
SELECT 1/((SELECT jsonb_build_array(
 (SELECT count(*) FROM public."user"),
 (SELECT count(*) FROM public.organization),
 (SELECT count(*) FROM public.member),
 (SELECT count(*) FROM public.spaces),
 (SELECT count(*) FROM public.space_members),
 (SELECT count(*) FROM public.bots),
 (SELECT count(*) FROM public.threads),
 (SELECT count(*) FROM ai_organizations),
 (SELECT count(*) FROM ai_org_members),
 (SELECT count(*) FROM ai_org_internal_workflows),
 (SELECT count(*) FROM a_evolution_proposals),
 (SELECT count(*) FROM a_evolution_decisions),
 (SELECT count(*) FROM a_bot_position_profiles),
 (SELECT count(*) FROM a_evolution_rollout),
 (SELECT count(*) FROM a_intent_review),
 (SELECT count(*) FROM a_event)
)=:'baseline'::jsonb)::int) AS zero_residue;
COMMIT;
