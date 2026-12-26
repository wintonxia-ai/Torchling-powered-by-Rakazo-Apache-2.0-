-- First, as the current W5 table owner. Grant only the composite FK columns.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '4s';
LOCK TABLE torchling_governance.a_w5_work_decisions IN ACCESS SHARE MODE;
DO $grant$
BEGIN
  IF current_user NOT IN ('tlowner','tl_stage_a_migrator') OR NOT EXISTS (
    SELECT FROM pg_class WHERE oid='torchling_governance.a_w5_work_decisions'::regclass
      AND relowner=current_user::regrole AND relrowsecurity AND relforcerowsecurity
  ) THEN RAISE insufficient_privilege; END IF;
  IF current_user <> 'tlowner' THEN
    GRANT REFERENCES (org_id,space_id,decision_id)
      ON torchling_governance.a_w5_work_decisions TO tlowner;
  END IF;
END $grant$;
COMMIT;
