-- Preserve the governance-access checks. Only workspace_lead has a W5 caller.
-- Install before the DBA grants so a subsequent CLI can validate the new ACL.
BEGIN;
SELECT torchling_governance.check_workspace_reader();
CREATE OR REPLACE FUNCTION torchling_governance.check_workspace_reader(candidate name DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 reader oid:=to_regrole('torchling_workspace_reader');
 caller record;
 rel regclass;
 f regprocedure;
BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE oid=reader AND NOT
    (rolsuper OR rolbypassrls OR rolcanlogin OR rolcreatedb OR rolcreaterole OR rolreplication))
    OR EXISTS (SELECT FROM pg_auth_members WHERE member=reader)
    OR has_schema_privilege(reader,'torchling_governance','CREATE')
    OR EXISTS (SELECT FROM pg_class WHERE relowner=reader AND relkind IN ('r','p','v','m','f'))
 THEN RAISE EXCEPTION 'Unsafe or missing workspace reader owner'; END IF;
 FOREACH f IN ARRAY ARRAY[
   'torchling_governance.workspace_lead(text,text,text,bigint)'::regprocedure,
   'torchling_governance.workspace_sources(text,text)'::regprocedure,
   'torchling_governance.lock_workspace_source(text,text,text,bigint,uuid)'::regprocedure,
   'torchling_governance.workspace_private_bot(text,text,text,text)'::regprocedure
 ] LOOP
   IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=f AND p.proowner=reader AND p.prosecdef
      AND p.prokind='f' AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp']
      AND NOT EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
        WHERE acl.grantee<>reader AND
          (acl.is_grantable OR (acl.grantee<>'rakazo_app'::regrole AND NOT (
            f='torchling_governance.workspace_lead(text,text,text,bigint)'::regprocedure
            AND acl.grantor=reader AND acl.privilege_type='EXECUTE'
            AND EXISTS (
              SELECT FROM pg_roles b
              JOIN pg_auth_members link ON link.roleid=b.oid AND NOT link.admin_option
              JOIN pg_roles s ON s.oid=link.member
              WHERE b.oid=acl.grantee AND b.rolname='tl_w5_base'
                AND NOT (b.rolcanlogin OR b.rolinherit OR b.rolsuper OR b.rolbypassrls
                  OR b.rolcreatedb OR b.rolcreaterole OR b.rolreplication)
                AND s.rolname='tl_w5_seal_session' AND s.rolcanlogin
                AND NOT (s.rolinherit OR s.rolsuper OR s.rolbypassrls
                  OR s.rolcreatedb OR s.rolcreaterole OR s.rolreplication)
                AND NOT EXISTS (SELECT FROM pg_auth_members m
                  WHERE m.member=b.oid OR m.roleid=s.oid
                    OR (m.roleid=b.oid AND m.member<>s.oid)
                    OR (m.member=s.oid AND m.admin_option))
                AND NOT pg_has_role('rakazo_app',b.oid,'MEMBER')
                AND NOT pg_has_role(s.oid,'rakazo_app','MEMBER')
                AND NOT has_schema_privilege(b.oid,'torchling_governance','CREATE')
            )
          )))))
   THEN RAISE EXCEPTION 'Unsafe workspace function %, reapply company-workspaces.sql as migration owner',f; END IF;
 END LOOP;
 IF NOT has_schema_privilege(reader,'torchling_governance','USAGE')
   OR NOT has_schema_privilege(reader,'public','USAGE')
   OR EXISTS (SELECT FROM pg_auth_members a JOIN pg_roles r ON r.oid=a.member
     JOIN pg_namespace n ON n.nspname='torchling_governance'
     WHERE a.roleid=reader AND NOT pg_has_role(r.oid,n.nspowner,'MEMBER'))
 THEN RAISE EXCEPTION 'Review workspace reader membership and schema grants'; END IF;
 IF to_regprocedure('torchling_governance.check_governance_access()') IS NOT NULL THEN
   IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid='torchling_governance.check_governance_access()'::regprocedure
      AND p.proowner=(SELECT proowner FROM pg_proc WHERE oid='torchling_governance.check_workspace_reader(name)'::regprocedure)
      AND NOT p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'])
   THEN RAISE EXCEPTION 'Unsafe governance preflight'; END IF;
   PERFORM torchling_governance.check_governance_access();
 ELSE
  FOR caller IN SELECT * FROM (VALUES
    ('project_sources','project_id,owner_id,enabled,version,highest_seen,state,valid_until,authority_epoch','project_id'),
    ('principals','principal_id,organization_id,kind,platform,status,platform_account_id,bot_id','principal_id'),
    ('rakazo_organization_binding','organization_id,platform_organization_id','')
  ) AS needs(tbl,cols,lock_col) LOOP
    rel:=format('torchling_governance.%I',caller.tbl)::regclass;
    IF has_table_privilege(reader,rel,'SELECT,UPDATE,DELETE,TRUNCATE,TRIGGER')
       OR has_any_column_privilege(reader,rel,'INSERT,REFERENCES')
       OR EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid=rel AND a.attnum>0 AND NOT a.attisdropped
         AND (has_column_privilege(reader,rel,a.attnum,'SELECT') IS DISTINCT FROM
                (a.attname=ANY(string_to_array(caller.cols,',')))
           OR has_column_privilege(reader,rel,a.attnum,'UPDATE') IS DISTINCT FROM (a.attname=caller.lock_col)))
    THEN RAISE EXCEPTION 'Unexpected workspace reader grants on %',rel; END IF;
  END LOOP;
 END IF;
 -- Check direct, inherited, PUBLIC and SET ROLE paths of each app login.
 FOR caller IN
   SELECT DISTINCT r.oid,r.rolname,r.rolsuper,r.rolbypassrls,r.rolcreaterole
   FROM pg_roles login JOIN pg_roles r ON pg_has_role(login.oid,r.oid,'MEMBER')
   WHERE NOT login.rolsuper AND (pg_has_role(login.oid,'rakazo_app','MEMBER') OR login.rolname=candidate)
 LOOP
   IF caller.rolsuper OR caller.rolbypassrls OR caller.rolcreaterole OR caller.oid=reader
     OR has_schema_privilege(caller.oid,'torchling_governance','CREATE')
   THEN RAISE EXCEPTION 'Unsafe runtime membership for %',caller.rolname; END IF;
   FOREACH rel IN ARRAY ARRAY[
     'torchling_governance.project_sources'::regclass,
     'torchling_governance.principals'::regclass,
     'torchling_governance.rakazo_organization_binding'::regclass
   ] LOOP
     IF has_any_column_privilege(caller.oid,rel,'SELECT,INSERT,UPDATE,REFERENCES')
        OR has_table_privilege(caller.oid,rel,'DELETE,TRUNCATE,TRIGGER') THEN
       RAISE EXCEPTION 'Review existing authority grants for % on % before enabling the runtime',caller.rolname,rel;
     END IF;
   END LOOP;
 END LOOP;
END;
$$;
REVOKE EXECUTE ON FUNCTION torchling_governance.check_workspace_reader(name) FROM PUBLIC;
SELECT torchling_governance.check_workspace_reader();
COMMIT;
