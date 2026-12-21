-- Run as an authorized schema grantor only after checking the owner inventory.
BEGIN;
DO $usage$
BEGIN
  IF (SELECT count(*) FROM pg_class c JOIN pg_roles r ON r.oid=c.relowner
      WHERE c.oid IN ('torchling_governance.a_work_delegations'::regclass,
                      'torchling_governance.a_work_delegation_attempts'::regclass)
      AND c.relrowsecurity AND c.relforcerowsecurity AND r.rolname='tl_stage_a_migrator'
      AND NOT r.rolsuper AND NOT r.rolbypassrls
      AND NOT has_schema_privilege(r.oid,'torchling_governance','CREATE')) <> 2
    THEN RAISE EXCEPTION 'Check delegation ownership, RLS, and final migrator privileges'; END IF;
  IF NOT has_schema_privilege('tl_stage_a_migrator','torchling_governance','USAGE') THEN
    GRANT USAGE ON SCHEMA torchling_governance TO tl_stage_a_migrator;
  END IF;
  IF NOT has_schema_privilege('tl_stage_a_migrator','torchling_governance','USAGE')
    THEN RAISE EXCEPTION 'Grant not effective'; END IF;
END
$usage$;
COMMIT;
