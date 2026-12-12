BEGIN;
-- Enrollment is deliberately separate from event delivery. A source can only publish
-- for enrolled project IDs, and cannot nominate an arbitrary platform account.
CREATE TABLE torchling_governance.project_sources (
 project_id text PRIMARY KEY, public_key_pem text NOT NULL, enabled boolean NOT NULL DEFAULT true,
 version bigint NOT NULL DEFAULT 0, highest_seen bigint NOT NULL DEFAULT 0,
 authority_epoch bigint NOT NULL DEFAULT 1, owner_id uuid REFERENCES torchling_governance.principals,
 state text NOT NULL DEFAULT 'unknown' CHECK(state IN ('unknown','active','closed')),
 valid_until timestamptz NOT NULL DEFAULT '-infinity'
);
CREATE TABLE torchling_governance.source_owners (
 project_id text NOT NULL REFERENCES torchling_governance.project_sources, external_id text NOT NULL,
 human_id uuid NOT NULL REFERENCES torchling_governance.principals, PRIMARY KEY(project_id,external_id)
);
CREATE TABLE torchling_governance.project_events (
 event_id uuid PRIMARY KEY, project_id text NOT NULL REFERENCES torchling_governance.project_sources,
 version bigint NOT NULL, digest text NOT NULL, trace_id uuid NOT NULL, UNIQUE(project_id,version)
);
CREATE TRIGGER immutable_project_events BEFORE UPDATE OR DELETE OR TRUNCATE ON torchling_governance.project_events
 FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.reject_event_change();
ALTER TABLE torchling_governance.project_grants ADD COLUMN source_epoch bigint;
CREATE FUNCTION torchling_governance.bind_source_epoch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 SELECT authority_epoch INTO NEW.source_epoch FROM torchling_governance.project_sources s
 JOIN torchling_governance.principals p ON p.principal_id=s.owner_id
 WHERE project_id=NEW.project_id AND enabled AND version=highest_seen AND s.state='active' AND valid_until>clock_timestamp()
 AND s.owner_id=NEW.approved_by AND p.kind='human' AND p.status='active' FOR SHARE OF s,p;
 IF NOT FOUND THEN RAISE EXCEPTION 'PROJECT_AUTHORITY_UNAVAILABLE'; END IF;
 RETURN NEW;
END;$$;
CREATE TRIGGER bind_grant_authority BEFORE INSERT ON torchling_governance.project_grants
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.bind_source_epoch();
CREATE FUNCTION torchling_governance.project_guard(p_id text, approved uuid, approved_epoch bigint) RETURNS text LANGUAGE plpgsql VOLATILE AS $$
DECLARE s torchling_governance.project_sources%ROWTYPE;
BEGIN
 SELECT * INTO s FROM torchling_governance.project_sources WHERE project_id=p_id FOR SHARE;
 IF NOT FOUND OR NOT s.enabled OR s.version<>s.highest_seen OR s.state='unknown' OR s.valid_until<=clock_timestamp() THEN RETURN 'PROJECT_AUTHORITY_UNAVAILABLE'; END IF;
 IF s.state='closed' THEN RETURN 'PROJECT_CLOSED'; END IF;
 IF s.owner_id IS DISTINCT FROM approved OR s.authority_epoch IS DISTINCT FROM approved_epoch THEN RETURN 'PROJECT_REAPPROVAL_REQUIRED'; END IF;
 PERFORM 1 FROM torchling_governance.principals WHERE principal_id=approved AND kind='human' AND status='active' FOR SHARE;
 IF NOT FOUND THEN RETURN 'PROJECT_AUTHORITY_UNAVAILABLE'; END IF;
 RETURN NULL;
END;$$;
COMMIT;
