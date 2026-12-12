BEGIN;
DO $$
DECLARE a uuid; b uuid; g uuid; k uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); event uuid;
BEGIN
    INSERT INTO torchling_governance.principals(organization_id,kind,platform,platform_account_id)
        VALUES('yansheng','human','fixture','lead') RETURNING principal_id INTO a;
    INSERT INTO torchling_governance.principals(organization_id,kind,platform,platform_account_id,owner_id,bot_id)
        VALUES('yansheng','temporary_ai','fixture','lead',a,'assistant') RETURNING principal_id INTO b;
    INSERT INTO torchling_governance.project_grants(principal_id,project_id,task_id,policy_version,approved_by,
        approval_id,approved_at,valid_from,expires_at,operations,prohibitions,deliverables,acceptor_id,revocation_conditions)
        VALUES(b,'project','task','fixture',a,gen_random_uuid(),now(),now(),now()+interval '1 day',
        '[{"resource":"document","tool":"notes","action":"read"}]','[]'::jsonb,ARRAY['draft'],a,'task closed')
        RETURNING grant_id INTO g;
    BEGIN
        PERFORM torchling_governance.revoke_local_grant(g,a,2,k,'withdraw',t);
        RAISE EXCEPTION 'unexpected stale write';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'Grant version conflict' THEN RAISE; END IF; END;
    BEGIN
        PERFORM torchling_governance.revoke_local_grant(g,a,1,k,'',t);
        RAISE EXCEPTION 'missing audit accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    IF (SELECT revision FROM torchling_governance.project_grants WHERE grant_id=g) <> 1 THEN
        RAISE EXCEPTION 'failed audit changed grant';
    END IF;
    event:=torchling_governance.revoke_local_grant(g,a,1,k,'withdraw',t);
    IF torchling_governance.revoke_local_grant(g,a,1,k,'withdraw',t) <> event THEN
        RAISE EXCEPTION 'retry did not reuse original receipt';
    END IF;
    BEGIN
        PERFORM torchling_governance.revoke_local_grant(g,a,1,k,'different',t);
        RAISE EXCEPTION 'idempotency misuse accepted';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'Idempotency conflict' THEN RAISE; END IF; END;
    IF (SELECT count(*) FROM torchling_governance.grant_revocations WHERE grant_id=g) <> 1 OR
       (SELECT (status,revision,revocation_epoch) IS DISTINCT FROM ('revoked'::text,2::bigint,1::bigint)
        FROM torchling_governance.project_grants WHERE grant_id=g) THEN RAISE EXCEPTION 'bad final state'; END IF;
END;
$$;
ROLLBACK;
