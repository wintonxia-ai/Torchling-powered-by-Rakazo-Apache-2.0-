-- Online additive change after 43. Keep the old space-local view and all app policies intact.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL statement_timeout='60s';
SET LOCAL search_path=pg_catalog;
DO $install$
BEGIN
 IF current_user <> 'tlowner' OR session_user <> current_user
    OR current_setting('server_version_num')::integer / 10000 <> 15
    OR NOT pg_try_advisory_xact_lock(195326,7632)
    OR EXISTS (SELECT FROM pg_roles WHERE rolname IN ('tlowner','rakazo_app') AND (rolsuper OR rolbypassrls))
    OR NOT EXISTS (SELECT FROM pg_namespace WHERE nspname='torchling_planner' AND nspowner=current_user::regrole)
    OR EXISTS (SELECT FROM pg_class WHERE oid IN ('torchling_planner.native_events'::regclass,
      'torchling_planner.event_attendees'::regclass) AND (relowner<>current_user::regrole OR NOT relrowsecurity OR NOT relforcerowsecurity))
 THEN RAISE EXCEPTION 'Requires PG15, restricted roles, FORCE RLS and exclusive tlowner installation'; END IF;
END $install$;

-- Only the definer can use these policies. The function-local setting is restored on exit.
DROP POLICY IF EXISTS org_busy_reader ON torchling_planner.native_events;
CREATE POLICY org_busy_reader ON torchling_planner.native_events FOR SELECT TO tlowner
 USING (org=nullif(current_setting('app.org_id',true),'') AND current_setting('app.schedule_busy',true)='on'
   AND current_setting('app.rls_bypass',true)='off' AND cancelled_at IS NULL);
DROP POLICY IF EXISTS org_busy_reader ON torchling_planner.event_attendees;
CREATE POLICY org_busy_reader ON torchling_planner.event_attendees FOR SELECT TO tlowner
 USING (org=nullif(current_setting('app.org_id',true),'') AND current_setting('app.schedule_busy',true)='on'
   AND current_setting('app.rls_bypass',true)='off' AND response IN ('accepted','tentative'));

-- Return one decision for the caller's interval, never a private event or its actual times.
CREATE OR REPLACE FUNCTION torchling_planner.event_busy_status(
 o text, s text, target text, starts timestamptz, ends timestamptz)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog SET row_security=on AS $busy$
DECLARE previous_setting text := current_setting('app.schedule_busy',true);
        busy boolean;
BEGIN
 -- 43 checks active org membership, workspace visibility and deactivatedAt for both parties.
 IF torchling_planner.event_scope(o,s) IS NOT TRUE
    OR torchling_planner.event_member(o,s,target) IS NOT TRUE
    OR (ends>starts AND ends-starts<=interval '31 days') IS NOT TRUE
 THEN RETURN 'unknown'; END IF;
 -- Each recurrence already has its own row, current interval, revision and cancellation.
 PERFORM set_config('app.schedule_busy','on',true);
 SELECT EXISTS (
   SELECT FROM torchling_planner.native_events e
   WHERE e.org=o AND e.cancelled_at IS NULL AND e.start_at<ends AND e.end_at>starts
     AND (e.owner_user_id=target OR EXISTS (
       SELECT FROM torchling_planner.event_attendees a
       WHERE a.org=e.org AND a.space_id=e.space_id AND a.owner_user_id=e.owner_user_id
         AND a.event_id=e.id AND a.user_ref=target AND a.response_revision=e.revision
         AND a.response IN ('accepted','tentative')
         AND torchling_planner.event_member(e.org,e.space_id,target)))
     AND torchling_planner.event_member(e.org,e.space_id,e.owner_user_id)
 ) INTO busy;
 PERFORM set_config('app.schedule_busy',coalesce(previous_setting,''),true);
 RETURN CASE WHEN busy THEN 'busy' ELSE 'free' END;
EXCEPTION WHEN insufficient_privilege THEN RETURN 'unknown';
END $busy$;
REVOKE ALL ON FUNCTION torchling_planner.event_busy_status(text,text,text,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_planner.event_busy_status(text,text,text,timestamptz,timestamptz) TO rakazo_app;
COMMIT;
