\set ON_ERROR_STOP on
-- PG15 disposable, schema-only database. Fixture login needs BYPASSRLS and SET ROLE.
-- All pg_temp helpers are security invoker. No persistent changes.
SELECT 1/(inet_server_addr()='127.0.0.1' AND current_database() LIKE 'test_%'
 AND current_setting('server_version_num')::int/10000=15 AND current_setting('port')::int NOT IN (53134,54134,55434,56134))::int AS isolated;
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
 ('a_w5_goal_extensions',ARRAY['criteria_version,due_local_date,due_space_tz,date_version,assignment_version,assigned_user_id,goal_status,updated_at','due_local_date,due_space_tz,date_version,updated_at','','goal_status,updated_at','','','']),
 ('a_w5_goal_milestones',ARRAY['title,planned_local_date,space_tz,checklist_json,owner_user_id,linked_work_ids,date_version,updated_at','planned_local_date,space_tz,date_version,updated_at','','','','','']),
 ('a_w5_goal_criteria',ARRAY['','','','','','','']),
 ('a_w5_goal_evidence',ARRAY['','','','','','','']),
 ('a_w5_goal_evidence_withdrawals',ARRAY['','','','','','','']),
 ('a_w5_goal_verifications',ARRAY['','','','','','','']),
 ('a_w5_goal_completion_snapshots',ARRAY['','','','','','','']),
 ('a_w5_work_schedules',ARRAY['reviewer_id,display_title,due_local_date,due_space_tz,planned_local_date,exec_start_utc,exec_end_utc,exec_tz,date_version,assignment_version,assigned_user_id,work_status,risk_flags,updated_at','due_local_date,due_space_tz,planned_local_date,exec_start_utc,exec_end_utc,exec_tz,date_version,risk_flags,updated_at','','','','','']),
 ('a_w5_reschedule_commits',ARRAY['','','','','','','']),
 ('a_w5_reminder_schedules',ARRAY['state,invalidation_reason,updated_at','state,invalidation_reason,updated_at','','state,invalidation_reason,updated_at','state,receipt_id,invalidation_reason,updated_at','','']),
 ('a_w5_reminder_dispatch_intents',ARRAY['','','','','last_auth_checked_at,delivery_commit_state,channel_receipt_id,updated_at','current_schedule_id,last_auth_checked_at,delivery_commit_state,updated_at','']),
 ('a_w5_work_attempts',ARRAY['exec_state,waiting_for_user_id,waiting_question_id,cost_status,cost_micros,is_current,ended_at,updated_at','','','','','','']),
 ('a_w5_work_attempt_events',ARRAY['','','','','','','']),
 ('a_w5_work_execution_exceptions',ARRAY['','','','','','','']),
 ('a_w5_work_exception_resolutions',ARRAY['','','','','','','']),
 ('a_w5_cross_space_delegations',ARRAY['','','','','','','']),
 ('a_w5_replan_plans',ARRAY['state,updated_at','','','','','','state,updated_at']),
 ('a_w5_replan_coord_grants',ARRAY['revoked_at','','','','','','']),
 ('a_w5_replan_confirmations',ARRAY['','','','','','','']),
 ('a_w5_replan_steps',ARRAY['state,before_json,after_json,receipt_id,failure_code,updated_at','','','','','','state,before_json,after_json,receipt_id,failure_code,updated_at'])
), runtime AS (SELECT * FROM unnest(ARRAY['rakazo_app','rakazo_w5_schedule','rakazo_w5_seal_closer','rakazo_w5_goal_complete','rakazo_w5_reminder_worker','rakazo_w5_reminder_rebinder','rakazo_w5_replan_coordinator']) WITH ORDINALITY AS r(role_name,n))
SELECT 1/(count(DISTINCT c.oid)=20 AND bool_and(c.relowner='tl_stage_a_migrator'::regrole
 AND relrowsecurity AND relforcerowsecurity AND NOT EXISTS(SELECT FROM aclexplode(c.relacl) a WHERE a.grantee IN (0,'rakazo_stage_a_billing'::regrole,'rakazo_stage_a_evolution'::regrole))
 AND NOT has_table_privilege(role_name,c.oid,'UPDATE,DELETE,TRUNCATE,TRIGGER')
 AND has_column_privilege(role_name,c.oid,p.attnum,'UPDATE')=(p.attname=ANY(string_to_array(cols[n],',')))
 AND (cols[n]<>'' OR NOT has_any_column_privilege(role_name,c.oid,'UPDATE'))))::int AS p2_acl
 FROM expected JOIN pg_class c ON c.relname=t AND c.relnamespace='torchling_governance'::regnamespace
 JOIN pg_attribute p ON p.attrelid=c.oid AND p.attnum>0 AND NOT p.attisdropped CROSS JOIN runtime;
SELECT 1/(count(*)=4 AND bool_and(polname IN ('w5_goals_read','w5_goals_insert','w5_goals_update_manage','w5_goals_update_complete')))::int AS goal_policies
 FROM pg_policy WHERE polrelid='goals'::regclass;
SELECT 1/bool_and(has_column_privilege('rakazo_w5_goal_complete','goals',attnum,'UPDATE')=(attname IN ('status','revision','updated_at','achieved_at')))::int FROM pg_attribute WHERE attrelid='goals'::regclass AND attnum>0 AND NOT attisdropped;
SELECT 1/(NOT EXISTS (SELECT FROM pg_policy p CROSS JOIN LATERAL unnest(polroles) rid
 WHERE polcmd IN ('w','*') AND polrelid IN (SELECT oid FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND (relname LIKE 'a_w5_%' OR relname='goals')) GROUP BY polrelid,rid HAVING count(*)>1))::int AS no_multi_update;
WITH RECURSIVE edges AS (
 SELECT DISTINCT p.polrelid src,d.refobjid dst FROM pg_policy p JOIN pg_depend d ON d.classid='pg_policy'::regclass AND d.objid=p.oid AND d.refclassid='pg_class'::regclass
 WHERE d.refobjid<>p.polrelid AND p.polcmd IN ('r','*')
), walk AS (SELECT * FROM edges UNION SELECT w.src,e.dst FROM walk w JOIN edges e ON w.dst=e.src)
SELECT 1/(NOT EXISTS(SELECT FROM walk WHERE src=dst AND src IN (SELECT oid FROM pg_class WHERE relname LIKE 'a_w5_%' OR relname='goals')))::int AS no_read_cycles;
INSERT INTO public.organization(id,name,slug,"createdAt") VALUES ('w5_org','test','w5_org',now());
INSERT INTO public.spaces(id,name,"organizationId") VALUES ('w5_s','S','w5_org'),('w5_b','B','w5_org'),('w5_c','C','w5_org');
INSERT INTO company_workspaces(org,shared) VALUES ('w5_org','w5_c');
INSERT INTO public."user"(id,name,email,"updatedAt") SELECT u,u,u||'@example.invalid',now() FROM unnest('{alice,bob,mary}'::text[]) u;
INSERT INTO public.member(id,"userId","organizationId",role,"createdAt") SELECT id,id,'w5_org','member',now() FROM public."user" WHERE id IN ('alice','bob','mary');
INSERT INTO public.space_members(id,"userId","organizationId","spaceId",role,"createdAt")
 SELECT id,id,'w5_org','w5_s','member',now() FROM public."user" WHERE id IN ('alice','bob','mary');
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
INSERT INTO public.space_members(id,"userId","organizationId","spaceId",role,"createdAt")
 VALUES ('a2','alice','w5_org','w5_b','owner',now()),('b2','bob','w5_org','w5_b','member',now());
INSERT INTO personal_workspaces(org,uid,space,main_bot) VALUES('w5_org','alice','w5_s',null);
INSERT INTO a_w5_serial_registry(id,org,space_id,object_type,serial_no,display_code,status,allocated_by,object_id)
 SELECT gen_random_uuid(),org,space_id,'task',n,'T-00'||n,'active','alice',id FROM work_orders JOIN generate_series(1,4)n ON id=md5(n::text)::uuid;
INSERT INTO a_w5_work_extensions(work_id,org,space_id,serial_no,task_no,origin_kind,is_group_root,assigned_user_id)
 SELECT object_id,org,space_id,serial_no,display_code,'manual',false,'alice' FROM a_w5_serial_registry;
INSERT INTO a_w5_work_schedules(work_id,org,space_id,creator_id,reviewer_id,task_no,display_title,due_local_date,due_space_tz,assigned_user_id)
 SELECT work_id,org,space_id,'alice','alice',task_no,'Test','2026-12-21','Asia/Shanghai','alice' FROM a_w5_work_extensions;
INSERT INTO goals(id,org,space_id,owner_id,bot_id,title,vision,metric,cadence,revision)
 VALUES(md5('g')::uuid,'w5_org','w5_s','alice','lead','one','v','one report','daily',4);
INSERT INTO a_w5_serial_registry(id,org,space_id,object_type,serial_no,display_code,status,allocated_by,object_id)
 VALUES(gen_random_uuid(),'w5_org','w5_s','goal',1,'G-001','active','alice',md5('g')::uuid);
INSERT INTO a_w5_goal_extensions(goal_id,org,space_id,owner_id,serial_no,goal_no,assigned_user_id)
 VALUES (md5('g')::uuid,'w5_org','w5_s','alice',1,'G-001','alice');
INSERT INTO a_w5_goal_criteria(id,org,space_id,goal_id,criteria_version,criterion_key,title,evidence_requirement)
 VALUES(md5('c')::uuid,'w5_org','w5_s',md5('g')::uuid,1,'one','report','valid');
INSERT INTO a_w5_goal_milestones(id,org,space_id,goal_id,title,planned_local_date,space_tz,linked_work_ids)
 VALUES(md5('m')::uuid,'w5_org','w5_s',md5('g')::uuid,'Milestone','2026-12-22','Asia/Shanghai',ARRAY[md5('1')::uuid]);
INSERT INTO a_w5_object_grants(id,org,space_id,object_type,object_id,grantee_user_id,permission,granted_by)
 SELECT gen_random_uuid(),'w5_org','w5_s','goal',md5('g')::uuid,'bob',p,'alice' FROM unnest('{goal_complete,goal_evidence_verify,goal_schedule_write}'::text[])p;
INSERT INTO a_w5_object_grants(id,org,space_id,object_type,object_id,grantee_user_id,permission,granted_by)
 VALUES(gen_random_uuid(),'w5_org','w5_s','task',md5('1')::uuid,'bob','work_schedule_write','alice');
UPDATE a_work_delegations SET state='accepted';
UPDATE a_work_delegation_attempts SET state='accepted',accepted_at=now(),accepted_receipt_id=gen_random_uuid();
INSERT INTO work_assignments(org,space_id,work_id,bot_id,granted_by,authority) VALUES('w5_org','w5_s',md5('1')::uuid,'judge','alice','private');
INSERT INTO work_binding_tickets VALUES(md5('ticket')::uuid,repeat('a',64),'w5_org','w5_s','alice',md5('1')::uuid,1,'judge','thread','group',gen_random_uuid(),repeat('b',64),now());
INSERT INTO work_run_grants VALUES('w5_org','w5_s',md5('1')::uuid,'judge','alice','run','task',1,now());
INSERT INTO work_run_bindings VALUES(md5('ticket')::uuid,'w5_org','w5_s','alice','run','task','message',now());
SELECT set_config('app.work_binding',md5('ticket')::uuid::text,true);
INSERT INTO work_deliveries(id,org,space_id,work_id,batch_no,submitter_id,submitter_name,criteria_version,request_id,command_hash,manifest_hash,summary,version,evidence,submitter_is_bot,delegated_by_user_id,delegated_by_name,run_id,artifact_id)
 SELECT md5('dv'||n)::uuid,'w5_org','w5_s',md5(n::text)::uuid,1,'judge','j',1,CASE WHEN n=1 THEN md5('ticket')::uuid ELSE gen_random_uuid() END,'x',repeat('a',64),'report','v1','my-artifact',n=1,
 CASE WHEN n=1 THEN 'alice' END,CASE WHEN n=1 THEN 'Alice' END,CASE WHEN n=1 THEN 'run' END,CASE WHEN n=1 THEN 'artifact' END FROM generate_series(1,2)n;
INSERT INTO a_cross_org_workflows(id,org,name,status,canonical_graph_json,graph_digest,involved_space_ids,created_by,updated_by,peer_expires_at)
 VALUES(md5('flow')::uuid,'w5_org','test','pending_peer','{"nodes":[{"nodeId":"na","spaceId":"w5_b"},{"nodeId":"nb","spaceId":"w5_s"}],"edges":[{"edgeId":"ab","fromNodeId":"na","toNodeId":"nb"}]}',repeat('a',64),ARRAY['w5_b','w5_s'],'alice','alice',now()+interval '1 hour');
INSERT INTO a_cross_org_workflow_runs(id,org,workflow_id,workflow_auth_version,graph_digest,effective_auth_version,effective_graph_digest,graph_snapshot,starter_user_id,starter_space_id,starter_bot_id,start_node_id,title,active_node_ids,state)
 SELECT md5('flowrun')::uuid,org,id,1,graph_digest,1,graph_digest,canonical_graph_json,'alice','w5_b',NULL,'na','task',ARRAY['na'],'running' FROM a_cross_org_workflows;
INSERT INTO a_cross_org_run_deliveries(id,org,workflow_id,run_id,workflow_auth_version,graph_digest,edge_id,from_node_id,to_node_id,source_space_id,target_space_id,idempotency_key,allowed_fields,require_review,approval_state,delivery_state,actor_user_id)
 VALUES(md5('dd')::uuid,'w5_org',md5('flow')::uuid,md5('flowrun')::uuid,1,repeat('a',64),'ab','na','nb','w5_b','w5_s',gen_random_uuid(),ARRAY['artifact_ref'],false,'not_required','delivered','alice');
INSERT INTO a_cross_org_run_delivery_payloads VALUES('w5_org',md5('dd')::uuid,'w5_b','w5_s','{"artifactRef":"ref"}',2,repeat('a',64));

CREATE FUNCTION pg_temp.evidence(v int,ref text,cross_f boolean DEFAULT false,version_key text DEFAULT 'v1',digest text DEFAULT repeat('a',64)) RETURNS void LANGUAGE sql AS $$
 INSERT INTO a_w5_goal_evidence(id,org,space_id,goal_id,criteria_version,criterion_id,evidence_version,source_work_id,source_dispatch_id,source_attempt_id,source_delivery_id,source_cwf_delivery_id,artifact_ref,artifact_version,content_digest,submitter_kind,submitter_id,delegated_by_user_id)
 VALUES(md5('e'||v)::uuid,'w5_org','w5_s',md5('g')::uuid,1,md5('c')::uuid,v,md5('1')::uuid,'disp',md5('a')::uuid,CASE WHEN NOT cross_f THEN md5('dv1')::uuid END,CASE WHEN cross_f THEN md5('dd')::uuid END,ref,version_key,digest,'bot','judge','alice')
$$;
CREATE FUNCTION pg_temp.endpoint(side text,num int,ref text DEFAULT 'ref',code text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
 INSERT INTO a_w5_cross_space_delegations(id,org,endpoint_side,local_space_id,local_work_id,local_task_no,source_space_id,target_space_id,handoff_key,cross_workflow_id,workflow_auth_version,graph_digest,cross_edge_id,cross_run_id,cross_delivery_id,approved_artifact_id,approved_artifact_version,approved_artifact_digest,created_by)
 VALUES(gen_random_uuid(),'w5_org',side,current_setting('app.space_id'),md5(num::text)::uuid,coalesce(code,'T-00'||num),'w5_b','w5_s','pair',md5('flow')::uuid,1,repeat('a',64),'ab',md5('flowrun')::uuid,md5('dd')::uuid,ref,'2',repeat('a',64),'alice')
$$;
SAVEPOINT positive_paths;
SET LOCAL ROLE rakazo_app;
SET LOCAL app.exec_bot_id='judge';
SELECT pg_temp.evidence(1,'artifact');
SELECT pg_temp.evidence(2,'ref',true,'2');
SET LOCAL app.exec_bot_id='';
SELECT pg_temp.endpoint('target',1);
SET LOCAL app.space_id='w5_b';
SELECT pg_temp.endpoint('source',4);
SELECT pg_temp.probe($q$SELECT FROM a_w5_cross_space_delegations WHERE local_task_no='T-001'$q$,'0');
SET LOCAL app.space_id='w5_c';
SELECT pg_temp.probe('SELECT FROM a_w5_cross_space_delegations','0');
SET LOCAL app.space_id='w5_s';
SELECT pg_temp.probe($q$SELECT FROM a_w5_cross_space_delegations WHERE local_task_no='T-004'$q$,'0');
SET LOCAL app.user_id='bob';
SET LOCAL ROLE rakazo_w5_schedule;
SELECT pg_temp.probe($q$UPDATE a_w5_work_schedules SET planned_local_date='2026-12-25' WHERE work_id=md5('1')::uuid$q$,'1');
SELECT pg_temp.probe($q$UPDATE a_w5_goal_milestones SET planned_local_date='2026-12-22'$q$,'1');
SET LOCAL ROLE rakazo_app;
INSERT INTO a_w5_goal_verifications(id,org,space_id,goal_id,criteria_version,criterion_id,evidence_id,evidence_version,decision_version,decision,reason,verified_by,request_id)
 VALUES(gen_random_uuid(),'w5_org','w5_s',md5('g')::uuid,1,md5('c')::uuid,md5('e2')::uuid,2,1,'passed','ok','bob',gen_random_uuid());
SAVEPOINT complete;
SELECT pg_advisory_xact_lock(hashtextextended('w5:goal-gate:w5_org:'||md5('g')::uuid,0));
SET LOCAL ROLE rakazo_w5_goal_complete;
SELECT pg_temp.probe('SELECT FROM goals FOR UPDATE','1');
SELECT pg_temp.probe('SELECT FROM a_w5_goal_extensions FOR UPDATE','1');
SET LOCAL ROLE rakazo_app;
SELECT pg_advisory_xact_lock(hashtextextended('w5:task-gate:w5_org:'||md5('1')::uuid,0));
SELECT pg_temp.probe('SELECT FROM a_w5_goal_criteria','1');
SELECT pg_temp.probe('SELECT FROM a_w5_goal_verifications','1');
SET LOCAL ROLE rakazo_w5_goal_complete;
INSERT INTO a_w5_goal_completion_snapshots(id,org,space_id,goal_id,goal_revision,criteria_version,verified_manifest_json,manifest_digest,completed_by,request_id)
 VALUES(gen_random_uuid(),'w5_org','w5_s',md5('g')::uuid,5,1,'{"criteriaDecisions":[{"evidenceVersion":2}]}',repeat('a',64),'bob',gen_random_uuid());
SELECT pg_temp.probe($q$UPDATE goals SET status='achieved',revision=5,updated_at=now(),achieved_at=now() WHERE revision=4$q$,'1');
SELECT pg_temp.probe($q$UPDATE a_w5_goal_extensions SET goal_status='achieved'$q$,'1');
SET LOCAL ROLE rakazo_w5_reminder_worker;
SELECT pg_advisory_xact_lock(hashtextextended('w5:remind:w5_org:goal:'||md5('g')::uuid,0));
SELECT pg_temp.probe($q$SELECT goal_id,goal_status FROM a_w5_goal_extensions WHERE goal_status='achieved'$q$,'1');
SET LOCAL ROLE rakazo_w5_goal_complete;
SELECT pg_temp.probe($q$INSERT INTO a_w5_goal_completion_snapshots(id,org,space_id,goal_id,goal_revision,criteria_version,verified_manifest_json,manifest_digest,completed_by,request_id)
 VALUES(gen_random_uuid(),'w5_org','w5_s',md5('g')::uuid,5,1,'{}',repeat('b',64),'bob',gen_random_uuid())$q$,'23505');
ROLLBACK TO complete;
SAVEPOINT forbidden;
SET LOCAL ROLE rakazo_w5_goal_complete;
SELECT pg_temp.probe($q$UPDATE goals SET status='achieved',revision=5,achieved_at=now()$q$,'42501');
SELECT pg_temp.probe($q$UPDATE goals SET title='x',status='achieved'$q$,'42501');
SELECT pg_temp.probe($q$UPDATE goals SET metric='x',status='achieved'$q$,'42501');
SELECT pg_temp.probe('SELECT FROM work_orders','42501');
SET LOCAL ROLE rakazo_w5_schedule;
SELECT pg_temp.probe('SELECT * FROM goals','42501');
SELECT pg_temp.probe('SELECT * FROM work_orders','42501');
SELECT pg_temp.probe('SELECT * FROM a_w5_work_extensions','42501');
SELECT pg_temp.probe('UPDATE a_w5_work_schedules SET reviewer_id=null','42501');
SELECT pg_temp.probe('UPDATE a_w5_work_schedules SET display_title=null','42501');
SELECT pg_temp.probe('UPDATE a_w5_goal_extensions SET criteria_version=2','42501');
SELECT pg_temp.probe('UPDATE a_w5_goal_extensions SET assigned_user_id=null','42501');
SET LOCAL app.user_id='alice';
SET LOCAL ROLE rakazo_app;
SELECT pg_temp.probe($q$UPDATE goals SET status='achieved',revision=5,achieved_at=now()$q$,'42501');
SELECT pg_temp.probe('DELETE FROM a_w5_goal_evidence','42501');
SELECT pg_temp.probe($q$SELECT pg_temp.endpoint('target',1,'ref','T-002')$q$,'42501');
SELECT pg_temp.probe($q$SELECT pg_temp.endpoint('target',1,'other')$q$,'42501');
SET LOCAL app.exec_bot_id='judge';
SELECT pg_temp.probe($q$SELECT pg_temp.evidence(3,'')$q$,'42501');
SELECT pg_temp.probe($q$SELECT pg_temp.evidence(3,'art')$q$,'42501');
SELECT pg_temp.probe($q$SELECT pg_temp.evidence(3,'my-artifact')$q$,'42501');
SELECT pg_temp.probe($q$SELECT pg_temp.evidence(3,'artifact',false,'v2')$q$,'42501');
SELECT pg_temp.probe($q$SELECT pg_temp.evidence(3,'artifact',false,'v1',repeat('b',64))$q$,'42501');
SELECT pg_temp.probe($q$SELECT pg_temp.evidence(3,'ref',true,'1')$q$,'42501');
SELECT pg_temp.probe($q$SELECT pg_temp.evidence(3,'re',true,'2')$q$,'42501');
SELECT pg_temp.probe($q$SELECT pg_temp.evidence(3,'ref',true,'2',repeat('b',64))$q$,'42501');
RESET ROLE;
UPDATE a_work_delegation_attempts SET state='queued';
SET LOCAL ROLE rakazo_app;
SELECT pg_temp.probe($q$SELECT pg_temp.evidence(3,'artifact')$q$,'42501');
RESET ROLE;
SELECT pg_temp.probe($q$UPDATE a_w5_goal_extensions SET goal_no='G-008',serial_no=8$q$,'23503');
SELECT pg_temp.probe($q$UPDATE a_w5_goal_criteria SET evidence_requirement=' '$q$,'23514');
ROLLBACK TO forbidden;
RESET ROLE;
SET LOCAL app.user_id='alice';

-- B09. Independent assignment versions share one business slot.
CREATE FUNCTION pg_temp.plan(n int, item int DEFAULT 1, recipient text DEFAULT 'alice',owner_key text DEFAULT 'alice',v int DEFAULT 1)
RETURNS void LANGUAGE sql AS $$
 INSERT INTO a_w5_reminder_schedules(id,org,space_id,owner_user_id,object_type,object_id,date_kind,date_version,assignment_version,recipient_user_id,fire_at_utc,space_tz,state)
 SELECT md5('s'||n)::uuid,org,space_id,owner_key,'task',work_id,'task_due',v,assignment_version,recipient,'2026-12-20 01:00Z','Asia/Shanghai',
 CASE WHEN recipient IS NULL THEN 'blocked_no_recipient' ELSE 'scheduled' END FROM a_w5_work_schedules WHERE work_id=md5(item::text)::uuid
$$;
SAVEPOINT reminders;
SET LOCAL ROLE rakazo_app;
SELECT pg_temp.plan(1);
SELECT pg_temp.plan(2,2);
SET LOCAL ROLE rakazo_w5_reminder_worker;
SELECT pg_temp.probe('SELECT work_id,assigned_user_id,assignment_version FROM a_w5_work_extensions','3');
SELECT pg_temp.probe('SELECT work_id,work_status,assignment_version,assigned_user_id,date_version FROM a_w5_work_schedules','3');
SELECT pg_temp.probe('SELECT goal_id,assigned_user_id,assignment_version,goal_status,date_version FROM a_w5_goal_extensions','1');
INSERT INTO a_w5_reminder_dispatch_intents(id,org,space_id,object_type,object_id,date_kind,date_version,fire_at_utc,origin_schedule_id,current_schedule_id,business_dedup_key,recipient_user_id,channel_idempotency_key,delivery_commit_state)
 SELECT md5('i')::uuid,org,space_id,object_type,object_id,date_kind,date_version,fire_at_utc,id,id,'k','alice','chan','prepared' FROM a_w5_reminder_schedules WHERE id=md5('s1')::uuid;
SELECT pg_temp.probe($q$UPDATE a_w5_reminder_schedules SET state='invalidated' WHERE id=md5('s1')::uuid$q$,'1');
SELECT pg_temp.probe($q$UPDATE a_w5_reminder_dispatch_intents SET delivery_commit_state='aborted_revoked'$q$,'1');
SET LOCAL ROLE rakazo_app;
UPDATE a_w5_work_schedules SET assignment_version=2,assigned_user_id='bob' WHERE work_id=md5('1')::uuid;
SELECT pg_temp.plan(3,1,'bob');
UPDATE a_w5_reminder_schedules SET state='invalidated' WHERE id=md5('s3')::uuid;
UPDATE a_w5_work_schedules SET assignment_version=3,assigned_user_id='alice' WHERE work_id=md5('1')::uuid;
SELECT pg_temp.plan(4);
SET LOCAL ROLE rakazo_w5_reminder_rebinder;
SELECT pg_temp.probe($q$UPDATE a_w5_reminder_dispatch_intents SET delivery_commit_state='prepared',current_schedule_id=md5('s2')::uuid$q$,'42501');
SELECT pg_temp.probe($q$UPDATE a_w5_reminder_dispatch_intents SET delivery_commit_state='prepared',current_schedule_id=md5('s4')::uuid$q$,'1');
SET LOCAL ROLE rakazo_w5_reminder_worker;
SELECT pg_temp.probe($q$UPDATE a_w5_reminder_schedules SET state='sending' WHERE id=md5('s4')::uuid$q$,'1');
SAVEPOINT unknown;
UPDATE a_w5_reminder_schedules SET state='reconciling' WHERE id=md5('s4')::uuid;
SELECT pg_temp.probe($q$UPDATE a_w5_reminder_dispatch_intents SET delivery_commit_state='dispatched_unknown'$q$,'1');
SET LOCAL ROLE rakazo_w5_reminder_rebinder;
SELECT pg_temp.probe($q$UPDATE a_w5_reminder_dispatch_intents SET delivery_commit_state='prepared',current_schedule_id=md5('s2')::uuid$q$,'0');
SET LOCAL ROLE rakazo_app;
UPDATE a_w5_work_schedules SET assignment_version=4 WHERE work_id=md5('1')::uuid;
SELECT pg_temp.plan(5);
SET LOCAL ROLE rakazo_w5_reminder_worker;
SELECT pg_temp.probe($q$UPDATE a_w5_reminder_schedules SET state='sending' WHERE id=md5('s5')::uuid$q$,'23505','a_w5_rem_one_in_flight');
ROLLBACK TO unknown;
SELECT pg_temp.probe($q$UPDATE a_w5_reminder_schedules SET state='sent',receipt_id=gen_random_uuid() WHERE id=md5('s4')::uuid$q$,'1');
SELECT pg_temp.probe($q$UPDATE a_w5_reminder_dispatch_intents SET delivery_commit_state='confirmed_sent',channel_receipt_id='received' WHERE origin_schedule_id=md5('s1')::uuid AND current_schedule_id=md5('s4')::uuid$q$,'1');
SELECT pg_temp.probe($q$UPDATE a_w5_reminder_schedules SET state='invalidated' WHERE id=md5('s4')::uuid$q$,'0');
SELECT pg_temp.probe('UPDATE a_w5_reminder_dispatch_intents SET current_schedule_id=null','42501');
SELECT pg_temp.probe('SELECT * FROM work_orders','42501');
SELECT pg_temp.probe('SELECT * FROM goals','42501');
SET LOCAL ROLE rakazo_app;
UPDATE a_w5_work_schedules SET assignment_version=4 WHERE work_id=md5('1')::uuid;
SELECT pg_temp.plan(6);
SELECT pg_temp.probe($q$SELECT pg_temp.plan(7,1,'alice','bob')$q$,'42501');
SELECT pg_temp.probe($q$SELECT pg_temp.plan(7,1,'alice','alice',2)$q$,'42501');
SELECT pg_temp.probe($q$SELECT pg_temp.plan(7,1,'bob')$q$,'42501');
SELECT pg_temp.probe($q$UPDATE a_w5_reminder_schedules SET state='sent' WHERE id=md5('s6')::uuid$q$,'42501');
SET LOCAL ROLE rakazo_w5_reminder_worker;
UPDATE a_w5_reminder_schedules SET state='sending' WHERE id=md5('s6')::uuid;
SELECT pg_temp.probe($q$UPDATE a_w5_reminder_schedules SET state='sent',receipt_id=gen_random_uuid() WHERE id=md5('s6')::uuid$q$,'23505','a_w5_rem_sent_once');
SET LOCAL ROLE rakazo_app;
UPDATE a_w5_work_schedules SET assigned_user_id=null WHERE work_id=md5('3')::uuid;
SELECT pg_temp.plan(8,3,null);
SELECT pg_temp.probe($q$UPDATE a_w5_reminder_schedules SET state='invalidated' WHERE state='blocked_no_recipient'$q$,'1');
ROLLBACK TO reminders;

-- B10. The initial plan has two targets in A and one in B.
SAVEPOINT coordination;
SET LOCAL ROLE rakazo_app;
INSERT INTO a_w5_replan_plans(id,org,plan_digest,involved_space_ids,required_confirm_spaces,required_targets_json,dependencies_json,state,created_by)
 SELECT md5('p'||j)::uuid,'w5_org',repeat('b',64),'{w5_s,w5_b}','{w5_s,w5_b}',
 (SELECT jsonb_agg(jsonb_build_object('spaceId',space_id,'objectType','task','objectId',work_id,'requiredAuthorityVersion',1)) FROM
 (VALUES('w5_s',md5('1')::uuid),('w5_s',md5('2')::uuid),('w5_b',md5('4')::uuid)) s(space_id,work_id)),'{}','awaiting_confirmations','alice' FROM generate_series(1,2) j;
INSERT INTO a_w5_replan_coord_grants(id,org,plan_id,plan_version,plan_digest,grantee_user_id,granted_by,expires_at)
 VALUES(gen_random_uuid(),'w5_org',md5('p1')::uuid,1,repeat('b',64),'bob','alice',now()+interval '1 hour');
INSERT INTO a_w5_replan_steps(id,org,plan_id,plan_version,plan_digest,step_no,target_space_id,object_type,object_id,expected_date_version,proposed_json,state)
 SELECT gen_random_uuid(),'w5_org',md5('p1')::uuid,1,repeat('b',64),n,CASE WHEN n=4 THEN 'w5_b' ELSE 'w5_s' END,'task',md5(n::text)::uuid,1,'{}','pending' FROM unnest('{1,2,4}'::int[]) n;
CREATE FUNCTION pg_temp.vote(n int) RETURNS void LANGUAGE sql AS $$
 INSERT INTO a_w5_replan_confirmations(id,org,plan_id,plan_version,plan_digest,space_id,confirmed_object_type,confirmed_object_id,confirmer_user_id,authority_version,request_id)
 VALUES(gen_random_uuid(),'w5_org',md5('p1')::uuid,1,repeat('b',64),current_setting('app.space_id'),'task',md5(n::text)::uuid,'alice',1,gen_random_uuid())
$$;
SELECT pg_temp.vote(1);
SET LOCAL app.space_id='w5_b';
SELECT pg_temp.vote(4);
SET LOCAL app.space_id='w5_s';
SELECT pg_temp.probe($q$SELECT pg_temp.vote(3)$q$,'42501');
SELECT pg_temp.probe($q$SELECT pg_temp.vote(1)$q$,'23505');
SELECT set_config('app.replan_plan_id',md5('p1')::uuid::text,true);
SET LOCAL app.replan_plan_version='1';
SAVEPOINT missing_vote;
UPDATE a_w5_replan_plans SET state='ready' WHERE id=md5('p1')::uuid;
SELECT pg_temp.probe($q$UPDATE a_w5_replan_steps SET state='failed' WHERE step_no=1$q$,'0');
SET LOCAL ROLE rakazo_w5_replan_coordinator;
SET LOCAL app.user_id='bob';
SELECT pg_temp.probe('SELECT * FROM a_w5_replan_confirmations','2');
SELECT pg_temp.probe($q$UPDATE a_w5_replan_steps SET state='failed' WHERE step_no=1$q$,'0');
ROLLBACK TO missing_vote;
SELECT pg_temp.vote(2);
UPDATE a_w5_replan_plans SET state='running' WHERE id=md5('p1')::uuid;
-- Simulate a committed local receipt with a missing coordinator writeback.
INSERT INTO a_w5_reschedule_commits(id,org,space_id,batch_request_id,item_seq,replan_plan_id,replan_plan_version,replan_step_no,preview_token_digest,preview_expires_at,object_type,object_id,field_kind,choice,before_json,after_json,impact_digest,actor_id)
 VALUES(md5('receipt')::uuid,'w5_org','w5_s',gen_random_uuid(),1,md5('p1')::uuid,1,1,repeat('a',64),now()+interval '1 hour','task',md5('1')::uuid,'due_date','move_no_risk','{"dateVersion":1}','{"dateVersion":2}',repeat('d',64),'alice');
SET LOCAL app.user_id='bob';
SELECT pg_temp.probe('SELECT FROM a_w5_reschedule_commits','0');
SELECT pg_temp.probe($q$SELECT FROM a_w5_replan_confirmations WHERE space_id='w5_b'$q$,'0');
SET LOCAL ROLE rakazo_w5_replan_coordinator;
SELECT pg_temp.probe('SELECT * FROM a_w5_replan_plans','1');
SELECT pg_temp.probe('SELECT * FROM a_w5_replan_confirmations','3');
SELECT pg_temp.probe('SELECT * FROM a_w5_replan_steps','3');
SELECT pg_temp.probe('SELECT id FROM a_w5_reschedule_commits','1');
SELECT pg_temp.probe($q$UPDATE a_w5_replan_steps SET state='committed',receipt_id=gen_random_uuid(),before_json='{}',after_json='{}' WHERE step_no=1$q$,'42501');
SELECT pg_temp.probe($q$UPDATE a_w5_replan_steps s SET state='committed',receipt_id=r.id,before_json=r.before_json,after_json=r.after_json FROM a_w5_reschedule_commits r WHERE s.step_no=1 AND r.replan_step_no=1$q$,'1');
SELECT pg_temp.probe($q$UPDATE a_w5_replan_steps SET state='pending' WHERE step_no=1$q$,'0');
SELECT pg_temp.probe($q$UPDATE a_w5_replan_plans SET state='partially_committed_pending_recovery'$q$,'1');
RESET ROLE;
CREATE FUNCTION pg_temp.no_lease() RETURNS text LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_temp.probe('SELECT FROM a_w5_replan_plans','0');
 PERFORM pg_temp.probe('SELECT FROM a_w5_replan_confirmations','0');
 PERFORM pg_temp.probe('SELECT FROM a_w5_replan_steps','0');
 PERFORM pg_temp.probe('SELECT id FROM a_w5_reschedule_commits','0');
 PERFORM pg_temp.probe('UPDATE a_w5_replan_plans SET updated_at=now()','0');
 PERFORM pg_temp.probe('UPDATE a_w5_replan_steps SET updated_at=now()','0');
 PERFORM pg_temp.probe('UPDATE a_w5_replan_confirmations SET authority_version=2','42501');
 PERFORM pg_temp.probe('UPDATE a_w5_reschedule_commits SET item_seq=2','42501');
 RETURN 'isolated';
END $$;
SET LOCAL ROLE rakazo_w5_replan_coordinator;
SAVEPOINT no_lease;
SET LOCAL app.user_id='mary';
SELECT pg_temp.no_lease();
SET LOCAL app.user_id='bob';
SELECT set_config('app.replan_plan_id',md5('p2')::uuid::text,true);
SELECT pg_temp.no_lease();
SELECT set_config('app.replan_plan_id',md5('p1')::uuid::text,true);
SET LOCAL app.replan_plan_version='2';
SELECT pg_temp.no_lease();
ROLLBACK TO no_lease;
RESET ROLE;
UPDATE a_w5_replan_coord_grants SET expires_at=now()-interval '1 minute';
SET LOCAL ROLE rakazo_w5_replan_coordinator;
SELECT pg_temp.no_lease();
ROLLBACK TO no_lease;
SET LOCAL app.user_id='alice';
SET LOCAL ROLE rakazo_app;
UPDATE a_w5_replan_coord_grants SET revoked_at=now();
SET LOCAL app.user_id='bob';
SET LOCAL ROLE rakazo_w5_replan_coordinator;
SELECT pg_temp.no_lease();
ROLLBACK TO coordination;


ROLLBACK;
