BEGIN;
CREATE TABLE torchling_governance.hold_requests (
 trace_id uuid PRIMARY KEY, user_id text NOT NULL, scope text NOT NULL,target text NOT NULL,
 reason text NOT NULL,event_id uuid REFERENCES torchling_governance.hold_events,recorded_at timestamptz NOT NULL
);
CREATE TRIGGER immutable_hold_requests BEFORE UPDATE OR DELETE OR TRUNCATE ON torchling_governance.hold_requests
 FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.reject_event_change();
CREATE FUNCTION torchling_governance.current_hold_authority() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.scope='project' THEN
  PERFORM 1 FROM torchling_governance.hold_authorities WHERE human_id=NEW.actor_id AND role='governance_admin' FOR SHARE;
  IF NOT FOUND THEN
   PERFORM 1 FROM torchling_governance.project_sources WHERE project_id=NEW.target AND enabled AND owner_id=NEW.actor_id
    AND state='active' AND version=highest_seen AND valid_until>clock_timestamp() FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'HOLD_SCOPE_DENIED'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END;$$;
CREATE TRIGGER current_hold_authority BEFORE INSERT ON torchling_governance.hold_events
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.current_hold_authority();
COMMIT;
