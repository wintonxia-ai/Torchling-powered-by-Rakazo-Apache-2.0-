-- Install after 06-public-bot-ledger.sql as the Stage A live table owner.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='4s';
DO $$ DECLARE live record; BEGIN
 SELECT r.rolname,c.relrowsecurity,c.relforcerowsecurity INTO live
 FROM pg_class c JOIN pg_roles r ON r.oid=c.relowner WHERE c.oid='torchling_governance.a_turn_control'::regclass;
 IF NOT FOUND OR live.rolname NOT IN ('tl_stage_a_migrator','tlowner') OR current_user<>live.rolname
  OR NOT live.relrowsecurity OR NOT live.relforcerowsecurity
 THEN RAISE insufficient_privilege; END IF;
 -- PG15 requires UPDATE on at least one column for FOR SHARE.
 IF live.rolname<>'tlowner' THEN
  GRANT SELECT, UPDATE (rev) ON torchling_governance.a_turn_control TO tlowner;
 END IF;
END $$;
DROP POLICY IF EXISTS ledger_live_read ON torchling_governance.a_turn_control;
CREATE POLICY ledger_live_read ON torchling_governance.a_turn_control FOR SELECT TO tlowner USING (
 org=current_setting('app.org_id',true) AND space_id=current_setting('app.space_id',true)
 AND sender_id=current_setting('app.user_id',true) AND channel='service' AND current_setting('app.rls_bypass',true)='off');
DROP POLICY IF EXISTS ledger_live_lock ON torchling_governance.a_turn_control;
CREATE POLICY ledger_live_lock ON torchling_governance.a_turn_control FOR UPDATE TO tlowner USING (
 org=current_setting('app.org_id',true) AND space_id=current_setting('app.space_id',true)
 AND sender_id=current_setting('app.user_id',true) AND channel='service' AND current_setting('app.rls_bypass',true)='off') WITH CHECK(false);
COMMIT;
