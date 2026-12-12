BEGIN;
CREATE TABLE torchling_governance.rakazo_organization_binding (
    organization_id text PRIMARY KEY REFERENCES torchling_governance.organizations,
    platform_organization_id text NOT NULL UNIQUE CHECK (btrim(platform_organization_id) <> '')
);
CREATE TABLE torchling_governance.bot_draft_jobs (
    trace_id uuid PRIMARY KEY,
    grant_id uuid NOT NULL REFERENCES torchling_governance.project_grants,
    bot_id text NOT NULL,
    user_id text NOT NULL,
    key_id text NOT NULL,
    space_id text NOT NULL,
    project_id text NOT NULL,
    task_id text NOT NULL,
    revision bigint NOT NULL,
    epoch bigint NOT NULL,
    body text,
    state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','denied','written')),
    queued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK ((state='queued') = (body IS NOT NULL))
);
CREATE INDEX pending_bot_drafts ON torchling_governance.bot_draft_jobs(queued_at,trace_id) WHERE state='queued';
CREATE TABLE torchling_governance.project_drafts (
    trace_id uuid PRIMARY KEY REFERENCES torchling_governance.bot_draft_jobs,
    project_id text NOT NULL, task_id text NOT NULL, body text NOT NULL
);
CREATE TABLE torchling_governance.bot_draft_audit (
    trace_id uuid NOT NULL, phase text NOT NULL CHECK (phase IN ('enqueue','write')),
    grant_id uuid NOT NULL, bot_id text NOT NULL, reason text NOT NULL,
    revision bigint, epoch bigint, policy_version text NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(trace_id,phase)
);
CREATE TRIGGER immutable_draft_audit BEFORE UPDATE OR DELETE OR TRUNCATE
    ON torchling_governance.bot_draft_audit FOR EACH STATEMENT
    EXECUTE FUNCTION torchling_governance.reject_event_change();
COMMIT;
