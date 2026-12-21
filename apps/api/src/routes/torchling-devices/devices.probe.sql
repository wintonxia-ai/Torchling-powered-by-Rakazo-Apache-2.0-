-- For a fresh isolated fixture only. Run as rakazo_app, with app.space_id,
-- app.user_id and probe.org / probe.login / probe.bot / probe.peer / probe.a /
-- probe.b set on this connection. Two owned Bots, two paired computers.
-- No lasting rows, no external services, no changes to native device records.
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
  b text := current_setting('probe.b');
  bind_request uuid := gen_random_uuid();
  swap_request uuid := gen_random_uuid();
  tab_request uuid := gen_random_uuid();
  clear_request uuid := gen_random_uuid();
  first_id uuid;
  peer_id uuid;
  next_id uuid;
  confirmation uuid;
  other_tab uuid;
  x jsonb;
BEGIN
  IF current_user<>'rakazo_app' OR a=b OR bot=peer THEN
    RAISE EXCEPTION 'Use isolated app role and distinct fixtures';
  END IF;
  IF has_table_privilege(current_user,'torchling_governance.bot_device_binding','INSERT,UPDATE,DELETE')
     OR has_table_privilege(current_user,'torchling_governance.device_binding_events','SELECT,INSERT,UPDATE,DELETE')
     OR has_function_privilege(current_user,'torchling_governance.device_computers(text)','EXECUTE')
    THEN RAISE EXCEPTION 'Excess app privileges'; END IF;
  x := torchling_governance.device_list(org,space,login);
  IF x IS NULL OR x::text LIKE '%session_digest%' OR x::text LIKE '%proof_ref%' THEN
    RAISE EXCEPTION 'Missing list or exposed proof'; END IF;
  IF torchling_governance.device_list(org,space,gen_random_uuid()::text) IS NOT NULL OR
     torchling_governance.device_list(org,gen_random_uuid()::text,login) IS NOT NULL THEN
    RAISE EXCEPTION 'Accepted unrelated session or space'; END IF;
  x := torchling_governance.device_change(org,space,login,bot,'bind',gen_random_uuid(),0,
                                         gen_random_uuid()::text,NULL,false);
  IF x->>'code' IS DISTINCT FROM 'NOT_FOUND' THEN RAISE EXCEPTION 'Unknown device accepted'; END IF;
  x := torchling_governance.device_change(org,space,login,bot,'bind',bind_request,0,a,NULL,false);
  first_id := (x->>'bindingId')::uuid;
  IF first_id IS NULL OR x->>'version' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'Bind failed'; END IF;
  x := torchling_governance.device_change(org,space,login,peer,'bind',gen_random_uuid(),0,a,NULL,false);
  peer_id := (x->>'bindingId')::uuid;
  IF peer_id IS NULL OR peer_id=first_id OR EXISTS (
    SELECT 1 FROM torchling_governance.device_current_binding(org,space,login,peer,a,first_id,1))
    THEN RAISE EXCEPTION 'Same-device Bot isolation failed'; END IF;

  x := torchling_governance.device_change(org,space,login,bot,'bind',gen_random_uuid(),1,b,NULL,false);
  IF x->>'code' IS DISTINCT FROM 'ALREADY_BOUND' THEN RAISE EXCEPTION 'Second bind accepted'; END IF;
  x := torchling_governance.device_change(org,space,login,bot,'bind',bind_request,0,b,NULL,false);
  IF x->>'code' IS DISTINCT FROM 'REQUEST_CONFLICT' THEN RAISE EXCEPTION 'Request reused'; END IF;
  x := torchling_governance.device_change(org,space,login,bot,'prepare-replace',swap_request,1,b,NULL,false);
  confirmation := (x->>'confirmationId')::uuid;
  x := torchling_governance.device_change(org,space,login,bot,'prepare-replace',swap_request,1,b,NULL,false);
  IF confirmation IS NULL OR (x->>'confirmationId')::uuid IS DISTINCT FROM confirmation
     OR x->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Unstable preview'; END IF;
  x := torchling_governance.device_change(org,space,login,bot,'prepare-replace',tab_request,1,b,NULL,false);
  other_tab := (x->>'confirmationId')::uuid;
  x := torchling_governance.device_change(org,space,login,bot,'replace',swap_request,1,b,other_tab,true);
  IF x->>'code' IS DISTINCT FROM 'CONFIRMATION_INVALID' THEN RAISE EXCEPTION 'Cross-confirmation'; END IF;
  x := torchling_governance.device_change(org,space,login,bot,'replace',swap_request,1,b,confirmation,false);
  IF x->>'code' IS DISTINCT FROM 'INVALID_INPUT' THEN RAISE EXCEPTION 'Confirmation omitted'; END IF;
  IF NOT EXISTS (SELECT 1 FROM torchling_governance.device_current_binding(org,space,login,bot,a,first_id,1)
                  WHERE instance_key IS NULL AND orca_bot_key IS NULL)
     OR EXISTS (SELECT 1 FROM torchling_governance.device_current_binding(org,space,login,bot,b,first_id,1))
     OR EXISTS (SELECT 1 FROM torchling_governance.device_current_binding(org,space,login,bot,a,first_id,2))
    THEN RAISE EXCEPTION 'Preview changed current device, version or runtime'; END IF;

  x := torchling_governance.device_change(org,space,login,bot,'replace',swap_request,1,b,confirmation,true);
  next_id := (x->>'bindingId')::uuid;
  IF next_id IS NULL OR first_id=next_id OR x->>'version' IS DISTINCT FROM '2'
     OR EXISTS (SELECT 1 FROM torchling_governance.device_current_binding(org,space,login,bot,a,first_id,1))
     OR NOT EXISTS (SELECT 1 FROM torchling_governance.device_current_binding(org,space,login,bot,b,next_id,2))
     OR NOT EXISTS (SELECT 1 FROM torchling_governance.device_current_binding(org,space,login,peer,a,peer_id,1))
    THEN RAISE EXCEPTION 'Replacement invalidation or same-device isolation failed'; END IF;
  x := torchling_governance.device_change(org,space,login,bot,'replace',tab_request,1,b,other_tab,true);
  IF x->>'code' IS DISTINCT FROM 'VERSION_CONFLICT' THEN RAISE EXCEPTION 'Stale tab overwrote state'; END IF;
  x := torchling_governance.device_change(org,space,login,bot,'replace',swap_request,1,b,confirmation,true);
  IF (x->>'bindingId')::uuid IS DISTINCT FROM next_id OR x->>'replayed' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'Replacement replayed as new'; END IF;
  x := torchling_governance.device_change(org,space,login,bot,'unbind',clear_request,2,NULL,NULL,false);
  IF x->>'version' IS DISTINCT FROM '3' OR x->>'result' IS DISTINCT FROM 'unbound'
     OR EXISTS (SELECT 1 FROM torchling_governance.device_current_binding(org,space,login,bot,b,next_id,2))
    THEN RAISE EXCEPTION 'Unbind failed'; END IF;
  x := torchling_governance.device_change(org,space,login,bot,'unbind',clear_request,2,NULL,NULL,false);
  IF x->>'replayed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Release repeated'; END IF;
  x := torchling_governance.device_change(org,space,login,bot,'bind',bind_request,0,a,NULL,false);
  IF x->>'replayed' IS DISTINCT FROM 'true' OR (x->>'bindingId')::uuid IS DISTINCT FROM first_id
    THEN RAISE EXCEPTION 'Late retry changed history'; END IF;
  x := torchling_governance.device_change(org,space,login,bot,'bind',gen_random_uuid(),0,a,NULL,false);
  IF x->>'code' IS DISTINCT FROM 'VERSION_CONFLICT' THEN RAISE EXCEPTION 'Version reset after release'; END IF;
  x := torchling_governance.device_change(org,space,login,bot,'bind',gen_random_uuid(),3,a,NULL,false);
  IF x->>'version' IS DISTINCT FROM '4' OR (x->>'bindingId')::uuid=first_id
     OR EXISTS (SELECT 1 FROM torchling_governance.device_current_binding(org,space,login,bot,a,first_id,1))
    THEN RAISE EXCEPTION 'Rebinding to same computer revived an old ticket'; END IF;
END;
$probe$;
ROLLBACK;
