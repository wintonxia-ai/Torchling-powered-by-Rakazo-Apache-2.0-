-- Isolated app connection. Same fresh fixtures and settings as devices.probe.sql,
-- plus probe.database=<isolated database name> and probe.t24=isolated. No host fixtures.
-- Run in a new connection with stop-on-error. Errors abort the transaction.
BEGIN;
SET LOCAL app.rls_bypass='off';
SET LOCAL lock_timeout='2s';
DO $probe$
DECLARE
  org text := current_setting('probe.org');
  space text := current_setting('app.space_id');
  login text := current_setting('probe.login');
  bot text := current_setting('probe.bot');
  peer text := current_setting('probe.peer');
  a text := current_setting('probe.a');
  first_id uuid;
  second_id uuid;
  result jsonb;
  fake_id uuid := gen_random_uuid();
  until_at timestamptz := clock_timestamp()+interval '5 minutes';
BEGIN
  IF current_user<>'rakazo_app' OR bot=peer OR current_setting('probe.t24')<>'isolated'
     OR current_database()<>current_setting('probe.database')
     OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
    THEN RAISE EXCEPTION 'Use only the isolated non-bypass application role'; END IF;
  IF has_table_privilege(current_user,'torchling_governance.directory_host_selection','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege(current_user,'torchling_governance.directory_grant','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege(current_user,'torchling_governance.directory_grant_event','SELECT,INSERT,UPDATE,DELETE')
     OR has_function_privilege(current_user,'torchling_governance.directory_target(text,text,text,uuid,bigint,boolean)','EXECUTE')
    THEN RAISE EXCEPTION 'App role has excess T24 privileges'; END IF;
  first_id := (torchling_governance.device_change(org,space,login,bot,'bind',gen_random_uuid(),0,a,NULL,false)->>'bindingId')::uuid;
  second_id := (torchling_governance.device_change(org,space,login,peer,'bind',gen_random_uuid(),0,a,NULL,false)->>'bindingId')::uuid;
  IF first_id IS NULL OR second_id IS NULL OR first_id=second_id THEN
    RAISE EXCEPTION 'Requires two fresh owned Bots and a live paired computer'; END IF;
  IF torchling_governance.directory_list(org,space,login,first_id,1) IS DISTINCT FROM '[]'::jsonb
     OR torchling_governance.directory_list(org,space,login,first_id,2) IS NOT NULL
     OR torchling_governance.directory_list(org,space,gen_random_uuid()::text,first_id,1) IS NOT NULL
     OR torchling_governance.directory_list(org,gen_random_uuid()::text,login,first_id,1) IS NOT NULL
    THEN RAISE EXCEPTION 'Incorrect binding scope'; END IF;
  result := torchling_governance.directory_change(org,space,login,first_id,1,'grant',
      gen_random_uuid(),fake_id,0,'["read"]',until_at);
  IF result->>'code' IS DISTINCT FROM 'UNVERIFIED_HOST' THEN RAISE EXCEPTION 'Accepted invented proof'; END IF;
  result := torchling_governance.directory_change(org,space,login,first_id,1,'grant',
      gen_random_uuid(),fake_id,0,'["write"]',until_at);
  IF result->>'code' IS DISTINCT FROM 'INVALID_INPUT' THEN RAISE EXCEPTION 'Accepted write'; END IF;
  IF torchling_governance.directory_matches(org,space,login,bot,a,first_id,1,fake_id,1,fake_id::text,'read')
     OR torchling_governance.directory_matches(org,space,login,peer,a,second_id,1,fake_id,1,fake_id::text,'send_group')
    THEN RAISE EXCEPTION 'An unverified binding passed the T24 predicate'; END IF;
  PERFORM set_config('app.rls_bypass','on',true);
  IF torchling_governance.directory_list(org,space,login,first_id,1) IS NOT NULL
    THEN RAISE EXCEPTION 'Accepted bypass context'; END IF;
  PERFORM set_config('app.rls_bypass','off',true);
  result := torchling_governance.device_change(org,space,login,bot,'unbind',gen_random_uuid(),1,NULL,NULL,false);
  IF result->>'result' IS DISTINCT FROM 'unbound'
     OR torchling_governance.directory_list(org,space,login,first_id,1) IS NOT NULL
     OR torchling_governance.directory_list(org,space,login,second_id,1) IS DISTINCT FROM '[]'::jsonb
    THEN RAISE EXCEPTION 'Unbinding affected the wrong Bot'; END IF;
END;
$probe$;
ROLLBACK;
