BEGIN;
CREATE TABLE IF NOT EXISTS torchling_governance.a_local_run (
  run_id text PRIMARY KEY,
  org text NOT NULL, space_id text NOT NULL, user_id text NOT NULL,
  bot_id text NOT NULL, work_id uuid NOT NULL,
  dispatch_id text NOT NULL, command_id text NOT NULL,
  binding_id uuid NOT NULL, binding_revision bigint NOT NULL CHECK (binding_revision>0),
  installation_id text NOT NULL, account_ref text NOT NULL, engine_ref text NOT NULL,
  session_ref text, turn_ref text, workspace_ref text NOT NULL,
  base_sha text NOT NULL CHECK (base_sha ~ '^([a-f0-9]{40}|[a-f0-9]{64})$'),
  state text NOT NULL CHECK (state IN ('queued','running','unknown','stopping','stopped','failed','completed','frozen')),
  checkpoint_ref text, receipt_cursor bigint NOT NULL DEFAULT 0 CHECK(receipt_cursor>=0),
  UNIQUE(org,space_id,dispatch_id,command_id),
  UNIQUE(org,space_id,user_id,run_id,command_id),
  FOREIGN KEY(org,space_id,work_id) REFERENCES torchling_governance.work_orders(org,space_id,id),
  FOREIGN KEY(org,space_id,user_id,bot_id,binding_id)
    REFERENCES torchling_governance.bot_device_binding(org,space_id,user_id,bot_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS runtime_one_writer
  ON torchling_governance.a_local_run(work_id)
  WHERE state NOT IN ('stopped','failed','completed');
CREATE INDEX IF NOT EXISTS runtime_binding_runs
  ON torchling_governance.a_local_run(org,space_id,binding_id,state);
ALTER TABLE torchling_governance.a_local_run ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_local_run FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS runtime_scope ON torchling_governance.a_local_run;
CREATE POLICY runtime_scope ON torchling_governance.a_local_run TO rakazo_app
  USING (org=nullif(current_setting('app.org_id',true),'')
     AND space_id=nullif(current_setting('app.space_id',true),'')
     AND user_id=nullif(current_setting('app.user_id',true),'')
     AND current_setting('app.rls_bypass',true)='off');
REVOKE ALL ON torchling_governance.a_local_run FROM PUBLIC, rakazo_app;
GRANT SELECT, INSERT, UPDATE(state, session_ref, turn_ref, checkpoint_ref, receipt_cursor)
  ON torchling_governance.a_local_run TO rakazo_app;
COMMIT;
