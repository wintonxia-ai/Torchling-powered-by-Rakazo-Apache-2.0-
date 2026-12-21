-- Run in a dedicated rakazo_app session, after final ACLs. Set r23.org, r23.space,
-- r23.actor and r23.work to an authorized synthetic order in that space.
BEGIN;
SET LOCAL search_path = pg_catalog, torchling_governance;
SELECT set_config('app.org_id',current_setting('r23.org'),true),
       set_config('app.space_id',current_setting('r23.space'),true),
       set_config('app.user_id',current_setting('r23.actor'),true),
       set_config('app.rls_bypass','off',true);
DO $check$
DECLARE
  tenant text := current_setting('app.org_id');
  space text := current_setting('app.space_id');
  actor text := current_setting('app.user_id');
  work uuid := current_setting('r23.work')::uuid;
  parent uuid := gen_random_uuid();
  child uuid := gen_random_uuid();
BEGIN
  IF current_user <> 'rakazo_app' OR session_user <> 'rakazo_app' OR
     NOT row_security_active('a_work_delegations') OR NOT row_security_active('a_work_delegation_attempts') OR
     (SELECT count(*) FROM pg_class c JOIN pg_roles r ON r.oid=c.relowner
      WHERE c.oid IN ('a_work_delegations'::regclass,'a_work_delegation_attempts'::regclass)
      AND c.relforcerowsecurity AND NOT r.rolsuper AND NOT r.rolbypassrls AND r.rolname<>current_user) <> 2
    THEN RAISE EXCEPTION 'Wrong owner or RLS context'; END IF;
  IF NOT EXISTS (SELECT 1 FROM work_orders w WHERE w.org=tenant AND w.space_id=space
                 AND w.id=work AND w.creator_id=actor)
    THEN RAISE EXCEPTION 'Missing synthetic work order'; END IF;
  INSERT INTO a_work_delegations
    (id,org,space_id,work_id,dispatch_id,parent_run_id,actor_id,lead_bot_id,ai_org_id,part_key,
     member_bot_id,member_bot_name,run_role,objective,input_refs,expected_output,idempotency_key,payload_digest,ancestor_ids,state)
  VALUES(parent,tenant,space,work,parent::text,parent::text,actor,'lead',gen_random_uuid(),'check',
         'member','member','author','probe','[]','probe',gen_random_uuid(),repeat('0',64),ARRAY['lead','member'],'queued');
  INSERT INTO a_work_delegation_attempts
    (id,delegation_id,org,space_id,work_id,attempt_no,child_task_id,child_run_id,member_bot_id,state)
  VALUES(child,parent,tenant,space,work,1,child::text,child::text,'member','queued');
  IF NOT EXISTS(SELECT FROM a_work_delegation_attempts WHERE id=child AND delegation_id=parent)
    THEN RAISE EXCEPTION 'Missing child'; END IF;
  BEGIN
    UPDATE a_work_delegation_attempts SET delegation_id=gen_random_uuid() WHERE id=child;
    RAISE EXCEPTION 'Broken foreign key accepted';
  EXCEPTION WHEN foreign_key_violation THEN RAISE NOTICE 'Rejected wrong parent 23503'; END;
  PERFORM set_config('app.space_id',gen_random_uuid()::text,true);
  IF EXISTS(SELECT FROM a_work_delegations WHERE id=parent) OR
     EXISTS(SELECT FROM a_work_delegation_attempts WHERE id=child)
    THEN RAISE EXCEPTION 'Cross-space visibility'; END IF;
  RAISE NOTICE 'Parent + child passed. Other space saw 0 rows.';
END
$check$;
ROLLBACK;
