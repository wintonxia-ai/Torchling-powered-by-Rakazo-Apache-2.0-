BEGIN;
SET LOCAL lock_timeout = '4s';
CREATE TABLE IF NOT EXISTS torchling_governance.a_position_version (
  org text NOT NULL,
  space_id text NOT NULL,
  bot_id text NOT NULL,
  subject_id text NOT NULL,
  role_key text NOT NULL,
  revision bigint NOT NULL,
  appointment_ref text NOT NULL,
  source_rev bigint NOT NULL,
  six_ref text NOT NULL,
  digest text NOT NULL,
  is_default boolean NOT NULL,
  source_map_ref text NOT NULL,
  PRIMARY KEY (org, space_id, bot_id, role_key, revision)
);
CREATE INDEX IF NOT EXISTS a_position_appointment
  ON torchling_governance.a_position_version (org, space_id, bot_id, appointment_ref, revision DESC);
ALTER TABLE torchling_governance.a_position_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_position_version FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant ON torchling_governance.a_position_version;
CREATE POLICY tenant ON torchling_governance.a_position_version TO rakazo_app
  USING (
    org = nullif(current_setting('app.org_id', true), '')
    AND space_id = nullif(current_setting('app.space_id', true), '')
    AND subject_id = nullif(current_setting('app.user_id', true), '')
  )
  WITH CHECK (
    org = nullif(current_setting('app.org_id', true), '')
    AND space_id = nullif(current_setting('app.space_id', true), '')
    AND subject_id = nullif(current_setting('app.user_id', true), '')
  );
REVOKE ALL ON torchling_governance.a_position_version FROM PUBLIC, rakazo_app;
GRANT SELECT, INSERT ON torchling_governance.a_position_version TO rakazo_app;
COMMIT;
