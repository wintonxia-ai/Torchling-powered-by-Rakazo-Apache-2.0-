-- Run as tlowner after 01a and organization/decision-target.sql. Outside the frozen Stage A sequence.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='4s';
DO $$
BEGIN
 IF current_user <> 'tlowner' OR NOT EXISTS (
   SELECT FROM pg_roles WHERE rolname='rakazo_app' AND NOT rolsuper AND NOT rolbypassrls
 ) OR pg_has_role('rakazo_app', current_user, 'MEMBER') OR NOT EXISTS (
   SELECT FROM pg_policy WHERE polrelid='torchling_governance.a_w5_work_decisions'::regclass
   AND polname='w5_answer_target_only' AND NOT polpermissive AND polcmd='w'
 ) THEN RAISE insufficient_privilege; END IF;
END $$;

CREATE TABLE IF NOT EXISTS torchling_governance.a_ai_meetings (
 org_id text NOT NULL, space_id text NOT NULL, meeting_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 140), topic_key text NOT NULL,
 template_kind text NOT NULL CHECK(template_kind IN ('expert_panel','red_blue_review','blind_vote')),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','scheduled','running','paused','closed','canceled')),
 close_reason text, advisory_only boolean NOT NULL DEFAULT true, forbidden_actions_jsonb jsonb NOT NULL DEFAULT '[]',
 source_host_kind text NOT NULL CHECK(source_host_kind IN ('workbench','service_message')),
 source_thread_id text NOT NULL, source_message_id text NOT NULL, linked_work_id uuid, linked_doc_ref_jsonb jsonb,
 host_user_id text NOT NULL, decision_owner_user_id text NOT NULL, producer_bot_id text,
 max_rounds int NOT NULL DEFAULT 2 CHECK(max_rounds BETWEEN 1 AND 3),
 current_round int NOT NULL DEFAULT 0 CHECK(current_round BETWEEN 0 AND max_rounds),
 max_cost_micros bigint NOT NULL CHECK(max_cost_micros BETWEEN 1 AND 9007199254740991),
 spent_cost_micros bigint NOT NULL DEFAULT 0 CHECK(spent_cost_micros BETWEEN 0 AND max_cost_micros),
 reserved_cost_micros bigint NOT NULL DEFAULT 0 CHECK(reserved_cost_micros>=0 AND spent_cost_micros+reserved_cost_micros<=max_cost_micros),
 run_epoch int NOT NULL DEFAULT 0,
 allow_nested_meeting boolean NOT NULL DEFAULT false CHECK(NOT allow_nested_meeting),
 pause_state text, minutes_status text NOT NULL DEFAULT 'none' CHECK(minutes_status IN ('none','pending','ready','failed')),
 minutes_jsonb jsonb, minutes_revision int NOT NULL DEFAULT 0, minutes_history jsonb NOT NULL DEFAULT '[]',
 idempotency_key text NOT NULL, request_hash text NOT NULL, version integer NOT NULL DEFAULT 1,
 mode text CHECK(mode IN ('autonomous','interactive')), unsealed_round int NOT NULL DEFAULT 0 CHECK(unsealed_round BETWEEN 0 AND current_round),
 vote_threshold int CHECK(vote_threshold BETWEEN 1 AND 5), reconsider_id uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(org_id,space_id,meeting_id), UNIQUE(org_id,space_id,host_user_id,idempotency_key),
 CHECK(advisory_only OR linked_work_id IS NOT NULL),
 CHECK((status='paused')=(pause_state IS NOT NULL)),
 CHECK((template_kind='blind_vote')=(vote_threshold IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS meeting_topic ON torchling_governance.a_ai_meetings(org_id,space_id,topic_key);
CREATE TABLE IF NOT EXISTS torchling_governance.a_ai_meeting_participants (
 org_id text NOT NULL, space_id text NOT NULL, meeting_id uuid NOT NULL,
 participant_kind text NOT NULL CHECK(participant_kind IN ('user','bot')), participant_id text NOT NULL,
 role text NOT NULL CHECK(role IN ('host','proposer','challenger','expert','voter','observer')),
 status text NOT NULL DEFAULT 'invited' CHECK(status IN ('invited','pending','submitted','absent','failed','removed')),
 exposed_at_round int CHECK(exposed_at_round BETWEEN 1 AND 3), removed_at timestamptz,
 PRIMARY KEY(meeting_id,participant_kind,participant_id),
 FOREIGN KEY(org_id,space_id,meeting_id) REFERENCES torchling_governance.a_ai_meetings(org_id,space_id,meeting_id),
 CHECK((removed_at IS NOT NULL)=(status='removed')), CHECK(role<>'host' OR participant_kind='user')
);
CREATE TABLE IF NOT EXISTS torchling_governance.a_ai_meeting_entries (
 org_id text NOT NULL, space_id text NOT NULL, meeting_id uuid NOT NULL, entry_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 round_no int NOT NULL CHECK(round_no BETWEEN 1 AND 3), phase text NOT NULL CHECK(phase IN ('sealed','public','synthesis')),
 author_kind text NOT NULL, author_id text NOT NULL,
 entry_kind text NOT NULL CHECK(entry_kind IN ('opinion','claim','rebuttal','vote','human_intervention','evidence_note')),
 body_text text NOT NULL CHECK(length(btrim(body_text)) BETWEEN 1 AND 6000),
 body_sha256 text NOT NULL,
 visibility text NOT NULL CHECK(visibility IN ('sealed','unsealed')), evidence_refs_jsonb jsonb NOT NULL DEFAULT '[]',
 doc_version_seen text, idempotency_key text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(meeting_id,idempotency_key), CHECK(phase='sealed' OR visibility='unsealed'),
 FOREIGN KEY(org_id,space_id,meeting_id) REFERENCES torchling_governance.a_ai_meetings(org_id,space_id,meeting_id),
 FOREIGN KEY(meeting_id,author_kind,author_id) REFERENCES torchling_governance.a_ai_meeting_participants(meeting_id,participant_kind,participant_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS meeting_blind_once ON torchling_governance.a_ai_meeting_entries(meeting_id,round_no,author_kind,author_id) WHERE phase='sealed';
CREATE TABLE IF NOT EXISTS torchling_governance.a_ai_meeting_decisions (
 org_id text NOT NULL, space_id text NOT NULL, meeting_id uuid NOT NULL,
 meeting_decision_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), decision_no int NOT NULL CHECK(decision_no>0),
 topic_key text NOT NULL, effect_kind text NOT NULL CHECK(effect_kind IN ('advisory_only','requires_approval')),
 summary text NOT NULL, dissent_jsonb jsonb NOT NULL DEFAULT '[]', evidence_refs_jsonb jsonb NOT NULL DEFAULT '[]',
 doc_version_locked text, work_decision_id uuid UNIQUE REFERENCES torchling_governance.a_w5_work_decisions(decision_id),
 supersedes_decision_id uuid REFERENCES torchling_governance.a_ai_meeting_decisions(meeting_decision_id),
 status text NOT NULL CHECK(status IN ('draft','advisory_delivered','pending_approval','approved','rejected','superseded')),
 idempotency_key text NOT NULL, request_hash text NOT NULL, UNIQUE(meeting_id,idempotency_key), UNIQUE(meeting_id,decision_no),
 FOREIGN KEY(org_id,space_id,meeting_id) REFERENCES torchling_governance.a_ai_meetings(org_id,space_id,meeting_id),
 CHECK((effect_kind='advisory_only' AND status IN ('advisory_delivered','superseded') AND work_decision_id IS NULL)
    OR (effect_kind='requires_approval' AND status IN ('draft','pending_approval','approved','rejected','superseded') AND (status='draft')=(work_decision_id IS NULL)))
);

-- Only the owner helpers inspect the seat list across meetings. Their policy has no recursive references.
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['a_ai_meetings','a_ai_meeting_participants','a_ai_meeting_entries','a_ai_meeting_decisions'] LOOP
   EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE torchling_governance.%I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('REVOKE ALL ON torchling_governance.%I FROM PUBLIC,rakazo_app',t);
   EXECUTE format('GRANT SELECT ON torchling_governance.%I TO rakazo_app',t);
   EXECUTE format('DROP POLICY IF EXISTS meeting_internal ON torchling_governance.%I',t);
   EXECUTE format($pol$CREATE POLICY meeting_internal ON torchling_governance.%I FOR SELECT TO tlowner USING (
     current_setting('app.rls_bypass',true)='off' AND org_id=current_setting('app.org_id',true)
     AND space_id=current_setting('app.space_id',true))$pol$,t);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.meeting_actor() RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT nullif(current_setting('app.user_id',true),'') WHERE current_setting('app.rls_bypass',true)='off'
 AND coalesce(current_setting('app.exec_bot_id',true),'')=''
 AND EXISTS(SELECT FROM public.space_members sm JOIN public.member mm USING("organizationId","userId") JOIN public."user" u ON u.id=mm."userId"
  WHERE sm."userId"=current_setting('app.user_id',true) AND sm."organizationId"=current_setting('app.org_id',true)
  AND sm."spaceId"=current_setting('app.space_id',true) AND mm.role IN ('owner','admin','member') AND u."deactivatedAt" IS NULL)
$$;
CREATE OR REPLACE FUNCTION torchling_governance.meeting_seat(mid uuid, uid text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(CASE WHEN removed_at IS NOT NULL THEN 'removed' ELSE role END,'removed') FROM torchling_governance.a_ai_meeting_participants
 WHERE meeting_id=mid AND participant_kind='user' AND participant_id=uid
 AND org_id = nullif(current_setting('app.org_id', true), '')
 AND space_id = nullif(current_setting('app.space_id', true), '')
 AND current_setting('app.rls_bypass', true) = 'off'
 AND uid=current_setting('app.user_id',true)
$$;
CREATE OR REPLACE FUNCTION torchling_governance.meeting_exposed(topic text,bot text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM torchling_governance.a_ai_meeting_participants p
 JOIN torchling_governance.a_ai_meetings m USING(org_id,space_id,meeting_id)
 WHERE m.topic_key=topic AND p.participant_kind='bot' AND p.participant_id=bot AND p.exposed_at_round IS NOT NULL
 AND m.org_id = nullif(current_setting('app.org_id', true), '')
 AND m.space_id = nullif(current_setting('app.space_id', true), '')
 AND current_setting('app.rls_bypass', true) = 'off')
$$;
REVOKE ALL ON FUNCTION torchling_governance.meeting_actor(),torchling_governance.meeting_seat(uuid,text),torchling_governance.meeting_exposed(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.meeting_actor(),torchling_governance.meeting_seat(uuid,text),torchling_governance.meeting_exposed(text,text) TO rakazo_app;

DROP POLICY IF EXISTS meeting_read ON torchling_governance.a_ai_meetings;
CREATE POLICY meeting_read ON torchling_governance.a_ai_meetings FOR SELECT TO rakazo_app USING (
 org_id=current_setting('app.org_id',true) AND space_id=current_setting('app.space_id',true)
 AND torchling_governance.meeting_actor() IS NOT NULL AND torchling_governance.meeting_seat(meeting_id,torchling_governance.meeting_actor()) IS DISTINCT FROM 'removed' AND (
 host_user_id=torchling_governance.meeting_actor() OR torchling_governance.meeting_seat(meeting_id,torchling_governance.meeting_actor()) IS NOT NULL
 OR EXISTS(SELECT FROM public.space_members sm WHERE sm."organizationId"=org_id AND sm."spaceId"=space_id AND sm."userId"=torchling_governance.meeting_actor() AND sm.role='owner')
 ));
DROP POLICY IF EXISTS meeting_create ON torchling_governance.a_ai_meetings;
CREATE POLICY meeting_create ON torchling_governance.a_ai_meetings FOR INSERT TO rakazo_app WITH CHECK (
 org_id=current_setting('app.org_id',true) AND space_id=current_setting('app.space_id',true)
 AND host_user_id=torchling_governance.meeting_actor() AND status='draft' AND version=1);
DROP POLICY IF EXISTS meeting_control ON torchling_governance.a_ai_meetings;
CREATE POLICY meeting_control ON torchling_governance.a_ai_meetings FOR UPDATE TO rakazo_app USING (
 org_id=current_setting('app.org_id',true) AND space_id=current_setting('app.space_id',true)
 AND torchling_governance.meeting_actor() IN(host_user_id,decision_owner_user_id));
GRANT INSERT(org_id,space_id,title,topic_key,template_kind,advisory_only,forbidden_actions_jsonb,source_host_kind,source_thread_id,source_message_id,linked_work_id,linked_doc_ref_jsonb,host_user_id,decision_owner_user_id,producer_bot_id,max_rounds,max_cost_micros,idempotency_key,request_hash,vote_threshold,reconsider_id),
 UPDATE(status,close_reason,pause_state,mode,current_round,spent_cost_micros,reserved_cost_micros,run_epoch,minutes_status,minutes_jsonb,minutes_revision,minutes_history,version)
 ON torchling_governance.a_ai_meetings TO rakazo_app;

DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['a_ai_meeting_participants','a_ai_meeting_entries','a_ai_meeting_decisions'] LOOP
  EXECUTE format('DROP POLICY IF EXISTS meeting_read ON torchling_governance.%I',t);
  EXECUTE format($pol$CREATE POLICY meeting_read ON torchling_governance.%I FOR SELECT TO rakazo_app
   USING (EXISTS(SELECT FROM torchling_governance.a_ai_meetings m WHERE m.meeting_id=%I.meeting_id) %s)$pol$,t,t,
   CASE WHEN t='a_ai_meeting_entries' THEN $cond$ AND (visibility='unsealed' OR (author_kind='user' AND author_id=torchling_governance.meeting_actor()))$cond$ ELSE '' END);
  IF t<>'a_ai_meeting_entries' THEN
   EXECUTE format('DROP POLICY IF EXISTS meeting_add ON torchling_governance.%I',t);
   EXECUTE format($pol$CREATE POLICY meeting_add ON torchling_governance.%I FOR INSERT TO rakazo_app
    WITH CHECK(EXISTS(SELECT FROM torchling_governance.a_ai_meetings m WHERE m.meeting_id=%I.meeting_id
    AND torchling_governance.meeting_actor() IN(m.host_user_id,m.decision_owner_user_id) %s))$pol$,t,t,
    CASE WHEN t='a_ai_meeting_participants' THEN 'AND m.status=''draft''' ELSE
    $cond$ AND m.topic_key=a_ai_meeting_decisions.topic_key AND m.advisory_only=(effect_kind='advisory_only')
     AND m.status='closed' AND (a_ai_meeting_decisions.status='advisory_delivered' OR a_ai_meeting_decisions.status='pending_approval' AND EXISTS(
      SELECT FROM torchling_governance.a_w5_work_decisions w WHERE w.decision_id=work_decision_id
      AND w.org_id=m.org_id AND w.space_id=m.space_id AND w.work_item_id=m.linked_work_id
      AND w.target_user_id=m.decision_owner_user_id AND w.idempotency_key='meeting:'||meeting_decision_id))$cond$ END);
   EXECUTE format('DROP POLICY IF EXISTS meeting_change ON torchling_governance.%I',t);
   EXECUTE format($pol$CREATE POLICY meeting_change ON torchling_governance.%I FOR UPDATE TO rakazo_app USING (
    EXISTS(SELECT FROM torchling_governance.a_ai_meetings m WHERE m.meeting_id=%I.meeting_id
    AND torchling_governance.meeting_actor() IN(m.host_user_id,m.decision_owner_user_id)))$pol$,t,t);
  END IF;
 END LOOP;
END $$;
GRANT INSERT(org_id,space_id,meeting_id,participant_kind,participant_id,role),UPDATE(status,removed_at)
 ON torchling_governance.a_ai_meeting_participants TO rakazo_app;
GRANT INSERT(org_id,space_id,meeting_id,entry_id,round_no,phase,author_kind,author_id,entry_kind,body_text,visibility,evidence_refs_jsonb,doc_version_seen,idempotency_key)
 ON torchling_governance.a_ai_meeting_entries TO rakazo_app;
GRANT INSERT(org_id,space_id,meeting_id,meeting_decision_id,decision_no,topic_key,effect_kind,summary,dissent_jsonb,evidence_refs_jsonb,doc_version_locked,work_decision_id,supersedes_decision_id,status,idempotency_key,request_hash),UPDATE(status)
 ON torchling_governance.a_ai_meeting_decisions TO rakazo_app;

DROP POLICY IF EXISTS meeting_write ON torchling_governance.a_ai_meeting_entries;
CREATE POLICY meeting_write ON torchling_governance.a_ai_meeting_entries FOR INSERT TO rakazo_app WITH CHECK (
 EXISTS(SELECT FROM torchling_governance.a_ai_meetings m JOIN torchling_governance.a_ai_meeting_participants p USING(meeting_id)
  WHERE m.meeting_id=a_ai_meeting_entries.meeting_id AND m.current_round=round_no
  AND p.participant_id=author_id AND p.participant_kind=author_kind AND p.removed_at IS NULL AND p.role<>'observer'
  AND ((author_kind='user' AND author_id=torchling_governance.meeting_actor() AND m.status IN ('running','paused')
    AND entry_kind IN ('human_intervention','evidence_note') AND phase='public')
   OR (author_kind='bot' AND torchling_governance.meeting_actor() IN(m.host_user_id,m.decision_owner_user_id)
    AND m.status='running' AND p.status='pending' AND m.unsealed_round<round_no
    AND ((round_no=1 AND phase='sealed' AND visibility='sealed' AND p.exposed_at_round IS NULL
     AND NOT torchling_governance.meeting_exposed(m.topic_key,author_id))
     OR (round_no>1 AND phase='public' AND m.template_kind<>'blind_vote'))))
 ));

CREATE OR REPLACE FUNCTION torchling_governance.meeting_invariants() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE m torchling_governance.a_ai_meetings%ROWTYPE;
BEGIN
 IF TG_TABLE_NAME='a_ai_meeting_entries' THEN
   NEW.body_sha256:=encode(sha256(convert_to(NEW.body_text,'UTF8')),'hex');
 ELSIF TG_TABLE_NAME='a_ai_meetings' THEN
   IF NEW.version<>OLD.version+1 OR NEW.current_round<OLD.current_round OR NEW.current_round>OLD.current_round+1
    OR (OLD.status IN ('closed','canceled') AND (NEW.status<>OLD.status OR NEW.current_round<>OLD.current_round))
    OR NEW.spent_cost_micros<OLD.spent_cost_micros THEN RAISE insufficient_privilege; END IF;
 ELSIF TG_TABLE_NAME='a_ai_meeting_participants' THEN
   SELECT * INTO STRICT m FROM torchling_governance.a_ai_meetings WHERE meeting_id=NEW.meeting_id;
   IF TG_OP='UPDATE' AND (OLD.removed_at IS NOT NULL OR
    (OLD.exposed_at_round IS NOT NULL AND NEW.exposed_at_round IS DISTINCT FROM OLD.exposed_at_round)) THEN RAISE insufficient_privilege; END IF;
   IF NEW.participant_kind='user' AND NEW.removed_at IS NOT NULL AND NEW.participant_id IN (m.host_user_id,m.decision_owner_user_id)
     THEN RAISE insufficient_privilege; END IF;
   IF NEW.participant_kind='bot' AND TG_OP='INSERT' AND NEW.role<>'observer' AND
     (torchling_governance.meeting_exposed(m.topic_key,NEW.participant_id) OR
      (m.producer_bot_id=NEW.participant_id AND NEW.role<>'proposer')) THEN RAISE insufficient_privilege; END IF;
 ELSE
   IF NEW.status='superseded' AND OLD.status IN ('approved','advisory_delivered') AND EXISTS(
    SELECT FROM torchling_governance.a_ai_meeting_decisions d WHERE d.supersedes_decision_id=OLD.meeting_decision_id
    AND d.status IN ('approved','advisory_delivered') AND d.topic_key=OLD.topic_key) THEN RETURN NEW; END IF;
   IF OLD.status<>'pending_approval' OR NOT EXISTS(
    SELECT FROM torchling_governance.a_w5_work_decisions w WHERE w.decision_id=OLD.work_decision_id
    AND w.status='answered' AND w.answered_by=w.target_user_id AND
    NEW.status=CASE WHEN w.selected_option_index=0 THEN 'approved' ELSE 'rejected' END
   ) THEN RAISE insufficient_privilege; END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.meeting_invariants() FROM PUBLIC;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['a_ai_meetings','a_ai_meeting_participants','a_ai_meeting_entries','a_ai_meeting_decisions'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS meeting_guard ON torchling_governance.%I',t);
  EXECUTE format('CREATE TRIGGER meeting_guard BEFORE %s ON torchling_governance.%I FOR EACH ROW EXECUTE FUNCTION torchling_governance.meeting_invariants()',
   CASE t WHEN 'a_ai_meeting_entries' THEN 'INSERT' WHEN 'a_ai_meeting_participants' THEN 'INSERT OR UPDATE' ELSE 'UPDATE' END,t);
 END LOOP;
END $$;

-- A controller can request an atomic reveal but cannot read any sealed text in that role.
GRANT USAGE ON SCHEMA torchling_governance TO rakazo_app;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['a_ai_meetings','a_ai_meeting_participants','a_ai_meeting_entries'] LOOP
  EXECUTE format('DROP POLICY IF EXISTS meeting_unseal ON torchling_governance.%I',t);
  EXECUTE format($pol$CREATE POLICY meeting_unseal ON torchling_governance.%I FOR UPDATE TO tlowner
   USING(org_id=current_setting('app.org_id',true) AND space_id=current_setting('app.space_id',true)
   AND current_setting('app.rls_bypass',true)='off')$pol$,t);
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION torchling_governance.meeting_unseal(mid uuid, expected int) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE m torchling_governance.a_ai_meetings%ROWTYPE;
BEGIN
 SELECT * INTO STRICT m FROM torchling_governance.a_ai_meetings
 WHERE meeting_id=mid AND version=expected AND status IN ('running','paused') AND current_round>unsealed_round
 AND org_id = nullif(current_setting('app.org_id', true), '')
 AND space_id = nullif(current_setting('app.space_id', true), '')
 AND current_setting('app.rls_bypass', true) = 'off'
 AND torchling_governance.meeting_actor() IN (host_user_id, decision_owner_user_id) FOR UPDATE;
 IF EXISTS(SELECT FROM torchling_governance.a_ai_meeting_participants
   WHERE meeting_id=mid AND participant_kind='bot' AND status='pending'
   AND org_id = nullif(current_setting('app.org_id', true), '')
   AND space_id = nullif(current_setting('app.space_id', true), '')
   AND current_setting('app.rls_bypass', true) = 'off')
 THEN RAISE insufficient_privilege; END IF;
 UPDATE torchling_governance.a_ai_meeting_entries SET visibility='unsealed'
 WHERE meeting_id=mid AND round_no=m.current_round AND visibility='sealed'
 AND org_id = nullif(current_setting('app.org_id', true), '')
 AND space_id = nullif(current_setting('app.space_id', true), '')
 AND current_setting('app.rls_bypass', true) = 'off';
 UPDATE torchling_governance.a_ai_meeting_participants SET exposed_at_round=m.current_round
 WHERE meeting_id=mid AND participant_kind='bot' AND exposed_at_round IS NULL AND removed_at IS NULL
 AND org_id = nullif(current_setting('app.org_id', true), '')
 AND space_id = nullif(current_setting('app.space_id', true), '')
 AND current_setting('app.rls_bypass', true) = 'off';
 UPDATE torchling_governance.a_ai_meetings SET unsealed_round=current_round,version=version+1
 WHERE meeting_id=mid
 AND org_id = nullif(current_setting('app.org_id', true), '')
 AND space_id = nullif(current_setting('app.space_id', true), '')
 AND current_setting('app.rls_bypass', true) = 'off';
END $$;
REVOKE ALL ON FUNCTION torchling_governance.meeting_unseal(uuid,int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.meeting_unseal(uuid,int) TO rakazo_app;
COMMIT;
