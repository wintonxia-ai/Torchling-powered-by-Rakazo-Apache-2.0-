-- Run in the isolated governance database, using its migration owner.
BEGIN;
CREATE SCHEMA torchling_governance;
REVOKE ALL ON SCHEMA torchling_governance FROM PUBLIC;
CREATE TABLE torchling_governance.organizations (
    organization_id text PRIMARY KEY CHECK (organization_id = 'yansheng')
);
INSERT INTO torchling_governance.organizations VALUES ('yansheng');

CREATE TABLE torchling_governance.principals (
    principal_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id text NOT NULL REFERENCES torchling_governance.organizations,
    kind text NOT NULL CHECK (kind IN ('human','public_ai','private_ai','temporary_ai')),
    platform text NOT NULL CHECK (btrim(platform) <> ''),
    platform_account_id text NOT NULL CHECK (btrim(platform_account_id) <> ''),
    bot_id text CHECK (btrim(bot_id) <> ''),
    owner_id uuid REFERENCES torchling_governance.principals,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','suspended','revoked')),
    verification_reference text CHECK (btrim(verification_reference) <> ''),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK ((kind = 'human' AND bot_id IS NULL AND owner_id IS NULL)
        OR (kind <> 'human' AND bot_id IS NOT NULL AND owner_id IS NOT NULL)),
    CHECK (owner_id IS DISTINCT FROM principal_id),
    CHECK (status <> 'active' OR verification_reference IS NOT NULL)
);
CREATE UNIQUE INDEX human_account ON torchling_governance.principals(platform, platform_account_id)
    WHERE kind = 'human';
CREATE UNIQUE INDEX registered_bot ON torchling_governance.principals(platform, bot_id)
    WHERE bot_id IS NOT NULL;

CREATE FUNCTION torchling_governance.guard_principal() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Revoke a principal to retain its identity history';
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF ROW(OLD.principal_id, OLD.organization_id, OLD.kind, OLD.platform, OLD.platform_account_id, OLD.bot_id, OLD.owner_id, OLD.created_at)
          IS DISTINCT FROM ROW(NEW.principal_id, NEW.organization_id, NEW.kind, NEW.platform, NEW.platform_account_id, NEW.bot_id, NEW.owner_id, NEW.created_at)
          OR (OLD.status = 'revoked' AND NEW.status <> 'revoked') THEN
            RAISE EXCEPTION 'Principal binding is immutable';
        END IF;
        NEW.updated_at := clock_timestamp();
    END IF;
    IF TG_OP = 'INSERT' AND NEW.status <> 'pending' THEN
        RAISE EXCEPTION 'New registrations must be pending';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER protect_principal BEFORE INSERT OR UPDATE OR DELETE ON torchling_governance.principals
    FOR EACH ROW EXECUTE FUNCTION torchling_governance.guard_principal();
COMMIT;
