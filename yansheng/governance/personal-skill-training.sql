CREATE TABLE IF NOT EXISTS torchling_governance.personal_skill_training (
 skill text PRIMARY KEY REFERENCES public.agent_skills(id) ON DELETE CASCADE,
 org text NOT NULL, uid text NOT NULL, space text NOT NULL, author_bot text, author_run text,
 roles text[] NOT NULL DEFAULT '{}', revision int NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS personal_skill_training_owner ON torchling_governance.personal_skill_training(org,uid,space);
ALTER TABLE torchling_governance.skill_case_runs ADD COLUMN IF NOT EXISTS native_skill text REFERENCES public.agent_skills(id) ON DELETE CASCADE;
ALTER TABLE torchling_governance.skill_case_runs ADD COLUMN IF NOT EXISTS practice_input text;
ALTER TABLE torchling_governance.skill_case_runs ADD COLUMN IF NOT EXISTS expected_output text;
ALTER TABLE torchling_governance.skill_case_runs ADD COLUMN IF NOT EXISTS evaluation text CHECK (evaluation IN ('pass','revise'));
CREATE INDEX IF NOT EXISTS personal_skill_practices ON torchling_governance.skill_case_runs(org,uid,space,native_skill,created_at DESC) WHERE native_skill IS NOT NULL;
