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

CREATE TABLE IF NOT EXISTS torchling_planner.event_reminders (
 org text NOT NULL, space_id text NOT NULL, owner_user_id text NOT NULL,
 event_id uuid NOT NULL, occurrence_key timestamptz NOT NULL, revision integer NOT NULL,
 recipient text NOT NULL, channel text NOT NULL DEFAULT 'in_app' CHECK(channel='in_app'),
 fire_at timestamptz NOT NULL, start_at timestamptz NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','delivered','revoked')), delivered_at timestamptz,
 PRIMARY KEY(org,space_id,event_id,occurrence_key,revision,recipient,channel),
 FOREIGN KEY(org,space_id,owner_user_id,event_id) REFERENCES torchling_planner.native_events(org,space_id,owner_user_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS due_event_reminders ON torchling_planner.event_reminders(org,fire_at) WHERE state='pending';

ALTER TABLE torchling_planner.event_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_planner.event_reminders FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_planner.event_reminders FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT,UPDATE(state) ON torchling_planner.event_reminders TO rakazo_app;
DROP POLICY IF EXISTS scope ON torchling_planner.event_reminders;
CREATE POLICY scope ON torchling_planner.event_reminders AS RESTRICTIVE FOR ALL TO rakazo_app
 USING (torchling_planner.event_scope(org,space_id)) WITH CHECK (torchling_planner.event_scope(org,space_id));
DROP POLICY IF EXISTS own ON torchling_planner.event_reminders;
CREATE POLICY own ON torchling_planner.event_reminders FOR SELECT TO rakazo_app
 USING (owner_user_id=nullif(current_setting('app.user_id',true),''));
DROP POLICY IF EXISTS enqueue ON torchling_planner.event_reminders;
CREATE POLICY enqueue ON torchling_planner.event_reminders FOR INSERT TO rakazo_app WITH CHECK (
 owner_user_id=current_setting('app.user_id',true) AND state='pending' AND delivered_at IS NULL
 AND fire_at BETWEEN start_at-interval '15 minutes' AND start_at
 AND EXISTS (SELECT FROM torchling_planner.native_events e
  WHERE e.org=event_reminders.org AND e.space_id=event_reminders.space_id AND e.id=event_reminders.event_id
  AND e.owner_user_id=event_reminders.owner_user_id AND e.cancelled_at IS NULL
  AND e.revision=event_reminders.revision AND e.start_at=event_reminders.start_at
  AND coalesce(e.occurrence_key,e.start_at)=event_reminders.occurrence_key)
 AND (recipient=owner_user_id OR EXISTS (SELECT FROM torchling_planner.event_attendees a
  WHERE a.org=event_reminders.org AND a.space_id=event_reminders.space_id
  AND a.event_id=event_reminders.event_id AND a.user_ref=event_reminders.recipient)));
DROP POLICY IF EXISTS retract ON torchling_planner.event_reminders;
CREATE POLICY retract ON torchling_planner.event_reminders FOR UPDATE TO rakazo_app
 USING (owner_user_id=current_setting('app.user_id',true))
 WITH CHECK (owner_user_id=current_setting('app.user_id',true) AND state='revoked');
DROP POLICY IF EXISTS recipient ON torchling_planner.event_reminders;
CREATE POLICY recipient ON torchling_planner.event_reminders FOR SELECT TO rakazo_app USING (recipient=nullif(current_setting('app.user_id',true),''));

DROP POLICY IF EXISTS dispatch ON torchling_planner.event_reminders;
CREATE POLICY dispatch ON torchling_planner.event_reminders FOR ALL TO tlowner
 USING (org=current_setting('app.org_id',true)) WITH CHECK (org=current_setting('app.org_id',true));
-- The scheduler has no user context. Its fixed check runs only for the current organization.
DROP POLICY IF EXISTS dispatch_reader ON torchling_planner.native_events;
CREATE POLICY dispatch_reader ON torchling_planner.native_events FOR SELECT TO tlowner
 USING (org=current_setting('app.org_id',true) AND current_setting('app.event_delivery',true)='on');
DROP POLICY IF EXISTS dispatch_reader ON torchling_planner.event_attendees;
CREATE POLICY dispatch_reader ON torchling_planner.event_attendees FOR SELECT TO tlowner
 USING (org=current_setting('app.org_id',true) AND current_setting('app.event_delivery',true)='on');
-- A fixed transition only. No caller-provided recipient, event, body, or return rows.
CREATE OR REPLACE FUNCTION torchling_planner.deliver_due_events() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $dispatch$
DECLARE previous_setting text := current_setting('app.event_delivery',true);
BEGIN
 PERFORM set_config('app.event_delivery','on',true);
 WITH due AS (
   SELECT r.ctid FROM torchling_planner.event_reminders r
    WHERE r.org=current_setting('app.org_id',true) AND r.state='pending' AND r.fire_at<=now()
    ORDER BY r.fire_at LIMIT 128 FOR UPDATE SKIP LOCKED
 ), checked AS (
   SELECT r.ctid, r.start_at>now()
    AND torchling_planner.event_member(r.org,r.space_id,r.owner_user_id)
    AND torchling_planner.event_member(r.org,r.space_id,r.recipient)
    AND EXISTS (SELECT FROM torchling_planner.native_events e
      WHERE e.org=r.org AND e.space_id=r.space_id AND e.id=r.event_id AND e.owner_user_id=r.owner_user_id
      AND e.revision=r.revision AND e.cancelled_at IS NULL AND e.start_at=r.start_at)
    AND (r.recipient=r.owner_user_id OR EXISTS (SELECT FROM torchling_planner.event_attendees a
      WHERE a.org=r.org AND a.space_id=r.space_id AND a.event_id=r.event_id AND a.user_ref=r.recipient
      AND (a.response_revision<>r.revision OR a.response<>'declined'))) AS ok
   FROM torchling_planner.event_reminders r JOIN due d ON r.ctid=d.ctid
 )
 UPDATE torchling_planner.event_reminders r
 SET state=CASE WHEN c.ok THEN 'delivered' ELSE 'revoked' END, delivered_at=CASE WHEN c.ok THEN now() END
 FROM checked c WHERE r.ctid=c.ctid AND r.state='pending';
 PERFORM set_config('app.event_delivery',coalesce(previous_setting,''),true);
END $dispatch$;
REVOKE ALL ON FUNCTION torchling_planner.deliver_due_events() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_planner.deliver_due_events() TO rakazo_app;

CREATE TABLE IF NOT EXISTS torchling_planner.event_invite_outbox (
 org text NOT NULL, space_id text NOT NULL, owner_user_id text NOT NULL,
 uid uuid NOT NULL, sequence integer NOT NULL, recipient text NOT NULL, method text NOT NULL CHECK(method IN ('REQUEST','CANCEL')),
 preview_hash text NOT NULL, state text NOT NULL DEFAULT 'recorded' CHECK(state='recorded'),
 PRIMARY KEY(org,space_id,uid,sequence,recipient,method),
 FOREIGN KEY(org,space_id,owner_user_id,uid) REFERENCES torchling_planner.native_events(org,space_id,owner_user_id,id) ON DELETE CASCADE
);

ALTER TABLE torchling_planner.event_invite_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_planner.event_invite_outbox FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_planner.event_invite_outbox FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT ON torchling_planner.event_invite_outbox TO rakazo_app;
DROP POLICY IF EXISTS scope ON torchling_planner.event_invite_outbox;
CREATE POLICY scope ON torchling_planner.event_invite_outbox AS RESTRICTIVE FOR ALL TO rakazo_app
 USING (torchling_planner.event_scope(org,space_id)) WITH CHECK (torchling_planner.event_scope(org,space_id));
DROP POLICY IF EXISTS own ON torchling_planner.event_invite_outbox;
CREATE POLICY own ON torchling_planner.event_invite_outbox FOR ALL TO rakazo_app USING (owner_user_id=nullif(current_setting('app.user_id',true),'')) WITH CHECK (owner_user_id=nullif(current_setting('app.user_id',true),''));


CREATE TABLE IF NOT EXISTS torchling_planner.mail_reference_grants (
 org text NOT NULL, space_id text NOT NULL, owner_user_id text NOT NULL, ref_id uuid NOT NULL DEFAULT gen_random_uuid(),
 thread_id text NOT NULL, mail_thread text NOT NULL, message_id text NOT NULL, content_digest text NOT NULL,
 source text NOT NULL DEFAULT 'external_mail' CHECK(source='external_mail'), tainted boolean NOT NULL DEFAULT true CHECK(tainted),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes' CHECK(expires_at<=now()+interval '10 minutes'), revoked_at timestamptz,
 PRIMARY KEY(org,space_id,owner_user_id,ref_id),
 FOREIGN KEY(space_id,org) REFERENCES public.spaces(id,"organizationId") ON DELETE CASCADE
);

ALTER TABLE torchling_planner.mail_reference_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_planner.mail_reference_grants FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_planner.mail_reference_grants FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT,UPDATE(revoked_at) ON torchling_planner.mail_reference_grants TO rakazo_app;
DROP POLICY IF EXISTS scope ON torchling_planner.mail_reference_grants;
CREATE POLICY scope ON torchling_planner.mail_reference_grants AS RESTRICTIVE FOR ALL TO rakazo_app
 USING (torchling_planner.event_scope(org,space_id)) WITH CHECK (torchling_planner.event_scope(org,space_id));
DROP POLICY IF EXISTS own ON torchling_planner.mail_reference_grants;
CREATE POLICY own ON torchling_planner.mail_reference_grants FOR ALL TO rakazo_app USING (owner_user_id=nullif(current_setting('app.user_id',true),'')) WITH CHECK (owner_user_id=nullif(current_setting('app.user_id',true),''));


CREATE TABLE IF NOT EXISTS torchling_planner.mail_action_receipts (
 org text NOT NULL, space_id text NOT NULL, owner_user_id text NOT NULL, request_id text NOT NULL,
 action text NOT NULL, request_hash text NOT NULL, resource_ref text NOT NULL, content_digest text NOT NULL,
 source text NOT NULL DEFAULT 'external_mail' CHECK(source='external_mail'), tainted boolean NOT NULL DEFAULT true CHECK(tainted),
 PRIMARY KEY(org,space_id,owner_user_id,request_id),
 FOREIGN KEY(space_id,org) REFERENCES public.spaces(id,"organizationId") ON DELETE CASCADE
);

ALTER TABLE torchling_planner.mail_action_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_planner.mail_action_receipts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_planner.mail_action_receipts FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT ON torchling_planner.mail_action_receipts TO rakazo_app;
DROP POLICY IF EXISTS scope ON torchling_planner.mail_action_receipts;
CREATE POLICY scope ON torchling_planner.mail_action_receipts AS RESTRICTIVE FOR ALL TO rakazo_app
 USING (torchling_planner.event_scope(org,space_id)) WITH CHECK (torchling_planner.event_scope(org,space_id));
DROP POLICY IF EXISTS own ON torchling_planner.mail_action_receipts;
CREATE POLICY own ON torchling_planner.mail_action_receipts FOR ALL TO rakazo_app USING (owner_user_id=nullif(current_setting('app.user_id',true),'')) WITH CHECK (owner_user_id=nullif(current_setting('app.user_id',true),''));


COMMIT;
