-- Online after steps 527 and 528. Preserve prior rows, digests and ledgers.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '120s';
DO $upgrade$
DECLARE
  rel constant regclass := 'torchling_governance.a_bot_harness_profiles'::regclass;
  existing text;
BEGIN
  IF current_setting('server_version_num')::int / 10000 <> 15
    OR session_user <> 'tlowner' OR current_user <> 'tlowner'
    OR NOT pg_try_advisory_xact_lock(195326,681) THEN
    RAISE EXCEPTION 'Requires PG15, tlowner and an idle installation';
  END IF;
  LOCK TABLE torchling_governance.a_bot_harness_profiles IN SHARE UPDATE EXCLUSIVE MODE;
  IF NOT (has_column_privilege('tl_runtime_binding','torchling_governance.harness_requests','result','UPDATE')
    AND has_column_privilege('tl_runtime_binding','torchling_governance.bot_device_binding','ends_at','UPDATE')
    AND has_column_privilege('tl_runtime_binding','public.user_devices','tokenHash','INSERT')
    AND NOT has_column_privilege('tl_runtime_binding','public.user_devices','tokenHash','SELECT,UPDATE')
    AND NOT has_column_privilege('tl_runtime_binding','public.session','token','SELECT')
    AND NOT has_any_column_privilege('tl_runtime_binding','torchling_governance.a_local_event','SELECT,INSERT,UPDATE')
    AND (SELECT count(*)=15 FROM pg_policy WHERE polroles=ARRAY['tl_runtime_binding'::regrole::oid] AND left(polname,3)='rb_')
    AND has_table_privilege('rakazo_app','torchling_governance.a_bot_harness_profiles','SELECT')
    AND NOT has_any_column_privilege('rakazo_app','torchling_governance.a_bot_harness_profiles','INSERT,UPDATE')
    AND has_table_privilege('tl_runtime_binding','torchling_governance.a_bot_harness_profiles','SELECT')
    AND has_table_privilege('tl_runtime_binding','torchling_governance.a_bot_harness_profiles','INSERT')
    AND NOT has_any_column_privilege('tl_runtime_binding','torchling_governance.a_bot_harness_profiles','UPDATE')
    AND NOT has_table_privilege('tl_runtime_binding','torchling_governance.a_bot_harness_profiles','DELETE,TRUNCATE')
    AND NOT has_table_privilege('rakazo_app','torchling_governance.a_bot_harness_profiles','DELETE,TRUNCATE')) THEN
    RAISE EXCEPTION 'Check step 527 runtime grants';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
    WHERE t.oid=rel AND t.relowner=current_user::regrole AND t.relrowsecurity AND t.relforcerowsecurity
    AND c.conname='a_bot_harness_profiles_agent_id_check' AND c.contype='c' AND c.convalidated
    AND pg_get_expr(c.conbin,c.conrelid)=$expr$(agent_id = ANY (ARRAY['codex'::text, 'cursor'::text, 'dsh'::text, 'xiaomi'::text]))$expr$) THEN
    RAISE EXCEPTION 'Check step 528, owner and forced RLS';
  END IF;
  SELECT pg_get_expr(conbin,conrelid) INTO STRICT existing FROM pg_constraint
    WHERE conrelid=rel AND conname='a_bot_harness_profiles_permission_mode_check' AND contype='c' AND convalidated;
  IF existing = $expr$(permission_mode = ANY (ARRAY['read_only'::text, 'approve_writes'::text, 'workspace_write_approved'::text]))$expr$ THEN
    ALTER TABLE torchling_governance.a_bot_harness_profiles
      ADD COLUMN full_access_ref text,
      DROP CONSTRAINT a_bot_harness_profiles_permission_mode_check,
      ADD CONSTRAINT a_bot_harness_profiles_permission_mode_check
        CHECK (permission_mode IN ('read_only','approve_writes','workspace_write_approved','full_access')),
      ADD CONSTRAINT a_bot_harness_profiles_full_access_ref_check
        CHECK ((permission_mode='full_access' AND full_access_ref IS NOT NULL AND full_access_ref ~ '^[0-9a-f]{64}$')
            OR (permission_mode<>'full_access' AND full_access_ref IS NULL));
  END IF;
  IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid=rel AND attname='full_access_ref' AND NOT attisdropped AND NOT attnotnull AND NOT atthasdef AND NOT atthasmissing AND attidentity='' AND attgenerated='' AND atttypid='text'::regtype)
    OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid=rel AND contype='c' AND convalidated
      AND conname='a_bot_harness_profiles_permission_mode_check' AND pg_get_expr(conbin,conrelid)=$expr$(permission_mode = ANY (ARRAY['read_only'::text, 'approve_writes'::text, 'workspace_write_approved'::text, 'full_access'::text]))$expr$)
    OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid=rel AND contype='c' AND convalidated
      AND conname='a_bot_harness_profiles_full_access_ref_check' AND pg_get_expr(conbin,conrelid)=$expr$(((permission_mode = 'full_access'::text) AND (full_access_ref IS NOT NULL) AND (full_access_ref ~ '^[0-9a-f]{64}$'::text)) OR ((permission_mode <> 'full_access'::text) AND (full_access_ref IS NULL)))$expr$)
    THEN RAISE EXCEPTION 'Unexpected or incomplete full access constraints';
  END IF;
END
$upgrade$;
COMMIT;
