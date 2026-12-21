BEGIN;
SET LOCAL lock_timeout = '4s';
GRANT CREATE ON SCHEMA torchling_governance TO tl_stage_a_migrator;

-- Table 27: a_w5_work_attempts (single current attempt; unknown cost never coerced to zero)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_work_attempts (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  work_id uuid NOT NULL,
  attempt_no int NOT NULL CHECK (attempt_no > 0),
  dispatch_id text NOT NULL,
  run_id text NOT NULL UNIQUE,
  exec_path text NOT NULL,
  binding_id uuid,
  binding_version int,
  exec_state text NOT NULL CHECK (exec_state IN (
    'queued','running','disconnected_reconciling','waiting_input',
    'succeeded_undelivered','submitted','failed','stopped'
  )),
  waiting_for_user_id text,
  waiting_question_id text,
  cost_status text NOT NULL DEFAULT 'unknown' CHECK (cost_status IN ('known','unknown')),
  cost_micros text CHECK ((cost_status = 'known') = (cost_micros IS NOT NULL)),
  is_current boolean NOT NULL DEFAULT true,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ended_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, space_id, work_id, attempt_no),
  UNIQUE (org, space_id, work_id, id),
  FOREIGN KEY (org, space_id, work_id) REFERENCES torchling_governance.work_orders(org, space_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS a_w5_one_current_attempt
  ON torchling_governance.a_w5_work_attempts (org, space_id, work_id) WHERE is_current IS TRUE;
ALTER TABLE torchling_governance.a_w5_work_attempts OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_work_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_work_attempts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_work_attempts FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT, UPDATE (exec_state, waiting_for_user_id, waiting_question_id, cost_status, cost_micros, is_current, ended_at, updated_at)
  ON torchling_governance.a_w5_work_attempts TO rakazo_app;
DROP POLICY IF EXISTS w5_att_read ON torchling_governance.a_w5_work_attempts;
CREATE POLICY w5_att_read ON torchling_governance.a_w5_work_attempts FOR SELECT TO rakazo_app
  USING (
    a_w5_work_attempts.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_attempts.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (
      EXISTS (
        SELECT 1 FROM torchling_governance.work_orders wo
        WHERE wo.org = a_w5_work_attempts.org AND wo.space_id = a_w5_work_attempts.space_id
          AND wo.id = a_w5_work_attempts.work_id
          AND (wo.creator_id = nullif(current_setting('app.user_id', true), '')
            OR wo.reviewer_id = nullif(current_setting('app.user_id', true), ''))
      )
      OR EXISTS (
        SELECT 1 FROM torchling_governance.a_w5_object_grants og
        WHERE og.org = a_w5_work_attempts.org AND og.space_id = a_w5_work_attempts.space_id
          AND og.object_type = 'task' AND og.object_id = a_w5_work_attempts.work_id
          AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
          AND og.permission = 'work_trace_read' AND og.revoked_at IS NULL
      )
    )
  );
DROP POLICY IF EXISTS w5_att_insert ON torchling_governance.a_w5_work_attempts;
CREATE POLICY w5_att_insert ON torchling_governance.a_w5_work_attempts FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_work_attempts.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_attempts.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.work_orders wo
      WHERE wo.org = a_w5_work_attempts.org AND wo.space_id = a_w5_work_attempts.space_id
        AND wo.id = a_w5_work_attempts.work_id AND wo.creator_id = nullif(current_setting('app.user_id', true), '')
    )
  );
DROP POLICY IF EXISTS w5_att_update ON torchling_governance.a_w5_work_attempts;
CREATE POLICY w5_att_update ON torchling_governance.a_w5_work_attempts FOR UPDATE TO rakazo_app
  USING (
    a_w5_work_attempts.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_attempts.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.work_orders wo
      WHERE wo.org = a_w5_work_attempts.org AND wo.space_id = a_w5_work_attempts.space_id
        AND wo.id = a_w5_work_attempts.work_id AND wo.creator_id = nullif(current_setting('app.user_id', true), '')
    )
  )
  WITH CHECK (
    a_w5_work_attempts.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_attempts.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
  );

-- Table 28: a_w5_work_attempt_events (append-only; replay yields receipt, first stale archived)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_work_attempt_events (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  work_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  seq int NOT NULL CHECK (seq > 0),
  event_id uuid NOT NULL,
  payload_digest text NOT NULL CHECK (payload_digest ~ '^[0-9a-f]{64}$'),
  event_kind text NOT NULL,
  node_key text,
  input_summary text,
  tool_name text,
  duration_ms int CHECK (duration_ms IS NULL OR duration_ms >= 0),
  cost_status text NOT NULL DEFAULT 'unknown' CHECK (cost_status IN ('known','unknown')),
  artifact_ref text,
  artifact_version text,
  is_late_or_stale boolean NOT NULL DEFAULT false,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, work_id, attempt_id, seq),
  UNIQUE (org, work_id, attempt_id, event_id),
  FOREIGN KEY (org, space_id, work_id, attempt_id)
    REFERENCES torchling_governance.a_w5_work_attempts(org, space_id, work_id, id) ON DELETE RESTRICT
);
ALTER TABLE torchling_governance.a_w5_work_attempt_events OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_work_attempt_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_work_attempt_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_work_attempt_events FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT ON torchling_governance.a_w5_work_attempt_events TO rakazo_app;
DROP POLICY IF EXISTS w5_att_ev_read ON torchling_governance.a_w5_work_attempt_events;
CREATE POLICY w5_att_ev_read ON torchling_governance.a_w5_work_attempt_events FOR SELECT TO rakazo_app
  USING (
    a_w5_work_attempt_events.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_attempt_events.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_work_attempts att
      WHERE att.org = a_w5_work_attempt_events.org AND att.space_id = a_w5_work_attempt_events.space_id
        AND att.work_id = a_w5_work_attempt_events.work_id AND att.id = a_w5_work_attempt_events.attempt_id
    )
  );
DROP POLICY IF EXISTS w5_att_ev_insert ON torchling_governance.a_w5_work_attempt_events;
CREATE POLICY w5_att_ev_insert ON torchling_governance.a_w5_work_attempt_events FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_work_attempt_events.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_attempt_events.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.work_orders wo
      WHERE wo.org = a_w5_work_attempt_events.org AND wo.space_id = a_w5_work_attempt_events.space_id
        AND wo.id = a_w5_work_attempt_events.work_id AND wo.creator_id = nullif(current_setting('app.user_id', true), '')
    )
  );

-- Table 29: a_w5_work_execution_exceptions (strictly append-only; zero UPDATE)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_work_execution_exceptions (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  work_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  event_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN (
    'host_disconnected','binding_invalid','input_timeout',
    'runtime_failed','late_stale_event','seq_payload_conflict','delivery_conflict'
  )),
  reason text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, work_id, attempt_id, event_id),
  UNIQUE (org, space_id, work_id, attempt_id, id),
  FOREIGN KEY (org, space_id, work_id, attempt_id)
    REFERENCES torchling_governance.a_w5_work_attempts(org, space_id, work_id, id) ON DELETE RESTRICT
);
ALTER TABLE torchling_governance.a_w5_work_execution_exceptions OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_work_execution_exceptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_work_execution_exceptions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_work_execution_exceptions FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT ON torchling_governance.a_w5_work_execution_exceptions TO rakazo_app;
DROP POLICY IF EXISTS w5_exc_read ON torchling_governance.a_w5_work_execution_exceptions;
CREATE POLICY w5_exc_read ON torchling_governance.a_w5_work_execution_exceptions FOR SELECT TO rakazo_app
  USING (
    a_w5_work_execution_exceptions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_execution_exceptions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_work_attempts att
      WHERE att.org = a_w5_work_execution_exceptions.org AND att.space_id = a_w5_work_execution_exceptions.space_id
        AND att.work_id = a_w5_work_execution_exceptions.work_id AND att.id = a_w5_work_execution_exceptions.attempt_id
    )
  );
DROP POLICY IF EXISTS w5_exc_insert ON torchling_governance.a_w5_work_execution_exceptions;
CREATE POLICY w5_exc_insert ON torchling_governance.a_w5_work_execution_exceptions FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_work_execution_exceptions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_execution_exceptions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.work_orders wo
      WHERE wo.org = a_w5_work_execution_exceptions.org AND wo.space_id = a_w5_work_execution_exceptions.space_id
        AND wo.id = a_w5_work_execution_exceptions.work_id AND wo.creator_id = nullif(current_setting('app.user_id', true), '')
    )
  );

-- Table 30: a_w5_work_exception_resolutions (append-only recovery facts)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_work_exception_resolutions (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  work_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  exception_id uuid NOT NULL,
  resolved_by text NOT NULL,
  resolution_note text NOT NULL,
  resolved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, exception_id),
  FOREIGN KEY (org, space_id, work_id, attempt_id, exception_id)
    REFERENCES torchling_governance.a_w5_work_execution_exceptions(org, space_id, work_id, attempt_id, id) ON DELETE RESTRICT
);
ALTER TABLE torchling_governance.a_w5_work_exception_resolutions OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_work_exception_resolutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_work_exception_resolutions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_work_exception_resolutions FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT ON torchling_governance.a_w5_work_exception_resolutions TO rakazo_app;
DROP POLICY IF EXISTS w5_exc_res_read ON torchling_governance.a_w5_work_exception_resolutions;
CREATE POLICY w5_exc_res_read ON torchling_governance.a_w5_work_exception_resolutions FOR SELECT TO rakazo_app
  USING (
    a_w5_work_exception_resolutions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_exception_resolutions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_work_attempts att
      WHERE att.org = a_w5_work_exception_resolutions.org AND att.space_id = a_w5_work_exception_resolutions.space_id
        AND att.work_id = a_w5_work_exception_resolutions.work_id AND att.id = a_w5_work_exception_resolutions.attempt_id
    )
  );
DROP POLICY IF EXISTS w5_exc_res_insert ON torchling_governance.a_w5_work_exception_resolutions;
CREATE POLICY w5_exc_res_insert ON torchling_governance.a_w5_work_exception_resolutions FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_work_exception_resolutions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_work_exception_resolutions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_work_exception_resolutions.resolved_by = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (
      SELECT 1 FROM torchling_governance.work_orders wo
      WHERE wo.org = a_w5_work_exception_resolutions.org AND wo.space_id = a_w5_work_exception_resolutions.space_id
        AND wo.id = a_w5_work_exception_resolutions.work_id AND wo.creator_id = a_w5_work_exception_resolutions.resolved_by
    )
  );

REVOKE CREATE ON SCHEMA torchling_governance FROM tl_stage_a_migrator;
COMMIT;
