BEGIN;
SET LOCAL lock_timeout = '4s';
GRANT CREATE ON SCHEMA torchling_governance TO tl_stage_a_migrator;

-- Table 23: a_w5_work_schedules (minimal schedule projection; rakazo_w5_schedule has 0 work_orders & 0 title write)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_work_schedules (
  work_id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  creator_id text NOT NULL,
  reviewer_id text NOT NULL,
  task_no text NOT NULL CHECK (task_no ~ '^T-[0-9]{3,}$'),
  display_title text NOT NULL CHECK (length(display_title) BETWEEN 1 AND 200),
  due_local_date date,
  due_space_tz text,
  planned_local_date date,
  exec_start_utc timestamptz,
  exec_end_utc timestamptz,
  exec_tz text,
  date_version int NOT NULL DEFAULT 1 CHECK (date_version > 0),
  assignment_version int NOT NULL DEFAULT 1 CHECK (assignment_version > 0),
  assigned_user_id text,
  work_status text NOT NULL DEFAULT 'open' CHECK (work_status IN ('open','pending_review','returned','approved')),
  risk_flags jsonb NOT NULL DEFAULT '[]',
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org, space_id, work_id) REFERENCES torchling_governance.work_orders(org, space_id, id) ON DELETE RESTRICT,
  CHECK ((due_local_date IS NULL) = (due_space_tz IS NULL)),
  CHECK ((exec_start_utc IS NULL) = (exec_end_utc IS NULL) AND (exec_start_utc IS NULL) = (exec_tz IS NULL)),
  CHECK (exec_start_utc IS NULL OR exec_end_utc > exec_start_utc)
);
ALTER TABLE torchling_governance.a_w5_work_schedules OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_work_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_work_schedules FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_work_schedules FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution, rakazo_w5_schedule, rakazo_w5_reminder_worker;
GRANT SELECT, INSERT, UPDATE (reviewer_id, display_title, due_local_date, due_space_tz, planned_local_date, exec_start_utc, exec_end_utc, exec_tz, date_version, assignment_version, assigned_user_id, work_status, risk_flags, updated_at)
  ON torchling_governance.a_w5_work_schedules TO rakazo_app;
GRANT SELECT, UPDATE (due_local_date, due_space_tz, planned_local_date, exec_start_utc, exec_end_utc, exec_tz, date_version, risk_flags, updated_at)
  ON torchling_governance.a_w5_work_schedules TO rakazo_w5_schedule;
GRANT SELECT (work_id, org, space_id, creator_id, due_local_date, due_space_tz, exec_start_utc, date_version, assignment_version, assigned_user_id, work_status)
  ON torchling_governance.a_w5_work_schedules TO rakazo_w5_reminder_worker;
DROP POLICY IF EXISTS w5_sched_read ON torchling_governance.a_w5_work_schedules;
CREATE POLICY w5_sched_read ON torchling_governance.a_w5_work_schedules FOR SELECT TO rakazo_app, rakazo_w5_schedule
  USING (a_w5_work_schedules.org = nullif(current_setting('app.org_id', true), '') AND a_w5_work_schedules.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND (a_w5_work_schedules.creator_id = nullif(current_setting('app.user_id', true), '') OR a_w5_work_schedules.reviewer_id = nullif(current_setting('app.user_id', true), '')
      OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_object_grants og WHERE og.org = a_w5_work_schedules.org AND og.space_id = a_w5_work_schedules.space_id AND og.object_type = 'task' AND og.object_id = a_w5_work_schedules.work_id AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '') AND og.permission IN ('work_read','work_supplement','work_schedule_read','work_schedule_write') AND og.revoked_at IS NULL)));
DROP POLICY IF EXISTS w5_sched_worker_read ON torchling_governance.a_w5_work_schedules;
CREATE POLICY w5_sched_worker_read ON torchling_governance.a_w5_work_schedules FOR SELECT TO rakazo_w5_reminder_worker
  USING (a_w5_work_schedules.org = nullif(current_setting('app.org_id', true), '') AND a_w5_work_schedules.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off');
DROP POLICY IF EXISTS w5_sched_insert ON torchling_governance.a_w5_work_schedules;
CREATE POLICY w5_sched_insert ON torchling_governance.a_w5_work_schedules FOR INSERT TO rakazo_app
  WITH CHECK (a_w5_work_schedules.org = nullif(current_setting('app.org_id', true), '') AND a_w5_work_schedules.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_work_schedules.creator_id = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (SELECT 1 FROM torchling_governance.work_orders wo WHERE wo.org = a_w5_work_schedules.org AND wo.space_id = a_w5_work_schedules.space_id AND wo.id = a_w5_work_schedules.work_id AND wo.creator_id = a_w5_work_schedules.creator_id AND wo.reviewer_id = a_w5_work_schedules.reviewer_id));
DROP POLICY IF EXISTS w5_sched_update ON torchling_governance.a_w5_work_schedules;
CREATE POLICY w5_sched_update ON torchling_governance.a_w5_work_schedules FOR UPDATE TO rakazo_app
  USING (a_w5_work_schedules.org = nullif(current_setting('app.org_id', true), '') AND a_w5_work_schedules.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_work_schedules.creator_id = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK (a_w5_work_schedules.org = nullif(current_setting('app.org_id', true), '') AND a_w5_work_schedules.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (SELECT 1 FROM torchling_governance.work_orders wo WHERE wo.org = a_w5_work_schedules.org AND wo.space_id = a_w5_work_schedules.space_id AND wo.id = a_w5_work_schedules.work_id AND wo.creator_id = a_w5_work_schedules.creator_id AND wo.reviewer_id = a_w5_work_schedules.reviewer_id));
DROP POLICY IF EXISTS w5_sched_role_update ON torchling_governance.a_w5_work_schedules;
CREATE POLICY w5_sched_role_update ON torchling_governance.a_w5_work_schedules FOR UPDATE TO rakazo_w5_schedule
  USING (a_w5_work_schedules.org = nullif(current_setting('app.org_id', true), '') AND a_w5_work_schedules.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND (a_w5_work_schedules.creator_id = nullif(current_setting('app.user_id', true), '')
      OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_object_grants og WHERE og.org = a_w5_work_schedules.org AND og.space_id = a_w5_work_schedules.space_id AND og.object_type = 'task' AND og.object_id = a_w5_work_schedules.work_id AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '') AND og.permission = 'work_schedule_write' AND og.revoked_at IS NULL)))
  WITH CHECK (a_w5_work_schedules.org = nullif(current_setting('app.org_id', true), '') AND a_w5_work_schedules.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off');

-- Table 24: a_w5_reschedule_commits (zero-write signed preview; real auth check & auditor read for 5B recovery)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_reschedule_commits (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  batch_request_id uuid NOT NULL,
  item_seq int NOT NULL CHECK (item_seq > 0),
  replan_plan_id uuid,
  replan_plan_version int CHECK (replan_plan_version IS NULL OR replan_plan_version > 0),
  replan_step_no int CHECK (replan_step_no IS NULL OR replan_step_no > 0),
  preview_token_digest text NOT NULL CHECK (preview_token_digest ~ '^[0-9a-f]{64}$'),
  preview_expires_at timestamptz NOT NULL,
  object_type text NOT NULL CHECK (object_type IN ('task','goal','milestone')),
  object_id uuid NOT NULL,
  field_kind text NOT NULL CHECK (field_kind IN ('due_date','exec_block','milestone_date','goal_due')),
  choice text NOT NULL CHECK (choice IN ('move_no_risk','move_with_risk','goal_due_confirmed')),
  before_json jsonb NOT NULL,
  after_json jsonb NOT NULL,
  impact_digest text NOT NULL CHECK (impact_digest ~ '^[0-9a-f]{64}$'),
  actor_id text NOT NULL,
  committed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, space_id, actor_id, batch_request_id, item_seq),
  FOREIGN KEY (space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE RESTRICT,
  CHECK ((replan_plan_id IS NULL) = (replan_plan_version IS NULL) AND (replan_plan_id IS NULL) = (replan_step_no IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS a_w5_resched_replan_receipt_once
  ON torchling_governance.a_w5_reschedule_commits (org, replan_plan_id, replan_plan_version, replan_step_no, space_id)
  WHERE replan_plan_id IS NOT NULL;
ALTER TABLE torchling_governance.a_w5_reschedule_commits OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_reschedule_commits ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_reschedule_commits FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_reschedule_commits FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution, rakazo_w5_schedule, rakazo_w5_replan_coordinator;
GRANT SELECT, INSERT ON torchling_governance.a_w5_reschedule_commits TO rakazo_app, rakazo_w5_schedule;
DROP POLICY IF EXISTS w5_resched_read ON torchling_governance.a_w5_reschedule_commits;
CREATE POLICY w5_resched_read ON torchling_governance.a_w5_reschedule_commits FOR SELECT TO rakazo_app, rakazo_w5_schedule
  USING (a_w5_reschedule_commits.org = nullif(current_setting('app.org_id', true), '') AND a_w5_reschedule_commits.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_reschedule_commits.actor_id = nullif(current_setting('app.user_id', true), ''));
-- rakazo_w5_replan_coordinator SELECT grant & plan-scoped policy w5_resched_coord_read installed in SQL 9 after a_w5_replan_coord_grants exists
DROP POLICY IF EXISTS w5_resched_insert ON torchling_governance.a_w5_reschedule_commits;
CREATE POLICY w5_resched_insert ON torchling_governance.a_w5_reschedule_commits FOR INSERT TO rakazo_app, rakazo_w5_schedule
  WITH CHECK (a_w5_reschedule_commits.org = nullif(current_setting('app.org_id', true), '') AND a_w5_reschedule_commits.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_reschedule_commits.actor_id = nullif(current_setting('app.user_id', true), '')
    AND (
      (a_w5_reschedule_commits.object_type = 'task' AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_work_schedules ws WHERE ws.org = a_w5_reschedule_commits.org AND ws.space_id = a_w5_reschedule_commits.space_id AND ws.work_id = a_w5_reschedule_commits.object_id AND (ws.creator_id = a_w5_reschedule_commits.actor_id OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_object_grants og WHERE og.org = ws.org AND og.space_id = ws.space_id AND og.object_type = 'task' AND og.object_id = ws.work_id AND og.grantee_user_id = a_w5_reschedule_commits.actor_id AND og.permission = 'work_schedule_write' AND og.revoked_at IS NULL))))
      OR (a_w5_reschedule_commits.object_type = 'goal' AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_goal_extensions ge WHERE ge.org = a_w5_reschedule_commits.org AND ge.space_id = a_w5_reschedule_commits.space_id AND ge.goal_id = a_w5_reschedule_commits.object_id AND (ge.owner_id = a_w5_reschedule_commits.actor_id OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_object_grants og WHERE og.org = ge.org AND og.space_id = ge.space_id AND og.object_type = 'goal' AND og.object_id = ge.goal_id AND og.grantee_user_id = a_w5_reschedule_commits.actor_id AND og.permission = 'goal_schedule_write' AND og.revoked_at IS NULL))))
      OR (a_w5_reschedule_commits.object_type = 'milestone' AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_goal_milestones gm JOIN torchling_governance.a_w5_goal_extensions ge ON ge.org = gm.org AND ge.space_id = gm.space_id AND ge.goal_id = gm.goal_id WHERE gm.org = a_w5_reschedule_commits.org AND gm.space_id = a_w5_reschedule_commits.space_id AND gm.id = a_w5_reschedule_commits.object_id AND (ge.owner_id = a_w5_reschedule_commits.actor_id OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_object_grants og WHERE og.org = ge.org AND og.space_id = ge.space_id AND og.object_type = 'goal' AND og.object_id = ge.goal_id AND og.grantee_user_id = a_w5_reschedule_commits.actor_id AND og.permission = 'goal_schedule_write' AND og.revoked_at IS NULL))))
    ));

-- Table 25: a_w5_reminder_schedules (truth-source owner/date_version bound; irreversible sent; worker-exclusive dispatch)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_reminder_schedules (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  owner_user_id text NOT NULL,
  object_type text NOT NULL CHECK (object_type IN ('task','goal')),
  object_id uuid NOT NULL,
  date_kind text NOT NULL CHECK (date_kind IN ('task_due','goal_due','exec_block')),
  date_version int NOT NULL CHECK (date_version > 0),
  assignment_version int NOT NULL CHECK (assignment_version > 0),
  recipient_user_id text,
  fire_at_utc timestamptz NOT NULL,
  space_tz text NOT NULL,
  state text NOT NULL CHECK (state IN ('scheduled','sending','sent','invalidated','reconciling','blocked_no_recipient')),
  receipt_id uuid,
  invalidation_reason text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE RESTRICT,
  CHECK (recipient_user_id IS NOT NULL OR state IN ('blocked_no_recipient','invalidated')),
  CHECK (state <> 'blocked_no_recipient' OR recipient_user_id IS NULL),
  CHECK (state <> 'sent' OR receipt_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS a_w5_rem_active_user
  ON torchling_governance.a_w5_reminder_schedules (org, object_type, object_id, date_kind, date_version, assignment_version, recipient_user_id, fire_at_utc)
  WHERE state IN ('scheduled','sending','reconciling') AND recipient_user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS a_w5_rem_active_blocked
  ON torchling_governance.a_w5_reminder_schedules (org, object_type, object_id, date_kind, date_version, assignment_version)
  WHERE state = 'blocked_no_recipient';
CREATE UNIQUE INDEX IF NOT EXISTS a_w5_rem_one_in_flight
  ON torchling_governance.a_w5_reminder_schedules (org, object_type, object_id, date_kind, date_version, recipient_user_id, fire_at_utc)
  WHERE state IN ('sending','reconciling') AND recipient_user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS a_w5_rem_sent_once
  ON torchling_governance.a_w5_reminder_schedules (org, object_type, object_id, date_kind, date_version, recipient_user_id, fire_at_utc)
  WHERE state = 'sent';
ALTER TABLE torchling_governance.a_w5_reminder_schedules OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_reminder_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_reminder_schedules FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_reminder_schedules FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution, rakazo_w5_schedule, rakazo_w5_goal_complete, rakazo_w5_reminder_worker, rakazo_w5_reminder_rebinder;
GRANT SELECT, INSERT, UPDATE (state, invalidation_reason, updated_at) ON torchling_governance.a_w5_reminder_schedules TO rakazo_app, rakazo_w5_schedule;
GRANT SELECT, UPDATE (state, invalidation_reason, updated_at) ON torchling_governance.a_w5_reminder_schedules TO rakazo_w5_goal_complete;
GRANT SELECT, INSERT, UPDATE (state, receipt_id, invalidation_reason, updated_at) ON torchling_governance.a_w5_reminder_schedules TO rakazo_w5_reminder_worker;
GRANT SELECT (id, org, space_id, object_type, object_id, date_kind, date_version, recipient_user_id, fire_at_utc, state) ON torchling_governance.a_w5_reminder_schedules TO rakazo_w5_reminder_rebinder;
DROP POLICY IF EXISTS w5_rem_read ON torchling_governance.a_w5_reminder_schedules;
CREATE POLICY w5_rem_read ON torchling_governance.a_w5_reminder_schedules FOR SELECT TO rakazo_app, rakazo_w5_schedule, rakazo_w5_goal_complete
  USING (a_w5_reminder_schedules.org = nullif(current_setting('app.org_id', true), '') AND a_w5_reminder_schedules.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND (a_w5_reminder_schedules.recipient_user_id = nullif(current_setting('app.user_id', true), '') OR a_w5_reminder_schedules.owner_user_id = nullif(current_setting('app.user_id', true), '')
      OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_object_grants og WHERE og.org = a_w5_reminder_schedules.org AND og.space_id = a_w5_reminder_schedules.space_id AND og.object_type = a_w5_reminder_schedules.object_type AND og.object_id = a_w5_reminder_schedules.object_id AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '') AND og.permission IN ('work_schedule_write','goal_schedule_write','goal_complete') AND og.revoked_at IS NULL)));
DROP POLICY IF EXISTS w5_rem_insert ON torchling_governance.a_w5_reminder_schedules;
CREATE POLICY w5_rem_insert ON torchling_governance.a_w5_reminder_schedules FOR INSERT TO rakazo_app, rakazo_w5_schedule
  WITH CHECK (a_w5_reminder_schedules.org = nullif(current_setting('app.org_id', true), '') AND a_w5_reminder_schedules.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_reminder_schedules.state IN ('scheduled','blocked_no_recipient') AND a_w5_reminder_schedules.receipt_id IS NULL
    AND (
      (a_w5_reminder_schedules.object_type = 'task' AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_work_schedules ws WHERE ws.org = a_w5_reminder_schedules.org AND ws.space_id = a_w5_reminder_schedules.space_id AND ws.work_id = a_w5_reminder_schedules.object_id AND ws.creator_id = a_w5_reminder_schedules.owner_user_id AND ws.date_version = a_w5_reminder_schedules.date_version AND ws.assignment_version = a_w5_reminder_schedules.assignment_version AND ws.work_status <> 'approved' AND a_w5_reminder_schedules.recipient_user_id IS NOT DISTINCT FROM ws.assigned_user_id))
      OR (a_w5_reminder_schedules.object_type = 'goal' AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_goal_extensions ge WHERE ge.org = a_w5_reminder_schedules.org AND ge.space_id = a_w5_reminder_schedules.space_id AND ge.goal_id = a_w5_reminder_schedules.object_id AND ge.owner_id = a_w5_reminder_schedules.owner_user_id AND ge.date_version = a_w5_reminder_schedules.date_version AND ge.assignment_version = a_w5_reminder_schedules.assignment_version AND ge.goal_status = 'active' AND a_w5_reminder_schedules.recipient_user_id IS NOT DISTINCT FROM ge.assigned_user_id))
    )
    AND (a_w5_reminder_schedules.owner_user_id = nullif(current_setting('app.user_id', true), '')
      OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_object_grants og WHERE og.org = a_w5_reminder_schedules.org AND og.space_id = a_w5_reminder_schedules.space_id AND og.object_type = a_w5_reminder_schedules.object_type AND og.object_id = a_w5_reminder_schedules.object_id AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '') AND og.permission IN ('work_schedule_write','goal_schedule_write') AND og.revoked_at IS NULL)));
DROP POLICY IF EXISTS w5_rem_update ON torchling_governance.a_w5_reminder_schedules;
CREATE POLICY w5_rem_update ON torchling_governance.a_w5_reminder_schedules FOR UPDATE TO rakazo_app, rakazo_w5_schedule, rakazo_w5_goal_complete
  USING (a_w5_reminder_schedules.org = nullif(current_setting('app.org_id', true), '') AND a_w5_reminder_schedules.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_reminder_schedules.state IN ('scheduled','blocked_no_recipient')
    AND (a_w5_reminder_schedules.owner_user_id = nullif(current_setting('app.user_id', true), '')
      OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_object_grants og WHERE og.org = a_w5_reminder_schedules.org AND og.space_id = a_w5_reminder_schedules.space_id AND og.object_type = a_w5_reminder_schedules.object_type AND og.object_id = a_w5_reminder_schedules.object_id AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '') AND og.permission IN ('work_schedule_write','goal_schedule_write','goal_complete') AND og.revoked_at IS NULL)))
  WITH CHECK (a_w5_reminder_schedules.org = nullif(current_setting('app.org_id', true), '') AND a_w5_reminder_schedules.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off' AND a_w5_reminder_schedules.state = 'invalidated');
DROP POLICY IF EXISTS w5_rem_worker_read ON torchling_governance.a_w5_reminder_schedules;
CREATE POLICY w5_rem_worker_read ON torchling_governance.a_w5_reminder_schedules FOR SELECT TO rakazo_w5_reminder_worker, rakazo_w5_reminder_rebinder
  USING (a_w5_reminder_schedules.org = nullif(current_setting('app.org_id', true), '') AND a_w5_reminder_schedules.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off');
DROP POLICY IF EXISTS w5_rem_worker_insert ON torchling_governance.a_w5_reminder_schedules;
CREATE POLICY w5_rem_worker_insert ON torchling_governance.a_w5_reminder_schedules FOR INSERT TO rakazo_w5_reminder_worker
  WITH CHECK (a_w5_reminder_schedules.org = nullif(current_setting('app.org_id', true), '') AND a_w5_reminder_schedules.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off' AND a_w5_reminder_schedules.state IN ('scheduled','blocked_no_recipient') AND a_w5_reminder_schedules.receipt_id IS NULL
    AND (
      (a_w5_reminder_schedules.object_type = 'task' AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_work_schedules ws WHERE ws.org = a_w5_reminder_schedules.org AND ws.space_id = a_w5_reminder_schedules.space_id AND ws.work_id = a_w5_reminder_schedules.object_id AND ws.creator_id = a_w5_reminder_schedules.owner_user_id AND ws.date_version = a_w5_reminder_schedules.date_version AND ws.assignment_version = a_w5_reminder_schedules.assignment_version AND ws.work_status <> 'approved' AND a_w5_reminder_schedules.recipient_user_id IS NOT DISTINCT FROM ws.assigned_user_id))
      OR (a_w5_reminder_schedules.object_type = 'goal' AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_goal_extensions ge WHERE ge.org = a_w5_reminder_schedules.org AND ge.space_id = a_w5_reminder_schedules.space_id AND ge.goal_id = a_w5_reminder_schedules.object_id AND ge.owner_id = a_w5_reminder_schedules.owner_user_id AND ge.date_version = a_w5_reminder_schedules.date_version AND ge.assignment_version = a_w5_reminder_schedules.assignment_version AND ge.goal_status = 'active' AND a_w5_reminder_schedules.recipient_user_id IS NOT DISTINCT FROM ge.assigned_user_id))
    ));
DROP POLICY IF EXISTS w5_rem_worker_update ON torchling_governance.a_w5_reminder_schedules;
CREATE POLICY w5_rem_worker_update ON torchling_governance.a_w5_reminder_schedules FOR UPDATE TO rakazo_w5_reminder_worker
  USING (a_w5_reminder_schedules.org = nullif(current_setting('app.org_id', true), '') AND a_w5_reminder_schedules.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off' AND a_w5_reminder_schedules.state <> 'sent')
  WITH CHECK (a_w5_reminder_schedules.org = nullif(current_setting('app.org_id', true), '') AND a_w5_reminder_schedules.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off');

-- Table 26: a_w5_reminder_dispatch_intents (immutable business key; rebind allowed ONLY from aborted_revoked on exact same slot)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_reminder_dispatch_intents (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  object_type text NOT NULL CHECK (object_type IN ('task','goal')),
  object_id uuid NOT NULL,
  date_kind text NOT NULL CHECK (date_kind IN ('task_due','goal_due','exec_block')),
  date_version int NOT NULL CHECK (date_version > 0),
  fire_at_utc timestamptz NOT NULL,
  origin_schedule_id uuid NOT NULL REFERENCES torchling_governance.a_w5_reminder_schedules(id) ON DELETE RESTRICT,
  current_schedule_id uuid NOT NULL REFERENCES torchling_governance.a_w5_reminder_schedules(id) ON DELETE RESTRICT,
  business_dedup_key text NOT NULL,
  recipient_user_id text NOT NULL,
  channel_idempotency_key text NOT NULL UNIQUE,
  last_auth_checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  delivery_commit_state text NOT NULL CHECK (delivery_commit_state IN ('prepared','dispatched_unknown','confirmed_sent','aborted_revoked')),
  channel_receipt_id text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, business_dedup_key),
  UNIQUE (org, object_type, object_id, date_kind, date_version, recipient_user_id, fire_at_utc),
  CHECK (delivery_commit_state <> 'confirmed_sent' OR channel_receipt_id IS NOT NULL)
);
ALTER TABLE torchling_governance.a_w5_reminder_dispatch_intents OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_reminder_dispatch_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_reminder_dispatch_intents FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_reminder_dispatch_intents FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution, rakazo_w5_reminder_worker, rakazo_w5_reminder_rebinder;
GRANT SELECT ON torchling_governance.a_w5_reminder_dispatch_intents TO rakazo_app;
GRANT SELECT, INSERT, UPDATE (last_auth_checked_at, delivery_commit_state, channel_receipt_id, updated_at)
  ON torchling_governance.a_w5_reminder_dispatch_intents TO rakazo_w5_reminder_worker;
GRANT SELECT, UPDATE (current_schedule_id, last_auth_checked_at, delivery_commit_state, updated_at)
  ON torchling_governance.a_w5_reminder_dispatch_intents TO rakazo_w5_reminder_rebinder;
DROP POLICY IF EXISTS w5_rem_int_read ON torchling_governance.a_w5_reminder_dispatch_intents;
CREATE POLICY w5_rem_int_read ON torchling_governance.a_w5_reminder_dispatch_intents FOR SELECT TO rakazo_app, rakazo_w5_reminder_worker, rakazo_w5_reminder_rebinder
  USING (a_w5_reminder_dispatch_intents.org = nullif(current_setting('app.org_id', true), '') AND a_w5_reminder_dispatch_intents.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_reminder_schedules rs WHERE rs.org = a_w5_reminder_dispatch_intents.org AND rs.space_id = a_w5_reminder_dispatch_intents.space_id AND rs.id = a_w5_reminder_dispatch_intents.current_schedule_id));
DROP POLICY IF EXISTS w5_rem_int_insert ON torchling_governance.a_w5_reminder_dispatch_intents;
CREATE POLICY w5_rem_int_insert ON torchling_governance.a_w5_reminder_dispatch_intents FOR INSERT TO rakazo_w5_reminder_worker
  WITH CHECK (a_w5_reminder_dispatch_intents.org = nullif(current_setting('app.org_id', true), '') AND a_w5_reminder_dispatch_intents.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_reminder_dispatch_intents.origin_schedule_id = a_w5_reminder_dispatch_intents.current_schedule_id AND a_w5_reminder_dispatch_intents.delivery_commit_state = 'prepared'
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_reminder_schedules rs WHERE rs.org = a_w5_reminder_dispatch_intents.org AND rs.space_id = a_w5_reminder_dispatch_intents.space_id AND rs.id = a_w5_reminder_dispatch_intents.current_schedule_id AND rs.object_type = a_w5_reminder_dispatch_intents.object_type AND rs.object_id = a_w5_reminder_dispatch_intents.object_id AND rs.date_kind = a_w5_reminder_dispatch_intents.date_kind AND rs.date_version = a_w5_reminder_dispatch_intents.date_version AND rs.recipient_user_id = a_w5_reminder_dispatch_intents.recipient_user_id AND rs.fire_at_utc = a_w5_reminder_dispatch_intents.fire_at_utc AND rs.state IN ('scheduled','sending','reconciling')));
DROP POLICY IF EXISTS w5_rem_int_rebind ON torchling_governance.a_w5_reminder_dispatch_intents;
CREATE POLICY w5_rem_int_rebind ON torchling_governance.a_w5_reminder_dispatch_intents FOR UPDATE TO rakazo_w5_reminder_rebinder
  USING (a_w5_reminder_dispatch_intents.org = nullif(current_setting('app.org_id', true), '') AND a_w5_reminder_dispatch_intents.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off' AND a_w5_reminder_dispatch_intents.delivery_commit_state = 'aborted_revoked')
  WITH CHECK (a_w5_reminder_dispatch_intents.org = nullif(current_setting('app.org_id', true), '') AND a_w5_reminder_dispatch_intents.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off' AND a_w5_reminder_dispatch_intents.delivery_commit_state = 'prepared'
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_reminder_schedules rs WHERE rs.org = a_w5_reminder_dispatch_intents.org AND rs.space_id = a_w5_reminder_dispatch_intents.space_id AND rs.id = a_w5_reminder_dispatch_intents.current_schedule_id AND rs.object_type = a_w5_reminder_dispatch_intents.object_type AND rs.object_id = a_w5_reminder_dispatch_intents.object_id AND rs.date_kind = a_w5_reminder_dispatch_intents.date_kind AND rs.date_version = a_w5_reminder_dispatch_intents.date_version AND rs.recipient_user_id = a_w5_reminder_dispatch_intents.recipient_user_id AND rs.fire_at_utc = a_w5_reminder_dispatch_intents.fire_at_utc AND rs.state = 'scheduled'));
DROP POLICY IF EXISTS w5_rem_int_advance ON torchling_governance.a_w5_reminder_dispatch_intents;
CREATE POLICY w5_rem_int_advance ON torchling_governance.a_w5_reminder_dispatch_intents FOR UPDATE TO rakazo_w5_reminder_worker
  USING (a_w5_reminder_dispatch_intents.org = nullif(current_setting('app.org_id', true), '') AND a_w5_reminder_dispatch_intents.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off' AND a_w5_reminder_dispatch_intents.delivery_commit_state IN ('prepared','dispatched_unknown'))
  WITH CHECK (a_w5_reminder_dispatch_intents.org = nullif(current_setting('app.org_id', true), '') AND a_w5_reminder_dispatch_intents.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_reminder_schedules rs WHERE rs.org = a_w5_reminder_dispatch_intents.org AND rs.space_id = a_w5_reminder_dispatch_intents.space_id AND rs.id = a_w5_reminder_dispatch_intents.current_schedule_id AND rs.object_type = a_w5_reminder_dispatch_intents.object_type AND rs.object_id = a_w5_reminder_dispatch_intents.object_id AND rs.date_kind = a_w5_reminder_dispatch_intents.date_kind AND rs.date_version = a_w5_reminder_dispatch_intents.date_version AND rs.recipient_user_id = a_w5_reminder_dispatch_intents.recipient_user_id AND rs.fire_at_utc = a_w5_reminder_dispatch_intents.fire_at_utc
      AND ((a_w5_reminder_dispatch_intents.delivery_commit_state IN ('prepared','dispatched_unknown') AND rs.state IN ('sending','reconciling'))
        OR (a_w5_reminder_dispatch_intents.delivery_commit_state = 'confirmed_sent' AND rs.state = 'sent' AND rs.receipt_id IS NOT NULL)
        OR (a_w5_reminder_dispatch_intents.delivery_commit_state = 'aborted_revoked' AND rs.state = 'invalidated'))));

REVOKE CREATE ON SCHEMA torchling_governance FROM tl_stage_a_migrator;
COMMIT;
