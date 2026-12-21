-- Wave 5 incremental schema: structured human decision queue and append-only delivery log.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '4s';
GRANT CREATE ON SCHEMA torchling_governance TO tl_stage_a_migrator;

CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_work_decisions (
  decision_id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  space_id text NOT NULL,
  work_item_id uuid NOT NULL,
  workflow_run_id uuid,
  workflow_node_id text CHECK (
    workflow_node_id IS NULL
    OR (char_length(btrim(workflow_node_id)) BETWEEN 1 AND 160 AND workflow_node_id !~ '[\x00-\x1f]')
  ),
  source_host_kind text NOT NULL DEFAULT 'workbench' CHECK (
    source_host_kind IN ('workbench', 'service_message', 'managed_group', 'native_group', 'supervision')
  ),
  source_thread_id text NOT NULL CHECK (
    char_length(btrim(source_thread_id)) BETWEEN 1 AND 160 AND source_thread_id !~ '[\x00-\x1f]'
  ),
  source_message_id text NOT NULL CHECK (
    char_length(btrim(source_message_id)) BETWEEN 1 AND 160 AND source_message_id !~ '[\x00-\x1f]'
  ),
  source_group_id text CHECK (
    source_group_id IS NULL
    OR (char_length(btrim(source_group_id)) BETWEEN 1 AND 160 AND source_group_id !~ '[\x00-\x1f]')
  ),
  source_assignment_id text CHECK (
    source_assignment_id IS NULL
    OR (char_length(btrim(source_assignment_id)) BETWEEN 1 AND 160 AND source_assignment_id !~ '[\x00-\x1f]')
  ),
  requester_bot_id text NOT NULL CHECK (
    char_length(btrim(requester_bot_id)) BETWEEN 1 AND 160 AND requester_bot_id !~ '[\x00-\x1f]'
  ),
  target_user_id text NOT NULL CHECK (
    char_length(btrim(target_user_id)) BETWEEN 1 AND 160 AND target_user_id !~ '[\x00-\x1f]'
  ),
  question text NOT NULL CHECK (
    char_length(btrim(question)) BETWEEN 1 AND 140 AND question !~ '[\x00-\x08\x0b\x0c\x0e-\x1f]'
  ),
  context text NOT NULL CHECK (
    char_length(btrim(context)) BETWEEN 1 AND 1200 AND context !~ '[\x00-\x08\x0b\x0c\x0e-\x1f]'
  ),
  options_jsonb jsonb NOT NULL,
  recommended_index int NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (
    status IN ('open', 'answered', 'superseded', 'canceled')
  ),
  selected_option_index int,
  custom_reply text CHECK (
    custom_reply IS NULL
    OR (char_length(btrim(custom_reply)) BETWEEN 1 AND 1200 AND custom_reply !~ '[\x00-\x08\x0b\x0c\x0e-\x1f]')
  ),
  answered_by text CHECK (
    answered_by IS NULL OR char_length(btrim(answered_by)) BETWEEN 1 AND 160
  ),
  answered_at timestamptz,
  answer_idempotency_key text CHECK (
    answer_idempotency_key IS NULL OR char_length(btrim(answer_idempotency_key)) BETWEEN 8 AND 128
  ),
  answer_digest text CHECK (
    answer_digest IS NULL OR answer_digest ~ '^[0-9a-f]{64}$'
  ),
  version int NOT NULL DEFAULT 1 CHECK (version > 0),
  idempotency_key text NOT NULL CHECK (char_length(btrim(idempotency_key)) BETWEEN 8 AND 128),
  decision_digest text NOT NULL CHECK (decision_digest ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id, space_id, decision_id),
  UNIQUE (org_id, space_id, work_item_id, idempotency_key),
  FOREIGN KEY (space_id, org_id) REFERENCES public.spaces(id, "organizationId") ON DELETE RESTRICT,
  FOREIGN KEY (org_id, space_id, work_item_id)
    REFERENCES torchling_governance.work_orders(org, space_id, id) ON DELETE RESTRICT,
  CHECK ((workflow_node_id IS NULL) OR (workflow_run_id IS NOT NULL)),
  CHECK (
    jsonb_typeof(options_jsonb) = 'array'
    AND jsonb_array_length(options_jsonb) BETWEEN 2 AND 4
  ),
  CHECK (
    recommended_index >= 0
    AND recommended_index < jsonb_array_length(options_jsonb)
  ),
  CHECK (
    (jsonb_typeof(options_jsonb->0) = 'object'
    AND jsonb_typeof(options_jsonb->0->'label') = 'string'
    AND jsonb_typeof(options_jsonb->0->'summary') = 'string'
    AND char_length(btrim(options_jsonb->0->>'label')) BETWEEN 1 AND 80
    AND char_length(btrim(options_jsonb->0->>'summary')) BETWEEN 1 AND 240
    AND jsonb_typeof(options_jsonb->1) = 'object'
    AND jsonb_typeof(options_jsonb->1->'label') = 'string'
    AND jsonb_typeof(options_jsonb->1->'summary') = 'string'
    AND char_length(btrim(options_jsonb->1->>'label')) BETWEEN 1 AND 80
    AND char_length(btrim(options_jsonb->1->>'summary')) BETWEEN 1 AND 240
    AND (
      jsonb_array_length(options_jsonb) <= 2
      OR (
        jsonb_typeof(options_jsonb->2) = 'object'
        AND jsonb_typeof(options_jsonb->2->'label') = 'string'
        AND jsonb_typeof(options_jsonb->2->'summary') = 'string'
        AND char_length(btrim(options_jsonb->2->>'label')) BETWEEN 1 AND 80
        AND char_length(btrim(options_jsonb->2->>'summary')) BETWEEN 1 AND 240
      )
    )
    AND (
      jsonb_array_length(options_jsonb) <= 3
      OR (
        jsonb_typeof(options_jsonb->3) = 'object'
        AND jsonb_typeof(options_jsonb->3->'label') = 'string'
        AND jsonb_typeof(options_jsonb->3->'summary') = 'string'
        AND char_length(btrim(options_jsonb->3->>'label')) BETWEEN 1 AND 80
        AND char_length(btrim(options_jsonb->3->>'summary')) BETWEEN 1 AND 240
      )
    )) IS TRUE
  ),
  CHECK (
    (jsonb_array_length(options_jsonb) <= 1 OR lower(btrim(options_jsonb->1->>'label')) <> lower(btrim(options_jsonb->0->>'label')))
    AND
    (jsonb_array_length(options_jsonb) <= 2 OR lower(btrim(options_jsonb->2->>'label')) <> lower(btrim(options_jsonb->0->>'label')))
    AND
    (jsonb_array_length(options_jsonb) <= 2 OR lower(btrim(options_jsonb->2->>'label')) <> lower(btrim(options_jsonb->1->>'label')))
    AND
    (jsonb_array_length(options_jsonb) <= 3 OR lower(btrim(options_jsonb->3->>'label')) <> lower(btrim(options_jsonb->0->>'label')))
    AND
    (jsonb_array_length(options_jsonb) <= 3 OR lower(btrim(options_jsonb->3->>'label')) <> lower(btrim(options_jsonb->1->>'label')))
    AND
    (jsonb_array_length(options_jsonb) <= 3 OR lower(btrim(options_jsonb->3->>'label')) <> lower(btrim(options_jsonb->2->>'label')))
  ),
  CHECK (
    selected_option_index IS NULL
    OR (selected_option_index >= 0 AND selected_option_index < jsonb_array_length(options_jsonb))
  ),
  CHECK (
    (
      status = 'answered'
      AND answered_by IS NOT NULL
      AND answered_at IS NOT NULL
      AND answer_idempotency_key IS NOT NULL
      AND answer_digest IS NOT NULL
      AND (selected_option_index IS NOT NULL OR custom_reply IS NOT NULL)
      AND version >= 2
    )
    OR (
      status <> 'answered'
      AND selected_option_index IS NULL
      AND custom_reply IS NULL
      AND answered_by IS NULL
      AND answered_at IS NULL
      AND answer_idempotency_key IS NULL
      AND answer_digest IS NULL
    )
  )
);

CREATE INDEX IF NOT EXISTS a_w5_work_decisions_inbox_idx
  ON torchling_governance.a_w5_work_decisions (org_id, target_user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS a_w5_work_decisions_work_idx
  ON torchling_governance.a_w5_work_decisions (org_id, space_id, work_item_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS a_w5_work_decisions_thread_idx
  ON torchling_governance.a_w5_work_decisions (org_id, space_id, source_thread_id, source_message_id);
CREATE INDEX IF NOT EXISTS a_w5_work_decisions_wf_idx
  ON torchling_governance.a_w5_work_decisions (org_id, workflow_run_id, status)
  WHERE workflow_run_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_work_decision_deliveries (
  delivery_id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  space_id text NOT NULL,
  decision_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('thread_receipt', 'continuation_run')),
  ref_id text NOT NULL CHECK (char_length(btrim(ref_id)) BETWEEN 1 AND 160 AND ref_id !~ '[\x00-\x1f]'),
  actor_user_id text NOT NULL CHECK (char_length(btrim(actor_user_id)) BETWEEN 1 AND 160),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (decision_id, kind),
  FOREIGN KEY (space_id, org_id) REFERENCES public.spaces(id, "organizationId") ON DELETE RESTRICT,
  FOREIGN KEY (org_id, space_id, decision_id)
    REFERENCES torchling_governance.a_w5_work_decisions(org_id, space_id, decision_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS a_w5_work_decision_deliveries_lookup_idx
  ON torchling_governance.a_w5_work_decision_deliveries (org_id, space_id, decision_id);

ALTER TABLE torchling_governance.a_w5_work_decisions OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_work_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_work_decisions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_work_decisions
  FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution,
       rakazo_w5_schedule, rakazo_w5_goal_complete, rakazo_w5_reminder_worker;
GRANT SELECT, INSERT, UPDATE (
  status, selected_option_index, custom_reply, answered_by, answered_at,
  answer_idempotency_key, answer_digest, version, updated_at
) ON torchling_governance.a_w5_work_decisions TO rakazo_app;

DROP POLICY IF EXISTS w5_decision_read ON torchling_governance.a_w5_work_decisions;
CREATE POLICY w5_decision_read ON torchling_governance.a_w5_work_decisions
  FOR SELECT TO rakazo_app
  USING (
    a_w5_work_decisions.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_decisions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM public.member m
      JOIN public."user" u ON u.id = m."userId"
      WHERE m."organizationId" = a_w5_work_decisions.org_id
        AND m."userId" = nullif(current_setting('app.user_id', true), '')
        AND u."deactivatedAt" IS NULL
        AND m.role IN ('owner', 'admin', 'member')
    )
    AND (
      a_w5_work_decisions.target_user_id = nullif(current_setting('app.user_id', true), '')
      OR EXISTS (
        SELECT 1 FROM torchling_governance.work_orders wo
        WHERE wo.org = a_w5_work_decisions.org_id
          AND wo.space_id = a_w5_work_decisions.space_id
          AND wo.id = a_w5_work_decisions.work_item_id
          AND (
            wo.creator_id = nullif(current_setting('app.user_id', true), '')
            OR wo.reviewer_id = nullif(current_setting('app.user_id', true), '')
          )
      )
      OR EXISTS (
        SELECT 1 FROM torchling_governance.a_w5_object_grants og
        WHERE og.org = a_w5_work_decisions.org_id
          AND og.space_id = a_w5_work_decisions.space_id
          AND og.object_type = 'task'
          AND og.object_id = a_w5_work_decisions.work_item_id
          AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
          AND og.permission IN ('work_read', 'work_supplement')
          AND og.revoked_at IS NULL
      )
      OR EXISTS (
        SELECT 1 FROM torchling_governance.ai_organizations ao
        WHERE ao.org = a_w5_work_decisions.org_id
          AND ao.space_id = a_w5_work_decisions.space_id
          AND ao.owner_id = nullif(current_setting('app.user_id', true), '')
      )
      OR EXISTS (
        SELECT 1 FROM public.space_members sm
        WHERE sm."organizationId" = a_w5_work_decisions.org_id
          AND sm."spaceId" = a_w5_work_decisions.space_id
          AND sm."userId" = nullif(current_setting('app.user_id', true), '')
          AND sm.role = 'owner'
      )
    )
  );

DROP POLICY IF EXISTS w5_decision_insert ON torchling_governance.a_w5_work_decisions;
CREATE POLICY w5_decision_insert ON torchling_governance.a_w5_work_decisions
  FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_work_decisions.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_decisions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_work_decisions.status = 'open'
    AND a_w5_work_decisions.version = 1
    AND EXISTS (
      SELECT 1 FROM torchling_governance.work_orders wo
      WHERE wo.org = a_w5_work_decisions.org_id
        AND wo.space_id = a_w5_work_decisions.space_id
        AND wo.id = a_w5_work_decisions.work_item_id
        AND wo.state IN ('open', 'returned')
        AND (
          wo.creator_id = nullif(current_setting('app.user_id', true), '')
          OR wo.reviewer_id = nullif(current_setting('app.user_id', true), '')
        )
    )
  );

DROP POLICY IF EXISTS w5_decision_update ON torchling_governance.a_w5_work_decisions;
CREATE POLICY w5_decision_update ON torchling_governance.a_w5_work_decisions
  FOR UPDATE TO rakazo_app
  USING (
    a_w5_work_decisions.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_decisions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_work_decisions.status = 'open'
    AND EXISTS (
      SELECT 1 FROM public.member m
      JOIN public."user" u ON u.id = m."userId"
      WHERE m."organizationId" = a_w5_work_decisions.org_id
        AND m."userId" = nullif(current_setting('app.user_id', true), '')
        AND u."deactivatedAt" IS NULL
        AND m.role IN ('owner', 'admin', 'member')
    )
    AND (
      a_w5_work_decisions.target_user_id = nullif(current_setting('app.user_id', true), '')
      OR EXISTS (
        SELECT 1 FROM torchling_governance.ai_organizations ao
        WHERE ao.org = a_w5_work_decisions.org_id
          AND ao.space_id = a_w5_work_decisions.space_id
          AND ao.owner_id = nullif(current_setting('app.user_id', true), '')
      )
      OR EXISTS (
        SELECT 1 FROM public.space_members sm
        WHERE sm."organizationId" = a_w5_work_decisions.org_id
          AND sm."spaceId" = a_w5_work_decisions.space_id
          AND sm."userId" = nullif(current_setting('app.user_id', true), '')
          AND sm.role = 'owner'
          AND NOT EXISTS (
            SELECT 1 FROM torchling_governance.ai_organizations ao2
            WHERE ao2.space_id = sm."spaceId"
          )
      )
    )
  )
  WITH CHECK (
    a_w5_work_decisions.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_decisions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_work_decisions.status IN ('answered', 'superseded', 'canceled')
    AND a_w5_work_decisions.version >= 2
    AND (
      a_w5_work_decisions.status <> 'answered'
      OR a_w5_work_decisions.answered_by = nullif(current_setting('app.user_id', true), '')
    )
  );

ALTER TABLE torchling_governance.a_w5_work_decision_deliveries OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_work_decision_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_work_decision_deliveries FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_work_decision_deliveries
  FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution,
       rakazo_w5_schedule, rakazo_w5_goal_complete, rakazo_w5_reminder_worker;
GRANT SELECT, INSERT ON torchling_governance.a_w5_work_decision_deliveries TO rakazo_app;

DROP POLICY IF EXISTS w5_decision_delivery_read ON torchling_governance.a_w5_work_decision_deliveries;
CREATE POLICY w5_decision_delivery_read ON torchling_governance.a_w5_work_decision_deliveries
  FOR SELECT TO rakazo_app
  USING (
    a_w5_work_decision_deliveries.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_decision_deliveries.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_work_decisions wd
      WHERE wd.org_id = a_w5_work_decision_deliveries.org_id
        AND wd.space_id = a_w5_work_decision_deliveries.space_id
        AND wd.decision_id = a_w5_work_decision_deliveries.decision_id
    )
  );

DROP POLICY IF EXISTS w5_decision_delivery_insert ON torchling_governance.a_w5_work_decision_deliveries;
CREATE POLICY w5_decision_delivery_insert ON torchling_governance.a_w5_work_decision_deliveries
  FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_work_decision_deliveries.org_id = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_decision_deliveries.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_work_decision_deliveries.actor_user_id = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_work_decisions wd
      WHERE wd.org_id = a_w5_work_decision_deliveries.org_id
        AND wd.space_id = a_w5_work_decision_deliveries.space_id
        AND wd.decision_id = a_w5_work_decision_deliveries.decision_id
        AND wd.status = 'answered'
        AND wd.answered_by = a_w5_work_decision_deliveries.actor_user_id
    )
  );

-- A decision reader may see the referenced active serial even without a
-- broader work grant. The decision policy supplies the actor and tenant checks.
DROP POLICY IF EXISTS w5_decision_serial_read ON torchling_governance.a_w5_serial_registry;
CREATE POLICY w5_decision_serial_read ON torchling_governance.a_w5_serial_registry
  FOR SELECT TO rakazo_app
  USING (
    object_type = 'task' AND status = 'active'
    AND org = nullif(current_setting('app.org_id', true), '')
    AND space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_work_decisions wd
      WHERE wd.org_id = a_w5_serial_registry.org
        AND wd.space_id = a_w5_serial_registry.space_id
        AND wd.work_item_id = a_w5_serial_registry.object_id
    )
  );

REVOKE CREATE ON SCHEMA torchling_governance FROM tl_stage_a_migrator;
COMMIT;
