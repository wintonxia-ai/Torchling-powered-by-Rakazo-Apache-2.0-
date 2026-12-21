-- psql -X -f only, fresh standalone connection, never in a pool or an existing transaction.
-- DO NOT run on a shared, development or production database. Requires a separate disposable
-- local database named torchling_a07_probe_<suffix>, with database comment
-- "torchling-a07-disposable-v1" set independently by its owner. Apply the migration twice.
-- The actual login must be rakazo_app. Use a synthetic, private, source-free, open v1
-- order with a live session, T17 lead and no reservation. Set connection-local settings
-- probe.a07='ROLLBACK_ONLY', probe.database=<exact database>, probe.org, app.space_id,
-- app.user_id, probe.login=<fixture session ID>, probe.work_id, probe.confirm_id.
-- No credentials or fixture values are printed. No writes to upstream tables.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL app.rls_bypass='off';
SET LOCAL lock_timeout='1s';
SET LOCAL statement_timeout='10s';
\set ON_ERROR_STOP off
DO $probe$
DECLARE
  org_id text := nullif(current_setting('probe.org',true),'');
  space_key text := nullif(current_setting('app.space_id',true),'');
  who text := nullif(current_setting('app.user_id',true),'');
  login_id text := nullif(current_setting('probe.login',true),'');
  work_key uuid := current_setting('probe.work_id',true)::uuid;
  confirmation uuid := current_setting('probe.confirm_id',true)::uuid;
  reserve_id uuid := gen_random_uuid();
  freeze_id uuid := gen_random_uuid();
  role_oid oid;
  tbl text;
  initial jsonb;
  frozen jsonb;
  result jsonb;
  rid uuid;
  aid uuid;
BEGIN
  IF current_setting('probe.a07',true) IS DISTINCT FROM 'ROLLBACK_ONLY'
    OR current_setting('probe.database',true) IS DISTINCT FROM current_database()::text
    OR current_database() !~ '^torchling_a07_probe_[a-z0-9_]+$'
    OR (SELECT shobj_description(d.oid,'pg_database') FROM pg_database d WHERE d.datname=current_database())
      IS DISTINCT FROM 'torchling-a07-disposable-v1'
    OR (inet_server_addr() IS NOT NULL AND NOT (inet_server_addr() <<= inet '127.0.0.0/8'
      OR inet_server_addr()=inet '::1'))
    OR current_user<>'rakazo_app' OR session_user<>current_user OR current_setting('role')<>'none'
    OR public.app_rls_bypass() OR org_id IS NULL OR space_key IS NULL OR who IS NULL OR login_id IS NULL
    OR work_key IS NULL OR confirmation IS NULL THEN
    RAISE EXCEPTION 'Dedicated local A07 fixture and app login required';
  END IF;
  SELECT oid INTO role_oid FROM pg_roles WHERE rolname=current_user AND rolcanlogin AND NOT rolsuper
    AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication;
  IF role_oid IS NULL OR EXISTS (SELECT FROM pg_auth_members m WHERE m.member=role_oid)
    OR EXISTS (SELECT FROM pg_database WHERE datname=current_database() AND datdba=role_oid)
    OR has_schema_privilege(current_user,'torchling_governance','CREATE')
    OR has_function_privilege(current_user,
      'torchling_governance.execution_authorized(torchling_governance.work_orders,torchling_governance.work_assignments)',
      'EXECUTE') THEN RAISE EXCEPTION 'Privileged app role'; END IF;
  FOREACH tbl IN ARRAY ARRAY['execution_route','execution_attempt','execution_command','runtime_receipt'] LOOP
    IF NOT EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='torchling_governance' AND c.relname=tbl AND c.relrowsecurity AND c.relowner<>role_oid)
      OR has_table_privilege(current_user,'torchling_governance.'||tbl,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_any_column_privilege(current_user,'torchling_governance.'||tbl,'SELECT,INSERT,UPDATE,REFERENCES') THEN
      RAISE EXCEPTION 'Unsafe table permissions';
    END IF;
  END LOOP;
  PERFORM 1 FROM torchling_governance.work_orders w
    JOIN torchling_governance.work_assignments a ON a.work_id=w.id AND a.bot_id=w.lead_bot_id
      AND a.org=w.org AND a.space_id=w.space_id AND a.granted_by=w.creator_id
    WHERE w.id=work_key AND w.confirm_id=confirmation AND w.creator_id=who AND w.org=org_id
      AND w.space_id=space_key AND w.state='open' AND w.revision=1 AND w.thread_id IS NULL
      AND w.message_id IS NULL AND a.authority='private' FOR UPDATE OF w;
  IF NOT FOUND THEN RAISE EXCEPTION 'Private synthetic fixture not found'; END IF;
  initial:=torchling_governance.execution_record(org_id,space_key,who,login_id,work_key,1,'read');
  IF initial->>'workId' IS DISTINCT FROM work_key::text OR initial->'route' IS DISTINCT FROM 'null'::jsonb
    OR initial->'attemptId' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'Expected empty fixture'; END IF;

  -- A deliberate subtransaction rollback permits verification using the same app role.
  BEGIN
    IF torchling_governance.execution_record(org_id,space_key,who,gen_random_uuid()::text,work_key,1,'read') IS NOT NULL
      OR torchling_governance.execution_record(org_id,gen_random_uuid()::text,who,login_id,work_key,1,'read') IS NOT NULL
      OR torchling_governance.execution_record(org_id,space_key,gen_random_uuid()::text,login_id,work_key,1,'read') IS NOT NULL
      OR torchling_governance.execution_record(gen_random_uuid()::text,space_key,who,login_id,work_key,1,'read')->>'code'
        IS DISTINCT FROM 'NOT_FOUND' THEN RAISE EXCEPTION 'Tenant isolation failed'; END IF;
    result:=torchling_governance.execution_record(org_id,space_key,who,login_id,work_key,1,
      'reserve',reserve_id,'orca_local','unpaired',gen_random_uuid(),1);
    IF result->>'code' IS DISTINCT FROM 'STALE_BINDING' THEN RAISE EXCEPTION 'Unverified T23'; END IF;
    result:=torchling_governance.execution_record(org_id,space_key,who,login_id,work_key,1,
      'reserve',reserve_id,'gateway_remote');
    rid:=(result#>>'{route,routeId}')::uuid;
    aid:=(result->>'attemptId')::uuid;
    IF rid IS NULL OR aid IS NULL OR result#>>'{route,path}' IS DISTINCT FROM 'gateway_remote'
      OR result#>>'{route,state}' IS DISTINCT FROM 'active' OR result#>>'{route,generation}' IS DISTINCT FROM '1'
      OR result#>>'{route,fence}' IS DISTINCT FROM '1' OR result->>'replayed' IS DISTINCT FROM 'false'
      THEN RAISE EXCEPTION 'Invalid reservation'; END IF;
    IF torchling_governance.execution_record(org_id,space_key,who,login_id,work_key,1,
      'preflight',NULL,NULL,NULL,NULL,NULL,rid,1,1,aid) IS DISTINCT FROM result
      OR torchling_governance.execution_record(org_id,space_key,who,login_id,work_key,1,
        'preflight',NULL,NULL,NULL,NULL,NULL,rid,1,1,gen_random_uuid())->>'code'
        IS DISTINCT FROM 'ROUTE_CONFLICT' THEN RAISE EXCEPTION 'Preflight pin mismatch'; END IF;
    IF torchling_governance.execution_record(org_id,space_key,who,login_id,work_key,1,
      'reserve',gen_random_uuid(),'orca_local','unpaired',gen_random_uuid(),1)->>'code'
      IS DISTINCT FROM 'ROUTE_OCCUPIED' THEN RAISE EXCEPTION 'Second route'; END IF;
    IF torchling_governance.execution_record(org_id,space_key,who,login_id,work_key,1,
      'reserve',reserve_id,'orca_local','unpaired',gen_random_uuid(),1)->>'code'
      IS DISTINCT FROM 'REQUEST_CONFLICT' THEN RAISE EXCEPTION 'Idempotency conflict missed'; END IF;
    IF torchling_governance.execution_record(org_id,space_key,who,login_id,work_key,1,
      'unknown',freeze_id,NULL,NULL,NULL,NULL,rid,1,2,aid)->>'code'
      IS DISTINCT FROM 'ROUTE_CONFLICT' THEN RAISE EXCEPTION 'Wrong fence'; END IF;
    frozen:=torchling_governance.execution_record(org_id,space_key,who,login_id,work_key,1,
      'unknown',freeze_id,NULL,NULL,NULL,NULL,rid,1,1,aid);
    IF frozen#>>'{route,state}' IS DISTINCT FROM 'unknown' OR frozen->>'attemptId' IS DISTINCT FROM aid::text
      THEN RAISE EXCEPTION 'Failed to freeze'; END IF;
    result:=torchling_governance.execution_record(org_id,space_key,who,login_id,work_key,1,
      'reserve',reserve_id,'gateway_remote');
    IF result IS DISTINCT FROM (frozen || '{"replayed":true}'::jsonb)
      OR torchling_governance.execution_record(org_id,space_key,who,login_id,work_key,1,
        'preflight',NULL,NULL,NULL,NULL,NULL,rid,1,1,aid)->>'code' IS DISTINCT FROM 'ROUTE_CONFLICT'
      OR torchling_governance.execution_record(org_id,space_key,who,login_id,work_key,1,
        'unknown',freeze_id,NULL,NULL,NULL,NULL,rid,1,1,aid) IS DISTINCT FROM result
      OR torchling_governance.execution_record(org_id,space_key,who,login_id,work_key,2,
        'reserve',gen_random_uuid(),'gateway_remote')->>'code' IS DISTINCT FROM 'STALE_WORK'
      OR torchling_governance.execution_record(org_id,space_key,who,login_id,work_key,1,
        'reserve',gen_random_uuid(),'gateway_remote')->>'code' IS DISTINCT FROM 'ROUTE_OCCUPIED'
      THEN RAISE EXCEPTION 'Unknown lost occupancy'; END IF;
    FOREACH tbl IN ARRAY ARRAY['child','switch','receipt','dispatch'] LOOP
      IF torchling_governance.execution_record(org_id,space_key,who,login_id,work_key,1,tbl)->>'code'
        IS DISTINCT FROM 'INVALID_INPUT' THEN RAISE EXCEPTION 'Closed operation accepted'; END IF;
    END LOOP;
    IF torchling_governance.execution_record(org_id,space_key,who,login_id,work_key,1,'read')
      IS DISTINCT FROM frozen THEN RAISE EXCEPTION 'Failed operation changed state'; END IF;
    RAISE EXCEPTION 'Revert successful checks' USING ERRCODE='Z0701';
  EXCEPTION WHEN SQLSTATE 'Z0701' THEN
    NULL;
  END;
  IF torchling_governance.execution_record(org_id,space_key,who,login_id,work_key,1,'read')
    IS DISTINCT FROM initial THEN RAISE EXCEPTION 'Rollback left a reservation'; END IF;
END;
$probe$;
\set probe_failed :ERROR
\set ON_ERROR_STOP on
ROLLBACK;
\if :probe_failed
  DO $failed$ BEGIN RAISE EXCEPTION 'A07 probe failed and rolled back'; END; $failed$;
\endif
