BEGIN;
SET LOCAL search_path = torchling_governance;
GRANT USAGE ON SCHEMA torchling_governance TO tl_stage_a_migrator;

CREATE TABLE IF NOT EXISTS a_cross_org_workflows (
  id uuid PRIMARY KEY,
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  legacy_source_id uuid,
  imported_by text,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 400),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_peer','active','paused','archived')),
  auth_version int NOT NULL DEFAULT 1 CHECK (auth_version > 0),
  canonical_graph_json jsonb NOT NULL,
  graph_digest text NOT NULL CHECK (graph_digest ~ '^[0-9a-f]{64}$'),
  involved_space_ids text[] NOT NULL CHECK (cardinality(involved_space_ids) >= 2),
  peer_expires_at timestamptz,
  created_by text NOT NULL,
  updated_by text NOT NULL,
  enabled_by text,
  enabled_at timestamptz,
  paused_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, id),
  UNIQUE (org, legacy_source_id),
  CHECK (status <> 'active' OR (enabled_by IS NOT NULL AND enabled_at IS NOT NULL)),
  CHECK (status <> 'pending_peer' OR peer_expires_at IS NOT NULL)
);
ALTER TABLE a_cross_org_workflows OWNER TO tl_stage_a_migrator;
ALTER TABLE a_cross_org_workflows ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_cross_org_workflows FORCE ROW LEVEL SECURITY;
REVOKE ALL ON a_cross_org_workflows FROM PUBLIC,rakazo_app,rakazo_stage_a_billing,rakazo_stage_a_evolution;
GRANT SELECT, INSERT, UPDATE (name, description, status, auth_version, canonical_graph_json, graph_digest, involved_space_ids, peer_expires_at, updated_by, enabled_by, enabled_at, paused_at, updated_at) ON a_cross_org_workflows TO rakazo_app;

CREATE TABLE IF NOT EXISTS a_cross_org_workflow_layouts (
  workflow_id uuid PRIMARY KEY,
  org text NOT NULL,
  layout_revision int NOT NULL DEFAULT 1 CHECK (layout_revision > 0),
  layout_json jsonb NOT NULL,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org, workflow_id) REFERENCES torchling_governance.a_cross_org_workflows(org, id) ON DELETE CASCADE
);
ALTER TABLE a_cross_org_workflow_layouts OWNER TO tl_stage_a_migrator;
ALTER TABLE a_cross_org_workflow_layouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_cross_org_workflow_layouts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON a_cross_org_workflow_layouts FROM PUBLIC,rakazo_app,rakazo_stage_a_billing,rakazo_stage_a_evolution;
GRANT SELECT, INSERT, UPDATE (layout_revision, layout_json, updated_by, updated_at) ON a_cross_org_workflow_layouts TO rakazo_app;

CREATE TABLE IF NOT EXISTS a_cross_org_space_consents (
  id uuid PRIMARY KEY,
  org text NOT NULL,
  workflow_id uuid NOT NULL,
  auth_version int NOT NULL CHECK (auth_version > 0),
  graph_digest text NOT NULL CHECK (graph_digest ~ '^[0-9a-f]{64}$'),
  canonical_graph_json jsonb NOT NULL,
  involved_space_ids text[] NOT NULL CHECK (cardinality(involved_space_ids) >= 2),
  space_id text NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approved','rejected')),
  signer_user_id text NOT NULL,
  signer_authority text NOT NULL CHECK (signer_authority IN ('space_owner','enterprise_admin','legacy_import')),
  imported_by text,
  reason text NOT NULL DEFAULT '' CHECK (length(reason) <= 300),
  signed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org, workflow_id, auth_version, graph_digest, space_id),
  FOREIGN KEY (org, workflow_id) REFERENCES torchling_governance.a_cross_org_workflows(org, id) ON DELETE CASCADE,
  FOREIGN KEY (space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE CASCADE
);
-- Keep access scope separate from the immutable signed snapshot. The composite
-- reference follows parent edits without a second policy lookup during activation.
CREATE UNIQUE INDEX IF NOT EXISTS cwf_flow_current_scope
  ON a_cross_org_workflows (org, id, involved_space_ids);
ALTER TABLE a_cross_org_space_consents ADD COLUMN IF NOT EXISTS current_space_ids text[];
UPDATE a_cross_org_space_consents c SET current_space_ids = w.involved_space_ids
FROM a_cross_org_workflows w
WHERE c.org = w.org AND c.workflow_id = w.id AND c.current_space_ids IS NULL;
ALTER TABLE a_cross_org_space_consents ALTER COLUMN current_space_ids SET NOT NULL;
ALTER TABLE a_cross_org_space_consents DROP CONSTRAINT IF EXISTS cwf_consent_current_scope;
ALTER TABLE a_cross_org_space_consents ADD CONSTRAINT cwf_consent_current_scope
  FOREIGN KEY (org, workflow_id, current_space_ids)
  REFERENCES torchling_governance.a_cross_org_workflows (org, id, involved_space_ids)
  ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE a_cross_org_space_consents OWNER TO tl_stage_a_migrator;
ALTER TABLE a_cross_org_space_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_cross_org_space_consents FORCE ROW LEVEL SECURITY;
REVOKE ALL ON a_cross_org_space_consents FROM PUBLIC,rakazo_app,rakazo_stage_a_billing,rakazo_stage_a_evolution;
GRANT SELECT, INSERT ON a_cross_org_space_consents TO rakazo_app;
DROP POLICY IF EXISTS cwf_workflow_read ON a_cross_org_workflows;
CREATE POLICY cwf_workflow_read ON a_cross_org_workflows FOR SELECT TO rakazo_app USING (
  a_cross_org_workflows.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND EXISTS (
    SELECT 1 FROM public.member m JOIN public."user" u ON u.id = m."userId"
    WHERE m."organizationId" = a_cross_org_workflows.org
      AND m."userId" = nullif(current_setting('app.user_id', true), '')
      AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')
      AND (
        m.role IN ('owner','admin')
        OR EXISTS (SELECT 1 FROM unnest(a_cross_org_workflows.involved_space_ids) AS sid(space_id) WHERE ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = a_cross_org_workflows.org AND ao.space_id = sid.space_id AND ao.owner_id = m."userId" AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = a_cross_org_workflows.org AND smo."spaceId" = sid.space_id AND smo."userId" = m."userId" AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) ))
        OR (
          a_cross_org_workflows.status IN ('active','paused')
          AND EXISTS (SELECT 1 FROM public.space_members sm WHERE sm."organizationId" = a_cross_org_workflows.org AND sm."userId" = m."userId" AND sm."spaceId" = ANY(a_cross_org_workflows.involved_space_ids))
        )
      )
  )
);
DROP POLICY IF EXISTS cwf_workflow_system_read ON a_cross_org_workflows;
CREATE POLICY cwf_workflow_system_read ON a_cross_org_workflows FOR SELECT TO rakazo_app USING (
public.app_rls_bypass() IS TRUE
);
DROP POLICY IF EXISTS cwf_workflow_insert ON a_cross_org_workflows;
CREATE POLICY cwf_workflow_insert ON a_cross_org_workflows FOR INSERT TO rakazo_app WITH CHECK (
  a_cross_org_workflows.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND a_cross_org_workflows.legacy_source_id IS NULL AND a_cross_org_workflows.imported_by IS NULL
  AND a_cross_org_workflows.created_by = nullif(current_setting('app.user_id', true), '')
  AND a_cross_org_workflows.updated_by = a_cross_org_workflows.created_by
  AND a_cross_org_workflows.status IN ('draft','pending_peer')
  AND (SELECT array_agg(DISTINCT jn.node->>'spaceId' ORDER BY jn.node->>'spaceId') FROM jsonb_array_elements(a_cross_org_workflows.canonical_graph_json->'nodes') AS jn(node)) = a_cross_org_workflows.involved_space_ids
  AND (SELECT count(DISTINCT sp.id) FROM public.spaces sp WHERE sp."organizationId" = a_cross_org_workflows.org AND sp.id = ANY(a_cross_org_workflows.involved_space_ids) AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL) = cardinality(a_cross_org_workflows.involved_space_ids)
  AND (
    EXISTS (SELECT 1 FROM public.member ma JOIN public."user" ua ON ua.id = ma."userId" WHERE ma."organizationId" = a_cross_org_workflows.org AND ma."userId" = a_cross_org_workflows.created_by AND ua."deactivatedAt" IS NULL AND ma.role IN ('owner','admin'))
    OR EXISTS (SELECT 1 FROM unnest(a_cross_org_workflows.involved_space_ids) AS sid(space_id) WHERE ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = a_cross_org_workflows.org AND ao.space_id = sid.space_id AND ao.owner_id = a_cross_org_workflows.created_by AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = a_cross_org_workflows.org AND smo."spaceId" = sid.space_id AND smo."userId" = a_cross_org_workflows.created_by AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) ))
  )
);
DROP POLICY IF EXISTS cwf_workflow_update ON a_cross_org_workflows;
CREATE POLICY cwf_workflow_update ON a_cross_org_workflows FOR UPDATE TO rakazo_app USING (
  a_cross_org_workflows.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND (
    EXISTS (SELECT 1 FROM public.member ma JOIN public."user" ua ON ua.id = ma."userId" WHERE ma."organizationId" = a_cross_org_workflows.org AND ma."userId" = nullif(current_setting('app.user_id', true), '') AND ua."deactivatedAt" IS NULL AND ma.role IN ('owner','admin'))
    OR EXISTS (SELECT 1 FROM unnest(a_cross_org_workflows.involved_space_ids) AS sid(space_id) WHERE ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = a_cross_org_workflows.org AND ao.space_id = sid.space_id AND ao.owner_id = nullif(current_setting('app.user_id', true), '') AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = a_cross_org_workflows.org AND smo."spaceId" = sid.space_id AND smo."userId" = nullif(current_setting('app.user_id', true), '') AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) ))
  )
) WITH CHECK (
  a_cross_org_workflows.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND a_cross_org_workflows.updated_by = nullif(current_setting('app.user_id', true), '')
  AND (SELECT array_agg(DISTINCT jn.node->>'spaceId' ORDER BY jn.node->>'spaceId') FROM jsonb_array_elements(a_cross_org_workflows.canonical_graph_json->'nodes') AS jn(node)) = a_cross_org_workflows.involved_space_ids
  AND (SELECT count(DISTINCT sp.id) FROM public.spaces sp WHERE sp."organizationId" = a_cross_org_workflows.org AND sp.id = ANY(a_cross_org_workflows.involved_space_ids)) = cardinality(a_cross_org_workflows.involved_space_ids)
  AND (
    a_cross_org_workflows.status <> 'active'
    OR (
      a_cross_org_workflows.enabled_by = a_cross_org_workflows.updated_by
      AND (a_cross_org_workflows.peer_expires_at IS NULL OR a_cross_org_workflows.peer_expires_at > clock_timestamp())
      AND (SELECT count(DISTINCT sp.id) FROM public.spaces sp WHERE sp."organizationId" = a_cross_org_workflows.org AND sp.id = ANY(a_cross_org_workflows.involved_space_ids) AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL) = cardinality(a_cross_org_workflows.involved_space_ids)
      AND NOT EXISTS (
        SELECT 1 FROM torchling_governance.a_cross_org_space_consents cr
        WHERE cr.org = a_cross_org_workflows.org AND cr.workflow_id = a_cross_org_workflows.id
          AND cr.auth_version = a_cross_org_workflows.auth_version AND cr.graph_digest = a_cross_org_workflows.graph_digest
          AND cr.decision = 'rejected'
      )
      AND NOT EXISTS (
        SELECT 1 FROM unnest(a_cross_org_workflows.involved_space_ids) AS req(space_id)
        WHERE NOT EXISTS (
          SELECT 1 FROM torchling_governance.a_cross_org_space_consents c
          WHERE c.org = a_cross_org_workflows.org AND c.workflow_id = a_cross_org_workflows.id
            AND c.auth_version = a_cross_org_workflows.auth_version AND c.graph_digest = a_cross_org_workflows.graph_digest
            AND c.canonical_graph_json = a_cross_org_workflows.canonical_graph_json
            AND c.involved_space_ids = a_cross_org_workflows.involved_space_ids
            AND c.space_id = req.space_id AND c.decision = 'approved'
            AND (
              (c.signer_authority = 'space_owner' AND ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = c.org AND ao.space_id = c.space_id AND ao.owner_id = c.signer_user_id AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = c.org AND smo."spaceId" = c.space_id AND smo."userId" = c.signer_user_id AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) ))
              OR (c.signer_authority = 'enterprise_admin' AND EXISTS (SELECT 1 FROM public.member ma JOIN public."user" ua ON ua.id = ma."userId" WHERE ma."organizationId" = c.org AND ma."userId" = c.signer_user_id AND ua."deactivatedAt" IS NULL AND ma.role IN ('owner','admin')))
            )
        )
      )
    )
  )
);
DROP POLICY IF EXISTS cwf_workflow_legacy_import_read ON a_cross_org_workflows;
CREATE POLICY cwf_workflow_legacy_import_read ON a_cross_org_workflows FOR SELECT TO tl_stage_a_migrator USING (
(current_setting('app.cwf_legacy_import', true) = 'on' AND a_cross_org_workflows.legacy_source_id IS NOT NULL AND a_cross_org_workflows.imported_by IS NOT NULL)
);
DROP POLICY IF EXISTS cwf_workflow_legacy_import_insert ON a_cross_org_workflows;
CREATE POLICY cwf_workflow_legacy_import_insert ON a_cross_org_workflows FOR INSERT TO tl_stage_a_migrator WITH CHECK (
(current_setting('app.cwf_legacy_import', true) = 'on' AND a_cross_org_workflows.legacy_source_id IS NOT NULL AND a_cross_org_workflows.imported_by IS NOT NULL)
);

DROP POLICY IF EXISTS cwf_layout_read ON a_cross_org_workflow_layouts;
CREATE POLICY cwf_layout_read ON a_cross_org_workflow_layouts FOR SELECT TO rakazo_app USING (
  a_cross_org_workflow_layouts.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND EXISTS (SELECT 1 FROM torchling_governance.a_cross_org_workflows w WHERE w.org = a_cross_org_workflow_layouts.org AND w.id = a_cross_org_workflow_layouts.workflow_id)
);
DROP POLICY IF EXISTS cwf_layout_insert ON a_cross_org_workflow_layouts;
CREATE POLICY cwf_layout_insert ON a_cross_org_workflow_layouts FOR INSERT TO rakazo_app WITH CHECK (
  a_cross_org_workflow_layouts.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND a_cross_org_workflow_layouts.updated_by = nullif(current_setting('app.user_id', true), '')
  AND a_cross_org_workflow_layouts.layout_revision = 1
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_workflows w
    WHERE w.org = a_cross_org_workflow_layouts.org AND w.id = a_cross_org_workflow_layouts.workflow_id
      AND (EXISTS (SELECT 1 FROM public.member ma JOIN public."user" ua ON ua.id = ma."userId" WHERE ma."organizationId" = w.org AND ma."userId" = a_cross_org_workflow_layouts.updated_by AND ua."deactivatedAt" IS NULL AND ma.role IN ('owner','admin')) OR EXISTS (SELECT 1 FROM unnest(w.involved_space_ids) AS sid(space_id) WHERE ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = w.org AND ao.space_id = sid.space_id AND ao.owner_id = a_cross_org_workflow_layouts.updated_by AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = w.org AND smo."spaceId" = sid.space_id AND smo."userId" = a_cross_org_workflow_layouts.updated_by AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) )))
  )
);
DROP POLICY IF EXISTS cwf_layout_update ON a_cross_org_workflow_layouts;
CREATE POLICY cwf_layout_update ON a_cross_org_workflow_layouts FOR UPDATE TO rakazo_app USING (
  a_cross_org_workflow_layouts.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_workflows w
    WHERE w.org = a_cross_org_workflow_layouts.org AND w.id = a_cross_org_workflow_layouts.workflow_id
      AND (EXISTS (SELECT 1 FROM public.member ma JOIN public."user" ua ON ua.id = ma."userId" WHERE ma."organizationId" = w.org AND ma."userId" = nullif(current_setting('app.user_id', true), '') AND ua."deactivatedAt" IS NULL AND ma.role IN ('owner','admin')) OR EXISTS (SELECT 1 FROM unnest(w.involved_space_ids) AS sid(space_id) WHERE ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = w.org AND ao.space_id = sid.space_id AND ao.owner_id = nullif(current_setting('app.user_id', true), '') AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = w.org AND smo."spaceId" = sid.space_id AND smo."userId" = nullif(current_setting('app.user_id', true), '') AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) )))
  )
) WITH CHECK (
  a_cross_org_workflow_layouts.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND a_cross_org_workflow_layouts.updated_by = nullif(current_setting('app.user_id', true), '')
  AND a_cross_org_workflow_layouts.layout_revision > 1
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_workflows w
    WHERE w.org = a_cross_org_workflow_layouts.org AND w.id = a_cross_org_workflow_layouts.workflow_id
      AND (EXISTS (SELECT 1 FROM public.member ma JOIN public."user" ua ON ua.id = ma."userId" WHERE ma."organizationId" = w.org AND ma."userId" = a_cross_org_workflow_layouts.updated_by AND ua."deactivatedAt" IS NULL AND ma.role IN ('owner','admin')) OR EXISTS (SELECT 1 FROM unnest(w.involved_space_ids) AS sid(space_id) WHERE ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = w.org AND ao.space_id = sid.space_id AND ao.owner_id = a_cross_org_workflow_layouts.updated_by AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = w.org AND smo."spaceId" = sid.space_id AND smo."userId" = a_cross_org_workflow_layouts.updated_by AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) )))
  )
);
DROP POLICY IF EXISTS cwf_layout_legacy_import_read ON a_cross_org_workflow_layouts;
CREATE POLICY cwf_layout_legacy_import_read ON a_cross_org_workflow_layouts FOR SELECT TO tl_stage_a_migrator USING (
(current_setting('app.cwf_legacy_import', true) = 'on' AND EXISTS (SELECT 1 FROM torchling_governance.a_cross_org_workflows w WHERE w.org = a_cross_org_workflow_layouts.org AND w.id = a_cross_org_workflow_layouts.workflow_id AND w.legacy_source_id IS NOT NULL))
);
DROP POLICY IF EXISTS cwf_layout_legacy_import_insert ON a_cross_org_workflow_layouts;
CREATE POLICY cwf_layout_legacy_import_insert ON a_cross_org_workflow_layouts FOR INSERT TO tl_stage_a_migrator WITH CHECK (
(current_setting('app.cwf_legacy_import', true) = 'on' AND EXISTS (SELECT 1 FROM torchling_governance.a_cross_org_workflows w WHERE w.org = a_cross_org_workflow_layouts.org AND w.id = a_cross_org_workflow_layouts.workflow_id AND w.legacy_source_id IS NOT NULL))
);

DROP POLICY IF EXISTS cwf_consent_read ON a_cross_org_space_consents;
CREATE POLICY cwf_consent_read ON a_cross_org_space_consents FOR SELECT TO rakazo_app USING (
  a_cross_org_space_consents.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  -- current_space_ids is bound to the live parent by cwf_consent_current_scope.
  AND (
        EXISTS (SELECT 1 FROM public.member ma JOIN public."user" ua ON ua.id = ma."userId" WHERE ma."organizationId" = a_cross_org_space_consents.org AND ma."userId" = nullif(current_setting('app.user_id', true), '') AND ua."deactivatedAt" IS NULL AND ma.role IN ('owner','admin'))
        OR EXISTS (SELECT 1 FROM unnest(a_cross_org_space_consents.current_space_ids) AS sid(space_id) WHERE ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = a_cross_org_space_consents.org AND ao.space_id = sid.space_id AND ao.owner_id = nullif(current_setting('app.user_id', true), '') AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = a_cross_org_space_consents.org AND smo."spaceId" = sid.space_id AND smo."userId" = nullif(current_setting('app.user_id', true), '') AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) ))
  )
);
DROP POLICY IF EXISTS cwf_consent_insert ON a_cross_org_space_consents;
CREATE POLICY cwf_consent_insert ON a_cross_org_space_consents FOR INSERT TO rakazo_app WITH CHECK (
  a_cross_org_space_consents.org = nullif(current_setting('app.org_id', true), '')
  AND current_setting('app.rls_bypass', true) = 'off'
  AND a_cross_org_space_consents.imported_by IS NULL
  AND a_cross_org_space_consents.signer_user_id = nullif(current_setting('app.user_id', true), '')
  AND EXISTS (
    SELECT 1 FROM torchling_governance.a_cross_org_workflows w
    WHERE w.org = a_cross_org_space_consents.org AND w.id = a_cross_org_space_consents.workflow_id
      AND w.auth_version = a_cross_org_space_consents.auth_version
      AND w.graph_digest = a_cross_org_space_consents.graph_digest
      AND w.canonical_graph_json = a_cross_org_space_consents.canonical_graph_json
      AND w.involved_space_ids = a_cross_org_space_consents.involved_space_ids
      AND w.involved_space_ids = a_cross_org_space_consents.current_space_ids
      AND w.status IN ('draft','pending_peer','paused')
      AND a_cross_org_space_consents.space_id = ANY(w.involved_space_ids)
      AND (w.peer_expires_at IS NULL OR w.peer_expires_at > clock_timestamp())
  )
  AND (
    (a_cross_org_space_consents.signer_authority = 'enterprise_admin' AND EXISTS (SELECT 1 FROM public.member ma JOIN public."user" ua ON ua.id = ma."userId" WHERE ma."organizationId" = a_cross_org_space_consents.org AND ma."userId" = a_cross_org_space_consents.signer_user_id AND ua."deactivatedAt" IS NULL AND ma.role IN ('owner','admin')))
    OR (a_cross_org_space_consents.signer_authority = 'space_owner' AND ( EXISTS ( SELECT 1 FROM torchling_governance.ai_organizations ao JOIN public.spaces sp ON sp.id = ao.space_id AND sp."organizationId" = ao.org JOIN public.member mo ON mo."organizationId" = ao.org AND mo."userId" = ao.owner_id JOIN public."user" uo ON uo.id = mo."userId" WHERE ao.org = a_cross_org_space_consents.org AND ao.space_id = a_cross_org_space_consents.space_id AND ao.owner_id = a_cross_org_space_consents.signer_user_id AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') ) OR EXISTS ( SELECT 1 FROM public.space_members smo JOIN public.spaces sp ON sp.id = smo."spaceId" AND sp."organizationId" = smo."organizationId" JOIN public.member mo ON mo."organizationId" = smo."organizationId" AND mo."userId" = smo."userId" JOIN public."user" uo ON uo.id = mo."userId" WHERE smo."organizationId" = a_cross_org_space_consents.org AND smo."spaceId" = a_cross_org_space_consents.space_id AND smo."userId" = a_cross_org_space_consents.signer_user_id AND smo.role = 'owner' AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL AND uo."deactivatedAt" IS NULL AND mo.role IN ('owner','admin','member') AND NOT EXISTS (SELECT 1 FROM torchling_governance.ai_organizations ao2 WHERE ao2.space_id = sp.id) ) ))
  )
);
DROP POLICY IF EXISTS cwf_consent_legacy_import_read ON a_cross_org_space_consents;
CREATE POLICY cwf_consent_legacy_import_read ON a_cross_org_space_consents FOR SELECT TO tl_stage_a_migrator USING (
(current_setting('app.cwf_legacy_import', true) = 'on' AND a_cross_org_space_consents.signer_authority = 'legacy_import' AND a_cross_org_space_consents.imported_by IS NOT NULL)
);
DROP POLICY IF EXISTS cwf_consent_legacy_import_insert ON a_cross_org_space_consents;
CREATE POLICY cwf_consent_legacy_import_insert ON a_cross_org_space_consents FOR INSERT TO tl_stage_a_migrator WITH CHECK (
(current_setting('app.cwf_legacy_import', true) = 'on' AND a_cross_org_space_consents.signer_authority = 'legacy_import' AND a_cross_org_space_consents.imported_by IS NOT NULL AND EXISTS (SELECT 1 FROM torchling_governance.a_cross_org_workflows w WHERE w.org = a_cross_org_space_consents.org AND w.id = a_cross_org_space_consents.workflow_id AND w.legacy_source_id IS NOT NULL))
);
COMMIT;
