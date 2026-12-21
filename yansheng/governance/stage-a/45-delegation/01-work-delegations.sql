BEGIN;
SET LOCAL search_path = torchling_governance;
CREATE TABLE IF NOT EXISTS a_work_delegations (
  id uuid PRIMARY KEY, org text NOT NULL, space_id text NOT NULL, work_id uuid NOT NULL,
  dispatch_id text NOT NULL, parent_run_id text NOT NULL, actor_id text NOT NULL,
  lead_bot_id text NOT NULL, ai_org_id uuid NOT NULL, round int NOT NULL DEFAULT 1 CHECK(round=1),
  part_key text NOT NULL CHECK(part_key ~ '^[a-z0-9][a-z0-9_-]{1,63}$'),
  member_bot_id text NOT NULL CHECK(member_bot_id<>lead_bot_id), member_bot_name text NOT NULL,
  run_role text NOT NULL CHECK(run_role IN ('author','verifier','reviewer','specialist')),
  objective text NOT NULL, input_refs jsonb NOT NULL, skill_refs jsonb NOT NULL DEFAULT '[]',
  expected_output text NOT NULL, required boolean NOT NULL DEFAULT true, idempotency_key uuid NOT NULL,
  payload_digest text NOT NULL CHECK(payload_digest ~ '^[0-9a-f]{64}$'),
  ancestor_ids text[] NOT NULL CHECK(ancestor_ids=ARRAY[lead_bot_id,member_bot_id]),
  active_attempt_no int NOT NULL DEFAULT 1 CHECK(active_attempt_no>0),
  state text NOT NULL CHECK(state IN ('queued','accepted','running','returned','failed','timeout','stopping','stopped','reconciling')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(org,space_id,work_id,dispatch_id,round,part_key),
  UNIQUE(org,space_id,actor_id,work_id,idempotency_key),
  UNIQUE(org,space_id,work_id,id,member_bot_id),
  FOREIGN KEY(org,space_id,work_id) REFERENCES work_orders(org,space_id,id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS a_work_delegations_lookup ON a_work_delegations(org,space_id,work_id,dispatch_id,round);
CREATE TABLE IF NOT EXISTS a_work_delegation_attempts (
  id uuid PRIMARY KEY, delegation_id uuid NOT NULL, org text NOT NULL, space_id text NOT NULL,
  work_id uuid NOT NULL, attempt_no int NOT NULL CHECK(attempt_no>0), child_task_id text NOT NULL,
  child_run_id text NOT NULL UNIQUE, member_bot_id text NOT NULL, position_pin_digest text,
  accepted_receipt_id uuid UNIQUE, accepted_at timestamptz, result_receipt_id uuid UNIQUE, completed_at timestamptz,
  output_summary text, output_refs jsonb NOT NULL DEFAULT '[]', evidence_refs jsonb NOT NULL DEFAULT '[]',
  gaps jsonb NOT NULL DEFAULT '[]', usage_hold_digest text, usage_state text NOT NULL DEFAULT 'pending'
    CHECK(usage_state IN ('pending','settled','released','reconciling','unknown')),
  cost_micros text, failure_code text,
  state text NOT NULL CHECK(state IN ('queued','accepted','running','returned','failed','timeout','stopping','stopped','reconciling')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(delegation_id,attempt_no),
  FOREIGN KEY(org,space_id,work_id,delegation_id,member_bot_id)
    REFERENCES a_work_delegations(org,space_id,work_id,id,member_bot_id) ON DELETE RESTRICT,
  CHECK(state NOT IN ('accepted','running','returned') OR (accepted_receipt_id IS NOT NULL AND accepted_at IS NOT NULL)),
  CHECK(state <> 'returned' OR (result_receipt_id IS NOT NULL AND completed_at >= accepted_at
    AND completed_at IS NOT NULL AND length(trim(coalesce(output_summary,'')))>0 AND jsonb_array_length(output_refs)>0
    AND position_pin_digest IS NOT NULL AND usage_state='settled' AND usage_hold_digest IS NOT NULL))
);
ALTER TABLE a_work_delegations ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_work_delegations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON a_work_delegations FROM PUBLIC,rakazo_app,rakazo_stage_a_billing;
DROP POLICY IF EXISTS work_delegation_scope ON a_work_delegations;
CREATE POLICY work_delegation_scope ON a_work_delegations FOR ALL TO rakazo_app
 USING (org=nullif(current_setting('app.org_id',true),'')
   AND space_id=nullif(current_setting('app.space_id',true),'')
   AND current_setting('app.rls_bypass',true)='off')
 WITH CHECK (org=nullif(current_setting('app.org_id',true),'')
   AND space_id=nullif(current_setting('app.space_id',true),'')
   AND current_setting('app.rls_bypass',true)='off');
GRANT SELECT,INSERT,UPDATE ON a_work_delegations TO rakazo_app;
ALTER TABLE a_work_delegation_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_work_delegation_attempts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON a_work_delegation_attempts FROM PUBLIC,rakazo_app,rakazo_stage_a_billing;
DROP POLICY IF EXISTS work_delegation_scope ON a_work_delegation_attempts;
CREATE POLICY work_delegation_scope ON a_work_delegation_attempts FOR ALL TO rakazo_app
 USING (org=nullif(current_setting('app.org_id',true),'')
   AND space_id=nullif(current_setting('app.space_id',true),'')
   AND current_setting('app.rls_bypass',true)='off')
 WITH CHECK (org=nullif(current_setting('app.org_id',true),'')
   AND space_id=nullif(current_setting('app.space_id',true),'')
   AND current_setting('app.rls_bypass',true)='off');
GRANT SELECT,INSERT,UPDATE ON a_work_delegation_attempts TO rakazo_app;
COMMIT;
