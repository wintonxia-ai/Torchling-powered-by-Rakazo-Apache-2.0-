BEGIN;
CREATE TABLE torchling_governance.hold_authorities (
  human_id uuid NOT NULL REFERENCES torchling_governance.principals,
  role text NOT NULL CHECK(role IN ('governance_admin','project_lead','decision_owner')),
  project_id text NOT NULL,
  PRIMARY KEY(human_id,role,project_id),
  CHECK((role='project_lead')=(project_id<>''))
);
CREATE TABLE torchling_governance.hold_events (
  event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK(scope IN ('global','project','bot')), target text NOT NULL,
  version bigint NOT NULL, frozen boolean NOT NULL, reason text NOT NULL CHECK(btrim(reason)<>''),
  actor_id uuid NOT NULL REFERENCES torchling_governance.principals,
  approval_id uuid UNIQUE, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(scope,target,version)
);
CREATE TRIGGER immutable_hold_events BEFORE UPDATE OR DELETE OR TRUNCATE ON torchling_governance.hold_events
  FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.reject_event_change();
-- Receipt populated by the independent approval authority, never by the actor changing a hold.
CREATE TABLE torchling_governance.global_thaw_approvals (
  approval_id uuid PRIMARY KEY, frozen_event uuid NOT NULL REFERENCES torchling_governance.hold_events,
  approved_by uuid NOT NULL REFERENCES torchling_governance.principals,
  executor_id uuid NOT NULL REFERENCES torchling_governance.principals,
  expires_at timestamptz NOT NULL, CHECK(approved_by<>executor_id)
);
CREATE FUNCTION torchling_governance.execution_hold(project_arg text,bot_arg text) RETURNS text
LANGUAGE plpgsql VOLATILE AS $$
DECLARE s text; t text; held boolean;
BEGIN
  FOR s,t IN SELECT * FROM (VALUES ('global','yansheng'),('project',project_arg),('bot',bot_arg)) v(scope,target) LOOP
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('torchling/hold/'||s||'/'||t,0));
    SELECT frozen INTO held FROM torchling_governance.hold_events WHERE scope=s AND target=t ORDER BY version DESC LIMIT 1;
    IF held THEN RETURN upper(s)||'_FROZEN'; END IF;
  END LOOP;
  RETURN NULL;
END;$$;

CREATE FUNCTION torchling_governance.set_execution_hold(actor_arg uuid,scope_arg text,target_arg text,expected bigint,
  freeze_arg boolean,reason_arg text,approval_arg uuid DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE current_event torchling_governance.hold_events%ROWTYPE; result_id uuid;
BEGIN
  IF actor_arg IS NULL OR scope_arg IS NULL OR scope_arg NOT IN ('global','project','bot')
    OR target_arg IS NULL OR btrim(target_arg)='' OR (scope_arg='global' AND target_arg<>'yansheng')
    OR expected IS NULL OR expected<0 OR freeze_arg IS NULL OR reason_arg IS NULL OR btrim(reason_arg)=''
    THEN RAISE EXCEPTION 'INVALID_HOLD'; END IF;
  PERFORM 1 FROM torchling_governance.principals p JOIN torchling_governance.hold_authorities a ON a.human_id=p.principal_id
    WHERE p.principal_id=actor_arg AND p.kind='human' AND p.status='active'
    AND (a.role='governance_admin' OR (scope_arg='project' AND a.role='project_lead' AND a.project_id=target_arg))
    FOR SHARE OF p,a;
  IF NOT FOUND THEN RAISE EXCEPTION 'HOLD_SCOPE_DENIED'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('torchling/hold/'||scope_arg||'/'||target_arg,0));
  SELECT * INTO current_event FROM torchling_governance.hold_events WHERE scope=scope_arg AND target=target_arg ORDER BY version DESC LIMIT 1;
  IF coalesce(current_event.version,0)<>expected OR coalesce(current_event.frozen,false)=freeze_arg THEN RAISE EXCEPTION 'HOLD_STATE_CONFLICT'; END IF;
  IF scope_arg='global' AND NOT freeze_arg THEN
    PERFORM 1 FROM torchling_governance.global_thaw_approvals x
      JOIN torchling_governance.hold_authorities a ON a.human_id=x.approved_by AND a.role='decision_owner'
      JOIN torchling_governance.principals p ON p.principal_id=x.approved_by AND p.kind='human' AND p.status='active'
      WHERE x.approval_id=approval_arg AND x.executor_id=actor_arg AND x.frozen_event=current_event.event_id
      AND x.expires_at>clock_timestamp() FOR SHARE OF x,a,p;
    IF NOT FOUND THEN RAISE EXCEPTION 'INDEPENDENT_THAW_APPROVAL_REQUIRED'; END IF;
  ELSIF approval_arg IS NOT NULL THEN RAISE EXCEPTION 'UNEXPECTED_APPROVAL'; END IF;
  INSERT INTO torchling_governance.hold_events(scope,target,version,frozen,reason,actor_id,approval_id)
    VALUES(scope_arg,target_arg,expected+1,freeze_arg,reason_arg,actor_arg,approval_arg) RETURNING event_id INTO result_id;
  RETURN result_id;
END;$$;
REVOKE ALL ON FUNCTION torchling_governance.set_execution_hold(uuid,text,text,bigint,boolean,text,uuid) FROM PUBLIC;
COMMIT;
