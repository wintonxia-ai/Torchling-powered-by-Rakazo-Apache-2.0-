BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '4s';
GRANT CREATE ON SCHEMA torchling_governance TO tl_stage_a_migrator;

CREATE TABLE IF NOT EXISTS torchling_governance.visual_studio_sessions (
  session_id text PRIMARY KEY CHECK (session_id COLLATE "C" ~ '^[a-zA-Z0-9_-]{8,64}$'),
  org_id text NOT NULL,
  space_id text NOT NULL,
  scope_type text NOT NULL CHECK (scope_type IN ('bot_thread', 'managed_group')),
  thread_id text,
  group_id text,
  card_message_id text NOT NULL,
  bound_bot_id text NOT NULL,
  creator_user_id text NOT NULL,
  approver_user_ids text[] NOT NULL DEFAULT '{}',
  target_file_space_id uuid,
  status text NOT NULL DEFAULT 'idle' CHECK (
    status IN ('idle','draft','generating','approving','approved','failed_compensation','voided')
  ),
  current_round_no integer NOT NULL DEFAULT 0 CHECK (current_round_no >= 0),
  state_version bigint NOT NULL DEFAULT 1 CHECK (state_version BETWEEN 1 AND 9007199254740991),
  busy_by_user_id text,
  busy_by_display_name text,
  busy_lease_token text,
  busy_expires_at timestamptz,
  approve_idempotency_key text UNIQUE CHECK (approve_idempotency_key ~ '^[0-9a-f]{64}$'),
  approved_round_no integer CHECK (approved_round_no BETWEEN 1 AND current_round_no),
  approved_by text,
  approved_at timestamptz,
  final_entry_id uuid,
  final_doc_asset_id uuid,
  recipe_entry_id uuid,
  recipe_doc_asset_id uuid,
  upstream_cleanup_state text CHECK (upstream_cleanup_state IN ('pending','acked')),
  cleanup_token_sha256 text CHECK (cleanup_token_sha256 ~ '^[0-9a-f]{64}$'),
  latest_draft_meta jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id, space_id, card_message_id),
  CHECK ((scope_type = 'bot_thread') = (thread_id IS NOT NULL)),
  CHECK ((scope_type = 'managed_group') = (group_id IS NOT NULL)),
  CHECK (scope_type = 'managed_group' OR target_file_space_id IS NOT NULL),
  CHECK (num_nonnulls(busy_by_user_id,busy_by_display_name,busy_lease_token,busy_expires_at)
         = CASE WHEN status IN ('generating','approving') THEN 4 ELSE 0 END),
  CHECK ((status IN ('approving','failed_compensation','approved')) = (approve_idempotency_key IS NOT NULL)),
  CHECK (status NOT IN ('draft','approving','failed_compensation','approved') OR current_round_no > 0),
  CHECK (status <> 'idle' OR current_round_no = 0),
  CHECK (num_nonnulls(approved_round_no,approved_by,approved_at,upstream_cleanup_state,cleanup_token_sha256)
         = CASE WHEN status = 'approved' THEN 5 ELSE 0 END),
  CHECK (approve_idempotency_key IS NOT NULL OR
         num_nonnulls(final_entry_id,final_doc_asset_id,recipe_entry_id,recipe_doc_asset_id) = 0),
  CHECK (target_file_space_id IS NULL OR (final_doc_asset_id IS NULL AND recipe_doc_asset_id IS NULL)),
  CHECK (target_file_space_id IS NOT NULL OR (final_entry_id IS NULL AND recipe_entry_id IS NULL)),
  CHECK (recipe_entry_id IS NULL OR final_entry_id IS NOT NULL),
  CHECK (recipe_doc_asset_id IS NULL OR final_doc_asset_id IS NOT NULL),
  CHECK (status <> 'approved' OR num_nonnulls(recipe_entry_id,recipe_doc_asset_id) = 1),
  CHECK ((latest_draft_meta IS NOT NULL) = (current_round_no > 0 AND status NOT IN ('approved','voided'))),
  CHECK (latest_draft_meta IS NULL OR (
    jsonb_typeof(latest_draft_meta) = 'object'
    AND latest_draft_meta ?& ARRAY['versions','elementTags']
    AND latest_draft_meta - 'versions' - 'elementTags' = '{}'::jsonb
    AND jsonb_typeof(latest_draft_meta->'versions') = 'array'
    AND jsonb_array_length(latest_draft_meta->'versions') = current_round_no
    AND jsonb_typeof(latest_draft_meta->'elementTags') = 'array'
    AND jsonb_array_length(latest_draft_meta->'elementTags') <= 3
    AND latest_draft_meta::text !~* '("raw(_url)?"[[:space:]]*:|/raw\M|//|:[[:space:]]*8446|%[0-9a-f]{2})'
  ))
);

CREATE INDEX IF NOT EXISTS visual_studio_group_cards_idx
  ON torchling_governance.visual_studio_sessions (org_id,space_id,group_id,card_message_id)
  WHERE scope_type = 'managed_group';
CREATE INDEX IF NOT EXISTS visual_studio_pending_idx
  ON torchling_governance.visual_studio_sessions (org_id,space_id,updated_at)
  WHERE upstream_cleanup_state = 'pending';

ALTER TABLE torchling_governance.visual_studio_sessions OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.visual_studio_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.visual_studio_sessions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.visual_studio_sessions FROM PUBLIC, rakazo_app;
GRANT SELECT, INSERT (
  session_id,org_id,space_id,scope_type,thread_id,group_id,card_message_id,bound_bot_id,
  creator_user_id,approver_user_ids,target_file_space_id
), UPDATE (
  status,current_round_no,state_version,busy_by_user_id,busy_by_display_name,busy_lease_token,
  busy_expires_at,approve_idempotency_key,approved_round_no,approved_by,approved_at,
  final_entry_id,final_doc_asset_id,recipe_entry_id,recipe_doc_asset_id,upstream_cleanup_state,
  cleanup_token_sha256,latest_draft_meta,updated_at
) ON torchling_governance.visual_studio_sessions TO rakazo_app;

-- Restrictive for every command, including background acknowledgements.
DROP POLICY IF EXISTS visual_tenant ON torchling_governance.visual_studio_sessions;
CREATE POLICY visual_tenant ON torchling_governance.visual_studio_sessions
  AS RESTRICTIVE FOR ALL TO rakazo_app
  USING (
    org_id = nullif(current_setting('app.org_id', true), '')
    AND space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
  );

-- The same visibility predicate applies to new row values. VS-1 checks operation-specific rights.
DROP POLICY IF EXISTS visual_actor ON torchling_governance.visual_studio_sessions;
CREATE POLICY visual_actor ON torchling_governance.visual_studio_sessions
  FOR ALL TO rakazo_app
  USING (
    (scope_type = 'bot_thread' AND creator_user_id = nullif(current_setting('app.user_id', true), ''))
    OR (scope_type = 'managed_group' AND EXISTS (
      SELECT 1 FROM torchling_governance.group_participants p
      WHERE p.org = visual_studio_sessions.org_id AND p.space_id = visual_studio_sessions.space_id
        AND p.group_id = visual_studio_sessions.group_id AND p.kind = 'human'
        AND p.subject_id = nullif(current_setting('app.user_id', true), '')
        AND p.left_at IS NULL AND p.revoked_at IS NULL
        AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE
    ))
    OR (status = 'approved' AND cleanup_token_sha256 = current_setting('app.visual_cleanup_sha256', true))
  );

DROP POLICY IF EXISTS visual_creator ON torchling_governance.visual_studio_sessions;
CREATE POLICY visual_creator ON torchling_governance.visual_studio_sessions
  AS RESTRICTIVE FOR INSERT TO rakazo_app
  WITH CHECK (creator_user_id = nullif(current_setting('app.user_id', true), '') AND status = 'idle');

REVOKE CREATE ON SCHEMA torchling_governance FROM tl_stage_a_migrator;
COMMIT;
