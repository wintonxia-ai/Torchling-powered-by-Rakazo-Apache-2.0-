-- Online after step 527. Keep existing ledgers and all profile rows intact.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '120s';
DO $upgrade$
DECLARE
  existing text;
BEGIN
  IF session_user <> 'tlowner' OR current_user <> 'tlowner'
     OR NOT pg_try_advisory_xact_lock(195326,681) THEN
    RAISE EXCEPTION 'Requires tlowner and an idle installation';
  END IF;
  SELECT pg_get_expr(c.conbin,c.conrelid) INTO STRICT existing
    FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
    WHERE t.oid='torchling_governance.a_bot_harness_profiles'::regclass
      AND t.relowner=current_user::regrole AND t.relrowsecurity AND t.relforcerowsecurity
      AND c.conname='a_bot_harness_profiles_agent_id_check'
      AND c.contype='c' AND c.convalidated;
  IF existing = $expr$(agent_id = ANY (ARRAY['codex'::text, 'cursor'::text, 'dsh'::text, 'xiaomi'::text]))$expr$ THEN
    RETURN;
  END IF;
  IF existing IS DISTINCT FROM $expr$(agent_id = ANY (ARRAY['codex'::text, 'cursor'::text, 'dsh'::text]))$expr$ THEN
    RAISE EXCEPTION 'Unexpected harness profile constraint';
  END IF;
  ALTER TABLE torchling_governance.a_bot_harness_profiles
    DROP CONSTRAINT a_bot_harness_profiles_agent_id_check,
    ADD CONSTRAINT a_bot_harness_profiles_agent_id_check
      CHECK (agent_id IN ('codex','cursor','dsh','xiaomi'));
END
$upgrade$;
COMMIT;
