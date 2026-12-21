-- After torchling-project-rls.sql and torchling-governance-access.sql (R2).
-- Install as the T47 migration owner, including after any T47 policy replay.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=pg_catalog,pg_temp;
LOCK TABLE torchling_governance.project_admin_grant IN ACCESS EXCLUSIVE MODE;

DO $preflight$
DECLARE
  ledger regclass := 'torchling_governance.project_admin_grant'::regclass;
  receipts regclass := 'torchling_governance.project_admin_grant_request'::regclass;
  reader oid := 'torchling_workspace_reader'::regrole;
  app oid := 'rakazo_app'::regrole;
BEGIN
  -- R2 checks the reader's column and row-lock privileges as well as inherited
  -- grants to every application login. R1 alone cannot lock a binding.
  IF to_regprocedure('torchling_governance.check_governance_access()') IS NULL THEN
    RAISE EXCEPTION 'Install governance access R2 before the T47 principal bridge';
  END IF;
  PERFORM torchling_governance.check_workspace_reader();
  IF NOT pg_has_role(current_user,reader,'USAGE')
    OR EXISTS (SELECT FROM pg_class WHERE oid IN (ledger,receipts)
      AND (relowner<>current_user::regrole OR NOT relrowsecurity OR relforcerowsecurity
        OR pg_has_role(app,relowner,'MEMBER') OR has_table_privilege(app,oid,'TRIGGER,UPDATE,DELETE,TRUNCATE')))
    OR NOT EXISTS (SELECT FROM pg_policy WHERE polrelid=ledger AND polname='t47_grant'
      AND polcmd='a' AND polroles=ARRAY[app] AND polpermissive)
    OR EXISTS (SELECT FROM pg_policy WHERE polrelid=ledger AND polcmd IN ('a','*') AND polname<>'t47_grant')
    OR EXISTS (SELECT FROM pg_roles WHERE oid=app AND (rolsuper OR rolbypassrls OR rolcreaterole))
    OR EXISTS (SELECT FROM pg_proc WHERE oid=to_regprocedure('torchling_governance.t47_bind_principal()')
      AND proowner<>reader)
    OR EXISTS (SELECT FROM (VALUES ('assign_project_admin_revision'),('require_canonical_project'),
      ('t47_close_once'),('project_leader_group_access')) AS required(name)
      WHERE NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid=ledger AND tgname=required.name
        AND NOT tgisinternal AND tgenabled IN ('O','A'))) THEN
    RAISE EXCEPTION 'Require the existing T47 owner, RLS, hooks and restricted application role';
  END IF;
END
$preflight$;

-- Only a new ledger row can invoke this projection. There is no callable
-- principal lookup for the application. Missing registration is not a veto.
CREATE OR REPLACE FUNCTION torchling_governance.t47_bind_principal()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF TG_RELID<>'torchling_governance.project_admin_grant'::regclass
    OR NEW.principal_id IS NOT NULL
    OR NEW.granted_by_user_id IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')
    OR coalesce(torchling_governance.t47_role(NEW.org_id),'') NOT IN ('owner','admin') THEN
    RAISE insufficient_privilege;
  END IF;
  SELECT p.principal_id INTO NEW.principal_id
    FROM torchling_governance.rakazo_organization_binding b
    JOIN torchling_governance.principals p ON p.organization_id=b.organization_id
    JOIN public.member m ON m."organizationId"=b.platform_organization_id AND m."userId"=p.platform_account_id
    JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
    WHERE b.platform_organization_id=NEW.org_id AND p.platform_account_id=NEW.user_id
      AND m.role IN ('member','owner','admin') AND p.platform='rakazo' AND p.kind='human' AND p.status='active'
    FOR SHARE OF b,p,m,u;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION torchling_governance.t47_bind_principal() FROM PUBLIC,rakazo_app;
GRANT EXECUTE ON FUNCTION torchling_governance.t47_role(text) TO torchling_workspace_reader;
GRANT CREATE ON SCHEMA torchling_governance TO torchling_workspace_reader;
ALTER FUNCTION torchling_governance.t47_bind_principal() OWNER TO torchling_workspace_reader;
REVOKE CREATE ON SCHEMA torchling_governance FROM torchling_workspace_reader;

CREATE OR REPLACE TRIGGER t47_bind_principal BEFORE INSERT ON torchling_governance.project_admin_grant
  FOR EACH ROW WHEN (pg_catalog.row_security_active('torchling_governance.project_admin_grant'::regclass))
  EXECUTE FUNCTION torchling_governance.t47_bind_principal();

-- Preserve the invoker checks. The bridge is supplied exclusively by the
-- trigger above, so this policy no longer needs to read principals as the app.
ALTER POLICY t47_grant ON torchling_governance.project_admin_grant
  WITH CHECK (torchling_governance.t47_role(org_id) IN ('owner','admin')
    AND granted_by_user_id=nullif(current_setting('app.user_id',true),'')
    AND revoked_at IS NULL AND revoked_by_user_id IS NULL AND revoke_request_id IS NULL
    AND revoke_command_hash IS NULL AND btrim(command_hash)<>'' AND command_hash NOT LIKE 'legacy:%'
    AND torchling_governance.lock_project_admin_project(org_id,project_id,granted_by_user_id)
    AND EXISTS (SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId"
      WHERE m."organizationId"=project_admin_grant.org_id AND m."userId"=project_admin_grant.user_id
        AND m.role IN ('member','owner','admin') AND u."deactivatedAt" IS NULL));

DO $verify$
BEGIN
  IF EXISTS (SELECT FROM pg_proc p WHERE p.oid='torchling_governance.t47_bind_principal()'::regprocedure
    AND (p.proowner<>'torchling_workspace_reader'::regrole OR NOT p.prosecdef
      OR p.proconfig<>ARRAY['search_path=pg_catalog, pg_temp']
      OR EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
        WHERE acl.grantee<>p.proowner))) THEN
    RAISE EXCEPTION 'Unexpected T47 principal trigger owner or privileges';
  END IF;
  PERFORM torchling_governance.check_workspace_reader();
END
$verify$;
COMMIT;
