-- Stage C SQL 3/4: annotations, AI suggestion patches, formal references, and conversion jobs.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS torchling_governance.a_doc_annotations (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  doc_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  anchor_kind text NOT NULL CHECK (anchor_kind IN (
    'heading_block','text_lines','sheet_range','pdf_page','pdf_region','slide_node'
  )),
  anchor_json jsonb NOT NULL,
  body_md text NOT NULL CHECK (length(btrim(body_md)) BETWEEN 1 AND 4000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','archived','purged_expired')),
  author_type text NOT NULL CHECK (author_type IN ('human','bot')),
  author_id text NOT NULL,
  author_member_snapshot_id text,
  author_member_id text REFERENCES public.member(id) ON DELETE SET NULL,
  author_bot_id text,
  conversation_id text,
  resolved_by text,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org, doc_id, revision_id) REFERENCES torchling_governance.a_doc_revisions(org, doc_id, id) ON DELETE CASCADE,
  CHECK (author_type <> 'human' OR author_member_snapshot_id IS NOT NULL),
  CHECK (author_type <> 'bot' OR author_bot_id IS NOT NULL),
  CHECK (status <> 'purged_expired' OR (anchor_json = '{"purged":true}'::jsonb AND body_md = '[PURGED_EXPIRED]'))
);
CREATE INDEX IF NOT EXISTS a_doc_ann_doc_idx
  ON torchling_governance.a_doc_annotations (org, doc_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS torchling_governance.a_doc_ai_patches (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  doc_id uuid NOT NULL,
  base_revision_id uuid NOT NULL,
  base_etag text NOT NULL,
  proposer_type text NOT NULL CHECK (proposer_type IN ('bot','human')),
  proposer_id text NOT NULL,
  proposer_member_snapshot_id text,
  proposer_member_id text REFERENCES public.member(id) ON DELETE SET NULL,
  proposer_bot_id text,
  conversation_id text,
  work_id uuid,
  attempt_id uuid,
  ops_json jsonb NOT NULL,
  rationale text NOT NULL CHECK (length(btrim(rationale)) BETWEEN 1 AND 1000),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN (
    'proposed','accepted','rejected','superseded','expired','purged_expired'
  )),
  decided_by text,
  decided_member_snapshot_id text,
  decided_member_id text REFERENCES public.member(id) ON DELETE SET NULL,
  decided_at timestamptz,
  applied_revision_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org, doc_id, base_revision_id) REFERENCES torchling_governance.a_doc_revisions(org, doc_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org, doc_id, applied_revision_id) REFERENCES torchling_governance.a_doc_revisions(org, doc_id, id),
  CHECK (
    (status <> 'purged_expired' AND jsonb_typeof(ops_json) = 'array'
      AND jsonb_array_length(ops_json) BETWEEN 1 AND 200)
    OR (status = 'purged_expired' AND ops_json = '[]'::jsonb AND rationale = '[PURGED_EXPIRED]')
  ),
  CHECK (proposer_type <> 'bot' OR proposer_bot_id IS NOT NULL),
  CHECK (status <> 'accepted' OR (decided_by IS NOT NULL AND applied_revision_id IS NOT NULL)),
  CHECK (status <> 'rejected' OR (decided_by IS NOT NULL AND applied_revision_id IS NULL))
);
CREATE INDEX IF NOT EXISTS a_doc_patches_doc_idx
  ON torchling_governance.a_doc_ai_patches (org, doc_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS torchling_governance.a_doc_references (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  doc_id uuid NOT NULL,
  pinned_revision_id uuid NOT NULL,
  target_kind text NOT NULL CHECK (target_kind IN (
    'private_bookmark','file_space_folder','work_order_input','work_delivery_t32',
    'goal_evidence','milestone','workflow','skill','enterprise_standard_version',
    'ai_org_charter','knowledge_source','local_engineering'
  )),
  target_id text NOT NULL CHECK (length(btrim(target_id)) BETWEEN 1 AND 160),
  target_space_id text,
  business_version int CHECK (business_version IS NULL OR business_version > 0),
  batch_no int CHECK (batch_no IS NULL OR batch_no > 0),
  relation_kind text NOT NULL CHECK (relation_kind IN (
    'bookmark','folder_entry','input','delivery','evidence','citation','derived_from'
  )),
  redacted_expired_ref boolean NOT NULL DEFAULT false,
  created_by text NOT NULL,
  created_member_snapshot_id text NOT NULL,
  created_member_id text REFERENCES public.member(id) ON DELETE SET NULL,
  removed_at timestamptz,
  removed_by text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org, doc_id, pinned_revision_id) REFERENCES torchling_governance.a_doc_revisions(org, doc_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (target_space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE CASCADE,
  CHECK ((target_kind = 'private_bookmark' AND target_space_id IS NULL) OR (target_kind <> 'private_bookmark' AND target_space_id IS NOT NULL)),
  CHECK (target_kind <> 'work_delivery_t32' OR (business_version IS NOT NULL AND batch_no IS NOT NULL)),
  CHECK (removed_at IS NULL OR removed_by IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS a_doc_refs_active_uq
  ON torchling_governance.a_doc_references (
    org, doc_id, pinned_revision_id, target_kind, target_id, relation_kind,
    coalesce(business_version, 0), coalesce(batch_no, 0)
  ) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS a_doc_refs_target_idx
  ON torchling_governance.a_doc_references (org, target_kind, target_id)
  WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS torchling_governance.a_doc_ref_target_grants (
  id uuid PRIMARY KEY,
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  member_id text NOT NULL REFERENCES public.member(id) ON DELETE CASCADE,
  subject_user_id text NOT NULL,
  target_kind text NOT NULL CHECK (target_kind IN (
    'file_space_folder','work_order_input','work_delivery_t32',
    'goal_evidence','milestone','workflow','skill','enterprise_standard_version',
    'ai_org_charter','knowledge_source','local_engineering'
  )),
  target_id text NOT NULL CHECK (length(btrim(target_id)) BETWEEN 1 AND 160),
  target_space_id text NOT NULL,
  user_fence_seq bigint NOT NULL DEFAULT 1 CHECK (user_fence_seq >= 1),
  space_fence_seq bigint NOT NULL DEFAULT 1 CHECK (space_fence_seq >= 1),
  target_scope_kind text NOT NULL CHECK (target_scope_kind IN ('file_space','project','group','customer','ref_target')),
  target_scope_key text NOT NULL CHECK (length(btrim(target_scope_key)) BETWEEN 1 AND 200),
  target_scope_fence_seq bigint NOT NULL DEFAULT 1 CHECK (target_scope_fence_seq >= 1),
  revoked_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, member_id, target_kind, target_id),
  FOREIGN KEY (target_space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE CASCADE,
  CHECK (target_kind <> 'file_space_folder' OR (target_scope_kind = 'file_space' AND target_scope_key = target_id)),
  CHECK (target_kind = 'file_space_folder' OR (target_scope_kind = 'ref_target' AND target_scope_key = target_kind || ':' || target_id))
);
CREATE INDEX IF NOT EXISTS a_doc_reftgt_active_idx
  ON torchling_governance.a_doc_ref_target_grants (org, member_id, target_kind, target_id)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS torchling_governance.a_doc_conversion_jobs (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  doc_id uuid NOT NULL,
  source_revision_id uuid NOT NULL,
  job_kind text NOT NULL CHECK (job_kind IN (
    'thumbnail','text_index','docx_to_native','native_to_docx','pptx_proposal_export',
    'pdf_annotated_copy','legacy_preview','wopi_export'
  )),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN (
    'queued','running','succeeded','failed','timed_out','blocked_security','purged_expired'
  )),
  output_doc_id uuid,
  output_revision_id uuid,
  diff_report_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  sandbox_limits_json jsonb NOT NULL DEFAULT '{"network":"os_enforced_none","maxMemMb":512,"timeoutSec":30,"maxScratchMb":256}'::jsonb,
  error_code text,
  created_by text NOT NULL,
  created_member_snapshot_id text NOT NULL,
  created_member_id text REFERENCES public.member(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  FOREIGN KEY (org, doc_id, source_revision_id) REFERENCES torchling_governance.a_doc_revisions(org, doc_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org, output_doc_id, output_revision_id) REFERENCES torchling_governance.a_doc_revisions(org, doc_id, id),
  CHECK (status <> 'purged_expired' OR (diff_report_json = '{"purged":true}'::jsonb AND error_code = 'PURGED_EXPIRED'))
);

ALTER TABLE torchling_governance.a_doc_annotations OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_doc_ai_patches OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_doc_references OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_doc_ref_target_grants OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_doc_conversion_jobs OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_doc_annotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_annotations FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_ai_patches ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_ai_patches FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_references FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_ref_target_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_ref_target_grants FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_conversion_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_conversion_jobs FORCE ROW LEVEL SECURITY;

REVOKE ALL ON torchling_governance.a_doc_annotations,
  torchling_governance.a_doc_ai_patches,
  torchling_governance.a_doc_references,
  torchling_governance.a_doc_ref_target_grants,
  torchling_governance.a_doc_conversion_jobs
  FROM PUBLIC, rakazo_app, rakazo_doc_engine;
GRANT SELECT ON torchling_governance.a_doc_annotations TO rakazo_app;
GRANT SELECT, INSERT, UPDATE (anchor_json, body_md, status, resolved_by, resolved_at, updated_at)
  ON torchling_governance.a_doc_annotations TO rakazo_doc_engine;
GRANT SELECT ON torchling_governance.a_doc_ai_patches TO rakazo_app;
GRANT SELECT, INSERT, UPDATE (ops_json, rationale, status, decided_by, decided_member_snapshot_id, decided_member_id, decided_at, applied_revision_id, updated_at)
  ON torchling_governance.a_doc_ai_patches TO rakazo_doc_engine;
GRANT SELECT ON torchling_governance.a_doc_references TO rakazo_app;
GRANT SELECT, INSERT, UPDATE (removed_at, removed_by, redacted_expired_ref)
  ON torchling_governance.a_doc_references TO rakazo_doc_engine;
GRANT SELECT ON torchling_governance.a_doc_ref_target_grants TO rakazo_app;
GRANT SELECT, INSERT, UPDATE (user_fence_seq, space_fence_seq, target_scope_fence_seq, revoked_at, updated_at)
  ON torchling_governance.a_doc_ref_target_grants TO rakazo_doc_engine;
GRANT SELECT ON torchling_governance.a_doc_conversion_jobs TO rakazo_app;
GRANT SELECT, INSERT, UPDATE (status, output_doc_id, output_revision_id, diff_report_json, error_code, finished_at)
  ON torchling_governance.a_doc_conversion_jobs TO rakazo_doc_engine;

DROP POLICY IF EXISTS doc_ann_user_read ON torchling_governance.a_doc_annotations;
CREATE POLICY doc_ann_user_read ON torchling_governance.a_doc_annotations
  FOR SELECT TO rakazo_app
  USING (
    org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND status <> 'purged_expired'
    AND (conversation_id IS NULL OR conversation_id = nullif(current_setting('app.conversation_id', true), ''))
    AND EXISTS (SELECT 1 FROM torchling_governance.a_doc_assets a WHERE a.org = a_doc_annotations.org AND a.id = a_doc_annotations.doc_id)
  );
DROP POLICY IF EXISTS doc_ann_engine_read ON torchling_governance.a_doc_annotations;
CREATE POLICY doc_ann_engine_read ON torchling_governance.a_doc_annotations
  FOR SELECT TO rakazo_doc_engine USING (org = nullif(current_setting('app.org_id', true), ''));
DROP POLICY IF EXISTS doc_ann_engine_insert ON torchling_governance.a_doc_annotations;
CREATE POLICY doc_ann_engine_insert ON torchling_governance.a_doc_annotations
  FOR INSERT TO rakazo_doc_engine
  WITH CHECK (org = nullif(current_setting('app.org_id', true), '') AND status <> 'purged_expired');
DROP POLICY IF EXISTS doc_ann_engine_update ON torchling_governance.a_doc_annotations;
CREATE POLICY doc_ann_engine_update ON torchling_governance.a_doc_annotations
  FOR UPDATE TO rakazo_doc_engine
  USING (org = nullif(current_setting('app.org_id', true), '') AND status <> 'purged_expired')
  WITH CHECK (
    org = nullif(current_setting('app.org_id', true), '')
    AND (status <> 'purged_expired' OR (
      anchor_json = '{"purged":true}'::jsonb AND body_md = '[PURGED_EXPIRED]'
      AND EXISTS (
        SELECT 1 FROM torchling_governance.a_doc_assets a
        WHERE a.org = a_doc_annotations.org AND a.id = a_doc_annotations.doc_id
          AND a.customer_expires_at IS NOT NULL AND a.customer_expires_at <= clock_timestamp()
      )
    ))
  );

DROP POLICY IF EXISTS doc_patch_user_read ON torchling_governance.a_doc_ai_patches;
CREATE POLICY doc_patch_user_read ON torchling_governance.a_doc_ai_patches
  FOR SELECT TO rakazo_app
  USING (
    org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND status <> 'purged_expired'
    AND (conversation_id IS NULL OR conversation_id = nullif(current_setting('app.conversation_id', true), ''))
    AND EXISTS (SELECT 1 FROM torchling_governance.a_doc_assets a WHERE a.org = a_doc_ai_patches.org AND a.id = a_doc_ai_patches.doc_id)
  );
DROP POLICY IF EXISTS doc_patch_engine_read ON torchling_governance.a_doc_ai_patches;
CREATE POLICY doc_patch_engine_read ON torchling_governance.a_doc_ai_patches
  FOR SELECT TO rakazo_doc_engine USING (org = nullif(current_setting('app.org_id', true), ''));
DROP POLICY IF EXISTS doc_patch_engine_insert ON torchling_governance.a_doc_ai_patches;
CREATE POLICY doc_patch_engine_insert ON torchling_governance.a_doc_ai_patches
  FOR INSERT TO rakazo_doc_engine
  WITH CHECK (org = nullif(current_setting('app.org_id', true), '') AND status <> 'purged_expired');
DROP POLICY IF EXISTS doc_patch_engine_update ON torchling_governance.a_doc_ai_patches;
CREATE POLICY doc_patch_engine_update ON torchling_governance.a_doc_ai_patches
  FOR UPDATE TO rakazo_doc_engine
  USING (org = nullif(current_setting('app.org_id', true), '') AND status <> 'purged_expired')
  WITH CHECK (
    org = nullif(current_setting('app.org_id', true), '')
    AND (status <> 'purged_expired' OR (
      ops_json = '[]'::jsonb AND rationale = '[PURGED_EXPIRED]'
      AND EXISTS (
        SELECT 1 FROM torchling_governance.a_doc_assets a
        WHERE a.org = a_doc_ai_patches.org AND a.id = a_doc_ai_patches.doc_id
          AND a.customer_expires_at IS NOT NULL AND a.customer_expires_at <= clock_timestamp()
      )
    ))
  );

DROP POLICY IF EXISTS doc_ref_user_read ON torchling_governance.a_doc_references;
CREATE POLICY doc_ref_user_read ON torchling_governance.a_doc_references
  FOR SELECT TO rakazo_app
  USING (
    org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND removed_at IS NULL AND redacted_expired_ref = false
    AND EXISTS (SELECT 1 FROM torchling_governance.a_doc_assets a WHERE a.org = a_doc_references.org AND a.id = a_doc_references.doc_id)
    AND EXISTS (
      SELECT 1 FROM public.member dm JOIN public."user" du ON du.id = dm."userId"
      WHERE dm."organizationId" = a_doc_references.org
        AND dm."userId" = nullif(current_setting('app.user_id', true), '')
        AND du."deactivatedAt" IS NULL AND dm.role IN ('owner','admin','member')
        AND (
          (a_doc_references.target_kind = 'private_bookmark'
            AND a_doc_references.target_space_id IS NULL
            AND a_doc_references.created_by = dm."userId"
            AND a_doc_references.created_member_id = dm.id)
          OR (
            a_doc_references.target_kind <> 'private_bookmark'
            AND a_doc_references.target_space_id IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM public.spaces sp JOIN public.space_members sm
                ON sm."spaceId" = sp.id AND sm."organizationId" = sp."organizationId"
              WHERE sp.id = a_doc_references.target_space_id AND sp."organizationId" = a_doc_references.org
                AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND sm."userId" = dm."userId"
            )
            AND EXISTS (
              SELECT 1 FROM torchling_governance.a_doc_ref_target_grants tg
              WHERE tg.org = a_doc_references.org AND tg.member_id = dm.id
                AND tg.subject_user_id = dm."userId"
                AND tg.target_kind = a_doc_references.target_kind
                AND tg.target_id = a_doc_references.target_id
                AND tg.target_space_id = a_doc_references.target_space_id
                AND tg.revoked_at IS NULL
            )
          )
        )
    )
  );
DROP POLICY IF EXISTS doc_reftgt_user_read ON torchling_governance.a_doc_ref_target_grants;
CREATE POLICY doc_reftgt_user_read ON torchling_governance.a_doc_ref_target_grants
  FOR SELECT TO rakazo_app
  USING (
    org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND subject_user_id = nullif(current_setting('app.user_id', true), '') AND revoked_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.member dm JOIN public."user" du ON du.id = dm."userId"
      WHERE dm.id = a_doc_ref_target_grants.member_id AND dm."organizationId" = a_doc_ref_target_grants.org
        AND dm."userId" = a_doc_ref_target_grants.subject_user_id
        AND du."deactivatedAt" IS NULL AND dm.role IN ('owner','admin','member')
    )
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_doc_revocation_fences fu
      WHERE fu.org = a_doc_ref_target_grants.org AND fu.scope_kind = 'user_all'
        AND fu.scope_key = a_doc_ref_target_grants.subject_user_id AND fu.fence_seq <= a_doc_ref_target_grants.user_fence_seq
    )
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_doc_revocation_fences fs
      WHERE fs.org = a_doc_ref_target_grants.org AND fs.scope_kind = 'space'
        AND fs.scope_key = a_doc_ref_target_grants.target_space_id AND fs.fence_seq <= a_doc_ref_target_grants.space_fence_seq
    )
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_doc_revocation_fences ft
      WHERE ft.org = a_doc_ref_target_grants.org AND ft.scope_kind = a_doc_ref_target_grants.target_scope_kind
        AND ft.scope_key = a_doc_ref_target_grants.target_scope_key AND ft.fence_seq <= a_doc_ref_target_grants.target_scope_fence_seq
    )
  );
DROP POLICY IF EXISTS doc_reftgt_engine_all ON torchling_governance.a_doc_ref_target_grants;
CREATE POLICY doc_reftgt_engine_all ON torchling_governance.a_doc_ref_target_grants
  FOR ALL TO rakazo_doc_engine
  USING (org = nullif(current_setting('app.org_id', true), ''))
  WITH CHECK (org = nullif(current_setting('app.org_id', true), ''));
DROP POLICY IF EXISTS doc_ref_engine_read ON torchling_governance.a_doc_references;
CREATE POLICY doc_ref_engine_read ON torchling_governance.a_doc_references
  FOR SELECT TO rakazo_doc_engine USING (org = nullif(current_setting('app.org_id', true), ''));
DROP POLICY IF EXISTS doc_ref_engine_insert ON torchling_governance.a_doc_references;
CREATE POLICY doc_ref_engine_insert ON torchling_governance.a_doc_references
  FOR INSERT TO rakazo_doc_engine
  WITH CHECK (org = nullif(current_setting('app.org_id', true), '') AND redacted_expired_ref = false);
DROP POLICY IF EXISTS doc_ref_engine_update ON torchling_governance.a_doc_references;
CREATE POLICY doc_ref_engine_update ON torchling_governance.a_doc_references
  FOR UPDATE TO rakazo_doc_engine
  USING (org = nullif(current_setting('app.org_id', true), '') AND redacted_expired_ref = false)
  WITH CHECK (
    org = nullif(current_setting('app.org_id', true), '')
    AND (redacted_expired_ref = false OR EXISTS (
      SELECT 1 FROM torchling_governance.a_doc_assets a
      WHERE a.org = a_doc_references.org AND a.id = a_doc_references.doc_id
        AND a.customer_expires_at IS NOT NULL AND a.customer_expires_at <= clock_timestamp()
    ))
  );

DROP POLICY IF EXISTS doc_conv_user_read ON torchling_governance.a_doc_conversion_jobs;
CREATE POLICY doc_conv_user_read ON torchling_governance.a_doc_conversion_jobs
  FOR SELECT TO rakazo_app
  USING (
    org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND status <> 'purged_expired'
    AND EXISTS (SELECT 1 FROM torchling_governance.a_doc_assets a WHERE a.org = a_doc_conversion_jobs.org AND a.id = a_doc_conversion_jobs.doc_id)
  );
DROP POLICY IF EXISTS doc_conv_engine_read ON torchling_governance.a_doc_conversion_jobs;
CREATE POLICY doc_conv_engine_read ON torchling_governance.a_doc_conversion_jobs
  FOR SELECT TO rakazo_doc_engine USING (org = nullif(current_setting('app.org_id', true), ''));
DROP POLICY IF EXISTS doc_conv_engine_insert ON torchling_governance.a_doc_conversion_jobs;
CREATE POLICY doc_conv_engine_insert ON torchling_governance.a_doc_conversion_jobs
  FOR INSERT TO rakazo_doc_engine
  WITH CHECK (org = nullif(current_setting('app.org_id', true), '') AND status <> 'purged_expired');
DROP POLICY IF EXISTS doc_conv_engine_update ON torchling_governance.a_doc_conversion_jobs;
CREATE POLICY doc_conv_engine_update ON torchling_governance.a_doc_conversion_jobs
  FOR UPDATE TO rakazo_doc_engine
  USING (org = nullif(current_setting('app.org_id', true), '') AND status <> 'purged_expired')
  WITH CHECK (
    org = nullif(current_setting('app.org_id', true), '')
    AND (status <> 'purged_expired' OR (
      diff_report_json = '{"purged":true}'::jsonb AND error_code = 'PURGED_EXPIRED'
      AND EXISTS (
        SELECT 1 FROM torchling_governance.a_doc_assets a
        WHERE a.org = a_doc_conversion_jobs.org AND a.id = a_doc_conversion_jobs.doc_id
          AND a.customer_expires_at IS NOT NULL AND a.customer_expires_at <= clock_timestamp()
      )
    ))
  );

COMMIT;
