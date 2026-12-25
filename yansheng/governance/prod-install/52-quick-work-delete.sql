-- Online, outside the immutable installation ledger.
-- Run as tlowner. Idempotent. Grants creator-only DELETE on torchling_planner.quick_work.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL statement_timeout='60s';
SET LOCAL search_path=pg_catalog;
DO $install$
BEGIN
  IF current_user <> 'tlowner' OR session_user <> current_user
     OR current_setting('server_version_num')::integer / 10000 <> 15
     OR NOT pg_try_advisory_xact_lock(195326, 7632)
     OR EXISTS (SELECT FROM pg_namespace WHERE nspname='torchling_planner' AND nspowner<>current_user::regrole)
     OR to_regclass('torchling_planner.quick_work') IS NULL
     OR EXISTS (
       SELECT FROM pg_class
       WHERE oid='torchling_planner.quick_work'::regclass
         AND (relowner<>current_user::regrole OR NOT relrowsecurity OR NOT relforcerowsecurity)
     )
  THEN RAISE EXCEPTION 'Requires PG15, exclusive tlowner ownership, and RLS-enabled torchling_planner.quick_work'; END IF;
END $install$;

GRANT DELETE ON torchling_planner.quick_work TO rakazo_app;

DROP POLICY IF EXISTS remove_own ON torchling_planner.quick_work;
CREATE POLICY remove_own ON torchling_planner.quick_work FOR DELETE TO rakazo_app
  USING (nullif(current_setting('app.user_id',true),'')=creator_id);

COMMIT;
