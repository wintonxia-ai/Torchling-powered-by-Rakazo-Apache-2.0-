-- Optional C1 step 3. Run as the existing non-privileged C1 owner after
-- torchling-customer-access.sql and torchling-customer-retention.sql.
-- An administrator separately provisions two NOLOGIN groups, neither owning
-- objects nor inheriting other roles. Give each service login just one group.
-- No login, membership, gate or customer data is created here.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL search_path=pg_catalog,pg_temp;
DO $customer_roles$
DECLARE
  operators constant text := 'torchling_customer_operator';
  maintenance constant text := 'torchling_customer_maintenance';
  target text;
  routine regprocedure;
  allowed text;
  caller text;
  rel regclass;
BEGIN
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN (operators,maintenance)
      AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))<>2
    OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rakazo_app' AND NOT rolsuper AND NOT rolbypassrls)
    OR EXISTS (SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  THEN RAISE EXCEPTION 'Require a separate C1 owner, application role and two restricted NOLOGIN groups'; END IF;

  IF EXISTS (SELECT FROM pg_auth_members WHERE member IN (operators::regrole,maintenance::regrole))
    OR EXISTS (
      SELECT FROM pg_roles r WHERE NOT r.rolsuper
        AND (pg_has_role(r.oid,operators,'MEMBER') OR pg_has_role(r.oid,maintenance,'MEMBER'))
        AND (r.rolbypassrls OR r.rolcreaterole OR r.rolreplication
          OR pg_has_role(r.oid,current_user,'MEMBER') OR pg_has_role(r.oid,'rakazo_app','MEMBER')
          OR (pg_has_role(r.oid,operators,'MEMBER') AND pg_has_role(r.oid,maintenance,'MEMBER')))
    ) THEN RAISE EXCEPTION 'Overlapping or privileged C1 role membership'; END IF;

  FOREACH caller IN ARRAY ARRAY[operators,maintenance,'rakazo_app'] LOOP
    IF has_schema_privilege(caller,'torchling_governance','CREATE') THEN
      RAISE EXCEPTION 'C1 callers cannot create governance objects';
    END IF;
    FOREACH target IN ARRAY ARRAY['customer_gate','customer_scope','customer_record','customer_audit'] LOOP
      rel:=format('torchling_governance.%I',target)::regclass;
      IF NOT EXISTS (SELECT FROM pg_class WHERE oid=rel AND relowner=current_user::regrole AND relrowsecurity)
         OR has_table_privilege(caller,rel,'DELETE,TRUNCATE,TRIGGER')
         OR has_any_column_privilege(caller,rel,'SELECT,INSERT,UPDATE,REFERENCES') THEN
        RAISE EXCEPTION 'Unexpected C1 table owner, RLS or access on %',rel;
      END IF;
    END LOOP;
  END LOOP;

  GRANT USAGE ON SCHEMA torchling_governance TO torchling_customer_operator,torchling_customer_maintenance;
  IF NOT has_schema_privilege(operators,'torchling_governance','USAGE')
     OR NOT has_schema_privilege(maintenance,'torchling_governance','USAGE') THEN
    RAISE EXCEPTION 'C1 owner must be able to grant schema usage';
  END IF;
  FOR target,allowed IN SELECT * FROM (VALUES
    -- Trusted gateway enrollment, internal line/assistant ingestion and revocation.
    ('customer_enroll(text,uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz)',operators),
    ('customer_append(text,uuid,jsonb,integer,text,uuid,uuid,text)',operators),
    ('customer_revoke(text,uuid)',operators),
    -- Dedicated retention pool. Quarantine and verify cleanup before release.
    ('customer_quarantine(text,uuid)',maintenance),
    ('customer_sweep(text,uuid,boolean)',maintenance),
    ('customer_release(text,uuid)',maintenance)
  ) AS assignments(signature,grantee) LOOP
    routine:=to_regprocedure('torchling_governance.'||target);
    IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=routine AND p.proowner=current_user::regrole
        AND p.prokind='f' AND p.prosecdef
        AND 'search_path=pg_catalog, pg_temp'=ANY(p.proconfig)) THEN
      RAISE EXCEPTION 'Missing or unsafe C1 function %',target;
    END IF;
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC,rakazo_app,torchling_customer_operator,torchling_customer_maintenance',routine);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine,allowed);
    IF EXISTS (SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) acl
        WHERE p.oid=routine AND acl.grantee<>p.proowner
        AND (acl.grantee<>allowed::regrole OR acl.is_grantable)) THEN
      RAISE EXCEPTION 'Unexpected existing grantee for %',target;
    END IF;
    FOREACH caller IN ARRAY ARRAY[operators,maintenance,'rakazo_app'] LOOP
      IF has_function_privilege(caller,routine,'EXECUTE') IS DISTINCT FROM (caller=allowed) THEN
        RAISE EXCEPTION 'Incorrect C1 execution rights on % for %',target,caller;
      END IF;
    END LOOP;
  END LOOP;
  -- No C1 helper, overload or extra role link may silently enlarge the surface.
  FOREACH caller IN ARRAY ARRAY[operators,maintenance,'rakazo_app'] LOOP
    IF (
      SELECT count(*) FROM pg_proc p WHERE p.pronamespace='torchling_governance'::regnamespace
        AND left(p.proname,9)='customer_' AND has_function_privilege(caller,p.oid,'EXECUTE')
    )<> (CASE WHEN caller='rakazo_app' THEN 2 ELSE 3 END) OR (caller='rakazo_app' AND (
      NOT has_function_privilege(caller,'torchling_governance.customer_delivery(text,uuid,text,jsonb,uuid[])','EXECUTE')
      OR NOT has_function_privilege(caller,'torchling_governance.customer_exchange(text,uuid,text,jsonb,integer,uuid,uuid,uuid,text)','EXECUTE')
    )) THEN RAISE EXCEPTION 'Unexpected C1 execution surface for %',caller; END IF;
  END LOOP;
END;
$customer_roles$;
COMMIT;
