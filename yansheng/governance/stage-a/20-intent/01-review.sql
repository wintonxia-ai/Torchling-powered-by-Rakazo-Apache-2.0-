CREATE TABLE IF NOT EXISTS torchling_governance.a_intent_review (
  org text NOT NULL,
  space_id text NOT NULL,
  actor text NOT NULL,
  id text PRIMARY KEY,
  subject_kind text NOT NULL,
  subject_id text NOT NULL,
  subject_rev text NOT NULL,
  basis_digest text NOT NULL,
  delta_digest text NOT NULL,
  parent_ref jsonb,
  trigger_ids text[] NOT NULL,
  findings_ref jsonb,
  status text NOT NULL,
  constraints_ref jsonb,
  decision_ref jsonb NOT NULL,
  preview_digest text NOT NULL,
  UNIQUE (org,space_id,subject_kind,subject_id,subject_rev,basis_digest,delta_digest)
);
CREATE INDEX IF NOT EXISTS a_intent_subject ON torchling_governance.a_intent_review (org,space_id,actor,subject_id,subject_rev);
ALTER TABLE torchling_governance.a_intent_review ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_intent_review FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_intent_review FROM PUBLIC, rakazo_app;
DROP POLICY IF EXISTS tenant_scope ON torchling_governance.a_intent_review;
CREATE POLICY tenant_scope ON torchling_governance.a_intent_review FOR ALL TO rakazo_app
  USING (org = nullif(current_setting('app.org_id',true),'')
    AND space_id = nullif(current_setting('app.space_id',true),'')
    AND actor = nullif(current_setting('app.user_id',true),'')
    AND current_setting('app.rls_bypass',true)='off')
  WITH CHECK (org = nullif(current_setting('app.org_id',true),'')
    AND space_id = nullif(current_setting('app.space_id',true),'')
    AND actor = nullif(current_setting('app.user_id',true),'')
    AND current_setting('app.rls_bypass',true)='off');
GRANT SELECT, INSERT, UPDATE (trigger_ids) ON torchling_governance.a_intent_review TO rakazo_app;
