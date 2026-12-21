\set ON_ERROR_STOP on
-- Disposable PG15 only. The fixture owns o/home, o/team and the two active bots.
-- Run the normal path twice as the isolated administrator. For the interleaving
-- check run race=seed, two simultaneous race=exchange clients, then race=check.
SELECT 1 / ((current_setting('server_version_num')::int/10000=15
 AND inet_server_addr()='127.0.0.1'::inet AND inet_server_port() NOT IN (53134,54134,55434,56134,61491,61492)
 AND current_database() LIKE 'ep_full%')::int) AS isolated_pg15;
\if :{?race}
SELECT :'race'='seed' AS seed, :'race'='exchange' AS redeem \gset
BEGIN;
SET LOCAL search_path=pg_catalog,torchling_governance,public;
SET LOCAL app.rls_bypass='off';
SET LOCAL app.org_id='o'; SET LOCAL app.space_id='home'; SET LOCAL app.user_id='u';
\if :seed
SET LOCAL ROLE rakazo_app;
INSERT INTO a_runtime_pair_tokens(token_hash,org,space_id,user_id,session_id,session_digest,node_kind,expires_at)
 VALUES(repeat('9',64),'o','home','u','fixture',sha256('fixture'::bytea),'remote',statement_timestamp()+interval '5 minutes');
\elif :redeem
SET LOCAL ROLE tl_runtime_binding;
SELECT set_config('app.pair_token_hash',repeat('9',64),true),set_config('app.revoking_session_id','',true);
SELECT count(*) FROM a_runtime_pair_tokens WHERE token_hash=repeat('9',64);
SELECT pg_advisory_xact_lock(hashtextextended('user-devices:u',0));
SELECT token_hash FROM a_runtime_pair_tokens WHERE token_hash=repeat('9',64) FOR UPDATE;
UPDATE a_runtime_pair_tokens SET consumed_at=clock_timestamp(),issued_device_id='race-fixture'
 WHERE current_setting('app.pair_token_hash')=repeat('9',64) AND EXISTS
 (SELECT FROM a_runtime_pair_tokens WHERE token_hash=repeat('9',64) AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp());
\echo race_won :ROW_COUNT
\else
SELECT 1 / count(*) AS one_winner FROM a_runtime_pair_tokens WHERE token_hash=repeat('9',64)
 AND consumed_at IS NOT NULL AND issued_device_id='race-fixture' AND revoked_at IS NULL;
DELETE FROM a_runtime_pair_tokens WHERE token_hash=repeat('9',64) AND issued_device_id='race-fixture';
SELECT 1/((count(*)=0)::int) AS zero_residue FROM a_runtime_pair_tokens WHERE token_hash=repeat('9',64);
\endif
COMMIT;
\else
BEGIN;
SET LOCAL search_path=pg_catalog,torchling_governance,public;
SET LOCAL app.rls_bypass='off';
SET LOCAL app.org_id='o'; SET LOCAL app.space_id='home'; SET LOCAL app.user_id='u';
SELECT 1/((count(*)=3 AND bool_and(c.relowner='tl_stage_a_migrator'::regrole AND relrowsecurity AND relforcerowsecurity
 AND NOT EXISTS(SELECT FROM aclexplode(c.relacl) acl WHERE grantee=0)))::int) AS three_forced_tables
 FROM pg_class c WHERE relnamespace='torchling_governance'::regnamespace AND relname IN ('a_runtime_nodes','a_bot_harness_profiles','a_runtime_pair_tokens');
SELECT 1/((count(*)=3 AND bool_and(NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND rolcanlogin
 AND has_schema_privilege(rolname,'torchling_governance','USAGE') AND NOT has_schema_privilege(rolname,'torchling_governance','CREATE')))::int) AS restricted_logins
 FROM pg_roles WHERE rolname IN ('rakazo_app','tl_runtime_binding','tl_stage_a_migrator');
SELECT 1/((NOT has_any_column_privilege('rakazo_app','bot_device_binding','SELECT,INSERT,UPDATE,REFERENCES')
 AND NOT has_table_privilege('rakazo_app','bot_device_binding','DELETE,TRUNCATE,TRIGGER')
 AND NOT has_column_privilege('tl_runtime_binding','public.user_devices','sessionId','UPDATE')
 AND NOT has_any_column_privilege('tl_runtime_binding','public.session','INSERT,UPDATE')
 AND NOT has_table_privilege('tl_runtime_binding','public.session','DELETE')
 AND has_table_privilege('tl_runtime_binding','public.session','SELECT')
 AND has_column_privilege('tl_runtime_binding','public.user_devices','revokedAt','UPDATE')
 AND has_column_privilege('tl_runtime_binding','a_local_run','receipt_cursor','UPDATE')
 AND NOT has_table_privilege('tl_runtime_binding','a_local_run','DELETE')
 AND NOT has_any_column_privilege('tl_runtime_binding','a_bot_harness_profiles','UPDATE')
 AND NOT has_any_column_privilege('rakazo_app','a_bot_harness_profiles','UPDATE')
 AND NOT has_table_privilege('tl_runtime_binding','a_bot_harness_profiles','DELETE')
 AND NOT has_table_privilege('rakazo_app','a_bot_harness_profiles','DELETE'))::int) AS least_privilege;
SELECT 1/((count(*)=1)::int) AS override_loaded FROM pg_proc WHERE proname='device_current_binding'
 AND prosrc LIKE '%harness_bot_id IS NOT NULL%' AND prosrc LIKE '%harness_host_id=''local''%';
SET LOCAL ROLE rakazo_app;
SELECT current_user,1/((current_user='rakazo_app')::int) AS app_login;
INSERT INTO a_runtime_nodes(org,space_id,user_id,device_id,node_kind,os_platform)
 VALUES ('o','home','u','sql-a','local','win32'),('o','home','u','sql-b','remote','win32');
INSERT INTO a_runtime_pair_tokens(token_hash,org,space_id,user_id,session_id,session_digest,node_kind,expires_at)
 SELECT repeat(x,64),'o','home','u',sid,sha256(sid::bytea),'remote',statement_timestamp()+interval '5 minutes'
 FROM (VALUES('a','fixture'),('b','second')) codes(x,sid);
SAVEPOINT negative_1;
\set ON_ERROR_STOP off
SELECT * FROM bot_device_binding;
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_1;
RELEASE SAVEPOINT negative_1;
\echo app_ledger expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_1;
SAVEPOINT negative_2;
\set ON_ERROR_STOP off
INSERT INTO a_bot_harness_profiles(binding_id) VALUES(gen_random_uuid());
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_2;
RELEASE SAVEPOINT negative_2;
\echo app_insert_profile expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_2;
SAVEPOINT negative_3;
\set ON_ERROR_STOP off
UPDATE a_bot_harness_profiles SET model_id='x';
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_3;
RELEASE SAVEPOINT negative_3;
\echo app_immutable expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_3;
SAVEPOINT negative_4;
\set ON_ERROR_STOP off
DELETE FROM a_bot_harness_profiles;
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_4;
RELEASE SAVEPOINT negative_4;
\echo app_delete expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_4;
SAVEPOINT negative_5;
\set ON_ERROR_STOP off
UPDATE a_runtime_nodes SET node_kind='remote';
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_5;
RELEASE SAVEPOINT negative_5;
\echo app_node_kind expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_5;
SAVEPOINT negative_6;
\set ON_ERROR_STOP off
SELECT session_id FROM a_runtime_pair_tokens;
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_6;
RELEASE SAVEPOINT negative_6;
\echo app_token_secret expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_6;
SAVEPOINT negative_7;
\set ON_ERROR_STOP off
UPDATE a_runtime_pair_tokens SET consumed_at=now();
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_7;
RELEASE SAVEPOINT negative_7;
\echo app_token_update expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_7;
SAVEPOINT negative_8;
\set ON_ERROR_STOP off
INSERT INTO a_runtime_pair_tokens(consumed_at) VALUES(now());
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_8;
RELEASE SAVEPOINT negative_8;
\echo app_token_terminal expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_8;
SAVEPOINT negative_9;
\set ON_ERROR_STOP off
DELETE FROM a_runtime_pair_tokens;
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_9;
RELEASE SAVEPOINT negative_9;
\echo app_delete_token expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_9;
SAVEPOINT negative_10;
\set ON_ERROR_STOP off
DELETE FROM a_runtime_nodes;
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_10;
RELEASE SAVEPOINT negative_10;
\echo app_delete_node expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_10;
SET LOCAL ROLE tl_runtime_binding;
SELECT current_user,1/((current_user='tl_runtime_binding')::int) AS binding_login;
SAVEPOINT negative_11;
\set ON_ERROR_STOP off
UPDATE public.session SET "expiresAt"=now();
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_11;
RELEASE SAVEPOINT negative_11;
\echo session_write expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_11;
SAVEPOINT negative_12;
\set ON_ERROR_STOP off
UPDATE public.user_devices SET "sessionId"='x';
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_12;
RELEASE SAVEPOINT negative_12;
\echo session_move expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_12;
SAVEPOINT negative_13;
\set ON_ERROR_STOP off
UPDATE a_bot_harness_profiles SET model_id='x';
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_13;
RELEASE SAVEPOINT negative_13;
\echo profile_write expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_13;
SAVEPOINT negative_14;
\set ON_ERROR_STOP off
DELETE FROM a_bot_harness_profiles;
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_14;
RELEASE SAVEPOINT negative_14;
\echo profile_delete expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_14;
SAVEPOINT negative_15;
\set ON_ERROR_STOP off
DELETE FROM a_local_run;
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_15;
RELEASE SAVEPOINT negative_15;
\echo run_delete expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_15;
SAVEPOINT negative_16;
\set ON_ERROR_STOP off
UPDATE a_local_run SET user_id='x';
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_16;
RELEASE SAVEPOINT negative_16;
\echo run_scope expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_16;
SAVEPOINT negative_17;
\set ON_ERROR_STOP off
INSERT INTO a_runtime_pair_tokens(session_id) VALUES('x');
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_17;
RELEASE SAVEPOINT negative_17;
\echo token_new expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_17;
SAVEPOINT negative_18;
\set ON_ERROR_STOP off
DELETE FROM a_runtime_pair_tokens;
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_18;
RELEASE SAVEPOINT negative_18;
\echo token_delete expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_18;
SAVEPOINT negative_19;
\set ON_ERROR_STOP off
UPDATE a_runtime_pair_tokens SET user_id='x';
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_19;
RELEASE SAVEPOINT negative_19;
\echo token_redirect expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_19;
SAVEPOINT negative_20;
\set ON_ERROR_STOP off
UPDATE a_runtime_nodes SET hostname='x';
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_20;
RELEASE SAVEPOINT negative_20;
\echo node_facts expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_20;
SAVEPOINT negative_21;
\set ON_ERROR_STOP off
UPDATE bot_device_binding SET device_id='x';
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_21;
RELEASE SAVEPOINT negative_21;
\echo binding_update expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_21;
SAVEPOINT negative_22;
\set ON_ERROR_STOP off
UPDATE device_binding_events SET version=0;
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_22;
RELEASE SAVEPOINT negative_22;
\echo event_change expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_22;
SAVEPOINT negative_23;
\set ON_ERROR_STOP off
UPDATE harness_requests SET target='{}';
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_23;
RELEASE SAVEPOINT negative_23;
\echo ticket_change expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_23;
SAVEPOINT negative_24;
SET LOCAL app.pair_token_hash=''; SET LOCAL app.revoking_session_id='';
SELECT 1/((count(*)=0)::int) AS no_context FROM a_runtime_pair_tokens;
ROLLBACK TO SAVEPOINT negative_24;
RELEASE SAVEPOINT negative_24;
SAVEPOINT negative_25;
SET LOCAL app.pair_token_hash='bad';
SELECT 1/((count(*)=0)::int) AS wrong_hash FROM a_runtime_pair_tokens;
ROLLBACK TO SAVEPOINT negative_25;
RELEASE SAVEPOINT negative_25;
SAVEPOINT negative_26;
SET LOCAL app.revoking_session_id='bad';
SELECT 1/((count(*)=0)::int) AS wrong_session FROM a_runtime_pair_tokens;
ROLLBACK TO SAVEPOINT negative_26;
RELEASE SAVEPOINT negative_26;
SAVEPOINT negative_27;
SELECT set_config('app.pair_token_hash',repeat('a',64),true),set_config('app.revoking_session_id','fixture',true);
SELECT 1/((count(*)=0)::int) AS dual_context FROM a_runtime_pair_tokens;
ROLLBACK TO SAVEPOINT negative_27;
RELEASE SAVEPOINT negative_27;
SELECT set_config('app.pair_token_hash',repeat('a',64),true),set_config('app.revoking_session_id','',true);
SELECT 1/((count(*)=1)::int) AS consume_scope FROM a_runtime_pair_tokens;
SAVEPOINT negative_28;
\set ON_ERROR_STOP off
UPDATE a_runtime_pair_tokens SET revoked_at=clock_timestamp() WHERE current_setting('app.pair_token_hash')=repeat('a',64) AND EXISTS
 (SELECT FROM a_runtime_pair_tokens WHERE token_hash=repeat('a',64) AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp());
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_28;
RELEASE SAVEPOINT negative_28;
\echo consume_cannot_revoke expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_28;
UPDATE a_runtime_pair_tokens SET consumed_at=clock_timestamp(),issued_device_id='sql-a' WHERE current_setting('app.pair_token_hash')=repeat('a',64) AND EXISTS
 (SELECT FROM a_runtime_pair_tokens WHERE token_hash=repeat('a',64) AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp());
SELECT 1/((:ROW_COUNT=1)::int) AS consumed_once;
SELECT set_config('app.pair_token_hash','',true),set_config('app.revoking_session_id','second',true);
SAVEPOINT negative_29;
\set ON_ERROR_STOP off
UPDATE a_runtime_pair_tokens SET consumed_at=clock_timestamp(),issued_device_id='sql-b' WHERE current_setting('app.revoking_session_id')='second' AND EXISTS
 (SELECT FROM a_runtime_pair_tokens WHERE session_id='second' AND consumed_at IS NULL AND revoked_at IS NULL);
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_29;
RELEASE SAVEPOINT negative_29;
\echo revoke_cannot_consume expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_29;
UPDATE a_runtime_pair_tokens SET revoked_at=clock_timestamp() WHERE current_setting('app.revoking_session_id')='second' AND EXISTS
 (SELECT FROM a_runtime_pair_tokens WHERE session_id='second' AND consumed_at IS NULL AND revoked_at IS NULL);
SELECT 1/((:ROW_COUNT=1)::int) AS revoked_once;
SET LOCAL app.revoking_session_id='';
SET LOCAL app.space_id='home';
SELECT id FROM public.bots WHERE id='b3' AND "spaceId"='home' AND "userId"='u' FOR UPDATE;
SELECT 1/((:ROW_COUNT=1)::int) AS owned_home;
INSERT INTO bot_device_binding(org,space_id,user_id,bot_id,device_id,binding_version,proof_ref,id)
 VALUES('o','home','u','b3','sql-a',1,'fixture','10000000-0000-4000-8000-000000000011');
SAVEPOINT negative_30;
\set ON_ERROR_STOP off
INSERT INTO a_bot_harness_profiles(org,space_id,user_id,bot_id,binding_id,device_id,binding_version,agent_id,model_id,permission_mode,reasoning_effort,profile_digest)
 VALUES('o','home','u','b3','10000000-0000-4000-8000-000000000011','sql-b',1,'codex','test','read_only','medium',
 encode(sha256('{"agentId":"codex","deviceId":"sql-a","modelId":"test","permissionMode":"read_only","reasoningEffort":"medium"}'::bytea),'hex'));
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_30;
RELEASE SAVEPOINT negative_30;
\echo reject_wrong_device_home expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_30;
SAVEPOINT negative_31;
\set ON_ERROR_STOP off
INSERT INTO a_bot_harness_profiles(org,space_id,user_id,bot_id,binding_id,device_id,binding_version,agent_id,model_id,permission_mode,reasoning_effort,profile_digest)
 VALUES('o','home','u','b3','10000000-0000-4000-8000-000000000011','sql-a',2,'codex','test','read_only','medium',
 encode(sha256('{"agentId":"codex","deviceId":"sql-a","modelId":"test","permissionMode":"read_only","reasoningEffort":"medium"}'::bytea),'hex'));
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_31;
RELEASE SAVEPOINT negative_31;
\echo reject_wrong_version_home expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_31;
INSERT INTO a_bot_harness_profiles(org,space_id,user_id,bot_id,binding_id,device_id,binding_version,agent_id,model_id,permission_mode,reasoning_effort,profile_digest)
 VALUES('o','home','u','b3','10000000-0000-4000-8000-000000000011','sql-a',1,'codex','test','read_only','medium',
 encode(sha256('{"agentId":"codex","deviceId":"sql-a","modelId":"test","permissionMode":"read_only","reasoningEffort":"medium"}'::bytea),'hex'));
INSERT INTO device_binding_events(org,space_id,user_id,bot_id,request_id,action,version,old_id,new_id,device_id,confirmation_id,session_digest)
 VALUES('o','home','u','b3',gen_random_uuid(),'bind',1,NULL,'10000000-0000-4000-8000-000000000011','sql-a',NULL,sha256('fixture'::bytea));
SELECT 1/(((SELECT count(*) FROM bot_device_binding WHERE bot_id='b3' AND ends_at IS NULL)=1
 AND (SELECT count(*) FROM a_bot_harness_profiles WHERE bot_id='b3')=1
 AND (SELECT max(version) FROM device_binding_events WHERE bot_id='b3')=1)::int) AS home_v1;
UPDATE bot_device_binding SET ends_at=clock_timestamp() WHERE id='10000000-0000-4000-8000-000000000011' AND ends_at IS NULL;
SELECT 1/((:ROW_COUNT=1)::int) AS closed_home_v1;
INSERT INTO bot_device_binding(org,space_id,user_id,bot_id,device_id,binding_version,proof_ref,id)
 VALUES('o','home','u','b3','sql-a',2,'fixture','10000000-0000-4000-8000-000000000012');
INSERT INTO a_bot_harness_profiles(org,space_id,user_id,bot_id,binding_id,device_id,binding_version,agent_id,model_id,permission_mode,reasoning_effort,profile_digest)
 VALUES('o','home','u','b3','10000000-0000-4000-8000-000000000012','sql-a',2,'codex','test','read_only','high',
 encode(sha256('{"agentId":"codex","deviceId":"sql-a","modelId":"test","permissionMode":"read_only","reasoningEffort":"high"}'::bytea),'hex'));
INSERT INTO device_binding_events(org,space_id,user_id,bot_id,request_id,action,version,old_id,new_id,device_id,confirmation_id,session_digest)
 VALUES('o','home','u','b3',gen_random_uuid(),'replace',2,'10000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000012','sql-a',gen_random_uuid(),sha256('fixture'::bytea));
SELECT 1/(((SELECT count(*) FROM bot_device_binding WHERE bot_id='b3' AND ends_at IS NULL)=1
 AND (SELECT count(*) FROM a_bot_harness_profiles WHERE bot_id='b3')=2
 AND (SELECT max(version) FROM device_binding_events WHERE bot_id='b3')=2)::int) AS home_v2;
UPDATE bot_device_binding SET ends_at=clock_timestamp() WHERE id='10000000-0000-4000-8000-000000000012' AND ends_at IS NULL;
SELECT 1/((:ROW_COUNT=1)::int) AS closed_home_v2;
INSERT INTO bot_device_binding(org,space_id,user_id,bot_id,device_id,binding_version,proof_ref,id)
 VALUES('o','home','u','b3','sql-b',3,'fixture','10000000-0000-4000-8000-000000000013');
INSERT INTO a_bot_harness_profiles(org,space_id,user_id,bot_id,binding_id,device_id,binding_version,agent_id,model_id,permission_mode,reasoning_effort,profile_digest)
 VALUES('o','home','u','b3','10000000-0000-4000-8000-000000000013','sql-b',3,'codex','test','read_only','medium',
 encode(sha256('{"agentId":"codex","deviceId":"sql-b","modelId":"test","permissionMode":"read_only","reasoningEffort":"medium"}'::bytea),'hex'));
INSERT INTO device_binding_events(org,space_id,user_id,bot_id,request_id,action,version,old_id,new_id,device_id,confirmation_id,session_digest)
 VALUES('o','home','u','b3',gen_random_uuid(),'replace',3,'10000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000013','sql-b',gen_random_uuid(),sha256('fixture'::bytea));
SELECT 1/(((SELECT count(*) FROM bot_device_binding WHERE bot_id='b3' AND ends_at IS NULL)=1
 AND (SELECT count(*) FROM a_bot_harness_profiles WHERE bot_id='b3')=3
 AND (SELECT max(version) FROM device_binding_events WHERE bot_id='b3')=3)::int) AS home_v3;
UPDATE bot_device_binding SET ends_at=clock_timestamp() WHERE id='10000000-0000-4000-8000-000000000013' AND ends_at IS NULL;
SELECT 1/((:ROW_COUNT=1)::int) AS closed_home_v3;
INSERT INTO device_binding_events(org,space_id,user_id,bot_id,request_id,action,version,old_id,new_id,device_id,confirmation_id,session_digest)
 VALUES('o','home','u','b3',gen_random_uuid(),'unbind',4,'10000000-0000-4000-8000-000000000013',NULL,NULL,NULL,sha256('fixture'::bytea));
SELECT 1/(((SELECT count(*) FROM bot_device_binding WHERE bot_id='b3' AND ends_at IS NULL)=0
 AND (SELECT count(*) FROM a_bot_harness_profiles WHERE bot_id='b3')=3
 AND (SELECT max(version) FROM device_binding_events WHERE bot_id='b3')=4)::int) AS home_v4;
INSERT INTO bot_device_binding(org,space_id,user_id,bot_id,device_id,binding_version,proof_ref,id)
 VALUES('o','home','u','b3','sql-a',5,'fixture','10000000-0000-4000-8000-000000000015');
INSERT INTO a_bot_harness_profiles(org,space_id,user_id,bot_id,binding_id,device_id,binding_version,agent_id,model_id,permission_mode,reasoning_effort,profile_digest)
 VALUES('o','home','u','b3','10000000-0000-4000-8000-000000000015','sql-a',5,'codex','test','read_only','medium',
 encode(sha256('{"agentId":"codex","deviceId":"sql-a","modelId":"test","permissionMode":"read_only","reasoningEffort":"medium"}'::bytea),'hex'));
INSERT INTO device_binding_events(org,space_id,user_id,bot_id,request_id,action,version,old_id,new_id,device_id,confirmation_id,session_digest)
 VALUES('o','home','u','b3',gen_random_uuid(),'bind',5,NULL,'10000000-0000-4000-8000-000000000015','sql-a',NULL,sha256('fixture'::bytea));
SELECT 1/(((SELECT count(*) FROM bot_device_binding WHERE bot_id='b3' AND ends_at IS NULL)=1
 AND (SELECT count(*) FROM a_bot_harness_profiles WHERE bot_id='b3')=4
 AND (SELECT max(version) FROM device_binding_events WHERE bot_id='b3')=5)::int) AS home_v5;
SET LOCAL app.space_id='team';
SELECT id FROM public.bots WHERE id='org-bot' AND "spaceId"='team' AND "userId"='u' FOR UPDATE;
SELECT 1/((:ROW_COUNT=1)::int) AS owned_team;
INSERT INTO bot_device_binding(org,space_id,user_id,bot_id,device_id,binding_version,proof_ref,id)
 VALUES('o','team','u','org-bot','sql-a',1,'fixture','10000000-0000-4000-8000-000000000021');
SAVEPOINT negative_32;
\set ON_ERROR_STOP off
INSERT INTO a_bot_harness_profiles(org,space_id,user_id,bot_id,binding_id,device_id,binding_version,agent_id,model_id,permission_mode,reasoning_effort,profile_digest)
 VALUES('o','team','u','org-bot','10000000-0000-4000-8000-000000000021','sql-b',1,'codex','test','read_only','medium',
 encode(sha256('{"agentId":"codex","deviceId":"sql-a","modelId":"test","permissionMode":"read_only","reasoningEffort":"medium"}'::bytea),'hex'));
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_32;
RELEASE SAVEPOINT negative_32;
\echo reject_wrong_device_team expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_32;
SAVEPOINT negative_33;
\set ON_ERROR_STOP off
INSERT INTO a_bot_harness_profiles(org,space_id,user_id,bot_id,binding_id,device_id,binding_version,agent_id,model_id,permission_mode,reasoning_effort,profile_digest)
 VALUES('o','team','u','org-bot','10000000-0000-4000-8000-000000000021','sql-a',2,'codex','test','read_only','medium',
 encode(sha256('{"agentId":"codex","deviceId":"sql-a","modelId":"test","permissionMode":"read_only","reasoningEffort":"medium"}'::bytea),'hex'));
\set state :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT negative_33;
RELEASE SAVEPOINT negative_33;
\echo reject_wrong_version_team expected 42501 actual :state
SELECT 1/((:'state'='42501')::int) AS negative_33;
INSERT INTO a_bot_harness_profiles(org,space_id,user_id,bot_id,binding_id,device_id,binding_version,agent_id,model_id,permission_mode,reasoning_effort,profile_digest)
 VALUES('o','team','u','org-bot','10000000-0000-4000-8000-000000000021','sql-a',1,'codex','test','read_only','medium',
 encode(sha256('{"agentId":"codex","deviceId":"sql-a","modelId":"test","permissionMode":"read_only","reasoningEffort":"medium"}'::bytea),'hex'));
INSERT INTO device_binding_events(org,space_id,user_id,bot_id,request_id,action,version,old_id,new_id,device_id,confirmation_id,session_digest)
 VALUES('o','team','u','org-bot',gen_random_uuid(),'bind',1,NULL,'10000000-0000-4000-8000-000000000021','sql-a',NULL,sha256('fixture'::bytea));
SELECT 1/(((SELECT count(*) FROM bot_device_binding WHERE bot_id='org-bot' AND ends_at IS NULL)=1
 AND (SELECT count(*) FROM a_bot_harness_profiles WHERE bot_id='org-bot')=1
 AND (SELECT max(version) FROM device_binding_events WHERE bot_id='org-bot')=1)::int) AS team_v1;
UPDATE bot_device_binding SET ends_at=clock_timestamp() WHERE id='10000000-0000-4000-8000-000000000021' AND ends_at IS NULL;
SELECT 1/((:ROW_COUNT=1)::int) AS closed_team_v1;
INSERT INTO bot_device_binding(org,space_id,user_id,bot_id,device_id,binding_version,proof_ref,id)
 VALUES('o','team','u','org-bot','sql-a',2,'fixture','10000000-0000-4000-8000-000000000022');
INSERT INTO a_bot_harness_profiles(org,space_id,user_id,bot_id,binding_id,device_id,binding_version,agent_id,model_id,permission_mode,reasoning_effort,profile_digest)
 VALUES('o','team','u','org-bot','10000000-0000-4000-8000-000000000022','sql-a',2,'codex','test','read_only','high',
 encode(sha256('{"agentId":"codex","deviceId":"sql-a","modelId":"test","permissionMode":"read_only","reasoningEffort":"high"}'::bytea),'hex'));
INSERT INTO device_binding_events(org,space_id,user_id,bot_id,request_id,action,version,old_id,new_id,device_id,confirmation_id,session_digest)
 VALUES('o','team','u','org-bot',gen_random_uuid(),'replace',2,'10000000-0000-4000-8000-000000000021','10000000-0000-4000-8000-000000000022','sql-a',gen_random_uuid(),sha256('fixture'::bytea));
SELECT 1/(((SELECT count(*) FROM bot_device_binding WHERE bot_id='org-bot' AND ends_at IS NULL)=1
 AND (SELECT count(*) FROM a_bot_harness_profiles WHERE bot_id='org-bot')=2
 AND (SELECT max(version) FROM device_binding_events WHERE bot_id='org-bot')=2)::int) AS team_v2;
UPDATE bot_device_binding SET ends_at=clock_timestamp() WHERE id='10000000-0000-4000-8000-000000000022' AND ends_at IS NULL;
SELECT 1/((:ROW_COUNT=1)::int) AS closed_team_v2;
INSERT INTO bot_device_binding(org,space_id,user_id,bot_id,device_id,binding_version,proof_ref,id)
 VALUES('o','team','u','org-bot','sql-b',3,'fixture','10000000-0000-4000-8000-000000000023');
INSERT INTO a_bot_harness_profiles(org,space_id,user_id,bot_id,binding_id,device_id,binding_version,agent_id,model_id,permission_mode,reasoning_effort,profile_digest)
 VALUES('o','team','u','org-bot','10000000-0000-4000-8000-000000000023','sql-b',3,'codex','test','read_only','medium',
 encode(sha256('{"agentId":"codex","deviceId":"sql-b","modelId":"test","permissionMode":"read_only","reasoningEffort":"medium"}'::bytea),'hex'));
INSERT INTO device_binding_events(org,space_id,user_id,bot_id,request_id,action,version,old_id,new_id,device_id,confirmation_id,session_digest)
 VALUES('o','team','u','org-bot',gen_random_uuid(),'replace',3,'10000000-0000-4000-8000-000000000022','10000000-0000-4000-8000-000000000023','sql-b',gen_random_uuid(),sha256('fixture'::bytea));
SELECT 1/(((SELECT count(*) FROM bot_device_binding WHERE bot_id='org-bot' AND ends_at IS NULL)=1
 AND (SELECT count(*) FROM a_bot_harness_profiles WHERE bot_id='org-bot')=3
 AND (SELECT max(version) FROM device_binding_events WHERE bot_id='org-bot')=3)::int) AS team_v3;
UPDATE bot_device_binding SET ends_at=clock_timestamp() WHERE id='10000000-0000-4000-8000-000000000023' AND ends_at IS NULL;
SELECT 1/((:ROW_COUNT=1)::int) AS closed_team_v3;
INSERT INTO device_binding_events(org,space_id,user_id,bot_id,request_id,action,version,old_id,new_id,device_id,confirmation_id,session_digest)
 VALUES('o','team','u','org-bot',gen_random_uuid(),'unbind',4,'10000000-0000-4000-8000-000000000023',NULL,NULL,NULL,sha256('fixture'::bytea));
SELECT 1/(((SELECT count(*) FROM bot_device_binding WHERE bot_id='org-bot' AND ends_at IS NULL)=0
 AND (SELECT count(*) FROM a_bot_harness_profiles WHERE bot_id='org-bot')=3
 AND (SELECT max(version) FROM device_binding_events WHERE bot_id='org-bot')=4)::int) AS team_v4;
INSERT INTO bot_device_binding(org,space_id,user_id,bot_id,device_id,binding_version,proof_ref,id)
 VALUES('o','team','u','org-bot','sql-a',5,'fixture','10000000-0000-4000-8000-000000000025');
INSERT INTO a_bot_harness_profiles(org,space_id,user_id,bot_id,binding_id,device_id,binding_version,agent_id,model_id,permission_mode,reasoning_effort,profile_digest)
 VALUES('o','team','u','org-bot','10000000-0000-4000-8000-000000000025','sql-a',5,'codex','test','read_only','medium',
 encode(sha256('{"agentId":"codex","deviceId":"sql-a","modelId":"test","permissionMode":"read_only","reasoningEffort":"medium"}'::bytea),'hex'));
INSERT INTO device_binding_events(org,space_id,user_id,bot_id,request_id,action,version,old_id,new_id,device_id,confirmation_id,session_digest)
 VALUES('o','team','u','org-bot',gen_random_uuid(),'bind',5,NULL,'10000000-0000-4000-8000-000000000025','sql-a',NULL,sha256('fixture'::bytea));
SELECT 1/(((SELECT count(*) FROM bot_device_binding WHERE bot_id='org-bot' AND ends_at IS NULL)=1
 AND (SELECT count(*) FROM a_bot_harness_profiles WHERE bot_id='org-bot')=4
 AND (SELECT max(version) FROM device_binding_events WHERE bot_id='org-bot')=5)::int) AS team_v5;
SET LOCAL app.space_id='home';
SET LOCAL ROLE rakazo_app;
SAVEPOINT negative_34;
SET LOCAL app.user_id='member';
SELECT 1/((NOT EXISTS(SELECT FROM a_bot_harness_profiles) AND NOT EXISTS(SELECT FROM a_runtime_nodes) AND NOT EXISTS(SELECT 1 FROM a_runtime_pair_tokens))::int) AS rakazo_app_user_id;
ROLLBACK TO SAVEPOINT negative_34;
RELEASE SAVEPOINT negative_34;
SAVEPOINT negative_35;
SET LOCAL app.space_id='foreign';
SELECT 1/((NOT EXISTS(SELECT FROM a_bot_harness_profiles) AND NOT EXISTS(SELECT FROM a_runtime_nodes) AND NOT EXISTS(SELECT 1 FROM a_runtime_pair_tokens))::int) AS rakazo_app_space_id;
ROLLBACK TO SAVEPOINT negative_35;
RELEASE SAVEPOINT negative_35;
SAVEPOINT negative_36;
SET LOCAL app.org_id='o2';
SELECT 1/((NOT EXISTS(SELECT FROM a_bot_harness_profiles) AND NOT EXISTS(SELECT FROM a_runtime_nodes) AND NOT EXISTS(SELECT 1 FROM a_runtime_pair_tokens))::int) AS rakazo_app_org_id;
ROLLBACK TO SAVEPOINT negative_36;
RELEASE SAVEPOINT negative_36;
SAVEPOINT negative_37;
SET LOCAL app.rls_bypass='on';
SELECT 1/((NOT EXISTS(SELECT FROM a_bot_harness_profiles) AND NOT EXISTS(SELECT FROM a_runtime_nodes) AND NOT EXISTS(SELECT 1 FROM a_runtime_pair_tokens))::int) AS rakazo_app_rls_bypass;
ROLLBACK TO SAVEPOINT negative_37;
RELEASE SAVEPOINT negative_37;
SET LOCAL ROLE tl_runtime_binding;
SAVEPOINT negative_38;
SET LOCAL app.user_id='member';
SELECT 1/((NOT EXISTS(SELECT FROM a_bot_harness_profiles) AND NOT EXISTS(SELECT FROM a_runtime_nodes) AND NOT EXISTS(SELECT 1 FROM a_runtime_pair_tokens))::int) AS tl_runtime_binding_user_id;
ROLLBACK TO SAVEPOINT negative_38;
RELEASE SAVEPOINT negative_38;
SAVEPOINT negative_39;
SET LOCAL app.space_id='foreign';
SELECT 1/((NOT EXISTS(SELECT FROM a_bot_harness_profiles) AND NOT EXISTS(SELECT FROM a_runtime_nodes) AND NOT EXISTS(SELECT 1 FROM a_runtime_pair_tokens))::int) AS tl_runtime_binding_space_id;
ROLLBACK TO SAVEPOINT negative_39;
RELEASE SAVEPOINT negative_39;
SAVEPOINT negative_40;
SET LOCAL app.org_id='o2';
SELECT 1/((NOT EXISTS(SELECT FROM a_bot_harness_profiles) AND NOT EXISTS(SELECT FROM a_runtime_nodes) AND NOT EXISTS(SELECT 1 FROM a_runtime_pair_tokens))::int) AS tl_runtime_binding_org_id;
ROLLBACK TO SAVEPOINT negative_40;
RELEASE SAVEPOINT negative_40;
SAVEPOINT negative_41;
SET LOCAL app.rls_bypass='on';
SELECT 1/((NOT EXISTS(SELECT FROM a_bot_harness_profiles) AND NOT EXISTS(SELECT FROM a_runtime_nodes) AND NOT EXISTS(SELECT 1 FROM a_runtime_pair_tokens))::int) AS tl_runtime_binding_rls_bypass;
ROLLBACK TO SAVEPOINT negative_41;
RELEASE SAVEPOINT negative_41;
ROLLBACK;
SELECT 1/((NOT EXISTS(SELECT FROM torchling_governance.a_runtime_nodes WHERE device_id IN ('sql-a','sql-b'))
 AND NOT EXISTS(SELECT FROM torchling_governance.a_runtime_pair_tokens WHERE token_hash IN (repeat('a',64),repeat('b',64)))
 AND NOT EXISTS(SELECT FROM torchling_governance.a_bot_harness_profiles WHERE device_id IN ('sql-a','sql-b'))
 AND NOT EXISTS(SELECT FROM torchling_governance.bot_device_binding WHERE device_id IN ('sql-a','sql-b'))
 AND NOT EXISTS(SELECT FROM torchling_governance.device_binding_events WHERE device_id IN ('sql-a','sql-b')))::int) AS zero_residue;
\endif
