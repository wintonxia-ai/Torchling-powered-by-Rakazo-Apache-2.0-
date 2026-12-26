-- Independent increment, as tlowner after 01a and the planner installation.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '4s';
DO $install$
BEGIN
  IF current_user <> 'tlowner' OR pg_has_role('rakazo_app','tlowner','MEMBER')
    OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rakazo_app' AND NOT rolsuper AND NOT rolbypassrls)
    OR NOT pg_try_advisory_xact_lock(1080,1)
  THEN RAISE insufficient_privilege; END IF;
END $install$;

CREATE TABLE IF NOT EXISTS torchling_governance.a_live_meetings (
  meeting_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL, space_id text NOT NULL,
  meeting_number text NOT NULL UNIQUE CHECK (meeting_number ~ '^[0-9]{9}$'),
  host_user_id text NOT NULL, title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 256),
  group_id text, calendar_event_id text, scheduled_at timestamptz,
  state text NOT NULL DEFAULT 'scheduled' CHECK (state IN ('scheduled','active','ended')),
  started_at timestamptz, ended_at timestamptz, minutes_file_id text,
  livekit_room_name text NOT NULL UNIQUE, room_sid text UNIQUE, stt_owner_id text UNIQUE,
  speaking_bot_id text, speaking_turn_id uuid,
  speaking_fencing_epoch bigint NOT NULL DEFAULT 0 CHECK (speaking_fencing_epoch >= 0),
  speaking_lock_expires_at timestamptz,
  request_key text NOT NULL,
  UNIQUE (org_id,space_id,host_user_id,request_key),
  UNIQUE (org_id,space_id,meeting_id),
  FOREIGN KEY(space_id,org_id) REFERENCES public.spaces(id,"organizationId"),
  CHECK ((state='ended')=(ended_at IS NOT NULL)),
  CHECK (state <> 'active' OR (room_sid IS NOT NULL AND stt_owner_id IS NOT NULL AND started_at IS NOT NULL)),
  CHECK (state <> 'ended' OR (stt_owner_id IS NULL AND speaking_bot_id IS NULL)),
  CHECK ((speaking_bot_id IS NULL)=(speaking_lock_expires_at IS NULL)
     AND (speaking_bot_id IS NULL)=(speaking_turn_id IS NULL))
);
CREATE TABLE IF NOT EXISTS torchling_governance.a_live_meeting_seats (
  seat_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL, space_id text NOT NULL, meeting_id uuid NOT NULL,
  seat_kind text NOT NULL CHECK (seat_kind IN ('human','bot')),
  user_id text, bot_id text, brought_by_user_id text NOT NULL,
  display_name text NOT NULL, session_hash text NOT NULL,
  identity_source text CHECK (identity_source IN ('torchlink','bot_email')),
  identity_fencing_epoch integer CHECK (identity_fencing_epoch >= 0),
  state text NOT NULL DEFAULT 'joining' CHECK (state IN
    ('joining','admitted','listening','queued','inferring','speaking','interrupted','evicted','left')),
  active_turn_id uuid, participant_sid text, track_sids text[] NOT NULL DEFAULT '{}',
  disconnected_at timestamptz, heartbeat_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id,space_id,meeting_id,seat_id),
  UNIQUE (meeting_id,seat_id,brought_by_user_id),
  FOREIGN KEY(org_id,space_id,meeting_id) REFERENCES torchling_governance.a_live_meetings(org_id,space_id,meeting_id),
  CHECK ((seat_kind='human' AND user_id IS NOT NULL AND user_id=brought_by_user_id
          AND bot_id IS NULL AND identity_source IS NULL AND identity_fencing_epoch IS NULL
          AND state IN ('joining','admitted','listening','evicted','left'))
      OR (seat_kind='bot' AND user_id IS NULL AND bot_id IS NOT NULL AND identity_source IS NOT NULL
          AND ((identity_source='torchlink')=(identity_fencing_epoch IS NOT NULL))))
);
CREATE UNIQUE INDEX IF NOT EXISTS live_one_per_owner ON torchling_governance.a_live_meeting_seats
  (meeting_id,seat_kind,brought_by_user_id) WHERE state NOT IN ('left','evicted');
CREATE UNIQUE INDEX IF NOT EXISTS live_one_per_bot ON torchling_governance.a_live_meeting_seats
  (meeting_id,bot_id) WHERE state NOT IN ('left','evicted') AND seat_kind='bot';
CREATE UNIQUE INDEX IF NOT EXISTS live_one_speaker ON torchling_governance.a_live_meeting_seats
  (meeting_id) WHERE state='speaking';

CREATE TABLE IF NOT EXISTS torchling_governance.a_live_meeting_transcripts (
  org_id text NOT NULL, space_id text NOT NULL, meeting_id uuid NOT NULL,
  seq bigint NOT NULL CHECK(seq>0), room_sid text NOT NULL, speaker_user_id text NOT NULL,
  speaker_name text NOT NULL, track_sid text NOT NULL, started_at_ms bigint NOT NULL,
  ended_at_ms bigint NOT NULL, text text NOT NULL CHECK(length(btrim(text)) BETWEEN 1 AND 65536),
  CHECK(started_at_ms>=0 AND ended_at_ms>started_at_ms),
  PRIMARY KEY (meeting_id,seq),
  FOREIGN KEY(org_id,space_id,meeting_id) REFERENCES torchling_governance.a_live_meetings(org_id,space_id,meeting_id)
);
CREATE TABLE IF NOT EXISTS torchling_governance.a_live_meeting_turns (
  org_id text NOT NULL, space_id text NOT NULL, meeting_id uuid NOT NULL,
  turn_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), seat_id uuid NOT NULL,
  owner_user_id text NOT NULL, session_hash text NOT NULL, idempotency_key text NOT NULL,
  publish_key text, delivery_mode text NOT NULL CHECK(delivery_mode IN ('private_preview','card_only','voice_and_card')),
  private_only boolean NOT NULL, tool_trace jsonb NOT NULL DEFAULT '[]', visual_card jsonb, spoken_summary text,
  speaking_fencing_epoch bigint, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  state text NOT NULL CHECK(state IN ('inferring','ready','speaking','completed','interrupted')),
  CHECK(private_only=(delivery_mode='private_preview')),
  UNIQUE (meeting_id,seat_id,idempotency_key),
  UNIQUE (meeting_id,seat_id,publish_key),
  FOREIGN KEY(org_id,space_id,meeting_id,seat_id)
    REFERENCES torchling_governance.a_live_meeting_seats(org_id,space_id,meeting_id,seat_id),
  FOREIGN KEY(meeting_id,seat_id,owner_user_id)
    REFERENCES torchling_governance.a_live_meeting_seats(meeting_id,seat_id,brought_by_user_id)
);
CREATE TABLE IF NOT EXISTS torchling_governance.a_live_meeting_decisions (
  decision_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL, space_id text NOT NULL, meeting_id uuid NOT NULL,
  title text NOT NULL, summary text NOT NULL,
  work_decision_id uuid NOT NULL UNIQUE, quick_work_id uuid UNIQUE REFERENCES torchling_planner.quick_work(id),
  FOREIGN KEY(org_id,space_id,meeting_id) REFERENCES torchling_governance.a_live_meetings(org_id,space_id,meeting_id),
  FOREIGN KEY(org_id,space_id,work_decision_id)
    REFERENCES torchling_governance.a_w5_work_decisions(org_id,space_id,decision_id)
);

CREATE OR REPLACE FUNCTION torchling_governance.live_seat_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
  IF NEW.brought_by_user_id IS DISTINCT FROM OLD.brought_by_user_id OR
     ROW(NEW.seat_id,NEW.meeting_id,NEW.org_id,NEW.space_id,NEW.user_id,NEW.bot_id,NEW.session_hash,
         NEW.identity_source,NEW.identity_fencing_epoch,NEW.seat_kind) IS DISTINCT FROM
     ROW(OLD.seat_id,OLD.meeting_id,OLD.org_id,OLD.space_id,OLD.user_id,OLD.bot_id,OLD.session_hash,
         OLD.identity_source,OLD.identity_fencing_epoch,OLD.seat_kind)
     OR (OLD.state IN ('left','evicted') AND NEW.state<>OLD.state)
  THEN RAISE EXCEPTION 'Immutable meeting seat' USING ERRCODE='23514'; END IF;
  IF NEW.state='evicted' AND OLD.state<>'evicted' THEN
    PERFORM pg_notify('a_live_meeting_revoke',json_build_object(
      'orgId',NEW.org_id,'spaceId',NEW.space_id,'meetingId',NEW.meeting_id,
      'seatId',NEW.seat_id,'botId',NEW.bot_id,'userId',NEW.brought_by_user_id,'reason','evicted')::text);
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS live_seat_immutable ON torchling_governance.a_live_meeting_seats;
CREATE TRIGGER live_seat_immutable BEFORE UPDATE ON torchling_governance.a_live_meeting_seats
  FOR EACH ROW EXECUTE FUNCTION torchling_governance.live_seat_guard();

-- RLS checks the destination state. A moderator cannot use that same
-- UPDATE to replace a public card, its trace, the delivery mode, or an epoch.
CREATE OR REPLACE FUNCTION torchling_governance.live_turn_moderation_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
  IF OLD.owner_user_id IS DISTINCT FROM current_setting('app.user_id',true)
     AND (OLD.private_only OR NEW.private_only OR NEW.state<>'interrupted'
       OR (to_jsonb(NEW)-'state') IS DISTINCT FROM (to_jsonb(OLD)-'state'))
  THEN RAISE insufficient_privilege; END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION torchling_governance.live_turn_moderation_guard() FROM PUBLIC;
DROP TRIGGER IF EXISTS live_turn_moderation ON torchling_governance.a_live_meeting_turns;
CREATE TRIGGER live_turn_moderation BEFORE UPDATE ON torchling_governance.a_live_meeting_turns
  FOR EACH ROW EXECUTE FUNCTION torchling_governance.live_turn_moderation_guard();

-- Only leaf policies reference rooms. Room reads depend on seats, never on turns.
CREATE OR REPLACE FUNCTION torchling_governance.live_actor(o text,s text) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT sm."userId" FROM public.space_members sm
 JOIN public.member m USING ("organizationId","userId")
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN public.spaces w ON w.id=sm."spaceId" AND w."organizationId"=sm."organizationId"
 WHERE current_setting('app.rls_bypass',true)='off' AND coalesce(current_setting('app.exec_bot_id',true),'')=''
   AND o=current_setting('app.org_id',true) AND s=current_setting('app.space_id',true)
   AND sm."organizationId"=o AND sm."spaceId"=s AND sm."userId"=current_setting('app.user_id',true)
   AND w."pausedAt" IS NULL AND w."deletingAt" IS NULL AND m.role IN ('owner','admin','member')
$f$;
CREATE OR REPLACE FUNCTION torchling_governance.live_attended(mid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT EXISTS(SELECT FROM torchling_governance.a_live_meeting_seats s
   WHERE s.meeting_id=mid AND s.seat_kind='human' AND s.user_id=current_setting('app.user_id',true)
     AND s.state IN ('listening','left','admitted'))
$f$;
REVOKE ALL ON FUNCTION torchling_governance.live_actor(text,text),torchling_governance.live_attended(uuid),
 torchling_governance.live_seat_guard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.live_actor(text,text),torchling_governance.live_attended(uuid) TO rakazo_app;

ALTER TABLE torchling_governance.a_live_meetings ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_live_meetings FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_live_meeting_seats ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_live_meeting_seats FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_live_meeting_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_live_meeting_turns FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_live_meeting_transcripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_live_meeting_transcripts FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_live_meeting_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_live_meeting_decisions FORCE ROW LEVEL SECURITY;

REVOKE ALL ON torchling_governance.a_live_meetings,torchling_governance.a_live_meeting_seats,
 torchling_governance.a_live_meeting_transcripts,torchling_governance.a_live_meeting_turns,
 torchling_governance.a_live_meeting_decisions FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT,UPDATE(state,started_at,ended_at,minutes_file_id,room_sid,stt_owner_id,
 speaking_bot_id,speaking_turn_id,speaking_lock_expires_at,speaking_fencing_epoch)
 ON torchling_governance.a_live_meetings TO rakazo_app;
GRANT SELECT,INSERT,UPDATE(state,active_turn_id,participant_sid,track_sids,disconnected_at,heartbeat_at)
 ON torchling_governance.a_live_meeting_seats TO rakazo_app;
GRANT SELECT,INSERT ON torchling_governance.a_live_meeting_transcripts TO rakazo_app;
GRANT SELECT,INSERT,UPDATE(state,delivery_mode,private_only,publish_key,tool_trace,visual_card,
 spoken_summary,speaking_fencing_epoch) ON torchling_governance.a_live_meeting_turns TO rakazo_app;
GRANT SELECT,INSERT,UPDATE(quick_work_id) ON torchling_governance.a_live_meeting_decisions TO rakazo_app;

DROP POLICY IF EXISTS live_rooms_read ON torchling_governance.a_live_meetings;
CREATE POLICY live_rooms_read ON torchling_governance.a_live_meetings FOR SELECT TO rakazo_app
 USING (torchling_governance.live_actor(org_id,space_id) IS NOT NULL
   AND (state<>'ended' OR torchling_governance.live_attended(meeting_id) OR host_user_id=current_setting('app.user_id',true)));
DROP POLICY IF EXISTS live_rooms_create ON torchling_governance.a_live_meetings;
CREATE POLICY live_rooms_create ON torchling_governance.a_live_meetings FOR INSERT TO rakazo_app
 WITH CHECK(host_user_id=torchling_governance.live_actor(org_id,space_id));
DROP POLICY IF EXISTS live_rooms_update ON torchling_governance.a_live_meetings;
CREATE POLICY live_rooms_update ON torchling_governance.a_live_meetings FOR UPDATE TO rakazo_app
 USING(torchling_governance.live_actor(org_id,space_id) IS NOT NULL)
 WITH CHECK(torchling_governance.live_actor(org_id,space_id) IS NOT NULL);
DROP POLICY IF EXISTS live_seats_read ON torchling_governance.a_live_meeting_seats;
CREATE POLICY live_seats_read ON torchling_governance.a_live_meeting_seats FOR SELECT TO rakazo_app
 USING(torchling_governance.live_actor(org_id,space_id) IS NOT NULL);
DROP POLICY IF EXISTS live_seats_join ON torchling_governance.a_live_meeting_seats;
CREATE POLICY live_seats_join ON torchling_governance.a_live_meeting_seats FOR INSERT TO rakazo_app
 WITH CHECK (brought_by_user_id=torchling_governance.live_actor(org_id,space_id)
   AND state='joining' AND EXISTS(SELECT FROM torchling_governance.a_live_meetings m
     WHERE m.meeting_id=a_live_meeting_seats.meeting_id AND m.state='active'));
DROP POLICY IF EXISTS live_seats_update ON torchling_governance.a_live_meeting_seats;
CREATE POLICY live_seats_update ON torchling_governance.a_live_meeting_seats FOR UPDATE TO rakazo_app
 USING(torchling_governance.live_actor(org_id,space_id) IS NOT NULL)
 WITH CHECK(torchling_governance.live_actor(org_id,space_id) IS NOT NULL);
DROP POLICY IF EXISTS live_finals_read ON torchling_governance.a_live_meeting_transcripts;
CREATE POLICY live_finals_read ON torchling_governance.a_live_meeting_transcripts FOR SELECT TO rakazo_app
 USING(torchling_governance.live_actor(org_id,space_id) IS NOT NULL AND torchling_governance.live_attended(meeting_id));
DROP POLICY IF EXISTS live_finals_append ON torchling_governance.a_live_meeting_transcripts;
CREATE POLICY live_finals_append ON torchling_governance.a_live_meeting_transcripts FOR INSERT TO rakazo_app
 WITH CHECK(torchling_governance.live_actor(org_id,space_id) IS NOT NULL
   AND EXISTS(SELECT FROM torchling_governance.a_live_meetings m WHERE m.meeting_id=a_live_meeting_transcripts.meeting_id
     AND m.state='active' AND m.room_sid=a_live_meeting_transcripts.room_sid)
   AND EXISTS(SELECT FROM torchling_governance.a_live_meeting_seats s WHERE s.meeting_id=a_live_meeting_transcripts.meeting_id
     AND s.user_id=speaker_user_id AND s.state='listening' AND s.disconnected_at IS NULL AND track_sid=ANY(s.track_sids)));
DROP POLICY IF EXISTS live_turns_read ON torchling_governance.a_live_meeting_turns;
CREATE POLICY live_turns_read ON torchling_governance.a_live_meeting_turns FOR SELECT TO rakazo_app
 USING((owner_user_id=torchling_governance.live_actor(org_id,space_id) AND torchling_governance.live_attended(meeting_id))
   OR (NOT private_only AND EXISTS (
     SELECT FROM torchling_governance.a_live_meetings m
     WHERE m.meeting_id=a_live_meeting_turns.meeting_id
       AND m.org_id=a_live_meeting_turns.org_id AND m.space_id=a_live_meeting_turns.space_id
       AND m.host_user_id=torchling_governance.live_actor(m.org_id,m.space_id))));
DROP POLICY IF EXISTS live_turns_create ON torchling_governance.a_live_meeting_turns;
CREATE POLICY live_turns_create ON torchling_governance.a_live_meeting_turns FOR INSERT TO rakazo_app
 WITH CHECK(owner_user_id=torchling_governance.live_actor(org_id,space_id) AND torchling_governance.live_attended(meeting_id));
DROP POLICY IF EXISTS live_turns_update ON torchling_governance.a_live_meeting_turns;
CREATE POLICY live_turns_update ON torchling_governance.a_live_meeting_turns FOR UPDATE TO rakazo_app
 USING(owner_user_id=torchling_governance.live_actor(org_id,space_id)
   OR (NOT private_only AND state IN ('inferring','ready','speaking') AND EXISTS (
     SELECT FROM torchling_governance.a_live_meetings m
     WHERE m.meeting_id=a_live_meeting_turns.meeting_id
       AND m.org_id=a_live_meeting_turns.org_id AND m.space_id=a_live_meeting_turns.space_id
       AND m.state='active' AND m.host_user_id=torchling_governance.live_actor(m.org_id,m.space_id))))
 WITH CHECK(owner_user_id=torchling_governance.live_actor(org_id,space_id)
   OR (NOT private_only AND state='interrupted' AND EXISTS (
     SELECT FROM torchling_governance.a_live_meetings m
     WHERE m.meeting_id=a_live_meeting_turns.meeting_id
       AND m.org_id=a_live_meeting_turns.org_id AND m.space_id=a_live_meeting_turns.space_id
       AND m.state='active' AND m.host_user_id=torchling_governance.live_actor(m.org_id,m.space_id))));
DROP POLICY IF EXISTS live_decisions_read ON torchling_governance.a_live_meeting_decisions;
CREATE POLICY live_decisions_read ON torchling_governance.a_live_meeting_decisions FOR SELECT TO rakazo_app
 USING(torchling_governance.live_actor(org_id,space_id) IS NOT NULL AND torchling_governance.live_attended(meeting_id));
DROP POLICY IF EXISTS live_decisions_create ON torchling_governance.a_live_meeting_decisions;
CREATE POLICY live_decisions_create ON torchling_governance.a_live_meeting_decisions FOR INSERT TO rakazo_app
 WITH CHECK(torchling_governance.live_actor(org_id,space_id) IS NOT NULL AND torchling_governance.live_attended(meeting_id));
DROP POLICY IF EXISTS live_decisions_link ON torchling_governance.a_live_meeting_decisions;
CREATE POLICY live_decisions_link ON torchling_governance.a_live_meeting_decisions FOR UPDATE TO rakazo_app
 USING(torchling_governance.live_actor(org_id,space_id) IS NOT NULL AND torchling_governance.live_attended(meeting_id))
 WITH CHECK(EXISTS (SELECT FROM torchling_planner.quick_work w WHERE w.id=quick_work_id
   AND w.org=org_id AND w.space_id=a_live_meeting_decisions.space_id));
COMMIT;
