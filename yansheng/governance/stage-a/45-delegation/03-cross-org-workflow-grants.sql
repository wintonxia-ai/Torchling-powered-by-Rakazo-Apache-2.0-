BEGIN;
SET LOCAL search_path = torchling_governance;
GRANT USAGE ON SCHEMA torchling_governance TO tl_stage_a_migrator;

CREATE TABLE IF NOT EXISTS a_cross_space_edge_grants (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  workflow_id uuid NOT NULL,
  workflow_auth_version int NOT NULL CHECK (workflow_auth_version > 0),
  graph_digest text NOT NULL CHECK (graph_digest ~ '^[0-9a-f]{64}$'),
  edge_id text NOT NULL CHECK (edge_id ~ '^[a-z0-9][a-z0-9_-]{1,47}$'),
  source_space_id text NOT NULL,
  target_space_id text NOT NULL,
  allowed_fields text[] NOT NULL CHECK (cardinality(allowed_fields) >= 1 AND allowed_fields <@ ARRAY['title','objective','summary','artifact_ref','structured_json']::text[] AND 'title' = ANY(allowed_fields)),
  require_review boolean NOT NULL DEFAULT false,
  contract_text text NOT NULL CHECK (length(btrim(contract_text)) BETWEEN 1 AND 300),
  authorized_by text NOT NULL,
  authorized_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, workflow_id, edge_id),
  CHECK (source_space_id <> target_space_id),
  FOREIGN KEY (org, workflow_id) REFERENCES torchling_governance.a_cross_org_workflows(org, id) ON DELETE CASCADE,
  FOREIGN KEY (source_space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE CASCADE,
  FOREIGN KEY (target_space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS a_cross_space_edge_grants_idx0 ON a_cross_space_edge_grants (org, source_space_id, target_space_id);
CREATE INDEX IF NOT EXISTS a_cross_space_edge_grants_idx1 ON a_cross_space_edge_grants (org, workflow_id);
ALTER TABLE a_cross_space_edge_grants OWNER TO tl_stage_a_migrator;
ALTER TABLE a_cross_space_edge_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_cross_space_edge_grants FORCE ROW LEVEL SECURITY;
REVOKE ALL ON a_cross_space_edge_grants FROM PUBLIC,rakazo_app,rakazo_stage_a_billing,rakazo_stage_a_evolution;
GRANT SELECT, INSERT, DELETE ON a_cross_space_edge_grants TO rakazo_app;
DROP POLICY IF EXISTS cwf_grant_read ON a_cross_space_edge_grants;
CREATE POLICY cwf_grant_read ON a_cross_space_edge_grants FOR SELECT TO rakazo_app USING (
  a_cross_space_edge_grants.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND EXISTS (SELECT 1 FROM torchling_governance.a_cross_org_workflows w WHERE w.org = a_cross_space_edge_grants.org AND w.id = a_cross_space_edge_grants.workflow_id)
);
DROP POLICY IF EXISTS cwf_grant_system_read ON a_cross_space_edge_grants;
CREATE POLICY cwf_grant_system_read ON a_cross_space_edge_grants FOR SELECT TO rakazo_app USING (
public.app_rls_bypass() IS TRUE
);
DROP POLICY IF EXISTS cwf_grant_insert ON a_cross_space_edge_grants;
CREATE POLICY cwf_grant_insert ON a_cross_space_edge_grants FOR INSERT TO rakazo_app WITH CHECK (
  a_cross_space_edge_grants.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND a_cross_space_edge_grants.authorized_by = nullif(current_setting('app.user_id', true), '')
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_workflows w
    CROSS JOIN LATERAL jsonb_array_elements(w.canonical_graph_json->'edges') AS je(edge)
    JOIN LATERAL jsonb_array_elements(w.canonical_graph_json->'nodes') AS jsrc(node) ON jsrc.node->>'nodeId' = je.edge->>'fromNodeId'
    JOIN LATERAL jsonb_array_elements(w.canonical_graph_json->'nodes') AS jdst(node) ON jdst.node->>'nodeId' = je.edge->>'toNodeId'
    WHERE w.org = a_cross_space_edge_grants.org AND w.id = a_cross_space_edge_grants.workflow_id
      AND w.status = 'active' AND w.auth_version = a_cross_space_edge_grants.workflow_auth_version
      AND w.graph_digest = a_cross_space_edge_grants.graph_digest
      AND je.edge->>'edgeId' = a_cross_space_edge_grants.edge_id
      AND jsrc.node->>'spaceId' = a_cross_space_edge_grants.source_space_id
      AND jdst.node->>'spaceId' = a_cross_space_edge_grants.target_space_id
      AND (je.edge->>'requireReview')::boolean = a_cross_space_edge_grants.require_review
      AND je.edge->>'contract' = a_cross_space_edge_grants.contract_text
      AND (SELECT array_agg(f ORDER BY f) FROM jsonb_array_elements_text(je.edge->'allowedFields') AS f)
        = (SELECT array_agg(af ORDER BY af) FROM unnest(a_cross_space_edge_grants.allowed_fields) AS af)
  )
);
DROP POLICY IF EXISTS cwf_grant_delete ON a_cross_space_edge_grants;
CREATE POLICY cwf_grant_delete ON a_cross_space_edge_grants FOR DELETE TO rakazo_app USING (
  a_cross_space_edge_grants.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_workflows w
    WHERE w.org = a_cross_space_edge_grants.org AND w.id = a_cross_space_edge_grants.workflow_id
      AND (
        EXISTS (SELECT 1 FROM public.member ma JOIN public."user" ua ON ua.id = ma."userId" WHERE ma."organizationId" = w.org AND ma."userId" = nullif(current_setting('app.user_id', true), '') AND ua."deactivatedAt" IS NULL AND ma.role IN ('owner','admin'))
        OR EXISTS (SELECT 1 FROM unnest(w.involved_space_ids) AS sid(space_id) WHERE ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = w.org AND ao.space_id = sid.space_id AND ao.owner_id = nullif(current_setting('app.user_id', true), '') AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = w.org AND smo."spaceId" = sid.space_id AND smo."userId" = nullif(current_setting('app.user_id', true), '') AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) ))
      )
  )
);
DROP POLICY IF EXISTS cwf_grant_legacy_import_read ON a_cross_space_edge_grants;
CREATE POLICY cwf_grant_legacy_import_read ON a_cross_space_edge_grants FOR SELECT TO tl_stage_a_migrator USING (
(current_setting('app.cwf_legacy_import', true) = 'on' AND EXISTS (SELECT 1 FROM torchling_governance.a_cross_org_workflows w WHERE w.org = a_cross_space_edge_grants.org AND w.id = a_cross_space_edge_grants.workflow_id AND w.legacy_source_id IS NOT NULL))
);
DROP POLICY IF EXISTS cwf_grant_legacy_import_insert ON a_cross_space_edge_grants;
CREATE POLICY cwf_grant_legacy_import_insert ON a_cross_space_edge_grants FOR INSERT TO tl_stage_a_migrator WITH CHECK (
(current_setting('app.cwf_legacy_import', true) = 'on' AND EXISTS (SELECT 1 FROM torchling_governance.a_cross_org_workflows w WHERE w.org = a_cross_space_edge_grants.org AND w.id = a_cross_space_edge_grants.workflow_id AND w.legacy_source_id IS NOT NULL AND w.status = 'active'))
);

CREATE TABLE IF NOT EXISTS a_cross_org_audit_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id uuid NOT NULL,
  org text NOT NULL,
  workflow_id uuid NOT NULL,
  run_id uuid,
  actor_user_id text NOT NULL,
  actor_bot_id text,
  action text NOT NULL CHECK (action IN ('flow_created','flow_updated','flow_layout_saved','flow_submitted_peer','peer_approved','peer_rejected','flow_enabled','flow_paused','flow_resumed','flow_archived','edge_granted','edge_revoked','run_started','run_advanced','run_approved','node_completed','run_completed','run_paused_by_revoke','run_resumed','run_cancelled','artifact_opened','artifact_revoked','legacy_imported')),
  summary_zh text NOT NULL CHECK (length(btrim(summary_zh)) BETWEEN 1 AND 300),
  detail_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, event_id),
  FOREIGN KEY (org, workflow_id) REFERENCES torchling_governance.a_cross_org_workflows(org, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS a_cross_org_audit_events_idx0 ON a_cross_org_audit_events (org, workflow_id, created_at DESC, seq DESC);
ALTER TABLE a_cross_org_audit_events OWNER TO tl_stage_a_migrator;
ALTER TABLE a_cross_org_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_cross_org_audit_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON a_cross_org_audit_events FROM PUBLIC,rakazo_app,rakazo_stage_a_billing,rakazo_stage_a_evolution;
GRANT SELECT, INSERT ON a_cross_org_audit_events TO rakazo_app;
DROP POLICY IF EXISTS cwf_audit_read ON a_cross_org_audit_events;
CREATE POLICY cwf_audit_read ON a_cross_org_audit_events FOR SELECT TO rakazo_app USING (
  a_cross_org_audit_events.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_workflows w
    JOIN public.member m ON m."organizationId" = w.org AND m."userId" = nullif(current_setting('app.user_id', true), '')
    JOIN public."user" u ON u.id = m."userId" AND u."deactivatedAt" IS NULL
    WHERE w.org = a_cross_org_audit_events.org AND w.id = a_cross_org_audit_events.workflow_id
      AND (m.role IN ('owner','admin') OR EXISTS (SELECT 1 FROM unnest(w.involved_space_ids) AS sid(space_id) WHERE ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = w.org AND ao.space_id = sid.space_id AND ao.owner_id = m."userId" AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = w.org AND smo."spaceId" = sid.space_id AND smo."userId" = m."userId" AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) )) OR a_cross_org_audit_events.actor_user_id = m."userId")
  )
);
DROP POLICY IF EXISTS cwf_audit_insert ON a_cross_org_audit_events;
CREATE POLICY cwf_audit_insert ON a_cross_org_audit_events FOR INSERT TO rakazo_app WITH CHECK (
  a_cross_org_audit_events.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND a_cross_org_audit_events.action <> 'legacy_imported'
  AND a_cross_org_audit_events.actor_user_id = nullif(current_setting('app.user_id', true), '')
  AND EXISTS (SELECT 1 FROM torchling_governance.a_cross_org_workflows w WHERE w.org = a_cross_org_audit_events.org AND w.id = a_cross_org_audit_events.workflow_id)
);
DROP POLICY IF EXISTS cwf_audit_legacy_import_read ON a_cross_org_audit_events;
CREATE POLICY cwf_audit_legacy_import_read ON a_cross_org_audit_events FOR SELECT TO tl_stage_a_migrator USING (
  current_setting('app.cwf_legacy_import', true) = 'on'
  AND a_cross_org_audit_events.action = 'legacy_imported'
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_workflows w
    WHERE w.org = a_cross_org_audit_events.org AND w.id = a_cross_org_audit_events.workflow_id
      AND w.legacy_source_id IS NOT NULL AND w.imported_by IS NOT NULL
      AND a_cross_org_audit_events.actor_user_id = w.imported_by
  )
);
DROP POLICY IF EXISTS cwf_audit_legacy_import_insert ON a_cross_org_audit_events;
CREATE POLICY cwf_audit_legacy_import_insert ON a_cross_org_audit_events FOR INSERT TO tl_stage_a_migrator WITH CHECK (
  current_setting('app.cwf_legacy_import', true) = 'on'
  AND a_cross_org_audit_events.action = 'legacy_imported'
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_workflows w
    WHERE w.org = a_cross_org_audit_events.org AND w.id = a_cross_org_audit_events.workflow_id
      AND w.legacy_source_id IS NOT NULL AND w.imported_by IS NOT NULL
      AND a_cross_org_audit_events.actor_user_id = w.imported_by
  )
);

CREATE TABLE IF NOT EXISTS a_cross_space_block_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id uuid NOT NULL,
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  workflow_id uuid,
  run_id uuid,
  source_space_id text,
  target_space_id text,
  actor_user_id text,
  actor_bot_id text,
  entry_point text NOT NULL CHECK (entry_point IN ('agent_connect','agent_respond','agent_message','messaging_delivery_invite','messaging_delivery_peer_skip','messaging_delivery_peer','messaging_route','messaging_inbound','thread_event','workflow_api','artifact_download','bot_missing_unattributed')),
  reason_code text NOT NULL,
  summary_zh text NOT NULL CHECK (length(btrim(summary_zh)) BETWEEN 1 AND 300),
  dedupe_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, event_id),
  UNIQUE (org, dedupe_key)
);
CREATE INDEX IF NOT EXISTS a_cross_space_block_events_idx0 ON a_cross_space_block_events (org, workflow_id, created_at DESC, seq DESC);
ALTER TABLE a_cross_space_block_events OWNER TO tl_stage_a_migrator;
ALTER TABLE a_cross_space_block_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_cross_space_block_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON a_cross_space_block_events FROM PUBLIC,rakazo_app,rakazo_stage_a_billing,rakazo_stage_a_evolution;
GRANT SELECT, INSERT ON a_cross_space_block_events TO rakazo_app;
DROP POLICY IF EXISTS cwf_block_read ON a_cross_space_block_events;
CREATE POLICY cwf_block_read ON a_cross_space_block_events FOR SELECT TO rakazo_app USING (
  a_cross_space_block_events.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND (
    EXISTS (SELECT 1 FROM public.member ma JOIN public."user" ua ON ua.id = ma."userId" WHERE ma."organizationId" = a_cross_space_block_events.org AND ma."userId" = nullif(current_setting('app.user_id', true), '') AND ua."deactivatedAt" IS NULL AND ma.role IN ('owner','admin'))
    OR (a_cross_space_block_events.source_space_id IS NOT NULL AND ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = a_cross_space_block_events.org AND ao.space_id = a_cross_space_block_events.source_space_id AND ao.owner_id = nullif(current_setting('app.user_id', true), '') AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = a_cross_space_block_events.org AND smo."spaceId" = a_cross_space_block_events.source_space_id AND smo."userId" = nullif(current_setting('app.user_id', true), '') AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) ))
    OR (a_cross_space_block_events.target_space_id IS NOT NULL AND ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = a_cross_space_block_events.org AND ao.space_id = a_cross_space_block_events.target_space_id AND ao.owner_id = nullif(current_setting('app.user_id', true), '') AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = a_cross_space_block_events.org AND smo."spaceId" = a_cross_space_block_events.target_space_id AND smo."userId" = nullif(current_setting('app.user_id', true), '') AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) ))
  )
);
DROP POLICY IF EXISTS cwf_block_insert ON a_cross_space_block_events;
CREATE POLICY cwf_block_insert ON a_cross_space_block_events FOR INSERT TO rakazo_app WITH CHECK (
  (
    a_cross_space_block_events.org = nullif(current_setting('app.org_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND a_cross_space_block_events.actor_user_id = nullif(current_setting('app.user_id', true), '')
    AND EXISTS (SELECT 1 FROM public.member m JOIN public."user" u ON u.id = m."userId" WHERE m."organizationId" = a_cross_space_block_events.org AND m."userId" = a_cross_space_block_events.actor_user_id AND u."deactivatedAt" IS NULL)
  )
  OR (
    public.app_rls_bypass() IS TRUE
    AND a_cross_space_block_events.actor_user_id IS NULL
    AND a_cross_space_block_events.actor_bot_id IS NOT NULL
    AND a_cross_space_block_events.source_space_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.bots b JOIN public.spaces sp ON sp.id = b."spaceId"
      WHERE b.id = a_cross_space_block_events.actor_bot_id
        AND sp."organizationId" = a_cross_space_block_events.org
        AND b."spaceId" = a_cross_space_block_events.source_space_id
    )
  )
  OR (
    public.app_rls_bypass() IS TRUE
    AND a_cross_space_block_events.actor_user_id IS NULL
    AND a_cross_space_block_events.actor_bot_id IS NULL
    AND a_cross_space_block_events.source_space_id IS NULL
    AND a_cross_space_block_events.entry_point = 'bot_missing_unattributed'
    AND a_cross_space_block_events.reason_code = 'BOT_NOT_FOUND_OR_DELETED'
  )
);
COMMIT;
