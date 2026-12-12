BEGIN;
-- The trusted scheduler binds a native task to an approved project task.
-- No model-facing route can create or replace this record.
CREATE TABLE torchling_governance.chat_task_grants (
    native_task_id text PRIMARY KEY,
    grant_id uuid NOT NULL REFERENCES torchling_governance.project_grants,
    revision bigint NOT NULL CHECK(revision > 0),
    epoch bigint NOT NULL CHECK(epoch >= 0)
);
CREATE TRIGGER immutable_task_binding BEFORE UPDATE OR DELETE OR TRUNCATE
    ON torchling_governance.chat_task_grants FOR EACH STATEMENT
    EXECUTE FUNCTION torchling_governance.reject_event_change();

CREATE TABLE torchling_governance.chat_tool_events (
    event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    trace_id uuid NOT NULL, run_id text NOT NULL, execution_id text NOT NULL,
    bot_id text NOT NULL, native_task_id text NOT NULL, tool text NOT NULL,
    reason text NOT NULL, request_digest text, grant_id uuid, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX chat_tool_trace ON torchling_governance.chat_tool_events(trace_id);
CREATE UNIQUE INDEX chat_call_queued_once ON torchling_governance.chat_tool_events(run_id,execution_id)
    WHERE reason='QUEUED';
CREATE TRIGGER immutable_chat_tool_audit BEFORE UPDATE OR DELETE OR TRUNCATE
    ON torchling_governance.chat_tool_events FOR EACH STATEMENT
    EXECUTE FUNCTION torchling_governance.reject_event_change();
COMMIT;
