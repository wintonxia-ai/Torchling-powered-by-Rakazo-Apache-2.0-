-- TorchLink Embed Phase 2: host Bot bindings and ordered external lifecycle outbox.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '4s';
GRANT CREATE ON SCHEMA torchling_governance TO tl_stage_a_migrator;

CREATE TABLE IF NOT EXISTS torchling_governance.a_bot_torchlink_bindings (
  binding_id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  space_id text NOT NULL,
  host_bot_id text NOT NULL REFERENCES public.bots(id) ON DELETE RESTRICT,
  external_bot_id text NOT NULL CHECK (
    char_length(btrim(external_bot_id)) BETWEEN 1 AND 128
    AND external_bot_id !~ '[\x00-\x1f\s]'
    AND external_bot_id = host_bot_id
  ),
  torchlink_bot_id text CHECK (
    torchlink_bot_id IS NULL
    OR (char_length(btrim(torchlink_bot_id)) BETWEEN 1 AND 160 AND torchlink_bot_id !~ '[\x00-\x1f\s]')
  ),
  mailbox_address text CHECK (
    mailbox_address IS NULL
    OR (
      char_length(mailbox_address) BETWEEN 5 AND 254
      AND mailbox_address = lower(mailbox_address)
      AND mailbox_address ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    )
  ),
  sync_state text NOT NULL DEFAULT 'pending_provision' CHECK (
    sync_state IN (
      'pending_provision',
      'pending_approval',
      'active',
      'revoking',
      'revoked',
      'dead_letter'
    )
  ),
  certificate_fingerprint text CHECK (
    certificate_fingerprint IS NULL OR certificate_fingerprint ~ '^[0-9a-f]{64}$'
  ),
  certificate_serial text CHECK (
    certificate_serial IS NULL
    OR (char_length(btrim(certificate_serial)) BETWEEN 1 AND 128 AND certificate_serial !~ '[\x00-\x1f]')
  ),
  last_receipt_digest text CHECK (
    last_receipt_digest IS NULL OR last_receipt_digest ~ '^[0-9a-f]{64}$'
  ),
  fencing_epoch int NOT NULL DEFAULT 0 CHECK (fencing_epoch >= 0),
  version int NOT NULL DEFAULT 1 CHECK (version > 0),
  last_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id, space_id, host_bot_id),
  UNIQUE (org_id, space_id, external_bot_id),
  FOREIGN KEY (space_id, org_id) REFERENCES public.spaces(id, "organizationId") ON DELETE RESTRICT,
  CHECK (sync_state NOT IN ('pending_approval', 'active') OR torchlink_bot_id IS NOT NULL),
  CHECK (sync_state <> 'active' OR mailbox_address IS NOT NULL),
  CHECK (sync_state <> 'revoked' OR (fencing_epoch >= 1 AND last_receipt_digest IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS a_bot_tl_bindings_remote_uq
  ON torchling_governance.a_bot_torchlink_bindings (org_id, space_id, torchlink_bot_id)
  WHERE torchlink_bot_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS a_bot_tl_bindings_state_idx
  ON torchling_governance.a_bot_torchlink_bindings (org_id, space_id, sync_state, updated_at DESC);

CREATE TABLE IF NOT EXISTS torchling_governance.a_bot_external_outbox (
  event_id uuid PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  org_id text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  space_id text NOT NULL,
  host_bot_id text NOT NULL REFERENCES public.bots(id) ON DELETE RESTRICT,
  external_bot_id text NOT NULL CHECK (
    char_length(btrim(external_bot_id)) BETWEEN 1 AND 128
    AND external_bot_id !~ '[\x00-\x1f\s]'
    AND external_bot_id = host_bot_id
  ),
  actor_user_id text NOT NULL CHECK (char_length(btrim(actor_user_id)) BETWEEN 1 AND 160),
  actor_role text NOT NULL CHECK (actor_role IN ('owner', 'admin', 'member')),
  action text NOT NULL CHECK (
    action IN ('provision', 'approve', 'issue_cert', 'stop_and_handover')
  ),
  payload_jsonb jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload_jsonb) = 'object'),
  payload_digest text NOT NULL CHECK (payload_digest ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'in_flight', 'succeeded', 'dead_letter', 'superseded')
  ),
  attempt_count int NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_attempts int NOT NULL DEFAULT 8 CHECK (max_attempts BETWEEN 1 AND 20),
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  locked_until timestamptz,
  last_http_status int CHECK (last_http_status IS NULL OR last_http_status BETWEEN 100 AND 599),
  last_error_code text CHECK (
    last_error_code IS NULL OR char_length(btrim(last_error_code)) BETWEEN 1 AND 80
  ),
  last_error_summary text CHECK (
    last_error_summary IS NULL OR char_length(btrim(last_error_summary)) BETWEEN 1 AND 300
  ),
  receipt_digest text CHECK (
    receipt_digest IS NULL OR receipt_digest ~ '^[0-9a-f]{64}$'
  ),
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id, seq),
  FOREIGN KEY (space_id, org_id) REFERENCES public.spaces(id, "organizationId") ON DELETE RESTRICT,
  FOREIGN KEY (org_id, space_id, host_bot_id)
    REFERENCES torchling_governance.a_bot_torchlink_bindings(org_id, space_id, host_bot_id)
    ON DELETE RESTRICT,
  CHECK (action NOT IN ('approve', 'issue_cert') OR actor_role IN ('owner', 'admin')),
  CHECK (status <> 'succeeded' OR (completed_at IS NOT NULL AND receipt_digest IS NOT NULL)),
  CHECK (status <> 'dead_letter' OR (last_error_code IS NOT NULL AND locked_until IS NULL)),
  CHECK (status <> 'in_flight' OR locked_until IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS a_bot_ext_outbox_order_idx
  ON torchling_governance.a_bot_external_outbox (org_id, space_id, host_bot_id, seq ASC);
CREATE INDEX IF NOT EXISTS a_bot_ext_outbox_due_idx
  ON torchling_governance.a_bot_external_outbox (org_id, status, next_attempt_at ASC, seq ASC)
  WHERE status IN ('pending', 'in_flight');

ALTER TABLE torchling_governance.a_bot_torchlink_bindings OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_bot_torchlink_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_bot_torchlink_bindings FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_bot_torchlink_bindings
  FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution,
       rakazo_w5_schedule, rakazo_w5_goal_complete, rakazo_w5_reminder_worker,
       rakazo_tl_outbox_worker;
GRANT SELECT, INSERT, UPDATE (
  sync_state, version, updated_at
) ON torchling_governance.a_bot_torchlink_bindings TO rakazo_app;
GRANT SELECT, UPDATE (
  torchlink_bot_id, mailbox_address, sync_state, certificate_fingerprint,
  certificate_serial, last_receipt_digest, fencing_epoch, version,
  last_synced_at, updated_at
) ON torchling_governance.a_bot_torchlink_bindings TO rakazo_tl_outbox_worker;

DROP POLICY IF EXISTS tl_bind_read ON torchling_governance.a_bot_torchlink_bindings;
CREATE POLICY tl_bind_read ON torchling_governance.a_bot_torchlink_bindings
  FOR SELECT TO rakazo_app
  USING (
    a_bot_torchlink_bindings.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_bot_torchlink_bindings.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM public.member m
      JOIN public."user" u ON u.id = m."userId"
      WHERE m."organizationId" = a_bot_torchlink_bindings.org_id
        AND m."userId" = nullif(current_setting('app.user_id', true), '')
        AND u."deactivatedAt" IS NULL
        AND m.role IN ('owner', 'admin', 'member')
    )
  );

DROP POLICY IF EXISTS tl_bind_worker_read ON torchling_governance.a_bot_torchlink_bindings;
CREATE POLICY tl_bind_worker_read ON torchling_governance.a_bot_torchlink_bindings
  FOR SELECT TO rakazo_tl_outbox_worker
  USING (
    a_bot_torchlink_bindings.org_id = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
  );

DROP POLICY IF EXISTS tl_bind_insert ON torchling_governance.a_bot_torchlink_bindings;
CREATE POLICY tl_bind_insert ON torchling_governance.a_bot_torchlink_bindings
  FOR INSERT TO rakazo_app
  WITH CHECK (
    a_bot_torchlink_bindings.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_bot_torchlink_bindings.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_bot_torchlink_bindings.version = 1
    AND EXISTS (
      SELECT 1 FROM public.bots b
      WHERE b.id = a_bot_torchlink_bindings.host_bot_id
        AND b."spaceId" = a_bot_torchlink_bindings.space_id
    )
  );

DROP POLICY IF EXISTS tl_bind_update ON torchling_governance.a_bot_torchlink_bindings;
CREATE POLICY tl_bind_update ON torchling_governance.a_bot_torchlink_bindings
  FOR UPDATE TO rakazo_app
  USING (
    a_bot_torchlink_bindings.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_bot_torchlink_bindings.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
  )
  WITH CHECK (
    a_bot_torchlink_bindings.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_bot_torchlink_bindings.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_bot_torchlink_bindings.version >= 2
  );

DROP POLICY IF EXISTS tl_bind_worker_update ON torchling_governance.a_bot_torchlink_bindings;
CREATE POLICY tl_bind_worker_update ON torchling_governance.a_bot_torchlink_bindings
  FOR UPDATE TO rakazo_tl_outbox_worker
  USING (
    a_bot_torchlink_bindings.org_id = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
  )
  WITH CHECK (
    a_bot_torchlink_bindings.org_id = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_bot_torchlink_bindings.version >= 2
  );

ALTER TABLE torchling_governance.a_bot_external_outbox OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_bot_external_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_bot_external_outbox FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_bot_external_outbox
  FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution,
       rakazo_w5_schedule, rakazo_w5_goal_complete, rakazo_w5_reminder_worker,
       rakazo_tl_outbox_worker;
GRANT SELECT, INSERT, UPDATE (status, updated_at)
  ON torchling_governance.a_bot_external_outbox TO rakazo_app;
GRANT SELECT, UPDATE (
  status, attempt_count, next_attempt_at, locked_until,
  last_http_status, last_error_code, last_error_summary,
  receipt_digest, completed_at, updated_at
) ON torchling_governance.a_bot_external_outbox TO rakazo_tl_outbox_worker;

DROP POLICY IF EXISTS tl_outbox_read ON torchling_governance.a_bot_external_outbox;
CREATE POLICY tl_outbox_read ON torchling_governance.a_bot_external_outbox
  FOR SELECT TO rakazo_app
  USING (
    a_bot_external_outbox.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_bot_external_outbox.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM public.member m
      JOIN public."user" u ON u.id = m."userId"
      WHERE m."organizationId" = a_bot_external_outbox.org_id
        AND m."userId" = nullif(current_setting('app.user_id', true), '')
        AND u."deactivatedAt" IS NULL
        AND m.role IN ('owner', 'admin', 'member')
    )
  );

DROP POLICY IF EXISTS tl_outbox_worker_read ON torchling_governance.a_bot_external_outbox;
CREATE POLICY tl_outbox_worker_read ON torchling_governance.a_bot_external_outbox
  FOR SELECT TO rakazo_tl_outbox_worker
  USING (
    a_bot_external_outbox.org_id = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
  );

DROP POLICY IF EXISTS tl_outbox_insert ON torchling_governance.a_bot_external_outbox;
CREATE POLICY tl_outbox_insert ON torchling_governance.a_bot_external_outbox
  FOR INSERT TO rakazo_app
  WITH CHECK (
    a_bot_external_outbox.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_bot_external_outbox.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_bot_external_outbox.status = 'pending'
    AND a_bot_external_outbox.attempt_count = 0
  );

DROP POLICY IF EXISTS tl_outbox_update ON torchling_governance.a_bot_external_outbox;
CREATE POLICY tl_outbox_update ON torchling_governance.a_bot_external_outbox
  FOR UPDATE TO rakazo_app
  USING (
    a_bot_external_outbox.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_bot_external_outbox.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_bot_external_outbox.status = 'pending'
  )
  WITH CHECK (
    a_bot_external_outbox.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_bot_external_outbox.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_bot_external_outbox.status = 'superseded'
  );

DROP POLICY IF EXISTS tl_outbox_worker_update ON torchling_governance.a_bot_external_outbox;
CREATE POLICY tl_outbox_worker_update ON torchling_governance.a_bot_external_outbox
  FOR UPDATE TO rakazo_tl_outbox_worker
  USING (
    a_bot_external_outbox.org_id = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_bot_external_outbox.status IN ('pending', 'in_flight')
  )
  WITH CHECK (
    a_bot_external_outbox.org_id = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_bot_external_outbox.status IN ('pending', 'in_flight', 'succeeded', 'dead_letter', 'superseded')
  );

REVOKE CREATE ON SCHEMA torchling_governance FROM tl_stage_a_migrator;
COMMIT;
