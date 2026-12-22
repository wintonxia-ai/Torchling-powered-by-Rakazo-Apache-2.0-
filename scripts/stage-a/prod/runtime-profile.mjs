// @ts-check
// Both fresh and online installations must have the exact validated constraints.
export const runtimeProfileReady = `SELECT has_column_privilege('tl_runtime_binding','torchling_governance.harness_requests','result','UPDATE')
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
    AND NOT has_table_privilege('rakazo_app','torchling_governance.a_bot_harness_profiles','DELETE,TRUNCATE')
    AND EXISTS (SELECT FROM pg_class WHERE oid='torchling_governance.a_bot_harness_profiles'::regclass AND relowner='tlowner'::regrole AND relrowsecurity AND relforcerowsecurity)
    AND EXISTS (SELECT FROM pg_attribute WHERE attrelid='torchling_governance.a_bot_harness_profiles'::regclass AND attname='full_access_ref' AND NOT attisdropped AND NOT attnotnull AND NOT atthasdef AND NOT atthasmissing AND attidentity='' AND attgenerated='' AND atttypid='text'::regtype)
    AND (SELECT count(*)=3 FROM pg_constraint WHERE conrelid='torchling_governance.a_bot_harness_profiles'::regclass AND contype='c' AND convalidated AND (
      (conname='a_bot_harness_profiles_agent_id_check' AND pg_get_expr(conbin,conrelid)=$expr$(agent_id = ANY (ARRAY['codex'::text, 'cursor'::text, 'dsh'::text, 'xiaomi'::text]))$expr$) OR
      (conname='a_bot_harness_profiles_permission_mode_check' AND pg_get_expr(conbin,conrelid)=$expr$(permission_mode = ANY (ARRAY['read_only'::text, 'approve_writes'::text, 'workspace_write_approved'::text, 'full_access'::text]))$expr$) OR
      (conname='a_bot_harness_profiles_full_access_ref_check' AND pg_get_expr(conbin,conrelid)=$expr$(((permission_mode = 'full_access'::text) AND (full_access_ref IS NOT NULL) AND (full_access_ref ~ '^[0-9a-f]{64}$'::text)) OR ((permission_mode <> 'full_access'::text) AND (full_access_ref IS NULL)))$expr$)
    )) AS ready`;
