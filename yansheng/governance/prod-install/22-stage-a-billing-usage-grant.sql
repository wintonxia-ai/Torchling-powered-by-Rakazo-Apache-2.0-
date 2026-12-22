-- PG15 online repair. Run directly as tlowner after the 526/530 installation.
-- No changes to object grants, policies, memberships or migration records.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL search_path = pg_catalog, pg_temp;

DO $repair$
DECLARE
  role_info record;
  ledger_before jsonb;
  forced_before oid[];
  app_usage boolean;
BEGIN
  IF current_user <> 'tlowner' OR session_user <> current_user OR pg_is_in_recovery()
     OR current_setting('server_version_num')::int / 10000 <> 15
     OR current_setting('lock_timeout')::interval <> interval '4 seconds'
     OR NOT EXISTS (SELECT FROM pg_namespace WHERE nspname = 'torchling_governance'
                    AND nspowner = 'tlowner'::regrole) THEN
    RAISE EXCEPTION 'Requires a direct governance owner session on the PG15 primary';
  END IF;

  SELECT jsonb_agg(m ORDER BY step) INTO ledger_before FROM torchling_install.migrations m;
  IF NOT EXISTS (SELECT FROM torchling_install.migrations
                 HAVING min(step) = 378 AND max(step) IN (526,530) AND count(*) = max(step)-377) THEN
    RAISE EXCEPTION 'Unexpected installation ledger';
  END IF;
  SELECT array_agg(oid ORDER BY oid) INTO forced_before FROM pg_class
    WHERE relnamespace = 'torchling_governance'::regnamespace AND relkind IN ('r','p');
  IF forced_before IS NULL OR EXISTS (SELECT FROM pg_class WHERE oid = ANY(forced_before)
      AND NOT (relrowsecurity AND relforcerowsecurity)) THEN
    RAISE EXCEPTION 'All governance tables must enforce row level security';
  END IF;

  app_usage := has_schema_privilege('rakazo_app','torchling_governance','USAGE');
  IF NOT has_table_privilege('rakazo_stage_a_billing','torchling_governance.a_cost_hold','SELECT')
     OR NOT has_table_privilege('rakazo_stage_a_billing','torchling_governance.a_cost_hold','INSERT')
     OR NOT EXISTS (SELECT FROM pg_policy WHERE polrelid = 'torchling_governance.a_cost_hold'::regclass
                    AND polname = 'billing_scope' AND 'rakazo_stage_a_billing'::regrole = ANY(polroles)) THEN
    RAISE EXCEPTION 'Missing prerequisite billing grants or policy';
  END IF;

  -- Audit direct table ACLs. A naming pattern or inherited/public access is never
  -- sufficient for a grant. W5/outbox group roles have their own migration path.
  FOR role_info IN
    SELECT r.rolname, r.rolcanlogin, r.rolsuper, r.rolbypassrls,
           pg_has_role('rakazo_app',r.oid,'MEMBER') app_member,
           has_schema_privilege(r.oid,'torchling_governance','USAGE') has_usage,
           has_schema_privilege(r.oid,'torchling_governance','CREATE') can_create,
           (SELECT count(*) FROM pg_class c WHERE c.oid = ANY(forced_before)
            AND EXISTS (SELECT FROM aclexplode(c.relacl) a WHERE a.grantee = r.oid
                        AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE'))) tables
      FROM pg_roles r
      WHERE r.rolname ~ '^rakazo_stage_a_' OR r.rolname IN ('tl_runtime_binding','tl_stage_a_migrator')
      ORDER BY r.rolname
  LOOP
    RAISE NOTICE 'role=% direct_tables=% usage=% create=% bypassrls=%',
      role_info.rolname, role_info.tables, role_info.has_usage, role_info.can_create, role_info.rolbypassrls;
    IF role_info.rolname NOT IN ('rakazo_stage_a_billing','rakazo_stage_a_evolution','tl_runtime_binding')
       OR role_info.tables = 0 THEN CONTINUE; END IF;
    IF role_info.rolsuper OR role_info.rolbypassrls OR role_info.can_create
       OR role_info.app_member OR NOT role_info.rolcanlogin THEN
      RAISE EXCEPTION 'Unsafe independent Stage-A role: %', role_info.rolname;
    END IF;
    IF NOT role_info.has_usage THEN
      IF role_info.rolname = 'rakazo_stage_a_billing' THEN
        GRANT USAGE ON SCHEMA torchling_governance TO rakazo_stage_a_billing;
      ELSE
        EXECUTE format('GRANT USAGE ON SCHEMA torchling_governance TO %I', role_info.rolname);
      END IF;
      RAISE NOTICE 'Added schema USAGE to %', role_info.rolname;
    END IF;
    IF NOT has_schema_privilege(role_info.rolname,'torchling_governance','USAGE')
       OR has_schema_privilege(role_info.rolname,'torchling_governance','CREATE') THEN
      RAISE EXCEPTION 'Unexpected schema privileges: %', role_info.rolname;
    END IF;
  END LOOP;

  IF NOT has_schema_privilege('rakazo_stage_a_billing','torchling_governance','USAGE')
     OR has_schema_privilege('rakazo_app','torchling_governance','USAGE') IS DISTINCT FROM app_usage
     OR ledger_before IS DISTINCT FROM (SELECT jsonb_agg(m ORDER BY step) FROM torchling_install.migrations m)
     OR forced_before IS DISTINCT FROM (SELECT array_agg(oid ORDER BY oid) FROM pg_class
        WHERE relnamespace = 'torchling_governance'::regnamespace AND relkind IN ('r','p')
          AND relrowsecurity AND relforcerowsecurity) THEN
    RAISE EXCEPTION 'Unexpected billing, application, ledger or RLS state';
  END IF;
  RAISE NOTICE 'Verified % forced governance tables and % unchanged migration records',
    cardinality(forced_before), jsonb_array_length(ledger_before);
END
$repair$;
COMMIT;
