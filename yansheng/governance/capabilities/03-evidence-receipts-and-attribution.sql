-- Separate from Stage A. Run as the governance schema owner after torchling-org.sql.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '4s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rakazo_app' AND NOT rolsuper AND NOT rolbypassrls)
     OR pg_has_role('rakazo_app',current_user,'MEMBER')
     OR to_regprocedure('torchling_governance.org_role(text,text)') IS NULL THEN
    RAISE EXCEPTION 'Require the enterprise session gate and an isolated application role';
  END IF;
END $$;

-- org_role is private. Expose only the caller's current pinned session role.
CREATE OR REPLACE FUNCTION torchling_governance.evidence_org_role()
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  company text := nullif(current_setting('app.org_id',true),'');
  sid text := nullif(current_setting('app.evidence_session_id',true),'');
  title text;
BEGIN
  IF company IS NULL OR sid IS NULL OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
    THEN RETURN NULL; END IF;
  title := torchling_governance.org_role(company,sid);
  IF title IN ('owner','admin') AND EXISTS (
    SELECT FROM public.session s WHERE s.id=sid AND s."userId"=current_setting('app.user_id',true)
      AND (s."activeOrganizationId" IS NULL OR s."activeOrganizationId"=company)
  ) THEN RETURN title; END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.evidence_org_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.evidence_org_role() TO rakazo_app;

CREATE TABLE IF NOT EXISTS torchling_governance.a_governance_evidence_citations (
  org_id text NOT NULL REFERENCES public.organization(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  target_kind text NOT NULL CHECK (char_length(btrim(target_kind)) BETWEEN 1 AND 160),
  target_id text NOT NULL CHECK (char_length(btrim(target_id)) BETWEEN 1 AND 160),
  source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  source_version text NOT NULL CHECK (source_version=btrim(source_version) AND char_length(source_version) BETWEEN 1 AND 160),
  location_ref text NOT NULL CHECK (location_ref ~ '^((page|line):[1-9][0-9]{0,11}|byte:(0|[1-9][0-9]{0,11}))$'),
  quoted_excerpt text NOT NULL CHECK (quoted_excerpt ~ '[^[:space:]]' AND char_length(quoted_excerpt)<=4000),
  recorded_by text NOT NULL DEFAULT current_setting('app.user_id'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,id)
);
CREATE INDEX IF NOT EXISTS evidence_distinct_sources ON torchling_governance.a_governance_evidence_citations
  (org_id,target_kind,target_id,source_sha256,source_version);

CREATE TABLE IF NOT EXISTS torchling_governance.a_governance_eval_receipts (
  org_id text NOT NULL REFERENCES public.organization(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id text NOT NULL CHECK (char_length(btrim(run_id)) BETWEEN 1 AND 160),
  subject_kind text NOT NULL CHECK (subject_kind IN ('skill_admission','evolution_eval')),
  subject_id text NOT NULL CHECK (char_length(btrim(subject_id)) BETWEEN 1 AND 160),
  artifact_sha256 text NOT NULL CHECK (artifact_sha256 ~ '^[0-9a-f]{64}$'),
  fixture_sha256 text NOT NULL CHECK (fixture_sha256 ~ '^[0-9a-f]{64}$'),
  output_sha256 text NOT NULL CHECK (output_sha256 ~ '^[0-9a-f]{64}$'),
  status_tier text NOT NULL CHECK (status_tier IN
    ('digest_intact','evidence_satisfied','independent_eval_passed','owner_approved')),
  evaluator_id text NOT NULL,
  approved_by text,
  supersedes_receipt_id uuid,
  recorded_by text NOT NULL DEFAULT current_setting('app.user_id'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,id),
  FOREIGN KEY (org_id,supersedes_receipt_id)
    REFERENCES torchling_governance.a_governance_eval_receipts(org_id,id),
  UNIQUE (org_id,supersedes_receipt_id),
  CHECK ((status_tier='owner_approved')=(approved_by IS NOT NULL)),
  CHECK (CASE WHEN approved_by IS NULL THEN evaluator_id=recorded_by
    ELSE approved_by=recorded_by AND approved_by<>evaluator_id AND supersedes_receipt_id IS NOT NULL END)
);
CREATE UNIQUE INDEX IF NOT EXISTS evidence_run_root ON torchling_governance.a_governance_eval_receipts
  (org_id,run_id) WHERE supersedes_receipt_id IS NULL;

CREATE OR REPLACE FUNCTION torchling_governance.evidence_check_receipt()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  previous torchling_governance.a_governance_eval_receipts%ROWTYPE;
BEGIN
  IF NEW.supersedes_receipt_id IS NOT NULL THEN
    SELECT * INTO previous FROM torchling_governance.a_governance_eval_receipts
      WHERE org_id=NEW.org_id AND id=NEW.supersedes_receipt_id AND run_id=NEW.run_id
        AND subject_kind=NEW.subject_kind AND subject_id=NEW.subject_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid receipt link' USING ERRCODE='23514'; END IF;
    IF previous.status_tier='owner_approved' AND torchling_governance.evidence_org_role() IS DISTINCT FROM 'owner'
      THEN RAISE insufficient_privilege; END IF;
  END IF;
  IF NEW.status_tier='owner_approved' THEN
    IF torchling_governance.evidence_org_role() IS DISTINCT FROM 'owner'
      THEN RAISE insufficient_privilege; END IF;
    IF previous.status_tier IS DISTINCT FROM 'independent_eval_passed'
      OR (NEW.artifact_sha256,NEW.fixture_sha256,NEW.output_sha256) IS DISTINCT FROM
         (previous.artifact_sha256,previous.fixture_sha256,previous.output_sha256)
      THEN RAISE EXCEPTION 'Approval requires matching independent evaluation' USING ERRCODE='23514'; END IF;
    NEW.evaluator_id := previous.evaluator_id;
    NEW.approved_by := NEW.recorded_by;
  ELSE
    NEW.evaluator_id := NEW.recorded_by;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER evidence_check_receipt BEFORE INSERT
  ON torchling_governance.a_governance_eval_receipts
  FOR EACH ROW EXECUTE FUNCTION torchling_governance.evidence_check_receipt();

CREATE TABLE IF NOT EXISTS torchling_governance.a_evolution_edit_attributions (
  org_id text NOT NULL REFERENCES public.organization(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  receipt_id uuid NOT NULL,
  component_id text NOT NULL CHECK (component_id IN
    ('system_prompt','role_guide','memory_policy','tool_guidance','skill_pack','helper_script','workflow_template')),
  change_summary text NOT NULL CHECK (change_summary ~ '[^[:space:]]' AND char_length(change_summary)<=4000),
  observation text NOT NULL CHECK (observation ~ '[^[:space:]]' AND char_length(observation)<=4000),
  verdict text NOT NULL CHECK (verdict IN ('helped','hurt','no_effect','confounded')),
  recorded_by text NOT NULL DEFAULT current_setting('app.user_id'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,id),
  UNIQUE (org_id,receipt_id,component_id),
  FOREIGN KEY (org_id,receipt_id) REFERENCES torchling_governance.a_governance_eval_receipts(org_id,id)
);

CREATE TABLE IF NOT EXISTS torchling_governance.a_evolution_experience_library (
  org_id text NOT NULL REFERENCES public.organization(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  domain text NOT NULL CHECK (char_length(btrim(domain)) BETWEEN 1 AND 160),
  cue text NOT NULL CHECK (cue ~ '[^[:space:]]' AND char_length(cue)<=4000),
  lesson text NOT NULL CHECK (lesson ~ '[^[:space:]]' AND char_length(lesson)<=4000),
  component_id text NOT NULL,
  evidence_attribution_ids uuid[] NOT NULL CHECK (array_ndims(evidence_attribution_ids)=1
    AND cardinality(evidence_attribution_ids) BETWEEN 1 AND 64),
  confidence double precision NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  reference_only boolean NOT NULL DEFAULT true CHECK (reference_only),
  recorded_by text NOT NULL DEFAULT current_setting('app.user_id'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,id)
);
CREATE INDEX IF NOT EXISTS experience_domain ON torchling_governance.a_evolution_experience_library
  (org_id,domain,recorded_at DESC,id);

-- Links are checked once against immutable parents. Policies never read their own table.
CREATE OR REPLACE FUNCTION torchling_governance.evidence_check_links()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME='a_evolution_edit_attributions' THEN
    IF NOT EXISTS (SELECT FROM torchling_governance.a_governance_eval_receipts r
      WHERE r.org_id=NEW.org_id AND r.id=NEW.receipt_id AND r.subject_kind='evolution_eval')
      THEN RAISE EXCEPTION 'Missing evolution receipt' USING ERRCODE='23514'; END IF;
  ELSIF (SELECT count(*) FROM torchling_governance.a_evolution_edit_attributions a
    WHERE a.org_id=NEW.org_id AND a.component_id=NEW.component_id AND a.id=ANY(NEW.evidence_attribution_ids))
    <> cardinality(NEW.evidence_attribution_ids)
    THEN RAISE EXCEPTION 'Invalid attribution evidence' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER evidence_check_links BEFORE INSERT ON torchling_governance.a_evolution_edit_attributions
  FOR EACH ROW EXECUTE FUNCTION torchling_governance.evidence_check_links();
CREATE OR REPLACE TRIGGER evidence_check_links BEFORE INSERT ON torchling_governance.a_evolution_experience_library
  FOR EACH ROW EXECUTE FUNCTION torchling_governance.evidence_check_links();

CREATE OR REPLACE FUNCTION torchling_governance.evidence_reject_change()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'Append-only governance history' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION torchling_governance.evidence_reject_change(),
  torchling_governance.evidence_check_receipt(),torchling_governance.evidence_check_links() FROM PUBLIC;

DO $policies$
DECLARE
  t text;
  gate constant text := $gate$
    org_id=nullif(current_setting('app.org_id',true),'')
    AND current_setting('app.rls_bypass',true)='off'
    AND (SELECT torchling_governance.evidence_org_role()) IN ('owner','admin')
  $gate$;
BEGIN
  FOREACH t IN ARRAY ARRAY['a_governance_evidence_citations','a_governance_eval_receipts',
    'a_evolution_edit_attributions','a_evolution_experience_library'] LOOP
    EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE torchling_governance.%I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON torchling_governance.%I FROM PUBLIC,rakazo_app',t);
    EXECUTE format('GRANT SELECT ON torchling_governance.%I TO rakazo_app',t);
    EXECUTE format('DROP POLICY IF EXISTS evidence_read ON torchling_governance.%I',t);
    EXECUTE format('CREATE POLICY evidence_read ON torchling_governance.%I
      FOR SELECT TO rakazo_app USING (%s)',t,gate);
    EXECUTE format('DROP POLICY IF EXISTS evidence_append ON torchling_governance.%I',t);
    EXECUTE format('CREATE POLICY evidence_append ON torchling_governance.%I
      FOR INSERT TO rakazo_app WITH CHECK ((%s) AND recorded_by=nullif(current_setting(''app.user_id'',true),''''))',t,gate);
    EXECUTE format('CREATE OR REPLACE TRIGGER evidence_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
      ON torchling_governance.%I FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.evidence_reject_change()',t);
  END LOOP;
END $policies$;

GRANT INSERT (org_id,target_kind,target_id,source_sha256,source_version,location_ref,quoted_excerpt)
  ON torchling_governance.a_governance_evidence_citations TO rakazo_app;
GRANT INSERT (org_id,run_id,subject_kind,subject_id,artifact_sha256,fixture_sha256,output_sha256,status_tier,supersedes_receipt_id)
  ON torchling_governance.a_governance_eval_receipts TO rakazo_app;
GRANT INSERT (org_id,receipt_id,component_id,change_summary,observation,verdict)
  ON torchling_governance.a_evolution_edit_attributions TO rakazo_app;
GRANT INSERT (org_id,domain,cue,lesson,component_id,evidence_attribution_ids,confidence)
  ON torchling_governance.a_evolution_experience_library TO rakazo_app;
COMMIT;
