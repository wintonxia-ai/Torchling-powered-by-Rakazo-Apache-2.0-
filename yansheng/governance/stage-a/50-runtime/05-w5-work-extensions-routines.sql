BEGIN;
SET LOCAL lock_timeout = '4s';
GRANT CREATE ON SCHEMA torchling_governance TO tl_stage_a_migrator;
-- Table 5: a_w5_work_extensions (immutable group root & serial; zero schedule write columns)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_work_extensions (
  work_id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  object_type text NOT NULL DEFAULT 'task' CHECK (object_type = 'task'),
  serial_no int NOT NULL CHECK (serial_no > 0),
  task_no text NOT NULL,
  parent_work_id uuid,
  breakdown_key text,
  goal_id uuid,
  origin_kind text NOT NULL CHECK (origin_kind IN ('workbench','messaging','managed_group','native_group','manual','routine')),
  is_group_root boolean NOT NULL,
  origin_thread_id text,
  origin_message_id text,
  origin_card_id text,
  manual_thread_link_id text,
  manual_linked_at timestamptz,
  origin_external_source text CHECK (origin_external_source IS NULL OR origin_external_source IN ('notion','github','linear','slack')),
  origin_external_ref text,
  assignment_version int NOT NULL DEFAULT 1 CHECK (assignment_version > 0),
  assigned_user_id text,
  step_done int NOT NULL DEFAULT 0 CHECK (step_done >= 0),
  step_total int CHECK (step_total IS NULL OR step_total >= step_done),
  blocked_reason text,
  next_action text,
  collab_mechanism text NOT NULL DEFAULT 'single' CHECK (collab_mechanism IN ('single','04','05','06')),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, serial_no),
  UNIQUE (org, task_no),
  FOREIGN KEY (org, space_id, work_id) REFERENCES torchling_governance.work_orders(org, space_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (org, space_id, parent_work_id) REFERENCES torchling_governance.work_orders(org, space_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (org, space_id, object_type, serial_no, task_no, work_id)
    REFERENCES torchling_governance.a_w5_serial_registry(org, space_id, object_type, serial_no, display_code, object_id) ON DELETE RESTRICT,
  CHECK (task_no = 'T-' || lpad(serial_no::text, greatest(3, length(serial_no::text)), '0')),
  CHECK (parent_work_id IS NULL OR parent_work_id <> work_id),
  CHECK ((parent_work_id IS NULL) = (breakdown_key IS NULL)),
  CHECK ((manual_thread_link_id IS NULL) = (manual_linked_at IS NULL)),
  CHECK (manual_thread_link_id IS NULL OR origin_kind = 'manual'),
  CHECK ((origin_thread_id IS NULL) = (origin_message_id IS NULL)),
  CHECK (origin_kind NOT IN ('managed_group','native_group') OR (origin_thread_id IS NOT NULL AND origin_message_id IS NOT NULL)),
  CHECK (is_group_root = (parent_work_id IS NULL AND origin_kind IN ('managed_group','native_group')))
);
CREATE UNIQUE INDEX IF NOT EXISTS a_w5_group_root_once
  ON torchling_governance.a_w5_work_extensions (org, origin_kind, origin_thread_id, origin_message_id)
  WHERE is_group_root IS TRUE;
CREATE UNIQUE INDEX IF NOT EXISTS a_w5_child_breakdown_once
  ON torchling_governance.a_w5_work_extensions (org, space_id, parent_work_id, breakdown_key)
  WHERE parent_work_id IS NOT NULL;
ALTER TABLE torchling_governance.a_w5_work_extensions OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_work_extensions ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_work_extensions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_work_extensions FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution, rakazo_w5_reminder_worker;
GRANT SELECT, INSERT, UPDATE (goal_id, origin_card_id, manual_thread_link_id, manual_linked_at, assignment_version, assigned_user_id, step_done, step_total, blocked_reason, next_action, updated_at)
  ON torchling_governance.a_w5_work_extensions TO rakazo_app;
GRANT SELECT (work_id, org, space_id, assigned_user_id, assignment_version)
  ON torchling_governance.a_w5_work_extensions TO rakazo_w5_reminder_worker;
DROP POLICY IF EXISTS w5_work_ext_worker_read ON torchling_governance.a_w5_work_extensions;
CREATE POLICY w5_work_ext_worker_read ON torchling_governance.a_w5_work_extensions FOR SELECT TO rakazo_w5_reminder_worker
  USING (
    a_w5_work_extensions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_extensions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
  );
DROP POLICY IF EXISTS w5_work_ext_read ON torchling_governance.a_w5_work_extensions;
CREATE POLICY w5_work_ext_read ON torchling_governance.a_w5_work_extensions FOR SELECT TO rakazo_app
  USING (
    a_w5_work_extensions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_extensions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (
      EXISTS (
        SELECT 1 FROM torchling_governance.work_orders wo
        WHERE wo.org = a_w5_work_extensions.org AND wo.space_id = a_w5_work_extensions.space_id
          AND wo.id = a_w5_work_extensions.work_id
          AND (wo.creator_id = nullif(current_setting('app.user_id', true), '')
            OR wo.reviewer_id = nullif(current_setting('app.user_id', true), ''))
      )
      OR EXISTS (
        SELECT 1 FROM torchling_governance.a_w5_object_grants og
        WHERE og.org = a_w5_work_extensions.org AND og.space_id = a_w5_work_extensions.space_id
          AND og.object_type = 'task' AND og.object_id = a_w5_work_extensions.work_id
          AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
          AND og.permission IN ('work_read','work_supplement')
          AND og.revoked_at IS NULL
      )
    )
  );
DROP POLICY IF EXISTS w5_work_ext_insert ON torchling_governance.a_w5_work_extensions;
CREATE POLICY w5_work_ext_insert ON torchling_governance.a_w5_work_extensions FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_work_extensions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_extensions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.work_orders wo
      WHERE wo.org = a_w5_work_extensions.org AND wo.space_id = a_w5_work_extensions.space_id
        AND wo.id = a_w5_work_extensions.work_id
        AND wo.creator_id = nullif(current_setting('app.user_id', true), '')
    )
  );
DROP POLICY IF EXISTS w5_work_ext_update ON torchling_governance.a_w5_work_extensions;
CREATE POLICY w5_work_ext_update ON torchling_governance.a_w5_work_extensions FOR UPDATE TO rakazo_app
  USING (
    a_w5_work_extensions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_extensions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.work_orders wo
      WHERE wo.org = a_w5_work_extensions.org AND wo.space_id = a_w5_work_extensions.space_id
        AND wo.id = a_w5_work_extensions.work_id
        AND wo.creator_id = nullif(current_setting('app.user_id', true), '')
    )
  )
  WITH CHECK (
    a_w5_work_extensions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_extensions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
  );
-- Table 6: a_w5_work_supplements (append-only authoritative delta ledger)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_work_supplements (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  object_type text NOT NULL CHECK (object_type IN ('task','goal')),
  object_id uuid NOT NULL,
  supplement_version int NOT NULL CHECK (supplement_version > 0),
  object_revision int NOT NULL CHECK (object_revision > 0),
  origin_channel text NOT NULL CHECK (origin_channel IN ('workbench','messaging','managed_group','native_group','manual')),
  origin_thread_id text NOT NULL,
  origin_message_id text,
  diff_summary text NOT NULL,
  authoritative_body_digest text NOT NULL CHECK (authoritative_body_digest ~ '^[0-9a-f]{64}$'),
  review_decision_ref text,
  actor_id text NOT NULL,
  request_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, object_type, object_id, supplement_version),
  UNIQUE (org, object_type, object_id, request_id),
  FOREIGN KEY (space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE RESTRICT
);
ALTER TABLE torchling_governance.a_w5_work_supplements OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_work_supplements ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_work_supplements FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_work_supplements FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT ON torchling_governance.a_w5_work_supplements TO rakazo_app;
DROP POLICY IF EXISTS w5_supp_read ON torchling_governance.a_w5_work_supplements;
CREATE POLICY w5_supp_read ON torchling_governance.a_w5_work_supplements FOR SELECT TO rakazo_app
  USING (
    a_w5_work_supplements.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_supplements.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (
      (a_w5_work_supplements.object_type = 'task' AND (
        EXISTS (
          SELECT 1 FROM torchling_governance.work_orders wo
          WHERE wo.org = a_w5_work_supplements.org AND wo.space_id = a_w5_work_supplements.space_id
            AND wo.id = a_w5_work_supplements.object_id
            AND (wo.creator_id = nullif(current_setting('app.user_id', true), '')
              OR wo.reviewer_id = nullif(current_setting('app.user_id', true), ''))
        )
        OR EXISTS (
          SELECT 1 FROM torchling_governance.a_w5_object_grants og
          WHERE og.org = a_w5_work_supplements.org AND og.space_id = a_w5_work_supplements.space_id
            AND og.object_type = 'task' AND og.object_id = a_w5_work_supplements.object_id
            AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
            AND og.permission IN ('work_read','work_supplement') AND og.revoked_at IS NULL
        )
      ))
      OR (a_w5_work_supplements.object_type = 'goal' AND (
        EXISTS (
          SELECT 1 FROM torchling_governance.goals gl
          WHERE gl.org = a_w5_work_supplements.org AND gl.space_id = a_w5_work_supplements.space_id
            AND gl.id = a_w5_work_supplements.object_id
            AND gl.owner_id = nullif(current_setting('app.user_id', true), '')
        )
        OR EXISTS (
          SELECT 1 FROM torchling_governance.a_w5_object_grants og
          WHERE og.org = a_w5_work_supplements.org AND og.space_id = a_w5_work_supplements.space_id
            AND og.object_type = 'goal' AND og.object_id = a_w5_work_supplements.object_id
            AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
            AND og.revoked_at IS NULL
        )
      ))
    )
  );
DROP POLICY IF EXISTS w5_supp_insert ON torchling_governance.a_w5_work_supplements;
CREATE POLICY w5_supp_insert ON torchling_governance.a_w5_work_supplements FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_work_supplements.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_supplements.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_work_supplements.actor_id = nullif(current_setting('app.user_id', true), '')
    AND (
      (a_w5_work_supplements.object_type = 'task' AND (
        EXISTS (
          SELECT 1 FROM torchling_governance.work_orders wo
          WHERE wo.org = a_w5_work_supplements.org AND wo.space_id = a_w5_work_supplements.space_id
            AND wo.id = a_w5_work_supplements.object_id AND wo.creator_id = a_w5_work_supplements.actor_id
        )
        OR EXISTS (
          SELECT 1 FROM torchling_governance.a_w5_object_grants og
          WHERE og.org = a_w5_work_supplements.org AND og.space_id = a_w5_work_supplements.space_id
            AND og.object_type = 'task' AND og.object_id = a_w5_work_supplements.object_id
            AND og.grantee_user_id = a_w5_work_supplements.actor_id
            AND og.permission = 'work_supplement' AND og.revoked_at IS NULL
        )
      ))
      OR (a_w5_work_supplements.object_type = 'goal' AND EXISTS (
        SELECT 1 FROM torchling_governance.goals gl
        WHERE gl.org = a_w5_work_supplements.org AND gl.space_id = a_w5_work_supplements.space_id
          AND gl.id = a_w5_work_supplements.object_id AND gl.owner_id = a_w5_work_supplements.actor_id
      ))
    )
  );

-- Table 7: a_w5_work_dynamic_cards (three-host card anchor)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_work_dynamic_cards (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  host_kind text NOT NULL CHECK (host_kind IN ('workbench','service_message','managed_group','native_group')),
  thread_id text NOT NULL,
  message_id text NOT NULL,
  intent_id uuid,
  work_id uuid,
  goal_id uuid,
  latest_revision int NOT NULL DEFAULT 1 CHECK (latest_revision > 0),
  creator_id text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, space_id, host_kind, thread_id, message_id),
  FOREIGN KEY (space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE RESTRICT,
  CHECK ((intent_id IS NOT NULL)::int + (work_id IS NOT NULL)::int + (goal_id IS NOT NULL)::int >= 1)
);
ALTER TABLE torchling_governance.a_w5_work_dynamic_cards OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_work_dynamic_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_work_dynamic_cards FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_work_dynamic_cards FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT, UPDATE (work_id, latest_revision, updated_at) ON torchling_governance.a_w5_work_dynamic_cards TO rakazo_app;
DROP POLICY IF EXISTS w5_card_read ON torchling_governance.a_w5_work_dynamic_cards;
CREATE POLICY w5_card_read ON torchling_governance.a_w5_work_dynamic_cards FOR SELECT TO rakazo_app
  USING (
    a_w5_work_dynamic_cards.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_dynamic_cards.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (
      a_w5_work_dynamic_cards.creator_id = nullif(current_setting('app.user_id', true), '')
      OR (a_w5_work_dynamic_cards.work_id IS NOT NULL AND (
        EXISTS (
          SELECT 1 FROM torchling_governance.work_orders wo
          WHERE wo.org = a_w5_work_dynamic_cards.org AND wo.space_id = a_w5_work_dynamic_cards.space_id
            AND wo.id = a_w5_work_dynamic_cards.work_id
            AND (wo.creator_id = nullif(current_setting('app.user_id', true), '')
              OR wo.reviewer_id = nullif(current_setting('app.user_id', true), ''))
        )
        OR EXISTS (
          SELECT 1 FROM torchling_governance.a_w5_object_grants og
          WHERE og.org = a_w5_work_dynamic_cards.org AND og.space_id = a_w5_work_dynamic_cards.space_id
            AND og.object_type = 'task' AND og.object_id = a_w5_work_dynamic_cards.work_id
            AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
            AND og.permission IN ('work_read','work_supplement') AND og.revoked_at IS NULL
        )
      ))
    )
  );
DROP POLICY IF EXISTS w5_card_write ON torchling_governance.a_w5_work_dynamic_cards;
CREATE POLICY w5_card_write ON torchling_governance.a_w5_work_dynamic_cards FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_work_dynamic_cards.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_dynamic_cards.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_work_dynamic_cards.creator_id = nullif(current_setting('app.user_id', true), '')
  );
DROP POLICY IF EXISTS w5_card_update ON torchling_governance.a_w5_work_dynamic_cards;
CREATE POLICY w5_card_update ON torchling_governance.a_w5_work_dynamic_cards FOR UPDATE TO rakazo_app
  USING (
    a_w5_work_dynamic_cards.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_dynamic_cards.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_work_dynamic_cards.creator_id = nullif(current_setting('app.user_id', true), '')
  )
  WITH CHECK (
    a_w5_work_dynamic_cards.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_dynamic_cards.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
  );

-- Table 8a: a_w5_routine_confirmations (append-only versioned pre-run confirmation authority aligned with Rev4 routines)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_routine_confirmations (
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  space_id text NOT NULL,
  routine_id text NOT NULL REFERENCES public.routines(id) ON DELETE RESTRICT,
  confirmed_rule_version int NOT NULL CHECK (confirmed_rule_version > 0),
  confirmed_rule_digest text NOT NULL CHECK (confirmed_rule_digest ~ '^[0-9a-f]{64}$'),
  confirmed_rule_updated_at timestamptz NOT NULL,
  deliverable_required boolean NOT NULL,
  confirmed_by text NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','invalidated')),
  invalidated_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org, space_id, routine_id, confirmed_rule_version),
  -- An active successor requires a predecessor. The partial unique index
  -- excludes an active predecessor without a recursive policy lookup.
  previous_version int GENERATED ALWAYS AS (nullif(confirmed_rule_version - 1, 0)) STORED,
  FOREIGN KEY (org, space_id, routine_id, previous_version)
    REFERENCES torchling_governance.a_w5_routine_confirmations(org, space_id, routine_id, confirmed_rule_version),
  FOREIGN KEY (space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE RESTRICT,
  CHECK ((status = 'active') = (invalidated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS a_w5_rc_one_active
  ON torchling_governance.a_w5_routine_confirmations (org, space_id, routine_id) WHERE status = 'active';
ALTER TABLE torchling_governance.a_w5_routine_confirmations OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_routine_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_routine_confirmations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_routine_confirmations FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT, UPDATE (status, invalidated_at, updated_at)
  ON torchling_governance.a_w5_routine_confirmations TO rakazo_app;
DROP POLICY IF EXISTS w5_rc_read ON torchling_governance.a_w5_routine_confirmations;
CREATE POLICY w5_rc_read ON torchling_governance.a_w5_routine_confirmations FOR SELECT TO rakazo_app
  USING (a_w5_routine_confirmations.org = nullif(current_setting('app.org_id', true), '') AND a_w5_routine_confirmations.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (SELECT 1 FROM public.space_members sm JOIN public.member m ON m."organizationId" = sm."organizationId" AND m."userId" = sm."userId" JOIN public."user" u ON u.id = sm."userId"
      WHERE sm."organizationId" = a_w5_routine_confirmations.org AND sm."spaceId" = a_w5_routine_confirmations.space_id AND sm."userId" = nullif(current_setting('app.user_id', true), '') AND u."deactivatedAt" IS NULL));
DROP POLICY IF EXISTS w5_rc_insert ON torchling_governance.a_w5_routine_confirmations;
CREATE POLICY w5_rc_insert ON torchling_governance.a_w5_routine_confirmations FOR INSERT TO rakazo_app
  WITH CHECK (a_w5_routine_confirmations.org = nullif(current_setting('app.org_id', true), '') AND a_w5_routine_confirmations.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_routine_confirmations.confirmed_by = nullif(current_setting('app.user_id', true), '') AND a_w5_routine_confirmations.status = 'active' AND a_w5_routine_confirmations.invalidated_at IS NULL
    AND EXISTS (SELECT 1 FROM public.routines rt JOIN public.space_members sm ON sm."spaceId" = rt."spaceId" JOIN public.member m ON m."organizationId" = sm."organizationId" AND m."userId" = sm."userId" JOIN public."user" u ON u.id = sm."userId"
      WHERE rt.id = a_w5_routine_confirmations.routine_id AND rt."spaceId" = a_w5_routine_confirmations.space_id AND rt."updatedAt" = a_w5_routine_confirmations.confirmed_rule_updated_at
        AND sm."organizationId" = a_w5_routine_confirmations.org AND sm."userId" = a_w5_routine_confirmations.confirmed_by AND u."deactivatedAt" IS NULL
        AND (rt."userId" = sm."userId" OR sm.role IN ('owner','admin') OR m.role IN ('owner','admin'))));
DROP POLICY IF EXISTS w5_rc_update ON torchling_governance.a_w5_routine_confirmations;
CREATE POLICY w5_rc_update ON torchling_governance.a_w5_routine_confirmations FOR UPDATE TO rakazo_app
  USING (a_w5_routine_confirmations.org = nullif(current_setting('app.org_id', true), '') AND a_w5_routine_confirmations.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_routine_confirmations.status = 'active'
    AND EXISTS (SELECT 1 FROM public.routines rt JOIN public.space_members sm ON sm."spaceId" = rt."spaceId" JOIN public.member m ON m."organizationId" = sm."organizationId" AND m."userId" = sm."userId" JOIN public."user" u ON u.id = sm."userId"
      WHERE rt.id = a_w5_routine_confirmations.routine_id AND rt."spaceId" = a_w5_routine_confirmations.space_id
        AND sm."organizationId" = a_w5_routine_confirmations.org AND sm."userId" = nullif(current_setting('app.user_id', true), '') AND u."deactivatedAt" IS NULL
        AND (rt."userId" = sm."userId" OR sm.role IN ('owner','admin') OR m.role IN ('owner','admin'))))
  WITH CHECK (a_w5_routine_confirmations.org = nullif(current_setting('app.org_id', true), '') AND a_w5_routine_confirmations.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_routine_confirmations.status = 'invalidated' AND a_w5_routine_confirmations.invalidated_at IS NOT NULL);

-- Table 8b: a_w5_routine_derivations (trigger execution snapshots bound to confirmed rule version)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_routine_derivations (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  routine_id text NOT NULL,
  routine_version int NOT NULL CHECK (routine_version > 0),
  routine_confirmed_by text NOT NULL,
  routine_confirmed_at timestamptz NOT NULL,
  routine_enabled boolean NOT NULL DEFAULT true,
  trigger_id text NOT NULL,
  scheduled_at_utc timestamptz NOT NULL,
  next_fire_utc timestamptz,
  space_tz text NOT NULL,
  deliverable_required boolean NOT NULL,
  derived_work_id uuid,
  state text NOT NULL CHECK (state IN ('recorded_no_deliverable','derived_task','blocked_revoked','failed')),
  actor_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, routine_id, trigger_id),
  FOREIGN KEY (space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE RESTRICT,
  FOREIGN KEY (org, space_id, routine_id, routine_version)
    REFERENCES torchling_governance.a_w5_routine_confirmations(org, space_id, routine_id, confirmed_rule_version) ON DELETE RESTRICT,
  FOREIGN KEY (org, space_id, derived_work_id) REFERENCES torchling_governance.work_orders(org, space_id, id) ON DELETE RESTRICT,
  CHECK ((state = 'derived_task') = (derived_work_id IS NOT NULL)),
  CHECK (state <> 'derived_task' OR (deliverable_required IS TRUE AND routine_enabled IS TRUE)),
  CHECK (state <> 'recorded_no_deliverable' OR deliverable_required IS FALSE)
);
ALTER TABLE torchling_governance.a_w5_routine_derivations OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_routine_derivations ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_routine_derivations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_routine_derivations FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT ON torchling_governance.a_w5_routine_derivations TO rakazo_app;
DROP POLICY IF EXISTS w5_routine_read ON torchling_governance.a_w5_routine_derivations;
CREATE POLICY w5_routine_read ON torchling_governance.a_w5_routine_derivations FOR SELECT TO rakazo_app
  USING (
    a_w5_routine_derivations.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_routine_derivations.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (
      a_w5_routine_derivations.actor_id = nullif(current_setting('app.user_id', true), '')
      OR a_w5_routine_derivations.routine_confirmed_by = nullif(current_setting('app.user_id', true), '')
      OR (a_w5_routine_derivations.derived_work_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM torchling_governance.work_orders wo
        WHERE wo.org = a_w5_routine_derivations.org AND wo.space_id = a_w5_routine_derivations.space_id
          AND wo.id = a_w5_routine_derivations.derived_work_id
          AND (wo.creator_id = nullif(current_setting('app.user_id', true), '')
            OR wo.reviewer_id = nullif(current_setting('app.user_id', true), ''))
      ))
    )
  );
DROP POLICY IF EXISTS w5_routine_insert ON torchling_governance.a_w5_routine_derivations;
CREATE POLICY w5_routine_insert ON torchling_governance.a_w5_routine_derivations FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_routine_derivations.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_routine_derivations.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_routine_derivations.actor_id = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_routine_confirmations rc
      JOIN public.routines rt ON rt.id = rc.routine_id AND rt."spaceId" = rc.space_id
      WHERE rc.org = a_w5_routine_derivations.org AND rc.space_id = a_w5_routine_derivations.space_id
        AND rc.routine_id = a_w5_routine_derivations.routine_id AND rc.confirmed_rule_version = a_w5_routine_derivations.routine_version
        AND rc.status = 'active' AND rc.confirmed_by = a_w5_routine_derivations.routine_confirmed_by
        AND rc.confirmed_at = a_w5_routine_derivations.routine_confirmed_at AND rc.deliverable_required = a_w5_routine_derivations.deliverable_required
        AND rt."updatedAt" = rc.confirmed_rule_updated_at AND rt.active = a_w5_routine_derivations.routine_enabled
    )
    AND EXISTS (
      SELECT 1 FROM public.member m JOIN public."user" u ON u.id = m."userId"
      WHERE m."organizationId" = a_w5_routine_derivations.org AND m."userId" = a_w5_routine_derivations.actor_id
        AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')
    )
  );

REVOKE CREATE ON SCHEMA torchling_governance FROM tl_stage_a_migrator;
COMMIT;
