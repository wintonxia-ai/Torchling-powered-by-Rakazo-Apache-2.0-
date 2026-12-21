-- T52 bot access: one conversation per member and Bot, and a file authorization that is
-- independent from that conversation.
--
-- Apply after company-workspaces.sql, company-private-chat.sql and torchling-project.sql.
-- This file never creates a conversation table or a member table. It reuses:
--   torchling_governance.bot_dm(org,bot,member_id)        -- the existing member × Bot conversation
--   public.member / public.space_members / public."user"  -- the existing member system
--   torchling_governance.public_bot_files                 -- the existing file contents
-- It adds only the file-reference index (one content row may serve several Bots or projects),
-- the independent grant ledger, its append-only audit and the idempotent repair of the existing
-- conversation unique key. Rerunning it is safe.
--
-- "Can talk to the Bot" is torchling_governance.bot_access_workspace(...) IS NOT NULL, the same
-- projection the group and work modules already use. It is never enough to read a file: every
-- file entry additionally needs an active bot_file_grant row or the caller being its publisher.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The system policies below follow the native RLS convention: a separate `*_system` policy calls
-- public.app_rls_bypass(), so the tenant policy itself never tests the bypass setting. Refuse to
-- install half of that pair if the native function is missing.
DO $bypass$
BEGIN
  IF to_regprocedure('public.app_rls_bypass()') IS NULL THEN
    RAISE EXCEPTION 'T52 requires public.app_rls_bypass(); apply the native RLS migrations first';
  END IF;
END;
$bypass$;

-- 1. Conversation unique key. company-private-chat.sql already declares
--    UNIQUE(org,bot,member_id) on torchling_governance.bot_dm; this block repairs an older
--    install that predates it and names the key the two entry points rely on. It does not
--    create a second conversation table: the two entry points (member page and Bot push or
--    admin) both insert into this one table, and ON CONFLICT (org,bot,member_id) DO NOTHING
--    plus a follow-up SELECT ... FOR UPDATE therefore resolve to a single row.
DO $conversation_key$
DECLARE
  duplicates integer;
BEGIN
  IF to_regclass('torchling_governance.bot_dm') IS NULL THEN
    RAISE EXCEPTION 'T52 requires torchling_governance.bot_dm; apply company-private-chat.sql first';
  END IF;
  SELECT count(*) INTO duplicates FROM (
    SELECT 1
    FROM torchling_governance.bot_dm
    GROUP BY org, bot, member_id
    HAVING count(*) > 1
  ) duplicate;
  IF duplicates > 0 THEN
    RAISE EXCEPTION 'T52: % duplicate (org,bot,member_id) conversation keys; resolve them before adding the unique key', duplicates;
  END IF;
  -- `pg_index.indkey` is an int2vector whose subscripts start at 0, while an ARRAY literal starts
  -- at 1, so compare the three key columns one by one instead of comparing whole arrays. This
  -- recognises the constraint company-private-chat.sql already declared and keeps the rerun a
  -- no-op instead of creating a second same-name index.
  IF NOT EXISTS (
    SELECT 1
    FROM pg_index i
    WHERE i.indrelid = 'torchling_governance.bot_dm'::regclass
      AND i.indisunique
      AND i.indnkeyatts = 3
      AND i.indkey[0] = (SELECT a.attnum FROM pg_attribute a
                         WHERE a.attrelid = i.indrelid AND a.attname = 'org' AND NOT a.attisdropped)
      AND i.indkey[1] = (SELECT a.attnum FROM pg_attribute a
                         WHERE a.attrelid = i.indrelid AND a.attname = 'bot' AND NOT a.attisdropped)
      AND i.indkey[2] = (SELECT a.attnum FROM pg_attribute a
                         WHERE a.attrelid = i.indrelid AND a.attname = 'member_id' AND NOT a.attisdropped)
  ) THEN
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS bot_dm_member_bot_key ON torchling_governance.bot_dm (org,bot,member_id)';
  END IF;
END;
$conversation_key$;

-- 2. One content row may be referenced by several Bots and projects. public_bot_files keeps the
--    bytes and its original owner; a reference adds another owner without duplicating content.
--    The project column is the approved project Space the reference is limited to, or NULL for
--    a Bot-wide reference.
CREATE TABLE IF NOT EXISTS torchling_governance.bot_file_references (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org text NOT NULL REFERENCES torchling_governance.company_workspaces(org) ON DELETE CASCADE,
  file uuid NOT NULL REFERENCES torchling_governance.public_bot_files(id) ON DELETE CASCADE,
  bot text NOT NULL REFERENCES public.bots(id) ON DELETE CASCADE,
  project text,
  referenced_by text NOT NULL REFERENCES public."user"(id) ON DELETE RESTRICT,
  referenced_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (project, org) REFERENCES public.spaces(id, "organizationId") ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS bot_file_reference_once
  ON torchling_governance.bot_file_references (org, file, bot, coalesce(project, ''));
CREATE INDEX IF NOT EXISTS bot_file_reference_by_bot
  ON torchling_governance.bot_file_references (org, bot, project);

-- 3. The independent grant ledger. A row here authorizes one member to read one file through one
--    Bot (optionally limited to one project). Revoking it sets revoked_at and bumps revision; the
--    guard always reads only rows with revoked_at IS NULL, so an old link stops working at once.
CREATE TABLE IF NOT EXISTS torchling_governance.bot_file_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org text NOT NULL REFERENCES torchling_governance.company_workspaces(org) ON DELETE CASCADE,
  file uuid NOT NULL REFERENCES torchling_governance.public_bot_files(id) ON DELETE CASCADE,
  bot text NOT NULL REFERENCES public.bots(id) ON DELETE CASCADE,
  member_id text NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  project text,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  granted_by text NOT NULL REFERENCES public."user"(id) ON DELETE RESTRICT,
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_by text REFERENCES public."user"(id) ON DELETE RESTRICT,
  revoked_at timestamptz,
  request_id uuid NOT NULL,
  command_hash text NOT NULL CHECK (btrim(command_hash) <> ''),
  revoke_request_id uuid,
  revoke_command_hash text,
  FOREIGN KEY (project, org) REFERENCES public.spaces(id, "organizationId") ON DELETE CASCADE,
  CONSTRAINT bot_file_grant_revocation_pair CHECK ((revoked_by IS NULL) = (revoked_at IS NULL)),
  CONSTRAINT bot_file_grant_revoke_request_pair
    CHECK ((revoke_request_id IS NULL) = (revoke_command_hash IS NULL)),
  CONSTRAINT bot_file_grant_revoke_requires_revocation
    CHECK (revoke_request_id IS NULL OR revoked_at IS NOT NULL),
  CONSTRAINT bot_file_grant_revoked_after_grant
    CHECK (revoked_at IS NULL OR revoked_at >= granted_at)
);
-- At most one active grant for one (org, file, Bot, member, project) scope. NULL project means
-- the Bot-wide scope, so the expression index keeps it distinct from a project-scoped grant.
CREATE UNIQUE INDEX IF NOT EXISTS bot_file_grant_active
  ON torchling_governance.bot_file_grants
    (org, file, bot, member_id, coalesce(project, ''))
  WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS bot_file_grant_request
  ON torchling_governance.bot_file_grants (org, request_id);
CREATE UNIQUE INDEX IF NOT EXISTS bot_file_grant_revoke_request
  ON torchling_governance.bot_file_grants (org, revoke_request_id)
  WHERE revoke_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS bot_file_grant_member
  ON torchling_governance.bot_file_grants (org, member_id, bot, revoked_at);

-- 4. Append-only audit. Each grant and each revocation leaves one row, written by the trigger so
--    no caller can forget it. The table rejects UPDATE, DELETE and TRUNCATE.
--
--    `grant_id` deliberately has no foreign key to bot_file_grants. A file can be taken down
--    through the existing file DELETE path, which cascades to its grants and references; with a
--    cascading foreign key that delete would then try to delete these audit rows and be blocked
--    by the append-only trigger. Keeping the id as a plain uuid lets the file and its grants go
--    while the decision history survives, and it still cannot be edited or deleted.
CREATE TABLE IF NOT EXISTS torchling_governance.bot_file_grant_event (
  grant_id uuid NOT NULL,
  org text NOT NULL,
  file uuid NOT NULL,
  bot text NOT NULL,
  member_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('grant', 'revoke')),
  actor text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (grant_id, action, revision)
);
CREATE OR REPLACE TRIGGER immutable_bot_file_grant_event
  BEFORE UPDATE OR DELETE OR TRUNCATE ON torchling_governance.bot_file_grant_event
  FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.reject_event_change();
CREATE OR REPLACE FUNCTION torchling_governance.record_bot_file_grant_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO torchling_governance.bot_file_grant_event
    (grant_id, org, file, bot, member_id, action, actor, revision)
  VALUES
    (NEW.id, NEW.org, NEW.file, NEW.bot, NEW.member_id,
     CASE WHEN TG_OP = 'INSERT' THEN 'grant' ELSE 'revoke' END,
     coalesce(NEW.revoked_by, NEW.granted_by), NEW.revision)
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION torchling_governance.record_bot_file_grant_event() FROM PUBLIC;
CREATE OR REPLACE TRIGGER bot_file_grant_recorded
  AFTER INSERT ON torchling_governance.bot_file_grants
  FOR EACH ROW EXECUTE FUNCTION torchling_governance.record_bot_file_grant_event();
CREATE OR REPLACE TRIGGER bot_file_grant_revocation_recorded
  AFTER UPDATE OF revoked_at ON torchling_governance.bot_file_grants
  FOR EACH ROW WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL)
  EXECUTE FUNCTION torchling_governance.record_bot_file_grant_event();

-- 5. Row-level security. Each protected table has a tenant policy plus a separate `*_system`
--    policy that calls public.app_rls_bypass(), following the native convention. A member sees
--    their own grants; a Bot owner or an enterprise owner/admin also sees a Bot's grants so they
--    can revoke someone else's grant, which is governance metadata and never widens file
--    contents. A publisher sees only references to their own files. A matching conversation
--    never widens any policy.
ALTER TABLE torchling_governance.bot_file_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.bot_file_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.bot_file_grant_event ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.bot_file_references,
  torchling_governance.bot_file_grants,
  torchling_governance.bot_file_grant_event FROM PUBLIC;

DROP POLICY IF EXISTS bot_file_grant_read ON torchling_governance.bot_file_grants;
CREATE POLICY bot_file_grant_read ON torchling_governance.bot_file_grants FOR SELECT TO rakazo_app
  USING (
    member_id = nullif(current_setting('app.user_id', true), '')
    OR EXISTS (
      SELECT 1 FROM public.bots b
      WHERE b.id = bot_file_grants.bot
        AND b."userId" = nullif(current_setting('app.user_id', true), '')
    )
    OR EXISTS (
      SELECT 1 FROM public.member m
      WHERE m."organizationId" = bot_file_grants.org
        AND m."userId" = nullif(current_setting('app.user_id', true), '')
        AND m.role IN ('owner', 'admin')
    )
  );
DROP POLICY IF EXISTS bot_file_grant_read_system ON torchling_governance.bot_file_grants;
CREATE POLICY bot_file_grant_read_system ON torchling_governance.bot_file_grants
  FOR SELECT TO rakazo_app USING ((SELECT public.app_rls_bypass()));

DROP POLICY IF EXISTS bot_file_grant_grant ON torchling_governance.bot_file_grants;
CREATE POLICY bot_file_grant_grant ON torchling_governance.bot_file_grants FOR INSERT TO rakazo_app
  WITH CHECK (
    granted_by = nullif(current_setting('app.user_id', true), '')
    AND revoked_at IS NULL AND revoked_by IS NULL
    AND btrim(command_hash) <> ''
    AND EXISTS (
      SELECT 1 FROM public.member m
      JOIN public."user" u ON u.id = m."userId"
      WHERE m."organizationId" = bot_file_grants.org
        AND m."userId" = bot_file_grants.member_id
        AND m.role IN ('owner', 'admin', 'member')
        AND u."deactivatedAt" IS NULL
    )
    AND (
      EXISTS (
        SELECT 1 FROM public.bots b
        WHERE b.id = bot_file_grants.bot AND b."userId" = granted_by
      )
      OR EXISTS (
        SELECT 1 FROM public.member m
        WHERE m."organizationId" = bot_file_grants.org
          AND m."userId" = granted_by
          AND m.role IN ('owner', 'admin')
      )
    )
  );
DROP POLICY IF EXISTS bot_file_grant_grant_system ON torchling_governance.bot_file_grants;
CREATE POLICY bot_file_grant_grant_system ON torchling_governance.bot_file_grants
  FOR INSERT TO rakazo_app WITH CHECK ((SELECT public.app_rls_bypass()));

DROP POLICY IF EXISTS bot_file_grant_revoke ON torchling_governance.bot_file_grants;
CREATE POLICY bot_file_grant_revoke ON torchling_governance.bot_file_grants FOR UPDATE TO rakazo_app
  USING (
    revoked_at IS NULL
    AND (granted_by = nullif(current_setting('app.user_id', true), '')
      OR EXISTS (
        SELECT 1 FROM public.bots b
        WHERE b.id = bot_file_grants.bot
          AND b."userId" = nullif(current_setting('app.user_id', true), '')
      )
      OR EXISTS (
        SELECT 1 FROM public.member m
        WHERE m."organizationId" = bot_file_grants.org
          AND m."userId" = nullif(current_setting('app.user_id', true), '')
          AND m.role IN ('owner', 'admin')
      ))
  )
  WITH CHECK (
    revoked_by = nullif(current_setting('app.user_id', true), '')
    AND revoked_at IS NOT NULL
    AND revoke_request_id IS NOT NULL
    AND btrim(revoke_command_hash) <> ''
  );
DROP POLICY IF EXISTS bot_file_grant_revoke_system ON torchling_governance.bot_file_grants;
CREATE POLICY bot_file_grant_revoke_system ON torchling_governance.bot_file_grants
  FOR UPDATE TO rakazo_app
  USING ((SELECT public.app_rls_bypass()))
  WITH CHECK ((SELECT public.app_rls_bypass()));

DROP POLICY IF EXISTS bot_file_reference_read ON torchling_governance.bot_file_references;
CREATE POLICY bot_file_reference_read ON torchling_governance.bot_file_references
  FOR SELECT TO rakazo_app
  USING (
    EXISTS (
      SELECT 1 FROM torchling_governance.bot_file_grants g
      WHERE g.org = bot_file_references.org
        AND g.file = bot_file_references.file
        AND g.bot = bot_file_references.bot
        AND g.member_id = nullif(current_setting('app.user_id', true), '')
        AND g.revoked_at IS NULL
        -- The grant scope must match the reference scope, as the file statement requires.
        AND g.project IS NOT DISTINCT FROM bot_file_references.project
    )
    OR EXISTS (
      SELECT 1 FROM torchling_governance.public_bot_files f
      WHERE f.id = bot_file_references.file
        AND f.publisher = nullif(current_setting('app.user_id', true), '')
    )
  );
DROP POLICY IF EXISTS bot_file_reference_read_system ON torchling_governance.bot_file_references;
CREATE POLICY bot_file_reference_read_system ON torchling_governance.bot_file_references
  FOR SELECT TO rakazo_app USING ((SELECT public.app_rls_bypass()));

DROP POLICY IF EXISTS bot_file_reference_insert ON torchling_governance.bot_file_references;
CREATE POLICY bot_file_reference_insert ON torchling_governance.bot_file_references
  FOR INSERT TO rakazo_app
  WITH CHECK (
    referenced_by = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (
      SELECT 1 FROM public.bots b
      WHERE b.id = bot_file_references.bot
        AND (b."userId" = referenced_by
          OR EXISTS (
            SELECT 1 FROM public.member m
            WHERE m."organizationId" = bot_file_references.org
              AND m."userId" = referenced_by
              AND m.role IN ('owner', 'admin')
          ))
    )
  );
DROP POLICY IF EXISTS bot_file_reference_insert_system ON torchling_governance.bot_file_references;
CREATE POLICY bot_file_reference_insert_system ON torchling_governance.bot_file_references
  FOR INSERT TO rakazo_app WITH CHECK ((SELECT public.app_rls_bypass()));

DROP POLICY IF EXISTS bot_file_grant_event_read ON torchling_governance.bot_file_grant_event;
CREATE POLICY bot_file_grant_event_read ON torchling_governance.bot_file_grant_event
  FOR SELECT TO rakazo_app
  USING (
    EXISTS (
      SELECT 1 FROM public.member m
      WHERE m."organizationId" = bot_file_grant_event.org
        AND m."userId" = nullif(current_setting('app.user_id', true), '')
        AND m.role IN ('owner', 'admin')
    )
  );
DROP POLICY IF EXISTS bot_file_grant_event_read_system ON torchling_governance.bot_file_grant_event;
CREATE POLICY bot_file_grant_event_read_system ON torchling_governance.bot_file_grant_event
  FOR SELECT TO rakazo_app USING ((SELECT public.app_rls_bypass()));

GRANT SELECT, INSERT ON torchling_governance.bot_file_references TO rakazo_app;
GRANT SELECT, INSERT, UPDATE (revoked_by, revoked_at, revision, revoke_request_id, revoke_command_hash)
  ON torchling_governance.bot_file_grants TO rakazo_app;
GRANT SELECT ON torchling_governance.bot_file_grant_event TO rakazo_app;

-- 6. Documentation for the next reader.
COMMENT ON TABLE torchling_governance.bot_file_references IS
  'T52 文件引用：public_bot_files 的内容行可被多个 Bot 或项目引用，不复制字节；引用本身不授予读取权。';
COMMENT ON COLUMN torchling_governance.bot_file_references.project IS
  '限定该引用所属的已批准项目空间；NULL 表示 Bot 级引用。';
COMMENT ON TABLE torchling_governance.bot_file_grants IS
  'T52 文件独立授权：一条记录只允许指定成员通过指定 Bot（可限定项目）读取指定文件；与“能打开该 Bot 会话”无关。';
COMMENT ON COLUMN torchling_governance.bot_file_grants.project IS
  '授权作用域：NULL 表示 Bot 级作用域，仅在未指定项目的请求里生效；指定项目时要求精确等于该项目，不合并、不放宽。';
COMMENT ON COLUMN torchling_governance.bot_file_grants.revoked_at IS
  '撤销时间；守卫只读取 revoked_at IS NULL 的行，旧链接与旧缓存因而同时失效。';
COMMENT ON TABLE torchling_governance.bot_file_grant_event IS
  'T52 授权审计：由触发器追加，只允许读取；拒绝对该表 UPDATE、DELETE 或 TRUNCATE。';
COMMENT ON INDEX torchling_governance.bot_file_grant_active IS
  '同一 (org,file,Bot,成员,项目) 至多一条有效授权；NULL 项目按空串参与唯一性比较。';

COMMIT;
