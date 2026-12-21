-- Run before 01-ai-meetings-core.sql as the current W5 table owner.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='4s';
LOCK TABLE torchling_governance.a_w5_work_decisions IN ACCESS SHARE MODE;
DO $$
DECLARE live_owner name;
BEGIN
 SELECT r.rolname INTO live_owner FROM pg_class c JOIN pg_roles r ON r.oid=c.relowner
 WHERE c.oid='torchling_governance.a_w5_work_decisions'::regclass
  AND r.rolname IN ('tl_stage_a_migrator','tlowner') AND current_user=r.rolname
  AND c.relrowsecurity AND c.relforcerowsecurity;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 IF live_owner<>'tlowner' THEN
  GRANT REFERENCES (decision_id) ON torchling_governance.a_w5_work_decisions TO tlowner;
 END IF;
END $$;
COMMIT;
