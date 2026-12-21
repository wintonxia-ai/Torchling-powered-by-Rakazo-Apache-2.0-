-- Stage C SQL 1/4: revocation fences, core assets, immutable revisions, and ACL projection.
-- Provision non-inheriting login roles rakazo_app and rakazo_doc_engine before running.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '5s';
SELECT 1 / count(*) FROM pg_roles
 WHERE rolname = 'tl_stage_a_migrator'
   AND NOT rolcanlogin AND NOT rolinherit AND NOT rolsuper AND NOT rolbypassrls
   AND NOT pg_has_role('rakazo_app', oid, 'MEMBER')
   AND NOT pg_has_role(oid, 'rakazo_app', 'MEMBER')
   AND NOT pg_has_role('rakazo_doc_engine', oid, 'MEMBER')
   AND NOT pg_has_role(oid, 'rakazo_doc_engine', 'MEMBER');
SELECT 1 / count(*) FROM pg_roles
 WHERE rolname = 'rakazo_app'
   AND rolcanlogin AND NOT rolinherit AND NOT rolsuper AND NOT rolbypassrls;
SELECT 1 / count(*) FROM pg_roles
 WHERE rolname = 'rakazo_doc_engine'
   AND rolcanlogin AND NOT rolinherit
   AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb
   AND NOT pg_has_role('rakazo_app', oid, 'MEMBER')
   AND NOT pg_has_role(oid, 'rakazo_app', 'MEMBER');
GRANT USAGE ON SCHEMA torchling_governance, public TO rakazo_doc_engine;
GRANT USAGE ON SCHEMA torchling_governance TO tl_stage_a_migrator;

CREATE TABLE IF NOT EXISTS torchling_governance.a_doc_revocation_fences (
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  scope_kind text NOT NULL CHECK (scope_kind IN (
    'user_all','space','project','group','customer','file_space','role_subject','ref_target'
  )),
  scope_key text NOT NULL CHECK (length(btrim(scope_key)) BETWEEN 1 AND 200),
  fence_seq bigint NOT NULL DEFAULT 1 CHECK (fence_seq >= 1),
  fenced_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 120),
  actor_id text NOT NULL CHECK (length(btrim(actor_id)) BETWEEN 1 AND 120),
  PRIMARY KEY (org, scope_kind, scope_key),
  CHECK (scope_kind = 'ref_target' OR length(btrim(scope_key)) <= 160)
);
CREATE INDEX IF NOT EXISTS a_doc_fences_time_idx
  ON torchling_governance.a_doc_revocation_fences (org, fenced_at DESC);

CREATE TABLE IF NOT EXISTS torchling_governance.a_doc_assets (
  id uuid PRIMARY KEY,
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  namespace text NOT NULL CHECK (namespace IN (
    'torchling-attachments','torchling-knowledge','torchling-artifacts','torchling-generated','torchling-temp'
  )),
  space_id text,
  source_project_id text,
  source_group_id text,
  source_file_space_id text,
  customer_id text,
  owner_kind text NOT NULL CHECK (owner_kind IN (
    'direct_dialogue','group_chat','public_bot_conversation','workbench_conversation',
    'private_disk','company_disk','project_disk','ai_org_disk','bot_knowledge',
    'enterprise_standard','ai_org_charter','work_order','work_delivery','external_drive'
  )),
  owner_object_id text NOT NULL CHECK (length(btrim(owner_object_id)) BETWEEN 1 AND 160),
  conversation_id text,
  bot_id text,
  source_kind text NOT NULL CHECK (source_kind IN (
    'native_upload','file_space_entry','dialogue_file','group_file','chat_upload',
    'public_bot_file','work_artifact','enterprise_standard_version','ai_org_charter',
    'external_drive','converted_native'
  )),
  legacy_ref text,
  quota_counted boolean NOT NULL DEFAULT true,
  file_name text NOT NULL CHECK (
    length(btrim(file_name)) BETWEEN 1 AND 200
    AND file_name !~ '[/\\[:cntrl:]]' AND file_name NOT IN ('.','..')
  ),
  ext text NOT NULL CHECK (ext ~ '^[a-z0-9]{1,16}$'),
  detected_mime text NOT NULL CHECK (length(btrim(detected_mime)) BETWEEN 3 AND 160),
  declared_mime text NOT NULL DEFAULT 'application/octet-stream',
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 0 AND 536870912),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  current_revision_id uuid,
  current_revision_no int NOT NULL DEFAULT 1 CHECK (current_revision_no > 0),
  current_etag text NOT NULL CHECK (length(btrim(current_etag)) BETWEEN 8 AND 128),
  security_state text NOT NULL DEFAULT 'verified' CHECK (security_state IN (
    'verified','quarantined','rejected','purged_expired'
  )),
  customer_expires_at timestamptz,
  customer_purged_at timestamptz,
  deleted_at timestamptz,
  deleted_by text,
  created_by text NOT NULL,
  created_member_snapshot_id text NOT NULL,
  created_member_id text REFERENCES public.member(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, id),
  UNIQUE (org, source_kind, legacy_ref),
  FOREIGN KEY (space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE CASCADE,
  CHECK (owner_kind <> 'public_bot_conversation' OR (
    conversation_id IS NOT NULL AND bot_id IS NOT NULL AND namespace = 'torchling-attachments'
  )),
  CHECK (owner_kind <> 'ai_org_charter' OR space_id IS NOT NULL),
  CHECK (deleted_at IS NULL OR deleted_by IS NOT NULL),
  CHECK (customer_purged_at IS NULL OR (customer_expires_at IS NOT NULL AND customer_purged_at >= customer_expires_at)),
  CHECK (
    (security_state = 'purged_expired' AND customer_purged_at IS NOT NULL
      AND file_name = '[PURGED_EXPIRED]' AND size_bytes = 0)
    OR (security_state <> 'purged_expired' AND customer_purged_at IS NULL AND size_bytes >= 1)
  )
);
CREATE INDEX IF NOT EXISTS a_doc_assets_scope_idx
  ON torchling_governance.a_doc_assets (org, space_id, namespace, updated_at DESC);
CREATE INDEX IF NOT EXISTS a_doc_assets_owner_idx
  ON torchling_governance.a_doc_assets (org, owner_kind, owner_object_id);
CREATE INDEX IF NOT EXISTS a_doc_assets_pubconv_idx
  ON torchling_governance.a_doc_assets (org, created_by, bot_id, conversation_id)
  WHERE owner_kind = 'public_bot_conversation';
CREATE INDEX IF NOT EXISTS a_doc_assets_cust_exp_idx
  ON torchling_governance.a_doc_assets (org, customer_expires_at)
  WHERE customer_expires_at IS NOT NULL AND customer_purged_at IS NULL;

CREATE TABLE IF NOT EXISTS torchling_governance.a_doc_revisions (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  doc_id uuid NOT NULL,
  revision_no int NOT NULL CHECK (revision_no > 0),
  parent_revision_id uuid,
  etag text NOT NULL CHECK (length(btrim(etag)) BETWEEN 8 AND 128),
  storage_backend text NOT NULL CHECK (storage_backend IN (
    'local_managed','s3_compatible','legacy_pg_bytea','external_drive','purged_expired'
  )),
  storage_key text NOT NULL CHECK (length(btrim(storage_key)) BETWEEN 1 AND 512),
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 0 AND 536870912),
  logical_ir_json jsonb,
  outline_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  actor_type text NOT NULL CHECK (actor_type IN ('human','bot','system_convert')),
  actor_id text NOT NULL,
  actor_member_snapshot_id text,
  actor_member_id text REFERENCES public.member(id) ON DELETE SET NULL,
  actor_bot_id text,
  work_id uuid,
  attempt_id uuid,
  change_summary text NOT NULL DEFAULT '' CHECK (length(change_summary) <= 500),
  purged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, doc_id, revision_no),
  UNIQUE (org, doc_id, id),
  FOREIGN KEY (org, doc_id) REFERENCES torchling_governance.a_doc_assets(org, id) ON DELETE CASCADE,
  FOREIGN KEY (org, doc_id, parent_revision_id) REFERENCES torchling_governance.a_doc_revisions(org, doc_id, id),
  CHECK (actor_type <> 'human' OR actor_member_snapshot_id IS NOT NULL),
  CHECK ((revision_no = 1 AND parent_revision_id IS NULL) OR (revision_no > 1 AND parent_revision_id IS NOT NULL)),
  CHECK (
    (storage_backend = 'purged_expired' AND purged_at IS NOT NULL AND size_bytes = 0
      AND logical_ir_json IS NULL AND outline_json = '[]'::jsonb
      AND change_summary = '[PURGED_EXPIRED]' AND storage_key = 'purged://' || id::text)
    OR (storage_backend <> 'purged_expired' AND purged_at IS NULL AND size_bytes >= 1)
  )
);
CREATE INDEX IF NOT EXISTS a_doc_revisions_doc_idx
  ON torchling_governance.a_doc_revisions (org, doc_id, revision_no DESC);

ALTER TABLE torchling_governance.a_doc_assets DROP CONSTRAINT IF EXISTS a_doc_assets_current_rev_fk;
ALTER TABLE torchling_governance.a_doc_assets
  ADD CONSTRAINT a_doc_assets_current_rev_fk
  FOREIGN KEY (org, id, current_revision_id)
  REFERENCES torchling_governance.a_doc_revisions(org, doc_id, id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE IF NOT EXISTS torchling_governance.a_doc_access_grants (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  doc_id uuid NOT NULL,
  subject_user_id text NOT NULL,
  member_id text NOT NULL REFERENCES public.member(id) ON DELETE CASCADE,
  bot_id text,
  conversation_id text,
  source_layer text NOT NULL CHECK (source_layer IN (
    'private_owner','file_space_acl','group_participant','direct_dialogue_peer',
    'public_bot_conv_owner','workbench_owner','enterprise_standard_reader',
    'ai_org_member','work_order_party','bot_post_explicit','review_commenter'
  )),
  effective_perm text NOT NULL CHECK (effective_perm IN ('read','comment','edit')),
  can_download boolean NOT NULL DEFAULT true,
  can_share boolean NOT NULL DEFAULT false,
  can_delete boolean NOT NULL DEFAULT false,
  can_promote boolean NOT NULL DEFAULT false,
  user_fence_seq bigint NOT NULL DEFAULT 0 CHECK (user_fence_seq >= 0),
  role_fence_seq bigint NOT NULL DEFAULT 0 CHECK (role_fence_seq >= 0),
  space_fence_seq bigint NOT NULL DEFAULT 0 CHECK (space_fence_seq >= 0),
  project_fence_seq bigint NOT NULL DEFAULT 0 CHECK (project_fence_seq >= 0),
  group_fence_seq bigint NOT NULL DEFAULT 0 CHECK (group_fence_seq >= 0),
  customer_fence_seq bigint NOT NULL DEFAULT 0 CHECK (customer_fence_seq >= 0),
  file_space_fence_seq bigint NOT NULL DEFAULT 0 CHECK (file_space_fence_seq >= 0),
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text,
  synced_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org, doc_id) REFERENCES torchling_governance.a_doc_assets(org, id) ON DELETE CASCADE,
  FOREIGN KEY (org, subject_user_id) REFERENCES public.member("organizationId", "userId") ON DELETE CASCADE,
  CHECK (source_layer <> 'public_bot_conv_owner' OR (conversation_id IS NOT NULL AND bot_id IS NOT NULL)),
  CHECK (revoked_at IS NULL OR revoke_reason IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS a_doc_grants_scope_uq
  ON torchling_governance.a_doc_access_grants (
    org, doc_id, subject_user_id, member_id, source_layer, coalesce(conversation_id, ''), coalesce(bot_id, '')
  );
CREATE INDEX IF NOT EXISTS a_doc_grants_active_idx
  ON torchling_governance.a_doc_access_grants (org, doc_id, subject_user_id, member_id, effective_perm)
  WHERE revoked_at IS NULL;

ALTER TABLE torchling_governance.a_doc_revocation_fences OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_doc_assets OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_doc_revisions OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_doc_access_grants OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_doc_revocation_fences ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_revocation_fences FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_assets FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_revisions FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_access_grants FORCE ROW LEVEL SECURITY;

REVOKE ALL ON torchling_governance.a_doc_revocation_fences,
  torchling_governance.a_doc_assets,
  torchling_governance.a_doc_revisions,
  torchling_governance.a_doc_access_grants
  FROM PUBLIC, rakazo_app, rakazo_doc_engine;
GRANT SELECT, INSERT, UPDATE (fence_seq, fenced_at, reason, actor_id)
  ON torchling_governance.a_doc_revocation_fences TO rakazo_app;
GRANT SELECT, INSERT, UPDATE (fence_seq, fenced_at, reason, actor_id)
  ON torchling_governance.a_doc_revocation_fences TO rakazo_doc_engine;
GRANT SELECT ON torchling_governance.a_doc_assets TO rakazo_app;
GRANT SELECT, INSERT, UPDATE (
  file_name, size_bytes, sha256, current_revision_id, current_revision_no,
  current_etag, security_state, quota_counted, customer_purged_at, deleted_at, deleted_by, updated_at
) ON torchling_governance.a_doc_assets TO rakazo_doc_engine;
GRANT SELECT ON torchling_governance.a_doc_revisions TO rakazo_app;
GRANT SELECT, INSERT, UPDATE (
  storage_backend, storage_key, size_bytes, logical_ir_json, outline_json, change_summary, purged_at
) ON torchling_governance.a_doc_revisions TO rakazo_doc_engine;
GRANT SELECT ON torchling_governance.a_doc_access_grants TO rakazo_app;
GRANT SELECT, INSERT, UPDATE (
  effective_perm, can_download, can_share, can_delete, can_promote,
  user_fence_seq, role_fence_seq, space_fence_seq, project_fence_seq,
  group_fence_seq, customer_fence_seq, file_space_fence_seq,
  expires_at, revoked_at, revoke_reason, synced_by, updated_at
) ON torchling_governance.a_doc_access_grants TO rakazo_doc_engine;

DROP POLICY IF EXISTS doc_fence_app_rw ON torchling_governance.a_doc_revocation_fences;
CREATE POLICY doc_fence_app_rw ON torchling_governance.a_doc_revocation_fences
  FOR ALL TO rakazo_app
  USING (org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off')
  WITH CHECK (
    org = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND fenced_at >= clock_timestamp() - interval '5 seconds'
  );
DROP POLICY IF EXISTS doc_fence_engine_all ON torchling_governance.a_doc_revocation_fences;
CREATE POLICY doc_fence_engine_all ON torchling_governance.a_doc_revocation_fences
  FOR ALL TO rakazo_doc_engine
  USING (org = nullif(current_setting('app.org_id', true), ''))
  WITH CHECK (org = nullif(current_setting('app.org_id', true), ''));

DROP POLICY IF EXISTS doc_grant_user_read ON torchling_governance.a_doc_access_grants;
CREATE POLICY doc_grant_user_read ON torchling_governance.a_doc_access_grants
  FOR SELECT TO rakazo_app
  USING (
    org = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND subject_user_id = nullif(current_setting('app.user_id', true), '')
    AND revoked_at IS NULL
    AND (expires_at IS NULL OR expires_at > clock_timestamp())
    AND (conversation_id IS NULL OR conversation_id = nullif(current_setting('app.conversation_id', true), ''))
    AND (bot_id IS NULL OR bot_id = nullif(current_setting('app.bot_id', true), ''))
    AND EXISTS (
      SELECT 1 FROM public.member dm JOIN public."user" du ON du.id = dm."userId"
      WHERE dm.id = a_doc_access_grants.member_id AND dm."organizationId" = a_doc_access_grants.org
        AND dm."userId" = a_doc_access_grants.subject_user_id
        AND du."deactivatedAt" IS NULL AND dm.role IN ('owner','admin','member')
    )
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_doc_revocation_fences fu
      WHERE fu.org = a_doc_access_grants.org AND fu.scope_kind = 'user_all'
        AND fu.scope_key = a_doc_access_grants.subject_user_id AND fu.fence_seq <= a_doc_access_grants.user_fence_seq
    )
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_doc_revocation_fences fr
      WHERE fr.org = a_doc_access_grants.org AND fr.scope_kind = 'role_subject'
        AND fr.scope_key = a_doc_access_grants.subject_user_id AND fr.fence_seq <= a_doc_access_grants.role_fence_seq
    )
  );
DROP POLICY IF EXISTS doc_grant_engine_all ON torchling_governance.a_doc_access_grants;
CREATE POLICY doc_grant_engine_all ON torchling_governance.a_doc_access_grants
  FOR ALL TO rakazo_doc_engine
  USING (org = nullif(current_setting('app.org_id', true), ''))
  WITH CHECK (org = nullif(current_setting('app.org_id', true), ''));

DROP POLICY IF EXISTS doc_asset_user_read ON torchling_governance.a_doc_assets;
CREATE POLICY doc_asset_user_read ON torchling_governance.a_doc_assets
  FOR SELECT TO rakazo_app
  USING (
    org = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND deleted_at IS NULL AND security_state = 'verified' AND customer_purged_at IS NULL
    AND (customer_expires_at IS NULL OR customer_expires_at > clock_timestamp())
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_doc_access_grants g
      WHERE g.org = a_doc_assets.org AND g.doc_id = a_doc_assets.id
        AND g.subject_user_id = nullif(current_setting('app.user_id', true), '')
        AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > clock_timestamp())
        AND (
          a_doc_assets.owner_kind <> 'public_bot_conversation'
          OR (
            g.source_layer = 'public_bot_conv_owner'
            AND g.bot_id = a_doc_assets.bot_id AND g.bot_id = nullif(current_setting('app.bot_id', true), '')
            AND g.conversation_id = a_doc_assets.conversation_id
            AND g.conversation_id = nullif(current_setting('app.conversation_id', true), '')
          )
        )
        AND (a_doc_assets.space_id IS NULL OR EXISTS (
          SELECT 1 FROM torchling_governance.a_doc_revocation_fences f
          WHERE f.org = a_doc_assets.org AND f.scope_kind = 'space'
            AND f.scope_key = a_doc_assets.space_id AND f.fence_seq <= g.space_fence_seq))
        AND (a_doc_assets.source_project_id IS NULL OR EXISTS (
          SELECT 1 FROM torchling_governance.a_doc_revocation_fences f
          WHERE f.org = a_doc_assets.org AND f.scope_kind = 'project'
            AND f.scope_key = a_doc_assets.source_project_id AND f.fence_seq <= g.project_fence_seq))
        AND (a_doc_assets.source_group_id IS NULL OR EXISTS (
          SELECT 1 FROM torchling_governance.a_doc_revocation_fences f
          WHERE f.org = a_doc_assets.org AND f.scope_kind = 'group'
            AND f.scope_key = a_doc_assets.source_group_id AND f.fence_seq <= g.group_fence_seq))
        AND (a_doc_assets.customer_id IS NULL OR EXISTS (
          SELECT 1 FROM torchling_governance.a_doc_revocation_fences f
          WHERE f.org = a_doc_assets.org AND f.scope_kind = 'customer'
            AND f.scope_key = a_doc_assets.customer_id AND f.fence_seq <= g.customer_fence_seq))
        AND (a_doc_assets.source_file_space_id IS NULL OR EXISTS (
          SELECT 1 FROM torchling_governance.a_doc_revocation_fences f
          WHERE f.org = a_doc_assets.org AND f.scope_kind = 'file_space'
            AND f.scope_key = a_doc_assets.source_file_space_id AND f.fence_seq <= g.file_space_fence_seq))
    )
  );
DROP POLICY IF EXISTS doc_asset_engine_read ON torchling_governance.a_doc_assets;
CREATE POLICY doc_asset_engine_read ON torchling_governance.a_doc_assets
  FOR SELECT TO rakazo_doc_engine
  USING (org = nullif(current_setting('app.org_id', true), ''));
DROP POLICY IF EXISTS doc_asset_engine_insert ON torchling_governance.a_doc_assets;
CREATE POLICY doc_asset_engine_insert ON torchling_governance.a_doc_assets
  FOR INSERT TO rakazo_doc_engine
  WITH CHECK (org = nullif(current_setting('app.org_id', true), '') AND security_state <> 'purged_expired');
DROP POLICY IF EXISTS doc_asset_engine_update ON torchling_governance.a_doc_assets;
CREATE POLICY doc_asset_engine_update ON torchling_governance.a_doc_assets
  FOR UPDATE TO rakazo_doc_engine
  USING (org = nullif(current_setting('app.org_id', true), '') AND security_state <> 'purged_expired')
  WITH CHECK (
    org = nullif(current_setting('app.org_id', true), '')
    AND (
      security_state <> 'purged_expired'
      OR (
        customer_expires_at IS NOT NULL AND customer_expires_at <= clock_timestamp()
        AND customer_purged_at IS NOT NULL AND file_name = '[PURGED_EXPIRED]' AND size_bytes = 0
      )
    )
  );

DROP POLICY IF EXISTS doc_rev_user_read ON torchling_governance.a_doc_revisions;
CREATE POLICY doc_rev_user_read ON torchling_governance.a_doc_revisions
  FOR SELECT TO rakazo_app
  USING (
    org = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND storage_backend <> 'purged_expired' AND purged_at IS NULL
    AND EXISTS (SELECT 1 FROM torchling_governance.a_doc_assets a WHERE a.org = a_doc_revisions.org AND a.id = a_doc_revisions.doc_id)
  );
DROP POLICY IF EXISTS doc_rev_engine_read ON torchling_governance.a_doc_revisions;
CREATE POLICY doc_rev_engine_read ON torchling_governance.a_doc_revisions
  FOR SELECT TO rakazo_doc_engine
  USING (org = nullif(current_setting('app.org_id', true), ''));
DROP POLICY IF EXISTS doc_rev_engine_insert ON torchling_governance.a_doc_revisions;
CREATE POLICY doc_rev_engine_insert ON torchling_governance.a_doc_revisions
  FOR INSERT TO rakazo_doc_engine
  WITH CHECK (org = nullif(current_setting('app.org_id', true), '') AND storage_backend <> 'purged_expired' AND purged_at IS NULL);
DROP POLICY IF EXISTS doc_rev_engine_purge_update ON torchling_governance.a_doc_revisions;
CREATE POLICY doc_rev_engine_purge_update ON torchling_governance.a_doc_revisions
  FOR UPDATE TO rakazo_doc_engine
  USING (
    org = nullif(current_setting('app.org_id', true), '')
    AND storage_backend <> 'purged_expired' AND purged_at IS NULL
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_doc_assets a
      WHERE a.org = a_doc_revisions.org AND a.id = a_doc_revisions.doc_id
        AND a.customer_expires_at IS NOT NULL AND a.customer_expires_at <= clock_timestamp()
    )
  )
  WITH CHECK (
    org = nullif(current_setting('app.org_id', true), '')
    AND storage_backend = 'purged_expired' AND purged_at IS NOT NULL
    AND size_bytes = 0 AND logical_ir_json IS NULL AND outline_json = '[]'::jsonb
    AND change_summary = '[PURGED_EXPIRED]' AND storage_key = 'purged://' || id::text
  );

COMMIT;
