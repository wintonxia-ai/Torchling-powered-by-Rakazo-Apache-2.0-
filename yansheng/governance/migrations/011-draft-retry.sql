BEGIN;
ALTER TABLE torchling_governance.bot_draft_jobs
  ADD COLUMN attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  ADD COLUMN claim_id uuid,
  ADD COLUMN available_at timestamptz NOT NULL DEFAULT '-infinity';
CREATE TABLE torchling_governance.draft_attempt_events (
  trace_id uuid NOT NULL REFERENCES torchling_governance.bot_draft_jobs,
  attempt integer NOT NULL CHECK (attempt BETWEEN 1 AND 3),
  reason text NOT NULL CHECK (reason IN ('LOCK_TIMEOUT','DEADLOCK')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(trace_id,attempt)
);
CREATE TRIGGER immutable_draft_attempt BEFORE UPDATE OR DELETE OR TRUNCATE ON torchling_governance.draft_attempt_events
  FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.reject_event_change();
COMMIT;
