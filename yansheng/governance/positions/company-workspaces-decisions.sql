-- Requires the original gov_transition owner and R1 ACLs. Run as migration owner.
BEGIN;
SET LOCAL lock_timeout='3s';
ALTER TABLE torchling_governance.workspace_requests ADD COLUMN IF NOT EXISTS decision_reason text,
 ADD COLUMN IF NOT EXISTS prior_id uuid REFERENCES torchling_governance.workspace_requests(id);
ALTER TABLE torchling_governance.workspace_requests DROP CONSTRAINT IF EXISTS workspace_requests_state_check,
 ADD CONSTRAINT workspace_requests_state_check CHECK(state IN ('pending','withdrawn','approved','rejected'));
GRANT SELECT(decision_reason,prior_id) ON torchling_governance.workspace_requests TO rakazo_app;
ALTER TABLE torchling_governance.appointments ADD COLUMN IF NOT EXISTS decision_reason text;
GRANT SELECT(enabled) ON torchling_governance.appointment_people TO torchling_workspace_reader;
GRANT UPDATE(decision_reason) ON torchling_governance.appointments TO torchling_workspace_reader;
CREATE OR REPLACE FUNCTION torchling_governance.preserve_appointment() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' AND (to_jsonb(NEW)-'state'-'decision_reason')=(to_jsonb(OLD)-'state'-'decision_reason')
   AND (NEW.decision_reason IS NOT DISTINCT FROM OLD.decision_reason OR
    (OLD.decision_reason IS NULL AND OLD.state IN ('requested','reviewed','approved') AND NEW.state='rejected'
      AND length(btrim(NEW.decision_reason)) BETWEEN 1 AND 500))
 THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'Appointment terms are immutable';
END $$;
-- Enrollment is independent of company admin status. No web writer.
CREATE TABLE IF NOT EXISTS torchling_governance.appointment_approvers(
 org text NOT NULL,space_id text NOT NULL,principal_id uuid NOT NULL REFERENCES torchling_governance.principals,
 PRIMARY KEY(org,space_id,principal_id)
);
ALTER TABLE torchling_governance.appointment_approvers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.appointment_approvers FROM PUBLIC,rakazo_app;
-- Snapshot existing authority once. Preserve designated rosters and later revocations.
CREATE TABLE IF NOT EXISTS torchling_governance.approver_bootstrap(
 org text PRIMARY KEY, installed_at timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON torchling_governance.approver_bootstrap FROM PUBLIC,rakazo_app;
WITH first_install AS (
 INSERT INTO torchling_governance.approver_bootstrap(org)
 SELECT org FROM torchling_governance.company_workspaces ON CONFLICT DO NOTHING RETURNING org
)
INSERT INTO torchling_governance.appointment_approvers(org,space_id,principal_id)
 SELECT c.org,c.shared,p.principal_id FROM first_install f JOIN torchling_governance.company_workspaces c USING(org)
 JOIN torchling_governance.rakazo_organization_binding ob ON ob.platform_organization_id=c.org
 JOIN torchling_governance.principals p ON p.organization_id=ob.organization_id AND p.platform='rakazo' AND p.kind='human' AND p.status='active'
 JOIN torchling_governance.appointment_people i ON i.principal_id=p.principal_id AND i.enabled
 JOIN public.member m ON m."organizationId"=c.org AND m."userId"=p.platform_account_id AND m.role IN ('admin','owner')
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN public.space_members sm ON sm."organizationId"=c.org AND sm."spaceId"=c.shared AND sm."userId"=u.id AND sm.role IN ('owner','member')
 JOIN public.spaces s ON s.id=sm."spaceId" AND s."organizationId"=c.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 WHERE NOT EXISTS(SELECT FROM torchling_governance.appointment_approvers r WHERE r.org=c.org)
 ON CONFLICT DO NOTHING;
-- Post-install changes require the migration owner. The application and reader
-- cannot write the roster or the audit history through this function.
CREATE TABLE IF NOT EXISTS torchling_governance.approver_history(
 event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,org text NOT NULL,space_id text NOT NULL,
 principal_id uuid NOT NULL,granted boolean NOT NULL,reason text NOT NULL,
 operator_name text NOT NULL,changed_at timestamptz NOT NULL DEFAULT clock_timestamp());
REVOKE ALL ON torchling_governance.approver_history FROM PUBLIC,rakazo_app,torchling_workspace_reader;
CREATE OR REPLACE FUNCTION torchling_governance.maintain_appointment_approver(
 o text, shared_space text, account text, grant_access boolean, why text)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $maint$
DECLARE pid uuid; serial_no bigint;
BEGIN
 IF session_user<>current_user OR NOT EXISTS(SELECT FROM pg_class WHERE oid='torchling_governance.appointment_approvers'::regclass
 AND relowner=current_user::regrole) OR grant_access IS NULL OR why IS NULL OR why !~ '[^[:space:]]' OR length(why)>500
 THEN RAISE EXCEPTION 'Roster change not authorized' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(o,323));
 SELECT p.principal_id INTO STRICT pid
 FROM torchling_governance.company_workspaces c
 JOIN torchling_governance.rakazo_organization_binding ob ON ob.platform_organization_id=c.org
 JOIN torchling_governance.principals p ON p.organization_id=ob.organization_id AND p.platform='rakazo'
 AND p.kind='human' AND p.platform_account_id=account WHERE c.org=o AND c.shared=shared_space FOR SHARE OF p,c,ob;
 IF grant_access THEN
  PERFORM 1 FROM torchling_governance.principals p JOIN torchling_governance.appointment_people i USING(principal_id)
  JOIN public.member m ON m."organizationId"=o AND m."userId"=account AND m.role IN ('owner','admin')
  JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
  JOIN public.space_members sm ON sm."organizationId"=o AND sm."spaceId"=shared_space AND sm."userId"=u.id AND sm.role IN ('owner','member')
  JOIN public.spaces s ON s.id=sm."spaceId" AND s."organizationId"=o AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
  WHERE p.principal_id=pid AND p.status='active' AND i.enabled FOR SHARE OF p,i,m,u,sm,s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ineligible approver' USING ERRCODE='42501'; END IF;
  INSERT INTO torchling_governance.appointment_approvers(org,space_id,principal_id) VALUES(o,shared_space,pid);
 ELSE
  DELETE FROM torchling_governance.appointment_approvers WHERE org=o AND space_id=shared_space AND principal_id=pid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Approver is not enrolled'; END IF;
 END IF;
 INSERT INTO torchling_governance.approver_history(org,space_id,principal_id,granted,reason,operator_name)
 VALUES(o,shared_space,pid,grant_access,btrim(why),session_user) RETURNING event_id INTO serial_no;
 RETURN serial_no;
END $maint$;
REVOKE ALL ON FUNCTION torchling_governance.maintain_appointment_approver(text,text,text,boolean,text)
 FROM PUBLIC,rakazo_app,torchling_workspace_reader;

DROP POLICY IF EXISTS approved_reader ON torchling_governance.appointment_approvers;
-- FOR SHARE also needs an UPDATE policy. No new row can pass WITH CHECK.
DROP POLICY IF EXISTS approver_lock ON torchling_governance.appointment_approvers;
CREATE POLICY approver_lock ON torchling_governance.appointment_approvers FOR UPDATE TO torchling_workspace_reader USING(true) WITH CHECK(false);
CREATE POLICY approved_reader ON torchling_governance.appointment_approvers FOR SELECT TO torchling_workspace_reader USING(true);
GRANT SELECT,UPDATE(principal_id) ON torchling_governance.appointment_approvers TO torchling_workspace_reader;

CREATE OR REPLACE FUNCTION torchling_governance.workspace_submit(sid text, rid uuid, k text, src text, snap jsonb,
 people text[], why text, epoch bigint, prior uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE h record; b record;
BEGIN
 SELECT * INTO h FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR session_user<>'rakazo_app' OR k NOT IN ('project','bot') OR length(btrim(why)) NOT BETWEEN 1 AND 500
 OR people IS NULL OR cardinality(people)>100 OR array_ndims(people)>1 OR cardinality(people)<>(SELECT count(DISTINCT uid) FROM unnest(people) uid)
 OR EXISTS(SELECT FROM unnest(people) x WHERE x=h.user_id OR NOT EXISTS(
   SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" WHERE m."organizationId"=h.org_id
   AND u.id=x AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member') FOR SHARE OF m,u))
 THEN RETURN false; END IF;
 IF prior IS NOT NULL AND NOT EXISTS(SELECT FROM torchling_governance.workspace_requests
   WHERE id=prior AND org=h.org_id AND applicant=h.user_id AND state='rejected' AND kind=k AND source=src FOR SHARE)
 THEN RETURN false; END IF;
 IF k='bot' THEN
   IF epoch IS NOT NULL THEN RETURN false; END IF;
   SELECT x.name,x.description,x.instructions,x.color,x."avatarSet" INTO b FROM public.bots x
   JOIN torchling_governance.personal_workspaces p ON p.space=x."spaceId" AND p.uid=x."userId"
   WHERE p.org=h.org_id AND p.space=h.scope_id AND p.uid=h.user_id AND x.id=src AND x."archivedAt" IS NULL FOR SHARE OF x,p;
   IF NOT FOUND THEN RETURN false; END IF;
   snap:=to_jsonb(b)||jsonb_build_object('representative',true,'brief',snap->>'brief','skills',snap->>'skills',
      'guide',snap->'guide','skillIds',snap->'skillIds','recipients',CASE WHEN cardinality(people)>0 THEN people END);
 ELSIF epoch IS NOT NULL AND NOT EXISTS(SELECT FROM torchling_governance.lock_workspace_source(h.org_id,h.user_id,src,epoch,NULL))
 THEN RETURN false;
 ELSIF epoch IS NULL AND (snap->>'origin' IS DISTINCT FROM 'proposal' OR length(btrim(coalesce(snap->>'name','')))=0 OR src IS DISTINCT FROM 'proposal:['||to_json(h.user_id)::text||','||to_json(lower(snap->>'name'))::text||']') THEN RETURN false;
 END IF;
 INSERT INTO torchling_governance.workspace_requests(id,org,applicant,kind,source,snapshot,audience,reason,authority_epoch,prior_id)
 VALUES(rid,h.org_id,h.user_id,k,src,snap,people,why,epoch,prior);
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.workspace_decide(sid text,rid uuid,decision text,why text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE h record; w torchling_governance.workspace_requests%ROWTYPE; dest text; result text; v jsonb; receivers text[];
BEGIN
 SELECT * INTO h FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR session_user<>'rakazo_app' OR decision IS NULL OR decision NOT IN ('approved','rejected','withdrawn')
   OR (decision='rejected' AND length(btrim(coalesce(why,''))) NOT BETWEEN 1 AND 500) THEN RETURN NULL; END IF;
 SELECT * INTO w FROM torchling_governance.workspace_requests WHERE id=rid AND org=h.org_id FOR UPDATE;
 IF NOT FOUND OR (decision='withdrawn' AND w.applicant<>h.user_id)
   OR (decision<>'withdrawn' AND (NOT h.admin OR w.applicant=h.user_id OR (w.kind='bot' AND cardinality(w.audience)>0 AND NOT (h.user_id=ANY(w.audience))))) THEN RETURN NULL; END IF;
 IF w.state<>'pending' THEN RETURN '{"conflict":true}'::jsonb; END IF;
 IF decision='approved' THEN
   PERFORM FROM public.member m JOIN public."user" u ON u.id=m."userId" WHERE m."organizationId"=h.org_id
   AND u.id=ANY(array_append(w.audience,w.applicant)) AND m.role IN ('member','admin','owner')
   AND u."deactivatedAt" IS NULL ORDER BY u.id FOR SHARE OF m,u;
   IF EXISTS(SELECT FROM unnest(array_append(w.audience,w.applicant)) x WHERE NOT EXISTS(
     SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" WHERE m."organizationId"=h.org_id
     AND u.id=x AND m.role IN ('member','admin','owner') AND u."deactivatedAt" IS NULL)) THEN RETURN NULL; END IF;
   result:=gen_random_uuid()::text; v:=w.snapshot;
   IF w.kind='project' THEN
     IF v->>'origin' IS DISTINCT FROM 'proposal' AND NOT EXISTS (SELECT FROM
        torchling_governance.lock_workspace_source(h.org_id,w.applicant,w.source,w.authority_epoch,w.id))
     THEN RETURN NULL; END IF;
     INSERT INTO public.spaces(id,"organizationId",name,"createdByUserId") VALUES(result,h.org_id,v->>'name',w.applicant);
     INSERT INTO public.space_members(id,"organizationId","spaceId","userId",role,"createdAt")
      SELECT gen_random_uuid()::text,h.org_id,result,x,CASE WHEN x=w.applicant THEN 'owner' ELSE 'member' END,now()
      FROM unnest(array_append(w.audience,w.applicant)) x;
   ELSE
     PERFORM FROM torchling_governance.personal_workspaces p JOIN public.bots b ON p.space=b."spaceId" AND p.uid=b."userId"
      WHERE p.org=h.org_id AND p.uid=w.applicant AND b.id=w.source AND b."archivedAt" IS NULL FOR SHARE OF b,p;
     IF NOT FOUND OR v->>'representative' IS DISTINCT FROM 'true' THEN RETURN NULL; END IF;
     dest:=torchling_governance.reserve_public_bot_space(h.org_id,result);
     INSERT INTO public.bots(id,"spaceId","userId",name,description,instructions,color,"avatarSet","updatedAt","crossSpaceCommunication","dailyCheckIns","fleetManagement")
      SELECT result,dest,w.applicant,b.name,b.description,b.instructions,b.color,b."avatarSet",now(),false,false,false
      FROM jsonb_populate_record(NULL::public.bots,v) b;
     INSERT INTO public.threads(id,"spaceId","userId","botId") VALUES(gen_random_uuid()::text,dest,w.applicant,result);
     IF jsonb_typeof(v->'guide')='object' THEN
       INSERT INTO torchling_governance.public_bot_guides(bot,responsibilities,collaboration,example,revision)
        VALUES(result,coalesce(v#>>'{guide,responsibilities}',''),coalesce(v#>>'{guide,collaboration}',''),coalesce(v#>>'{guide,example}',''),1);
     END IF;
     IF cardinality(w.audience)>0 THEN receivers:=w.audience; END IF;
     INSERT INTO torchling_governance.representative_posts(bot,request,brief,skills,recipients)
      VALUES(result,rid,coalesce(v->>'brief',''),coalesce(v->>'skills',''),receivers);
   END IF;
 END IF;
 UPDATE torchling_governance.workspace_requests SET state=decision,decision_reason=CASE WHEN decision='rejected' THEN btrim(why) END,
 result_id=result,decided_by=h.user_id,decided_at=clock_timestamp() WHERE id=rid;
 RETURN jsonb_build_object('id',rid,'state',decision,'result',result);
END $$;
REVOKE ALL ON FUNCTION torchling_governance.workspace_submit(text,uuid,text,text,jsonb,text[],text,bigint,uuid),
 torchling_governance.workspace_decide(text,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.workspace_submit(text,uuid,text,text,jsonb,text[],text,bigint,uuid),
 torchling_governance.workspace_decide(text,uuid,text,text) TO rakazo_app;

-- Extend the verified Wave 1/05 implementation in place. Preserve all its
-- scope, audience, session, digest, lock, and roster checks.
DO $patch$
DECLARE body text; sig text;
BEGIN
 SELECT replace(prosrc,chr(13)||chr(10),chr(10)) INTO STRICT body FROM pg_proc
 WHERE oid='torchling_governance.gov_requests(text,text,uuid,uuid)'::regprocedure
 AND proowner='torchling_workspace_reader'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'];
 sig:=encode(sha256(convert_to(body,'UTF8')),'hex');
 IF sig='7a89d5167261d1ba5a67b7f8f4f6fc9214d9e9abac28b6e34a106313585e674d' THEN
   body:=replace(body,$old$jsonb_build_object('id',r.id,'digest'$old$,
    $new$jsonb_build_object('decisionReason',r.decision_reason,'target',r.target,'positionId',r.position_id,'id',r.id,'digest'$new$);
   body:=replace(body,$old$jsonb_build_object('id',r.id,'operation'$old$,
    $new$jsonb_build_object('decisionReason',r.decision_reason,'id',r.id,'operation'$new$);
   EXECUTE format('CREATE OR REPLACE FUNCTION torchling_governance.gov_requests(sid text,queue text,cursor_id uuid,detail uuid)
     RETURNS SETOF jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS %L',body);
 END IF;
 IF encode(sha256(convert_to(body,'UTF8')),'hex')<>'c463d475c7052f6422ac083a997b3ad8d4a252ce22ec536654e89e4bbfb116ce' THEN RAISE EXCEPTION 'Wave1/05 gov_requests required'; END IF;
 SELECT replace(prosrc,chr(13)||chr(10),chr(10)) INTO STRICT body FROM pg_proc
 WHERE oid='torchling_governance.gov_transition(text,jsonb,text,uuid)'::regprocedure
 AND proowner='torchling_workspace_reader'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'];
 sig:=encode(sha256(convert_to(body,'UTF8')),'hex');
 IF sig='7fdefa760918105d71ce7381b44a71cd58670869d2da47a1cd2755148d4f3c94' THEN
   body:=replace(body,$old$  ELSIF act='withdraw' THEN$old$,$new$  ELSIF act='withdraw' THEN
   IF r.state='requested' AND r.valid_until<=extract(epoch FROM clock_timestamp())
    THEN RAISE SQLSTATE 'P0409' USING MESSAGE='PROPOSAL_EXPIRED'; END IF;$new$);
   body:=replace(body,$old$   IF NOT h.admin THEN$old$,$new$   IF h.principal_id IS NULL OR h.person_id IS NULL OR NOT h.admin OR NOT EXISTS(SELECT FROM torchling_governance.appointment_people person WHERE person.principal_id=h.principal_id AND person.enabled FOR SHARE) OR NOT EXISTS(
    SELECT FROM torchling_governance.appointment_approvers a WHERE a.org=h.org_id AND a.space_id=r.space_id
      AND a.principal_id=h.principal_id FOR SHARE)
   THEN RAISE SQLSTATE 'P0403' USING MESSAGE='ADMIN_REQUIRED'; END IF;
   IF act='reject' AND (length(btrim(coalesce(cmd->>'reason',''))) NOT BETWEEN 1 AND 500
      OR (r.state='rejected' AND r.decision_reason IS DISTINCT FROM btrim(cmd->>'reason'))
      OR (r.state<>'rejected' AND r.valid_until<=extract(epoch FROM clock_timestamp())))
   THEN RAISE SQLSTATE 'P0409' USING MESSAGE='STEP_OUT_OF_ORDER'; END IF;
   IF NOT h.admin THEN$new$);
   body:=replace(body,'SET state=outcome WHERE',$new$SET state=outcome,
    decision_reason=CASE WHEN act='reject' THEN btrim(cmd->>'reason') END WHERE$new$);
   body:=replace(body,chr(13)||chr(10),chr(10));
   EXECUTE format('CREATE OR REPLACE FUNCTION torchling_governance.gov_transition(sid text,cmd jsonb,proposal_digest text,trace uuid)
     RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS %L',body);
 END IF;
 -- A retirement has no position. PL/pgSQL resolves record fields before
 -- evaluating AND, so compile the position checks only inside this branch.
 IF encode(sha256(convert_to(body,'UTF8')),'hex')='ebbf7017e6e5a7505c6eee0801898065b5a97ad93276e8a5258823025d16df12' THEN
   body:=replace(body,$old$    IF role_id IS NOT NULL AND EXISTS (
     SELECT FROM unnest(pos.tasks)$old$,$new$    IF role_id IS NOT NULL THEN
     IF EXISTS (
     SELECT FROM unnest(pos.tasks)$new$);
   body:=replace(body,$old$     THEN RAISE SQLSTATE 'P0403' USING MESSAGE='ADMISSION_FAILED'; END IF;
    UPDATE torchling_governance.principals SET status=CASE WHEN op='retire'$old$,$new$      THEN RAISE SQLSTATE 'P0403' USING MESSAGE='ADMISSION_FAILED'; END IF;
    END IF;
    UPDATE torchling_governance.principals SET status=CASE WHEN op='retire'$new$);
   EXECUTE format('CREATE OR REPLACE FUNCTION torchling_governance.gov_transition(sid text,cmd jsonb,proposal_digest text,trace uuid)
     RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS %L',body);
 END IF;
 IF encode(sha256(convert_to(body,'UTF8')),'hex')<>'5140758bda95094624516e100934f097febb01b2e83653794dd68e71b63ee55b' THEN RAISE EXCEPTION 'Wave1/05 gov_transition required'; END IF;
END
$patch$;
COMMIT;
