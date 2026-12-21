BEGIN;
CREATE TABLE IF NOT EXISTS torchling_governance.a_local_event (
  org text NOT NULL, space_id text NOT NULL, user_id text NOT NULL,
  run_id text NOT NULL, seq bigint NOT NULL CHECK(seq>0), event_id text NOT NULL,
  command_id text NOT NULL, operation_id text NOT NULL, kind text NOT NULL,
  payload_digest text NOT NULL CHECK(payload_digest ~ '^[a-f0-9]{64}$'),
  evidence_ref text NOT NULL, occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(run_id,seq), UNIQUE(org,event_id),
  FOREIGN KEY(org,space_id,user_id,run_id,command_id)
    REFERENCES torchling_governance.a_local_run(org,space_id,user_id,run_id,command_id)
);
CREATE INDEX IF NOT EXISTS runtime_operations
  ON torchling_governance.a_local_event(org,space_id,operation_id);
ALTER TABLE torchling_governance.a_local_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_local_event FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS runtime_scope ON torchling_governance.a_local_event;
CREATE POLICY runtime_scope ON torchling_governance.a_local_event TO rakazo_app
  USING (org=nullif(current_setting('app.org_id',true),'')
     AND space_id=nullif(current_setting('app.space_id',true),'')
     AND user_id=nullif(current_setting('app.user_id',true),'')
     AND current_setting('app.rls_bypass',true)='off');
REVOKE ALL ON torchling_governance.a_local_event FROM PUBLIC, rakazo_app;
GRANT SELECT, INSERT
  ON torchling_governance.a_local_event TO rakazo_app;
COMMIT;
