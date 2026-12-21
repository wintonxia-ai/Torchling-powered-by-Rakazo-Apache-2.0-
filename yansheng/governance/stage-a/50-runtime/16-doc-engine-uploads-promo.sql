-- Stage C SQL 4/4: resumable chunked uploads, zero-asset upload events, and promotion grants.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS torchling_governance.a_doc_upload_sessions (
  id uuid PRIMARY KEY,
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  space_id text,
  namespace text NOT NULL CHECK (namespace IN (
    'torchling-attachments','torchling-knowledge','torchling-artifacts','torchling-generated','torchling-temp'
  )),
  owner_kind text NOT NULL CHECK (owner_kind IN (
    'direct_dialogue','group_chat','public_bot_conversation','workbench_conversation',
    'private_disk','company_disk','project_disk','ai_org_disk','bot_knowledge',
    'enterprise_standard','ai_org_charter','work_order','work_delivery'
  )),
  owner_object_id text NOT NULL CHECK (length(btrim(owner_object_id)) BETWEEN 1 AND 160),
  conversation_id text,
  bot_id text,
  uploader_user_id text NOT NULL,
  uploader_member_id text NOT NULL REFERENCES public.member(id) ON DELETE CASCADE,
  file_name text NOT NULL CHECK (
    length(btrim(file_name)) BETWEEN 1 AND 200
    AND file_name !~ '[/\\[:cntrl:]]' AND file_name NOT IN ('.','..')
  ),
  expected_size_bytes bigint NOT NULL CHECK (expected_size_bytes BETWEEN 1 AND 536870912),
  expected_sha256 text NOT NULL CHECK (expected_sha256 ~ '^[0-9a-f]{64}$'),
  chunk_size_bytes int NOT NULL CHECK (chunk_size_bytes BETWEEN 524288 AND 16777216),
  total_chunks int NOT NULL CHECK (total_chunks BETWEEN 1 AND 1024),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','completed','aborted','expired')),
  result_doc_id uuid,
  idempotency_key text NOT NULL CHECK (length(btrim(idempotency_key)) BETWEEN 8 AND 128),
  requires_customer_fence boolean NOT NULL DEFAULT false,
  customer_id text CHECK (customer_id IS NULL OR length(btrim(customer_id)) BETWEEN 1 AND 160),
  target_scope_kind text CHECK (target_scope_kind IS NULL OR target_scope_kind IN ('project','group','file_space')),
  target_scope_key text CHECK (target_scope_key IS NULL OR length(btrim(target_scope_key)) BETWEEN 1 AND 160),
  user_fence_seq bigint NOT NULL DEFAULT 1 CHECK (user_fence_seq >= 1),
  space_fence_seq bigint NOT NULL DEFAULT 0 CHECK (space_fence_seq >= 0),
  target_scope_fence_seq bigint NOT NULL DEFAULT 0 CHECK (target_scope_fence_seq >= 0),
  customer_fence_seq bigint NOT NULL DEFAULT 0 CHECK (customer_fence_seq >= 0),
  expires_at timestamptz NOT NULL,
  purged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, id),
  UNIQUE (org, id, total_chunks),
  FOREIGN KEY (space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE CASCADE,
  FOREIGN KEY (org, result_doc_id) REFERENCES torchling_governance.a_doc_assets(org, id) ON DELETE RESTRICT,
  CHECK (expected_size_bytes <= (total_chunks::bigint * chunk_size_bytes::bigint)),
  CHECK (expected_size_bytes > ((total_chunks - 1)::bigint * chunk_size_bytes::bigint)),
  CHECK (owner_kind <> 'public_bot_conversation' OR (conversation_id IS NOT NULL AND bot_id IS NOT NULL)),
  CHECK (status <> 'completed' OR result_doc_id IS NOT NULL),
  CHECK (status NOT IN ('aborted','expired') OR result_doc_id IS NULL),
  CHECK ((target_scope_kind IS NULL AND target_scope_key IS NULL AND target_scope_fence_seq = 0)
    OR (target_scope_kind IS NOT NULL AND target_scope_key IS NOT NULL AND target_scope_fence_seq >= 1)),
  CHECK ((space_id IS NULL AND space_fence_seq = 0) OR (space_id IS NOT NULL AND space_fence_seq >= 1)),
  CHECK ((requires_customer_fence = false AND customer_id IS NULL AND customer_fence_seq = 0)
    OR (requires_customer_fence = true AND customer_id IS NOT NULL AND customer_fence_seq >= 1)),
  CHECK (owner_kind <> 'group_chat' OR (target_scope_kind IS NOT NULL AND target_scope_kind = 'group' AND target_scope_key IS NOT NULL AND target_scope_key = owner_object_id AND target_scope_fence_seq >= 1)),
  CHECK (owner_kind <> 'project_disk' OR (target_scope_kind IS NOT NULL AND target_scope_kind = 'project' AND target_scope_key IS NOT NULL AND target_scope_key = owner_object_id AND target_scope_fence_seq >= 1)),
  CHECK (owner_kind NOT IN ('private_disk','company_disk','ai_org_disk') OR (target_scope_kind IS NOT NULL AND target_scope_kind = 'file_space' AND target_scope_key IS NOT NULL AND target_scope_key = owner_object_id AND target_scope_fence_seq >= 1)),
  CHECK (purged_at IS NULL OR file_name = '[PURGED_EXPIRED]')
);
CREATE UNIQUE INDEX IF NOT EXISTS a_doc_uploads_idem_uq
  ON torchling_governance.a_doc_upload_sessions (
    org, uploader_member_id, owner_kind, owner_object_id, coalesce(conversation_id, ''), idempotency_key
  );

CREATE TABLE IF NOT EXISTS torchling_governance.a_doc_upload_chunks (
  upload_id uuid NOT NULL,
  org text NOT NULL,
  total_chunks int NOT NULL CHECK (total_chunks BETWEEN 1 AND 1024),
  chunk_index int NOT NULL CHECK (chunk_index >= 0 AND chunk_index < total_chunks),
  chunk_size int NOT NULL CHECK (chunk_size BETWEEN 1 AND 16777216),
  chunk_sha256 text NOT NULL CHECK (chunk_sha256 ~ '^[0-9a-f]{64}$'),
  temp_storage_key text NOT NULL CHECK (length(btrim(temp_storage_key)) BETWEEN 1 AND 512),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (upload_id, chunk_index),
  FOREIGN KEY (org, upload_id, total_chunks)
    REFERENCES torchling_governance.a_doc_upload_sessions(org, id, total_chunks) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS torchling_governance.a_doc_upload_receipts (
  upload_session_snapshot_id uuid PRIMARY KEY,
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  terminal_state text NOT NULL DEFAULT 'open' CHECK (terminal_state IN (
    'open','completed','aborted','expired','rejected','member_departed_incomplete'
  )),
  resulting_doc_id uuid,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, upload_session_snapshot_id),
  FOREIGN KEY (org, resulting_doc_id) REFERENCES torchling_governance.a_doc_assets(org, id) ON DELETE RESTRICT,
  CHECK (terminal_state <> 'completed' OR resulting_doc_id IS NOT NULL),
  CHECK (terminal_state NOT IN ('aborted','expired','rejected','member_departed_incomplete') OR resulting_doc_id IS NULL)
);

CREATE TABLE IF NOT EXISTS torchling_governance.a_doc_upload_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id uuid NOT NULL,
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  upload_session_snapshot_id uuid NOT NULL,
  upload_id uuid REFERENCES torchling_governance.a_doc_upload_sessions(id) ON DELETE SET NULL,
  actor_user_id text NOT NULL,
  actor_member_snapshot_id text NOT NULL,
  actor_member_id text REFERENCES public.member(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN (
    'upload_initiated','upload_chunk_accepted','upload_completed',
    'upload_aborted','upload_expired','upload_rejected'
  )),
  resulting_doc_id uuid,
  redacted_expired_event boolean NOT NULL DEFAULT false,
  detail_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, event_id),
  FOREIGN KEY (org, upload_session_snapshot_id)
    REFERENCES torchling_governance.a_doc_upload_receipts(org, upload_session_snapshot_id) ON DELETE RESTRICT,
  FOREIGN KEY (org, resulting_doc_id) REFERENCES torchling_governance.a_doc_assets(org, id) ON DELETE RESTRICT,
  CHECK (event_type NOT IN ('upload_aborted','upload_expired','upload_rejected') OR resulting_doc_id IS NULL),
  CHECK (event_type <> 'upload_completed' OR resulting_doc_id IS NOT NULL),
  CHECK (redacted_expired_event = false OR detail_json = '{"redacted":true}'::jsonb)
);
CREATE INDEX IF NOT EXISTS a_doc_upload_events_idx
  ON torchling_governance.a_doc_upload_events (org, upload_session_snapshot_id, seq DESC);

CREATE TABLE IF NOT EXISTS torchling_governance.a_doc_promotion_grants (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  source_doc_id uuid NOT NULL,
  source_revision_id uuid NOT NULL,
  target_namespace text NOT NULL CHECK (target_namespace IN ('torchling-knowledge','torchling-artifacts')),
  target_space_id text NOT NULL,
  target_owner_kind text NOT NULL CHECK (target_owner_kind IN (
    'company_disk','project_disk','ai_org_disk','bot_knowledge'
  )),
  target_owner_object_id text NOT NULL CHECK (length(btrim(target_owner_object_id)) BETWEEN 1 AND 160),
  action text NOT NULL CHECK (action IN ('promote_to_space','promote_to_project','promote_to_delivery')),
  granted_by text NOT NULL,
  granted_member_snapshot_id text NOT NULL,
  granted_member_id text REFERENCES public.member(id) ON DELETE SET NULL,
  source_conversation_id text,
  confirm_token_hash text NOT NULL CHECK (confirm_token_hash ~ '^[0-9a-f]{64}$'),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 300),
  target_doc_id uuid NOT NULL,
  consumed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  purged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, confirm_token_hash),
  UNIQUE (org, granted_member_snapshot_id, target_owner_object_id, source_revision_id, action, confirm_token_hash),
  FOREIGN KEY (target_space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE CASCADE,
  FOREIGN KEY (org, source_doc_id, source_revision_id)
    REFERENCES torchling_governance.a_doc_revisions(org, doc_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (org, target_doc_id)
    REFERENCES torchling_governance.a_doc_assets(org, id) ON DELETE RESTRICT,
  CHECK (purged_at IS NULL OR reason = '[PURGED_EXPIRED]')
);

ALTER TABLE torchling_governance.a_doc_upload_sessions OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_doc_upload_chunks OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_doc_upload_receipts OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_doc_upload_events OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_doc_promotion_grants OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_doc_upload_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_upload_sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_upload_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_upload_chunks FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_upload_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_upload_receipts FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_upload_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_upload_events FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_promotion_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_promotion_grants FORCE ROW LEVEL SECURITY;

REVOKE ALL ON torchling_governance.a_doc_upload_sessions,
  torchling_governance.a_doc_upload_chunks,
  torchling_governance.a_doc_upload_receipts,
  torchling_governance.a_doc_upload_events,
  torchling_governance.a_doc_promotion_grants
  FROM PUBLIC, rakazo_app, rakazo_doc_engine;
GRANT SELECT ON torchling_governance.a_doc_upload_sessions TO rakazo_app;
GRANT SELECT, INSERT, UPDATE (file_name, status, result_doc_id, purged_at, updated_at)
  ON torchling_governance.a_doc_upload_sessions TO rakazo_doc_engine;
GRANT SELECT ON torchling_governance.a_doc_upload_chunks TO rakazo_app;
GRANT SELECT, INSERT, DELETE ON torchling_governance.a_doc_upload_chunks TO rakazo_doc_engine;
GRANT SELECT, INSERT, UPDATE (terminal_state, resulting_doc_id, updated_at)
  ON torchling_governance.a_doc_upload_receipts TO rakazo_doc_engine;
GRANT SELECT ON torchling_governance.a_doc_upload_events TO rakazo_app;
GRANT SELECT, INSERT, UPDATE (redacted_expired_event, detail_json) ON torchling_governance.a_doc_upload_events TO rakazo_doc_engine;
GRANT SELECT ON torchling_governance.a_doc_promotion_grants TO rakazo_app;
GRANT SELECT, INSERT, UPDATE (reason, purged_at) ON torchling_governance.a_doc_promotion_grants TO rakazo_doc_engine;

DROP POLICY IF EXISTS doc_upload_user_read ON torchling_governance.a_doc_upload_sessions;
CREATE POLICY doc_upload_user_read ON torchling_governance.a_doc_upload_sessions
  FOR SELECT TO rakazo_app
  USING (
    org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND uploader_user_id = nullif(current_setting('app.user_id', true), '')
    AND purged_at IS NULL AND status <> 'expired'
    AND (status <> 'open' OR expires_at > clock_timestamp())
    AND (bot_id IS NULL OR bot_id = nullif(current_setting('app.bot_id', true), ''))
    AND (conversation_id IS NULL OR conversation_id = nullif(current_setting('app.conversation_id', true), ''))
    AND EXISTS (
      SELECT 1 FROM public.member dm JOIN public."user" du ON du.id = dm."userId"
      WHERE dm.id = a_doc_upload_sessions.uploader_member_id AND dm."organizationId" = a_doc_upload_sessions.org
        AND dm."userId" = a_doc_upload_sessions.uploader_user_id
        AND du."deactivatedAt" IS NULL AND dm.role IN ('owner','admin','member')
    )
    AND (space_id IS NULL OR EXISTS (
      SELECT 1 FROM public.spaces sp JOIN public.space_members sm
        ON sm."spaceId" = sp.id AND sm."organizationId" = sp."organizationId"
      WHERE sp.id = a_doc_upload_sessions.space_id AND sp."organizationId" = a_doc_upload_sessions.org
        AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND sm."userId" = a_doc_upload_sessions.uploader_user_id
    ))
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_doc_revocation_fences fu
      WHERE fu.org = a_doc_upload_sessions.org AND fu.scope_kind = 'user_all'
        AND fu.scope_key = a_doc_upload_sessions.uploader_user_id AND fu.fence_seq <= a_doc_upload_sessions.user_fence_seq
    )
    AND (space_id IS NULL OR EXISTS (
      SELECT 1 FROM torchling_governance.a_doc_revocation_fences fs
      WHERE fs.org = a_doc_upload_sessions.org AND fs.scope_kind = 'space'
        AND fs.scope_key = a_doc_upload_sessions.space_id AND fs.fence_seq <= a_doc_upload_sessions.space_fence_seq
    ))
    AND (
      (owner_kind NOT IN ('group_chat','project_disk','private_disk','company_disk','ai_org_disk') AND target_scope_kind IS NULL)
      OR (
        target_scope_kind IS NOT NULL AND target_scope_key IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM torchling_governance.a_doc_revocation_fences ft
          WHERE ft.org = a_doc_upload_sessions.org AND ft.scope_kind = a_doc_upload_sessions.target_scope_kind
            AND ft.scope_key = a_doc_upload_sessions.target_scope_key AND ft.fence_seq <= a_doc_upload_sessions.target_scope_fence_seq
        )
      )
    )
    AND (
      (requires_customer_fence = false AND customer_id IS NULL)
      OR (
        requires_customer_fence = true AND customer_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM torchling_governance.a_doc_revocation_fences fc
          WHERE fc.org = a_doc_upload_sessions.org AND fc.scope_kind = 'customer'
            AND fc.scope_key = a_doc_upload_sessions.customer_id AND fc.fence_seq <= a_doc_upload_sessions.customer_fence_seq
        )
      )
    )
    AND (result_doc_id IS NULL OR EXISTS (
      SELECT 1 FROM torchling_governance.a_doc_assets a
      WHERE a.org = a_doc_upload_sessions.org AND a.id = a_doc_upload_sessions.result_doc_id
    ))
  );
DROP POLICY IF EXISTS doc_upload_engine_read ON torchling_governance.a_doc_upload_sessions;
CREATE POLICY doc_upload_engine_read ON torchling_governance.a_doc_upload_sessions
  FOR SELECT TO rakazo_doc_engine USING (org = nullif(current_setting('app.org_id', true), ''));
DROP POLICY IF EXISTS doc_upload_engine_insert ON torchling_governance.a_doc_upload_sessions;
CREATE POLICY doc_upload_engine_insert ON torchling_governance.a_doc_upload_sessions
  FOR INSERT TO rakazo_doc_engine
  WITH CHECK (org = nullif(current_setting('app.org_id', true), '') AND purged_at IS NULL);
DROP POLICY IF EXISTS doc_upload_engine_update ON torchling_governance.a_doc_upload_sessions;
CREATE POLICY doc_upload_engine_update ON torchling_governance.a_doc_upload_sessions
  FOR UPDATE TO rakazo_doc_engine
  USING (org = nullif(current_setting('app.org_id', true), '') AND purged_at IS NULL)
  WITH CHECK (
    org = nullif(current_setting('app.org_id', true), '')
    AND (
      purged_at IS NULL
      OR (
        file_name = '[PURGED_EXPIRED]'
        AND (
          status IN ('aborted','expired')
          OR EXISTS (
            SELECT 1 FROM torchling_governance.a_doc_assets a
            WHERE a.org = a_doc_upload_sessions.org AND a.id = a_doc_upload_sessions.result_doc_id
              AND a.customer_expires_at IS NOT NULL AND a.customer_expires_at <= clock_timestamp()
          )
        )
      )
    )
  );

DROP POLICY IF EXISTS doc_chunk_user_read ON torchling_governance.a_doc_upload_chunks;
CREATE POLICY doc_chunk_user_read ON torchling_governance.a_doc_upload_chunks
  FOR SELECT TO rakazo_app
  USING (
    org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (SELECT 1 FROM torchling_governance.a_doc_upload_sessions s WHERE s.org = a_doc_upload_chunks.org AND s.id = a_doc_upload_chunks.upload_id)
  );
DROP POLICY IF EXISTS doc_chunk_engine_all ON torchling_governance.a_doc_upload_chunks;
CREATE POLICY doc_chunk_engine_all ON torchling_governance.a_doc_upload_chunks
  FOR ALL TO rakazo_doc_engine
  USING (org = nullif(current_setting('app.org_id', true), ''))
  WITH CHECK (org = nullif(current_setting('app.org_id', true), ''));

DROP POLICY IF EXISTS doc_upevt_user_read ON torchling_governance.a_doc_upload_events;
CREATE POLICY doc_upevt_user_read ON torchling_governance.a_doc_upload_events
  FOR SELECT TO rakazo_app
  USING (
    org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND redacted_expired_event = false AND upload_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM torchling_governance.a_doc_upload_sessions s WHERE s.org = a_doc_upload_events.org AND s.id = a_doc_upload_events.upload_id)
  );
DROP POLICY IF EXISTS doc_upevt_engine_read ON torchling_governance.a_doc_upload_events;
CREATE POLICY doc_upevt_engine_read ON torchling_governance.a_doc_upload_events
  FOR SELECT TO rakazo_doc_engine USING (org = nullif(current_setting('app.org_id', true), ''));
DROP POLICY IF EXISTS doc_upevt_engine_insert ON torchling_governance.a_doc_upload_events;
CREATE POLICY doc_upevt_engine_insert ON torchling_governance.a_doc_upload_events
  FOR INSERT TO rakazo_doc_engine
  WITH CHECK (org = nullif(current_setting('app.org_id', true), '') AND redacted_expired_event = false);
DROP POLICY IF EXISTS doc_uprec_engine_read ON torchling_governance.a_doc_upload_receipts;
CREATE POLICY doc_uprec_engine_read ON torchling_governance.a_doc_upload_receipts
  FOR SELECT TO rakazo_doc_engine USING (org = nullif(current_setting('app.org_id', true), ''));
DROP POLICY IF EXISTS doc_uprec_engine_insert ON torchling_governance.a_doc_upload_receipts;
CREATE POLICY doc_uprec_engine_insert ON torchling_governance.a_doc_upload_receipts
  FOR INSERT TO rakazo_doc_engine
  WITH CHECK (org = nullif(current_setting('app.org_id', true), '') AND terminal_state = 'open' AND resulting_doc_id IS NULL);
DROP POLICY IF EXISTS doc_uprec_engine_update ON torchling_governance.a_doc_upload_receipts;
CREATE POLICY doc_uprec_engine_update ON torchling_governance.a_doc_upload_receipts
  FOR UPDATE TO rakazo_doc_engine
  USING (org = nullif(current_setting('app.org_id', true), '') AND terminal_state = 'open')
  WITH CHECK (org = nullif(current_setting('app.org_id', true), '') AND terminal_state <> 'open');

DROP POLICY IF EXISTS doc_upevt_engine_purge_update ON torchling_governance.a_doc_upload_events;
CREATE POLICY doc_upevt_engine_purge_update ON torchling_governance.a_doc_upload_events
  FOR UPDATE TO rakazo_doc_engine
  USING (org = nullif(current_setting('app.org_id', true), '') AND redacted_expired_event = false)
  WITH CHECK (
    org = nullif(current_setting('app.org_id', true), '')
    AND redacted_expired_event = true AND detail_json = '{"redacted":true}'::jsonb
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_doc_upload_receipts r
      LEFT JOIN torchling_governance.a_doc_assets a ON a.org = r.org AND a.id = r.resulting_doc_id
      WHERE r.org = a_doc_upload_events.org
        AND r.upload_session_snapshot_id = a_doc_upload_events.upload_session_snapshot_id
        AND (
          (r.terminal_state = 'completed'
            AND a.customer_expires_at IS NOT NULL AND a.customer_expires_at <= clock_timestamp())
          OR r.terminal_state IN ('aborted','expired','rejected','member_departed_incomplete')
        )
    )
  );

DROP POLICY IF EXISTS doc_promo_user_read ON torchling_governance.a_doc_promotion_grants;
CREATE POLICY doc_promo_user_read ON torchling_governance.a_doc_promotion_grants
  FOR SELECT TO rakazo_app
  USING (
    org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND granted_by = nullif(current_setting('app.user_id', true), '') AND purged_at IS NULL
    AND (source_conversation_id IS NULL OR source_conversation_id = nullif(current_setting('app.conversation_id', true), ''))
    AND EXISTS (
      SELECT 1 FROM public.member dm JOIN public."user" du ON du.id = dm."userId"
      WHERE dm.id = a_doc_promotion_grants.granted_member_id AND dm."organizationId" = a_doc_promotion_grants.org
        AND dm."userId" = a_doc_promotion_grants.granted_by
        AND du."deactivatedAt" IS NULL AND dm.role IN ('owner','admin','member')
    )
    AND EXISTS (SELECT 1 FROM torchling_governance.a_doc_assets s WHERE s.org = a_doc_promotion_grants.org AND s.id = a_doc_promotion_grants.source_doc_id)
    AND EXISTS (SELECT 1 FROM torchling_governance.a_doc_assets t WHERE t.org = a_doc_promotion_grants.org AND t.id = a_doc_promotion_grants.target_doc_id)
  );
DROP POLICY IF EXISTS doc_promo_engine_read ON torchling_governance.a_doc_promotion_grants;
CREATE POLICY doc_promo_engine_read ON torchling_governance.a_doc_promotion_grants
  FOR SELECT TO rakazo_doc_engine USING (org = nullif(current_setting('app.org_id', true), ''));
DROP POLICY IF EXISTS doc_promo_engine_insert ON torchling_governance.a_doc_promotion_grants;
CREATE POLICY doc_promo_engine_insert ON torchling_governance.a_doc_promotion_grants
  FOR INSERT TO rakazo_doc_engine
  WITH CHECK (org = nullif(current_setting('app.org_id', true), '') AND purged_at IS NULL);
DROP POLICY IF EXISTS doc_promo_engine_purge_update ON torchling_governance.a_doc_promotion_grants;
CREATE POLICY doc_promo_engine_purge_update ON torchling_governance.a_doc_promotion_grants
  FOR UPDATE TO rakazo_doc_engine
  USING (
    org = nullif(current_setting('app.org_id', true), '') AND purged_at IS NULL
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_doc_assets a
      WHERE a.org = a_doc_promotion_grants.org
        AND a.id IN (a_doc_promotion_grants.source_doc_id, a_doc_promotion_grants.target_doc_id)
        AND a.customer_expires_at IS NOT NULL AND a.customer_expires_at <= clock_timestamp()
    )
  )
  WITH CHECK (org = nullif(current_setting('app.org_id', true), '') AND purged_at IS NOT NULL AND reason = '[PURGED_EXPIRED]');

COMMIT;
