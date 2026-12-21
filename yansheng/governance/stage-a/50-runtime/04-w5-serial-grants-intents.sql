BEGIN;
SET LOCAL lock_timeout = '4s';
GRANT CREATE ON SCHEMA torchling_governance TO tl_stage_a_migrator;

-- Table 1: a_w5_object_grants (created first for strict unidirectional RLS)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_object_grants (
  id uuid PRIMARY KEY,
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  space_id text NOT NULL,
  object_type text NOT NULL CHECK (object_type IN ('task','goal')),
  object_id uuid NOT NULL,
  grantee_user_id text NOT NULL,
  permission text NOT NULL CHECK (
    (object_type = 'task' AND permission IN (
      'work_read','work_schedule_read','work_schedule_write','work_supplement','work_trace_read'
    ))
    OR (object_type = 'goal' AND permission IN (
      'goal_read','goal_evidence_submit','goal_evidence_verify','goal_complete','goal_schedule_write'
    ))
  ),
  granted_by text NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz,
  revoked_by text,
  FOREIGN KEY (space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE RESTRICT,
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS a_w5_object_grants_active
  ON torchling_governance.a_w5_object_grants (org, space_id, object_type, object_id, grantee_user_id, permission)
  WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS a_w5_object_grants_lookup
  ON torchling_governance.a_w5_object_grants (org, space_id, grantee_user_id, object_type, permission)
  WHERE revoked_at IS NULL;
ALTER TABLE torchling_governance.a_w5_object_grants OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_object_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_object_grants FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_object_grants FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution, rakazo_w5_schedule, rakazo_w5_goal_complete, rakazo_w5_reminder_worker;
GRANT SELECT, INSERT, UPDATE (revoked_at, revoked_by) ON torchling_governance.a_w5_object_grants TO rakazo_app;
GRANT SELECT ON torchling_governance.a_w5_object_grants TO rakazo_w5_schedule, rakazo_w5_goal_complete, rakazo_w5_reminder_worker;
DROP POLICY IF EXISTS w5_grant_read ON torchling_governance.a_w5_object_grants;
CREATE POLICY w5_grant_read ON torchling_governance.a_w5_object_grants FOR SELECT TO rakazo_app, rakazo_w5_schedule, rakazo_w5_goal_complete, rakazo_w5_reminder_worker
  USING (
    a_w5_object_grants.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_object_grants.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (
      a_w5_object_grants.grantee_user_id = nullif(current_setting('app.user_id', true), '')
      OR a_w5_object_grants.granted_by = nullif(current_setting('app.user_id', true), '')
    )
    AND EXISTS (
      SELECT 1 FROM public.member m JOIN public."user" u ON u.id = m."userId"
      WHERE m."organizationId" = a_w5_object_grants.org
        AND m."userId" = nullif(current_setting('app.user_id', true), '')
        AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')
    )
  );
DROP POLICY IF EXISTS w5_grant_insert ON torchling_governance.a_w5_object_grants;
CREATE POLICY w5_grant_insert ON torchling_governance.a_w5_object_grants FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_object_grants.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_object_grants.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_object_grants.granted_by = nullif(current_setting('app.user_id', true), '')
    AND a_w5_object_grants.revoked_at IS NULL
    AND (
      (a_w5_object_grants.object_type = 'task' AND EXISTS (
        SELECT 1 FROM torchling_governance.work_orders wo
        WHERE wo.org = a_w5_object_grants.org AND wo.space_id = a_w5_object_grants.space_id
          AND wo.id = a_w5_object_grants.object_id AND wo.creator_id = a_w5_object_grants.granted_by
      ))
      OR (a_w5_object_grants.object_type = 'goal' AND EXISTS (
        SELECT 1 FROM torchling_governance.goals gl
        WHERE gl.org = a_w5_object_grants.org AND gl.space_id = a_w5_object_grants.space_id
          AND gl.id = a_w5_object_grants.object_id AND gl.owner_id = a_w5_object_grants.granted_by
      ))
    )
  );
DROP POLICY IF EXISTS w5_grant_update ON torchling_governance.a_w5_object_grants;
CREATE POLICY w5_grant_update ON torchling_governance.a_w5_object_grants FOR UPDATE TO rakazo_app
  USING (
    a_w5_object_grants.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_object_grants.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_object_grants.revoked_at IS NULL
    AND a_w5_object_grants.granted_by = nullif(current_setting('app.user_id', true), '')
  )
  WITH CHECK (
    a_w5_object_grants.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_object_grants.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_object_grants.revoked_at IS NOT NULL
    AND a_w5_object_grants.revoked_by = nullif(current_setting('app.user_id', true), '')
  );

-- Table 2: a_w5_serial_counters (counter-only atomic allocator across spaces)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_serial_counters (
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  object_type text NOT NULL CHECK (object_type IN ('goal','task')),
  next_serial int NOT NULL DEFAULT 1 CHECK (next_serial > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org, object_type)
);
ALTER TABLE torchling_governance.a_w5_serial_counters OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_serial_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_serial_counters FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_serial_counters FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT, UPDATE (next_serial, updated_at) ON torchling_governance.a_w5_serial_counters TO rakazo_app;
DROP POLICY IF EXISTS w5_counter_select ON torchling_governance.a_w5_serial_counters;
CREATE POLICY w5_counter_select ON torchling_governance.a_w5_serial_counters FOR SELECT TO rakazo_app
  USING (
    a_w5_serial_counters.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (SELECT 1 FROM public.member m JOIN public."user" u ON u.id = m."userId" WHERE m."organizationId" = a_w5_serial_counters.org AND m."userId" = nullif(current_setting('app.user_id', true), '') AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member'))
  );
DROP POLICY IF EXISTS w5_counter_insert ON torchling_governance.a_w5_serial_counters;
CREATE POLICY w5_counter_insert ON torchling_governance.a_w5_serial_counters FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_serial_counters.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (SELECT 1 FROM public.member m JOIN public."user" u ON u.id = m."userId" WHERE m."organizationId" = a_w5_serial_counters.org AND m."userId" = nullif(current_setting('app.user_id', true), '') AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member'))
  );
DROP POLICY IF EXISTS w5_counter_update ON torchling_governance.a_w5_serial_counters;
CREATE POLICY w5_counter_update ON torchling_governance.a_w5_serial_counters FOR UPDATE TO rakazo_app
  USING (
    a_w5_serial_counters.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (SELECT 1 FROM public.member m JOIN public."user" u ON u.id = m."userId" WHERE m."organizationId" = a_w5_serial_counters.org AND m."userId" = nullif(current_setting('app.user_id', true), '') AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member'))
  )
  WITH CHECK (
    a_w5_serial_counters.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
  );

-- Table 3: a_w5_serial_registry (canonical G-/T- mapping, minimal read visibility)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_serial_registry (
  id uuid PRIMARY KEY,
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  space_id text NOT NULL,
  object_type text NOT NULL CHECK (object_type IN ('goal','task')),
  serial_no int NOT NULL CHECK (serial_no > 0),
  display_code text NOT NULL,
  object_id uuid,
  intent_id uuid,
  status text NOT NULL CHECK (status IN ('reserved','active','cancelled')),
  allocated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, object_type, serial_no),
  UNIQUE (org, object_type, display_code),
  UNIQUE (org, object_type, object_id),
  UNIQUE (org, space_id, object_type, serial_no, display_code, intent_id),
  UNIQUE (org, space_id, object_type, serial_no, display_code, object_id),
  UNIQUE (org, space_id, object_type, serial_no, display_code, intent_id, object_id),
  FOREIGN KEY (space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE RESTRICT,
  CHECK (display_code = (CASE WHEN object_type = 'goal' THEN 'G-' ELSE 'T-' END) || lpad(serial_no::text, greatest(3, length(serial_no::text)), '0')),
  CHECK ((status = 'active') = (object_id IS NOT NULL)),
  CHECK (status <> 'reserved' OR intent_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS a_w5_serial_intent_once
  ON torchling_governance.a_w5_serial_registry (org, intent_id) WHERE intent_id IS NOT NULL;
ALTER TABLE torchling_governance.a_w5_serial_registry OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_serial_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_serial_registry FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_serial_registry FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT, UPDATE (object_id, status, updated_at) ON torchling_governance.a_w5_serial_registry TO rakazo_app;
DROP POLICY IF EXISTS w5_serial_read ON torchling_governance.a_w5_serial_registry;
CREATE POLICY w5_serial_read ON torchling_governance.a_w5_serial_registry FOR SELECT TO rakazo_app
  USING (
    a_w5_serial_registry.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_serial_registry.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (
      a_w5_serial_registry.allocated_by = nullif(current_setting('app.user_id', true), '')
      OR (a_w5_serial_registry.object_type = 'task' AND a_w5_serial_registry.object_id IS NOT NULL AND (
        EXISTS (
          SELECT 1 FROM torchling_governance.work_orders wo
          WHERE wo.org = a_w5_serial_registry.org AND wo.space_id = a_w5_serial_registry.space_id
            AND wo.id = a_w5_serial_registry.object_id
            AND (wo.creator_id = nullif(current_setting('app.user_id', true), '')
              OR wo.reviewer_id = nullif(current_setting('app.user_id', true), ''))
        )
        OR EXISTS (
          SELECT 1 FROM torchling_governance.a_w5_object_grants og
          WHERE og.org = a_w5_serial_registry.org AND og.space_id = a_w5_serial_registry.space_id
            AND og.object_type = 'task' AND og.object_id = a_w5_serial_registry.object_id
            AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
            AND og.permission IN ('work_read','work_schedule_read','work_schedule_write','work_supplement','work_trace_read')
            AND og.revoked_at IS NULL
        )
      ))
      OR (a_w5_serial_registry.object_type = 'goal' AND a_w5_serial_registry.object_id IS NOT NULL AND (
        EXISTS (
          SELECT 1 FROM torchling_governance.goals gl
          WHERE gl.org = a_w5_serial_registry.org AND gl.space_id = a_w5_serial_registry.space_id
            AND gl.id = a_w5_serial_registry.object_id
            AND gl.owner_id = nullif(current_setting('app.user_id', true), '')
        )
        OR EXISTS (
          SELECT 1 FROM torchling_governance.a_w5_object_grants og
          WHERE og.org = a_w5_serial_registry.org AND og.space_id = a_w5_serial_registry.space_id
            AND og.object_type = 'goal' AND og.object_id = a_w5_serial_registry.object_id
            AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
            AND og.revoked_at IS NULL
        )
      ))
    )
  );
DROP POLICY IF EXISTS w5_serial_insert ON torchling_governance.a_w5_serial_registry;
CREATE POLICY w5_serial_insert ON torchling_governance.a_w5_serial_registry FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_serial_registry.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_serial_registry.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_serial_registry.allocated_by = nullif(current_setting('app.user_id', true), '')
    AND a_w5_serial_registry.status IN ('reserved','active')
    AND EXISTS (
      SELECT 1 FROM public.member m JOIN public."user" u ON u.id = m."userId"
      WHERE m."organizationId" = a_w5_serial_registry.org
        AND m."userId" = a_w5_serial_registry.allocated_by
        AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')
    )
  );
DROP POLICY IF EXISTS w5_serial_update ON torchling_governance.a_w5_serial_registry;
CREATE POLICY w5_serial_update ON torchling_governance.a_w5_serial_registry FOR UPDATE TO rakazo_app
  USING (
    a_w5_serial_registry.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_serial_registry.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_serial_registry.status = 'reserved'
    AND a_w5_serial_registry.allocated_by = nullif(current_setting('app.user_id', true), '')
  )
  WITH CHECK (
    a_w5_serial_registry.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_serial_registry.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_serial_registry.status IN ('active','cancelled')
  );

-- Table 4: a_w5_work_intents (pre-confirmation incomplete intent guard; reserves serial on first insert)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_work_intents (
  id uuid PRIMARY KEY,
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  space_id text NOT NULL,
  object_type text NOT NULL DEFAULT 'task' CHECK (object_type = 'task'),
  creator_id text NOT NULL,
  reserved_serial_no int NOT NULL CHECK (reserved_serial_no > 0),
  reserved_display_code text NOT NULL,
  title text NOT NULL CHECK (length(regexp_replace(title, '[[:space:]\u3000]+', '', 'g')) BETWEEN 1 AND 200),
  objective text NOT NULL,
  scope text NOT NULL,
  deliverable text NOT NULL,
  lead_bot_id text NOT NULL,
  reviewer_id text,
  criteria text,
  missing_fields jsonb NOT NULL CHECK (jsonb_typeof(missing_fields) = 'array'),
  collab_mechanism text NOT NULL DEFAULT 'single' CHECK (collab_mechanism IN ('single','04','05','06')),
  origin_kind text NOT NULL CHECK (origin_kind IN ('workbench','messaging','managed_group','native_group','manual','routine')),
  origin_thread_id text,
  origin_message_id text,
  origin_card_id text,
  idempotency_key uuid NOT NULL,
  payload_digest text NOT NULL CHECK (payload_digest ~ '^[0-9a-f]{64}$'),
  preview_digest text CHECK (preview_digest IS NULL OR preview_digest ~ '^[0-9a-f]{64}$'),
  state text NOT NULL CHECK (state IN ('incomplete','ready_to_confirm','converted','cancelled')),
  converted_work_id uuid,
  intent_revision int NOT NULL DEFAULT 1 CHECK (intent_revision > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, space_id, creator_id, idempotency_key),
  FOREIGN KEY (space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE RESTRICT,
  FOREIGN KEY (org, space_id, object_type, reserved_serial_no, reserved_display_code, id)
    REFERENCES torchling_governance.a_w5_serial_registry(org, space_id, object_type, serial_no, display_code, intent_id) ON DELETE RESTRICT,
  FOREIGN KEY (org, space_id, object_type, reserved_serial_no, reserved_display_code, id, converted_work_id)
    REFERENCES torchling_governance.a_w5_serial_registry(org, space_id, object_type, serial_no, display_code, intent_id, object_id) ON DELETE RESTRICT,
  CHECK (reserved_display_code = 'T-' || lpad(reserved_serial_no::text, greatest(3, length(reserved_serial_no::text)), '0')),
  CHECK (criteria IS NULL OR (
    length(regexp_replace(criteria, '[[:space:]\u3000]+', '', 'g')) > 0
    AND lower(regexp_replace(criteria, '[[:space:]\u3000]+', '', 'g')) NOT IN ('待定','略','无','暂无','tbd','todo','n/a','none','-','...')
  )),
  CHECK ((reviewer_id IS NULL) = (missing_fields ? 'reviewerId')),
  CHECK ((criteria IS NULL) = (missing_fields ? 'criteria')),
  CHECK (state <> 'incomplete' OR jsonb_array_length(missing_fields) > 0),
  CHECK (state NOT IN ('ready_to_confirm','converted') OR (
    reviewer_id IS NOT NULL AND criteria IS NOT NULL AND jsonb_array_length(missing_fields) = 0
  )),
  CHECK ((state = 'converted') = (converted_work_id IS NOT NULL)),
  CHECK (state <> 'converted' OR reserved_serial_no IS NOT NULL)
);
ALTER TABLE torchling_governance.a_w5_work_intents OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_work_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_work_intents FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_work_intents FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT, UPDATE (reviewer_id, criteria, missing_fields, collab_mechanism, preview_digest, state, converted_work_id, intent_revision, updated_at)
  ON torchling_governance.a_w5_work_intents TO rakazo_app;
DROP POLICY IF EXISTS w5_intent_read ON torchling_governance.a_w5_work_intents;
CREATE POLICY w5_intent_read ON torchling_governance.a_w5_work_intents FOR SELECT TO rakazo_app
  USING (
    a_w5_work_intents.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_intents.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_work_intents.creator_id = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (
      SELECT 1 FROM public.member m JOIN public."user" u ON u.id = m."userId"
      WHERE m."organizationId" = a_w5_work_intents.org AND m."userId" = a_w5_work_intents.creator_id
        AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')
    )
  );
DROP POLICY IF EXISTS w5_intent_insert ON torchling_governance.a_w5_work_intents;
CREATE POLICY w5_intent_insert ON torchling_governance.a_w5_work_intents FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_work_intents.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_intents.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_work_intents.creator_id = nullif(current_setting('app.user_id', true), '')
    AND a_w5_work_intents.state IN ('incomplete','ready_to_confirm')
    AND a_w5_work_intents.converted_work_id IS NULL
    AND (a_w5_work_intents.reviewer_id IS NULL OR EXISTS (
      SELECT 1 FROM public.space_members sm JOIN public.member mr ON mr."organizationId" = sm."organizationId" AND mr."userId" = sm."userId"
      JOIN public."user" ur ON ur.id = sm."userId"
      WHERE sm."organizationId" = a_w5_work_intents.org AND sm."spaceId" = a_w5_work_intents.space_id
        AND sm."userId" = a_w5_work_intents.reviewer_id AND ur."deactivatedAt" IS NULL AND mr.role IN ('owner','admin','member')
    ))
    AND (a_w5_work_intents.state <> 'converted' OR EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_serial_registry sr
      WHERE sr.org = a_w5_work_intents.org AND sr.space_id = a_w5_work_intents.space_id
        AND sr.object_type = 'task' AND sr.intent_id = a_w5_work_intents.id
        AND sr.serial_no = a_w5_work_intents.reserved_serial_no AND sr.display_code = a_w5_work_intents.reserved_display_code
        AND sr.object_id = a_w5_work_intents.converted_work_id AND sr.status = 'active'
    ))
  );
DROP POLICY IF EXISTS w5_intent_update ON torchling_governance.a_w5_work_intents;
CREATE POLICY w5_intent_update ON torchling_governance.a_w5_work_intents FOR UPDATE TO rakazo_app
  USING (
    a_w5_work_intents.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_intents.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_work_intents.creator_id = nullif(current_setting('app.user_id', true), '')
    AND a_w5_work_intents.state IN ('incomplete','ready_to_confirm')
  )
  WITH CHECK (
    a_w5_work_intents.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_intents.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_work_intents.creator_id = nullif(current_setting('app.user_id', true), '')
    AND (a_w5_work_intents.reviewer_id IS NULL OR EXISTS (
      SELECT 1 FROM public.space_members sm JOIN public.member mr ON mr."organizationId" = sm."organizationId" AND mr."userId" = sm."userId"
      JOIN public."user" ur ON ur.id = sm."userId"
      WHERE sm."organizationId" = a_w5_work_intents.org AND sm."spaceId" = a_w5_work_intents.space_id
        AND sm."userId" = a_w5_work_intents.reviewer_id AND ur."deactivatedAt" IS NULL AND mr.role IN ('owner','admin','member')
    ))
    AND (a_w5_work_intents.state <> 'converted' OR EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_serial_registry sr
      WHERE sr.org = a_w5_work_intents.org AND sr.space_id = a_w5_work_intents.space_id
        AND sr.object_type = 'task' AND sr.intent_id = a_w5_work_intents.id
        AND sr.serial_no = a_w5_work_intents.reserved_serial_no AND sr.display_code = a_w5_work_intents.reserved_display_code
        AND sr.object_id = a_w5_work_intents.converted_work_id AND sr.status = 'active'
    ))
  );

REVOKE CREATE ON SCHEMA torchling_governance FROM tl_stage_a_migrator;
COMMIT;
