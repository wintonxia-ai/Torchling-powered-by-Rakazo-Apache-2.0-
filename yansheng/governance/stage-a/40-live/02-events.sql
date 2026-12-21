CREATE TABLE IF NOT EXISTS torchling_governance.a_event (
 org text NOT NULL, space_id text NOT NULL, stream_id text NOT NULL, seq bigint NOT NULL CHECK(seq>0),
 event_id uuid NOT NULL, operation_id text NOT NULL, kind text NOT NULL, part integer NOT NULL DEFAULT 0,
 actor text NOT NULL, object_ref text NOT NULL, rev_before bigint, rev_after bigint,
 digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'), detail_ref text, recipient_ref text NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org,space_id,stream_id,seq), UNIQUE(org,event_id),
 UNIQUE(org,space_id,stream_id,operation_id,kind,part)
);
ALTER TABLE torchling_governance.a_event ADD COLUMN IF NOT EXISTS permitted_diff text
 CHECK (permitted_diff IS NULL OR (kind='confirm' AND length(permitted_diff) BETWEEN 1 AND 65536));
CREATE UNIQUE INDEX IF NOT EXISTS a_command_once ON torchling_governance.a_event(org,actor,operation_id,kind)
 WHERE kind IN ('recall','confirm');
CREATE INDEX IF NOT EXISTS a_inbox ON torchling_governance.a_event(org,space_id,recipient_ref,kind,occurred_at);
ALTER TABLE torchling_governance.a_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_event FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS live_read ON torchling_governance.a_event;
CREATE POLICY live_read ON torchling_governance.a_event FOR SELECT TO rakazo_app
 USING (org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND current_setting('app.rls_bypass',true)='off' AND recipient_ref=nullif(current_setting('app.user_id',true),''));
DROP POLICY IF EXISTS live_append ON torchling_governance.a_event;
CREATE POLICY live_append ON torchling_governance.a_event FOR INSERT TO rakazo_app
 WITH CHECK (org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND current_setting('app.rls_bypass',true)='off' AND actor=nullif(current_setting('app.user_id',true),'') AND recipient_ref=actor);
REVOKE ALL ON torchling_governance.a_event FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT ON torchling_governance.a_event TO rakazo_app;
