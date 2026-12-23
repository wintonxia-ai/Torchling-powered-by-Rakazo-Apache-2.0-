-- PG15 online upgrade for existing 526/530 installations after scripts 20-26.
-- Standalone, no changes to the immutable plan, policies, or migration receipts.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog, torchling_governance, pg_temp;

DO $upgrade$
DECLARE
  pk text;
BEGIN
  IF current_user <> 'tlowner' OR NOT EXISTS (
    SELECT FROM torchling_install.migrations
    HAVING min(step)=378 AND max(step) IN (526,530) AND count(*)=max(step)-377
  ) THEN RAISE EXCEPTION 'Expected tlowner and a complete 526/530 installation'; END IF;

  LOCK TABLE a_position_version IN ACCESS EXCLUSIVE MODE;
  IF NOT EXISTS (SELECT FROM pg_class WHERE oid='a_position_version'::regclass
                 AND relrowsecurity AND relforcerowsecurity)
     OR EXISTS (SELECT FROM pg_constraint WHERE contype='f' AND confrelid='a_position_version'::regclass)
  THEN RAISE EXCEPTION 'Unexpected position version policies or dependencies'; END IF;

  SELECT pg_get_constraintdef(oid) INTO STRICT pk FROM pg_constraint
    WHERE conrelid='a_position_version'::regclass AND contype='p' AND conname='a_position_version_pkey';
  IF pk = 'PRIMARY KEY (org, space_id, bot_id, role_key, revision)' THEN
    ALTER TABLE a_position_version DROP CONSTRAINT a_position_version_pkey,
      ADD CONSTRAINT a_position_version_pkey PRIMARY KEY (org, space_id, bot_id, subject_id, role_key, revision);
  ELSIF pk <> 'PRIMARY KEY (org, space_id, bot_id, subject_id, role_key, revision)' THEN
    RAISE EXCEPTION 'Unexpected position version key';
  END IF;
END $upgrade$;

-- A source and its mentioned participant keep their existing composite identity.
-- Renewing created_at fences late writers and starts a new one-minute delivery window.
ALTER TABLE torchling_discussion.replies ADD COLUMN IF NOT EXISTS failure_code text
  CHECK (failure_code IN ('verify','model','generate','seal','persist'));
GRANT UPDATE (created_at, failure_code) ON torchling_discussion.replies TO rakazo_app;
COMMIT;
