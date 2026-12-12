-- Isolated fixture. Successful and failed operations are rolled back together.
BEGIN;
DO $$
DECLARE actor uuid; agent uuid;
BEGIN
    BEGIN
        INSERT INTO torchling_governance.organizations VALUES ('another');
        RAISE EXCEPTION 'second organization accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    INSERT INTO torchling_governance.principals(organization_id,kind,platform,platform_account_id)
        VALUES ('yansheng','human','fixture','employee') RETURNING principal_id INTO actor;
    INSERT INTO torchling_governance.principals(organization_id,kind,platform,platform_account_id,owner_id,bot_id)
        VALUES ('yansheng','private_ai','fixture','employee',actor,'bot:a') RETURNING principal_id INTO agent;
    IF (SELECT status FROM torchling_governance.principals WHERE principal_id=agent) <> 'pending' THEN
        RAISE EXCEPTION 'registration not pending';
    END IF;
    BEGIN
        UPDATE torchling_governance.principals SET status='active' WHERE principal_id=agent;
        RAISE EXCEPTION 'unverified activation accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    UPDATE torchling_governance.principals SET verification_reference='fixture:verified',status='active'
        WHERE principal_id=agent;
    UPDATE torchling_governance.principals SET status='revoked' WHERE principal_id=agent;
    BEGIN
        UPDATE torchling_governance.principals SET status='active' WHERE principal_id=agent;
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Principal binding is immutable' THEN RAISE; END IF;
    END;
    IF (SELECT status FROM torchling_governance.principals WHERE principal_id=agent) <> 'revoked' THEN
        RAISE EXCEPTION 'terminal revocation lost';
    END IF;
END;
$$;
ROLLBACK;
