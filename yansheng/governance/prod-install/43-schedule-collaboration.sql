-- Online additive migration. Apply as the schema owner outside the frozen installer.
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
 THEN RAISE EXCEPTION 'Requires PG15, nonprivileged roles and exclusive tlowner installation'; END IF;
END $install$;

CREATE OR REPLACE FUNCTION torchling_planner.event_member(o text,s text,u text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS (
   SELECT FROM public.space_members sm JOIN public.member m USING ("organizationId","userId")
   JOIN public."user" a ON a.id=m."userId" AND a."deactivatedAt" IS NULL
   JOIN public.spaces w ON w.id=sm."spaceId" AND w."organizationId"=sm."organizationId"
   JOIN torchling_governance.visible_workspaces(o,u) v ON v.id=w.id
   WHERE sm."organizationId"=o AND sm."spaceId"=s AND sm."userId"=u
     AND sm.role IN ('owner','member') AND m.role IN ('owner','admin','member')
     AND w."pausedAt" IS NULL AND w."deletingAt" IS NULL)
$$;
CREATE OR REPLACE FUNCTION torchling_planner.event_scope(o text,s text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT o=nullif(current_setting('app.org_id',true),'')
   AND s=nullif(current_setting('app.space_id',true),'')
   AND current_setting('app.rls_bypass',true)='off'
   AND torchling_planner.event_member(o,s,nullif(current_setting('app.user_id',true),''))
$$;
REVOKE ALL ON FUNCTION torchling_planner.event_scope(text,text),torchling_planner.event_member(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_planner.event_scope(text,text),torchling_planner.event_member(text,text,text) TO rakazo_app;

CREATE TABLE IF NOT EXISTS torchling_planner.event_series (
 org text NOT NULL, space_id text NOT NULL, owner_user_id text NOT NULL, id uuid NOT NULL,
 frequency text NOT NULL CHECK(frequency IN ('daily','weekly','monthly')),
 occurrences int NOT NULL CHECK(occurrences BETWEEN 2 AND 64), time_zone text NOT NULL,
 PRIMARY KEY(org,space_id,owner_user_id,id),
 FOREIGN KEY(space_id,org) REFERENCES public.spaces(id,"organizationId") ON DELETE CASCADE
);

ALTER TABLE torchling_planner.event_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_planner.event_series FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_planner.event_series FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT ON torchling_planner.event_series TO rakazo_app;
DROP POLICY IF EXISTS scope ON torchling_planner.event_series;
CREATE POLICY scope ON torchling_planner.event_series AS RESTRICTIVE FOR ALL TO rakazo_app
 USING (torchling_planner.event_scope(org,space_id)) WITH CHECK (torchling_planner.event_scope(org,space_id));
DROP POLICY IF EXISTS own ON torchling_planner.event_series;
CREATE POLICY own ON torchling_planner.event_series FOR ALL TO rakazo_app USING (owner_user_id=nullif(current_setting('app.user_id',true),'')) WITH CHECK (owner_user_id=nullif(current_setting('app.user_id',true),''));


ALTER TABLE torchling_planner.native_events
 ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
 ADD COLUMN IF NOT EXISTS series_id uuid,
 ADD COLUMN IF NOT EXISTS occurrence_key timestamptz,
 ADD COLUMN IF NOT EXISTS meeting_id uuid,
 ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
 ADD COLUMN IF NOT EXISTS external_mail boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS event_owner_key ON torchling_planner.native_events(org,space_id,owner_user_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS event_instance ON torchling_planner.native_events(org,space_id,owner_user_id,series_id,occurrence_key);
DO $$
BEGIN
 IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='torchling_planner.native_events'::regclass AND conname='event_series_fk') THEN
  ALTER TABLE torchling_planner.native_events ADD CONSTRAINT event_series_fk FOREIGN KEY(org,space_id,owner_user_id,series_id)
   REFERENCES torchling_planner.event_series(org,space_id,owner_user_id,id) NOT VALID,
   ADD CONSTRAINT event_series_pair CHECK((series_id IS NULL)=(occurrence_key IS NULL)) NOT VALID;
 END IF;
END $$;
GRANT UPDATE(start_at,end_at,time_zone,revision,updated_at,meeting_id,cancelled_at) ON torchling_planner.native_events TO rakazo_app;
DROP POLICY IF EXISTS revise ON torchling_planner.native_events;
CREATE POLICY revise ON torchling_planner.native_events FOR UPDATE TO rakazo_app
 USING (owner_user_id=current_setting('app.user_id',true))
 WITH CHECK (owner_user_id=current_setting('app.user_id',true));

CREATE TABLE IF NOT EXISTS torchling_planner.event_exceptions (
 org text NOT NULL, space_id text NOT NULL, owner_user_id text NOT NULL, series_id uuid NOT NULL,
 occurrence_key timestamptz NOT NULL, revision integer NOT NULL, cancelled boolean NOT NULL,
 PRIMARY KEY(org,space_id,owner_user_id,series_id,occurrence_key),
 FOREIGN KEY(org,space_id,owner_user_id,series_id,occurrence_key)
 REFERENCES torchling_planner.native_events(org,space_id,owner_user_id,series_id,occurrence_key) ON DELETE CASCADE
);

ALTER TABLE torchling_planner.event_exceptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_planner.event_exceptions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_planner.event_exceptions FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT,UPDATE(revision,cancelled) ON torchling_planner.event_exceptions TO rakazo_app;
DROP POLICY IF EXISTS scope ON torchling_planner.event_exceptions;
CREATE POLICY scope ON torchling_planner.event_exceptions AS RESTRICTIVE FOR ALL TO rakazo_app
 USING (torchling_planner.event_scope(org,space_id)) WITH CHECK (torchling_planner.event_scope(org,space_id));
DROP POLICY IF EXISTS own ON torchling_planner.event_exceptions;
CREATE POLICY own ON torchling_planner.event_exceptions FOR ALL TO rakazo_app USING (owner_user_id=nullif(current_setting('app.user_id',true),'')) WITH CHECK (owner_user_id=nullif(current_setting('app.user_id',true),''));


CREATE TABLE IF NOT EXISTS torchling_planner.event_attendees (
 org text NOT NULL, space_id text NOT NULL, owner_user_id text NOT NULL, event_id uuid NOT NULL,
 user_ref text NOT NULL CHECK(user_ref<>owner_user_id),
 response text NOT NULL DEFAULT 'pending' CHECK(response IN ('pending','accepted','tentative','declined')),
 response_revision integer NOT NULL DEFAULT 0,
 PRIMARY KEY(org,space_id,owner_user_id,event_id,user_ref),
 FOREIGN KEY(org,space_id,owner_user_id,event_id)
 REFERENCES torchling_planner.native_events(org,space_id,owner_user_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS event_by_invitee ON torchling_planner.event_attendees(org,space_id,user_ref,event_id);

ALTER TABLE torchling_planner.event_attendees ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_planner.event_attendees FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_planner.event_attendees FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT,UPDATE(response,response_revision) ON torchling_planner.event_attendees TO rakazo_app;
DROP POLICY IF EXISTS scope ON torchling_planner.event_attendees;
CREATE POLICY scope ON torchling_planner.event_attendees AS RESTRICTIVE FOR ALL TO rakazo_app
 USING (torchling_planner.event_scope(org,space_id)) WITH CHECK (torchling_planner.event_scope(org,space_id));
DROP POLICY IF EXISTS own ON torchling_planner.event_attendees;
CREATE POLICY own ON torchling_planner.event_attendees FOR ALL TO rakazo_app USING (owner_user_id=nullif(current_setting('app.user_id',true),'')) WITH CHECK (owner_user_id=nullif(current_setting('app.user_id',true),''));
DROP POLICY IF EXISTS recipient ON torchling_planner.event_attendees;
CREATE POLICY recipient ON torchling_planner.event_attendees FOR SELECT TO rakazo_app USING (user_ref=nullif(current_setting('app.user_id',true),''));

DROP POLICY IF EXISTS own ON torchling_planner.event_attendees;
DROP POLICY IF EXISTS organizer ON torchling_planner.event_attendees;
CREATE POLICY organizer ON torchling_planner.event_attendees FOR SELECT TO rakazo_app USING(owner_user_id=current_setting('app.user_id',true));
DROP POLICY IF EXISTS invite ON torchling_planner.event_attendees;
CREATE POLICY invite ON torchling_planner.event_attendees FOR INSERT TO rakazo_app
 WITH CHECK(owner_user_id=current_setting('app.user_id',true) AND response='pending' AND response_revision=0
 AND torchling_planner.event_member(org,space_id,user_ref));
DROP POLICY IF EXISTS respond ON torchling_planner.event_attendees;
CREATE POLICY respond ON torchling_planner.event_attendees FOR UPDATE TO rakazo_app
 USING(user_ref=current_setting('app.user_id',true)) WITH CHECK(user_ref=current_setting('app.user_id',true));
DROP POLICY IF EXISTS invited ON torchling_planner.native_events;
CREATE POLICY invited ON torchling_planner.native_events FOR SELECT TO rakazo_app USING (
 torchling_planner.event_member(org,space_id,owner_user_id) AND EXISTS (
 SELECT FROM torchling_planner.event_attendees a WHERE a.event_id=native_events.id AND a.user_ref=current_setting('app.user_id',true)
 AND a.org=native_events.org AND a.space_id=native_events.space_id));

CREATE TABLE IF NOT EXISTS torchling_planner.event_mutations (
 org text NOT NULL, space_id text NOT NULL, owner_user_id text NOT NULL, request_id uuid NOT NULL,
 request_hash text NOT NULL, event_id uuid NOT NULL, revision integer NOT NULL, action text NOT NULL,
 PRIMARY KEY(org,space_id,owner_user_id,request_id),
 FOREIGN KEY(space_id,org) REFERENCES public.spaces(id,"organizationId") ON DELETE CASCADE
);

ALTER TABLE torchling_planner.event_mutations ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_planner.event_mutations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_planner.event_mutations FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT ON torchling_planner.event_mutations TO rakazo_app;
DROP POLICY IF EXISTS scope ON torchling_planner.event_mutations;
CREATE POLICY scope ON torchling_planner.event_mutations AS RESTRICTIVE FOR ALL TO rakazo_app
 USING (torchling_planner.event_scope(org,space_id)) WITH CHECK (torchling_planner.event_scope(org,space_id));
DROP POLICY IF EXISTS own ON torchling_planner.event_mutations;
CREATE POLICY own ON torchling_planner.event_mutations FOR ALL TO rakazo_app USING (owner_user_id=nullif(current_setting('app.user_id',true),'')) WITH CHECK (owner_user_id=nullif(current_setting('app.user_id',true),''));


-- Only the barrier view runs under this restricted projection policy.
DROP POLICY IF EXISTS busy_reader ON torchling_planner.native_events;
CREATE POLICY busy_reader ON torchling_planner.native_events FOR SELECT TO tlowner USING(torchling_planner.event_scope(org,space_id));
DROP POLICY IF EXISTS busy_reader ON torchling_planner.event_attendees;
CREATE POLICY busy_reader ON torchling_planner.event_attendees FOR SELECT TO tlowner USING(torchling_planner.event_scope(org,space_id));
CREATE OR REPLACE VIEW torchling_planner.event_busy_v1 WITH (security_barrier=true) AS
 SELECT p.uid AS "userRef", e.start_at AS "start", e.end_at AS "end", 'busy'::text status
 FROM torchling_planner.native_events e
 CROSS JOIN LATERAL (
  SELECT e.owner_user_id AS uid
  UNION ALL SELECT a.user_ref FROM torchling_planner.event_attendees a
    WHERE a.org=e.org AND a.space_id=e.space_id AND a.event_id=e.id
    AND a.response_revision=e.revision AND a.response IN ('accepted','tentative')
 ) p
 WHERE e.cancelled_at IS NULL AND torchling_planner.event_scope(e.org,e.space_id)
 AND torchling_planner.event_member(e.org,e.space_id,e.owner_user_id)
 AND torchling_planner.event_member(e.org,e.space_id,p.uid);
REVOKE ALL ON torchling_planner.event_busy_v1 FROM PUBLIC;
GRANT SELECT ON torchling_planner.event_busy_v1 TO rakazo_app;
COMMIT;
