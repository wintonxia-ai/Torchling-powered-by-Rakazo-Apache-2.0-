CREATE TABLE IF NOT EXISTS torchling_governance.a_turn_control (
 org text NOT NULL, space_id text NOT NULL, channel text NOT NULL,
 conversation_id text NOT NULL, message_id text NOT NULL, turn_id text NOT NULL,
 sender_id text NOT NULL, root_turn text NOT NULL, parent_turn text,
 run_ref text, disposition_id text,
 stop_state text NOT NULL DEFAULT 'active' CHECK(stop_state IN
 ('active','queuedCancelled','stopping','reconciling','completed','stopped')),
 rev bigint NOT NULL DEFAULT 1 CHECK(rev>0), access_epoch bigint NOT NULL DEFAULT 1 CHECK(access_epoch>0),
 started_at timestamptz, exit_proof_ref text,
 PRIMARY KEY (org,space_id,channel,conversation_id,message_id,turn_id),
 UNIQUE(org,space_id,turn_id),
 FOREIGN KEY(org,space_id,root_turn) REFERENCES torchling_governance.a_turn_control(org,space_id,turn_id),
 FOREIGN KEY(org,space_id,parent_turn) REFERENCES torchling_governance.a_turn_control(org,space_id,turn_id),
 CHECK ((root_turn=turn_id)=(parent_turn IS NULL)),
 CHECK (stop_state <> 'stopped' OR exit_proof_ref IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS a_control_tree ON torchling_governance.a_turn_control(org,space_id,root_turn,parent_turn);
ALTER TABLE torchling_governance.a_turn_control ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_turn_control FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS live_origin ON torchling_governance.a_turn_control;
CREATE POLICY live_origin ON torchling_governance.a_turn_control TO rakazo_app
 USING (org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND current_setting('app.rls_bypass',true)='off' AND sender_id=nullif(current_setting('app.user_id',true),''))
 WITH CHECK (org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND current_setting('app.rls_bypass',true)='off' AND sender_id=nullif(current_setting('app.user_id',true),''));
REVOKE ALL ON torchling_governance.a_turn_control FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT,UPDATE(run_ref,disposition_id,stop_state,rev,access_epoch,started_at,exit_proof_ref)
 ON torchling_governance.a_turn_control TO rakazo_app;
