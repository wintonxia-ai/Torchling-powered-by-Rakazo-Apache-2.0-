-- Only in a disposable fixture database via a direct rakazo_app login.
-- All fixture ids are psql variables, detailed in project-rls-contract.md.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';
SET LOCAL app.rls_bypass='off';
SET LOCAL app.user_id=:'admin';
SET LOCAL app.space_id=:'home';
SET LOCAL probe.database=:'isolated_db';
SET LOCAL probe.org=:'org';
SET LOCAL probe.project=:'project';
SET LOCAL probe.control=:'control';
SET LOCAL probe.lead=:'lead';
SET LOCAL probe.lead_home=:'lead_home';
SET LOCAL probe.peer=:'peer';
SET LOCAL probe.other_org=:'other_org';
SET LOCAL probe.other_user=:'other_user';
SET LOCAL probe.other_home=:'other_home';

DO $probe$
DECLARE
  tenant text := current_setting('probe.org');
  project text := current_setting('probe.project');
  control text := current_setting('probe.control');
  admin_uid text := current_setting('app.user_id');
  home text := current_setting('app.space_id');
  lead_uid text := current_setting('probe.lead');
  peer text := current_setting('probe.peer');
  other_org text := current_setting('probe.other_org');
  other_uid text := current_setting('probe.other_user');
  g torchling_governance.project_admin_grant%ROWTYPE;
  replacement torchling_governance.project_admin_grant%ROWTYPE;
  snapshot jsonb;
  previous_revision integer;
  fixture_ids uuid[];
  test_user text;
  test_space text;
BEGIN
  IF current_database()<>current_setting('probe.database') OR session_user<>'rakazo_app'
     OR current_user<>session_user OR EXISTS (SELECT FROM pg_roles WHERE rolname=current_user
        AND (rolsuper OR rolbypassrls))
     OR NOT row_security_active('torchling_governance.project_admin_grant'::regclass)
     OR NOT row_security_active('torchling_governance.project_admin_grant_request'::regclass) THEN
    RAISE EXCEPTION 'T47 requires an isolated database and direct RLS-constrained app login';
  END IF;
  IF tenant=other_org OR project=control OR home IN (project,control)
     OR lead_uid=peer OR admin_uid IN (lead_uid,peer) OR other_uid=admin_uid
     OR NOT EXISTS (SELECT FROM torchling_governance.visible_workspaces(tenant,admin_uid) v
                      WHERE v.id=home AND v.kind IN ('private','shared'))
     OR coalesce(torchling_governance.t47_role(tenant),'') NOT IN ('admin','owner')
     OR NOT torchling_governance.lock_project_admin_project(tenant,project,admin_uid)
     OR NOT torchling_governance.lock_project_admin_project(tenant,control,admin_uid)
     OR EXISTS (SELECT FROM torchling_governance.project_admin_grant
        WHERE org_id=tenant AND project_id IN (project,control)
          AND user_id IN (lead_uid,peer) AND revoked_at IS NULL) THEN
    RAISE EXCEPTION 'T47 needs two approved projects, a non-project admin home and unused fixture relationships';
  END IF;

  SELECT coalesce(max(revision),0) INTO previous_revision
    FROM torchling_governance.project_admin_grant
    WHERE org_id=tenant AND project_id=project AND user_id=lead_uid;
  BEGIN
    INSERT INTO torchling_governance.project_admin_grant
      (org_id,project_id,user_id,granted_by_user_id,request_id,command_hash)
      VALUES (tenant,project,lead_uid,peer,gen_random_uuid(),'probe');
    RAISE EXCEPTION 'T47 accepted another grant actor';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  INSERT INTO torchling_governance.project_admin_grant
    (org_id,project_id,user_id,granted_by_user_id,request_id,command_hash)
    VALUES (tenant,project,lead_uid,admin_uid,gen_random_uuid(),'probe')
    RETURNING * INTO STRICT g;
  IF g.revision<>previous_revision+1 THEN RAISE EXCEPTION 'T47 lost historical revisions'; END IF;
  WITH added AS (
    INSERT INTO torchling_governance.project_admin_grant
      (org_id,project_id,user_id,granted_by_user_id,request_id,command_hash)
      VALUES (tenant,project,peer,admin_uid,gen_random_uuid(),'probe'),
             (tenant,control,peer,admin_uid,gen_random_uuid(),'probe') RETURNING id
  ) SELECT array_agg(id) || g.id INTO fixture_ids FROM added;

  snapshot := jsonb_build_object('ok',true,'changed',true,'replayed',false,'grant',
    jsonb_build_object('id',g.id,'projectId',project,'memberId',lead_uid,'revision',g.revision,
      'memberName',NULL,'grantedBy',admin_uid,'grantedByName',NULL,'grantedAt',g.granted_at,
      'requestId',g.request_id,'revokedBy',NULL,'revokedByName',NULL,'revokedAt',NULL,
      'revokeRequestId',NULL,'active',true));
  INSERT INTO torchling_governance.project_admin_grant_request
    (org_id,request_id,action,command_hash,grant_id,response)
    VALUES (tenant,g.request_id,'grant',g.command_hash,g.id,snapshot);
  BEGIN
    INSERT INTO torchling_governance.project_admin_grant_request
      (org_id,request_id,action,command_hash,grant_id,response)
      VALUES (tenant,gen_random_uuid(),'grant',g.command_hash,g.id,snapshot);
    RAISE EXCEPTION 'T47 accepted a forged changed receipt';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  FOR test_user,test_space IN SELECT * FROM (VALUES
    ('',home),(admin_uid,''),(admin_uid,current_setting('probe.lead_home')),
    (other_uid,current_setting('probe.other_home'))
  ) AS cases(uid,space_id) LOOP
    PERFORM set_config('app.user_id',test_user,true),set_config('app.space_id',test_space,true);
    IF torchling_governance.t47_role(tenant) IS NOT NULL
       OR EXISTS (SELECT FROM torchling_governance.project_admin_grant WHERE id=ANY(fixture_ids))
       OR EXISTS (SELECT FROM torchling_governance.project_admin_grant_request WHERE grant_id=g.id) THEN
      RAISE EXCEPTION 'T47 tenant or session leak';
    END IF;
  END LOOP;
  IF coalesce(torchling_governance.t47_role(other_org),'') NOT IN ('owner','admin') THEN
    RAISE EXCEPTION 'T47 needs an independent second enterprise admin';
  END IF;
  BEGIN
    INSERT INTO torchling_governance.project_admin_grant
      (org_id,project_id,user_id,granted_by_user_id,request_id,command_hash)
      VALUES (tenant,control,lead_uid,admin_uid,gen_random_uuid(),'probe');
    RAISE EXCEPTION 'T47 administrator could insert into a foreign enterprise';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO torchling_governance.project_admin_grant_request
      (org_id,request_id,action,command_hash,grant_id,response)
      VALUES (other_org,g.request_id,'grant',g.command_hash,g.id,snapshot);
    RAISE EXCEPTION 'T47 linked a foreign grant to a receipt';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  PERFORM set_config('app.user_id',lead_uid,true),
          set_config('app.space_id',current_setting('probe.lead_home'),true);
  IF torchling_governance.t47_role(tenant) IS DISTINCT FROM 'member'
     OR (SELECT count(*) FROM torchling_governance.project_admin_grant WHERE id=ANY(fixture_ids))<>2
     OR EXISTS (SELECT FROM torchling_governance.project_admin_grant WHERE id=ANY(fixture_ids)
                  AND project_id<>project)
     OR EXISTS (SELECT FROM torchling_governance.project_admin_grant WHERE revoked_at IS NOT NULL)
     OR EXISTS (SELECT FROM torchling_governance.project_admin_grant_request) THEN
    RAISE EXCEPTION 'T47 lead roster, history or receipt isolation failed';
  END IF;
  PERFORM 1 FROM torchling_governance.project_admin_grant WHERE id=g.id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'T47 activeGrant FOR SHARE hidden'; END IF;
  BEGIN
    INSERT INTO torchling_governance.project_admin_grant_request
      (org_id,request_id,action,command_hash,grant_id,response)
      VALUES (tenant,gen_random_uuid(),'grant','probe',g.id,snapshot || '{"changed":false}'::jsonb);
    RAISE EXCEPTION 'T47 lead created a no-op receipt';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO torchling_governance.project_admin_grant
      (org_id,project_id,user_id,granted_by_user_id,request_id,command_hash)
      VALUES (tenant,control,lead_uid,lead_uid,gen_random_uuid(),'probe');
    RAISE EXCEPTION 'T47 lead self-granted another project';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE torchling_governance.project_admin_grant SET revoked_by_user_id=lead_uid,
      revoked_at=clock_timestamp(),revision=revision+1,revoke_request_id=gen_random_uuid(),
      revoke_command_hash='probe' WHERE id=g.id;
    IF FOUND THEN RAISE EXCEPTION 'T47 self-revocation used the lock policy to write'; END IF;
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  PERFORM set_config('app.user_id',admin_uid,true),set_config('app.space_id',home,true);
  BEGIN
    UPDATE torchling_governance.project_admin_grant SET revoked_by_user_id=admin_uid,
      revoked_at=clock_timestamp(),revision=revision+2,revoke_request_id=gen_random_uuid(),
      revoke_command_hash='probe' WHERE id=g.id;
    RAISE EXCEPTION 'T47 accepted a skipped revision';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE torchling_governance.project_admin_grant SET revoked_by_user_id=peer,
      revoked_at=clock_timestamp(),revision=revision+1,revoke_request_id=gen_random_uuid(),
      revoke_command_hash='probe' WHERE id=g.id;
    RAISE EXCEPTION 'T47 accepted a forged revocation actor';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE torchling_governance.project_admin_grant SET revoked_by_user_id=admin_uid,
    revoked_at=clock_timestamp(),revision=revision+1,revoke_request_id=gen_random_uuid(),
    revoke_command_hash='probe' WHERE id=g.id AND revision=g.revision AND revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'T47 admin could not revoke'; END IF;
  UPDATE torchling_governance.project_admin_grant SET revoke_command_hash='replacement' WHERE id=g.id;
  IF FOUND THEN RAISE EXCEPTION 'T47 closed grant was still writable'; END IF;
  PERFORM set_config('app.user_id',lead_uid,true),
          set_config('app.space_id',current_setting('probe.lead_home'),true);
  IF EXISTS (SELECT FROM torchling_governance.project_admin_grant WHERE id=ANY(fixture_ids))
     OR EXISTS (SELECT FROM torchling_governance.project_admin_grant_request) THEN
    RAISE EXCEPTION 'T47 revoked lead retained roster or receipts';
  END IF;
  PERFORM set_config('app.user_id',admin_uid,true),set_config('app.space_id',home,true);
  INSERT INTO torchling_governance.project_admin_grant
    (org_id,project_id,user_id,granted_by_user_id,request_id,command_hash)
    VALUES (tenant,project,lead_uid,admin_uid,gen_random_uuid(),'probe')
    RETURNING * INTO STRICT replacement;
  IF replacement.revision<>g.revision+2 OR NOT EXISTS (
      SELECT FROM torchling_governance.project_admin_grant_request
        WHERE grant_id=g.id AND org_id=tenant AND request_id=g.request_id AND response=snapshot)
     OR NOT EXISTS (SELECT FROM torchling_governance.project_admin_grant
                    WHERE id=g.id AND revoked_at IS NOT NULL AND revision=g.revision+1) THEN
    RAISE EXCEPTION 'T47 stale revision or overwritten history';
  END IF;
END;
$probe$;
ROLLBACK;
