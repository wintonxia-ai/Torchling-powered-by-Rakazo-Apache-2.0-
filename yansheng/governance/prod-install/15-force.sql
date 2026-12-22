-- Close the remaining legacy tables, including tables accessible only
-- through an owner-rights view or a fixed-search-path definer. Never create
-- a policy for a pre-existing FORCE table or a Stage-A migration-owned table.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $force$
DECLARE t text; pred text; was_enabled boolean;
BEGIN
 FOR t,was_enabled IN SELECT relname,relrowsecurity FROM pg_class
  WHERE relnamespace='torchling_governance'::regnamespace AND relkind IN ('r','p')
    AND relowner='tlowner'::regrole AND NOT relforcerowsecurity AND left(relname,2)<>'a_'
  ORDER BY relname
 LOOP
  EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE torchling_governance.%I FORCE ROW LEVEL SECURITY',t);
  -- Preserve private definer paths and the underlying privileges of existing
  -- scoped views. Neither login membership nor table grants are added here.
  EXECUTE format('CREATE POLICY pi_definer ON torchling_governance.%I TO tlowner USING (
    current_user=''tlowner'' OR public.app_rls_bypass() OR
    (current_setting(''app.rls_bypass'',true)=''off''
      AND nullif(current_setting(''app.user_id'',true),'''') IS NOT NULL
      AND nullif(current_setting(''app.space_id'',true),'''') IS NOT NULL))',t);
  IF NOT was_enabled AND has_any_column_privilege('torchling_workspace_reader',
     format('torchling_governance.%I',t),'SELECT,INSERT,UPDATE') THEN
   EXECUTE format('CREATE POLICY pi_private_reader ON torchling_governance.%I TO torchling_workspace_reader
     USING (current_user=''torchling_workspace_reader'')',t);
  END IF;
  IF was_enabled OR NOT has_any_column_privilege('rakazo_app',
     format('torchling_governance.%I',t),'SELECT,INSERT,UPDATE') THEN CONTINUE; END IF;
  pred:=CASE
   WHEN t IN ('task_role_bindings','personal_skill_training') THEN 'torchling_governance.worker_scope(org,uid,space)'
   WHEN t IN ('chat_reply_choice','skill_center_role_events') THEN 'torchling_governance.pi_member(org,uid)'
   WHEN t IN ('platform_reply_source','router_changes','router_settings','router_versions') THEN
    'torchling_governance.pi_member(org,current_setting(''app.user_id'',true))'
   WHEN t IN ('representative_posts','public_bot_files','public_bot_guides','private_position_records') THEN
    'EXISTS (SELECT FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId"
     WHERE b.id=bot AND torchling_governance.pi_member(s."organizationId",current_setting(''app.user_id'',true)))'
   WHEN t='main_bot_deliveries' THEN 'EXISTS (SELECT FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId"
     WHERE b.id=sender AND torchling_governance.pi_member(s."organizationId",b."userId"))'
   END;
  IF pred IS NULL THEN RAISE EXCEPTION 'Review legacy runtime scope on %',t; END IF;
  EXECUTE format('CREATE POLICY pi_legacy ON torchling_governance.%I TO rakazo_app USING (public.app_rls_bypass() OR (%s))',t,pred);
 END LOOP;
END
$force$;
SELECT torchling_governance.check_governance_access();
SELECT torchling_governance.check_workspace_reader();
COMMIT;
