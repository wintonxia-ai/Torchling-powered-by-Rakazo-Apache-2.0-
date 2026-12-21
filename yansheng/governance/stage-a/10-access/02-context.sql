BEGIN;
SET LOCAL lock_timeout = '4s';
CREATE TABLE IF NOT EXISTS torchling_governance.a_context_pin (
  org text NOT NULL,
  space_id text NOT NULL,
  bot_id text NOT NULL,
  subject_id text NOT NULL,
  dispatch_id text NOT NULL,
  step_key text NOT NULL,
  work_id text NOT NULL,
  source_task text NOT NULL,
  primary_ref text NOT NULL,
  aux_refs text[] NOT NULL,
  skill_refs text[] NOT NULL,
  workflow_ref text,
  review_ref text NOT NULL,
  goal_rev bigint NOT NULL,
  criteria_rev bigint NOT NULL,
  personality_ref text NOT NULL,
  path text NOT NULL,
  root_id text NOT NULL,
  ancestor_ids text[] NOT NULL,
  digest text NOT NULL,
  PRIMARY KEY (org, space_id, dispatch_id, bot_id, step_key)
);
CREATE INDEX IF NOT EXISTS a_context_work
  ON torchling_governance.a_context_pin (org, space_id, bot_id, work_id);
ALTER TABLE torchling_governance.a_context_pin ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_context_pin FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant ON torchling_governance.a_context_pin;
CREATE POLICY tenant ON torchling_governance.a_context_pin TO rakazo_app
  USING (
    org = nullif(current_setting('app.org_id', true), '')
    AND space_id = nullif(current_setting('app.space_id', true), '')
    AND subject_id = nullif(current_setting('app.user_id', true), '')
  )
  WITH CHECK (
    org = nullif(current_setting('app.org_id', true), '')
    AND space_id = nullif(current_setting('app.space_id', true), '')
    AND subject_id = nullif(current_setting('app.user_id', true), '')
  );
REVOKE ALL ON torchling_governance.a_context_pin FROM PUBLIC, rakazo_app;
GRANT SELECT, INSERT ON torchling_governance.a_context_pin TO rakazo_app;
COMMIT;
