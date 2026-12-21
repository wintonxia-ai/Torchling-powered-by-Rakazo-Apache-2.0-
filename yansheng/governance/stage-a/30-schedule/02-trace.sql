BEGIN;
CREATE TABLE IF NOT EXISTS torchling_governance.a_inference_trace (
  org text NOT NULL,
  space_id text NOT NULL,
  inference_id text NOT NULL,
  phase text NOT NULL CHECK (phase IN ('sent','usage','blocked','unverified')),
  turn_id text NOT NULL,
  reply_id text NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal >= 0),
  run_id text NOT NULL,
  uid text NOT NULL,
  bot_id text NOT NULL,
  thread_id text NOT NULL,
  pin_ref jsonb,
  position_text_ref jsonb,
  metrics jsonb NOT NULL,
  snapshot_ref jsonb NOT NULL,
  wire_digest text CHECK (wire_digest ~ '^[0-9a-f]{64}$'),
  provider_attempt text NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,space_id,inference_id,phase),
  UNIQUE(org,space_id,turn_id,ordinal,phase)
);
CREATE INDEX IF NOT EXISTS a_trace_reply ON torchling_governance.a_inference_trace
  (org,space_id,uid,reply_id,turn_id,ordinal);
ALTER TABLE torchling_governance.a_inference_trace ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_inference_trace FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS schedule_scope ON torchling_governance.a_inference_trace;
CREATE POLICY schedule_scope ON torchling_governance.a_inference_trace TO rakazo_app
USING (
  org = NULLIF(current_setting('app.org_id',true),'')
  AND space_id = NULLIF(current_setting('app.space_id',true),'')
  AND uid = NULLIF(current_setting('app.user_id',true),'')
  AND bot_id = NULLIF(current_setting('app.bot_id',true),'')
  AND thread_id = NULLIF(current_setting('app.thread_id',true),'')
)
WITH CHECK (
  org = NULLIF(current_setting('app.org_id',true),'')
  AND space_id = NULLIF(current_setting('app.space_id',true),'')
  AND uid = NULLIF(current_setting('app.user_id',true),'')
  AND bot_id = NULLIF(current_setting('app.bot_id',true),'')
  AND thread_id = NULLIF(current_setting('app.thread_id',true),'')
);
REVOKE ALL ON torchling_governance.a_inference_trace FROM PUBLIC, rakazo_app;
GRANT SELECT, INSERT ON torchling_governance.a_inference_trace TO rakazo_app;
COMMIT;
