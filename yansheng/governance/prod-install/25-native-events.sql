-- Online, outside the immutable installation ledger.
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
  THEN RAISE EXCEPTION 'Requires PG15 and exclusive tlowner installation'; END IF;
END $install$;
CREATE SCHEMA IF NOT EXISTS torchling_planner AUTHORIZATION tlowner;
REVOKE ALL ON SCHEMA torchling_planner FROM PUBLIC;
GRANT USAGE ON SCHEMA torchling_planner TO rakazo_app;

CREATE TABLE IF NOT EXISTS torchling_planner.native_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org text NOT NULL,
  space_id text NOT NULL,
  request_id uuid NOT NULL,
  request_hash text NOT NULL,
  title text NOT NULL CHECK (length(btrim(title))>0),
  time_zone text NOT NULL CHECK (length(time_zone) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  owner_user_id text NOT NULL,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  all_day boolean NOT NULL DEFAULT false,
  notes text NOT NULL DEFAULT '',
  CHECK (start_at<end_at),
  UNIQUE(org,space_id,owner_user_id,request_id),
  FOREIGN KEY (space_id,org) REFERENCES public.spaces(id,"organizationId") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS native_events_dates ON torchling_planner.native_events(org,space_id,owner_user_id,start_at,end_at);
ALTER TABLE torchling_planner.native_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_planner.native_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_planner.native_events FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT,DELETE ON torchling_planner.native_events TO rakazo_app;

DROP POLICY IF EXISTS scope ON torchling_planner.native_events;
CREATE POLICY scope ON torchling_planner.native_events AS RESTRICTIVE FOR ALL TO rakazo_app USING (
  org=nullif(current_setting('app.org_id',true),'')
  AND space_id=nullif(current_setting('app.space_id',true),'')
  AND current_setting('app.rls_bypass',true)='off'
  AND EXISTS (
    SELECT FROM public.space_members sm JOIN public.member m USING ("organizationId","userId")
    JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
    JOIN public.spaces s ON s.id=sm."spaceId" AND s."organizationId"=sm."organizationId"
    WHERE sm."organizationId"=native_events.org AND sm."spaceId"=native_events.space_id
      AND sm."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin','member')
      AND sm.role IN ('owner','member') AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL)
  AND EXISTS (SELECT FROM torchling_governance.visible_workspaces(org,nullif(current_setting('app.user_id',true),'')) v WHERE v.id=native_events.space_id)
);
DROP POLICY IF EXISTS participant ON torchling_planner.native_events;
CREATE POLICY participant ON torchling_planner.native_events FOR SELECT TO rakazo_app
  USING (nullif(current_setting('app.user_id',true),'') =owner_user_id);
DROP POLICY IF EXISTS create_own ON torchling_planner.native_events;
CREATE POLICY create_own ON torchling_planner.native_events FOR INSERT TO rakazo_app
  WITH CHECK (nullif(current_setting('app.user_id',true),'')=owner_user_id);
DROP POLICY IF EXISTS remove_own ON torchling_planner.native_events;
CREATE POLICY remove_own ON torchling_planner.native_events FOR DELETE TO rakazo_app USING (nullif(current_setting('app.user_id',true),'')=owner_user_id);
COMMIT;
