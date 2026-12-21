-- OPTIONAL, disposable fixture only. Start as the migration owner, in a fresh
-- connection with stop-on-error. Same settings as directory.probe.sql plus
-- probe.b, a second live computer. Only the two newly created, uncommitted
-- test bindings receive synthetic evidence. No reader, writer or proof API is installed.
BEGIN;
SET LOCAL app.rls_bypass='off';
SET LOCAL lock_timeout='2s';
DO $guard$
BEGIN
  IF current_user='rakazo_app' OR current_user<>session_user
    OR current_database()<>current_setting('probe.database') OR current_setting('probe.t24')<>'isolated'
    OR current_setting('probe.bot')=current_setting('probe.peer')
    OR current_setting('probe.a')=current_setting('probe.b') THEN
    RAISE EXCEPTION 'Requires a new isolated fixture connection and distinct targets'; END IF;
END;
$guard$;
SET LOCAL ROLE rakazo_app;
DO $bind$
DECLARE
  x jsonb;
  k text;
BEGIN
  IF current_user<>'rakazo_app' OR EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls)
  ) THEN RAISE EXCEPTION 'Use the isolated non-bypass app role'; END IF;
  FOREACH k IN ARRAY ARRAY['bot','peer'] LOOP
    x := torchling_governance.device_change(current_setting('probe.org'),current_setting('app.space_id'),
      current_setting('probe.login'),current_setting('probe.'||k),'bind',gen_random_uuid(),0,
      current_setting('probe.a'),NULL,false);
    IF x->>'result' IS DISTINCT FROM 'bound' OR x->>'replayed' IS DISTINCT FROM 'false'
      THEN RAISE EXCEPTION 'Requires fresh bots'; END IF;
    PERFORM set_config('probe.'||k||'_binding',x->>'bindingId',true);
  END LOOP;
END;
$bind$;
RESET ROLE;
DO $fixtures$
DECLARE
  first_id uuid := current_setting('probe.bot_binding')::uuid;
  peer_id uuid := current_setting('probe.peer_binding')::uuid;
  root text := gen_random_uuid()::text;
  k text;
  target uuid;
  selection uuid;
BEGIN
  PERFORM set_config('probe.root',root,true);
  UPDATE torchling_governance.bot_device_binding
    SET instance_key='fixture-instance',orca_bot_key='fixture-'||bot_id
    WHERE id IN (first_id,peer_id) AND ends_at IS NULL;
  FOREACH k IN ARRAY ARRAY['initial','sibling','duplicate','next_root','wrong_instance','wrong_bot','host_revoke'] LOOP
    selection := gen_random_uuid();
    target := CASE WHEN k='sibling' THEN peer_id ELSE first_id END;
    INSERT INTO torchling_governance.directory_host_selection
      (id,org,space_id,user_id,bot_id,binding_id,binding_version,device_id,instance_digest,
       orca_bot_digest,root_ref,actions,verified_at,expires_at)
    SELECT selection,t.org,t.space_id,t.user_id,t.bot_id,t.id,t.binding_version,t.device_id,
      sha256(convert_to(CASE WHEN k='wrong_instance' THEN 'different' ELSE t.instance_key END,'UTF8')),
      sha256(convert_to(CASE WHEN k='wrong_bot' THEN 'different' ELSE t.orca_bot_key END,'UTF8')),
      CASE WHEN k IN ('next_root','host_revoke') THEN gen_random_uuid()::text ELSE root END,
      '["read","send_model","send_group"]',t.starts_at,clock_timestamp()+interval '1 hour'
    FROM torchling_governance.bot_device_binding t WHERE t.id=target;
    PERFORM set_config('probe.'||k,selection::text,true);
  END LOOP;
  BEGIN
    UPDATE torchling_governance.directory_host_selection SET root_ref='/invalid'
      WHERE id=current_setting('probe.initial')::uuid;
    RAISE EXCEPTION 'Path stored in host selection';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END;
$fixtures$;
SET LOCAL ROLE rakazo_app;
DO $lifecycle$
DECLARE
  org text := current_setting('probe.org');
  space text := current_setting('app.space_id');
  login text := current_setting('probe.login');
  bot text := current_setting('probe.bot');
  peer text := current_setting('probe.peer');
  first_id uuid := current_setting('probe.bot_binding')::uuid;
  peer_id uuid := current_setting('probe.peer_binding')::uuid;
  a text := current_setting('probe.a');
  root text := current_setting('probe.root');
  initial uuid := current_setting('probe.initial')::uuid;
  sibling uuid := current_setting('probe.sibling')::uuid;
  duplicate uuid := current_setting('probe.duplicate')::uuid;
  expires timestamptz := clock_timestamp()+interval '15 minutes';
  request_id uuid := gen_random_uuid();
  cancel_id uuid := gen_random_uuid();
  grant_id uuid;
  peer_grant uuid;
  x jsonb;
  item uuid;
BEGIN
  FOREACH item IN ARRAY ARRAY[current_setting('probe.wrong_instance')::uuid,
    current_setting('probe.wrong_bot')::uuid,sibling] LOOP
    x := torchling_governance.directory_change(org,space,login,first_id,1,'grant',
      gen_random_uuid(),item,0,'["read"]',expires);
    IF x->>'code' IS DISTINCT FROM 'UNVERIFIED_HOST' THEN RAISE EXCEPTION 'Wrong proof accepted'; END IF;
  END LOOP;
  x := torchling_governance.directory_change(org,space,login,first_id,1,'grant',
    gen_random_uuid(),initial,0,'["search"]',expires);
  IF x->>'code' IS DISTINCT FROM 'UNVERIFIED_HOST' THEN RAISE EXCEPTION 'Host scope expanded'; END IF;
  x := torchling_governance.directory_change(org,space,login,first_id,1,'grant',
    gen_random_uuid(),initial,0,'["read"]',expires+interval '1 day');
  IF x->>'code' IS DISTINCT FROM 'UNVERIFIED_HOST' THEN RAISE EXCEPTION 'Host lifetime expanded'; END IF;
  x := torchling_governance.directory_change(org,space,login,first_id,1,'grant',
    gen_random_uuid(),initial,0,'["read"]',clock_timestamp()-interval '1 minute');
  IF x->>'code' IS DISTINCT FROM 'UNVERIFIED_HOST' THEN RAISE EXCEPTION 'Expired grant accepted'; END IF;
  x := torchling_governance.directory_change(org,space,login,first_id,1,'grant',
    request_id,initial,0,'["read","send_model"]',expires);
  grant_id := (x->>'grantId')::uuid;
  IF grant_id IS NULL OR x->>'version' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'Grant failed'; END IF;
  x := torchling_governance.directory_change(org,space,login,first_id,1,'grant',
    request_id,initial,0,'["send_model","read"]',expires);
  IF x->>'replayed' IS DISTINCT FROM 'true' OR (x->>'grantId')::uuid IS DISTINCT FROM grant_id
    THEN RAISE EXCEPTION 'Equal set did not replay'; END IF;
  IF torchling_governance.directory_change(org,space,gen_random_uuid()::text,first_id,1,'grant',
      request_id,initial,0,'["read","send_model"]',expires) IS NOT NULL THEN
    RAISE EXCEPTION 'Lost session replayed a grant'; END IF;
  x := torchling_governance.directory_change(org,space,login,first_id,1,'grant',
    request_id,initial,0,'["send_group"]',expires);
  IF x->>'code' IS DISTINCT FROM 'REQUEST_CONFLICT' THEN RAISE EXCEPTION 'Changed replay accepted'; END IF;
  x := torchling_governance.directory_change(org,space,login,first_id,1,'grant',
    gen_random_uuid(),duplicate,0,'["read"]',expires);
  IF x->>'code' IS DISTINCT FROM 'VERSION_CONFLICT' THEN RAISE EXCEPTION 'Stale tab won'; END IF;
  x := torchling_governance.directory_change(org,space,login,first_id,1,'grant',
    gen_random_uuid(),duplicate,1,'["read"]',expires);
  IF x->>'code' IS DISTINCT FROM 'ALREADY_GRANTED' THEN RAISE EXCEPTION 'Two open grants'; END IF;
  x := torchling_governance.directory_change(org,space,login,peer_id,1,'grant',
    gen_random_uuid(),sibling,0,'["send_group"]',expires);
  peer_grant := (x->>'grantId')::uuid;
  IF peer_grant IS NULL OR peer_grant=grant_id
    OR NOT torchling_governance.directory_matches(org,space,login,bot,a,first_id,1,grant_id,1,root,'read')
    OR NOT torchling_governance.directory_matches(org,space,login,bot,a,first_id,1,grant_id,1,root,'send_model')
    OR torchling_governance.directory_matches(org,space,login,bot,a,first_id,1,grant_id,1,root,'send_group')
    OR torchling_governance.directory_matches(org,space,login,peer,a,peer_id,1,peer_grant,1,root,'read')
    OR torchling_governance.directory_matches(org,space,login,peer,a,peer_id,1,grant_id,1,root,'read')
    OR torchling_governance.directory_matches(org,space,login,bot,a,first_id,1,grant_id,2,root,'read')
    OR torchling_governance.directory_matches(org,space,login,bot,a,first_id,1,grant_id,1,gen_random_uuid()::text,'read')
    THEN RAISE EXCEPTION 'Action, version, root or Bot isolation failed'; END IF;
  x := torchling_governance.directory_change(org,space,login,peer_id,1,'revoke',cancel_id,grant_id,1,NULL,NULL);
  IF x->>'code' IS DISTINCT FROM 'NOT_FOUND' THEN RAISE EXCEPTION 'Cross-binding revoke'; END IF;
  x := torchling_governance.directory_change(org,space,login,first_id,1,'revoke',cancel_id,grant_id,2,NULL,NULL);
  IF x->>'code' IS DISTINCT FROM 'VERSION_CONFLICT' THEN RAISE EXCEPTION 'Wrong version revoked'; END IF;
  x := torchling_governance.directory_change(org,space,login,first_id,1,'revoke',cancel_id,grant_id,1,NULL,NULL);
  IF x->>'result' IS DISTINCT FROM 'revoked' THEN RAISE EXCEPTION 'Revoke failed'; END IF;
  x := torchling_governance.directory_change(org,space,login,first_id,1,'revoke',cancel_id,grant_id,1,NULL,NULL);
  IF x->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Revoke repeated'; END IF;
  x := torchling_governance.directory_change(org,space,login,first_id,1,'grant',
    request_id,initial,0,'["read","send_model"]',expires);
  IF x->>'replayed' IS DISTINCT FROM 'true'
    OR torchling_governance.directory_matches(org,space,login,bot,a,first_id,1,grant_id,1,root,'read')
    OR NOT torchling_governance.directory_matches(org,space,login,peer,a,peer_id,1,peer_grant,1,root,'send_group')
    THEN RAISE EXCEPTION 'Replay reopened revoked grant or removed peer'; END IF;
  x := torchling_governance.directory_change(org,space,login,first_id,1,'grant',
    gen_random_uuid(),duplicate,1,'["read"]',expires);
  IF x->>'code' IS DISTINCT FROM 'UNVERIFIED_HOST' THEN RAISE EXCEPTION 'Stale selection reused'; END IF;
  FOREACH item IN ARRAY ARRAY[current_setting('probe.next_root')::uuid,current_setting('probe.host_revoke')::uuid] LOOP
    x := torchling_governance.directory_change(org,space,login,first_id,1,'grant',
      gen_random_uuid(),item,0,'["read"]',expires);
    IF x->>'result' IS DISTINCT FROM 'granted' THEN RAISE EXCEPTION 'Independent root denied'; END IF;
  END LOOP;
END;
$lifecycle$;
RESET ROLE;
UPDATE torchling_governance.directory_host_selection SET revoked_at=clock_timestamp()
  WHERE id=current_setting('probe.host_revoke')::uuid;
SET LOCAL ROLE rakazo_app;
DO $close$
DECLARE
  org text := current_setting('probe.org');
  space text := current_setting('app.space_id');
  login text := current_setting('probe.login');
  bot text := current_setting('probe.bot');
  peer text := current_setting('probe.peer');
  first_id uuid := current_setting('probe.bot_binding')::uuid;
  peer_id uuid := current_setting('probe.peer_binding')::uuid;
  b text := current_setting('probe.b');
  swap uuid := gen_random_uuid();
  x jsonb;
BEGIN
  x := torchling_governance.device_change(org,space,login,bot,'prepare-replace',swap,1,b,NULL,false);
  IF jsonb_array_length(torchling_governance.directory_list(org,space,login,first_id,1)) IS DISTINCT FROM 1
    THEN RAISE EXCEPTION 'Host withdrawal or preview isolation failed'; END IF;
  x := torchling_governance.device_change(org,space,login,bot,'replace',swap,1,b,(x->>'confirmationId')::uuid,true);
  IF x->>'result' IS DISTINCT FROM 'replaced' OR torchling_governance.directory_list(org,space,login,first_id,1) IS NOT NULL
     OR torchling_governance.directory_list(org,space,login,(x->>'bindingId')::uuid,2) IS DISTINCT FROM '[]'::jsonb
     OR jsonb_array_length(torchling_governance.directory_list(org,space,login,peer_id,1)) IS DISTINCT FROM 1
    THEN RAISE EXCEPTION 'Grant moved or peer affected'; END IF;
  x := torchling_governance.device_change(org,space,login,peer,'unbind',gen_random_uuid(),1,NULL,NULL,false);
  IF x->>'result' IS DISTINCT FROM 'unbound' THEN RAISE EXCEPTION 'Peer unbind failed'; END IF;
END;
$close$;
RESET ROLE;
DO $audit$
BEGIN
  IF EXISTS (SELECT 1 FROM torchling_governance.directory_grant g
    WHERE g.binding_id IN (current_setting('probe.bot_binding')::uuid,current_setting('probe.peer_binding')::uuid)
      AND g.revoked_at IS NULL)
    OR (SELECT count(*) FROM torchling_governance.directory_grant_event e
        JOIN torchling_governance.directory_grant g ON e.grant_id=g.id
        WHERE g.binding_id IN (current_setting('probe.bot_binding')::uuid,current_setting('probe.peer_binding')::uuid)
          AND e.action='binding_ended')<>2
    THEN RAISE EXCEPTION 'Binding cascade or audit failed'; END IF;
END;
$audit$;
ROLLBACK;
