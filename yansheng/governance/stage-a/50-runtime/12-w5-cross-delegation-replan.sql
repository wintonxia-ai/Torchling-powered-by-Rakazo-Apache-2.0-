BEGIN;
SET LOCAL lock_timeout = '4s';
GRANT CREATE ON SCHEMA torchling_governance TO tl_stage_a_migrator;

-- Table 31: a_w5_cross_space_delegations (aligned with CWF V1.4 L594 deliveries & payloads; A/B mutually isolated)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_cross_space_delegations (
  id uuid PRIMARY KEY,
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  endpoint_side text NOT NULL CHECK (endpoint_side IN ('source','target')),
  local_space_id text NOT NULL,
  local_work_id uuid NOT NULL,
  local_task_no text NOT NULL CHECK (local_task_no ~ '^T-[0-9]{3,}$'),
  source_space_id text NOT NULL,
  target_space_id text NOT NULL CHECK (source_space_id <> target_space_id),
  handoff_key text NOT NULL,
  cross_workflow_id uuid NOT NULL,
  workflow_auth_version int NOT NULL CHECK (workflow_auth_version > 0),
  graph_digest text NOT NULL CHECK (graph_digest ~ '^[0-9a-f]{64}$'),
  cross_edge_id text NOT NULL,
  cross_run_id uuid NOT NULL,
  cross_delivery_id uuid NOT NULL,
  approved_artifact_id text NOT NULL,
  approved_artifact_version text NOT NULL,
  approved_artifact_digest text NOT NULL CHECK (approved_artifact_digest ~ '^[0-9a-f]{64}$'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, cross_delivery_id, endpoint_side),
  UNIQUE (org, source_space_id, target_space_id, handoff_key, endpoint_side),
  FOREIGN KEY (local_space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE RESTRICT,
  FOREIGN KEY (org, local_space_id, local_work_id) REFERENCES torchling_governance.work_orders(org, space_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (org, cross_delivery_id) REFERENCES torchling_governance.a_cross_org_run_deliveries(org, id) ON DELETE RESTRICT,
  CHECK ((endpoint_side = 'source' AND local_space_id = source_space_id) OR (endpoint_side = 'target' AND local_space_id = target_space_id))
);
ALTER TABLE torchling_governance.a_w5_cross_space_delegations OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_cross_space_delegations ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_cross_space_delegations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_cross_space_delegations FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT ON torchling_governance.a_w5_cross_space_delegations TO rakazo_app;
DROP POLICY IF EXISTS w5_xdel_read ON torchling_governance.a_w5_cross_space_delegations;
CREATE POLICY w5_xdel_read ON torchling_governance.a_w5_cross_space_delegations FOR SELECT TO rakazo_app
  USING (
    a_w5_cross_space_delegations.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_cross_space_delegations.local_space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (
      EXISTS (
        SELECT 1 FROM torchling_governance.work_orders wo
        WHERE wo.org = a_w5_cross_space_delegations.org AND wo.space_id = a_w5_cross_space_delegations.local_space_id
          AND wo.id = a_w5_cross_space_delegations.local_work_id
          AND (wo.creator_id = nullif(current_setting('app.user_id', true), '')
            OR wo.reviewer_id = nullif(current_setting('app.user_id', true), ''))
      )
      OR EXISTS (
        SELECT 1 FROM torchling_governance.a_w5_object_grants og
        WHERE og.org = a_w5_cross_space_delegations.org AND og.space_id = a_w5_cross_space_delegations.local_space_id
          AND og.object_type = 'task' AND og.object_id = a_w5_cross_space_delegations.local_work_id
          AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
          AND og.permission IN ('work_read','work_supplement') AND og.revoked_at IS NULL
      )
    )
  );
DROP POLICY IF EXISTS w5_xdel_insert ON torchling_governance.a_w5_cross_space_delegations;
CREATE POLICY w5_xdel_insert ON torchling_governance.a_w5_cross_space_delegations FOR INSERT TO rakazo_app
  WITH CHECK (a_w5_cross_space_delegations.org = nullif(current_setting('app.org_id', true), '') AND a_w5_cross_space_delegations.local_space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_cross_space_delegations.created_by = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_work_extensions we WHERE we.org = a_w5_cross_space_delegations.org AND we.space_id = a_w5_cross_space_delegations.local_space_id AND we.work_id = a_w5_cross_space_delegations.local_work_id AND we.task_no = a_w5_cross_space_delegations.local_task_no)
    AND EXISTS (SELECT 1 FROM torchling_governance.a_cross_org_run_deliveries d JOIN torchling_governance.a_cross_org_run_delivery_payloads dp ON dp.org = d.org AND dp.delivery_id = d.id
      WHERE d.org = a_w5_cross_space_delegations.org AND d.id = a_w5_cross_space_delegations.cross_delivery_id AND d.workflow_id = a_w5_cross_space_delegations.cross_workflow_id AND d.run_id = a_w5_cross_space_delegations.cross_run_id
        AND d.edge_id = a_w5_cross_space_delegations.cross_edge_id AND d.workflow_auth_version = a_w5_cross_space_delegations.workflow_auth_version AND d.graph_digest = a_w5_cross_space_delegations.graph_digest
        AND d.source_space_id = a_w5_cross_space_delegations.source_space_id AND d.target_space_id = a_w5_cross_space_delegations.target_space_id AND d.delivery_state = 'delivered' AND d.approval_state IN ('not_required','approved')
        AND dp.delivered_payload_json ? 'artifactRef' AND (dp.delivered_payload_json ->> 'artifactRef') = a_w5_cross_space_delegations.approved_artifact_id
        AND dp.artifact_version::text = a_w5_cross_space_delegations.approved_artifact_version AND dp.artifact_hash = a_w5_cross_space_delegations.approved_artifact_digest));

-- Table 32: a_w5_replan_plans (freezes exact per-space objects; deduplicated spaces; terminal immutable)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_replan_plans (
  id uuid PRIMARY KEY,
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  plan_version int NOT NULL DEFAULT 1 CHECK (plan_version > 0),
  plan_digest text NOT NULL CHECK (plan_digest ~ '^[0-9a-f]{64}$'),
  involved_space_ids text[] NOT NULL CHECK (cardinality(involved_space_ids) >= 2),
  required_confirm_spaces text[] NOT NULL CHECK (cardinality(required_confirm_spaces) >= 2),
  required_targets_json jsonb NOT NULL CHECK (jsonb_typeof(required_targets_json) = 'array' AND jsonb_array_length(required_targets_json) >= 2),
  dependencies_json jsonb NOT NULL,
  state text NOT NULL CHECK (state IN ('awaiting_confirmations','ready','running','partially_committed_pending_recovery','committed','compensated','cancelled')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, id, plan_version, plan_digest),
  CHECK (involved_space_ids = required_confirm_spaces)
);
ALTER TABLE torchling_governance.a_w5_replan_plans OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_replan_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_replan_plans FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_replan_plans FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution, rakazo_w5_replan_coordinator;
GRANT SELECT, INSERT, UPDATE (state, updated_at) ON torchling_governance.a_w5_replan_plans TO rakazo_app;
GRANT SELECT, UPDATE (state, updated_at) ON torchling_governance.a_w5_replan_plans TO rakazo_w5_replan_coordinator;
DROP POLICY IF EXISTS w5_replan_read ON torchling_governance.a_w5_replan_plans;
CREATE POLICY w5_replan_read ON torchling_governance.a_w5_replan_plans FOR SELECT TO rakazo_app
  USING (a_w5_replan_plans.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND (a_w5_replan_plans.created_by = nullif(current_setting('app.user_id', true), '')
      OR (nullif(current_setting('app.space_id', true), '') = ANY(a_w5_replan_plans.required_confirm_spaces)
        AND EXISTS (SELECT 1 FROM public.space_members sm JOIN public.member m ON m."organizationId" = sm."organizationId" AND m."userId" = sm."userId" JOIN public."user" u ON u.id = sm."userId"
          WHERE sm."organizationId" = a_w5_replan_plans.org AND sm."spaceId" = nullif(current_setting('app.space_id', true), '') AND sm."userId" = nullif(current_setting('app.user_id', true), '') AND u."deactivatedAt" IS NULL))));
DROP POLICY IF EXISTS w5_replan_insert ON torchling_governance.a_w5_replan_plans;
CREATE POLICY w5_replan_insert ON torchling_governance.a_w5_replan_plans FOR INSERT TO rakazo_app
  WITH CHECK (a_w5_replan_plans.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_replan_plans.created_by = nullif(current_setting('app.user_id', true), '') AND a_w5_replan_plans.state = 'awaiting_confirmations');
DROP POLICY IF EXISTS w5_replan_update ON torchling_governance.a_w5_replan_plans;
CREATE POLICY w5_replan_update ON torchling_governance.a_w5_replan_plans FOR UPDATE TO rakazo_app
  USING (a_w5_replan_plans.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_replan_plans.created_by = nullif(current_setting('app.user_id', true), '') AND a_w5_replan_plans.state NOT IN ('committed','compensated','cancelled'))
  WITH CHECK (a_w5_replan_plans.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off');

-- Table 32a: a_w5_replan_coord_grants (root plan+version authorization lease; 0 downstream refs; strictly acyclic DAG)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_replan_coord_grants (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  plan_id uuid NOT NULL,
  plan_version int NOT NULL CHECK (plan_version > 0),
  plan_digest text NOT NULL CHECK (plan_digest ~ '^[0-9a-f]{64}$'),
  grantee_user_id text NOT NULL,
  granted_by text NOT NULL,
  revoked_at timestamptz,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, plan_id, plan_version, grantee_user_id),
  FOREIGN KEY (org, plan_id, plan_version, plan_digest)
    REFERENCES torchling_governance.a_w5_replan_plans(org, id, plan_version, plan_digest) ON DELETE RESTRICT
);
ALTER TABLE torchling_governance.a_w5_replan_coord_grants OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_replan_coord_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_replan_coord_grants FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_replan_coord_grants FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution, rakazo_w5_replan_coordinator;
GRANT SELECT, INSERT, UPDATE (revoked_at) ON torchling_governance.a_w5_replan_coord_grants TO rakazo_app;
GRANT SELECT ON torchling_governance.a_w5_replan_coord_grants TO rakazo_w5_replan_coordinator;
DROP POLICY IF EXISTS w5_rcg_read ON torchling_governance.a_w5_replan_coord_grants;
CREATE POLICY w5_rcg_read ON torchling_governance.a_w5_replan_coord_grants FOR SELECT TO rakazo_app
  USING (a_w5_replan_coord_grants.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND (a_w5_replan_coord_grants.granted_by = nullif(current_setting('app.user_id', true), '') OR a_w5_replan_coord_grants.grantee_user_id = nullif(current_setting('app.user_id', true), '')));
DROP POLICY IF EXISTS w5_rcg_coord_read ON torchling_governance.a_w5_replan_coord_grants;
CREATE POLICY w5_rcg_coord_read ON torchling_governance.a_w5_replan_coord_grants FOR SELECT TO rakazo_w5_replan_coordinator
  USING (a_w5_replan_coord_grants.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_replan_coord_grants.grantee_user_id = nullif(current_setting('app.user_id', true), '')
    AND a_w5_replan_coord_grants.plan_id::text = nullif(current_setting('app.replan_plan_id', true), '')
    AND a_w5_replan_coord_grants.plan_version::text = nullif(current_setting('app.replan_plan_version', true), '')
    AND a_w5_replan_coord_grants.revoked_at IS NULL AND a_w5_replan_coord_grants.expires_at > clock_timestamp());
DROP POLICY IF EXISTS w5_rcg_insert ON torchling_governance.a_w5_replan_coord_grants;
CREATE POLICY w5_rcg_insert ON torchling_governance.a_w5_replan_coord_grants FOR INSERT TO rakazo_app
  WITH CHECK (a_w5_replan_coord_grants.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_replan_coord_grants.granted_by = nullif(current_setting('app.user_id', true), '') AND a_w5_replan_coord_grants.revoked_at IS NULL
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_replan_plans rp WHERE rp.org = a_w5_replan_coord_grants.org AND rp.id = a_w5_replan_coord_grants.plan_id AND rp.plan_version = a_w5_replan_coord_grants.plan_version AND rp.plan_digest = a_w5_replan_coord_grants.plan_digest AND rp.created_by = a_w5_replan_coord_grants.granted_by));
DROP POLICY IF EXISTS w5_rcg_revoke ON torchling_governance.a_w5_replan_coord_grants;
CREATE POLICY w5_rcg_revoke ON torchling_governance.a_w5_replan_coord_grants FOR UPDATE TO rakazo_app
  USING (a_w5_replan_coord_grants.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_replan_coord_grants.granted_by = nullif(current_setting('app.user_id', true), '') AND a_w5_replan_coord_grants.revoked_at IS NULL)
  WITH CHECK (a_w5_replan_coord_grants.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off' AND a_w5_replan_coord_grants.revoked_at IS NOT NULL);

-- Install strictly plan+version-scoped coordinator policies on plans & SQL 7 reschedule_commits (0 RLS cycle)
DROP POLICY IF EXISTS w5_replan_coord_read ON torchling_governance.a_w5_replan_plans;
CREATE POLICY w5_replan_coord_read ON torchling_governance.a_w5_replan_plans FOR SELECT TO rakazo_w5_replan_coordinator
  USING (a_w5_replan_plans.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_replan_plans.id::text = nullif(current_setting('app.replan_plan_id', true), '') AND a_w5_replan_plans.plan_version::text = nullif(current_setting('app.replan_plan_version', true), '')
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_replan_coord_grants cg WHERE cg.org = a_w5_replan_plans.org AND cg.plan_id = a_w5_replan_plans.id AND cg.plan_version = a_w5_replan_plans.plan_version AND cg.plan_digest = a_w5_replan_plans.plan_digest AND cg.grantee_user_id = nullif(current_setting('app.user_id', true), '') AND cg.revoked_at IS NULL AND cg.expires_at > clock_timestamp()));
DROP POLICY IF EXISTS w5_replan_coord_update ON torchling_governance.a_w5_replan_plans;
CREATE POLICY w5_replan_coord_update ON torchling_governance.a_w5_replan_plans FOR UPDATE TO rakazo_w5_replan_coordinator
  USING (a_w5_replan_plans.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_replan_plans.id::text = nullif(current_setting('app.replan_plan_id', true), '') AND a_w5_replan_plans.plan_version::text = nullif(current_setting('app.replan_plan_version', true), '')
    AND a_w5_replan_plans.state NOT IN ('committed','compensated','cancelled')
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_replan_coord_grants cg WHERE cg.org = a_w5_replan_plans.org AND cg.plan_id = a_w5_replan_plans.id AND cg.plan_version = a_w5_replan_plans.plan_version AND cg.plan_digest = a_w5_replan_plans.plan_digest AND cg.grantee_user_id = nullif(current_setting('app.user_id', true), '') AND cg.revoked_at IS NULL AND cg.expires_at > clock_timestamp()))
  WITH CHECK (a_w5_replan_plans.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off');
GRANT SELECT (id, org, space_id, replan_plan_id, replan_plan_version, replan_step_no, object_type, object_id, before_json, after_json, committed_at)
  ON torchling_governance.a_w5_reschedule_commits TO rakazo_w5_replan_coordinator;
DROP POLICY IF EXISTS w5_resched_coord_read ON torchling_governance.a_w5_reschedule_commits;
CREATE POLICY w5_resched_coord_read ON torchling_governance.a_w5_reschedule_commits FOR SELECT TO rakazo_w5_replan_coordinator
  USING (a_w5_reschedule_commits.org = nullif(current_setting('app.org_id', true), '') AND a_w5_reschedule_commits.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_reschedule_commits.replan_plan_id IS NOT NULL
    AND a_w5_reschedule_commits.replan_plan_id::text = nullif(current_setting('app.replan_plan_id', true), '') AND a_w5_reschedule_commits.replan_plan_version::text = nullif(current_setting('app.replan_plan_version', true), '')
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_replan_coord_grants cg WHERE cg.org = a_w5_reschedule_commits.org AND cg.plan_id = a_w5_reschedule_commits.replan_plan_id AND cg.plan_version = a_w5_reschedule_commits.replan_plan_version AND cg.grantee_user_id = nullif(current_setting('app.user_id', true), '') AND cg.revoked_at IS NULL AND cg.expires_at > clock_timestamp()));

-- Table 33: a_w5_replan_confirmations (exact per-object schedule-write authority; zero admin/space-wide wildcard)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_replan_confirmations (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  plan_id uuid NOT NULL,
  plan_version int NOT NULL CHECK (plan_version > 0),
  plan_digest text NOT NULL CHECK (plan_digest ~ '^[0-9a-f]{64}$'),
  space_id text NOT NULL,
  confirmed_object_type text NOT NULL CHECK (confirmed_object_type IN ('task','goal','milestone')),
  confirmed_object_id uuid NOT NULL,
  milestone_goal_id uuid,
  confirmer_user_id text NOT NULL,
  authority_version int NOT NULL CHECK (authority_version > 0),
  request_id uuid NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, plan_id, plan_version, plan_digest, space_id, confirmed_object_type, confirmed_object_id),
  UNIQUE (org, plan_id, request_id),
  FOREIGN KEY (org, plan_id, plan_version, plan_digest)
    REFERENCES torchling_governance.a_w5_replan_plans(org, id, plan_version, plan_digest) ON DELETE RESTRICT,
  FOREIGN KEY (space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE RESTRICT,
  CHECK ((confirmed_object_type = 'milestone') = (milestone_goal_id IS NOT NULL))
);
ALTER TABLE torchling_governance.a_w5_replan_confirmations OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_replan_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_replan_confirmations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_replan_confirmations FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution, rakazo_w5_replan_coordinator;
GRANT SELECT, INSERT ON torchling_governance.a_w5_replan_confirmations TO rakazo_app;
GRANT SELECT ON torchling_governance.a_w5_replan_confirmations TO rakazo_w5_replan_coordinator;
DROP POLICY IF EXISTS w5_rconf_read ON torchling_governance.a_w5_replan_confirmations;
CREATE POLICY w5_rconf_read ON torchling_governance.a_w5_replan_confirmations FOR SELECT TO rakazo_app
  USING (a_w5_replan_confirmations.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND (a_w5_replan_confirmations.space_id = nullif(current_setting('app.space_id', true), '')
      OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_replan_plans rp WHERE rp.org = a_w5_replan_confirmations.org AND rp.id = a_w5_replan_confirmations.plan_id AND rp.created_by = nullif(current_setting('app.user_id', true), ''))));
DROP POLICY IF EXISTS w5_rconf_coord_read ON torchling_governance.a_w5_replan_confirmations;
CREATE POLICY w5_rconf_coord_read ON torchling_governance.a_w5_replan_confirmations FOR SELECT TO rakazo_w5_replan_coordinator
  USING (a_w5_replan_confirmations.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_replan_confirmations.plan_id::text = nullif(current_setting('app.replan_plan_id', true), '') AND a_w5_replan_confirmations.plan_version::text = nullif(current_setting('app.replan_plan_version', true), '')
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_replan_coord_grants cg WHERE cg.org = a_w5_replan_confirmations.org AND cg.plan_id = a_w5_replan_confirmations.plan_id AND cg.plan_version = a_w5_replan_confirmations.plan_version AND cg.plan_digest = a_w5_replan_confirmations.plan_digest AND cg.grantee_user_id = nullif(current_setting('app.user_id', true), '') AND cg.revoked_at IS NULL AND cg.expires_at > clock_timestamp()));
DROP POLICY IF EXISTS w5_rconf_insert ON torchling_governance.a_w5_replan_confirmations;
CREATE POLICY w5_rconf_insert ON torchling_governance.a_w5_replan_confirmations FOR INSERT TO rakazo_app
  WITH CHECK (a_w5_replan_confirmations.org = nullif(current_setting('app.org_id', true), '') AND a_w5_replan_confirmations.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_replan_confirmations.confirmer_user_id = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_replan_plans rp CROSS JOIN LATERAL jsonb_array_elements(rp.required_targets_json) AS tgt(item)
      WHERE rp.org = a_w5_replan_confirmations.org AND rp.id = a_w5_replan_confirmations.plan_id AND rp.plan_version = a_w5_replan_confirmations.plan_version AND rp.plan_digest = a_w5_replan_confirmations.plan_digest
        AND rp.state = 'awaiting_confirmations' AND a_w5_replan_confirmations.space_id = ANY(rp.required_confirm_spaces)
        AND tgt.item ->> 'spaceId' = a_w5_replan_confirmations.space_id AND tgt.item ->> 'objectType' = a_w5_replan_confirmations.confirmed_object_type
        AND tgt.item ->> 'objectId' = a_w5_replan_confirmations.confirmed_object_id::text AND (tgt.item ->> 'requiredAuthorityVersion')::int = a_w5_replan_confirmations.authority_version)
    AND (
      (a_w5_replan_confirmations.confirmed_object_type = 'task' AND EXISTS (SELECT 1 FROM torchling_governance.work_orders wo WHERE wo.org = a_w5_replan_confirmations.org AND wo.space_id = a_w5_replan_confirmations.space_id AND wo.id = a_w5_replan_confirmations.confirmed_object_id AND (wo.creator_id = a_w5_replan_confirmations.confirmer_user_id OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_object_grants og WHERE og.org = wo.org AND og.space_id = wo.space_id AND og.object_type = 'task' AND og.object_id = wo.id AND og.grantee_user_id = a_w5_replan_confirmations.confirmer_user_id AND og.permission = 'work_schedule_write' AND og.revoked_at IS NULL))))
      OR (a_w5_replan_confirmations.confirmed_object_type = 'goal' AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_goal_extensions ge WHERE ge.org = a_w5_replan_confirmations.org AND ge.space_id = a_w5_replan_confirmations.space_id AND ge.goal_id = a_w5_replan_confirmations.confirmed_object_id AND (ge.owner_id = a_w5_replan_confirmations.confirmer_user_id OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_object_grants og WHERE og.org = ge.org AND og.space_id = ge.space_id AND og.object_type = 'goal' AND og.object_id = ge.goal_id AND og.grantee_user_id = a_w5_replan_confirmations.confirmer_user_id AND og.permission = 'goal_schedule_write' AND og.revoked_at IS NULL))))
      OR (a_w5_replan_confirmations.confirmed_object_type = 'milestone' AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_goal_milestones gm JOIN torchling_governance.a_w5_goal_extensions ge ON ge.org = gm.org AND ge.space_id = gm.space_id AND ge.goal_id = gm.goal_id WHERE gm.org = a_w5_replan_confirmations.org AND gm.space_id = a_w5_replan_confirmations.space_id AND gm.id = a_w5_replan_confirmations.confirmed_object_id AND gm.goal_id = a_w5_replan_confirmations.milestone_goal_id AND (ge.owner_id = a_w5_replan_confirmations.confirmer_user_id OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_object_grants og WHERE og.org = ge.org AND og.space_id = ge.space_id AND og.object_type = 'goal' AND og.object_id = ge.goal_id AND og.grantee_user_id = a_w5_replan_confirmations.confirmer_user_id AND og.permission = 'goal_schedule_write' AND og.revoked_at IS NULL))))
    ));

-- Table 34: a_w5_replan_steps (requires per-target full quorum across required_targets_json, authorized actor & real local receipt)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_replan_steps (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  plan_id uuid NOT NULL,
  plan_version int NOT NULL CHECK (plan_version > 0),
  plan_digest text NOT NULL CHECK (plan_digest ~ '^[0-9a-f]{64}$'),
  step_no int NOT NULL CHECK (step_no > 0),
  target_space_id text NOT NULL,
  object_type text NOT NULL CHECK (object_type IN ('task','goal','milestone')),
  object_id uuid NOT NULL,
  expected_date_version int NOT NULL CHECK (expected_date_version > 0),
  proposed_json jsonb NOT NULL,
  state text NOT NULL CHECK (state IN ('pending','committed','failed','unknown_reconciling','compensated')),
  before_json jsonb,
  after_json jsonb,
  receipt_id uuid UNIQUE,
  failure_code text,
  compensation_of_step_id uuid REFERENCES torchling_governance.a_w5_replan_steps(id) ON DELETE RESTRICT,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, plan_id, plan_version, step_no, target_space_id),
  FOREIGN KEY (org, plan_id, plan_version, plan_digest)
    REFERENCES torchling_governance.a_w5_replan_plans(org, id, plan_version, plan_digest) ON DELETE RESTRICT,
  CHECK (state <> 'committed' OR (receipt_id IS NOT NULL AND before_json IS NOT NULL AND after_json IS NOT NULL))
);
ALTER TABLE torchling_governance.a_w5_replan_steps OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_replan_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_replan_steps FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_replan_steps FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution, rakazo_w5_replan_coordinator;
GRANT SELECT, INSERT, UPDATE (state, before_json, after_json, receipt_id, failure_code, updated_at)
  ON torchling_governance.a_w5_replan_steps TO rakazo_app;
GRANT SELECT, UPDATE (state, before_json, after_json, receipt_id, failure_code, updated_at)
  ON torchling_governance.a_w5_replan_steps TO rakazo_w5_replan_coordinator;
DROP POLICY IF EXISTS w5_rstep_read ON torchling_governance.a_w5_replan_steps;
CREATE POLICY w5_rstep_read ON torchling_governance.a_w5_replan_steps FOR SELECT TO rakazo_app
  USING (a_w5_replan_steps.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND (a_w5_replan_steps.target_space_id = nullif(current_setting('app.space_id', true), '')
      OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_replan_plans rp WHERE rp.org = a_w5_replan_steps.org AND rp.id = a_w5_replan_steps.plan_id AND rp.created_by = nullif(current_setting('app.user_id', true), ''))));
DROP POLICY IF EXISTS w5_rstep_coord_read ON torchling_governance.a_w5_replan_steps;
CREATE POLICY w5_rstep_coord_read ON torchling_governance.a_w5_replan_steps FOR SELECT TO rakazo_w5_replan_coordinator
  USING (a_w5_replan_steps.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_replan_steps.plan_id::text = nullif(current_setting('app.replan_plan_id', true), '') AND a_w5_replan_steps.plan_version::text = nullif(current_setting('app.replan_plan_version', true), '')
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_replan_coord_grants cg WHERE cg.org = a_w5_replan_steps.org AND cg.plan_id = a_w5_replan_steps.plan_id AND cg.plan_version = a_w5_replan_steps.plan_version AND cg.plan_digest = a_w5_replan_steps.plan_digest AND cg.grantee_user_id = nullif(current_setting('app.user_id', true), '') AND cg.revoked_at IS NULL AND cg.expires_at > clock_timestamp()));
DROP POLICY IF EXISTS w5_rstep_insert ON torchling_governance.a_w5_replan_steps;
CREATE POLICY w5_rstep_insert ON torchling_governance.a_w5_replan_steps FOR INSERT TO rakazo_app
  WITH CHECK (a_w5_replan_steps.org = nullif(current_setting('app.org_id', true), '') AND current_setting('app.rls_bypass', true) = 'off' AND a_w5_replan_steps.state = 'pending'
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_replan_plans rp CROSS JOIN LATERAL jsonb_array_elements(rp.required_targets_json) AS tgt(item)
      WHERE rp.org = a_w5_replan_steps.org AND rp.id = a_w5_replan_steps.plan_id AND rp.plan_version = a_w5_replan_steps.plan_version AND rp.plan_digest = a_w5_replan_steps.plan_digest
        AND rp.created_by = nullif(current_setting('app.user_id', true), '') AND tgt.item ->> 'spaceId' = a_w5_replan_steps.target_space_id AND tgt.item ->> 'objectType' = a_w5_replan_steps.object_type AND tgt.item ->> 'objectId' = a_w5_replan_steps.object_id::text));
DROP POLICY IF EXISTS w5_rstep_update ON torchling_governance.a_w5_replan_steps;
CREATE POLICY w5_rstep_update ON torchling_governance.a_w5_replan_steps FOR UPDATE TO rakazo_app
  USING (a_w5_replan_steps.org = nullif(current_setting('app.org_id', true), '') AND a_w5_replan_steps.target_space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_replan_steps.state IN ('pending','unknown_reconciling','failed')
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_replan_plans rp
      WHERE rp.org = a_w5_replan_steps.org AND rp.id = a_w5_replan_steps.plan_id AND rp.plan_version = a_w5_replan_steps.plan_version AND rp.plan_digest = a_w5_replan_steps.plan_digest
        AND rp.created_by = nullif(current_setting('app.user_id', true), '') AND rp.state IN ('ready','running','partially_committed_pending_recovery')
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(rp.required_targets_json) AS st(item)
          WHERE st.item ->> 'spaceId' = a_w5_replan_steps.target_space_id AND st.item ->> 'objectType' = a_w5_replan_steps.object_type AND st.item ->> 'objectId' = a_w5_replan_steps.object_id::text)
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(rp.required_targets_json) AS tgt(item)
          WHERE NOT EXISTS (SELECT 1 FROM torchling_governance.a_w5_replan_confirmations rc
            WHERE rc.org = rp.org AND rc.plan_id = rp.id AND rc.plan_version = rp.plan_version AND rc.plan_digest = rp.plan_digest
              AND rc.space_id = tgt.item ->> 'spaceId' AND rc.confirmed_object_type = tgt.item ->> 'objectType'
              AND rc.confirmed_object_id = (tgt.item ->> 'objectId')::uuid AND rc.authority_version = (tgt.item ->> 'requiredAuthorityVersion')::int))))
  WITH CHECK (a_w5_replan_steps.org = nullif(current_setting('app.org_id', true), '') AND a_w5_replan_steps.target_space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND (a_w5_replan_steps.state <> 'committed' OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_reschedule_commits lc
      WHERE lc.org = a_w5_replan_steps.org AND lc.space_id = a_w5_replan_steps.target_space_id AND lc.id = a_w5_replan_steps.receipt_id
        AND lc.replan_plan_id = a_w5_replan_steps.plan_id AND lc.replan_plan_version = a_w5_replan_steps.plan_version AND lc.replan_step_no = a_w5_replan_steps.step_no
        AND lc.object_type = a_w5_replan_steps.object_type AND lc.object_id = a_w5_replan_steps.object_id
        AND lc.before_json = a_w5_replan_steps.before_json AND lc.after_json = a_w5_replan_steps.after_json)));
DROP POLICY IF EXISTS w5_rstep_coord_update ON torchling_governance.a_w5_replan_steps;
CREATE POLICY w5_rstep_coord_update ON torchling_governance.a_w5_replan_steps FOR UPDATE TO rakazo_w5_replan_coordinator
  USING (a_w5_replan_steps.org = nullif(current_setting('app.org_id', true), '') AND a_w5_replan_steps.target_space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_replan_steps.plan_id::text = nullif(current_setting('app.replan_plan_id', true), '') AND a_w5_replan_steps.plan_version::text = nullif(current_setting('app.replan_plan_version', true), '')
    AND a_w5_replan_steps.state IN ('pending','unknown_reconciling','failed')
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_replan_coord_grants cg WHERE cg.org = a_w5_replan_steps.org AND cg.plan_id = a_w5_replan_steps.plan_id AND cg.plan_version = a_w5_replan_steps.plan_version AND cg.plan_digest = a_w5_replan_steps.plan_digest AND cg.grantee_user_id = nullif(current_setting('app.user_id', true), '') AND cg.revoked_at IS NULL AND cg.expires_at > clock_timestamp())
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_replan_plans rp
      WHERE rp.org = a_w5_replan_steps.org AND rp.id = a_w5_replan_steps.plan_id AND rp.plan_version = a_w5_replan_steps.plan_version AND rp.plan_digest = a_w5_replan_steps.plan_digest
        AND rp.state IN ('ready','running','partially_committed_pending_recovery')
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(rp.required_targets_json) AS st(item)
          WHERE st.item ->> 'spaceId' = a_w5_replan_steps.target_space_id AND st.item ->> 'objectType' = a_w5_replan_steps.object_type AND st.item ->> 'objectId' = a_w5_replan_steps.object_id::text)
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(rp.required_targets_json) AS tgt(item)
          WHERE NOT EXISTS (SELECT 1 FROM torchling_governance.a_w5_replan_confirmations rc
            WHERE rc.org = rp.org AND rc.plan_id = rp.id AND rc.plan_version = rp.plan_version AND rc.plan_digest = rp.plan_digest
              AND rc.space_id = tgt.item ->> 'spaceId' AND rc.confirmed_object_type = tgt.item ->> 'objectType'
              AND rc.confirmed_object_id = (tgt.item ->> 'objectId')::uuid AND rc.authority_version = (tgt.item ->> 'requiredAuthorityVersion')::int))))
  WITH CHECK (a_w5_replan_steps.org = nullif(current_setting('app.org_id', true), '') AND a_w5_replan_steps.target_space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND (a_w5_replan_steps.state <> 'committed' OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_reschedule_commits lc
      WHERE lc.org = a_w5_replan_steps.org AND lc.space_id = a_w5_replan_steps.target_space_id AND lc.id = a_w5_replan_steps.receipt_id
        AND lc.replan_plan_id = a_w5_replan_steps.plan_id AND lc.replan_plan_version = a_w5_replan_steps.plan_version AND lc.replan_step_no = a_w5_replan_steps.step_no
        AND lc.object_type = a_w5_replan_steps.object_type AND lc.object_id = a_w5_replan_steps.object_id
        AND lc.before_json = a_w5_replan_steps.before_json AND lc.after_json = a_w5_replan_steps.after_json)));

REVOKE CREATE ON SCHEMA torchling_governance FROM tl_stage_a_migrator;
COMMIT;
