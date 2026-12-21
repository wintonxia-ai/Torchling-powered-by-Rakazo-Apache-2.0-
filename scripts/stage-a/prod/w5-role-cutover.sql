-- P4c. Run only after approval, successful shadow tests and draining all legacy pools.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL search_path=pg_catalog;
DO $precheck$
BEGIN
  IF EXISTS (SELECT FROM pg_stat_activity WHERE usename='tl_w5_seal_session')
     OR NOT has_column_privilege('tl_w5_base','torchling_governance.a_w5_collab_seal_decisions','decision_kind','INSERT')
     OR NOT has_column_privilege('tl_w5_base','torchling_governance.a_w5_replan_plans','dependencies_json','SELECT')
     OR NOT has_column_privilege('tl_w5_base','torchling_governance.workspace_requests','snapshot','SELECT')
     OR NOT EXISTS (SELECT FROM pg_class WHERE oid='torchling_governance.workspace_requests'::regclass AND relrowsecurity)
     OR has_schema_privilege('tl_stage_a_migrator','torchling_governance','CREATE') THEN
    RAISE EXCEPTION 'Drain seal clients and verify P4a before cutover';
  END IF;
END
$precheck$;
REVOKE rakazo_app FROM tl_w5_seal_session;
DO $cutover$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='tl_w5_base' AND NOT
      (rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication))
     OR EXISTS (SELECT FROM pg_auth_members WHERE member='tl_w5_base'::regrole)
     OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='tl_w5_seal_session' AND rolcanlogin AND NOT
      (rolinherit OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication))
     OR EXISTS (SELECT FROM pg_auth_members WHERE member='tl_w5_seal_session'::regrole AND admin_option)
     OR pg_has_role('rakazo_app','tl_w5_base','MEMBER')
     OR pg_has_role('rakazo_app','tl_w5_seal_session','MEMBER')
     OR (SELECT count(*) FROM pg_roles WHERE rolname IN (
    'rakazo_w5_seal_closer',
    'rakazo_w5_schedule',
    'rakazo_w5_goal_complete',
    'rakazo_w5_reminder_worker',
    'rakazo_w5_reminder_rebinder',
    'rakazo_w5_replan_coordinator')
       AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)
       AND pg_has_role('tl_w5_seal_session',oid,'MEMBER')
       AND NOT pg_has_role('rakazo_app',oid,'MEMBER')
       AND NOT pg_has_role(oid,'rakazo_app','MEMBER')) <> 6 THEN
    RAISE EXCEPTION 'Unsafe W5 membership or attributes';
  END IF;
  IF pg_has_role('tl_w5_seal_session','rakazo_app','MEMBER')
     OR pg_has_role('tl_w5_seal_session','rakazo_app','USAGE')
     OR NOT pg_has_role('tl_w5_seal_session','tl_w5_base','MEMBER')
     OR pg_has_role('tl_w5_seal_session','tl_w5_base','USAGE')
     OR EXISTS (SELECT FROM pg_roles WHERE pg_has_role('tl_w5_seal_session',oid,'MEMBER')
       AND rolname NOT IN ('tl_w5_seal_session','tl_w5_base',
    'rakazo_w5_seal_closer',
    'rakazo_w5_schedule',
    'rakazo_w5_goal_complete',
    'rakazo_w5_reminder_worker',
    'rakazo_w5_reminder_rebinder',
    'rakazo_w5_replan_coordinator')) THEN
    RAISE EXCEPTION 'Unexpected direct or indirect W5 membership, rolling back';
  END IF;
END
$cutover$;
COMMIT;
