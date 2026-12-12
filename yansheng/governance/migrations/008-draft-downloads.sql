BEGIN;
CREATE TABLE torchling_governance.draft_downloads (
 token_digest text PRIMARY KEY, draft_id uuid NOT NULL REFERENCES torchling_governance.project_drafts,
 expires_at timestamptz NOT NULL
);
CREATE TABLE torchling_governance.download_audit (
 trace_id uuid PRIMARY KEY, user_id text NOT NULL, operation text NOT NULL, reason text NOT NULL,
 draft_id uuid, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER immutable_download_audit BEFORE UPDATE OR DELETE OR TRUNCATE ON torchling_governance.download_audit
 FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.reject_event_change();
COMMIT;
