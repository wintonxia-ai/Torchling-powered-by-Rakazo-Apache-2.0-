-- Online extension, separate from the immutable 526/530 plan. Run as tlowner.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL search_path=torchling_governance,pg_catalog,pg_temp;
DO $$
BEGIN
 IF session_user <> 'tlowner' OR current_user <> session_user OR pg_is_in_recovery()
 OR current_setting('server_version_num')::int/10000<>15
 OR EXISTS(SELECT FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace
   AND relkind IN ('r','p') AND NOT (relrowsecurity AND relforcerowsecurity))
 THEN RAISE EXCEPTION 'Requires PG15 governance owner and forced RLS'; END IF;
END $$;

-- One independently provisioned governance domain per installation. Only its
-- first owner transaction or the migration owner may establish a binding.
CREATE OR REPLACE FUNCTION bind_company_domain(o text) RETURNS boolean
LANGUAGE plpgsql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(o,323));
 PERFORM FROM organizations WHERE organization_id='yansheng' FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT FROM company_workspaces c JOIN public.spaces s
  ON s.id=c.shared AND s."organizationId"=c.org WHERE c.org=o
  AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL FOR SHARE OF c,s)
 THEN RAISE EXCEPTION 'Unknown company'; END IF;
 IF EXISTS(SELECT FROM rakazo_organization_binding WHERE (organization_id='yansheng' OR platform_organization_id=o)
   AND (organization_id<>'yansheng' OR platform_organization_id<>o) FOR SHARE)
 THEN RAISE EXCEPTION 'Domain binding conflict'; END IF;
 INSERT INTO rakazo_organization_binding(organization_id,platform_organization_id) VALUES('yansheng',o)
 ON CONFLICT DO NOTHING;
 IF FOUND THEN RETURN true; END IF;
 PERFORM FROM rakazo_organization_binding WHERE organization_id='yansheng' AND platform_organization_id=o FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Concurrent binding conflict'; END IF;
 RETURN false;
END $$;
REVOKE ALL ON FUNCTION bind_company_domain(text) FROM PUBLIC,rakazo_app;

-- Employee evidence is a digest of the locked platform membership, independent
-- of mutable names, email addresses and roles. Existing mandates are immutable here.
CREATE OR REPLACE FUNCTION register_company_human(o text, account text, strict_check boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE mid text; domain text; ref text; proof text; person uuid; p principals; i appointment_people;
 created_principal boolean:=false; created_person boolean:=false;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(o,323));
 SELECT m.id,ob.organization_id INTO mid,domain FROM public.member m
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN rakazo_organization_binding ob ON ob.platform_organization_id=m."organizationId"
 WHERE m."organizationId"=o AND u.id=account AND m.role IN ('owner','admin','member')
 FOR SHARE OF m,u,ob;
 IF NOT FOUND THEN
   IF strict_check THEN RAISE EXCEPTION 'Missing active membership or binding'; END IF;
   RETURN NULL;
 END IF;
 proof:=encode(sha256(convert_to(jsonb_build_array('rakazo-member-v1',domain,o,mid,account)::text,'UTF8')),'hex');
 ref:='rakazo-member-v1:'||proof;
 person:=left(encode(sha256(convert_to('rakazo-person:'||account,'UTF8')),'hex'),32)::uuid;
 SELECT * INTO p FROM principals WHERE platform='rakazo' AND platform_account_id=account AND kind='human' FOR UPDATE;
 IF FOUND THEN
   IF p.organization_id<>domain THEN RAISE EXCEPTION 'Human binding conflict'; END IF;
   IF p.status<>'active' THEN
     IF strict_check THEN RAISE EXCEPTION 'Inactive principal'; END IF;
     RETURN NULL;
   END IF;
   IF p.verification_reference LIKE 'rakazo-member-v1:%' AND p.verification_reference<>ref
   THEN RAISE EXCEPTION 'Membership evidence conflict'; END IF;
 ELSE
   INSERT INTO principals(organization_id,kind,platform,platform_account_id,verification_reference)
    VALUES(domain,'human','rakazo',account,ref) RETURNING * INTO p;
   UPDATE principals SET status='active' WHERE principal_id=p.principal_id;
   created_principal:=true;
 END IF;
 SELECT * INTO i FROM appointment_people WHERE principal_id=p.principal_id FOR SHARE;
 IF FOUND THEN
   IF NOT i.enabled THEN
     IF strict_check THEN RAISE EXCEPTION 'Disabled person'; END IF;
     RETURN NULL;
   END IF;
   IF (p.verification_reference=ref AND i.mandate='employee' AND (i.person_id<>person OR i.evidence_sha256<>proof))
      OR (strict_check AND session_user='tlowner' AND
        (i.mandate<>'employee' OR i.person_id<>person OR i.evidence_sha256<>proof))
   THEN RAISE EXCEPTION 'Person evidence conflict'; END IF;
 ELSE
   INSERT INTO appointment_people(principal_id,person_id,mandate,evidence_sha256)
    VALUES(p.principal_id,person,'employee',proof);
   created_person:=true;
 END IF;
 RETURN jsonb_build_object('principal',created_principal,'person',created_person);
END $$;
REVOKE ALL ON FUNCTION register_company_human(text,text,boolean) FROM PUBLIC,rakazo_app;

CREATE OR REPLACE FUNCTION sync_company_human(o text, account text, phase text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE shared_space text; pid uuid;
BEGIN
 IF session_user<>'rakazo_app' OR phase IS NULL OR phase NOT IN ('founder','join','login','role')
 THEN RAISE EXCEPTION 'Invalid registration context' USING ERRCODE='42501'; END IF;
 PERFORM check_home_context();
 IF phase='founder' THEN
   PERFORM FROM public.organization WHERE id=o FOR UPDATE;
   IF NOT FOUND OR NOT EXISTS(SELECT FROM public.member m WHERE m."organizationId"=o AND m."userId"=account
      AND m.role='owner' AND m.xmin=pg_current_xact_id()::text::xid FOR SHARE)
    OR EXISTS(SELECT FROM public.member m WHERE m."organizationId"=o AND m."userId"<>account)
   THEN RAISE EXCEPTION 'Requires first owner registration'; END IF;
   PERFORM bind_company_domain(o);
 END IF;
 PERFORM register_company_human(o,account,phase IN ('join','founder'));
 IF phase<>'founder' THEN RETURN; END IF;
 SELECT c.shared,p.principal_id INTO STRICT shared_space,pid FROM company_workspaces c
 JOIN public.space_members sm ON sm."spaceId"=c.shared AND sm."organizationId"=o AND sm."userId"=account AND sm.role='owner'
 JOIN principals p ON p.platform='rakazo' AND p.kind='human' AND p.platform_account_id=account AND p.status='active'
 WHERE c.org=o FOR SHARE OF c,sm,p;
 IF EXISTS(SELECT FROM approver_history WHERE org=o) OR EXISTS(SELECT FROM appointment_approvers WHERE org=o)
 THEN RETURN; END IF;
 INSERT INTO approver_bootstrap(org) VALUES(o) ON CONFLICT DO NOTHING;
 IF FOUND THEN
   INSERT INTO appointment_approvers VALUES(o,shared_space,pid);
   INSERT INTO approver_history(org,space_id,principal_id,granted,reason,operator_name)
    VALUES(o,shared_space,pid,true,'First company owner',session_user);
 END IF;
END $$;
REVOKE ALL ON FUNCTION sync_company_human(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sync_company_human(text,text,text) TO rakazo_app;

-- Derive losses of authority from the stored member/user rows, including
-- deactivation paths that never enter the invitation or home code.
CREATE OR REPLACE FUNCTION stop_company_human(o text,account text,leaving boolean) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE pid uuid;
BEGIN
 SELECT p.principal_id INTO pid FROM principals p JOIN rakazo_organization_binding ob USING(organization_id)
 WHERE ob.platform_organization_id=o AND p.platform='rakazo' AND p.platform_account_id=account AND p.kind='human'
 FOR UPDATE OF p;
 IF NOT FOUND THEN RETURN; END IF;
 WITH removed AS (DELETE FROM appointment_approvers WHERE org=o AND principal_id=pid RETURNING *)
 INSERT INTO approver_history(org,space_id,principal_id,granted,reason,operator_name)
 SELECT org,space_id,principal_id,false,CASE WHEN leaving THEN 'Employment ended' ELSE 'Admin role removed' END,session_user FROM removed;
 IF leaving THEN
  UPDATE appointment_people SET enabled=false WHERE principal_id=pid AND enabled;
  UPDATE principals SET status='revoked' WHERE principal_id=pid AND status<>'revoked';
 END IF;
END $$;
REVOKE ALL ON FUNCTION stop_company_human(text,text,boolean) FROM PUBLIC,rakazo_app;
CREATE OR REPLACE FUNCTION company_authority_lost() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='user' THEN
   PERFORM stop_company_human(ob.platform_organization_id,OLD.id,true)
    FROM rakazo_organization_binding ob JOIN principals p USING(organization_id)
    WHERE p.kind='human' AND p.platform='rakazo' AND p.platform_account_id=OLD.id;
 ELSIF TG_OP='DELETE' OR (OLD."organizationId",OLD."userId") IS DISTINCT FROM (NEW."organizationId",NEW."userId")
   OR NEW.role NOT IN ('owner','admin','member') THEN
   PERFORM stop_company_human(OLD."organizationId",OLD."userId",true);
 ELSIF OLD.role IN ('owner','admin') AND NEW.role='member' THEN
   PERFORM stop_company_human(OLD."organizationId",OLD."userId",false);
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION company_authority_lost() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER company_member_exit AFTER DELETE OR UPDATE OF role,"organizationId","userId" ON public.member
 FOR EACH ROW EXECUTE FUNCTION company_authority_lost();
CREATE OR REPLACE TRIGGER company_user_disabled AFTER UPDATE OF "deactivatedAt" ON public."user"
 FOR EACH ROW WHEN (NEW."deactivatedAt" IS NOT NULL) EXECUTE FUNCTION company_authority_lost();

-- Session, live admin membership, binding, enabled human, shared membership
-- and explicit seat are locked together. No new signer or key is issued.
CREATE OR REPLACE FUNCTION workspace_post_access(sid text, require_seat boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE h record; domain text; pid uuid;
BEGIN
 SELECT * INTO h FROM gov_employee(sid);
 IF NOT FOUND OR session_user<>'rakazo_app' OR h.org_id IS DISTINCT FROM
   coalesce(nullif(current_setting('app.org_id',true),''),h.org_id)
 THEN RETURN 'ADMIN_REQUIRED'; END IF;
 SELECT organization_id INTO domain FROM rakazo_organization_binding WHERE platform_organization_id=h.org_id FOR SHARE;
 IF NOT FOUND THEN RETURN 'ORG_BINDING_MISSING'; END IF;
 SELECT p.principal_id INTO pid FROM principals p JOIN appointment_people i USING(principal_id)
 WHERE p.organization_id=domain AND p.platform='rakazo' AND p.platform_account_id=h.user_id
  AND p.kind='human' AND p.status='active' AND i.enabled FOR SHARE OF p,i;
 IF NOT FOUND THEN RETURN 'HUMAN_REGISTRATION_REQUIRED'; END IF;
 IF require_seat THEN
  PERFORM FROM appointment_approvers ap JOIN company_workspaces c ON ap.org=c.org AND ap.space_id=c.shared
  JOIN public.space_members sm ON sm."organizationId"=c.org AND sm."spaceId"=c.shared
  JOIN public.spaces s ON s.id=c.shared AND s."organizationId"=c.org
  WHERE h.admin AND ap.org=h.org_id AND ap.principal_id=pid AND sm."userId"=h.user_id
   AND sm.role IN ('owner','member') AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
   FOR SHARE OF ap,c,sm,s;
  IF NOT FOUND THEN RETURN 'ADMIN_REQUIRED'; END IF;
 END IF;
 RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION workspace_org_public_post_approver(sid text) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT workspace_post_access(sid,true) IS NULL
$$;

CREATE OR REPLACE FUNCTION workspace_post_conflict(sid text, applicant text) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT NOT EXISTS(SELECT FROM gov_actor(sid) h JOIN principals p ON p.organization_id=h.domain_id
  JOIN appointment_people i ON i.principal_id=p.principal_id
  WHERE p.kind='human' AND p.platform='rakazo' AND p.platform_account_id=applicant
   AND p.platform_account_id<>h.user_id AND i.person_id<>h.person_id FOR SHARE OF p,i)
$$;
REVOKE ALL ON FUNCTION workspace_post_conflict(text,text) FROM PUBLIC,rakazo_app;
REVOKE ALL ON FUNCTION workspace_post_access(text,boolean),workspace_org_public_post_approver(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION workspace_post_access(text,boolean),workspace_org_public_post_approver(text) TO rakazo_app;

-- Patch exactly the audited decision body. Verify both first installation
-- and replay against the frozen hash. Keep the legacy ledger gate intact.
DO $install$
DECLARE body text; prior text:='AND NOT torchling_governance.workspace_bot_approver(sid) THEN RETURN NULL; END IF;';
 replacement text:=$gate$THEN
   IF NOT torchling_governance.workspace_org_public_post_approver(sid) OR
      (coalesce(w.snapshot#>>'{ledger,writeMode}','none')<>'none'
        AND NOT torchling_governance.workspace_bot_approver(sid))
   THEN RETURN NULL; END IF;
   IF NOT EXISTS(SELECT FROM torchling_governance.principals owner
     JOIN torchling_governance.appointment_people i ON i.principal_id=owner.principal_id
     JOIN torchling_governance.rakazo_organization_binding ob ON ob.organization_id=owner.organization_id
     WHERE ob.platform_organization_id=w.org AND owner.kind='human' AND owner.platform='rakazo'
     AND owner.platform_account_id=w.applicant AND owner.status='active' AND i.enabled FOR SHARE OF owner,i,ob)
   THEN RETURN '{"missingOwner":true}'::jsonb; END IF;
   IF torchling_governance.workspace_post_conflict(sid,w.applicant)
   THEN RETURN '{"personConflict":true}'::jsonb; END IF;
 END IF;$gate$;
BEGIN
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid='workspace_bot_approver(text)'::regprocedure
   AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='29346db07d43bfabe2b58dac0ef29f2a0152729897796784e97b4e9c41a15fc2')
 THEN RAISE EXCEPTION 'Unexpected ledger gate'; END IF;
 SELECT prosrc INTO STRICT body FROM pg_proc WHERE oid='workspace_decide(text,uuid,text,text)'::regprocedure
  AND proowner=current_user::regrole AND prosecdef;
 IF encode(sha256(convert_to(replace(body,replacement,prior),'UTF8')),'hex')<>
  '29d17ff7203476370e6c6bf7b4e96c6507aec7ccc6ed11f333d3f2fe3249a2ec'
 THEN RAISE EXCEPTION 'Unexpected workspace decision definition'; END IF;
 IF strpos(body,replacement)=0 THEN
   EXECUTE format('CREATE OR REPLACE FUNCTION torchling_governance.workspace_decide(sid text,rid uuid,decision text,why text)
     RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS %L',replace(body,prior,replacement));
 END IF;
END $install$;

CREATE OR REPLACE FUNCTION workspace_post_state(sid text,rid uuid) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT jsonb_build_object('status',p.status,'version',r.version)
 FROM gov_employee(sid) h JOIN workspace_requests w ON w.org=h.org_id
 JOIN representative_posts rp ON rp.request=w.id AND rp.bot=w.result_id
 JOIN rakazo_organization_binding ob ON ob.platform_organization_id=w.org
 JOIN principals p ON p.organization_id=ob.organization_id AND p.bot_id=rp.bot AND p.kind='public_ai' AND p.platform='rakazo'
 JOIN public_roster r ON r.principal_id=p.principal_id
 WHERE w.id=rid AND w.kind='bot' AND w.state='approved' AND w.source<>rp.bot AND
 (w.applicant=h.user_id OR (h.admin AND (cardinality(w.audience)=0 OR h.user_id=ANY(w.audience))
   AND (rp.recipients IS NULL OR h.user_id=ANY(rp.recipients))))
$$;
REVOKE ALL ON FUNCTION workspace_post_state(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION workspace_post_state(text,uuid) TO rakazo_app;

-- Only the migration owner's definer, only for a stopped dedicated copy.
-- Never grant the runtime a DM read or write policy.
DROP POLICY IF EXISTS stopped_post_dm ON bot_dm;
CREATE POLICY stopped_post_dm ON bot_dm FOR SELECT TO tlowner USING (
 current_user='tlowner' AND org=nullif(current_setting('app.org_id',true),'')
 AND bot=nullif(current_setting('app.stopped_public_copy',true),'')
 AND EXISTS(SELECT FROM public_bot_resource_spaces d JOIN principals p ON p.bot_id=d.bot
   WHERE d.org=bot_dm.org AND d.bot=bot_dm.bot AND p.platform='rakazo' AND p.kind='public_ai'
     AND p.status IN ('suspended','revoked')));
DROP POLICY IF EXISTS stopped_post_turn ON bot_dm_turn;
CREATE POLICY stopped_post_turn ON bot_dm_turn FOR UPDATE TO tlowner USING (false)
 WITH CHECK (current_user='tlowner' AND state='failed' AND answer IS NULL AND EXISTS(
   SELECT FROM bot_dm d WHERE d.id=conversation AND d.org=nullif(current_setting('app.org_id',true),'')
     AND d.bot=nullif(current_setting('app.stopped_public_copy',true),'')));
-- A worker can already hold the turn lock during generation. Reject late
-- completions under the same principal lock, even across an eventual reappointment.
CREATE OR REPLACE FUNCTION guard_public_turn() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE stopped boolean;
BEGIN
 IF NEW.state='failed' THEN RETURN NEW; END IF;
 SELECT p.status<>'active' OR (TG_OP='UPDATE' AND p.updated_at>OLD.created_at)
 INTO stopped FROM bot_dm d JOIN public_bot_resource_spaces s ON s.org=d.org AND s.bot=d.bot
 JOIN principals p ON p.bot_id=s.bot AND p.kind='public_ai' AND p.platform='rakazo'
 WHERE d.id=NEW.conversation FOR SHARE OF p;
 IF stopped THEN
   IF TG_OP='INSERT' THEN RAISE EXCEPTION 'Post inactive' USING ERRCODE='42501'; END IF;
   NEW.state:='failed'; NEW.answer:=NULL;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION guard_public_turn() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER stop_public_turn BEFORE INSERT OR UPDATE OF state,answer ON bot_dm_turn
 FOR EACH ROW EXECUTE FUNCTION guard_public_turn();

-- Use an immutable retirement receipt per transition. The client supplies
-- only the publication request and expected version, never a Bot or tenant.
-- The API calls prepare, fences the current appointment at its shared scope,
-- then calls apply on the SAME transaction and repeats every check.
CREATE OR REPLACE FUNCTION manage_public_post(sid text,rid uuid,act text,why text,expected integer,nonce uuid,apply_change boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE h record; x record; denial text; proof text; prior record; g record; next_status text;
BEGIN
 denial:=workspace_post_access(sid,true);
 IF denial IS NOT NULL THEN RETURN jsonb_build_object('error',denial); END IF;
 SELECT * INTO STRICT h FROM gov_actor(sid);
 IF act IS NULL OR act NOT IN ('suspend','revoke') OR nonce IS NULL OR expected IS NULL OR
   why IS NULL OR why!~'[^[:space:]]' OR length(why)>500 THEN RETURN '{"error":"INVALID_ACTION"}'; END IF;
 SELECT w.applicant,w.result_id AS bot,c.shared,d.space,p.principal_id AS subject,p.status,r.version,r.request_id,
   r.position_id,owner.principal_id AS owner_id
 INTO x FROM workspace_requests w JOIN company_workspaces c ON c.org=w.org
 JOIN representative_posts rp ON rp.request=w.id AND rp.bot=w.result_id
 JOIN public_bot_resource_spaces d ON d.org=w.org AND d.bot=rp.bot AND d.space<>c.shared
 JOIN public.spaces s ON s.id=d.space AND s."organizationId"=w.org
 JOIN public.bots b ON b.id=d.bot AND b."spaceId"=d.space AND b."userId"=w.applicant
 JOIN principals p ON p.bot_id=b.id AND p.kind='public_ai' AND p.platform='rakazo' AND p.organization_id=h.domain_id
 JOIN principals owner ON owner.principal_id=p.owner_id AND owner.platform_account_id=w.applicant
   AND owner.kind='human' AND owner.platform='rakazo' AND owner.organization_id=h.domain_id
 JOIN public_roster r ON r.principal_id=p.principal_id
 JOIN appointments a ON a.id=r.request_id AND a.target=p.principal_id AND a.space_id=c.shared AND a.state='applied'
 WHERE w.id=rid AND w.org=h.org_id AND w.kind='bot' AND w.state='approved' AND w.source<>w.result_id
   AND p.verification_reference='workspace-request:'||rid AND b."archivedAt" IS NULL AND b."parentBotId" IS NULL
   AND NOT EXISTS(SELECT FROM personal_workspaces z WHERE z.space=d.space)
   AND (cardinality(w.audience)=0 OR h.user_id=ANY(w.audience))
   AND (rp.recipients IS NULL OR h.user_id=ANY(rp.recipients))
 FOR UPDATE OF w,p,r,b FOR SHARE OF c,d,s,rp,owner,a;
 IF NOT FOUND THEN RETURN '{"error":"ADMIN_REQUIRED"}'; END IF;
 IF workspace_post_conflict(sid,x.applicant) OR EXISTS(
  SELECT FROM position_versions v JOIN appointment_people i ON i.principal_id IN (v.owner_id,v.reports_to)
  WHERE v.id=x.position_id AND i.person_id=h.person_id FOR SHARE OF i)
 THEN RETURN '{"error":"PERSON_CONFLICT"}'; END IF;
 proof:=encode(sha256(convert_to(jsonb_build_array(h.org_id,h.principal_id,rid,x.subject,act,expected,why)::text,'UTF8')),'hex');
 SELECT a.digest,a.base_version,a.target,a.requested_by,a.operation INTO prior FROM appointments a WHERE a.id=nonce;
 IF FOUND THEN
   IF prior.digest<>proof OR prior.target<>x.subject OR prior.requested_by<>h.principal_id OR prior.operation<>'retire'
    OR NOT EXISTS(SELECT FROM appointment_audit WHERE request_id=nonce AND digest=prior.digest AND action='workspace_'||act AND reason='ACCEPTED')
   THEN RETURN '{"error":"POST_CONFLICT"}'; END IF;
   RETURN jsonb_build_object('id',nonce,'version',prior.base_version+1,'replay',true);
 END IF;
 IF expected<>x.version OR x.status='revoked' OR
    NOT ((x.status='active' AND x.position_id IS NOT NULL) OR
        (act='revoke' AND x.status='suspended' AND x.position_id IS NULL))
 THEN RETURN '{"error":"POST_CONFLICT"}'; END IF;
 IF apply_change IS NOT TRUE THEN RETURN jsonb_build_object('shared',x.shared,'appointment',x.request_id); END IF;
 IF h.scope_id<>x.shared THEN RETURN '{"error":"ADMIN_REQUIRED"}'; END IF;
 next_status:=CASE WHEN act='suspend' THEN 'suspended' ELSE 'revoked' END;
 INSERT INTO appointments(id,target,space_id,requested_by,operation,position_id,base_version,valid_until,justification,digest,state)
 VALUES(nonce,x.subject,x.shared,h.principal_id,'retire',NULL,x.version,ceil(extract(epoch FROM clock_timestamp()))::bigint,
   why,proof,'applied');
 FOR g IN SELECT grant_id,revision FROM project_grants WHERE principal_id=x.subject AND status='active'
  ORDER BY grant_id FOR UPDATE LOOP
   PERFORM revoke_local_grant(g.grant_id,h.principal_id,g.revision,gen_random_uuid(),why,nonce);
 END LOOP;
 UPDATE public_roster SET version=version+1,position_id=NULL,request_id=nonce WHERE principal_id=x.subject;
 UPDATE principals SET status=next_status WHERE principal_id=x.subject;
 UPDATE bot_file_grants SET revoked_at=clock_timestamp(),revoked_by=h.user_id,revision=revision+1
  WHERE org=h.org_id AND bot=x.bot AND revoked_at IS NULL;
 UPDATE public.runs SET status='cancelled',"leaseFence"="leaseFence"+1,"leaseOwner"=NULL,"leaseExpiresAt"=NULL,
  "completedAt"=clock_timestamp(),"updatedAt"=clock_timestamp()
  WHERE "spaceId"=x.space AND "botId"=x.bot AND status IN ('queued','running','leased','waiting_input','waiting_takeover');
 UPDATE public.tasks SET status='cancelled',"updatedAt"=clock_timestamp()
  WHERE "spaceId"=x.space AND "botId"=x.bot AND status NOT IN ('completed','failed','cancelled');
 PERFORM set_config('app.org_id',h.org_id,true),set_config('app.stopped_public_copy',x.bot,true);
 UPDATE bot_dm_turn SET state='failed',answer=NULL WHERE seq IN
   (SELECT t.seq FROM bot_dm_turn t JOIN bot_dm d ON d.id=t.conversation
     WHERE d.org=h.org_id AND d.bot=x.bot AND t.state='pending' FOR UPDATE OF t SKIP LOCKED);
 PERFORM set_config('app.stopped_public_copy','',true);
 INSERT INTO appointment_audit(trace_id,request_id,actor,action,reason,digest,platform_user_id,person_id)
 VALUES(gen_random_uuid(),nonce,h.principal_id,'workspace_'||act,'ACCEPTED',proof,h.user_id,h.person_id);
 RETURN jsonb_build_object('id',nonce,'status',next_status,'version',x.version+1);
END $$;
REVOKE ALL ON FUNCTION manage_public_post(text,uuid,text,text,integer,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION manage_public_post(text,uuid,text,text,integer,uuid,boolean) TO rakazo_app;
SELECT check_governance_access();
SELECT check_workspace_reader();
SELECT check_home_role();
COMMIT;
