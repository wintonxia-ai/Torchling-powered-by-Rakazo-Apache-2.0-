-- Install under the same controlled migration identity as 01-run.sql.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS torchling_governance.a_runtime_nodes (
  org text NOT NULL,
  space_id text NOT NULL,
  user_id text NOT NULL,
  device_id text NOT NULL,
  node_kind text NOT NULL CHECK (node_kind IN ('local','remote')),
  enabled boolean NOT NULL DEFAULT true,
  os_platform text NOT NULL CHECK (os_platform IN ('win32','darwin','linux')),
  os_version text NOT NULL DEFAULT '',
  runtime_version text NOT NULL DEFAULT '',
  hostname text NOT NULL DEFAULT '',
  isolation_verified boolean NOT NULL DEFAULT false,
  capabilities_snapshot jsonb NOT NULL DEFAULT '{"agents":[]}'::jsonb CHECK (jsonb_typeof(capabilities_snapshot)='object' AND octet_length(capabilities_snapshot::text)<=262144),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_heartbeat_at timestamptz NULL,
  last_capabilities_at timestamptz NULL,
  capabilities_digest text NULL CHECK (capabilities_digest IS NULL OR capabilities_digest ~ '^[a-f0-9]{64}$'),
  PRIMARY KEY (org,user_id,device_id)
);
ALTER TABLE torchling_governance.a_runtime_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_runtime_nodes FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_runtime_nodes FROM PUBLIC,rakazo_app,tl_runtime_binding;
DROP POLICY IF EXISTS runtime_node_scope ON torchling_governance.a_runtime_nodes;
CREATE POLICY runtime_node_scope ON torchling_governance.a_runtime_nodes
  TO rakazo_app,tl_runtime_binding USING (org=nullif(current_setting('app.org_id',true),'')
    AND space_id=nullif(current_setting('app.space_id',true),'')
    AND user_id=nullif(current_setting('app.user_id',true),'')
    AND current_setting('app.rls_bypass',true)='off');
GRANT SELECT, INSERT(org, space_id, user_id, device_id, node_kind, enabled, os_platform, os_version, runtime_version, hostname, isolation_verified, last_heartbeat_at, last_capabilities_at, capabilities_digest, capabilities_snapshot, updated_at),
  UPDATE(enabled, os_platform, os_version, runtime_version, hostname, isolation_verified, last_heartbeat_at, last_capabilities_at, capabilities_digest, capabilities_snapshot, updated_at)
  ON torchling_governance.a_runtime_nodes TO rakazo_app;
GRANT SELECT, INSERT(org, space_id, user_id, device_id, node_kind, enabled, os_platform, os_version, runtime_version, hostname, updated_at),
  UPDATE(enabled, updated_at)
  ON torchling_governance.a_runtime_nodes TO tl_runtime_binding;

CREATE TABLE IF NOT EXISTS torchling_governance.a_bot_harness_profiles (
  binding_id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  user_id text NOT NULL,
  bot_id text NOT NULL,
  binding_version bigint NOT NULL CHECK (binding_version BETWEEN 1 AND 9007199254740991),
  device_id text NOT NULL CHECK (btrim(device_id) <> ''),
  agent_id text NOT NULL CHECK (agent_id IN ('codex','cursor','dsh')),
  model_id text NOT NULL CHECK (length(btrim(model_id)) BETWEEN 1 AND 160),
  reasoning_effort text NOT NULL CHECK (reasoning_effort IN ('low','medium','high','xhigh','default')),
  permission_mode text NOT NULL CHECK (permission_mode IN ('read_only','approve_writes','workspace_write_approved')),
  profile_digest text NOT NULL CHECK (profile_digest ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org, space_id, user_id, bot_id, binding_id) REFERENCES torchling_governance.bot_device_binding(org, space_id, user_id, bot_id, id)
);
ALTER TABLE torchling_governance.a_bot_harness_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_bot_harness_profiles FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_bot_harness_profiles FROM PUBLIC,rakazo_app,tl_runtime_binding;
CREATE INDEX IF NOT EXISTS harness_profile_versions ON torchling_governance.a_bot_harness_profiles (org, space_id, bot_id, binding_version DESC);
DROP POLICY IF EXISTS runtime_profile_read_app ON torchling_governance.a_bot_harness_profiles;
CREATE POLICY runtime_profile_read_app ON torchling_governance.a_bot_harness_profiles
  FOR SELECT TO rakazo_app
  USING (
    a_bot_harness_profiles.org = nullif(current_setting('app.org_id', true), '')
    AND a_bot_harness_profiles.space_id = nullif(current_setting('app.space_id', true), '')
    AND a_bot_harness_profiles.user_id = nullif(current_setting('app.user_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
  );
DROP POLICY IF EXISTS runtime_profile_read_bind ON torchling_governance.a_bot_harness_profiles;
CREATE POLICY runtime_profile_read_bind ON torchling_governance.a_bot_harness_profiles
  FOR SELECT TO tl_runtime_binding
  USING (
    a_bot_harness_profiles.org = nullif(current_setting('app.org_id', true), '')
    AND a_bot_harness_profiles.space_id = nullif(current_setting('app.space_id', true), '')
    AND a_bot_harness_profiles.user_id = nullif(current_setting('app.user_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
  );
DROP POLICY IF EXISTS runtime_profile_insert_bind ON torchling_governance.a_bot_harness_profiles;
CREATE POLICY runtime_profile_insert_bind ON torchling_governance.a_bot_harness_profiles
  FOR INSERT TO tl_runtime_binding
  WITH CHECK (
    a_bot_harness_profiles.org = nullif(current_setting('app.org_id', true), '')
    AND a_bot_harness_profiles.space_id = nullif(current_setting('app.space_id', true), '')
    AND a_bot_harness_profiles.user_id = nullif(current_setting('app.user_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.bot_device_binding b
      WHERE b.id = a_bot_harness_profiles.binding_id
        AND b.org = a_bot_harness_profiles.org
        AND b.space_id = a_bot_harness_profiles.space_id
        AND b.user_id = a_bot_harness_profiles.user_id
        AND b.bot_id = a_bot_harness_profiles.bot_id
        AND b.device_id = a_bot_harness_profiles.device_id
        AND b.binding_version = a_bot_harness_profiles.binding_version
        AND b.ends_at IS NULL
        AND b.harness_host_id IS NULL
        AND b.harness_bot_id IS NULL
        AND b.instance_key IS NULL AND b.orca_bot_key IS NULL
    )
  );
GRANT SELECT ON torchling_governance.a_bot_harness_profiles TO rakazo_app;
GRANT SELECT, INSERT ON torchling_governance.a_bot_harness_profiles TO tl_runtime_binding;

CREATE TABLE IF NOT EXISTS torchling_governance.a_runtime_pair_tokens (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  org text NOT NULL,
  space_id text NOT NULL,
  user_id text NOT NULL,
  session_id text NOT NULL CHECK (btrim(session_id) <> ''),
  session_digest bytea NOT NULL CHECK (octet_length(session_digest) = 32),
  node_kind text NOT NULL CHECK (node_kind IN ('local','remote')),
  node_label text NOT NULL DEFAULT '' CHECK (length(node_label) <= 128),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz NULL,
  issued_device_id text NULL,
  revoked_at timestamptz NULL,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '5 minutes'),
  CHECK ((consumed_at IS NULL) = (issued_device_id IS NULL)),
  CHECK (NOT (consumed_at IS NOT NULL AND revoked_at IS NOT NULL))
);
ALTER TABLE torchling_governance.a_runtime_pair_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_runtime_pair_tokens FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_runtime_pair_tokens FROM PUBLIC,rakazo_app,tl_runtime_binding;
CREATE INDEX IF NOT EXISTS runtime_pending_pairs ON torchling_governance.a_runtime_pair_tokens
  (user_id,expires_at) WHERE consumed_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS runtime_session_pairs ON torchling_governance.a_runtime_pair_tokens
  (session_id) WHERE consumed_at IS NULL AND revoked_at IS NULL;
DROP POLICY IF EXISTS pair_app ON torchling_governance.a_runtime_pair_tokens;
CREATE POLICY pair_app ON torchling_governance.a_runtime_pair_tokens
  TO rakazo_app USING (org=nullif(current_setting('app.org_id',true),'')
    AND space_id=nullif(current_setting('app.space_id',true),'')
    AND user_id=nullif(current_setting('app.user_id',true),'')
    AND current_setting('app.rls_bypass',true)='off');
GRANT SELECT(token_hash, org, space_id, user_id, node_kind, node_label, created_at, expires_at, consumed_at, issued_device_id, revoked_at),
  INSERT(token_hash, org, space_id, user_id, session_id, session_digest, node_kind, node_label, expires_at) ON torchling_governance.a_runtime_pair_tokens TO rakazo_app;
GRANT SELECT, UPDATE(consumed_at, issued_device_id, revoked_at)
  ON torchling_governance.a_runtime_pair_tokens TO tl_runtime_binding;
DROP POLICY IF EXISTS pair_token_select_consume ON torchling_governance.a_runtime_pair_tokens;
CREATE POLICY pair_token_select_consume ON torchling_governance.a_runtime_pair_tokens
  FOR SELECT TO tl_runtime_binding
  USING (current_setting('app.rls_bypass', true) = 'off'
    AND nullif(current_setting('app.revoking_session_id', true), '') IS NULL
    AND a_runtime_pair_tokens.token_hash = nullif(current_setting('app.pair_token_hash', true), '')
    AND a_runtime_pair_tokens.consumed_at IS NULL
    AND a_runtime_pair_tokens.revoked_at IS NULL
    AND a_runtime_pair_tokens.expires_at > clock_timestamp());
DROP POLICY IF EXISTS pair_token_update_consume ON torchling_governance.a_runtime_pair_tokens;
CREATE POLICY pair_token_update_consume ON torchling_governance.a_runtime_pair_tokens
  FOR UPDATE TO tl_runtime_binding
  USING (current_setting('app.rls_bypass', true) = 'off'
    AND nullif(current_setting('app.revoking_session_id', true), '') IS NULL
    AND a_runtime_pair_tokens.token_hash = nullif(current_setting('app.pair_token_hash', true), '')
    AND a_runtime_pair_tokens.consumed_at IS NULL
    AND a_runtime_pair_tokens.revoked_at IS NULL
    AND a_runtime_pair_tokens.expires_at > clock_timestamp())
  WITH CHECK (current_setting('app.rls_bypass', true) = 'off'
    AND nullif(current_setting('app.revoking_session_id', true), '') IS NULL
    AND a_runtime_pair_tokens.token_hash = nullif(current_setting('app.pair_token_hash', true), '')
    AND a_runtime_pair_tokens.consumed_at IS NOT NULL
    AND a_runtime_pair_tokens.issued_device_id IS NOT NULL
    AND a_runtime_pair_tokens.revoked_at IS NULL);
DROP POLICY IF EXISTS pair_token_select_revoke ON torchling_governance.a_runtime_pair_tokens;
CREATE POLICY pair_token_select_revoke ON torchling_governance.a_runtime_pair_tokens
  FOR SELECT TO tl_runtime_binding
  USING (current_setting('app.rls_bypass', true) = 'off'
    AND nullif(current_setting('app.pair_token_hash', true), '') IS NULL
    AND a_runtime_pair_tokens.session_id = nullif(current_setting('app.revoking_session_id', true), '')
    AND a_runtime_pair_tokens.consumed_at IS NULL
    AND a_runtime_pair_tokens.revoked_at IS NULL);
DROP POLICY IF EXISTS pair_token_update_revoke ON torchling_governance.a_runtime_pair_tokens;
CREATE POLICY pair_token_update_revoke ON torchling_governance.a_runtime_pair_tokens
  FOR UPDATE TO tl_runtime_binding
  USING (current_setting('app.rls_bypass', true) = 'off'
    AND nullif(current_setting('app.pair_token_hash', true), '') IS NULL
    AND a_runtime_pair_tokens.session_id = nullif(current_setting('app.revoking_session_id', true), '')
    AND a_runtime_pair_tokens.consumed_at IS NULL
    AND a_runtime_pair_tokens.revoked_at IS NULL)
  WITH CHECK (current_setting('app.rls_bypass', true) = 'off'
    AND nullif(current_setting('app.pair_token_hash', true), '') IS NULL
    AND a_runtime_pair_tokens.session_id = nullif(current_setting('app.revoking_session_id', true), '')
    AND a_runtime_pair_tokens.revoked_at IS NOT NULL
    AND a_runtime_pair_tokens.consumed_at IS NULL
    AND a_runtime_pair_tokens.issued_device_id IS NULL);
-- Only the trusted execution owner can attest that both workspace and port are free.
-- Existing terminal rows remain unproven until reconciled.
ALTER TABLE torchling_governance.a_local_run ADD COLUMN IF NOT EXISTS lock_released_at timestamptz;
REVOKE INSERT ON torchling_governance.a_local_run FROM rakazo_app;
GRANT INSERT(run_id, org, space_id, user_id, bot_id, work_id, dispatch_id, command_id, binding_id,
  binding_revision, installation_id, account_ref, engine_ref, session_ref, turn_ref, workspace_ref,
  base_sha, state, checkpoint_ref, receipt_cursor) ON torchling_governance.a_local_run TO rakazo_app;
GRANT UPDATE(lock_released_at) ON torchling_governance.a_local_run TO tl_runtime_binding;
DROP POLICY IF EXISTS runtime_bind_select ON torchling_governance.a_local_run;
CREATE POLICY runtime_bind_select ON torchling_governance.a_local_run
  FOR SELECT TO tl_runtime_binding USING (org=nullif(current_setting('app.org_id',true),'')
    AND space_id=nullif(current_setting('app.space_id',true),'')
    AND user_id=nullif(current_setting('app.user_id',true),'')
    AND current_setting('app.rls_bypass',true)='off');
DROP POLICY IF EXISTS runtime_bind_insert ON torchling_governance.a_local_run;
CREATE POLICY runtime_bind_insert ON torchling_governance.a_local_run
  FOR INSERT TO tl_runtime_binding WITH CHECK (org=nullif(current_setting('app.org_id',true),'')
    AND space_id=nullif(current_setting('app.space_id',true),'')
    AND user_id=nullif(current_setting('app.user_id',true),'')
    AND current_setting('app.rls_bypass',true)='off');
DROP POLICY IF EXISTS runtime_bind_update ON torchling_governance.a_local_run;
CREATE POLICY runtime_bind_update ON torchling_governance.a_local_run
  FOR UPDATE TO tl_runtime_binding USING (org=nullif(current_setting('app.org_id',true),'')
    AND space_id=nullif(current_setting('app.space_id',true),'')
    AND user_id=nullif(current_setting('app.user_id',true),'')
    AND current_setting('app.rls_bypass',true)='off');
GRANT SELECT, INSERT, UPDATE(state, session_ref, turn_ref, checkpoint_ref, receipt_cursor)
  ON torchling_governance.a_local_run TO tl_runtime_binding;
COMMIT;
