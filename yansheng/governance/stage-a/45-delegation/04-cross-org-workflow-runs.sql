BEGIN;
SET LOCAL search_path = torchling_governance;
GRANT USAGE ON SCHEMA torchling_governance TO tl_stage_a_migrator;
CREATE TABLE IF NOT EXISTS a_cross_org_workflow_runs (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  workflow_id uuid NOT NULL,
  workflow_auth_version int NOT NULL CHECK (workflow_auth_version > 0),
  graph_digest text NOT NULL CHECK (graph_digest ~ '^[0-9a-f]{64}$'),
  effective_auth_version int NOT NULL CHECK (effective_auth_version >= workflow_auth_version),
  effective_graph_digest text NOT NULL CHECK (effective_graph_digest ~ '^[0-9a-f]{64}$'),
  graph_snapshot jsonb NOT NULL,
  starter_user_id text NOT NULL,
  starter_space_id text NOT NULL,
  starter_bot_id text,
  start_node_id text NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  active_node_ids text[] NOT NULL,
  completed_node_ids text[] NOT NULL DEFAULT ARRAY[]::text[],
  state text NOT NULL CHECK (state IN ('running','waiting_review','paused_by_revoke','completed','cancelled')),
  pause_reason text CHECK (pause_reason IS NULL OR pause_reason IN ('workflow_paused','edge_disconnected','artifact_revoked','space_unavailable')),
  artifact_status text NOT NULL DEFAULT 'none' CHECK (artifact_status IN ('none','attached','revoked')),
  artifact_revoked_at timestamptz,
  revision int NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, id),
  FOREIGN KEY (org, workflow_id) REFERENCES torchling_governance.a_cross_org_workflows(org, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS a_cross_org_workflow_runs_idx0 ON a_cross_org_workflow_runs (org, workflow_id, id);
ALTER TABLE a_cross_org_workflow_runs OWNER TO tl_stage_a_migrator;
ALTER TABLE a_cross_org_workflow_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_cross_org_workflow_runs FORCE ROW LEVEL SECURITY;
REVOKE ALL ON a_cross_org_workflow_runs FROM PUBLIC,rakazo_app,rakazo_stage_a_billing,rakazo_stage_a_evolution;
GRANT SELECT, INSERT, UPDATE (effective_auth_version, effective_graph_digest, active_node_ids, completed_node_ids, state, pause_reason, artifact_status, artifact_revoked_at, revision, updated_at) ON a_cross_org_workflow_runs TO rakazo_app;
DROP POLICY IF EXISTS cwf_run_read ON a_cross_org_workflow_runs;
CREATE POLICY cwf_run_read ON a_cross_org_workflow_runs FOR SELECT TO rakazo_app USING (
  a_cross_org_workflow_runs.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_workflows w
    JOIN public.member m ON m."organizationId" = w.org AND m."userId" = nullif(current_setting('app.user_id', true), '')
    JOIN public."user" u ON u.id = m."userId" AND u."deactivatedAt" IS NULL
    WHERE w.org = a_cross_org_workflow_runs.org AND w.id = a_cross_org_workflow_runs.workflow_id
      AND (
        m.role IN ('owner','admin')
        OR a_cross_org_workflow_runs.starter_user_id = m."userId"
        OR EXISTS (SELECT 1 FROM unnest(w.involved_space_ids) AS sid(space_id) WHERE ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = w.org AND ao.space_id = sid.space_id AND ao.owner_id = m."userId" AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = w.org AND smo."spaceId" = sid.space_id AND smo."userId" = m."userId" AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) ))
        OR EXISTS (SELECT 1 FROM public.space_members sm WHERE sm."organizationId" = w.org AND sm."userId" = m."userId" AND sm."spaceId" = ANY(w.involved_space_ids))
      )
  )
);
DROP POLICY IF EXISTS cwf_run_insert ON a_cross_org_workflow_runs;
CREATE POLICY cwf_run_insert ON a_cross_org_workflow_runs FOR INSERT TO rakazo_app WITH CHECK (
  a_cross_org_workflow_runs.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND a_cross_org_workflow_runs.starter_user_id = nullif(current_setting('app.user_id', true), '')
  AND a_cross_org_workflow_runs.state = 'running' AND a_cross_org_workflow_runs.revision = 1
  AND a_cross_org_workflow_runs.active_node_ids = ARRAY[a_cross_org_workflow_runs.start_node_id]
  AND cardinality(a_cross_org_workflow_runs.completed_node_ids) = 0
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_workflows w
    CROSS JOIN LATERAL jsonb_array_elements(w.canonical_graph_json->'nodes') AS jn(node)
    JOIN public.member m ON m."organizationId" = w.org AND m."userId" = a_cross_org_workflow_runs.starter_user_id
    JOIN public."user" u ON u.id = m."userId" AND u."deactivatedAt" IS NULL
    WHERE w.org = a_cross_org_workflow_runs.org AND w.id = a_cross_org_workflow_runs.workflow_id
      AND w.status = 'active'
      AND w.auth_version = a_cross_org_workflow_runs.workflow_auth_version
      AND w.graph_digest = a_cross_org_workflow_runs.graph_digest
      AND a_cross_org_workflow_runs.effective_auth_version = w.auth_version
      AND a_cross_org_workflow_runs.effective_graph_digest = w.graph_digest
      AND a_cross_org_workflow_runs.graph_snapshot = w.canonical_graph_json
      AND jn.node->>'nodeId' = a_cross_org_workflow_runs.start_node_id
      AND jn.node->>'spaceId' = a_cross_org_workflow_runs.starter_space_id
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(w.canonical_graph_json->'edges') AS je(edge) WHERE je.edge->>'toNodeId' = a_cross_org_workflow_runs.start_node_id)
      AND (
        a_cross_org_workflow_runs.starter_bot_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.bots sb
          JOIN public.spaces ssp ON ssp.id = sb."spaceId" AND ssp."organizationId" = w.org
          WHERE sb.id = a_cross_org_workflow_runs.starter_bot_id
            AND sb."spaceId" = a_cross_org_workflow_runs.starter_space_id
            AND sb."archivedAt" IS NULL AND ssp."pausedAt" IS NULL AND ssp."deletingAt" IS NULL
            AND (
              EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao WHERE ao.org = w.org AND ao.space_id = sb."spaceId" AND ao.leader = sb.id AND ao.owner_id = m."userId")
              OR (
                NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sb."spaceId")
                AND (sb."userId" = m."userId" OR ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = w.org AND ao.space_id = sb."spaceId" AND ao.owner_id = m."userId" AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = w.org AND smo."spaceId" = sb."spaceId" AND smo."userId" = m."userId" AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) ) OR m.role IN ('owner','admin'))
              )
            )
        )
      )
      AND (
        m.role IN ('owner','admin')
        OR (
          COALESCE(jn.node->'initiatorPolicy'->>'mode', 'start_space_members') = 'start_space_members'
          AND EXISTS (SELECT 1 FROM public.space_members sm WHERE sm."organizationId" = w.org AND sm."userId" = m."userId" AND sm."spaceId" = a_cross_org_workflow_runs.starter_space_id)
        )
        OR (
          jn.node->'initiatorPolicy'->>'mode' = 'designated_principals'
          AND (
            (a_cross_org_workflow_runs.starter_bot_id IS NULL AND (jn.node->'initiatorPolicy'->'principalIds') ? m."userId")
            OR (a_cross_org_workflow_runs.starter_bot_id IS NOT NULL AND (jn.node->'initiatorPolicy'->'principalIds') ? a_cross_org_workflow_runs.starter_bot_id)
          )
        )
      )
  )
);
DROP POLICY IF EXISTS cwf_run_update ON a_cross_org_workflow_runs;
CREATE POLICY cwf_run_update ON a_cross_org_workflow_runs FOR UPDATE TO rakazo_app USING (
  a_cross_org_workflow_runs.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND a_cross_org_workflow_runs.state NOT IN ('completed','cancelled')
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_workflows w
    JOIN public.member m ON m."organizationId" = w.org AND m."userId" = nullif(current_setting('app.user_id', true), '')
    JOIN public."user" u ON u.id = m."userId" AND u."deactivatedAt" IS NULL
    WHERE w.org = a_cross_org_workflow_runs.org AND w.id = a_cross_org_workflow_runs.workflow_id
      AND (
        m.role IN ('owner','admin')
        OR a_cross_org_workflow_runs.starter_user_id = m."userId"
        OR EXISTS (SELECT 1 FROM unnest(w.involved_space_ids) AS sid(space_id) WHERE ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = w.org AND ao.space_id = sid.space_id AND ao.owner_id = m."userId" AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = w.org AND smo."spaceId" = sid.space_id AND smo."userId" = m."userId" AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) ))
        OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(a_cross_org_workflow_runs.graph_snapshot->'nodes') AS jn(node)
          JOIN public.space_members sm ON sm."organizationId" = w.org AND sm."userId" = m."userId" AND sm."spaceId" = jn.node->>'spaceId'
          WHERE (jn.node->>'nodeId') = ANY(a_cross_org_workflow_runs.active_node_ids)
        )
      )
  )
) WITH CHECK (
  a_cross_org_workflow_runs.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND a_cross_org_workflow_runs.revision > 1
  AND (a_cross_org_workflow_runs.state <> 'completed' OR cardinality(a_cross_org_workflow_runs.active_node_ids) = 0)
  AND (a_cross_org_workflow_runs.state <> 'paused_by_revoke' OR a_cross_org_workflow_runs.pause_reason IS NOT NULL)
  AND (
    a_cross_org_workflow_runs.state NOT IN ('running','waiting_review')
    OR EXISTS (
      SELECT 1 FROM torchling_governance.a_cross_org_workflows w
      WHERE w.org = a_cross_org_workflow_runs.org AND w.id = a_cross_org_workflow_runs.workflow_id
        AND w.status = 'active'
        AND w.auth_version = a_cross_org_workflow_runs.effective_auth_version
        AND w.graph_digest = a_cross_org_workflow_runs.effective_graph_digest
    )
  )
);
CREATE TABLE IF NOT EXISTS a_cross_org_run_master_payloads (
  org text NOT NULL,
  run_id uuid NOT NULL,
  starter_user_id text NOT NULL,
  starter_space_id text NOT NULL,
  master_payload_json jsonb NOT NULL,
  artifact_scope jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org, run_id),
  FOREIGN KEY (org, run_id) REFERENCES torchling_governance.a_cross_org_workflow_runs(org, id) ON DELETE RESTRICT
);
ALTER TABLE a_cross_org_run_master_payloads OWNER TO tl_stage_a_migrator;
ALTER TABLE a_cross_org_run_master_payloads ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_cross_org_run_master_payloads FORCE ROW LEVEL SECURITY;
REVOKE ALL ON a_cross_org_run_master_payloads FROM PUBLIC,rakazo_app,rakazo_stage_a_billing,rakazo_stage_a_evolution;
GRANT SELECT, INSERT ON a_cross_org_run_master_payloads TO rakazo_app;
DROP POLICY IF EXISTS cwf_master_payload_read ON a_cross_org_run_master_payloads;
CREATE POLICY cwf_master_payload_read ON a_cross_org_run_master_payloads FOR SELECT TO rakazo_app USING (
  a_cross_org_run_master_payloads.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_workflow_runs r
    JOIN public.member m ON m."organizationId" = r.org AND m."userId" = nullif(current_setting('app.user_id', true), '')
    JOIN public."user" u ON u.id = m."userId" AND u."deactivatedAt" IS NULL
    WHERE r.org = a_cross_org_run_master_payloads.org AND r.id = a_cross_org_run_master_payloads.run_id
      AND (
        m.role IN ('owner','admin')
        OR a_cross_org_run_master_payloads.starter_user_id = m."userId"
        OR ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = a_cross_org_run_master_payloads.org AND ao.space_id = a_cross_org_run_master_payloads.starter_space_id AND ao.owner_id = m."userId" AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = a_cross_org_run_master_payloads.org AND smo."spaceId" = a_cross_org_run_master_payloads.starter_space_id AND smo."userId" = m."userId" AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) )
        OR EXISTS (SELECT 1 FROM public.space_members sm WHERE sm."organizationId" = r.org AND sm."spaceId" = a_cross_org_run_master_payloads.starter_space_id AND sm."userId" = m."userId")
      )
  )
);
DROP POLICY IF EXISTS cwf_master_payload_insert ON a_cross_org_run_master_payloads;
CREATE POLICY cwf_master_payload_insert ON a_cross_org_run_master_payloads FOR INSERT TO rakazo_app WITH CHECK (
  a_cross_org_run_master_payloads.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND a_cross_org_run_master_payloads.starter_user_id = nullif(current_setting('app.user_id', true), '')
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_workflow_runs r
    WHERE r.org = a_cross_org_run_master_payloads.org
      AND r.id = a_cross_org_run_master_payloads.run_id
      AND r.starter_user_id = a_cross_org_run_master_payloads.starter_user_id
      AND r.starter_space_id = a_cross_org_run_master_payloads.starter_space_id
  )
);
CREATE TABLE IF NOT EXISTS a_cross_org_run_deliveries (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  workflow_id uuid NOT NULL,
  run_id uuid NOT NULL,
  workflow_auth_version int NOT NULL CHECK (workflow_auth_version > 0),
  graph_digest text NOT NULL CHECK (graph_digest ~ '^[0-9a-f]{64}$'),
  edge_id text NOT NULL,
  from_node_id text NOT NULL,
  to_node_id text NOT NULL,
  source_space_id text NOT NULL,
  target_space_id text NOT NULL CHECK (source_space_id <> target_space_id),
  idempotency_key uuid NOT NULL,
  allowed_fields text[] NOT NULL,
  require_review boolean NOT NULL DEFAULT false,
  approval_state text NOT NULL CHECK (approval_state IN ('not_required','pending','approved','rejected')),
  approved_by text,
  approved_at timestamptz,
  delivery_state text NOT NULL CHECK (delivery_state IN ('pending_review','delivered','superseded_any','paused_by_revoke','cancelled')),
  hop_chain text[] NOT NULL DEFAULT ARRAY[]::text[] CHECK (cardinality(hop_chain) <= 3),
  actor_user_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, id),
  UNIQUE (org, run_id, edge_id, idempotency_key),
  FOREIGN KEY (org, run_id) REFERENCES torchling_governance.a_cross_org_workflow_runs(org, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS a_cross_org_run_deliveries_idx0 ON a_cross_org_run_deliveries (org, workflow_id, run_id, id);
ALTER TABLE a_cross_org_run_deliveries OWNER TO tl_stage_a_migrator;
ALTER TABLE a_cross_org_run_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_cross_org_run_deliveries FORCE ROW LEVEL SECURITY;
REVOKE ALL ON a_cross_org_run_deliveries FROM PUBLIC,rakazo_app,rakazo_stage_a_billing,rakazo_stage_a_evolution;
GRANT SELECT, INSERT, UPDATE (approval_state, approved_by, approved_at, delivery_state, updated_at) ON a_cross_org_run_deliveries TO rakazo_app;
DROP POLICY IF EXISTS cwf_delivery_read ON a_cross_org_run_deliveries;
CREATE POLICY cwf_delivery_read ON a_cross_org_run_deliveries FOR SELECT TO rakazo_app USING (
  a_cross_org_run_deliveries.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_workflows w
    JOIN public.member m ON m."organizationId" = w.org AND m."userId" = nullif(current_setting('app.user_id', true), '')
    JOIN public."user" u ON u.id = m."userId" AND u."deactivatedAt" IS NULL
    WHERE w.org = a_cross_org_run_deliveries.org AND w.id = a_cross_org_run_deliveries.workflow_id
      AND (
        m.role IN ('owner','admin')
        OR EXISTS (SELECT 1 FROM unnest(w.involved_space_ids) AS sid(space_id) WHERE ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = w.org AND ao.space_id = sid.space_id AND ao.owner_id = m."userId" AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = w.org AND smo."spaceId" = sid.space_id AND smo."userId" = m."userId" AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) ))
        OR EXISTS (SELECT 1 FROM public.space_members sm WHERE sm."organizationId" = w.org AND sm."userId" = m."userId" AND sm."spaceId" IN (a_cross_org_run_deliveries.source_space_id, a_cross_org_run_deliveries.target_space_id))
      )
  )
);
DROP POLICY IF EXISTS cwf_delivery_insert ON a_cross_org_run_deliveries;
CREATE POLICY cwf_delivery_insert ON a_cross_org_run_deliveries FOR INSERT TO rakazo_app WITH CHECK (
  a_cross_org_run_deliveries.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND a_cross_org_run_deliveries.actor_user_id = nullif(current_setting('app.user_id', true), '')
  AND a_cross_org_run_deliveries.approved_by IS NULL AND a_cross_org_run_deliveries.approved_at IS NULL
  AND (
    (a_cross_org_run_deliveries.require_review IS TRUE AND a_cross_org_run_deliveries.delivery_state = 'pending_review' AND a_cross_org_run_deliveries.approval_state = 'pending')
    OR (a_cross_org_run_deliveries.require_review IS FALSE AND a_cross_org_run_deliveries.delivery_state = 'delivered' AND a_cross_org_run_deliveries.approval_state = 'not_required')
    OR (a_cross_org_run_deliveries.delivery_state = 'superseded_any' AND a_cross_org_run_deliveries.approval_state = CASE WHEN a_cross_org_run_deliveries.require_review THEN 'pending' ELSE 'not_required' END)
  )
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_workflow_runs r
    JOIN torchling_governance.a_cross_org_workflows w ON w.org = r.org AND w.id = r.workflow_id AND w.status = 'active'
    JOIN torchling_governance.a_cross_space_edge_grants g
      ON g.org = w.org AND g.workflow_id = w.id AND g.workflow_auth_version = w.auth_version AND g.graph_digest = w.graph_digest
     AND g.edge_id = a_cross_org_run_deliveries.edge_id
     AND g.source_space_id = a_cross_org_run_deliveries.source_space_id
     AND g.target_space_id = a_cross_org_run_deliveries.target_space_id
     AND g.require_review = a_cross_org_run_deliveries.require_review
     AND g.allowed_fields = a_cross_org_run_deliveries.allowed_fields
    CROSS JOIN LATERAL jsonb_array_elements(r.graph_snapshot->'edges') AS je(edge)
    JOIN LATERAL jsonb_array_elements(r.graph_snapshot->'nodes') AS jsrc(node) ON jsrc.node->>'nodeId' = je.edge->>'fromNodeId'
    JOIN LATERAL jsonb_array_elements(r.graph_snapshot->'nodes') AS jdst(node) ON jdst.node->>'nodeId' = je.edge->>'toNodeId'
    WHERE r.org = a_cross_org_run_deliveries.org AND r.id = a_cross_org_run_deliveries.run_id
      AND r.workflow_id = a_cross_org_run_deliveries.workflow_id
      AND r.state IN ('running','waiting_review')
      AND a_cross_org_run_deliveries.workflow_auth_version = r.effective_auth_version
      AND a_cross_org_run_deliveries.graph_digest = r.effective_graph_digest
      AND r.effective_auth_version = w.auth_version
      AND r.effective_graph_digest = w.graph_digest
      AND je.edge->>'edgeId' = a_cross_org_run_deliveries.edge_id
      AND je.edge->>'fromNodeId' = a_cross_org_run_deliveries.from_node_id
      AND je.edge->>'toNodeId' = a_cross_org_run_deliveries.to_node_id
      AND jsrc.node->>'spaceId' = a_cross_org_run_deliveries.source_space_id
      AND jdst.node->>'spaceId' = a_cross_org_run_deliveries.target_space_id
      AND a_cross_org_run_deliveries.from_node_id = ANY(r.active_node_ids)
      AND (EXISTS (SELECT 1 FROM public.member ma JOIN public."user" ua ON ua.id = ma."userId" WHERE ma."organizationId" = r.org AND ma."userId" = a_cross_org_run_deliveries.actor_user_id AND ua."deactivatedAt" IS NULL AND ma.role IN ('owner','admin')) OR EXISTS (SELECT 1 FROM public.space_members sm JOIN public.member m ON m."organizationId" = sm."organizationId" AND m."userId" = sm."userId" JOIN public."user" u ON u.id = m."userId" AND u."deactivatedAt" IS NULL WHERE sm."organizationId" = r.org AND sm."userId" = a_cross_org_run_deliveries.actor_user_id AND sm."spaceId" = a_cross_org_run_deliveries.source_space_id))
  )
);
DROP POLICY IF EXISTS cwf_delivery_update ON a_cross_org_run_deliveries;
CREATE POLICY cwf_delivery_update ON a_cross_org_run_deliveries FOR UPDATE TO rakazo_app USING (
  a_cross_org_run_deliveries.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND a_cross_org_run_deliveries.delivery_state IN ('pending_review','paused_by_revoke')
  AND (
    EXISTS (SELECT 1 FROM public.member ma JOIN public."user" ua ON ua.id = ma."userId" WHERE ma."organizationId" = a_cross_org_run_deliveries.org AND ma."userId" = nullif(current_setting('app.user_id', true), '') AND ua."deactivatedAt" IS NULL AND ma.role IN ('owner','admin'))
    OR EXISTS (
      SELECT 1 FROM torchling_governance.a_cross_org_workflows w
      WHERE w.org = a_cross_org_run_deliveries.org AND w.id = a_cross_org_run_deliveries.workflow_id
        AND EXISTS (SELECT 1 FROM unnest(w.involved_space_ids) AS sid(space_id) WHERE ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = w.org AND ao.space_id = sid.space_id AND ao.owner_id = nullif(current_setting('app.user_id', true), '') AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = w.org AND smo."spaceId" = sid.space_id AND smo."userId" = nullif(current_setting('app.user_id', true), '') AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) ))
    )
  )
) WITH CHECK (
  a_cross_org_run_deliveries.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND (
    (
      a_cross_org_run_deliveries.approval_state IN ('approved','rejected')
      AND a_cross_org_run_deliveries.approved_by = nullif(current_setting('app.user_id', true), '')
      AND a_cross_org_run_deliveries.approved_at IS NOT NULL
      AND (
        (a_cross_org_run_deliveries.approval_state = 'approved' AND a_cross_org_run_deliveries.delivery_state = 'delivered')
        OR (a_cross_org_run_deliveries.approval_state = 'rejected' AND a_cross_org_run_deliveries.delivery_state = 'cancelled')
      )
      AND (( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = a_cross_org_run_deliveries.org AND ao.space_id = a_cross_org_run_deliveries.target_space_id AND ao.owner_id = a_cross_org_run_deliveries.approved_by AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = a_cross_org_run_deliveries.org AND smo."spaceId" = a_cross_org_run_deliveries.target_space_id AND smo."userId" = a_cross_org_run_deliveries.approved_by AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) ) OR EXISTS (SELECT 1 FROM public.member ma JOIN public."user" ua ON ua.id = ma."userId" WHERE ma."organizationId" = a_cross_org_run_deliveries.org AND ma."userId" = a_cross_org_run_deliveries.approved_by AND ua."deactivatedAt" IS NULL AND ma.role IN ('owner','admin')))
      AND EXISTS (
        SELECT 1 FROM torchling_governance.a_cross_org_workflow_runs r
        JOIN torchling_governance.a_cross_org_workflows w ON w.org = r.org AND w.id = r.workflow_id AND w.status = 'active'
        JOIN torchling_governance.a_cross_space_edge_grants g
          ON g.org = w.org AND g.workflow_id = w.id AND g.edge_id = a_cross_org_run_deliveries.edge_id
         AND g.workflow_auth_version = w.auth_version AND g.graph_digest = w.graph_digest
        WHERE r.org = a_cross_org_run_deliveries.org AND r.id = a_cross_org_run_deliveries.run_id
          AND r.state IN ('running','waiting_review')
          AND a_cross_org_run_deliveries.workflow_auth_version = r.effective_auth_version
          AND a_cross_org_run_deliveries.graph_digest = r.effective_graph_digest
          AND r.effective_auth_version = w.auth_version
          AND r.effective_graph_digest = w.graph_digest
      )
    )
    OR (
      a_cross_org_run_deliveries.approval_state = 'pending'
      AND a_cross_org_run_deliveries.approved_by IS NULL AND a_cross_org_run_deliveries.approved_at IS NULL
      AND a_cross_org_run_deliveries.delivery_state IN ('paused_by_revoke','cancelled','pending_review')
      AND EXISTS (
        SELECT 1 FROM torchling_governance.a_cross_org_workflows w
        WHERE w.org = a_cross_org_run_deliveries.org AND w.id = a_cross_org_run_deliveries.workflow_id
          AND (
            a_cross_org_run_deliveries.delivery_state <> 'pending_review'
            OR EXISTS (
              SELECT 1 FROM torchling_governance.a_cross_org_workflow_runs r
              JOIN torchling_governance.a_cross_space_edge_grants g
                ON g.org = w.org AND g.workflow_id = w.id AND g.edge_id = a_cross_org_run_deliveries.edge_id
               AND g.workflow_auth_version = w.auth_version AND g.graph_digest = w.graph_digest
              WHERE r.org = a_cross_org_run_deliveries.org AND r.id = a_cross_org_run_deliveries.run_id
                AND w.status = 'active' AND r.state IN ('running','waiting_review')
                AND a_cross_org_run_deliveries.workflow_auth_version = r.effective_auth_version
                AND a_cross_org_run_deliveries.graph_digest = r.effective_graph_digest
                AND r.effective_auth_version = w.auth_version AND r.effective_graph_digest = w.graph_digest
            )
          )
          AND (EXISTS (SELECT 1 FROM public.member ma JOIN public."user" ua ON ua.id = ma."userId" WHERE ma."organizationId" = w.org AND ma."userId" = nullif(current_setting('app.user_id', true), '') AND ua."deactivatedAt" IS NULL AND ma.role IN ('owner','admin')) OR EXISTS (SELECT 1 FROM unnest(w.involved_space_ids) AS sid(space_id) WHERE ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = w.org AND ao.space_id = sid.space_id AND ao.owner_id = nullif(current_setting('app.user_id', true), '') AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = w.org AND smo."spaceId" = sid.space_id AND smo."userId" = nullif(current_setting('app.user_id', true), '') AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) )))
      )
    )
  )
);
CREATE TABLE IF NOT EXISTS a_cross_org_run_delivery_payloads (
  org text NOT NULL,
  delivery_id uuid NOT NULL,
  source_space_id text NOT NULL,
  target_space_id text NOT NULL CHECK (source_space_id <> target_space_id),
  delivered_payload_json jsonb NOT NULL,
  artifact_version int,
  artifact_hash text CHECK (artifact_hash IS NULL OR artifact_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org, delivery_id),
  FOREIGN KEY (org, delivery_id) REFERENCES torchling_governance.a_cross_org_run_deliveries(org, id) ON DELETE RESTRICT
);
ALTER TABLE a_cross_org_run_delivery_payloads OWNER TO tl_stage_a_migrator;
ALTER TABLE a_cross_org_run_delivery_payloads ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_cross_org_run_delivery_payloads FORCE ROW LEVEL SECURITY;
REVOKE ALL ON a_cross_org_run_delivery_payloads FROM PUBLIC,rakazo_app,rakazo_stage_a_billing,rakazo_stage_a_evolution;
GRANT SELECT, INSERT ON a_cross_org_run_delivery_payloads TO rakazo_app;
DROP POLICY IF EXISTS cwf_delivery_payload_read ON a_cross_org_run_delivery_payloads;
CREATE POLICY cwf_delivery_payload_read ON a_cross_org_run_delivery_payloads FOR SELECT TO rakazo_app USING (
  a_cross_org_run_delivery_payloads.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_run_deliveries d
    JOIN public.member m ON m."organizationId" = d.org AND m."userId" = nullif(current_setting('app.user_id', true), '')
    JOIN public."user" u ON u.id = m."userId" AND u."deactivatedAt" IS NULL
    WHERE d.org = a_cross_org_run_delivery_payloads.org AND d.id = a_cross_org_run_delivery_payloads.delivery_id
      AND (
        m.role IN ('owner','admin')
        OR EXISTS (SELECT 1 FROM unnest(ARRAY[a_cross_org_run_delivery_payloads.source_space_id, a_cross_org_run_delivery_payloads.target_space_id]) AS ep(space_id) WHERE ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = d.org AND ao.space_id = ep.space_id AND ao.owner_id = m."userId" AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = d.org AND smo."spaceId" = ep.space_id AND smo."userId" = m."userId" AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) ))
        OR EXISTS (SELECT 1 FROM public.space_members sm WHERE sm."organizationId" = d.org AND sm."userId" = m."userId" AND sm."spaceId" IN (a_cross_org_run_delivery_payloads.source_space_id, a_cross_org_run_delivery_payloads.target_space_id))
      )
  )
);
DROP POLICY IF EXISTS cwf_delivery_payload_insert ON a_cross_org_run_delivery_payloads;
CREATE POLICY cwf_delivery_payload_insert ON a_cross_org_run_delivery_payloads FOR INSERT TO rakazo_app WITH CHECK (
  a_cross_org_run_delivery_payloads.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND jsonb_typeof(a_cross_org_run_delivery_payloads.delivered_payload_json) = 'object'
  AND NOT (a_cross_org_run_delivery_payloads.delivered_payload_json ? 'artifact_ref')
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_run_deliveries d
    WHERE d.org = a_cross_org_run_delivery_payloads.org AND d.id = a_cross_org_run_delivery_payloads.delivery_id
      AND d.source_space_id = a_cross_org_run_delivery_payloads.source_space_id
      AND d.target_space_id = a_cross_org_run_delivery_payloads.target_space_id
      AND d.actor_user_id = nullif(current_setting('app.user_id', true), '')
      AND ((a_cross_org_run_delivery_payloads.artifact_version IS NULL AND a_cross_org_run_delivery_payloads.artifact_hash IS NULL) OR 'artifact_ref' = ANY(d.allowed_fields))
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_object_keys(a_cross_org_run_delivery_payloads.delivered_payload_json) AS jk(k)
        WHERE NOT ((CASE WHEN jk.k = 'artifactRef' THEN 'artifact_ref' ELSE jk.k END) = ANY(d.allowed_fields))
      )
  )
);
CREATE TABLE IF NOT EXISTS a_cross_org_run_idempotency (
  org text NOT NULL,
  actor_user_id text NOT NULL,
  run_id uuid NOT NULL,
  action text NOT NULL,
  target_ref text NOT NULL,
  idempotency_key uuid NOT NULL,
  params_digest text NOT NULL CHECK (params_digest ~ '^[0-9a-f]{64}$'),
  result_status int NOT NULL,
  result_json jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org, actor_user_id, run_id, action, target_ref, idempotency_key),
  FOREIGN KEY (org, run_id) REFERENCES torchling_governance.a_cross_org_workflow_runs(org, id) ON DELETE RESTRICT
);
ALTER TABLE a_cross_org_run_idempotency DROP CONSTRAINT IF EXISTS a_cross_org_run_idempotency_action_check,
  ADD CONSTRAINT a_cross_org_run_idempotency_action_check CHECK (action IN ('start','approve','complete_node','cancel_run','resume_run'));
CREATE UNIQUE INDEX IF NOT EXISTS cwf_start_key ON a_cross_org_run_idempotency (org,actor_user_id,target_ref,idempotency_key) WHERE action='start';
ALTER TABLE a_cross_org_run_idempotency OWNER TO tl_stage_a_migrator;
ALTER TABLE a_cross_org_run_idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_cross_org_run_idempotency FORCE ROW LEVEL SECURITY;
REVOKE ALL ON a_cross_org_run_idempotency FROM PUBLIC,rakazo_app,rakazo_stage_a_billing,rakazo_stage_a_evolution;
GRANT SELECT, INSERT ON a_cross_org_run_idempotency TO rakazo_app;
DROP POLICY IF EXISTS cwf_idem_read ON a_cross_org_run_idempotency;
CREATE POLICY cwf_idem_read ON a_cross_org_run_idempotency FOR SELECT TO rakazo_app USING (
  a_cross_org_run_idempotency.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_workflow_runs r
    JOIN public.member m ON m."organizationId" = r.org AND m."userId" = nullif(current_setting('app.user_id', true), '')
    JOIN public."user" u ON u.id = m."userId" AND u."deactivatedAt" IS NULL
    WHERE r.org = a_cross_org_run_idempotency.org AND r.id = a_cross_org_run_idempotency.run_id
      AND (a_cross_org_run_idempotency.actor_user_id = m."userId" OR m.role IN ('owner','admin'))
  )
);
DROP POLICY IF EXISTS cwf_idem_insert ON a_cross_org_run_idempotency;
CREATE POLICY cwf_idem_insert ON a_cross_org_run_idempotency FOR INSERT TO rakazo_app WITH CHECK (
  a_cross_org_run_idempotency.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND a_cross_org_run_idempotency.actor_user_id = nullif(current_setting('app.user_id', true), '')
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_workflow_runs r
    JOIN public.member m ON m."organizationId" = r.org AND m."userId" = a_cross_org_run_idempotency.actor_user_id
    JOIN public."user" u ON u.id = m."userId" AND u."deactivatedAt" IS NULL
    WHERE r.org = a_cross_org_run_idempotency.org AND r.id = a_cross_org_run_idempotency.run_id
      AND (a_cross_org_run_idempotency.action <> 'start' OR (r.starter_user_id = a_cross_org_run_idempotency.actor_user_id AND r.workflow_id::text = a_cross_org_run_idempotency.target_ref))
  )
);
COMMIT;
