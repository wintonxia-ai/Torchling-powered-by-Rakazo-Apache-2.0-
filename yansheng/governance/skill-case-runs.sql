CREATE TABLE IF NOT EXISTS torchling_governance.skill_case_runs(
 id uuid PRIMARY KEY,org text NOT NULL,uid text NOT NULL,space text NOT NULL,bot text NOT NULL,
 skill text NOT NULL,version text NOT NULL,digest text NOT NULL,case_id text NOT NULL,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','failed','ready')),
 model text,output text,sha256 text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_skill_case ON torchling_governance.skill_case_runs(org,uid,space,skill,version,case_id) WHERE state IN ('queued','running');
CREATE INDEX IF NOT EXISTS skill_cases_queue ON torchling_governance.skill_case_runs(created_at) WHERE state='queued';

-- Keep earlier manual decisions readable. New tested passes must identify the run.
ALTER TABLE torchling_governance.skill_center_events
  ADD COLUMN IF NOT EXISTS test_run uuid REFERENCES torchling_governance.skill_case_runs(id),
  ADD COLUMN IF NOT EXISTS output_hash text,
  ADD COLUMN IF NOT EXISTS test_evidence jsonb;
