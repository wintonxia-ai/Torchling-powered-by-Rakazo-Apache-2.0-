CREATE TABLE IF NOT EXISTS torchling_governance.a_cost_hold (
  org text NOT NULL,
  space_id text NOT NULL,
  actor text NOT NULL,
  operation_id text NOT NULL,
  action text NOT NULL,
  operation_digest text NOT NULL,
  reservation_digest text NOT NULL,
  root_id text NOT NULL,
  run_id text NOT NULL,
  payer_id text NOT NULL,
  day_key text NOT NULL,
  month_key text NOT NULL,
  rate_ref jsonb NOT NULL,
  bounds jsonb NOT NULL,
  settled_usage_id text,
  receipt_digest text,
  state text NOT NULL,
  PRIMARY KEY (org,actor,operation_id,action)
);
CREATE UNIQUE INDEX IF NOT EXISTS a_cost_usage ON torchling_governance.a_cost_hold (org,settled_usage_id) WHERE settled_usage_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS a_cost_ref ON torchling_governance.a_cost_hold (org,reservation_digest);
CREATE INDEX IF NOT EXISTS a_cost_root ON torchling_governance.a_cost_hold (org,root_id);
CREATE INDEX IF NOT EXISTS a_cost_period ON torchling_governance.a_cost_hold (org,month_key,day_key,payer_id);
ALTER TABLE torchling_governance.a_cost_hold ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_cost_hold FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_cost_hold FROM PUBLIC, rakazo_app;
DROP POLICY IF EXISTS tenant_scope ON torchling_governance.a_cost_hold;
CREATE POLICY tenant_scope ON torchling_governance.a_cost_hold FOR ALL TO rakazo_app
  USING (org = nullif(current_setting('app.org_id',true),'')
    AND space_id = nullif(current_setting('app.space_id',true),'')
    AND actor = nullif(current_setting('app.user_id',true),'')
    AND current_setting('app.rls_bypass',true)='off')
  WITH CHECK (org = nullif(current_setting('app.org_id',true),'')
    AND space_id = nullif(current_setting('app.space_id',true),'')
    AND actor = nullif(current_setting('app.user_id',true),'')
    AND current_setting('app.rls_bypass',true)='off');
GRANT SELECT ON torchling_governance.a_cost_hold TO rakazo_app;
DROP POLICY IF EXISTS billing_scope ON torchling_governance.a_cost_hold;
CREATE POLICY billing_scope ON torchling_governance.a_cost_hold FOR ALL TO rakazo_stage_a_billing
  USING (org = nullif(current_setting('app.org_id',true),'') AND current_setting('app.rls_bypass',true)='off')
  WITH CHECK (org = nullif(current_setting('app.org_id',true),'') AND current_setting('app.rls_bypass',true)='off');
REVOKE ALL ON torchling_governance.a_cost_hold FROM rakazo_stage_a_billing;
GRANT SELECT, INSERT, UPDATE (state,settled_usage_id,receipt_digest) ON torchling_governance.a_cost_hold TO rakazo_stage_a_billing;
