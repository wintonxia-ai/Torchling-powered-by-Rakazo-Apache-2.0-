BEGIN;
SET LOCAL lock_timeout = '4s';
GRANT CREATE ON SCHEMA torchling_governance TO tl_stage_a_migrator;

-- Table 16: a_w5_goal_extensions (1:1 goal serial, criteria version and role-isolated due metadata)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_goal_extensions (
  goal_id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  object_type text NOT NULL DEFAULT 'goal' CHECK (object_type = 'goal'),
  owner_id text NOT NULL,
  serial_no int NOT NULL CHECK (serial_no > 0),
  goal_no text NOT NULL,
  criteria_version int NOT NULL DEFAULT 1 CHECK (criteria_version > 0),
  due_local_date date,
  due_space_tz text,
  date_version int NOT NULL DEFAULT 1 CHECK (date_version > 0),
  assignment_version int NOT NULL DEFAULT 1 CHECK (assignment_version > 0),
  assigned_user_id text,
  goal_status text NOT NULL DEFAULT 'active' CHECK (goal_status IN ('active','achieved','paused','archived')),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, serial_no),
  UNIQUE (org, goal_no),
  UNIQUE (org, space_id, goal_id),
  FOREIGN KEY (org, space_id, owner_id, goal_id)
    REFERENCES torchling_governance.goals(org, space_id, owner_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (org, space_id, object_type, serial_no, goal_no, goal_id)
    REFERENCES torchling_governance.a_w5_serial_registry(org, space_id, object_type, serial_no, display_code, object_id) ON DELETE RESTRICT,
  CHECK (goal_no = 'G-' || lpad(serial_no::text, greatest(3, length(serial_no::text)), '0')),
  CHECK ((due_local_date IS NULL) = (due_space_tz IS NULL))
);
ALTER TABLE torchling_governance.a_w5_goal_extensions OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_goal_extensions ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_goal_extensions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_goal_extensions FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution, rakazo_w5_schedule, rakazo_w5_goal_complete, rakazo_w5_reminder_worker;
GRANT SELECT, INSERT, UPDATE (criteria_version, due_local_date, due_space_tz, date_version, assignment_version, assigned_user_id, goal_status, updated_at)
  ON torchling_governance.a_w5_goal_extensions TO rakazo_app;
GRANT SELECT (goal_id, org, space_id, owner_id, goal_no, due_local_date, due_space_tz, date_version, assignment_version, assigned_user_id, goal_status),
  UPDATE (due_local_date, due_space_tz, date_version, updated_at)
  ON torchling_governance.a_w5_goal_extensions TO rakazo_w5_schedule;
GRANT SELECT, UPDATE (goal_status, updated_at) ON torchling_governance.a_w5_goal_extensions TO rakazo_w5_goal_complete;
GRANT SELECT (goal_id, org, space_id, owner_id, due_local_date, due_space_tz, date_version, assignment_version, assigned_user_id, goal_status)
  ON torchling_governance.a_w5_goal_extensions TO rakazo_w5_reminder_worker;
DROP POLICY IF EXISTS w5_goal_ext_read ON torchling_governance.a_w5_goal_extensions;
CREATE POLICY w5_goal_ext_read ON torchling_governance.a_w5_goal_extensions FOR SELECT TO rakazo_app, rakazo_w5_goal_complete
  USING (
    a_w5_goal_extensions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_extensions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (
      a_w5_goal_extensions.owner_id = nullif(current_setting('app.user_id', true), '')
      OR EXISTS (
        SELECT 1 FROM torchling_governance.a_w5_object_grants og
        WHERE og.org = a_w5_goal_extensions.org AND og.space_id = a_w5_goal_extensions.space_id
          AND og.object_type = 'goal' AND og.object_id = a_w5_goal_extensions.goal_id
          AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
          AND og.permission IN ('goal_read','goal_evidence_submit','goal_evidence_verify','goal_complete')
          AND og.revoked_at IS NULL
      )
    )
  );
DROP POLICY IF EXISTS w5_goal_ext_sched_read ON torchling_governance.a_w5_goal_extensions;
CREATE POLICY w5_goal_ext_sched_read ON torchling_governance.a_w5_goal_extensions FOR SELECT TO rakazo_w5_schedule
  USING (
    a_w5_goal_extensions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_extensions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (
      a_w5_goal_extensions.owner_id = nullif(current_setting('app.user_id', true), '')
      OR EXISTS (
        SELECT 1 FROM torchling_governance.a_w5_object_grants og
        WHERE og.org = a_w5_goal_extensions.org AND og.space_id = a_w5_goal_extensions.space_id
          AND og.object_type = 'goal' AND og.object_id = a_w5_goal_extensions.goal_id
          AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
          AND og.permission IN ('goal_read','goal_schedule_write','goal_complete') AND og.revoked_at IS NULL
      )
    )
  );
DROP POLICY IF EXISTS w5_goal_ext_worker_read ON torchling_governance.a_w5_goal_extensions;
CREATE POLICY w5_goal_ext_worker_read ON torchling_governance.a_w5_goal_extensions FOR SELECT TO rakazo_w5_reminder_worker
  USING (
    a_w5_goal_extensions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_extensions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
  );
DROP POLICY IF EXISTS w5_goal_ext_complete_update ON torchling_governance.a_w5_goal_extensions;
CREATE POLICY w5_goal_ext_complete_update ON torchling_governance.a_w5_goal_extensions FOR UPDATE TO rakazo_w5_goal_complete
  USING (
    a_w5_goal_extensions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_extensions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (a_w5_goal_extensions.owner_id = nullif(current_setting('app.user_id', true), '')
      OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_object_grants og WHERE og.org = a_w5_goal_extensions.org AND og.space_id = a_w5_goal_extensions.space_id AND og.object_type = 'goal' AND og.object_id = a_w5_goal_extensions.goal_id AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '') AND og.permission = 'goal_complete' AND og.revoked_at IS NULL))
  )
  WITH CHECK (
    a_w5_goal_extensions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_extensions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_goal_extensions.goal_status = 'achieved'
  );
DROP POLICY IF EXISTS w5_goal_ext_insert ON torchling_governance.a_w5_goal_extensions;
CREATE POLICY w5_goal_ext_insert ON torchling_governance.a_w5_goal_extensions FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_goal_extensions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_extensions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_goal_extensions.owner_id = nullif(current_setting('app.user_id', true), '')
  );
DROP POLICY IF EXISTS w5_goal_ext_update ON torchling_governance.a_w5_goal_extensions;
CREATE POLICY w5_goal_ext_update ON torchling_governance.a_w5_goal_extensions FOR UPDATE TO rakazo_app
  USING (
    a_w5_goal_extensions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_extensions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_goal_extensions.owner_id = nullif(current_setting('app.user_id', true), '')
  )
  WITH CHECK (
    a_w5_goal_extensions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_extensions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
  );
DROP POLICY IF EXISTS w5_goal_ext_sched_update ON torchling_governance.a_w5_goal_extensions;
CREATE POLICY w5_goal_ext_sched_update ON torchling_governance.a_w5_goal_extensions FOR UPDATE TO rakazo_w5_schedule
  USING (
    a_w5_goal_extensions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_extensions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (
      a_w5_goal_extensions.owner_id = nullif(current_setting('app.user_id', true), '')
      OR EXISTS (
        SELECT 1 FROM torchling_governance.a_w5_object_grants og
        WHERE og.org = a_w5_goal_extensions.org AND og.space_id = a_w5_goal_extensions.space_id
          AND og.object_type = 'goal' AND og.object_id = a_w5_goal_extensions.goal_id
          AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
          AND og.permission = 'goal_schedule_write' AND og.revoked_at IS NULL
      )
    )
  )
  WITH CHECK (
    a_w5_goal_extensions.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_extensions.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
  );

-- Table 17: a_w5_goal_milestones (composite FK prevents cross-goal mismatch; schedule role restricted to date cols)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_goal_milestones (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  goal_id uuid NOT NULL,
  title text NOT NULL CHECK (length(regexp_replace(title, '[[:space:]\u3000]+', '', 'g')) BETWEEN 1 AND 160),
  planned_local_date date NOT NULL,
  space_tz text NOT NULL,
  checklist_json jsonb NOT NULL DEFAULT '[]',
  owner_user_id text,
  linked_work_ids uuid[] NOT NULL DEFAULT '{}',
  date_version int NOT NULL DEFAULT 1 CHECK (date_version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org, space_id, goal_id)
    REFERENCES torchling_governance.a_w5_goal_extensions(org, space_id, goal_id) ON DELETE RESTRICT
);
ALTER TABLE torchling_governance.a_w5_goal_milestones OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_goal_milestones ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_goal_milestones FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_goal_milestones FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution, rakazo_w5_schedule;
GRANT SELECT, INSERT, UPDATE (title, planned_local_date, space_tz, checklist_json, owner_user_id, linked_work_ids, date_version, updated_at)
  ON torchling_governance.a_w5_goal_milestones TO rakazo_app;
GRANT SELECT (id, org, space_id, goal_id, title, planned_local_date, space_tz, date_version),
  UPDATE (planned_local_date, space_tz, date_version, updated_at)
  ON torchling_governance.a_w5_goal_milestones TO rakazo_w5_schedule;
DROP POLICY IF EXISTS w5_ms_read ON torchling_governance.a_w5_goal_milestones;
CREATE POLICY w5_ms_read ON torchling_governance.a_w5_goal_milestones FOR SELECT TO rakazo_app, rakazo_w5_schedule
  USING (
    a_w5_goal_milestones.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_milestones.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_goal_extensions ge
      WHERE ge.org = a_w5_goal_milestones.org AND ge.space_id = a_w5_goal_milestones.space_id
        AND ge.goal_id = a_w5_goal_milestones.goal_id
    )
  );
DROP POLICY IF EXISTS w5_ms_insert ON torchling_governance.a_w5_goal_milestones;
CREATE POLICY w5_ms_insert ON torchling_governance.a_w5_goal_milestones FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_goal_milestones.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_milestones.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_goal_extensions ge
      WHERE ge.org = a_w5_goal_milestones.org AND ge.space_id = a_w5_goal_milestones.space_id
        AND ge.goal_id = a_w5_goal_milestones.goal_id
        AND ge.owner_id = nullif(current_setting('app.user_id', true), '')
    )
  );
DROP POLICY IF EXISTS w5_ms_update ON torchling_governance.a_w5_goal_milestones;
CREATE POLICY w5_ms_update ON torchling_governance.a_w5_goal_milestones FOR UPDATE TO rakazo_app
  USING (
    a_w5_goal_milestones.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_milestones.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_goal_extensions ge
      WHERE ge.org = a_w5_goal_milestones.org AND ge.space_id = a_w5_goal_milestones.space_id
        AND ge.goal_id = a_w5_goal_milestones.goal_id
        AND ge.owner_id = nullif(current_setting('app.user_id', true), '')
    )
  )
  WITH CHECK (
    a_w5_goal_milestones.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_milestones.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
  );
DROP POLICY IF EXISTS w5_ms_sched_update ON torchling_governance.a_w5_goal_milestones;
CREATE POLICY w5_ms_sched_update ON torchling_governance.a_w5_goal_milestones FOR UPDATE TO rakazo_w5_schedule
  USING (
    a_w5_goal_milestones.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_milestones.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_object_grants og
      WHERE og.org = a_w5_goal_milestones.org AND og.space_id = a_w5_goal_milestones.space_id
        AND og.object_type = 'goal' AND og.object_id = a_w5_goal_milestones.goal_id
        AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
        AND og.permission = 'goal_schedule_write' AND og.revoked_at IS NULL
    )
  )
  WITH CHECK (
    a_w5_goal_milestones.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_milestones.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
  );

-- Table 18: a_w5_goal_criteria (every criterion in active version is required; append-only)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_goal_criteria (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  goal_id uuid NOT NULL,
  criteria_version int NOT NULL CHECK (criteria_version > 0),
  criterion_key text NOT NULL CHECK (criterion_key ~ '^[a-z0-9][a-z0-9_-]{1,63}$'),
  title text NOT NULL CHECK (length(regexp_replace(title, '[[:space:]\u3000]+', '', 'g')) BETWEEN 1 AND 200),
  evidence_requirement text NOT NULL CHECK (length(regexp_replace(evidence_requirement, '[[:space:]\u3000]+', '', 'g')) >= 1),
  required_work_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, space_id, goal_id, criteria_version, criterion_key),
  UNIQUE (org, space_id, goal_id, criteria_version, id),
  FOREIGN KEY (org, space_id, goal_id)
    REFERENCES torchling_governance.a_w5_goal_extensions(org, space_id, goal_id) ON DELETE RESTRICT
);
ALTER TABLE torchling_governance.a_w5_goal_criteria OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_goal_criteria ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_goal_criteria FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_goal_criteria FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT ON torchling_governance.a_w5_goal_criteria TO rakazo_app;
DROP POLICY IF EXISTS w5_crit_read ON torchling_governance.a_w5_goal_criteria;
CREATE POLICY w5_crit_read ON torchling_governance.a_w5_goal_criteria FOR SELECT TO rakazo_app
  USING (
    a_w5_goal_criteria.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_criteria.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_goal_extensions ge
      WHERE ge.org = a_w5_goal_criteria.org AND ge.space_id = a_w5_goal_criteria.space_id
        AND ge.goal_id = a_w5_goal_criteria.goal_id
    )
  );
DROP POLICY IF EXISTS w5_crit_insert ON torchling_governance.a_w5_goal_criteria;
CREATE POLICY w5_crit_insert ON torchling_governance.a_w5_goal_criteria FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_goal_criteria.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_criteria.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_goal_extensions ge
      WHERE ge.org = a_w5_goal_criteria.org AND ge.space_id = a_w5_goal_criteria.space_id
        AND ge.goal_id = a_w5_goal_criteria.goal_id
        AND ge.owner_id = nullif(current_setting('app.user_id', true), '')
    )
  );

REVOKE CREATE ON SCHEMA torchling_governance FROM tl_stage_a_migrator;
COMMIT;
