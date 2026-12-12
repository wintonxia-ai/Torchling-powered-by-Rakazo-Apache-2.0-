-- Version contents and history are append-only. An approval applies inside one organization.
CREATE TABLE IF NOT EXISTS torchling_governance.skill_center_versions (
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  skill text NOT NULL,
  version text NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  package jsonb NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org, skill, version),
  CHECK (skill=package->>'id' AND version=package->>'version' AND digest=package->>'digest')
);
CREATE TABLE IF NOT EXISTS torchling_governance.skill_center_guides (
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  digest text NOT NULL,
  title text NOT NULL,
  content text NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org,digest)
);
CREATE TABLE IF NOT EXISTS torchling_governance.skill_center_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org text NOT NULL, skill text NOT NULL, version text NOT NULL,
  actor_id text NOT NULL, actor_name text NOT NULL,
  action text NOT NULL CHECK(action IN ('tested','submitted','approved','rejected','activated','disabled','installed','removed')),
  case_id text, result text CHECK(result IN ('pass','fail')), note text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org,skill,version) REFERENCES torchling_governance.skill_center_versions(org,skill,version),
  CHECK ((action='tested')=(case_id IS NOT NULL AND result IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS skill_center_event_lookup ON torchling_governance.skill_center_events(org,skill,version,seq DESC);
CREATE TABLE IF NOT EXISTS torchling_governance.skill_center_active (
  org text NOT NULL, skill text NOT NULL, version text NOT NULL,
  PRIMARY KEY(org,skill),
  FOREIGN KEY(org,skill,version) REFERENCES torchling_governance.skill_center_versions(org,skill,version)
);
CREATE TABLE IF NOT EXISTS torchling_governance.skill_center_installs (
  org text NOT NULL, skill text NOT NULL, version text NOT NULL,
  uid text NOT NULL, space text NOT NULL,
  native_id text UNIQUE NOT NULL REFERENCES public.agent_skills(id) ON DELETE CASCADE,
  PRIMARY KEY(org,skill,uid,space),
  FOREIGN KEY(org,skill,version) REFERENCES torchling_governance.skill_center_versions(org,skill,version)
);
CREATE OR REPLACE FUNCTION torchling_governance.reject_skill_center_edit() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Skill content and audit events are immutable'; END; $$;
DO $$ BEGIN
  IF NOT EXISTS(SELECT FROM pg_trigger WHERE tgname='skill_center_version_immutable' AND tgrelid='torchling_governance.skill_center_versions'::regclass) THEN
    CREATE TRIGGER skill_center_version_immutable BEFORE UPDATE OR DELETE ON torchling_governance.skill_center_versions FOR EACH ROW EXECUTE FUNCTION torchling_governance.reject_skill_center_edit();
  END IF;
  IF NOT EXISTS(SELECT FROM pg_trigger WHERE tgname='skill_center_event_immutable' AND tgrelid='torchling_governance.skill_center_events'::regclass) THEN
    CREATE TRIGGER skill_center_event_immutable BEFORE UPDATE OR DELETE ON torchling_governance.skill_center_events FOR EACH ROW EXECUTE FUNCTION torchling_governance.reject_skill_center_edit();
  END IF;
END; $$;
CREATE TABLE IF NOT EXISTS torchling_governance.skill_center_reads (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org text NOT NULL, skill text NOT NULL, version text NOT NULL, digest text NOT NULL,
  uid text NOT NULL, space text NOT NULL, bot text NOT NULL, run text NOT NULL,
  outcome text NOT NULL CHECK(outcome IN ('loaded','missing_file')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(org,skill,version) REFERENCES torchling_governance.skill_center_versions(org,skill,version)
);
CREATE INDEX IF NOT EXISTS skill_center_read_lookup ON torchling_governance.skill_center_reads(org,skill,version,uid,seq DESC);
CREATE OR REPLACE FUNCTION torchling_governance.keep_managed_skill_private() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN
  IF TG_TABLE_NAME='agent_skill_spaces' THEN
    IF EXISTS(SELECT FROM torchling_governance.skill_center_installs WHERE native_id=NEW."skillId") THEN
      RAISE EXCEPTION 'Managed skill is scoped to its private workspace';
    END IF;
  ELSIF OLD.id LIKE 'torchskill-%' AND EXISTS(SELECT FROM torchling_governance.skill_center_installs WHERE native_id=OLD.id) THEN
    RAISE EXCEPTION 'Managed skill snapshot is immutable';
  END IF;
  RETURN NEW;
END; $$;
DO $$ BEGIN
  IF NOT EXISTS(SELECT FROM pg_trigger WHERE tgname='skill_center_native_scope' AND tgrelid='public.agent_skill_spaces'::regclass) THEN
    CREATE TRIGGER skill_center_native_scope BEFORE INSERT OR UPDATE ON public.agent_skill_spaces FOR EACH ROW EXECUTE FUNCTION torchling_governance.keep_managed_skill_private();
  END IF;
  IF NOT EXISTS(SELECT FROM pg_trigger WHERE tgname='skill_center_native_immutable' AND tgrelid='public.agent_skills'::regclass) THEN
    CREATE TRIGGER skill_center_native_immutable BEFORE UPDATE ON public.agent_skills FOR EACH ROW EXECUTE FUNCTION torchling_governance.keep_managed_skill_private();
  END IF;
END; $$;
