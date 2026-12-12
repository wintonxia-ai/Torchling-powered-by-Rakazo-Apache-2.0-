BEGIN;
CREATE TABLE torchling_governance.project_grants (
    grant_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    principal_id uuid NOT NULL REFERENCES torchling_governance.principals,
    project_id text NOT NULL CHECK (btrim(project_id) <> ''),
    task_id text NOT NULL CHECK (btrim(task_id) <> ''),
    policy_version text NOT NULL CHECK (btrim(policy_version) <> ''),
    approved_by uuid NOT NULL REFERENCES torchling_governance.principals,
    approval_id uuid NOT NULL UNIQUE,
    approved_at timestamptz NOT NULL,
    valid_from timestamptz NOT NULL,
    expires_at timestamptz NOT NULL CHECK (expires_at > valid_from),
    operations jsonb NOT NULL CHECK (jsonb_typeof(operations) = 'array' AND jsonb_array_length(operations) > 0),
    prohibitions jsonb NOT NULL CHECK (jsonb_typeof(prohibitions) = 'array'),
    deliverables text[] NOT NULL CHECK (cardinality(deliverables) > 0),
    acceptor_id uuid NOT NULL REFERENCES torchling_governance.principals,
    revocation_conditions text NOT NULL CHECK (btrim(revocation_conditions) <> ''),
    revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
    revocation_epoch bigint NOT NULL DEFAULT 0 CHECK (revocation_epoch >= 0),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked'))
);
-- One transaction domain only. No acknowledgment of external writers is implied.
CREATE TABLE torchling_governance.grant_revocations (
    event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    grant_id uuid NOT NULL UNIQUE REFERENCES torchling_governance.project_grants,
    actor_id uuid NOT NULL REFERENCES torchling_governance.principals,
    request_id uuid NOT NULL UNIQUE,
    expected_revision bigint NOT NULL,
    reason text NOT NULL CHECK (btrim(reason) <> ''),
    trace_id uuid NOT NULL,
    policy_version text NOT NULL,
    revision bigint NOT NULL,
    revocation_epoch bigint NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION torchling_governance.reject_event_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Audit events are append only';
END;
$$;
CREATE TRIGGER immutable_revocation BEFORE UPDATE OR DELETE OR TRUNCATE
    ON torchling_governance.grant_revocations FOR EACH STATEMENT
    EXECUTE FUNCTION torchling_governance.reject_event_change();

-- The governance service authenticates and authorizes the actor first.
-- This internal operation deliberately has no membership or public API grant.
CREATE FUNCTION torchling_governance.revoke_local_grant(
    target uuid, actor uuid, expected bigint, request_key uuid, reason_text text, trace uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET lock_timeout TO '1s' AS $$
DECLARE g torchling_governance.project_grants; e torchling_governance.grant_revocations;
BEGIN
    SELECT * INTO STRICT g FROM torchling_governance.project_grants WHERE grant_id=target FOR UPDATE;
    SELECT * INTO e FROM torchling_governance.grant_revocations WHERE request_id=request_key;
    IF FOUND THEN
        IF (e.grant_id,e.actor_id,e.expected_revision,e.reason) IS DISTINCT FROM
           (target,actor,expected,reason_text) THEN RAISE EXCEPTION 'Idempotency conflict'; END IF;
        RETURN e.event_id;
    END IF;
    IF g.status <> 'active' OR g.revision IS DISTINCT FROM expected THEN
        RAISE EXCEPTION 'Grant version conflict';
    END IF;
    UPDATE torchling_governance.project_grants
        SET status='revoked',revision=revision+1,revocation_epoch=revocation_epoch+1
        WHERE grant_id=target RETURNING * INTO g;
    INSERT INTO torchling_governance.grant_revocations
        (grant_id,actor_id,request_id,expected_revision,reason,trace_id,policy_version,revision,revocation_epoch)
        VALUES(target,actor,request_key,expected,reason_text,trace,g.policy_version,g.revision,g.revocation_epoch)
        RETURNING * INTO e;
    RETURN e.event_id;
END;
$$;
REVOKE ALL ON FUNCTION torchling_governance.revoke_local_grant(uuid,uuid,bigint,uuid,text,uuid) FROM PUBLIC;
COMMIT;
