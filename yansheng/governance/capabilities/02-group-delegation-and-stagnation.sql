-- Install as the governance owner, after the public chat tables.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '4s';
CREATE SCHEMA IF NOT EXISTS torchling_governance;

CREATE TABLE IF NOT EXISTS torchling_governance.a_group_stagnation_state (
  org_id text NOT NULL,
  space_id text NOT NULL,
  group_id text NOT NULL REFERENCES public.chat_groups(id) ON DELETE CASCADE,
  pause_reason text CHECK (pause_reason = 'no_progress'),
  stagnation_count integer NOT NULL DEFAULT 0 CHECK (stagnation_count BETWEEN 0 AND 3),
  last_progress_hash text,
  paused_at timestamptz,
  PRIMARY KEY (org_id, space_id, group_id),
  FOREIGN KEY (space_id, org_id) REFERENCES public.spaces(id, "organizationId") ON DELETE CASCADE,
  CHECK ((pause_reason IS NULL) = (paused_at IS NULL)),
  CHECK ((pause_reason IS NOT NULL) = (stagnation_count = 3))
);

CREATE TABLE IF NOT EXISTS torchling_governance.a_group_delegation_batches (
  org_id text NOT NULL,
  space_id text NOT NULL,
  group_id text NOT NULL,
  batch_id text NOT NULL,
  caller_bot_id text NOT NULL,
  caller_run_id text NOT NULL,
  user_id text NOT NULL,
  hop integer NOT NULL CHECK (hop > 0),
  expected_count integer NOT NULL CHECK (expected_count BETWEEN 1 AND 9),
  settled_count integer NOT NULL DEFAULT 0 CHECK (settled_count BETWEEN 0 AND expected_count),
  summary_run_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  PRIMARY KEY (org_id, space_id, group_id, batch_id),
  FOREIGN KEY (org_id, space_id, group_id)
    REFERENCES torchling_governance.a_group_stagnation_state ON DELETE CASCADE,
  CHECK ((settled_at IS NOT NULL) = (settled_count = expected_count)),
  CHECK (summary_run_id IS NULL OR settled_at IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS torchling_governance.a_group_delegation_items (
  org_id text NOT NULL,
  space_id text NOT NULL,
  group_id text NOT NULL,
  batch_id text NOT NULL,
  callee_bot_id text NOT NULL,
  child_run_id text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','failed','cancelled')),
  output_hash text,
  workspace_digest text,
  settled_at timestamptz,
  PRIMARY KEY (org_id, space_id, group_id, batch_id, callee_bot_id),
  UNIQUE (org_id, space_id, group_id, child_run_id),
  FOREIGN KEY (org_id, space_id, group_id, batch_id)
    REFERENCES torchling_governance.a_group_delegation_batches ON DELETE CASCADE,
  CHECK ((status = 'open') = (settled_at IS NULL))
);

CREATE INDEX IF NOT EXISTS a_group_open_edges
  ON torchling_governance.a_group_delegation_items (org_id, space_id, group_id, batch_id)
  WHERE status = 'open';
CREATE INDEX IF NOT EXISTS a_group_deferred_summaries
  ON torchling_governance.a_group_delegation_batches (org_id, space_id, group_id)
  WHERE settled_at IS NOT NULL AND summary_run_id IS NULL;

-- Exactly one UPDATE-capable policy per relation. Both settings are transaction local.
DO $install$
DECLARE
  rel text;
  predicate constant text := $scope$
    org_id = nullif(current_setting('app.org_id', true),'')
    AND space_id = nullif(current_setting('app.space_id', true),'')
    AND EXISTS (SELECT 1 FROM public.chat_groups g WHERE g.id = group_id AND g."spaceId" = space_id)
  $scope$;
BEGIN
  FOREACH rel IN ARRAY ARRAY['a_group_stagnation_state','a_group_delegation_batches','a_group_delegation_items']
  LOOP
    EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY', rel);
    EXECUTE format('ALTER TABLE torchling_governance.%I FORCE ROW LEVEL SECURITY', rel);
    EXECUTE format('DROP POLICY IF EXISTS group_scope ON torchling_governance.%I', rel);
    EXECUTE format('CREATE POLICY group_scope ON torchling_governance.%I FOR ALL USING (%s) WITH CHECK (%s)',rel,predicate,predicate);
    EXECUTE format('REVOKE ALL ON torchling_governance.%I FROM PUBLIC', rel);
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rakazo_app') THEN
      EXECUTE format('REVOKE ALL ON torchling_governance.%I FROM rakazo_app', rel);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON torchling_governance.%I TO rakazo_app', rel);
    END IF;
  END LOOP;
END
$install$;
COMMIT;
