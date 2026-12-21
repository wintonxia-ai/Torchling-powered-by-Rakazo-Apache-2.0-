BEGIN;
SET LOCAL lock_timeout = '4s';
GRANT CREATE ON SCHEMA torchling_governance TO tl_stage_a_migrator;

-- Table 9: a_w5_collab_configs (frozen once locked_at_dispatch_id is set; monotonic facts live in collab_rounds)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_collab_configs (
  work_id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  mechanism text NOT NULL CHECK (mechanism IN ('single','04','05','06')),
  template_version int NOT NULL DEFAULT 1 CHECK (template_version > 0),
  visibility_mode text NOT NULL CHECK (visibility_mode IN ('direct','seal_then_synthesize','seal_then_exchange')),
  max_parallel int NOT NULL CHECK (max_parallel BETWEEN 1 AND 4),
  max_rounds int NOT NULL CHECK (max_rounds BETWEEN 1 AND 3),
  max_steps int NOT NULL CHECK (max_steps BETWEEN 1 AND 64),
  max_duration_sec int NOT NULL CHECK (max_duration_sec BETWEEN 30 AND 7200),
  budget_policy text NOT NULL DEFAULT 'inherit' CHECK (budget_policy = 'inherit'),
  frozen_metric text NOT NULL,
  roles_json jsonb NOT NULL,
  required_slots jsonb NOT NULL CHECK (jsonb_typeof(required_slots) = 'array'),
  on_gap_action text NOT NULL CHECK (on_gap_action IN ('return_to_lead','list_uncovered','halt_for_human')),
  locked_at_dispatch_id text,
  revision int NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org, space_id, work_id) REFERENCES torchling_governance.work_orders(org, space_id, id) ON DELETE RESTRICT,
  CHECK (mechanism <> '04' OR max_rounds = 1)
);
ALTER TABLE torchling_governance.a_w5_collab_configs OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_collab_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_collab_configs FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_collab_configs FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT, UPDATE (mechanism, visibility_mode, max_parallel, max_rounds, max_steps, max_duration_sec, frozen_metric, roles_json, required_slots, on_gap_action, locked_at_dispatch_id, revision, updated_at)
  ON torchling_governance.a_w5_collab_configs TO rakazo_app;
DROP POLICY IF EXISTS w5_collab_cfg_read ON torchling_governance.a_w5_collab_configs;
CREATE POLICY w5_collab_cfg_read ON torchling_governance.a_w5_collab_configs FOR SELECT TO rakazo_app
  USING (
    a_w5_collab_configs.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_collab_configs.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (
      EXISTS (
        SELECT 1 FROM torchling_governance.work_orders wo
        WHERE wo.org = a_w5_collab_configs.org AND wo.space_id = a_w5_collab_configs.space_id
          AND wo.id = a_w5_collab_configs.work_id
          AND (wo.creator_id = nullif(current_setting('app.user_id', true), '')
            OR wo.reviewer_id = nullif(current_setting('app.user_id', true), ''))
      )
      OR EXISTS (
        SELECT 1 FROM torchling_governance.a_w5_object_grants og
        WHERE og.org = a_w5_collab_configs.org AND og.space_id = a_w5_collab_configs.space_id
          AND og.object_type = 'task' AND og.object_id = a_w5_collab_configs.work_id
          AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
          AND og.permission IN ('work_read','work_supplement') AND og.revoked_at IS NULL
      )
    )
  );
DROP POLICY IF EXISTS w5_collab_cfg_write ON torchling_governance.a_w5_collab_configs;
CREATE POLICY w5_collab_cfg_write ON torchling_governance.a_w5_collab_configs FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_collab_configs.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_collab_configs.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.work_orders wo
      WHERE wo.org = a_w5_collab_configs.org AND wo.space_id = a_w5_collab_configs.space_id
        AND wo.id = a_w5_collab_configs.work_id AND wo.creator_id = nullif(current_setting('app.user_id', true), '')
    )
  );
DROP POLICY IF EXISTS w5_collab_cfg_update ON torchling_governance.a_w5_collab_configs;
CREATE POLICY w5_collab_cfg_update ON torchling_governance.a_w5_collab_configs FOR UPDATE TO rakazo_app
  USING (
    a_w5_collab_configs.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_collab_configs.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_collab_configs.locked_at_dispatch_id IS NULL
    AND EXISTS (
      SELECT 1 FROM torchling_governance.work_orders wo
      WHERE wo.org = a_w5_collab_configs.org AND wo.space_id = a_w5_collab_configs.space_id
        AND wo.id = a_w5_collab_configs.work_id AND wo.creator_id = nullif(current_setting('app.user_id', true), '')
    )
  )
  WITH CHECK (
    a_w5_collab_configs.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_collab_configs.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
  );

-- Table 10: a_w5_collab_rounds (single active round, strict monotonic +1 chain & non-resetting streak)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_collab_rounds (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  work_id uuid NOT NULL,
  dispatch_id text NOT NULL,
  round_no int NOT NULL CHECK (round_no BETWEEN 1 AND 3),
  global_round_seq int NOT NULL CHECK (global_round_seq BETWEEN 1 AND 3),
  prev_round_id uuid,
  -- The predecessor must be closed, eligible, consecutive and carry exactly
  -- this opening streak. Opening values are immutable under column grants.
  opening_streak int NOT NULL DEFAULT 0 CHECK (opening_streak BETWEEN 0 AND 1),
  previous_seq int GENERATED ALWAYS AS (global_round_seq - 1) STORED,
  eligible_streak int GENERATED ALWAYS AS (CASE WHEN state='returned_for_revision' AND no_improve_streak<2 THEN no_improve_streak END) STORED,
  mechanism text NOT NULL CHECK (mechanism IN ('single','04','05','06')),
  metric_score numeric(10,4),
  improved boolean,
  no_improve_streak int NOT NULL CHECK (no_improve_streak BETWEEN 0 AND 2),
  state text NOT NULL CHECK (state IN (
    'active','returned_for_revision','halted_converged','halted_no_improvement',
    'halted_max_rounds','halted_budget','halted_recalled','halted_no_solution'
  )),
  best_output_ref text,
  uncovered_gaps jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  closed_at timestamptz,
  UNIQUE (org, space_id, work_id, id),
  UNIQUE (org, space_id, work_id, dispatch_id, round_no),
  UNIQUE (org, space_id, work_id, global_round_seq),
  UNIQUE (org, space_id, work_id, id, global_round_seq, eligible_streak),
  FOREIGN KEY (org, space_id, work_id, prev_round_id, previous_seq, opening_streak)
    REFERENCES torchling_governance.a_w5_collab_rounds(org, space_id, work_id, id, global_round_seq, eligible_streak),
  FOREIGN KEY (org, space_id, work_id) REFERENCES torchling_governance.work_orders(org, space_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (org, space_id, work_id, prev_round_id)
    REFERENCES torchling_governance.a_w5_collab_rounds(org, space_id, work_id, id) ON DELETE RESTRICT,
  CHECK ((global_round_seq = 1) = (prev_round_id IS NULL)),
  CHECK ((state = 'active') = (closed_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS a_w5_collab_one_active_round
  ON torchling_governance.a_w5_collab_rounds (org, space_id, work_id) WHERE state = 'active';
ALTER TABLE torchling_governance.a_w5_collab_rounds OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_collab_rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_collab_rounds FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_collab_rounds FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution, rakazo_w5_seal_closer;
GRANT SELECT, INSERT, UPDATE (metric_score, improved, no_improve_streak, state, best_output_ref, uncovered_gaps, closed_at)
  ON torchling_governance.a_w5_collab_rounds TO rakazo_app;
GRANT SELECT (org, space_id, work_id, dispatch_id, round_no, state)
  ON torchling_governance.a_w5_collab_rounds TO rakazo_w5_seal_closer;
DROP POLICY IF EXISTS w5_collab_round_read ON torchling_governance.a_w5_collab_rounds;
CREATE POLICY w5_collab_round_read ON torchling_governance.a_w5_collab_rounds FOR SELECT TO rakazo_app
  USING (a_w5_collab_rounds.org = nullif(current_setting('app.org_id', true), '') AND a_w5_collab_rounds.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND (EXISTS (SELECT 1 FROM torchling_governance.work_orders wo WHERE wo.org = a_w5_collab_rounds.org AND wo.space_id = a_w5_collab_rounds.space_id AND wo.id = a_w5_collab_rounds.work_id AND (wo.creator_id = nullif(current_setting('app.user_id', true), '') OR wo.reviewer_id = nullif(current_setting('app.user_id', true), '')))
      OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_object_grants og WHERE og.org = a_w5_collab_rounds.org AND og.space_id = a_w5_collab_rounds.space_id AND og.object_type = 'task' AND og.object_id = a_w5_collab_rounds.work_id AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '') AND og.permission IN ('work_read','work_supplement') AND og.revoked_at IS NULL)));
DROP POLICY IF EXISTS w5_collab_round_closer_read ON torchling_governance.a_w5_collab_rounds;
CREATE POLICY w5_collab_round_closer_read ON torchling_governance.a_w5_collab_rounds FOR SELECT TO rakazo_w5_seal_closer
  USING (a_w5_collab_rounds.org = nullif(current_setting('app.org_id', true), '') AND a_w5_collab_rounds.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off');
DROP POLICY IF EXISTS w5_collab_round_write ON torchling_governance.a_w5_collab_rounds;
CREATE POLICY w5_collab_round_write ON torchling_governance.a_w5_collab_rounds FOR INSERT TO rakazo_app
  WITH CHECK (a_w5_collab_rounds.org = nullif(current_setting('app.org_id', true), '') AND a_w5_collab_rounds.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_collab_rounds.state = 'active' AND a_w5_collab_rounds.closed_at IS NULL AND a_w5_collab_rounds.improved IS NULL
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_collab_configs cc WHERE cc.org = a_w5_collab_rounds.org AND cc.space_id = a_w5_collab_rounds.space_id AND cc.work_id = a_w5_collab_rounds.work_id AND cc.locked_at_dispatch_id IS NOT NULL AND a_w5_collab_rounds.global_round_seq <= cc.max_rounds)
    AND a_w5_collab_rounds.no_improve_streak = a_w5_collab_rounds.opening_streak
    AND (a_w5_collab_rounds.global_round_seq > 1 OR a_w5_collab_rounds.opening_streak = 0)
    AND EXISTS (SELECT 1 FROM torchling_governance.work_orders wo WHERE wo.org = a_w5_collab_rounds.org AND wo.space_id = a_w5_collab_rounds.space_id AND wo.id = a_w5_collab_rounds.work_id AND wo.creator_id = nullif(current_setting('app.user_id', true), '')));
DROP POLICY IF EXISTS w5_collab_round_update ON torchling_governance.a_w5_collab_rounds;
CREATE POLICY w5_collab_round_update ON torchling_governance.a_w5_collab_rounds FOR UPDATE TO rakazo_app
  USING (a_w5_collab_rounds.org = nullif(current_setting('app.org_id', true), '') AND a_w5_collab_rounds.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off' AND a_w5_collab_rounds.closed_at IS NULL AND a_w5_collab_rounds.state = 'active'
    AND EXISTS (SELECT 1 FROM torchling_governance.work_orders wo WHERE wo.org = a_w5_collab_rounds.org AND wo.space_id = a_w5_collab_rounds.space_id AND wo.id = a_w5_collab_rounds.work_id AND wo.creator_id = nullif(current_setting('app.user_id', true), '')))
  WITH CHECK (a_w5_collab_rounds.org = nullif(current_setting('app.org_id', true), '') AND a_w5_collab_rounds.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off' AND a_w5_collab_rounds.closed_at IS NOT NULL AND a_w5_collab_rounds.state <> 'active'
    AND ((a_w5_collab_rounds.improved IS TRUE AND a_w5_collab_rounds.no_improve_streak = 0)
      OR (a_w5_collab_rounds.improved IS FALSE AND a_w5_collab_rounds.no_improve_streak = a_w5_collab_rounds.opening_streak + 1)
      OR (a_w5_collab_rounds.improved IS NULL AND a_w5_collab_rounds.state IN ('halted_budget','halted_recalled','halted_no_solution') AND a_w5_collab_rounds.no_improve_streak = a_w5_collab_rounds.opening_streak))
    AND (a_w5_collab_rounds.no_improve_streak < 2 OR a_w5_collab_rounds.state <> 'returned_for_revision'));

-- Table 11: a_w5_collab_seal_decisions (mutually exclusive closing decision; unseal verifies locked status & exact digests)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_collab_seal_decisions (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  work_id uuid NOT NULL,
  dispatch_id text NOT NULL,
  round_no int NOT NULL CHECK (round_no BETWEEN 1 AND 3),
  decision_kind text NOT NULL CHECK (decision_kind IN ('unseal','exposure_detected','switch_public_review')),
  included_seal_status_ids uuid[] NOT NULL DEFAULT '{}',
  locked_digests jsonb NOT NULL,
  target_version text NOT NULL,
  affected_bot_id text,
  exposure_channel text,
  coordinator_actor_id text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, space_id, work_id, dispatch_id, round_no, id),
  FOREIGN KEY (org, space_id, work_id, dispatch_id, round_no)
    REFERENCES torchling_governance.a_w5_collab_rounds(org, space_id, work_id, dispatch_id, round_no) ON DELETE RESTRICT,
  CHECK (decision_kind <> 'unseal' OR cardinality(included_seal_status_ids) >= 1),
  CHECK (decision_kind <> 'exposure_detected' OR (affected_bot_id IS NOT NULL AND exposure_channel IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS a_w5_closing_decision_once_per_round
  ON torchling_governance.a_w5_collab_seal_decisions (org, space_id, work_id, dispatch_id, round_no)
  WHERE decision_kind IN ('unseal','switch_public_review');
ALTER TABLE torchling_governance.a_w5_collab_seal_decisions OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_collab_seal_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_collab_seal_decisions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_collab_seal_decisions FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution, rakazo_w5_seal_closer;
GRANT SELECT, INSERT ON torchling_governance.a_w5_collab_seal_decisions TO rakazo_app;
GRANT SELECT (id, org, space_id, work_id, dispatch_id, round_no, decision_kind, included_seal_status_ids, locked_digests, coordinator_actor_id)
  ON torchling_governance.a_w5_collab_seal_decisions TO rakazo_w5_seal_closer;
DROP POLICY IF EXISTS w5_seal_dec_read ON torchling_governance.a_w5_collab_seal_decisions;
CREATE POLICY w5_seal_dec_read ON torchling_governance.a_w5_collab_seal_decisions FOR SELECT TO rakazo_app
  USING (a_w5_collab_seal_decisions.org = nullif(current_setting('app.org_id', true), '') AND a_w5_collab_seal_decisions.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND (EXISTS (SELECT 1 FROM torchling_governance.work_orders wo WHERE wo.org = a_w5_collab_seal_decisions.org AND wo.space_id = a_w5_collab_seal_decisions.space_id AND wo.id = a_w5_collab_seal_decisions.work_id AND (wo.creator_id = nullif(current_setting('app.user_id', true), '') OR wo.reviewer_id = nullif(current_setting('app.user_id', true), '')))
      OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_object_grants og WHERE og.org = a_w5_collab_seal_decisions.org AND og.space_id = a_w5_collab_seal_decisions.space_id AND og.object_type = 'task' AND og.object_id = a_w5_collab_seal_decisions.work_id AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '') AND og.permission IN ('work_read','work_supplement') AND og.revoked_at IS NULL)));
DROP POLICY IF EXISTS w5_seal_dec_closer_read ON torchling_governance.a_w5_collab_seal_decisions;
CREATE POLICY w5_seal_dec_closer_read ON torchling_governance.a_w5_collab_seal_decisions FOR SELECT TO rakazo_w5_seal_closer
  USING (a_w5_collab_seal_decisions.org = nullif(current_setting('app.org_id', true), '') AND a_w5_collab_seal_decisions.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_collab_seal_decisions.coordinator_actor_id = nullif(current_setting('app.user_id', true), ''));

-- Table 12: a_w5_collab_seal_status (role-isolated single UPDATE policy per role; 0 OR cross-match, immutable locked digest)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_collab_seal_status (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  work_id uuid NOT NULL,
  dispatch_id text NOT NULL,
  round_no int NOT NULL CHECK (round_no BETWEEN 1 AND 3),
  slot_key text NOT NULL,
  coordinator_user_id text NOT NULL,
  member_bot_id text NOT NULL,
  run_role text NOT NULL CHECK (run_role IN ('explorer','red','blue','author','evaluator','arbiter')),
  draft_version text NOT NULL,
  body_digest text CHECK (body_digest IS NULL OR body_digest ~ '^[0-9a-f]{64}$'),
  lock_state text NOT NULL CHECK (lock_state IN ('pending','locked','unsealed','disqualified_exposed')),
  locked_at timestamptz,
  unseal_decision_id uuid,
  UNIQUE (org, space_id, work_id, dispatch_id, round_no, slot_key),
  UNIQUE (org, space_id, work_id, dispatch_id, round_no, id, member_bot_id),
  FOREIGN KEY (org, space_id, work_id, dispatch_id, round_no)
    REFERENCES torchling_governance.a_w5_collab_rounds(org, space_id, work_id, dispatch_id, round_no) ON DELETE RESTRICT,
  FOREIGN KEY (org, space_id, work_id, dispatch_id, round_no, unseal_decision_id)
    REFERENCES torchling_governance.a_w5_collab_seal_decisions(org, space_id, work_id, dispatch_id, round_no, id) ON DELETE RESTRICT,
  CHECK ((lock_state = 'pending') = (body_digest IS NULL)),
  CHECK ((lock_state = 'unsealed') = (unseal_decision_id IS NOT NULL))
);
ALTER TABLE torchling_governance.a_w5_collab_seal_status OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_collab_seal_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_collab_seal_status FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_collab_seal_status FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution, rakazo_w5_seal_closer;
GRANT SELECT, INSERT, UPDATE (body_digest, lock_state, locked_at) ON torchling_governance.a_w5_collab_seal_status TO rakazo_app;
GRANT SELECT, UPDATE (lock_state, unseal_decision_id) ON torchling_governance.a_w5_collab_seal_status TO rakazo_w5_seal_closer;
DROP POLICY IF EXISTS w5_seal_stat_read ON torchling_governance.a_w5_collab_seal_status;
CREATE POLICY w5_seal_stat_read ON torchling_governance.a_w5_collab_seal_status FOR SELECT TO rakazo_app
  USING (a_w5_collab_seal_status.org = nullif(current_setting('app.org_id', true), '') AND a_w5_collab_seal_status.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND (EXISTS (SELECT 1 FROM torchling_governance.work_orders wo WHERE wo.org = a_w5_collab_seal_status.org AND wo.space_id = a_w5_collab_seal_status.space_id AND wo.id = a_w5_collab_seal_status.work_id AND (wo.creator_id = nullif(current_setting('app.user_id', true), '') OR wo.reviewer_id = nullif(current_setting('app.user_id', true), '')))
      OR EXISTS (SELECT 1 FROM torchling_governance.a_w5_object_grants og WHERE og.org = a_w5_collab_seal_status.org AND og.space_id = a_w5_collab_seal_status.space_id AND og.object_type = 'task' AND og.object_id = a_w5_collab_seal_status.work_id AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '') AND og.permission IN ('work_read','work_supplement') AND og.revoked_at IS NULL)));
DROP POLICY IF EXISTS w5_seal_stat_closer_read ON torchling_governance.a_w5_collab_seal_status;
CREATE POLICY w5_seal_stat_closer_read ON torchling_governance.a_w5_collab_seal_status FOR SELECT TO rakazo_w5_seal_closer
  USING (a_w5_collab_seal_status.org = nullif(current_setting('app.org_id', true), '') AND a_w5_collab_seal_status.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_collab_seal_status.coordinator_user_id = nullif(current_setting('app.user_id', true), ''));
-- Install w5_seal_dec_insert after Table 12 exists (verifies every included draft is locked with immutable matching digest; 0 RLS cycle)
DROP POLICY IF EXISTS w5_seal_dec_insert ON torchling_governance.a_w5_collab_seal_decisions;
CREATE POLICY w5_seal_dec_insert ON torchling_governance.a_w5_collab_seal_decisions FOR INSERT TO rakazo_app
  WITH CHECK (a_w5_collab_seal_decisions.org = nullif(current_setting('app.org_id', true), '') AND a_w5_collab_seal_decisions.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_collab_seal_decisions.coordinator_actor_id = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_collab_rounds cr WHERE cr.org = a_w5_collab_seal_decisions.org AND cr.space_id = a_w5_collab_seal_decisions.space_id AND cr.work_id = a_w5_collab_seal_decisions.work_id AND cr.dispatch_id = a_w5_collab_seal_decisions.dispatch_id AND cr.round_no = a_w5_collab_seal_decisions.round_no AND cr.state = 'active')
    -- A public fallback terminates the parent round in the same transaction.
    -- Enforce both sides independently, even before that close is visible.
    AND (a_w5_collab_seal_decisions.decision_kind <> 'unseal' OR NOT EXISTS (
      SELECT FROM torchling_governance.a_w5_collab_rounds r
      WHERE r.work_id=a_w5_collab_seal_decisions.work_id AND r.state='active' AND r.mechanism='05'
      AND (SELECT count(DISTINCT ss.run_role) FROM torchling_governance.a_w5_collab_seal_status ss
        WHERE ss.work_id=r.work_id AND ss.dispatch_id=r.dispatch_id AND ss.round_no=r.round_no
        AND ss.id=ANY(a_w5_collab_seal_decisions.included_seal_status_ids) AND ss.run_role IN ('red','blue'))<>2))
    AND (a_w5_collab_seal_decisions.decision_kind <> 'unseal' OR NOT EXISTS (SELECT 1 FROM unnest(a_w5_collab_seal_decisions.included_seal_status_ids) AS inc(sid)
      WHERE NOT EXISTS (SELECT 1 FROM torchling_governance.a_w5_collab_seal_status ss WHERE ss.org = a_w5_collab_seal_decisions.org AND ss.space_id = a_w5_collab_seal_decisions.space_id AND ss.work_id = a_w5_collab_seal_decisions.work_id AND ss.dispatch_id = a_w5_collab_seal_decisions.dispatch_id AND ss.round_no = a_w5_collab_seal_decisions.round_no AND ss.id = inc.sid AND ss.lock_state = 'locked' AND ss.body_digest IS NOT NULL AND a_w5_collab_seal_decisions.locked_digests ->> ss.id::text = ss.body_digest)))
    AND EXISTS (SELECT 1 FROM torchling_governance.work_orders wo WHERE wo.org = a_w5_collab_seal_decisions.org AND wo.space_id = a_w5_collab_seal_decisions.space_id AND wo.id = a_w5_collab_seal_decisions.work_id AND wo.creator_id = a_w5_collab_seal_decisions.coordinator_actor_id));
DROP POLICY IF EXISTS w5_seal_stat_write ON torchling_governance.a_w5_collab_seal_status;
CREATE POLICY w5_seal_stat_write ON torchling_governance.a_w5_collab_seal_status FOR INSERT TO rakazo_app
  WITH CHECK (a_w5_collab_seal_status.org = nullif(current_setting('app.org_id', true), '') AND a_w5_collab_seal_status.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_collab_seal_status.coordinator_user_id = nullif(current_setting('app.user_id', true), '') AND a_w5_collab_seal_status.lock_state IN ('pending','locked')
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_collab_rounds cr WHERE cr.org = a_w5_collab_seal_status.org AND cr.space_id = a_w5_collab_seal_status.space_id AND cr.work_id = a_w5_collab_seal_status.work_id AND cr.dispatch_id = a_w5_collab_seal_status.dispatch_id AND cr.round_no = a_w5_collab_seal_status.round_no AND cr.state = 'active')
    AND NOT EXISTS (SELECT 1 FROM torchling_governance.a_w5_collab_seal_decisions sd WHERE sd.org = a_w5_collab_seal_status.org AND sd.space_id = a_w5_collab_seal_status.space_id AND sd.work_id = a_w5_collab_seal_status.work_id AND sd.dispatch_id = a_w5_collab_seal_status.dispatch_id AND sd.round_no = a_w5_collab_seal_status.round_no AND sd.decision_kind IN ('unseal','switch_public_review'))
    AND EXISTS (SELECT 1 FROM torchling_governance.work_orders wo WHERE wo.org = a_w5_collab_seal_status.org AND wo.space_id = a_w5_collab_seal_status.space_id AND wo.id = a_w5_collab_seal_status.work_id AND wo.creator_id = a_w5_collab_seal_status.coordinator_user_id));
DROP POLICY IF EXISTS w5_seal_stat_lock ON torchling_governance.a_w5_collab_seal_status;
CREATE POLICY w5_seal_stat_lock ON torchling_governance.a_w5_collab_seal_status FOR UPDATE TO rakazo_app
  USING (a_w5_collab_seal_status.org = nullif(current_setting('app.org_id', true), '') AND a_w5_collab_seal_status.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_collab_seal_status.lock_state = 'pending' AND a_w5_collab_seal_status.coordinator_user_id = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_collab_rounds cr WHERE cr.org = a_w5_collab_seal_status.org AND cr.space_id = a_w5_collab_seal_status.space_id AND cr.work_id = a_w5_collab_seal_status.work_id AND cr.dispatch_id = a_w5_collab_seal_status.dispatch_id AND cr.round_no = a_w5_collab_seal_status.round_no AND cr.state = 'active'))
  WITH CHECK (a_w5_collab_seal_status.org = nullif(current_setting('app.org_id', true), '') AND a_w5_collab_seal_status.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_collab_seal_status.lock_state IN ('locked','disqualified_exposed') AND (a_w5_collab_seal_status.lock_state <> 'locked' OR (a_w5_collab_seal_status.body_digest IS NOT NULL AND a_w5_collab_seal_status.locked_at IS NOT NULL))
    AND NOT EXISTS (SELECT 1 FROM torchling_governance.a_w5_collab_seal_decisions sd WHERE sd.org = a_w5_collab_seal_status.org AND sd.space_id = a_w5_collab_seal_status.space_id AND sd.work_id = a_w5_collab_seal_status.work_id AND sd.dispatch_id = a_w5_collab_seal_status.dispatch_id AND sd.round_no = a_w5_collab_seal_status.round_no AND sd.decision_kind IN ('unseal','switch_public_review')));
DROP POLICY IF EXISTS w5_seal_stat_close_update ON torchling_governance.a_w5_collab_seal_status;
CREATE POLICY w5_seal_stat_close_update ON torchling_governance.a_w5_collab_seal_status FOR UPDATE TO rakazo_w5_seal_closer
  USING (a_w5_collab_seal_status.org = nullif(current_setting('app.org_id', true), '') AND a_w5_collab_seal_status.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_collab_seal_status.lock_state = 'locked' AND a_w5_collab_seal_status.body_digest IS NOT NULL AND a_w5_collab_seal_status.coordinator_user_id = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_collab_rounds cr WHERE cr.org = a_w5_collab_seal_status.org AND cr.space_id = a_w5_collab_seal_status.space_id AND cr.work_id = a_w5_collab_seal_status.work_id AND cr.dispatch_id = a_w5_collab_seal_status.dispatch_id AND cr.round_no = a_w5_collab_seal_status.round_no AND cr.state = 'active'))
  WITH CHECK (a_w5_collab_seal_status.org = nullif(current_setting('app.org_id', true), '') AND a_w5_collab_seal_status.space_id = nullif(current_setting('app.space_id', true), '') AND current_setting('app.rls_bypass', true) = 'off'
    AND ((a_w5_collab_seal_status.lock_state = 'unsealed' AND a_w5_collab_seal_status.unseal_decision_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM torchling_governance.a_w5_collab_seal_decisions sd WHERE sd.org = a_w5_collab_seal_status.org AND sd.space_id = a_w5_collab_seal_status.space_id AND sd.id = a_w5_collab_seal_status.unseal_decision_id AND sd.decision_kind = 'unseal' AND a_w5_collab_seal_status.id = ANY(sd.included_seal_status_ids) AND sd.locked_digests ->> a_w5_collab_seal_status.id::text = a_w5_collab_seal_status.body_digest))
      OR (a_w5_collab_seal_status.lock_state = 'disqualified_exposed' AND a_w5_collab_seal_status.unseal_decision_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM torchling_governance.a_w5_collab_seal_decisions sd WHERE sd.org = a_w5_collab_seal_status.org AND sd.space_id = a_w5_collab_seal_status.space_id AND sd.work_id = a_w5_collab_seal_status.work_id AND sd.dispatch_id = a_w5_collab_seal_status.dispatch_id AND sd.round_no = a_w5_collab_seal_status.round_no AND sd.decision_kind IN ('unseal','switch_public_review')))));

-- Table 13: a_w5_collab_sealed_bodies (physical vault; post-unseal bound to exact included draft & digest)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_collab_sealed_bodies (
  seal_status_id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  work_id uuid NOT NULL,
  dispatch_id text NOT NULL,
  round_no int NOT NULL CHECK (round_no BETWEEN 1 AND 3),
  author_bot_id text NOT NULL,
  sealed_body text NOT NULL,
  body_digest text NOT NULL CHECK (body_digest ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org, space_id, work_id, dispatch_id, round_no, seal_status_id, author_bot_id)
    REFERENCES torchling_governance.a_w5_collab_seal_status(org, space_id, work_id, dispatch_id, round_no, id, member_bot_id) ON DELETE RESTRICT
);
ALTER TABLE torchling_governance.a_w5_collab_sealed_bodies OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_collab_sealed_bodies ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_collab_sealed_bodies FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_collab_sealed_bodies FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT ON torchling_governance.a_w5_collab_sealed_bodies TO rakazo_app;
DROP POLICY IF EXISTS w5_seal_body_read ON torchling_governance.a_w5_collab_sealed_bodies;
CREATE POLICY w5_seal_body_read ON torchling_governance.a_w5_collab_sealed_bodies FOR SELECT TO rakazo_app
  USING (
    a_w5_collab_sealed_bodies.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_collab_sealed_bodies.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (
      a_w5_collab_sealed_bodies.author_bot_id = nullif(current_setting('app.exec_bot_id', true), '')
      OR (
        EXISTS (
          SELECT 1 FROM torchling_governance.a_w5_collab_seal_status ss
          JOIN torchling_governance.a_w5_collab_seal_decisions sd
            ON sd.org = ss.org AND sd.space_id = ss.space_id AND sd.id = ss.unseal_decision_id
          WHERE ss.org = a_w5_collab_sealed_bodies.org AND ss.space_id = a_w5_collab_sealed_bodies.space_id
            AND ss.id = a_w5_collab_sealed_bodies.seal_status_id
            AND ss.lock_state = 'unsealed' AND ss.body_digest = a_w5_collab_sealed_bodies.body_digest
            AND sd.decision_kind = 'unseal'
            AND a_w5_collab_sealed_bodies.seal_status_id = ANY(sd.included_seal_status_ids)
            AND sd.locked_digests ->> a_w5_collab_sealed_bodies.seal_status_id::text = a_w5_collab_sealed_bodies.body_digest
        )
        AND (
          EXISTS (
            SELECT 1 FROM torchling_governance.work_orders wo
            WHERE wo.org = a_w5_collab_sealed_bodies.org AND wo.space_id = a_w5_collab_sealed_bodies.space_id
              AND wo.id = a_w5_collab_sealed_bodies.work_id
              AND (wo.creator_id = nullif(current_setting('app.user_id', true), '')
                OR wo.reviewer_id = nullif(current_setting('app.user_id', true), ''))
          )
          OR EXISTS (
            SELECT 1 FROM torchling_governance.a_w5_object_grants og
            WHERE og.org = a_w5_collab_sealed_bodies.org AND og.space_id = a_w5_collab_sealed_bodies.space_id
              AND og.object_type = 'task' AND og.object_id = a_w5_collab_sealed_bodies.work_id
              AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
              AND og.permission IN ('work_read','work_supplement') AND og.revoked_at IS NULL
          )
        )
      )
    )
  );
DROP POLICY IF EXISTS w5_seal_body_insert ON torchling_governance.a_w5_collab_sealed_bodies;
CREATE POLICY w5_seal_body_insert ON torchling_governance.a_w5_collab_sealed_bodies FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_collab_sealed_bodies.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_collab_sealed_bodies.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_collab_sealed_bodies.author_bot_id = nullif(current_setting('app.exec_bot_id', true), '')
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_collab_rounds cr
      WHERE cr.org = a_w5_collab_sealed_bodies.org AND cr.space_id = a_w5_collab_sealed_bodies.space_id
        AND cr.work_id = a_w5_collab_sealed_bodies.work_id AND cr.dispatch_id = a_w5_collab_sealed_bodies.dispatch_id
        AND cr.round_no = a_w5_collab_sealed_bodies.round_no AND cr.state = 'active'
    )
    AND NOT EXISTS (
      SELECT 1 FROM torchling_governance.a_w5_collab_seal_decisions sd
      WHERE sd.org = a_w5_collab_sealed_bodies.org AND sd.space_id = a_w5_collab_sealed_bodies.space_id
        AND sd.work_id = a_w5_collab_sealed_bodies.work_id AND sd.dispatch_id = a_w5_collab_sealed_bodies.dispatch_id
        AND sd.round_no = a_w5_collab_sealed_bodies.round_no AND sd.decision_kind IN ('unseal','switch_public_review')
    )
  );

REVOKE CREATE ON SCHEMA torchling_governance FROM tl_stage_a_migrator;
COMMIT;
