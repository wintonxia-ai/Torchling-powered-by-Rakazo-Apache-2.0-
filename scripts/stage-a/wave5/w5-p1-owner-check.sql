\set ON_ERROR_STOP on
-- PG15 disposable, schema-only database. Fixture login needs BYPASSRLS and SET ROLE.
-- All pg_temp helpers are security invoker. No persistent changes.
BEGIN;
SET LOCAL search_path=pg_catalog,torchling_governance,public;
SET LOCAL timezone='UTC';
SET LOCAL lock_timeout='4s';
SET LOCAL app.org_id='w5_org';
SET LOCAL app.user_id='alice';
SET LOCAL app.space_id='w5_s';
SET LOCAL app.rls_bypass='off';
SET LOCAL app.exec_bot_id='';
-- One subtransaction per probe. Unexpected success, wrong error code, wrong
-- constraint or wrong row count aborts the entire check.
CREATE FUNCTION pg_temp.probe(stmt text, expected text, key_name text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE n int; k text;
BEGIN
 BEGIN
   EXECUTE stmt;
   GET DIAGNOSTICS n=ROW_COUNT;
 EXCEPTION WHEN OTHERS THEN
   GET STACKED DIAGNOSTICS k=CONSTRAINT_NAME;
   IF SQLSTATE<>expected OR (key_name IS NOT NULL AND k<>key_name) THEN RAISE; END IF;
   RETURN current_user||' '||expected||' '||coalesce(k,'');
 END;
 IF n::text<>expected THEN RAISE EXCEPTION 'wanted %, got % rows as % for %',expected,n,current_user,stmt; END IF;
 RETURN current_user||' rows='||n;
END $$;
SELECT 1/(has_schema_privilege('tl_stage_a_migrator','torchling_governance','USAGE')
 AND NOT has_schema_privilege('tl_stage_a_migrator','torchling_governance','CREATE'))::int AS schema_ok;
WITH roles AS (SELECT * FROM pg_roles WHERE rolname IN ('rakazo_app','rakazo_w5_seal_closer',
 'rakazo_w5_schedule','rakazo_w5_goal_complete','rakazo_w5_reminder_worker','rakazo_w5_reminder_rebinder','rakazo_w5_replan_coordinator'))
SELECT 1/(count(*)=42 AND bool_and(NOT (r.rolsuper OR r.rolbypassrls OR r.rolcanlogin
 OR pg_has_role(r.oid,s.oid,'MEMBER'))))::int AS roles_ok FROM roles r JOIN roles s ON r.oid<>s.oid;
WITH expected(t,cols) AS (VALUES
 ('a_w5_object_grants','revoked_at,revoked_by'),
 ('a_w5_serial_counters','next_serial,updated_at'),
 ('a_w5_serial_registry','object_id,status,updated_at'),
 ('a_w5_work_intents','reviewer_id,criteria,missing_fields,collab_mechanism,preview_digest,state,converted_work_id,intent_revision,updated_at'),
 ('a_w5_work_extensions','goal_id,origin_card_id,manual_thread_link_id,manual_linked_at,assignment_version,assigned_user_id,step_done,step_total,blocked_reason,next_action,updated_at'),
 ('a_w5_work_supplements',''),
 ('a_w5_work_dynamic_cards','work_id,latest_revision,updated_at'),
 ('a_w5_routine_confirmations','status,invalidated_at,updated_at'),
 ('a_w5_routine_derivations',''),
 ('a_w5_collab_configs','mechanism,visibility_mode,max_parallel,max_rounds,max_steps,max_duration_sec,frozen_metric,roles_json,required_slots,on_gap_action,locked_at_dispatch_id,revision,updated_at'),
 ('a_w5_collab_rounds','metric_score,improved,no_improve_streak,state,best_output_ref,uncovered_gaps,closed_at'),
 ('a_w5_collab_seal_decisions',''),
 ('a_w5_collab_seal_status','body_digest,lock_state,locked_at'),
 ('a_w5_collab_sealed_bodies',''),
 ('a_w5_collab_lineage','is_current_attempt'),
 ('a_w5_collab_board_items','input_version_digest,claimed_by_bot_id,claimed_at,board_version,state,unsealed_decision_id,unsealed_output_ref,updated_at')
), actual AS (
 SELECT e.t,e.cols,c.oid,relowner,relrowsecurity,relforcerowsecurity,relacl FROM expected e
 JOIN pg_class c ON c.relname=e.t AND c.relnamespace='torchling_governance'::regnamespace
)
SELECT 1/(count(DISTINCT t)=16 AND bool_and(relowner='tl_stage_a_migrator'::regrole
 AND relrowsecurity AND relforcerowsecurity
 AND NOT EXISTS (SELECT FROM aclexplode(relacl) x WHERE grantee IN (0,'rakazo_stage_a_billing'::regrole,'rakazo_stage_a_evolution'::regrole))
 AND NOT has_table_privilege('rakazo_app',a.oid,'UPDATE,DELETE')
 AND (cols<>'' OR NOT has_any_column_privilege('rakazo_app',a.oid,'UPDATE'))
 AND has_column_privilege(r.rolname,a.oid,p.attnum,'UPDATE') =
 CASE r.rolname WHEN 'rakazo_app' THEN p.attname=ANY(string_to_array(cols,','))
 WHEN 'rakazo_w5_seal_closer' THEN t='a_w5_collab_seal_status' AND p.attname IN ('lock_state','unseal_decision_id')
 ELSE false END))::int AS ownership_rls_acl_ok
FROM actual a JOIN pg_attribute p ON p.attrelid=a.oid AND p.attnum>0 AND NOT p.attisdropped
CROSS JOIN pg_roles r WHERE r.rolname='rakazo_app' OR r.rolname LIKE 'rakazo_w5_%';
SELECT 1/(NOT EXISTS (
 SELECT FROM pg_policy p CROSS JOIN LATERAL unnest(polroles) role_id
 WHERE polrelid IN (SELECT oid FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relname LIKE 'a_w5_%')
 AND polcmd IN ('w','*') GROUP BY polrelid,role_id HAVING count(*)>1))::int AS no_multi_update;
WITH RECURSIVE edges AS (
 SELECT DISTINCT p.polrelid src, d.refobjid dst FROM pg_policy p
 JOIN pg_depend d ON d.classid='pg_policy'::regclass AND d.objid=p.oid AND d.refclassid='pg_class'::regclass
 JOIN pg_class c ON c.oid=p.polrelid JOIN pg_class b ON b.oid=d.refobjid
 WHERE c.relname LIKE 'a_w5_%' AND b.relname LIKE 'a_w5_%' AND d.refobjid<>c.oid AND p.polcmd IN ('r','*')
), walk AS (SELECT * FROM edges UNION SELECT w.src,e.dst FROM walk w JOIN edges e ON w.dst=e.src)
SELECT 1/(NOT EXISTS(SELECT FROM walk WHERE src=dst))::int AS no_read_cycles;
INSERT INTO public.organization(id,name,slug,"createdAt") VALUES ('w5_org','test','w5_org',now());
INSERT INTO public.spaces(id,name,"organizationId") VALUES ('w5_s','S','w5_org'),('w5_b','B','w5_org');
INSERT INTO company_workspaces(org,shared) VALUES ('w5_org','w5_s');
INSERT INTO public."user"(id,name,email,"updatedAt") SELECT u,u,u||'@example.invalid',now() FROM unnest('{alice,bob}'::text[]) u;
INSERT INTO public.member(id,"userId","organizationId",role,"createdAt") SELECT id,id,'w5_org','member',now() FROM public."user" WHERE id IN ('alice','bob');
INSERT INTO public.space_members(id,"userId","organizationId","spaceId",role,"createdAt")
 SELECT id,id,'w5_org','w5_s','member',now() FROM public."user" WHERE id IN ('alice','bob');
INSERT INTO public.bots(id,name,"spaceId","userId",color,"updatedAt") VALUES ('lead','lead','w5_b','alice','blue',now());
INSERT INTO public.routines(id,name,"spaceId","userId","botId",prompt,crons,active,"updatedAt")
 VALUES ('rule','rule','w5_s','alice','lead','v1','{}',true,'2026-01-01');
INSERT INTO work_orders(id,org,space_id,creator_id,creator_name,confirm_id,preview_revision,preview_digest,default_bot_id,command_hash,
 title,objective,scope,deliverable,criteria,lead_bot_id,lead_bot_name,reviewer_id,reviewer_name)
 SELECT md5(n::text)::uuid,'w5_org',CASE WHEN n=4 THEN 'w5_b' ELSE 'w5_s' END,'alice','Alice',gen_random_uuid(),1,'x','lead','h',
 'title','objective','scope','delivery','criteria','lead','lead','alice','Alice' FROM generate_series(1,4) n;
INSERT INTO a_work_delegations(id,org,space_id,work_id,dispatch_id,parent_run_id,actor_id,lead_bot_id,ai_org_id,part_key,member_bot_id,member_bot_name,
 run_role,objective,input_refs,expected_output,idempotency_key,payload_digest,ancestor_ids,state)
 VALUES (md5('d')::uuid,'w5_org','w5_s',md5('1')::uuid,'disp','disp','alice','lead',gen_random_uuid(),'r1__judge','judge','judge',
 'reviewer','check','[]','result',gen_random_uuid(),repeat('a',64),'{lead,judge}','queued');
INSERT INTO a_work_delegation_attempts(id,delegation_id,org,space_id,work_id,attempt_no,child_task_id,child_run_id,member_bot_id,state)
 VALUES (md5('a')::uuid,md5('d')::uuid,'w5_org','w5_s',md5('1')::uuid,1,'child','run','judge','queued');
CREATE FUNCTION pg_temp.lineage(authors text[],chain text[],parties text[],actor text DEFAULT 'judge',
 role_name text DEFAULT 'reviewer', verified boolean DEFAULT true,dispute text DEFAULT 'dispute') RETURNS void LANGUAGE sql AS $$
 INSERT INTO a_w5_collab_lineage(id,org,space_id,work_id,dispatch_id,round_no,slot_key,legacy_part_key,legacy_delegation_id,legacy_attempt_id,
 legacy_attempt_no,child_run_id,actor_bot_id,run_role,position_version,artifact_ref,artifact_version,artifact_digest,author_bot_ids,
 spawn_chain_bot_ids,dispute_id,dispute_party_bot_ids,lineage_verified)
 VALUES (gen_random_uuid(),'w5_org','w5_s',md5('1')::uuid,'disp',1,'judge','r1__judge',md5('d')::uuid,md5('a')::uuid,1,'run',
 actor,role_name,'v1','A','1',repeat('c',64),authors,chain,dispute,parties,verified)
$$;
CREATE FUNCTION pg_temp.confirm_rule(v int) RETURNS void LANGUAGE sql AS $$
 INSERT INTO a_w5_routine_confirmations(org,space_id,routine_id,confirmed_rule_version,confirmed_rule_digest,
 confirmed_rule_updated_at,deliverable_required,confirmed_by)
 VALUES ('w5_org','w5_s','rule',v,repeat('b',64),CASE WHEN v=1 THEN '2026-01-01' ELSE '2026-01-02' END::timestamptz,true,current_setting('app.user_id'))
$$;
CREATE FUNCTION pg_temp.snapshot_rule(v int) RETURNS void LANGUAGE sql AS $$
 INSERT INTO a_w5_routine_derivations(id,org,space_id,routine_id,routine_version,routine_confirmed_by,routine_confirmed_at,
 trigger_id,scheduled_at_utc,space_tz,deliverable_required,derived_work_id,state,actor_id)
 SELECT gen_random_uuid(),org,space_id,routine_id,v,confirmed_by,confirmed_at,'run'||v,now(),'UTC',true,md5(v::text)::uuid,'derived_task','alice'
 FROM a_w5_routine_confirmations WHERE routine_id='rule' AND confirmed_rule_version=v
$$;
SAVEPOINT positives;
SET LOCAL ROLE rakazo_app;
INSERT INTO a_w5_serial_counters(org,object_type,next_serial) VALUES ('w5_org','task',1001);
INSERT INTO a_w5_serial_registry(id,org,space_id,object_type,serial_no,display_code,status,allocated_by,intent_id)
 SELECT gen_random_uuid(),'w5_org','w5_s','task',n,code,'reserved','alice',md5(code)::uuid
 FROM (VALUES (99,'T-099'),(100,'T-100'),(999,'T-999'),(1000,'T-1000')) t(n,code);
INSERT INTO a_w5_work_intents(id,org,space_id,creator_id,reserved_serial_no,reserved_display_code,title,objective,scope,deliverable,
 lead_bot_id,reviewer_id,criteria,missing_fields,origin_kind,idempotency_key,payload_digest,state)
 SELECT intent_id,org,space_id,'alice',serial_no,display_code,'title','objective','scope','delivery','lead','alice','valid','[]','manual',
 gen_random_uuid(),repeat('f',64),'ready_to_confirm' FROM a_w5_serial_registry;
UPDATE a_w5_serial_registry SET object_id=md5((serial_no-98)::text)::uuid,status='active' WHERE serial_no IN (99,100);
UPDATE a_w5_serial_registry SET status='cancelled' WHERE serial_no=999;
INSERT INTO a_w5_work_extensions(work_id,org,space_id,serial_no,task_no,origin_kind,is_group_root,origin_thread_id,origin_message_id)
 VALUES (md5('1')::uuid,'w5_org','w5_s',99,'T-099','managed_group',true,'thread','msg');
INSERT INTO a_w5_object_grants(id,org,space_id,object_type,object_id,grantee_user_id,permission,granted_by)
 VALUES(gen_random_uuid(),'w5_org','w5_s','task',md5('1')::uuid,'bob','work_read','alice');
SELECT pg_temp.confirm_rule(1);
SELECT pg_temp.snapshot_rule(1);
RESET ROLE;
UPDATE public.routines SET prompt='v2',"updatedAt"='2026-01-02' WHERE id='rule';
SET LOCAL ROLE rakazo_app;
SELECT pg_temp.probe($q$UPDATE a_w5_routine_confirmations SET status='invalidated',invalidated_at=now() WHERE routine_id='rule'$q$,'1');
SELECT pg_temp.confirm_rule(2);
SELECT pg_temp.snapshot_rule(2);
SELECT 1/(array_agg(routine_version ORDER BY routine_version)='{1,2}'::int[])::int AS history FROM a_w5_routine_derivations;
INSERT INTO a_w5_collab_configs(work_id,org,space_id,mechanism,visibility_mode,max_parallel,max_rounds,max_steps,max_duration_sec,
 frozen_metric,roles_json,required_slots,on_gap_action)
 SELECT md5(n::text)::uuid,'w5_org','w5_s','05','seal_then_exchange',2,3,8,300,'score','{}','["red","blue"]','halt_for_human' FROM generate_series(1,2)n;
UPDATE a_w5_collab_configs SET locked_at_dispatch_id='disp';
INSERT INTO a_w5_collab_rounds(id,org,space_id,work_id,dispatch_id,round_no,global_round_seq,mechanism,no_improve_streak,state)
 SELECT gen_random_uuid(),org,space_id,work_id,'disp',1,1,mechanism,0,'active' FROM a_w5_collab_configs;
SAVEPOINT valid_lineage;
SELECT pg_temp.lineage('{writer}','{lead}','{}');
ROLLBACK TO valid_lineage;
INSERT INTO a_w5_collab_seal_status(id,org,space_id,work_id,dispatch_id,round_no,slot_key,coordinator_user_id,member_bot_id,run_role,draft_version,lock_state)
 SELECT md5(k)::uuid,'w5_org','w5_s',md5(n::text)::uuid,'disp',1,k,'alice',k,CASE WHEN k='blue' THEN 'blue' ELSE 'red' END,'v1','pending'
 FROM (VALUES ('red',1),('blue',1),('late',1),('exposed',1),('only',2)) t(k,n);
SET LOCAL app.exec_bot_id='red';
INSERT INTO a_w5_collab_sealed_bodies(seal_status_id,org,space_id,work_id,dispatch_id,round_no,author_bot_id,sealed_body,body_digest)
 SELECT id,org,space_id,work_id,dispatch_id,round_no,member_bot_id,'sealed',repeat('a',64) FROM a_w5_collab_seal_status WHERE slot_key='red';
SELECT pg_temp.probe($q$SELECT sealed_body FROM a_w5_collab_sealed_bodies$q$,'1');
SET LOCAL app.exec_bot_id='blue';
SELECT pg_temp.probe($q$UPDATE a_w5_collab_seal_status SET lock_state='locked',body_digest=repeat('a',64),locked_at=now() WHERE slot_key<>'late'$q$,'4');
SET LOCAL ROLE rakazo_w5_seal_closer;
SELECT pg_temp.probe($q$UPDATE a_w5_collab_seal_status SET lock_state='disqualified_exposed' WHERE slot_key='exposed'$q$,'1');
SET LOCAL ROLE rakazo_app;
SAVEPOINT sealed;
INSERT INTO a_w5_collab_seal_decisions(id,org,space_id,work_id,dispatch_id,round_no,decision_kind,included_seal_status_ids,locked_digests,target_version,coordinator_actor_id)
 SELECT md5('close')::uuid,'w5_org','w5_s',md5('1')::uuid,'disp',1,'unseal',array_agg(id),jsonb_object_agg(id,body_digest),'v1','alice'
 FROM a_w5_collab_seal_status WHERE slot_key IN ('red','blue');
SET LOCAL ROLE rakazo_w5_seal_closer;
SELECT pg_temp.probe($q$UPDATE a_w5_collab_seal_status SET lock_state='unsealed',unseal_decision_id=md5('close')::uuid WHERE slot_key IN ('red','blue')$q$,'2');
SET LOCAL ROLE rakazo_app;
SET LOCAL app.exec_bot_id='';
SET LOCAL app.user_id='bob';
SELECT pg_temp.probe($q$SELECT sealed_body FROM a_w5_collab_sealed_bodies$q$,'1');
SET LOCAL ROLE rakazo_w5_schedule;
SELECT pg_temp.probe('SELECT permission FROM a_w5_object_grants','1');
SET LOCAL ROLE rakazo_w5_goal_complete;
SELECT pg_temp.probe('SELECT permission FROM a_w5_object_grants','1');
SET LOCAL ROLE rakazo_w5_reminder_worker;
SELECT pg_temp.probe('SELECT permission FROM a_w5_object_grants','1');
SET LOCAL ROLE rakazo_w5_reminder_rebinder;
SELECT 1/has_schema_privilege(current_user, 'torchling_governance','USAGE')::int;
SET LOCAL ROLE rakazo_w5_replan_coordinator;
SELECT 1/has_schema_privilege(current_user, 'torchling_governance','USAGE')::int;
ROLLBACK TO sealed;
SAVEPOINT seal_negatives;
SELECT pg_temp.probe($q$SELECT sealed_body FROM a_w5_collab_sealed_bodies$q$,'0');
SELECT pg_temp.probe($q$UPDATE a_w5_collab_configs SET max_rounds=2$q$,'0');
SELECT pg_temp.probe($q$UPDATE a_w5_collab_seal_status SET body_digest=repeat('b',64) WHERE slot_key='red'$q$,'0');
SELECT pg_temp.probe($q$UPDATE a_w5_collab_seal_status SET lock_state='unsealed',unseal_decision_id=gen_random_uuid() WHERE slot_key='late'$q$,'42501');
SET LOCAL ROLE rakazo_w5_seal_closer;
SELECT pg_temp.probe($q$UPDATE a_w5_collab_seal_status SET lock_state='unsealed',unseal_decision_id=gen_random_uuid() WHERE slot_key='late'$q$,'0');
SELECT pg_temp.probe($q$UPDATE a_w5_collab_seal_status SET body_digest=repeat('b',64)$q$,'42501');
SELECT pg_temp.probe('SELECT * FROM work_orders','42501');
SET LOCAL ROLE rakazo_app;
SET LOCAL app.exec_bot_id='';
SELECT pg_temp.probe($q$INSERT INTO a_w5_collab_sealed_bodies(seal_status_id,org,space_id,work_id,dispatch_id,round_no,author_bot_id,sealed_body,body_digest)
 SELECT id,org,space_id,work_id,dispatch_id,round_no,member_bot_id,'sealed',repeat('a',64) FROM a_w5_collab_seal_status WHERE slot_key='late'$q$,'42501');
INSERT INTO a_w5_collab_seal_decisions(id,org,space_id,work_id,dispatch_id,round_no,decision_kind,locked_digests,target_version,coordinator_actor_id)
 VALUES(gen_random_uuid(),'w5_org','w5_s',md5('2')::uuid,'disp',1,'switch_public_review','{}','v1','alice');
-- Complete the missing blue seat as a fixture, so quorum cannot explain refusal.
RESET ROLE;
INSERT INTO a_w5_collab_seal_status(id,org,space_id,work_id,dispatch_id,round_no,slot_key,coordinator_user_id,member_bot_id,run_role,draft_version,lock_state,body_digest,locked_at)
 VALUES(md5('other')::uuid,'w5_org','w5_s',md5('2')::uuid,'disp',1,'other','alice','other','blue','v1','locked',repeat('b',64),now());
SET LOCAL ROLE rakazo_app;
SELECT pg_temp.probe($q$UPDATE a_w5_collab_rounds SET state='halted_no_solution',closed_at=now() WHERE work_id=md5('2')::uuid AND state='active'$q$,'1');
SELECT 1/(count(DISTINCT run_role)=2)::int FROM a_w5_collab_seal_status WHERE slot_key IN ('only','other') AND lock_state='locked';
CREATE TEMP TABLE second_close AS SELECT gen_random_uuid() id,org,space_id,work_id,dispatch_id,round_no,'unseal' decision_kind,
 array_agg(id) included_seal_status_ids,jsonb_object_agg(id,body_digest) locked_digests,'v1' target_version,'alice' coordinator_actor_id
 FROM a_w5_collab_seal_status WHERE slot_key IN ('only','other') GROUP BY org,space_id,work_id,dispatch_id,round_no;
SELECT pg_temp.probe('INSERT INTO a_w5_collab_seal_decisions(id,org,space_id,work_id,dispatch_id,round_no,decision_kind,included_seal_status_ids,locked_digests,target_version,coordinator_actor_id) SELECT * FROM second_close','42501');
RESET ROLE;
SELECT pg_temp.probe('INSERT INTO a_w5_collab_seal_decisions(id,org,space_id,work_id,dispatch_id,round_no,decision_kind,included_seal_status_ids,locked_digests,target_version,coordinator_actor_id) SELECT * FROM second_close','23505','a_w5_closing_decision_once_per_round');
ROLLBACK TO seal_negatives;

SAVEPOINT schedule_isolation;
SET LOCAL ROLE rakazo_w5_schedule;
SELECT pg_temp.probe('SELECT * FROM work_orders','42501');
SELECT pg_temp.probe('SELECT * FROM goals','42501');
SELECT pg_temp.probe($q$SELECT * FROM visible_workspaces('w5_org','bob')$q$,'42501');
ROLLBACK TO schedule_isolation;

SAVEPOINT role_negatives;
SET LOCAL app.space_id='w5_b';
SELECT pg_temp.probe('SELECT * FROM a_w5_work_extensions','0');
SET LOCAL app.space_id='w5_s';
SET LOCAL app.org_id='other';
SELECT pg_temp.probe('SELECT * FROM a_w5_collab_rounds','0');
SET LOCAL app.org_id='w5_org';
SET LOCAL app.user_id='bob';
SELECT pg_temp.probe('SELECT pg_temp.confirm_rule(1)','42501');
SET LOCAL app.user_id='alice';
SELECT pg_temp.probe('UPDATE a_w5_routine_confirmations SET confirmed_by=confirmed_by','42501');
SELECT pg_temp.probe('UPDATE a_w5_routine_confirmations SET confirmed_rule_digest=confirmed_rule_digest','42501');
SELECT pg_temp.probe('UPDATE a_w5_work_extensions SET origin_kind=origin_kind','42501');
SELECT pg_temp.probe('DELETE FROM a_w5_work_supplements','42501');
SELECT pg_temp.probe($q$UPDATE a_w5_work_intents SET state='converted',converted_work_id=md5('2')::uuid WHERE reserved_serial_no=99$q$,'42501');
SELECT pg_temp.probe($q$UPDATE a_w5_work_intents SET state='converted',converted_work_id=md5('1')::uuid WHERE reserved_serial_no=999$q$,'42501');
SELECT pg_temp.probe($q$UPDATE a_w5_work_intents SET state='converted',converted_work_id=md5('1')::uuid WHERE reserved_serial_no=99$q$,'1');
SELECT pg_temp.probe($q$UPDATE a_w5_collab_rounds SET improved=false,state='returned_for_revision',closed_at=now(),no_improve_streak=0$q$,'42501');
UPDATE a_w5_collab_rounds SET improved=false,state='returned_for_revision',closed_at=now(),no_improve_streak=1;
INSERT INTO a_w5_collab_rounds(id,org,space_id,work_id,dispatch_id,round_no,global_round_seq,prev_round_id,mechanism,no_improve_streak,opening_streak,state)
 SELECT gen_random_uuid(),org,space_id,work_id,'disp2',2,2,id,mechanism,1,1,'active' FROM a_w5_collab_rounds WHERE global_round_seq=1;
SELECT pg_temp.probe($q$UPDATE a_w5_collab_rounds SET improved=false,state='returned_for_revision',closed_at=now(),no_improve_streak=2$q$,'42501');
SELECT pg_temp.probe($q$UPDATE a_w5_collab_rounds SET improved=false,state='halted_no_improvement',closed_at=now(),no_improve_streak=2$q$,'2');
SELECT pg_temp.probe($q$UPDATE a_w5_collab_rounds SET no_improve_streak=0$q$,'0');
SELECT pg_temp.probe($q$INSERT INTO a_w5_collab_rounds(id,org,space_id,work_id,dispatch_id,round_no,global_round_seq,prev_round_id,mechanism,no_improve_streak,opening_streak,state)
 SELECT gen_random_uuid(),org,space_id,work_id,'disp3',3,3,id,mechanism,0,0,'active' FROM a_w5_collab_rounds WHERE global_round_seq=2$q$,'23503');
ROLLBACK TO role_negatives;

SAVEPOINT all_elements;
WITH bad(a) AS (VALUES (ARRAY[' ']),(ARRAY['a','b','  ']),(ARRAY[' a ','b']),(ARRAY[NULL,NULL]::text[]),(ARRAY['a',NULL]),(ARRAY['a','b','!']))
SELECT pg_temp.probe(format('SELECT pg_temp.lineage(%L,%L,%L)',a,'{lead}','{}'),'42501'),
 pg_temp.probe(format('SELECT pg_temp.lineage(%L,%L,%L)','{writer}',a,'{}'),'42501'),
 pg_temp.probe(format('SELECT pg_temp.lineage(%L,%L,%L)','{writer}','{lead}',a),'42501') FROM bad;
SELECT pg_temp.probe($q$SELECT pg_temp.lineage('{writer}','{lead}','{a,a}','judge','arbiter')$q$,'42501');
ROLLBACK TO all_elements;
SAVEPOINT constraints_only;
RESET ROLE;
UPDATE work_orders SET thread_id='thread',message_id='msg' WHERE id=md5('1')::uuid;
SELECT pg_temp.probe($q$UPDATE work_orders SET thread_id='thread',message_id='msg' WHERE id=md5('2')::uuid$q$,'23505','work_orders_org_space_id_thread_id_message_id_key');
SELECT pg_temp.probe($q$UPDATE a_w5_work_intents SET state='converted',converted_work_id=md5('2')::uuid WHERE reserved_serial_no=99$q$,'23503');
SELECT pg_temp.probe($q$UPDATE a_w5_routine_derivations SET routine_version=99$q$,'23503');
SELECT pg_temp.probe($q$UPDATE a_w5_work_extensions SET serial_no=100,task_no='T-100'$q$,'23503');
SELECT pg_temp.probe($q$UPDATE a_w5_work_intents SET criteria=E' \t\n　'$q$,'23514');
SELECT pg_temp.probe($q$UPDATE a_w5_work_intents SET criteria='待定'$q$,'23514');
SELECT pg_temp.probe($q$UPDATE a_w5_serial_registry SET display_code='T-001' WHERE serial_no=1000$q$,'23514');
SELECT pg_temp.probe($q$UPDATE a_w5_work_extensions SET origin_thread_id=NULL,origin_message_id=NULL$q$,'23514');
SELECT pg_temp.probe($q$UPDATE a_w5_work_extensions SET is_group_root=false$q$,'23514');
SELECT pg_temp.probe($q$UPDATE a_w5_routine_derivations SET routine_enabled=false$q$,'23514');
SELECT pg_temp.probe($q$SELECT pg_temp.lineage('{writer}','{}','{}',' bad')$q$,'23514');
SELECT pg_temp.probe($q$SELECT pg_temp.lineage('{writer}','{}','{}','judge','reviewer',false)$q$,'23514');
SELECT pg_temp.probe($q$SELECT pg_temp.lineage('{writer}','{}','{a,b}','judge','arbiter',true,NULL)$q$,'23514');
SELECT pg_temp.probe($q$SELECT pg_temp.lineage('{writer}','{}',ARRAY[NULL,NULL]::text[],'judge','arbiter')$q$,'23514');
SELECT pg_temp.probe($q$SELECT pg_temp.lineage('{writer}','{}',ARRAY['','b'],'judge','arbiter')$q$,'23514');
SELECT pg_temp.probe($q$SELECT pg_temp.lineage('{writer}','{}','{a}','judge','arbiter')$q$,'23514');
SELECT pg_temp.probe($q$SELECT pg_temp.lineage('{writer}','{a}','{a,b}','judge','arbiter')$q$,'23514');
SELECT pg_temp.probe($q$SELECT pg_temp.lineage('{writer}','{writer}','{}')$q$,'23514');
SELECT pg_temp.probe('SELECT pg_temp.confirm_rule(3)','23505','a_w5_rc_one_active');
SELECT pg_temp.probe($q$INSERT INTO a_w5_collab_rounds(id,org,space_id,work_id,dispatch_id,round_no,global_round_seq,prev_round_id,mechanism,no_improve_streak,state)
 SELECT gen_random_uuid(),org,space_id,work_id,'two',2,2,id,mechanism,0,'active' FROM a_w5_collab_rounds$q$,'23505','a_w5_collab_one_active_round');
INSERT INTO a_w5_serial_registry(id,org,space_id,object_type,serial_no,display_code,status,allocated_by,object_id)
 VALUES(gen_random_uuid(),'w5_org','w5_b','task',101,'T-101','active','alice',md5('4')::uuid);
SELECT pg_temp.probe($q$INSERT INTO a_w5_work_extensions(work_id,org,space_id,serial_no,task_no,origin_kind,is_group_root,origin_thread_id,origin_message_id)
 VALUES (md5('4')::uuid,'w5_org','w5_b',101,'T-101','managed_group',true,'thread','msg')$q$,'23505','a_w5_group_root_once');
ROLLBACK TO constraints_only;
ROLLBACK;
