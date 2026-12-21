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

-- Only the existing reader-owned entry points may invoke this function.
-- Resolve the origin exclusively from an immutable appointment, never from
-- the request body. A local switch is confined to an already authorized
-- company catalog. gov_bots checks native and dedicated Bot eligibility.
CREATE OR REPLACE FUNCTION torchling_governance.pi_appointment_bot(
 sid text, rid uuid, wanted text, writing boolean)
RETURNS TABLE(id text,name text,owner_account text,native_space text,live boolean,thread_ready boolean)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $scope$
DECLARE h record; origin_space text; applicant_uid text;
BEGIN
 IF current_user<>'torchling_workspace_reader' OR session_user<>'rakazo_app' OR wanted IS NULL THEN RETURN; END IF;
 SELECT * INTO h FROM torchling_governance.gov_actor(sid);
 IF NOT FOUND THEN RETURN; END IF;
 IF rid IS NULL THEN
  RETURN QUERY SELECT * FROM torchling_governance.gov_bots(sid,wanted,writing);
  RETURN;
 END IF;
 SELECT r.space_id,app.platform_account_id INTO origin_space,applicant_uid
 FROM torchling_governance.appointments r
 JOIN torchling_governance.principals p ON p.principal_id=r.target AND p.bot_id=wanted AND p.organization_id=h.domain_id
 JOIN torchling_governance.principals app ON app.principal_id=r.requested_by AND app.organization_id=h.domain_id
 WHERE r.id=rid AND app.kind='human' AND app.platform='rakazo' AND p.kind='public_ai' AND p.platform='rakazo'
 FOR SHARE OF app,p;
 IF NOT FOUND THEN RETURN; END IF;
 IF origin_space=h.scope_id AND NOT writing THEN
   RETURN QUERY SELECT * FROM torchling_governance.gov_bots(sid,wanted,false);
   RETURN;
 END IF;
 IF origin_space<>h.scope_id THEN
  IF h.admin IS NOT TRUE OR NOT EXISTS (
     SELECT FROM torchling_governance.personal_workspaces home
     WHERE home.uid=h.user_id AND home.space=h.scope_id AND home.org=h.org_id)
  THEN RETURN; END IF;
  PERFORM FROM torchling_governance.company_workspaces c
   WHERE c.org=h.org_id AND c.shared=origin_space FOR SHARE OF c;
  IF NOT FOUND THEN RETURN; END IF;
 END IF;
 -- Confirm applicant eligibility at the original Space, independently of
 -- the reviewing administrator. Do not disclose an inactive applicant.
 PERFORM FROM torchling_governance.appointments r
 JOIN torchling_governance.principals app ON app.principal_id=r.requested_by AND app.status='active'
 JOIN public."user" u ON u.id=app.platform_account_id AND u."deactivatedAt" IS NULL
 JOIN public.member m ON m."organizationId"=h.org_id AND m."userId"=u.id AND m.role IN ('owner','admin','member')
 JOIN public.space_members sm ON sm."spaceId"=origin_space AND sm."organizationId"=h.org_id
   AND sm."userId"=u.id AND sm.role IN ('owner','member')
 JOIN public.spaces s ON s.id=sm."spaceId" AND s."organizationId"=h.org_id
 WHERE r.id=rid AND r.space_id=origin_space AND u.id=applicant_uid AND app.organization_id=h.domain_id
   AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
   AND EXISTS(SELECT FROM torchling_governance.visible_workspaces(h.org_id,u.id) v WHERE v.id=origin_space)
 FOR SHARE OF app,u,m,sm,s;
 IF NOT FOUND THEN RETURN; END IF;
 IF origin_space<>h.scope_id THEN
  PERFORM set_config('app.space_id',origin_space,true);
  -- gov_actor verifies the *same* live reviewer is also a catalog member.
  PERFORM FROM torchling_governance.gov_actor(sid) a WHERE a.user_id=h.user_id AND a.admin
    AND a.org_id=h.org_id AND a.domain_id=h.domain_id AND a.scope_id=origin_space
    AND a.principal_id IS NOT DISTINCT FROM h.principal_id;
  IF NOT FOUND THEN PERFORM set_config('app.space_id',h.scope_id,true); RETURN; END IF;
 END IF;
 RETURN QUERY SELECT * FROM torchling_governance.gov_bots(sid,wanted,writing);
 IF origin_space<>h.scope_id THEN PERFORM set_config('app.space_id',h.scope_id,true); END IF;
END
$scope$;
REVOKE ALL ON FUNCTION torchling_governance.pi_appointment_bot(text,uuid,text,boolean) FROM PUBLIC,rakazo_app;
GRANT EXECUTE ON FUNCTION torchling_governance.pi_appointment_bot(text,uuid,text,boolean) TO torchling_workspace_reader;

-- Preserve the existing signature, definer, grants, denial audit, replay and
-- state machine. Refuse to transform an unknown locally customized body.
DO $upgrade$
DECLARE body text;
BEGIN
 SELECT replace(p.prosrc,chr(13)||chr(10),chr(10)) INTO STRICT body FROM pg_proc p
 WHERE p.oid='torchling_governance.gov_requests(text,text,uuid,uuid)'::regprocedure
   AND p.proowner='torchling_workspace_reader'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'];
 IF encode(sha256(convert_to(body,'UTF8')),'hex')='6e7c2dd3ef8b3ff5e053692050d85296f69c75818b22f7cbe37bdfcf83091a70' THEN
   body:=replace(body,$old$appointments r ON r.space_id=a.scope_id$old$,$new$appointments r ON
   (r.space_id=a.scope_id OR (a.admin AND (detail IS NOT NULL OR queue IN ('pending','processed'))
     AND EXISTS (SELECT FROM torchling_governance.company_workspaces c WHERE c.org=a.org_id AND c.shared=r.space_id)))$new$);
   body:=replace(body,$old$torchling_governance.gov_bots(sid,NULL,false) b$old$,$new$LATERAL torchling_governance.pi_appointment_bot(sid,r.id,p.bot_id,false) b$new$);
   body:=replace(body,chr(13)||chr(10),chr(10));
   EXECUTE format('CREATE OR REPLACE FUNCTION torchling_governance.gov_requests(sid text,queue text,cursor_id uuid,detail uuid)
      RETURNS SETOF jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS %L',body);
 END IF;
 IF encode(sha256(convert_to(body,'UTF8')),'hex')<>'7a89d5167261d1ba5a67b7f8f4f6fc9214d9e9abac28b6e34a106313585e674d'
 THEN RAISE EXCEPTION 'review gov_requests before upgrade'; END IF;
END
$upgrade$;

-- Preserve the existing signature, definer, grants, denial audit, replay and
-- state machine. Refuse to transform an unknown locally customized body.
DO $upgrade$
DECLARE body text;
BEGIN
 SELECT replace(p.prosrc,chr(13)||chr(10),chr(10)) INTO STRICT body FROM pg_proc p
 WHERE p.oid='torchling_governance.gov_transition(text,jsonb,text,uuid)'::regprocedure
   AND p.proowner='torchling_workspace_reader'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'];
 IF encode(sha256(convert_to(body,'UTF8')),'hex')='1799dfeb2e66bfa1a6314c8ecc0d823a73e3a8e41876de9abf2423305a2c2842' THEN
   body:=replace(body,$old$WHERE id=rid AND space_id=h.scope_id FOR UPDATE;$old$,$new$WHERE id=rid AND (space_id=h.scope_id
    OR (act IN ('approve','reject') AND h.admin AND EXISTS (
      SELECT FROM torchling_governance.company_workspaces c
      JOIN torchling_governance.personal_workspaces home ON home.org=c.org AND home.uid=h.user_id AND home.space=h.scope_id
      WHERE c.org=h.org_id AND c.shared=appointments.space_id))) FOR UPDATE;$new$);
   body:=replace(body,$old$torchling_governance.gov_bots(sid,p.bot_id,true) b$old$,$new$torchling_governance.pi_appointment_bot(sid,
      CASE WHEN act IN ('approve','reject') THEN r.id END,p.bot_id,true) b$new$);
   body:=replace(body,$old$sm."spaceId"=h.scope_id$old$,$new$sm."spaceId"=r.space_id$new$);
   body:=replace(body,$old$WHERE fresh.user_id=h.user_id AND fresh.mandate=h.mandate$old$,$new$WHERE fresh.user_id=h.user_id AND fresh.mandate=h.mandate
    AND fresh.scope_id=h.scope_id AND fresh.org_id=h.org_id AND fresh.domain_id=h.domain_id
    AND fresh.person_id IS NOT DISTINCT FROM h.person_id AND fresh.admin=h.admin$new$);
   body:=replace(body,$old$SET state=outcome WHERE id=rid AND space_id=h.scope_id;$old$,$new$SET state=outcome WHERE id=rid AND space_id=r.space_id
     AND target=r.target AND requested_by=r.requested_by AND digest=r.digest AND state=r.state;
   IF NOT FOUND THEN RAISE SQLSTATE 'P0409' USING MESSAGE='STEP_OUT_OF_ORDER'; END IF;$new$);
   body:=replace(body,chr(13)||chr(10),chr(10));
   EXECUTE format('CREATE OR REPLACE FUNCTION torchling_governance.gov_transition(sid text,cmd jsonb,proposal_digest text,trace uuid)
      RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS %L',body);
 END IF;
 IF encode(sha256(convert_to(body,'UTF8')),'hex')<>'7fdefa760918105d71ce7381b44a71cd58670869d2da47a1cd2755148d4f3c94'
 THEN RAISE EXCEPTION 'review gov_transition before upgrade'; END IF;
END
$upgrade$;

DO $verify$
BEGIN
 IF has_function_privilege('rakazo_app','torchling_governance.pi_appointment_bot(text,uuid,text,boolean)','EXECUTE')
   OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid='torchling_governance.pi_appointment_bot(text,uuid,text,boolean)'::regprocedure
     AND p.proowner='tlowner'::regrole AND NOT p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp']
     AND NOT EXISTS(SELECT FROM aclexplode(p.proacl) a WHERE a.grantee<>p.proowner
        AND (a.grantee<>'torchling_workspace_reader'::regrole OR a.is_grantable)))
 THEN RAISE EXCEPTION 'invalid appointment helper ACL'; END IF;
 PERFORM torchling_governance.check_workspace_reader();
END
$verify$;
COMMIT;
