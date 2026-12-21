BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
DO $target$
BEGIN
 IF current_setting('wave1.target_db',true) IS DISTINCT FROM current_database()::text
 OR current_database() !~ '^torchling_[a-z0-9_]*[a-f0-9]{10,}$'
 OR current_user <> 'tlowner' OR session_user <> current_user
 OR current_setting('server_version_num')::int / 10000 <> 15 OR pg_is_in_recovery()
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR inet_server_port() <> 55434
 OR (SELECT system_identifier FROM pg_control_system()) <> 7718798608938556652
 OR NOT EXISTS (SELECT FROM pg_database d JOIN pg_namespace n ON n.nspowner=d.datdba
    WHERE d.datname=current_database() AND d.datdba='tlowner'::regrole AND d.oid<>16384
    AND d.datcollate='C' AND d.datctype='C' AND d.encoding=6 AND n.nspname='torchling_governance')
 OR (SELECT count(*)<>1 OR bool_and(id='tl3-local') IS NOT TRUE FROM public.organization)
 OR (SELECT count(*)<13 OR bool_and(email LIKE '%@example.invalid') IS NOT TRUE FROM public."user")
 THEN RAISE EXCEPTION 'expected verified local Wave 1 clone'; END IF;
END
$target$;

SELECT torchling_governance.check_workspace_reader();

-- Only the direct table-level reads from the restored snapshot are obsolete.
-- Do not silently remove a distinct column contract, a grant chain or a
-- reader dependency. Existing reader-owned functions remain the only API.
DO $contract$
DECLARE rel regclass; app oid:='rakazo_app'::regrole;
BEGIN
 IF (SELECT count(*) FROM pg_proc p
   WHERE p.proowner='torchling_workspace_reader'::regrole AND p.prosecdef
     AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AND has_function_privilege(app,p.oid,'EXECUTE')
     AND (p.oid,encode(sha256(convert_to(replace(p.prosrc,chr(13)||chr(10),chr(10)),'UTF8')),'hex')) IN (
       ('torchling_governance.gov_requests(text,text,uuid,uuid)'::regprocedure,
        '7a89d5167261d1ba5a67b7f8f4f6fc9214d9e9abac28b6e34a106313585e674d'),
       ('torchling_governance.gov_transition(text,jsonb,text,uuid)'::regprocedure,
        '7fdefa760918105d71ce7381b44a71cd58670869d2da47a1cd2755148d4f3c94'))) <> 2
   OR has_function_privilege(app,'torchling_governance.pi_appointment_bot(text,uuid,text,boolean)','EXECUTE')
 THEN RAISE EXCEPTION 'install and verify 05 before restricting appointment reads'; END IF;
 FOREACH rel IN ARRAY ARRAY['torchling_governance.appointments'::regclass,
                            'torchling_governance.appointment_audit'::regclass] LOOP
   IF NOT EXISTS(SELECT FROM pg_class c WHERE c.oid=rel AND c.relowner='tlowner'::regrole AND c.relkind='r')
     OR EXISTS(SELECT FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) x
        WHERE a.attrelid=rel AND x.grantee=app AND x.privilege_type='SELECT')
     OR EXISTS(SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) x
        WHERE c.oid=rel AND x.grantee=app AND x.privilege_type='SELECT'
         AND (x.is_grantable OR x.grantor<>c.relowner))
     OR EXISTS(SELECT FROM pg_depend d WHERE d.refclassid='pg_class'::regclass AND d.refobjid=rel
        AND d.classid IN ('pg_rewrite'::regclass,'pg_policy'::regclass))
   THEN RAISE EXCEPTION 'review changed appointment read dependencies'; END IF;
 END LOOP;
END
$contract$;

REVOKE SELECT ON TABLE torchling_governance.appointments,
 torchling_governance.appointment_audit FROM rakazo_app RESTRICT;

DO $verify$
DECLARE rel regclass;
BEGIN
 FOREACH rel IN ARRAY ARRAY['torchling_governance.appointments'::regclass,
                            'torchling_governance.appointment_audit'::regclass] LOOP
  IF has_table_privilege('rakazo_app',rel,'SELECT') OR has_any_column_privilege('rakazo_app',rel,'SELECT')
  THEN RAISE EXCEPTION 'unexpected inherited appointment reads'; END IF;
 END LOOP;
 PERFORM torchling_governance.check_workspace_reader();
END
$verify$;
COMMIT;
