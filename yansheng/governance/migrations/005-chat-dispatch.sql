BEGIN;
-- Bearer-authenticated intent; the normal chat transaction consumes it exactly once.
CREATE TABLE torchling_governance.chat_dispatch (
    id uuid PRIMARY KEY,
    grant_id uuid NOT NULL REFERENCES torchling_governance.project_grants,
    revision bigint NOT NULL, epoch bigint NOT NULL,
    user_id text NOT NULL, bot_id text NOT NULL, space_id text NOT NULL,
    prompt_digest text NOT NULL,
    expires_at timestamptz NOT NULL,
    native_task_id text UNIQUE REFERENCES torchling_governance.chat_task_grants(native_task_id)
);
COMMIT;
