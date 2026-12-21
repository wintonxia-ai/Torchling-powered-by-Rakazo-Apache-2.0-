BEGIN;
SET LOCAL lock_timeout = '4s';
GRANT CREATE ON SCHEMA torchling_governance TO tl_stage_a_migrator;

-- Table 14: a_w5_collab_lineage (1:1 legacy delegation/attempt/child_run mapping & spawn-chain intersection guard)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_collab_lineage (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  work_id uuid NOT NULL,
  dispatch_id text NOT NULL,
  round_no int NOT NULL CHECK (round_no BETWEEN 1 AND 3),
  slot_key text NOT NULL,
  legacy_part_key text NOT NULL CHECK (legacy_part_key ~ '^r[1-3]__[a-z0-9][a-z0-9_-]{0,58}$'),
  legacy_delegation_id uuid NOT NULL,
  legacy_attempt_id uuid NOT NULL,
  legacy_attempt_no int NOT NULL CHECK (legacy_attempt_no > 0),
  child_run_id text NOT NULL,
  actor_bot_id text NOT NULL CHECK (actor_bot_id = btrim(actor_bot_id) AND actor_bot_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  run_role text NOT NULL CHECK (run_role IN ('explorer','author','red','blue','evaluator','arbiter','verifier','reviewer','specialist')),
  position_version text NOT NULL,
  artifact_ref text NOT NULL,
  artifact_version text NOT NULL,
  artifact_digest text NOT NULL CHECK (artifact_digest ~ '^[0-9a-f]{64}$'),
  author_bot_ids text[] NOT NULL CHECK (cardinality(author_bot_ids) >= 1),
  spawn_chain_bot_ids text[] NOT NULL,
  dispute_id text,
  dispute_party_bot_ids text[] NOT NULL,
  lineage_verified boolean NOT NULL,
  is_current_attempt boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, space_id, child_run_id),
  UNIQUE (org, space_id, work_id, dispatch_id, round_no, slot_key, legacy_delegation_id, legacy_attempt_id),
  FOREIGN KEY (org, space_id, work_id, dispatch_id, round_no)
    REFERENCES torchling_governance.a_w5_collab_rounds(org, space_id, work_id, dispatch_id, round_no) ON DELETE RESTRICT,
  FOREIGN KEY (org, space_id, work_id, legacy_delegation_id, actor_bot_id)
    REFERENCES torchling_governance.a_work_delegations(org, space_id, work_id, id, member_bot_id) ON DELETE RESTRICT,
  FOREIGN KEY (legacy_delegation_id, legacy_attempt_no)
    REFERENCES torchling_governance.a_work_delegation_attempts(delegation_id, attempt_no) ON DELETE RESTRICT,
  FOREIGN KEY (legacy_attempt_id)
    REFERENCES torchling_governance.a_work_delegation_attempts(id) ON DELETE RESTRICT,
  CHECK (legacy_part_key = 'r' || round_no::text || '__' || slot_key),
  CHECK (
    run_role NOT IN ('evaluator','verifier','reviewer','arbiter')
    OR (lineage_verified IS TRUE AND NOT (actor_bot_id = ANY(author_bot_ids)) AND NOT (spawn_chain_bot_ids && author_bot_ids))
  ),
  CHECK (
    run_role <> 'arbiter'
    OR (lineage_verified IS TRUE AND dispute_id IS NOT NULL AND cardinality(dispute_party_bot_ids) >= 2
      AND cardinality(array_remove(dispute_party_bot_ids, NULL)) = cardinality(dispute_party_bot_ids)
      AND NOT ('' = ANY(dispute_party_bot_ids))
      AND NOT (actor_bot_id = ANY(dispute_party_bot_ids))
      AND NOT (actor_bot_id = ANY(spawn_chain_bot_ids))
      AND NOT (spawn_chain_bot_ids && dispute_party_bot_ids))
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS a_w5_lineage_one_current_slot
  ON torchling_governance.a_w5_collab_lineage (org, space_id, work_id, dispatch_id, round_no, slot_key)
  WHERE is_current_attempt IS TRUE;
ALTER TABLE torchling_governance.a_w5_collab_lineage OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_collab_lineage ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_collab_lineage FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_collab_lineage FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT, UPDATE (is_current_attempt) ON torchling_governance.a_w5_collab_lineage TO rakazo_app;
DROP POLICY IF EXISTS w5_lineage_read ON torchling_governance.a_w5_collab_lineage;
CREATE POLICY w5_lineage_read ON torchling_governance.a_w5_collab_lineage FOR SELECT TO rakazo_app
  USING (
    a_w5_collab_lineage.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_collab_lineage.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.work_orders wo
      WHERE wo.org = a_w5_collab_lineage.org AND wo.space_id = a_w5_collab_lineage.space_id
        AND wo.id = a_w5_collab_lineage.work_id
        AND (wo.creator_id = nullif(current_setting('app.user_id', true), '')
          OR wo.reviewer_id = nullif(current_setting('app.user_id', true), ''))
    )
  );
DROP POLICY IF EXISTS w5_lineage_insert ON torchling_governance.a_w5_collab_lineage;
CREATE POLICY w5_lineage_insert ON torchling_governance.a_w5_collab_lineage FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_collab_lineage.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_collab_lineage.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.a_work_delegations wd
      JOIN torchling_governance.a_work_delegation_attempts da
        ON da.delegation_id = wd.id AND da.id = a_w5_collab_lineage.legacy_attempt_id
      WHERE wd.org = a_w5_collab_lineage.org AND wd.space_id = a_w5_collab_lineage.space_id
        AND wd.work_id = a_w5_collab_lineage.work_id AND wd.id = a_w5_collab_lineage.legacy_delegation_id
        AND wd.dispatch_id = a_w5_collab_lineage.dispatch_id AND wd.part_key = a_w5_collab_lineage.legacy_part_key
        AND wd.member_bot_id = a_w5_collab_lineage.actor_bot_id
        AND da.attempt_no = a_w5_collab_lineage.legacy_attempt_no AND da.child_run_id = a_w5_collab_lineage.child_run_id
        AND (
          (a_w5_collab_lineage.run_role IN ('explorer','red','blue','specialist') AND wd.run_role = 'specialist')
          OR (a_w5_collab_lineage.run_role = 'author' AND wd.run_role = 'author')
          OR (a_w5_collab_lineage.run_role IN ('verifier','evaluator') AND wd.run_role = 'verifier')
          OR (a_w5_collab_lineage.run_role IN ('reviewer','arbiter') AND wd.run_role = 'reviewer')
        )
    )
    AND NOT EXISTS (SELECT 1 FROM unnest(a_w5_collab_lineage.author_bot_ids) AS x WHERE x IS NULL OR x <> btrim(x) OR x !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$')
    AND NOT EXISTS (SELECT 1 FROM unnest(a_w5_collab_lineage.spawn_chain_bot_ids) AS x WHERE x IS NULL OR x <> btrim(x) OR x !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$')
    AND NOT EXISTS (SELECT 1 FROM unnest(a_w5_collab_lineage.dispute_party_bot_ids) AS p WHERE p IS NULL OR p <> btrim(p) OR p !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$')
    AND (a_w5_collab_lineage.run_role <> 'arbiter' OR (SELECT count(DISTINCT p) FROM unnest(a_w5_collab_lineage.dispute_party_bot_ids) AS p) >= 2)
    AND EXISTS (
      SELECT 1 FROM torchling_governance.work_orders wo
      WHERE wo.org = a_w5_collab_lineage.org AND wo.space_id = a_w5_collab_lineage.space_id
        AND wo.id = a_w5_collab_lineage.work_id AND wo.creator_id = nullif(current_setting('app.user_id', true), '')
    )
  );
DROP POLICY IF EXISTS w5_lineage_retire ON torchling_governance.a_w5_collab_lineage;
CREATE POLICY w5_lineage_retire ON torchling_governance.a_w5_collab_lineage FOR UPDATE TO rakazo_app
  USING (
    a_w5_collab_lineage.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_collab_lineage.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_collab_lineage.is_current_attempt IS TRUE
    AND EXISTS (
      SELECT 1 FROM torchling_governance.work_orders wo
      WHERE wo.org = a_w5_collab_lineage.org AND wo.space_id = a_w5_collab_lineage.space_id
        AND wo.id = a_w5_collab_lineage.work_id AND wo.creator_id = nullif(current_setting('app.user_id', true), '')
    )
  )
  WITH CHECK (
    a_w5_collab_lineage.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_collab_lineage.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_w5_collab_lineage.is_current_attempt IS FALSE
  );

-- Table 15: a_w5_collab_board_items (shared state board, optimistic claim, unsealed refs only)
CREATE TABLE IF NOT EXISTS torchling_governance.a_w5_collab_board_items (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  space_id text NOT NULL,
  work_id uuid NOT NULL,
  dispatch_id text NOT NULL,
  round_no int NOT NULL CHECK (round_no BETWEEN 1 AND 3),
  slot_key text NOT NULL,
  title text NOT NULL,
  depends_on_slots text[] NOT NULL DEFAULT '{}',
  input_version_digest text NOT NULL CHECK (input_version_digest ~ '^[0-9a-f]{64}$'),
  claimed_by_bot_id text,
  claimed_at timestamptz,
  board_version int NOT NULL DEFAULT 1 CHECK (board_version > 0),
  state text NOT NULL CHECK (state IN ('ready','claimed','blocked','done','needs_reverify')),
  unsealed_decision_id uuid,
  unsealed_output_ref text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, space_id, work_id, dispatch_id, round_no, slot_key),
  FOREIGN KEY (org, space_id, work_id, dispatch_id, round_no)
    REFERENCES torchling_governance.a_w5_collab_rounds(org, space_id, work_id, dispatch_id, round_no) ON DELETE RESTRICT,
  FOREIGN KEY (org, space_id, work_id, dispatch_id, round_no, unsealed_decision_id)
    REFERENCES torchling_governance.a_w5_collab_seal_decisions(org, space_id, work_id, dispatch_id, round_no, id) ON DELETE RESTRICT,
  CHECK ((state = 'claimed') = (claimed_by_bot_id IS NOT NULL)),
  CHECK ((unsealed_output_ref IS NULL) OR (unsealed_decision_id IS NOT NULL))
);
ALTER TABLE torchling_governance.a_w5_collab_board_items OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_w5_collab_board_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_w5_collab_board_items FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_w5_collab_board_items FROM PUBLIC, rakazo_app, rakazo_stage_a_billing, rakazo_stage_a_evolution;
GRANT SELECT, INSERT, UPDATE (input_version_digest, claimed_by_bot_id, claimed_at, board_version, state, unsealed_decision_id, unsealed_output_ref, updated_at)
  ON torchling_governance.a_w5_collab_board_items TO rakazo_app;
DROP POLICY IF EXISTS w5_board_read ON torchling_governance.a_w5_collab_board_items;
CREATE POLICY w5_board_read ON torchling_governance.a_w5_collab_board_items FOR SELECT TO rakazo_app
  USING (
    a_w5_collab_board_items.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_collab_board_items.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (
      EXISTS (
        SELECT 1 FROM torchling_governance.work_orders wo
        WHERE wo.org = a_w5_collab_board_items.org AND wo.space_id = a_w5_collab_board_items.space_id
          AND wo.id = a_w5_collab_board_items.work_id
          AND (wo.creator_id = nullif(current_setting('app.user_id', true), '')
            OR wo.reviewer_id = nullif(current_setting('app.user_id', true), ''))
      )
      OR EXISTS (
        SELECT 1 FROM torchling_governance.a_w5_object_grants og
        WHERE og.org = a_w5_collab_board_items.org AND og.space_id = a_w5_collab_board_items.space_id
          AND og.object_type = 'task' AND og.object_id = a_w5_collab_board_items.work_id
          AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
          AND og.permission = 'work_read' AND og.revoked_at IS NULL
      )
    )
  );
DROP POLICY IF EXISTS w5_board_write ON torchling_governance.a_w5_collab_board_items;
CREATE POLICY w5_board_write ON torchling_governance.a_w5_collab_board_items FOR INSERT TO rakazo_app
  WITH CHECK (
    a_w5_collab_board_items.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_collab_board_items.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.work_orders wo
      WHERE wo.org = a_w5_collab_board_items.org AND wo.space_id = a_w5_collab_board_items.space_id
        AND wo.id = a_w5_collab_board_items.work_id AND wo.creator_id = nullif(current_setting('app.user_id', true), '')
    )
  );
DROP POLICY IF EXISTS w5_board_update ON torchling_governance.a_w5_collab_board_items;
CREATE POLICY w5_board_update ON torchling_governance.a_w5_collab_board_items FOR UPDATE TO rakazo_app
  USING (
    a_w5_collab_board_items.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_collab_board_items.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND EXISTS (
      SELECT 1 FROM torchling_governance.work_orders wo
      WHERE wo.org = a_w5_collab_board_items.org AND wo.space_id = a_w5_collab_board_items.space_id
        AND wo.id = a_w5_collab_board_items.work_id AND wo.creator_id = nullif(current_setting('app.user_id', true), '')
    )
  )
  WITH CHECK (
    a_w5_collab_board_items.org = nullif(current_setting('app.org_id', true), '')
    AND a_w5_collab_board_items.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
  );

REVOKE CREATE ON SCHEMA torchling_governance FROM tl_stage_a_migrator;
COMMIT;
