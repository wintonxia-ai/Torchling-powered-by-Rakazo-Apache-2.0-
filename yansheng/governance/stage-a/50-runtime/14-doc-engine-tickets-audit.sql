-- Stage C SQL 2/4: tickets, epochs, audit, block events, and engine minimal external read grants.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS torchling_governance.a_doc_open_tickets (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  doc_id uuid NOT NULL,
  user_id text NOT NULL,
  member_id text NOT NULL REFERENCES public.member(id) ON DELETE CASCADE,
  session_id text NOT NULL,
  bot_id text,
  conversation_id text,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  channel_kind text NOT NULL DEFAULT 'api_bearer' CHECK (channel_kind IN ('api_bearer','media_stream','wopi_token')),
  derived_perm text NOT NULL CHECK (derived_perm IN ('read','comment','edit')),
  bound_revision_id uuid NOT NULL,
  bound_etag text NOT NULL CHECK (length(btrim(bound_etag)) BETWEEN 8 AND 128),
  bound_global_epoch bigint NOT NULL CHECK (bound_global_epoch > 0),
  bound_user_epoch bigint NOT NULL CHECK (bound_user_epoch > 0),
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoke_reason text,
  FOREIGN KEY (org, doc_id, bound_revision_id) REFERENCES torchling_governance.a_doc_revisions(org, doc_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org, user_id) REFERENCES public.member("organizationId", "userId") ON DELETE CASCADE,
  CHECK (expires_at > issued_at AND expires_at <= issued_at + interval '15 minutes'),
  CHECK (channel_kind <> 'media_stream' OR (derived_perm = 'read' AND expires_at <= issued_at + interval '5 minutes')),
  CHECK (revoked_at IS NULL OR revoke_reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS a_doc_tickets_active_idx
  ON torchling_governance.a_doc_open_tickets (org, doc_id, user_id, member_id, derived_perm)
  WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS a_doc_tickets_exp_idx
  ON torchling_governance.a_doc_open_tickets (expires_at);

CREATE TABLE IF NOT EXISTS torchling_governance.a_doc_acl_epochs (
  org text NOT NULL,
  doc_id uuid NOT NULL,
  subject_user_id text NOT NULL,
  revocation_epoch bigint NOT NULL DEFAULT 1 CHECK (revocation_epoch > 0),
  last_event_kind text NOT NULL CHECK (last_event_kind IN (
    'init','downgrade_readonly','downgrade_comment','revoke_read','deleted','expired'
  )),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org, doc_id, subject_user_id),
  FOREIGN KEY (org, doc_id) REFERENCES torchling_governance.a_doc_assets(org, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS torchling_governance.a_doc_audit_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id uuid NOT NULL,
  org text NOT NULL,
  doc_id uuid NOT NULL,
  revision_id uuid,
  actor_type text NOT NULL CHECK (actor_type IN ('human','bot','system')),
  actor_id text NOT NULL,
  actor_member_snapshot_id text,
  actor_member_id text REFERENCES public.member(id) ON DELETE SET NULL,
  actor_bot_id text,
  work_id uuid,
  attempt_id uuid,
  action text NOT NULL CHECK (action IN (
    'uploaded','opened','saved','restored','exported','downloaded','shared',
    'annotated','annotation_resolved','ai_outline','ai_read_range','ai_patch_proposed',
    'ai_patch_accepted','ai_patch_rejected','ai_patch_applied','converted_native',
    'wopi_opened','wopi_saved','perm_downgraded','access_revoked','ref_linked',
    'ref_unlinked','promoted','soft_deleted','customer_expired','customer_purged',
    'run_aborted_message_recalled'
  )),
  detail_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, event_id),
  FOREIGN KEY (org, doc_id) REFERENCES torchling_governance.a_doc_assets(org, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS a_doc_audit_doc_seq_idx
  ON torchling_governance.a_doc_audit_events (org, doc_id, seq DESC);

CREATE TABLE IF NOT EXISTS torchling_governance.a_doc_block_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id uuid NOT NULL,
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  doc_id uuid,
  actor_user_id text,
  actor_member_snapshot_id text,
  actor_member_id text REFERENCES public.member(id) ON DELETE SET NULL,
  actor_bot_id text,
  reason_code text NOT NULL CHECK (reason_code IN (
    'MAGIC_MISMATCH','MACRO_BLOCKED','SIZE_EXCEEDED','UNTRUSTED_HTML_SCRIPT',
    'ZIP_BOMB_OR_XXE','TICKET_EXPIRED','TICKET_REVOKED','COOKIE_FORBIDDEN_ON_STREAM',
    'WRITE_DOWNGRADED_READONLY','COMMENT_FORBIDDEN_ON_READ','CROSS_USER_PUBLIC_BOT_DENIED',
    'CROSS_CONVERSATION_PUBLIC_BOT_DENIED','CUSTOMER_DATA_EXPIRED','REF_WITHOUT_DOC_ACL',
    'BOT_DIRECT_WRITE_DENIED','HUMAN_ONLY_ACTION','WOPI_DISABLED_OR_INVALID',
    'MEMBER_DEACTIVATED','SOURCE_FENCE_STALE','CONFIRM_TOKEN_REUSED'
  )),
  detail_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, event_id)
);
CREATE INDEX IF NOT EXISTS a_doc_block_org_time_idx
  ON torchling_governance.a_doc_block_events (org, created_at DESC);

ALTER TABLE torchling_governance.a_doc_open_tickets OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_doc_acl_epochs OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_doc_audit_events OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_doc_block_events OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_doc_open_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_open_tickets FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_acl_epochs ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_acl_epochs FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_audit_events FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_block_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_doc_block_events FORCE ROW LEVEL SECURITY;

REVOKE ALL ON torchling_governance.a_doc_open_tickets,
  torchling_governance.a_doc_acl_epochs,
  torchling_governance.a_doc_audit_events,
  torchling_governance.a_doc_block_events
  FROM PUBLIC, rakazo_app, rakazo_doc_engine;
GRANT SELECT ON torchling_governance.a_doc_open_tickets TO rakazo_app;
GRANT SELECT, INSERT, UPDATE (revoked_at, revoke_reason) ON torchling_governance.a_doc_open_tickets TO rakazo_doc_engine;
GRANT SELECT ON torchling_governance.a_doc_acl_epochs TO rakazo_app;
GRANT SELECT, INSERT, UPDATE (revocation_epoch, last_event_kind, updated_by, updated_at)
  ON torchling_governance.a_doc_acl_epochs TO rakazo_doc_engine;
GRANT SELECT ON torchling_governance.a_doc_audit_events TO rakazo_app;
GRANT SELECT, INSERT ON torchling_governance.a_doc_audit_events TO rakazo_doc_engine;
GRANT SELECT ON torchling_governance.a_doc_block_events TO rakazo_app;
GRANT SELECT, INSERT ON torchling_governance.a_doc_block_events TO rakazo_doc_engine;

DROP POLICY IF EXISTS doc_ticket_user_read ON torchling_governance.a_doc_open_tickets;
CREATE POLICY doc_ticket_user_read ON torchling_governance.a_doc_open_tickets
  FOR SELECT TO rakazo_app
  USING (
    org = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND user_id = nullif(current_setting('app.user_id', true), '')
    AND session_id = nullif(current_setting('app.session_id', true), '')
    AND revoked_at IS NULL AND expires_at > clock_timestamp()
    AND (bot_id IS NULL OR bot_id = nullif(current_setting('app.bot_id', true), ''))
    AND (conversation_id IS NULL OR conversation_id = nullif(current_setting('app.conversation_id', true), ''))
    AND EXISTS (
      SELECT 1 FROM public.member dm JOIN public."user" du ON du.id = dm."userId"
      WHERE dm.id = a_doc_open_tickets.member_id AND dm."organizationId" = a_doc_open_tickets.org
        AND dm."userId" = a_doc_open_tickets.user_id AND du."deactivatedAt" IS NULL
        AND dm.role IN ('owner','admin','member')
    )
    AND EXISTS (SELECT 1 FROM torchling_governance.a_doc_assets a WHERE a.org = a_doc_open_tickets.org AND a.id = a_doc_open_tickets.doc_id)
  );
DROP POLICY IF EXISTS doc_ticket_engine_all ON torchling_governance.a_doc_open_tickets;
CREATE POLICY doc_ticket_engine_all ON torchling_governance.a_doc_open_tickets
  FOR ALL TO rakazo_doc_engine
  USING (org = nullif(current_setting('app.org_id', true), ''))
  WITH CHECK (org = nullif(current_setting('app.org_id', true), ''));

DROP POLICY IF EXISTS doc_epoch_user_read ON torchling_governance.a_doc_acl_epochs;
CREATE POLICY doc_epoch_user_read ON torchling_governance.a_doc_acl_epochs
  FOR SELECT TO rakazo_app
  USING (
    org = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND subject_user_id IN ('*', nullif(current_setting('app.user_id', true), ''))
    AND EXISTS (SELECT 1 FROM torchling_governance.a_doc_assets a WHERE a.org = a_doc_acl_epochs.org AND a.id = a_doc_acl_epochs.doc_id)
  );
DROP POLICY IF EXISTS doc_epoch_engine_all ON torchling_governance.a_doc_acl_epochs;
CREATE POLICY doc_epoch_engine_all ON torchling_governance.a_doc_acl_epochs
  FOR ALL TO rakazo_doc_engine
  USING (org = nullif(current_setting('app.org_id', true), ''))
  WITH CHECK (org = nullif(current_setting('app.org_id', true), ''));

DROP POLICY IF EXISTS doc_audit_user_read ON torchling_governance.a_doc_audit_events;
CREATE POLICY doc_audit_user_read ON torchling_governance.a_doc_audit_events
  FOR SELECT TO rakazo_app
  USING (
    org = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (SELECT 1 FROM torchling_governance.a_doc_assets a WHERE a.org = a_doc_audit_events.org AND a.id = a_doc_audit_events.doc_id)
  );
DROP POLICY IF EXISTS doc_audit_engine_rw ON torchling_governance.a_doc_audit_events;
CREATE POLICY doc_audit_engine_rw ON torchling_governance.a_doc_audit_events
  FOR ALL TO rakazo_doc_engine
  USING (org = nullif(current_setting('app.org_id', true), ''))
  WITH CHECK (org = nullif(current_setting('app.org_id', true), ''));

DROP POLICY IF EXISTS doc_block_user_read ON torchling_governance.a_doc_block_events;
CREATE POLICY doc_block_user_read ON torchling_governance.a_doc_block_events
  FOR SELECT TO rakazo_app
  USING (
    org = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM public.member dm JOIN public."user" du ON du.id = dm."userId"
      WHERE dm."organizationId" = a_doc_block_events.org
        AND dm."userId" = nullif(current_setting('app.user_id', true), '')
        AND du."deactivatedAt" IS NULL
        AND (dm.role IN ('owner','admin') OR (
          dm.role = 'member' AND a_doc_block_events.actor_user_id = dm."userId"
          AND (a_doc_block_events.actor_member_id IS NULL OR a_doc_block_events.actor_member_id = dm.id)
        ))
    )
  );
DROP POLICY IF EXISTS doc_block_engine_rw ON torchling_governance.a_doc_block_events;
CREATE POLICY doc_block_engine_rw ON torchling_governance.a_doc_block_events
  FOR ALL TO rakazo_doc_engine
  USING (org = nullif(current_setting('app.org_id', true), ''))
  WITH CHECK (org = nullif(current_setting('app.org_id', true), ''));

-- Minimal column-level SELECT grants and tenant-scoped RESTRICTIVE RLS for rakazo_doc_engine.
-- Revoked microdisk base tables remain strictly closed to both rakazo_app and rakazo_doc_engine.
GRANT SELECT (id) ON public.organization TO rakazo_doc_engine;
GRANT SELECT (id, "deactivatedAt") ON public."user" TO rakazo_doc_engine;
GRANT SELECT (id, "organizationId", "userId", role) ON public.member TO rakazo_doc_engine;
GRANT SELECT (id, "organizationId", "pausedAt", "deletingAt") ON public.spaces TO rakazo_doc_engine;
GRANT SELECT ("organizationId", "spaceId", "userId", role) ON public.space_members TO rakazo_doc_engine;
GRANT SELECT (id, "userId", "activeOrganizationId", "expiresAt") ON public.session TO rakazo_doc_engine;
GRANT SELECT (id, "spaceId", "userId", "archivedAt") ON public.bots TO rakazo_doc_engine;
GRANT SELECT (id, org_id, project_id, user_id, revision, revoked_at) ON torchling_governance.project_admin_grant TO rakazo_doc_engine;
GRANT SELECT (id, org, space_id, owner_id, leader, revision) ON torchling_governance.ai_organizations TO rakazo_doc_engine;
GRANT SELECT (org, revision) ON torchling_governance.enterprise_standard_versions TO rakazo_doc_engine;
GRANT SELECT (org, space_id, group_id, participant_id, kind, subject_id, left_at, revoked_at)
  ON torchling_governance.group_participants TO rakazo_doc_engine;

DROP POLICY IF EXISTS doc_engine_ext_member_limit ON public.member;
CREATE POLICY doc_engine_ext_member_limit ON public.member AS RESTRICTIVE
  FOR SELECT TO rakazo_doc_engine
  USING (current_setting('app.rls_bypass', true) = 'off' AND "organizationId" = nullif(current_setting('app.org_id', true), ''));
DROP POLICY IF EXISTS doc_engine_ext_user_limit ON public."user";
CREATE POLICY doc_engine_ext_user_limit ON public."user" AS RESTRICTIVE
  FOR SELECT TO rakazo_doc_engine
  USING (
    current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM public.member m
      WHERE m."userId" = "user".id AND m."organizationId" = nullif(current_setting('app.org_id', true), '')
    )
  );
DROP POLICY IF EXISTS doc_engine_ext_spaces_limit ON public.spaces;
CREATE POLICY doc_engine_ext_spaces_limit ON public.spaces AS RESTRICTIVE
  FOR SELECT TO rakazo_doc_engine
  USING (current_setting('app.rls_bypass', true) = 'off' AND "organizationId" = nullif(current_setting('app.org_id', true), ''));
DROP POLICY IF EXISTS doc_engine_ext_spacemem_limit ON public.space_members;
CREATE POLICY doc_engine_ext_spacemem_limit ON public.space_members AS RESTRICTIVE
  FOR SELECT TO rakazo_doc_engine
  USING (current_setting('app.rls_bypass', true) = 'off' AND "organizationId" = nullif(current_setting('app.org_id', true), ''));
DROP POLICY IF EXISTS doc_engine_ext_session_limit ON public.session;
CREATE POLICY doc_engine_ext_session_limit ON public.session AS RESTRICTIVE
  FOR SELECT TO rakazo_doc_engine
  USING (
    current_setting('app.rls_bypass', true) = 'off'
    AND session.id = nullif(current_setting('app.session_id', true), '')
    AND session."userId" = nullif(current_setting('app.user_id', true), '')
    -- Personal sessions may have no selected organization. Require the exact
    -- current membership below even when the session has no organization hint.
    AND (session."activeOrganizationId" IS NULL
         OR session."activeOrganizationId" = nullif(current_setting('app.org_id', true), ''))
    AND EXISTS (
      SELECT 1 FROM public.member m
      WHERE m."userId" = session."userId" AND m."organizationId" = nullif(current_setting('app.org_id', true), '')
        AND m.id = nullif(current_setting('app.member_id', true), '')
    )
  );
DROP POLICY IF EXISTS doc_engine_ext_bots_read ON public.bots;
CREATE POLICY doc_engine_ext_bots_read ON public.bots
  FOR SELECT TO rakazo_doc_engine
  USING (
    current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM public.spaces sp
      WHERE sp.id = bots."spaceId" AND sp."organizationId" = nullif(current_setting('app.org_id', true), '')
    )
  );
DROP POLICY IF EXISTS doc_engine_ext_proj_read ON torchling_governance.project_admin_grant;
CREATE POLICY doc_engine_ext_proj_read ON torchling_governance.project_admin_grant
  FOR SELECT TO rakazo_doc_engine
  USING (current_setting('app.rls_bypass', true) = 'off' AND org_id = nullif(current_setting('app.org_id', true), ''));
DROP POLICY IF EXISTS doc_engine_ext_aiorg_limit ON torchling_governance.ai_organizations;
CREATE POLICY doc_engine_ext_aiorg_limit ON torchling_governance.ai_organizations AS RESTRICTIVE
  FOR SELECT TO rakazo_doc_engine
  USING (current_setting('app.rls_bypass', true) = 'off' AND org = nullif(current_setting('app.org_id', true), ''));
DROP POLICY IF EXISTS doc_engine_ext_std_limit ON torchling_governance.enterprise_standard_versions;
CREATE POLICY doc_engine_ext_std_limit ON torchling_governance.enterprise_standard_versions AS RESTRICTIVE
  FOR SELECT TO rakazo_doc_engine
  USING (current_setting('app.rls_bypass', true) = 'off' AND org = nullif(current_setting('app.org_id', true), ''));
DROP POLICY IF EXISTS doc_engine_ext_group_read ON torchling_governance.group_participants;
CREATE POLICY doc_engine_ext_group_read ON torchling_governance.group_participants
  FOR SELECT TO rakazo_doc_engine
  USING (current_setting('app.rls_bypass', true) = 'off' AND org = nullif(current_setting('app.org_id', true), ''));

COMMIT;
