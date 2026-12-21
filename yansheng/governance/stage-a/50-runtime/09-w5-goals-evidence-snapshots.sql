BEGIN;
SET LOCAL lock_timeout = '4s';
GRANT CREATE ON SCHEMA torchling_governance TO tl_stage_a_migrator;

-- Table 19: a_w5_goal_evidence (strictly append-only; Bot bound to active delegation/attempt & DB-trusted delivery/CWF artifact)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_goal_evidence (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  goal_id uuid NOT NULL,
  criteria_version int NOT NULL CHECK (criteria_version > 0),
  criterion_id uuid NOT NULL,
  evidence_version int NOT NULL CHECK (evidence_version > 0),
  source_work_id uuid,
  source_dispatch_id text,
  source_attempt_id uuid,
  source_delivery_id uuid,
  source_cwf_delivery_id uuid,
  artifact_ref text NOT NULL,
  artifact_version text NOT NULL,
  content_digest text NOT NULL CHECK (content_digest ~ '^[0-9a-f]{64}$'),
  submitter_kind text NOT NULL CHECK (submitter_kind IN ('human','bot')),
  submitter_id text NOT NULL,
  delegated_by_user_id text,
  submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, space_id, goal_id, criteria_version, criterion_id, evidence_version),
  UNIQUE (org, space_id, goal_id, criteria_version, criterion_id, id, evidence_version),
  FOREIGN KEY (org, space_id, goal_id, criteria_version, criterion_id)
    REFERENCES torchling_governance.a_w5_goal_criteria(org, space_id, goal_id, criteria_version, id) ON DELETE RESTRICT,
  CHECK ((submitter_kind = 'bot') = (delegated_by_user_id IS NOT NULL)),
  CHECK (submitter_kind <> 'bot' OR (source_work_id IS NOT NULL AND source_dispatch_id IS NOT NULL AND source_attempt_id IS NOT NULL AND ((source_delivery_id IS NOT NULL) <> (source_cwf_delivery_id IS NOT NULL))))
);
ALTER TABLE torchling_governance.a_w5_goal_evidence OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_goal_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_goal_evidence FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_goal_evidence FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT ON torchling_governance.a_w5_goal_evidence TO rakazo_app;
DROP POLICY IF EXISTS w5_ev_read ON torchling_governance.a_w5_goal_evidence;
CREATE POLICY w5_ev_read ON torchling_governance.a_w5_goal_evidence FOR SELECT TO rakazo_app
  USING (
    a_w5_goal_evidence.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_evidence.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_goal_extensions ge
      WHERE ge.org = a_w5_goal_evidence.org AND ge.space_id = a_w5_goal_evidence.space_id
        AND ge.goal_id = a_w5_goal_evidence.goal_id
    )
  );
DROP POLICY IF EXISTS w5_ev_insert ON torchling_governance.a_w5_goal_evidence;
CREATE POLICY w5_ev_insert ON torchling_governance.a_w5_goal_evidence FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_goal_evidence.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_evidence.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (
      (a_w5_goal_evidence.submitter_kind = 'human'
        AND nullif(current_setting('app.exec_bot_id', true), '') IS NULL
        AND a_w5_goal_evidence.submitter_id = nullif(current_setting('app.user_id', true), ''))
      OR (a_w5_goal_evidence.submitter_kind = 'bot'
        AND a_w5_goal_evidence.submitter_id = nullif(current_setting('app.exec_bot_id', true), '')
        AND a_w5_goal_evidence.delegated_by_user_id = nullif(current_setting('app.user_id', true), '')
        AND EXISTS (
          SELECT 1 FROM torchling_governance.a_work_delegations wd
          JOIN torchling_governance.a_work_delegation_attempts da
            ON da.delegation_id = wd.id AND da.id = a_w5_goal_evidence.source_attempt_id AND da.attempt_no = wd.active_attempt_no
          WHERE wd.org = a_w5_goal_evidence.org AND wd.space_id = a_w5_goal_evidence.space_id
            AND wd.work_id = a_w5_goal_evidence.source_work_id AND wd.dispatch_id = a_w5_goal_evidence.source_dispatch_id
            AND wd.actor_id = a_w5_goal_evidence.delegated_by_user_id AND wd.member_bot_id = a_w5_goal_evidence.submitter_id
            AND wd.state IN ('accepted','running','returned') AND da.state IN ('accepted','running','returned')
        )
        AND (
          (a_w5_goal_evidence.source_delivery_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM torchling_governance.work_deliveries dv
            WHERE dv.org = a_w5_goal_evidence.org AND dv.space_id = a_w5_goal_evidence.space_id
              AND dv.work_id = a_w5_goal_evidence.source_work_id AND dv.id = a_w5_goal_evidence.source_delivery_id
              AND dv.version = a_w5_goal_evidence.artifact_version AND dv.manifest_hash = a_w5_goal_evidence.content_digest
              AND length(btrim(a_w5_goal_evidence.artifact_ref)) > 0
              AND ((dv.artifact_id IS NOT NULL AND a_w5_goal_evidence.artifact_ref = dv.artifact_id)
                OR (dv.artifact_id IS NULL AND a_w5_goal_evidence.artifact_ref = 'delivery:' || dv.id::text))
          ))
          OR (a_w5_goal_evidence.source_cwf_delivery_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM torchling_governance.a_cross_org_run_deliveries dd
            JOIN torchling_governance.a_cross_org_run_delivery_payloads dp ON dp.org = dd.org AND dp.delivery_id = dd.id
            WHERE dd.org = a_w5_goal_evidence.org AND dd.target_space_id = a_w5_goal_evidence.space_id
              AND dd.id = a_w5_goal_evidence.source_cwf_delivery_id
              AND dd.delivery_state = 'delivered' AND dd.approval_state IN ('not_required','approved')
              AND dp.artifact_version::text = a_w5_goal_evidence.artifact_version AND dp.artifact_hash = a_w5_goal_evidence.content_digest
              AND (dp.delivered_payload_json ? 'artifactRef') AND (dp.delivered_payload_json ->> 'artifactRef') = a_w5_goal_evidence.artifact_ref
          ))
        ))
    )
    AND (
      EXISTS (
        SELECT 1 FROM torchling_governance.a_w5_goal_extensions ge
        WHERE ge.org = a_w5_goal_evidence.org AND ge.space_id = a_w5_goal_evidence.space_id
          AND ge.goal_id = a_w5_goal_evidence.goal_id AND ge.owner_id = nullif(current_setting('app.user_id', true), '')
      )
      OR EXISTS (
        SELECT 1 FROM torchling_governance.a_w5_object_grants og
        WHERE og.org = a_w5_goal_evidence.org AND og.space_id = a_w5_goal_evidence.space_id
          AND og.object_type = 'goal' AND og.object_id = a_w5_goal_evidence.goal_id
          AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
          AND og.permission = 'goal_evidence_submit' AND og.revoked_at IS NULL
      )
    )
  );

-- Table 20: a_w5_goal_evidence_withdrawals (immutable withdrawal fact, zero UPDATE on evidence)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_goal_evidence_withdrawals (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  goal_id uuid NOT NULL,
  criteria_version int NOT NULL,
  criterion_id uuid NOT NULL,
  evidence_id uuid NOT NULL,
  evidence_version int NOT NULL,
  withdrawn_by text NOT NULL,
  reason text NOT NULL,
  withdrawn_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, evidence_id),
  FOREIGN KEY (org, space_id, goal_id, criteria_version, criterion_id, evidence_id, evidence_version)
    REFERENCES torchling_governance.a_w5_goal_evidence(org, space_id, goal_id, criteria_version, criterion_id, id, evidence_version) ON DELETE RESTRICT
);
ALTER TABLE torchling_governance.a_w5_goal_evidence_withdrawals OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_goal_evidence_withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_goal_evidence_withdrawals FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_goal_evidence_withdrawals FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT ON torchling_governance.a_w5_goal_evidence_withdrawals TO rakazo_app;
DROP POLICY IF EXISTS w5_ev_wd_read ON torchling_governance.a_w5_goal_evidence_withdrawals;
CREATE POLICY w5_ev_wd_read ON torchling_governance.a_w5_goal_evidence_withdrawals FOR SELECT TO rakazo_app
  USING (
    a_w5_goal_evidence_withdrawals.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_evidence_withdrawals.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_goal_extensions ge
      WHERE ge.org = a_w5_goal_evidence_withdrawals.org AND ge.space_id = a_w5_goal_evidence_withdrawals.space_id
        AND ge.goal_id = a_w5_goal_evidence_withdrawals.goal_id
    )
  );
DROP POLICY IF EXISTS w5_ev_wd_insert ON torchling_governance.a_w5_goal_evidence_withdrawals;
CREATE POLICY w5_ev_wd_insert ON torchling_governance.a_w5_goal_evidence_withdrawals FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_goal_evidence_withdrawals.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_evidence_withdrawals.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_goal_evidence_withdrawals.withdrawn_by = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_goal_evidence ev
      WHERE ev.org = a_w5_goal_evidence_withdrawals.org AND ev.space_id = a_w5_goal_evidence_withdrawals.space_id
        AND ev.id = a_w5_goal_evidence_withdrawals.evidence_id
        AND (ev.submitter_id = a_w5_goal_evidence_withdrawals.withdrawn_by
          OR ev.delegated_by_user_id = a_w5_goal_evidence_withdrawals.withdrawn_by)
    )
  );

-- Table 21: a_w5_goal_verifications (only authorized active human verifies; Bot actor blocked)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_goal_verifications (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  goal_id uuid NOT NULL,
  criteria_version int NOT NULL,
  criterion_id uuid NOT NULL,
  evidence_id uuid NOT NULL,
  evidence_version int NOT NULL,
  decision_version int NOT NULL CHECK (decision_version > 0),
  decision text NOT NULL CHECK (decision IN ('passed','rejected')),
  reason text NOT NULL CHECK (length(regexp_replace(reason, '[[:space:]\u3000]+', '', 'g')) >= 1),
  verified_by text NOT NULL,
  actor_is_bot boolean NOT NULL DEFAULT false CHECK (actor_is_bot IS FALSE),
  request_id uuid NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, evidence_id, decision_version),
  UNIQUE (org, goal_id, request_id),
  FOREIGN KEY (org, space_id, goal_id, criteria_version, criterion_id, evidence_id, evidence_version)
    REFERENCES torchling_governance.a_w5_goal_evidence(org, space_id, goal_id, criteria_version, criterion_id, id, evidence_version) ON DELETE RESTRICT
);
ALTER TABLE torchling_governance.a_w5_goal_verifications OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_goal_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_goal_verifications FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_goal_verifications FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT ON torchling_governance.a_w5_goal_verifications TO rakazo_app;
DROP POLICY IF EXISTS w5_ver_read ON torchling_governance.a_w5_goal_verifications;
CREATE POLICY w5_ver_read ON torchling_governance.a_w5_goal_verifications FOR SELECT TO rakazo_app
  USING (
    a_w5_goal_verifications.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_verifications.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_goal_extensions ge
      WHERE ge.org = a_w5_goal_verifications.org AND ge.space_id = a_w5_goal_verifications.space_id
        AND ge.goal_id = a_w5_goal_verifications.goal_id
    )
  );
DROP POLICY IF EXISTS w5_ver_insert ON torchling_governance.a_w5_goal_verifications;
CREATE POLICY w5_ver_insert ON torchling_governance.a_w5_goal_verifications FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_goal_verifications.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_verifications.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND nullif(current_setting('app.exec_bot_id', true), '') IS NULL
    AND a_w5_goal_verifications.verified_by = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (
      SELECT 1 FROM public.member m JOIN public."user" u ON u.id = m."userId"
      WHERE m."organizationId" = a_w5_goal_verifications.org AND m."userId" = a_w5_goal_verifications.verified_by
        AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')
    )
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_object_grants og
      WHERE og.org = a_w5_goal_verifications.org AND og.space_id = a_w5_goal_verifications.space_id
        AND og.object_type = 'goal' AND og.object_id = a_w5_goal_verifications.goal_id
        AND og.grantee_user_id = a_w5_goal_verifications.verified_by
        AND og.permission = 'goal_evidence_verify' AND og.revoked_at IS NULL
    )
  );

-- Table 22: a_w5_goal_completion_snapshots (immutable once-only completion manifest)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_goal_completion_snapshots (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  goal_id uuid NOT NULL,
  goal_revision int NOT NULL CHECK (goal_revision > 0),
  criteria_version int NOT NULL CHECK (criteria_version > 0),
  verified_manifest_json jsonb NOT NULL,
  manifest_digest text NOT NULL CHECK (manifest_digest ~ '^[0-9a-f]{64}$'),
  completed_by text NOT NULL,
  actor_is_bot boolean NOT NULL DEFAULT false CHECK (actor_is_bot IS FALSE),
  request_id uuid NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, goal_id),
  UNIQUE (org, goal_id, request_id),
  FOREIGN KEY (org, space_id, goal_id)
    REFERENCES torchling_governance.a_w5_goal_extensions(org, space_id, goal_id) ON DELETE RESTRICT
);
ALTER TABLE torchling_governance.a_w5_goal_completion_snapshots OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_goal_completion_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_goal_completion_snapshots FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_goal_completion_snapshots FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution, rakazo_w5_goal_complete;
GRANT SELECT ON torchling_governance.a_w5_goal_completion_snapshots TO rakazo_app;
GRANT SELECT, INSERT ON torchling_governance.a_w5_goal_completion_snapshots TO rakazo_w5_goal_complete;
DROP POLICY IF EXISTS w5_snap_read ON torchling_governance.a_w5_goal_completion_snapshots;
CREATE POLICY w5_snap_read ON torchling_governance.a_w5_goal_completion_snapshots FOR SELECT TO rakazo_app, rakazo_w5_goal_complete
  USING (
    a_w5_goal_completion_snapshots.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_completion_snapshots.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_goal_extensions ge
      WHERE ge.org = a_w5_goal_completion_snapshots.org AND ge.space_id = a_w5_goal_completion_snapshots.space_id
        AND ge.goal_id = a_w5_goal_completion_snapshots.goal_id
    )
  );
DROP POLICY IF EXISTS w5_snap_insert ON torchling_governance.a_w5_goal_completion_snapshots;
CREATE POLICY w5_snap_insert ON torchling_governance.a_w5_goal_completion_snapshots FOR INSERT TO rakazo_w5_goal_complete
  WITH CHECK (
    a_w5_goal_completion_snapshots.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_goal_completion_snapshots.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND nullif(current_setting('app.exec_bot_id', true), '') IS NULL
    AND a_w5_goal_completion_snapshots.completed_by = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (
      SELECT 1 FROM public.member m JOIN public."user" u ON u.id = m."userId"
      WHERE m."organizationId" = a_w5_goal_completion_snapshots.org AND m."userId" = a_w5_goal_completion_snapshots.completed_by
        AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')
    )
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_object_grants og
      WHERE og.org = a_w5_goal_completion_snapshots.org AND og.space_id = a_w5_goal_completion_snapshots.space_id
        AND og.object_type = 'goal' AND og.object_id = a_w5_goal_completion_snapshots.goal_id
        AND og.grantee_user_id = a_w5_goal_completion_snapshots.completed_by
        AND og.permission = 'goal_complete' AND og.revoked_at IS NULL
    )
  );

-- PG15 expands the INSERT policy even for a task grant. A SELECT on goals
-- here would recursively re-enter object_grants through w5_goals_read.
-- Prove the exact owner by FK instead (task grants have a null goal key).
ALTER TABLE torchling_governance.a_w5_object_grants
  ADD COLUMN IF NOT EXISTS owner_goal_id uuid GENERATED ALWAYS AS
    (CASE WHEN object_type = 'goal' THEN object_id END) STORED;
ALTER TABLE torchling_governance.a_w5_object_grants DROP CONSTRAINT IF EXISTS w5_grant_goal_owner;
ALTER TABLE torchling_governance.a_w5_object_grants ADD CONSTRAINT w5_grant_goal_owner
  FOREIGN KEY (org, space_id, granted_by, owner_goal_id)
  REFERENCES torchling_governance.goals(org, space_id, owner_id, id) ON DELETE RESTRICT;
ALTER POLICY w5_grant_insert ON torchling_governance.a_w5_object_grants
 WITH CHECK (org = nullif(current_setting('app.org_id',true),'')
   AND space_id = nullif(current_setting('app.space_id',true),'')
   AND current_setting('app.rls_bypass',true) = 'off'
   AND granted_by = nullif(current_setting('app.user_id',true),'') AND revoked_at IS NULL
   AND ((object_type = 'task' AND EXISTS (SELECT 1 FROM torchling_governance.work_orders wo
     WHERE wo.org=a_w5_object_grants.org AND wo.space_id=a_w5_object_grants.space_id
       AND wo.id=a_w5_object_grants.object_id AND wo.creator_id=a_w5_object_grants.granted_by))
    OR (object_type = 'goal' AND EXISTS (SELECT 1 FROM torchling_governance.visible_workspaces(
       a_w5_object_grants.org,a_w5_object_grants.granted_by) v
       WHERE v.id=a_w5_object_grants.space_id AND v.kind IN ('private','ai-organization','project')))));

-- Replace legacy goals RLS: isolate schedule/manage/complete roles and block snapshot bypass or term edits on complete
REVOKE ALL ON torchling_governance.goals FROM rakazo_w5_schedule, rakazo_w5_goal_complete;
GRANT SELECT, UPDATE (status, revision, updated_at, achieved_at) ON torchling_governance.goals TO rakazo_w5_goal_complete;
DROP POLICY IF EXISTS own_visible_goals ON torchling_governance.goals;
DROP POLICY IF EXISTS w5_goals_read ON torchling_governance.goals;
CREATE POLICY w5_goals_read ON torchling_governance.goals FOR SELECT TO rakazo_app, rakazo_w5_goal_complete
  USING (
    goals.org = nullif(current_setting('app.org_id', true), '')
    AND goals.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (
      (goals.owner_id = nullif(current_setting('app.user_id', true), '')
        AND EXISTS (
          SELECT 1 FROM torchling_governance.visible_workspaces(goals.org, goals.owner_id) v
          WHERE v.id = goals.space_id AND v.kind IN ('private','ai-organization','project')
        ))
      OR EXISTS (
        SELECT 1 FROM torchling_governance.a_w5_object_grants og
        WHERE og.org = goals.org AND og.space_id = goals.space_id
          AND og.object_type = 'goal' AND og.object_id = goals.id
          AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
          AND og.permission IN ('goal_read','goal_evidence_submit','goal_evidence_verify','goal_complete')
          AND og.revoked_at IS NULL
      )
    )
  );
DROP POLICY IF EXISTS w5_goals_insert ON torchling_governance.goals;
CREATE POLICY w5_goals_insert ON torchling_governance.goals FOR INSERT TO rakazo_app
  WITH CHECK (
    goals.org = nullif(current_setting('app.org_id', true), '')
    AND goals.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND goals.owner_id = nullif(current_setting('app.user_id', true), '')
    AND goals.status = 'active' AND goals.achieved_at IS NULL
    AND EXISTS (
      SELECT 1 FROM torchling_governance.visible_workspaces(goals.org, goals.owner_id) v
      WHERE v.id = goals.space_id AND v.kind IN ('private','ai-organization','project')
    )
  );
DROP POLICY IF EXISTS w5_goals_update_manage ON torchling_governance.goals;
CREATE POLICY w5_goals_update_manage ON torchling_governance.goals FOR UPDATE TO rakazo_app
  USING (
    goals.org = nullif(current_setting('app.org_id', true), '')
    AND goals.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND goals.owner_id = nullif(current_setting('app.user_id', true), '')
    AND goals.status IN ('active','paused')
    AND EXISTS (
      SELECT 1 FROM torchling_governance.visible_workspaces(goals.org, goals.owner_id) v
      WHERE v.id = goals.space_id AND v.kind IN ('private','ai-organization','project')
    )
  )
  WITH CHECK (
    goals.org = nullif(current_setting('app.org_id', true), '')
    AND goals.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND goals.owner_id = nullif(current_setting('app.user_id', true), '')
    AND goals.status IN ('active','paused') AND goals.achieved_at IS NULL
  );
DROP POLICY IF EXISTS w5_goals_update_complete ON torchling_governance.goals;
CREATE POLICY w5_goals_update_complete ON torchling_governance.goals FOR UPDATE TO rakazo_w5_goal_complete
  USING (
    goals.org = nullif(current_setting('app.org_id', true), '')
    AND goals.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND nullif(current_setting('app.exec_bot_id', true), '') IS NULL
    AND goals.status = 'active'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_object_grants og
      WHERE og.org = goals.org AND og.space_id = goals.space_id
        AND og.object_type = 'goal' AND og.object_id = goals.id
        AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
        AND og.permission = 'goal_complete' AND og.revoked_at IS NULL
    )
  )
  WITH CHECK (
    goals.org = nullif(current_setting('app.org_id', true), '')
    AND goals.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND nullif(current_setting('app.exec_bot_id', true), '') IS NULL
    AND goals.status = 'achieved' AND goals.achieved_at IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_goal_completion_snapshots snap
      WHERE snap.org = goals.org AND snap.space_id = goals.space_id
        AND snap.goal_id = goals.id AND snap.goal_revision = goals.revision
        AND snap.completed_by = nullif(current_setting('app.user_id', true), '')
    )
  );

REVOKE CREATE ON SCHEMA torchling_governance FROM tl_stage_a_migrator;
COMMIT;
