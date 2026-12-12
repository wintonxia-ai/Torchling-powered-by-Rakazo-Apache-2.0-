BEGIN;
-- Enrollment is an independently administered trust input. No boot-time seed
-- and no HTTP endpoint may assign a human identity, mandate, key or role definition.
CREATE TABLE torchling_governance.appointment_people (
  principal_id uuid PRIMARY KEY REFERENCES torchling_governance.principals,
  person_id uuid NOT NULL,
  mandate text NOT NULL CHECK(mandate IN ('employee','governor','summer')),
  public_key text UNIQUE,
  evidence_sha256 text NOT NULL CHECK(evidence_sha256 ~ '^[a-f0-9]{64}$'),
  enabled boolean NOT NULL DEFAULT true,
  CHECK(mandate='employee' OR public_key IS NOT NULL)
);
CREATE UNIQUE INDEX current_appointment_summer ON torchling_governance.appointment_people(mandate) WHERE mandate='summer' AND enabled;
CREATE TABLE torchling_governance.position_versions (
  id uuid PRIMARY KEY, code text NOT NULL, revision integer NOT NULL CHECK(revision>0),
  name text NOT NULL, goal text NOT NULL, responsibilities text NOT NULL, exclusions text NOT NULL,
  reports_to uuid NOT NULL REFERENCES torchling_governance.principals,
  tasks text[] NOT NULL CHECK(cardinality(tasks)>0),
  operations jsonb NOT NULL CHECK(jsonb_typeof(operations)='array' AND jsonb_array_length(operations)>0),
  requires_approval text[] NOT NULL, deliverables text[] NOT NULL CHECK(cardinality(deliverables)>0),
  owner_id uuid NOT NULL REFERENCES torchling_governance.principals, UNIQUE(code,revision)
);
CREATE TRIGGER immutable_position BEFORE UPDATE OR DELETE OR TRUNCATE ON torchling_governance.position_versions
  FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.reject_event_change();
CREATE TABLE torchling_governance.appointments (
  id uuid PRIMARY KEY, target uuid NOT NULL REFERENCES torchling_governance.principals,
  space_id text NOT NULL, requested_by uuid NOT NULL REFERENCES torchling_governance.principals,
  operation text NOT NULL CHECK(operation IN ('appoint','change','retire')),
  position_id uuid REFERENCES torchling_governance.position_versions,
  base_version integer NOT NULL CHECK(base_version>=0),
  valid_until bigint NOT NULL CHECK(valid_until>0), justification text NOT NULL, digest text NOT NULL, state text NOT NULL DEFAULT 'requested'
    CHECK(state IN ('requested','reviewed','approved','rejected','applied')),
  CHECK((operation='retire')=(position_id IS NULL))
);
CREATE FUNCTION torchling_governance.preserve_appointment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND (to_jsonb(NEW)-'state')=(to_jsonb(OLD)-'state') THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Appointment terms are immutable';
END;$$;
CREATE TRIGGER preserve_appointment BEFORE UPDATE OR DELETE ON torchling_governance.appointments FOR EACH ROW EXECUTE FUNCTION torchling_governance.preserve_appointment();
CREATE TABLE torchling_governance.appointment_audit (
  trace_id uuid PRIMARY KEY, request_id uuid NOT NULL, actor uuid, action text NOT NULL, reason text NOT NULL,
  digest text, person_id uuid, mandate text, proof text, proof_expires bigint,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX appointment_history ON torchling_governance.appointment_audit(request_id,recorded_at);
CREATE UNIQUE INDEX accepted_appointment_step ON torchling_governance.appointment_audit(request_id,action) WHERE reason='ACCEPTED';
CREATE TRIGGER immutable_appointment_audit BEFORE UPDATE OR DELETE OR TRUNCATE ON torchling_governance.appointment_audit
  FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.reject_event_change();
CREATE TABLE torchling_governance.public_roster (
  principal_id uuid PRIMARY KEY REFERENCES torchling_governance.principals,
  version integer NOT NULL CHECK(version>0), position_id uuid REFERENCES torchling_governance.position_versions,
  request_id uuid NOT NULL UNIQUE REFERENCES torchling_governance.appointments
);
CREATE FUNCTION torchling_governance.require_public_roster() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind='public_ai' AND NEW.status='active' AND OLD.status IS DISTINCT FROM 'active' THEN
    PERFORM 1 FROM torchling_governance.public_roster WHERE principal_id=NEW.principal_id AND position_id IS NOT NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PUBLIC_AI_NOT_APPOINTED'; END IF;
  END IF;
  RETURN NEW;
END;$$;
CREATE TRIGGER require_public_roster BEFORE UPDATE OF status ON torchling_governance.principals
  FOR EACH ROW EXECUTE FUNCTION torchling_governance.require_public_roster();
ALTER TABLE torchling_governance.project_grants ADD COLUMN roster_version integer;
CREATE FUNCTION torchling_governance.bind_position_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.roster_version:=NULL;
  IF EXISTS(SELECT 1 FROM torchling_governance.principals WHERE principal_id=NEW.principal_id AND kind='public_ai') THEN
    SELECT version INTO NEW.roster_version FROM torchling_governance.public_roster
    WHERE principal_id=NEW.principal_id AND position_id IS NOT NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PUBLIC_AI_NOT_APPOINTED'; END IF;
  END IF;
  RETURN NEW;
END;$$;
CREATE TRIGGER public_grant_position BEFORE INSERT ON torchling_governance.project_grants
  FOR EACH ROW EXECUTE FUNCTION torchling_governance.bind_position_version();
CREATE FUNCTION torchling_governance.position_guard(subject uuid, expected integer, task text, op jsonb)
RETURNS boolean LANGUAGE plpgsql VOLATILE AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM torchling_governance.principals WHERE principal_id=subject AND kind='public_ai') THEN RETURN true; END IF;
  PERFORM 1 FROM torchling_governance.public_roster r JOIN torchling_governance.position_versions v ON v.id=r.position_id
    WHERE r.principal_id=subject AND r.version=expected AND task=ANY(v.tasks)
    AND EXISTS(SELECT 1 FROM jsonb_array_elements(v.operations) entry WHERE entry=op)
    FOR SHARE OF r;
  RETURN FOUND;
END;$$;
COMMIT;
