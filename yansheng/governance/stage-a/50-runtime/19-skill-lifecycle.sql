-- Wave 1 incremental schema: real-time runtime skill lifecycle status.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '4s';
GRANT CREATE ON SCHEMA torchling_governance TO tl_stage_a_migrator;

CREATE TABLE IF NOT EXISTS torchling_governance.a_skill_lifecycle (
  org_id text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  skill_id text NOT NULL REFERENCES public.agent_skills(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'disabled', 'archived')
  ),
  reason text CHECK (
    reason IS NULL
    OR (
      char_length(btrim(reason)) BETWEEN 1 AND 300
      AND reason !~ '[\x00-\x08\x0b\x0c\x0e-\x1f]'
    )
  ),
  updated_by text NOT NULL CHECK (
    char_length(btrim(updated_by)) BETWEEN 1 AND 160
    AND updated_by !~ '[\x00-\x1f]'
  ),
  version int NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id, skill_id)
);

CREATE INDEX IF NOT EXISTS a_skill_lifecycle_inactive_idx
  ON torchling_governance.a_skill_lifecycle (org_id, status, updated_at DESC)
  WHERE status IN ('disabled', 'archived');

CREATE INDEX IF NOT EXISTS a_skill_lifecycle_skill_idx
  ON torchling_governance.a_skill_lifecycle (skill_id);

ALTER TABLE torchling_governance.a_skill_lifecycle OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_skill_lifecycle ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_skill_lifecycle FORCE ROW LEVEL SECURITY;

REVOKE ALL ON torchling_governance.a_skill_lifecycle
  FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution,
       rakazo_w5_schedule, rakazo_w5_goal_complete, rakazo_w5_reminder_worker,
       rakazo_tl_outbox_worker;

GRANT SELECT, INSERT, UPDATE (
  status, reason, updated_by, version, updated_at
) ON torchling_governance.a_skill_lifecycle TO rakazo_app;

DROP POLICY IF EXISTS skill_lifecycle_read ON torchling_governance.a_skill_lifecycle;
CREATE POLICY skill_lifecycle_read ON torchling_governance.a_skill_lifecycle
  FOR SELECT TO rakazo_app
  USING (
    a_skill_lifecycle.org_id = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM public.member m
      JOIN public."user" u ON u.id = m."userId"
      WHERE m."organizationId" = a_skill_lifecycle.org_id
        AND m."userId" = nullif(current_setting('app.user_id', true), '')
        AND u."deactivatedAt" IS NULL
        AND m.role IN ('owner', 'admin', 'member')
    )
  );

DROP POLICY IF EXISTS skill_lifecycle_insert ON torchling_governance.a_skill_lifecycle;
CREATE POLICY skill_lifecycle_insert ON torchling_governance.a_skill_lifecycle
  FOR INSERT TO rakazo_app
  WITH CHECK (
    a_skill_lifecycle.org_id = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_skill_lifecycle.updated_by = nullif(current_setting('app.user_id', true), '')
    AND a_skill_lifecycle.version = 1
    AND EXISTS (
      SELECT 1 FROM public.member m
      JOIN public."user" u ON u.id = m."userId"
      WHERE m."organizationId" = a_skill_lifecycle.org_id
        AND m."userId" = nullif(current_setting('app.user_id', true), '')
        AND u."deactivatedAt" IS NULL
        AND m.role IN ('owner', 'admin', 'member')
        AND EXISTS (
          SELECT 1 FROM public.agent_skills s
          LEFT JOIN public.spaces sp ON sp.id = s."spaceId"
          WHERE s.id = a_skill_lifecycle.skill_id
            AND s.source <> 'builtin'
            AND (
              (s."organizationId" = a_skill_lifecycle.org_id AND m.role IN ('owner', 'admin'))
              OR (
                s."organizationId" IS NULL
                AND (s."spaceId" IS NULL OR sp."organizationId" = a_skill_lifecycle.org_id)
                AND (
                  s."userId" = nullif(current_setting('app.user_id', true), '')
                  OR m.role IN ('owner', 'admin')
                )
              )
            )
        )
    )
  );

DROP POLICY IF EXISTS skill_lifecycle_update ON torchling_governance.a_skill_lifecycle;
CREATE POLICY skill_lifecycle_update ON torchling_governance.a_skill_lifecycle
  FOR UPDATE TO rakazo_app
  USING (
    a_skill_lifecycle.org_id = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM public.member m
      JOIN public."user" u ON u.id = m."userId"
      WHERE m."organizationId" = a_skill_lifecycle.org_id
        AND m."userId" = nullif(current_setting('app.user_id', true), '')
        AND u."deactivatedAt" IS NULL
        AND m.role IN ('owner', 'admin', 'member')
        AND EXISTS (
          SELECT 1 FROM public.agent_skills s
          LEFT JOIN public.spaces sp ON sp.id = s."spaceId"
          WHERE s.id = a_skill_lifecycle.skill_id
            AND s.source <> 'builtin'
            AND (
              (s."organizationId" = a_skill_lifecycle.org_id AND m.role IN ('owner', 'admin'))
              OR (
                s."organizationId" IS NULL
                AND (s."spaceId" IS NULL OR sp."organizationId" = a_skill_lifecycle.org_id)
                AND (
                  s."userId" = nullif(current_setting('app.user_id', true), '')
                  OR m.role IN ('owner', 'admin')
                )
              )
            )
        )
    )
  )
  WITH CHECK (
    a_skill_lifecycle.org_id = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_skill_lifecycle.updated_by = nullif(current_setting('app.user_id', true), '')
    AND a_skill_lifecycle.version >= 2
  );

REVOKE CREATE ON SCHEMA torchling_governance FROM tl_stage_a_migrator;
COMMIT;
