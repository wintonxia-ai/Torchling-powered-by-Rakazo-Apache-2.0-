BEGIN;
CREATE TABLE torchling_governance.task_access_events (
  trace_id uuid PRIMARY KEY, native_task_id text NOT NULL,
  grant_id uuid NOT NULL REFERENCES torchling_governance.project_grants,
  user_id text NOT NULL, operation text NOT NULL,
  reason text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX task_access_history ON torchling_governance.task_access_events(native_task_id,recorded_at);
CREATE TRIGGER immutable_task_access BEFORE UPDATE OR DELETE OR TRUNCATE ON torchling_governance.task_access_events
  FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.reject_event_change();
COMMIT;
