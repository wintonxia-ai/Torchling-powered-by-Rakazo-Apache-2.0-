BEGIN;
SET LOCAL lock_timeout='4s';
-- Preserve the signatures, session, project, audience and self-approval contracts of the decision migration.
CREATE OR REPLACE FUNCTION torchling_governance.workspace_submit(sid text, rid uuid, k text, src text, snap jsonb,
 people text[], why text, epoch bigint, prior uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE h record; b record;
BEGIN
 SELECT * INTO h FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR session_user<>'rakazo_app' OR k NOT IN ('project','bot') OR length(btrim(coalesce(why,''))) NOT BETWEEN 1 AND 500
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
   SELECT x.name,x.color,x."avatarSet" INTO b FROM public.bots x
   JOIN torchling_governance.personal_workspaces p ON p.space=x."spaceId" AND p.uid=x."userId"
   WHERE p.org=h.org_id AND p.space=h.scope_id AND p.uid=h.user_id AND x.id=src AND x."archivedAt" IS NULL FOR SHARE OF x,p;
   IF NOT FOUND OR NOT torchling_governance.post_candidate(h.org_id,h.user_id,src,NULL)
    OR length(btrim(coalesce(snap->>'postName',''))) NOT BETWEEN 1 AND 160
    OR length(btrim(coalesce(snap#>>'{guide,responsibilities}',''))) NOT BETWEEN 1 AND 3000
    OR length(btrim(coalesce(snap->>'brief',''))) NOT BETWEEN 1 AND 8000
    OR coalesce(snap->>'skills','')<>'' OR coalesce(snap->'skillIds','[]')<>'[]'::jsonb THEN RETURN false; END IF;
   -- The public definition comes from this application. Never copy private instructions or skills.
   snap:=jsonb_build_object('name',btrim(snap->>'postName'),'sourceName',b.name,'direct',true,
    'description',snap#>>'{guide,responsibilities}','instructions',why,'color',b.color,'avatarSet',b."avatarSet")||jsonb_build_object('representative',true,'brief',snap->>'brief','skills',snap->>'skills',
      'guide',snap->'guide','skillIds',snap->'skillIds','recipients',CASE WHEN cardinality(people)>0 THEN people END);
 ELSIF epoch IS NOT NULL AND NOT EXISTS(SELECT FROM torchling_governance.lock_workspace_source(h.org_id,h.user_id,src,epoch,NULL))
 THEN RETURN false;
 ELSIF epoch IS NULL AND (snap->>'origin' IS DISTINCT FROM 'proposal' OR length(btrim(coalesce(snap->>'name','')))=0 OR src IS DISTINCT FROM 'proposal:['||to_json(h.user_id)::text||','||to_json(lower(snap->>'name'))::text||']') THEN RETURN false;
 END IF;
 INSERT INTO torchling_governance.workspace_requests(id,org,applicant,kind,source,snapshot,audience,reason,authority_epoch,prior_id)
 VALUES(rid,h.org_id,h.user_id,k,src,snap,people,why,epoch,prior);
 RETURN true;
END $$;

-- Shared decision gate. The UI reads this for the current session and every decision rechecks it.
CREATE OR REPLACE FUNCTION torchling_governance.workspace_bot_approver(sid text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE h record;
BEGIN
 SELECT * INTO h FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR session_user<>'rakazo_app' OR h.admin IS NOT TRUE THEN RETURN false; END IF;
 PERFORM FROM torchling_governance.appointment_approvers ap
   JOIN torchling_governance.company_workspaces cw ON cw.org=ap.org AND cw.shared=ap.space_id
   JOIN torchling_governance.rakazo_organization_binding ob ON ob.platform_organization_id=ap.org
   JOIN torchling_governance.principals pr ON pr.principal_id=ap.principal_id AND pr.organization_id=ob.organization_id
   JOIN torchling_governance.appointment_people pp ON pp.principal_id=ap.principal_id AND pp.enabled AND pp.mandate='summer'
   JOIN public.space_members sm ON sm."organizationId"=ap.org AND sm."spaceId"=ap.space_id AND sm."userId"=h.user_id
   WHERE ap.org=h.org_id AND pr.platform='rakazo' AND pr.kind='human' AND pr.status='active'
     AND pr.platform_account_id=h.user_id FOR SHARE OF ap,pr,pp,sm;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.workspace_bot_approver(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.workspace_bot_approver(text) TO rakazo_app;

-- Enrol only the dedicated copy of a recorded, approved workspace post. This
-- invoker helper is private to the migration owner and workspace_decide.
CREATE OR REPLACE FUNCTION torchling_governance.register_public_post(rid uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $enrol$
DECLARE
 post record; subject_id uuid; position_key uuid:=gen_random_uuid(); receipt uuid:=gen_random_uuid();
 evidence text; existing record;
BEGIN
 SELECT w.org,w.result_id AS bot,w.applicant,w.decided_by,w.decided_at,c.shared,
   ob.organization_id,owner.principal_id AS owner_id,reviewer.principal_id AS reviewer_id
 INTO STRICT post
 FROM torchling_governance.workspace_requests w
 JOIN torchling_governance.company_workspaces c ON c.org=w.org
 JOIN torchling_governance.rakazo_organization_binding ob ON ob.platform_organization_id=w.org
 JOIN torchling_governance.representative_posts rp ON rp.request=w.id AND rp.bot=w.result_id
 JOIN torchling_governance.public_bot_resource_spaces d ON d.org=w.org AND d.bot=rp.bot AND d.space<>c.shared
 JOIN public.spaces s ON s.id=d.space AND s."organizationId"=w.org
 JOIN public.bots b ON b.id=d.bot AND b."spaceId"=s.id AND b."userId"=w.applicant
 JOIN torchling_governance.principals owner ON owner.organization_id=ob.organization_id
   AND owner.platform='rakazo' AND owner.kind='human' AND owner.platform_account_id=w.applicant AND owner.status='active'
 JOIN torchling_governance.principals reviewer ON reviewer.organization_id=ob.organization_id
   AND reviewer.platform='rakazo' AND reviewer.kind='human' AND reviewer.platform_account_id=w.decided_by AND reviewer.status='active'
 WHERE w.id=rid AND w.kind='bot' AND w.state='approved' AND w.decided_by<>w.applicant AND w.decided_at IS NOT NULL
   AND b."archivedAt" IS NULL AND b."parentBotId" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 FOR UPDATE OF w FOR SHARE OF c,ob,rp,d,s,b,owner,reviewer;

 SELECT * INTO existing FROM torchling_governance.principals
 WHERE platform='rakazo' AND bot_id=post.bot FOR SHARE;
 IF FOUND THEN
   -- Never re-activate a suspended/revoked identity or replace a later roster.
   IF existing.organization_id=post.organization_id AND existing.kind='public_ai'
      AND existing.owner_id=post.owner_id AND EXISTS(SELECT FROM torchling_governance.public_roster r
        WHERE r.principal_id=existing.principal_id) THEN RETURN existing.principal_id; END IF;
   RAISE EXCEPTION 'Conflicting public service registration' USING ERRCODE='23514';
 END IF;

 -- A workspace service has no API key. Its non-credential identifier must
 -- never borrow a human key or grant access to any project operation.
 INSERT INTO torchling_governance.principals(organization_id,kind,platform,platform_account_id,bot_id,owner_id,verification_reference)
 VALUES(post.organization_id,'public_ai','rakazo','workspace-bot:'||post.bot,post.bot,post.owner_id,'workspace-request:'||rid)
 RETURNING principal_id INTO subject_id;
 -- gov_positions is organization-wide. Never copy restricted post text into
 -- the role catalogue. This non-transferable role only represents chat.
 INSERT INTO torchling_governance.position_versions(id,code,revision,name,goal,responsibilities,exclusions,reports_to,
   tasks,operations,requires_approval,deliverables,owner_id)
 VALUES(position_key,'workspace-chat:'||rid,1,'公共服务岗位','按已审批岗位提供服务','仅回答本岗受众的授权问题',
   '不得访问其他岗位资源',post.owner_id,ARRAY['public-chat'],
   '[{"resource":"public-chat","tool":"chat","action":"reply"}]','{}',ARRAY['岗位答复'],post.owner_id);
 evidence:=encode(sha256(convert_to(jsonb_build_array('workspace-request',rid,post.org,post.shared,post.bot,
   post.owner_id,post.reviewer_id,subject_id,position_key)::text,'UTF8')),'hex');
 INSERT INTO torchling_governance.appointments(id,target,space_id,requested_by,operation,position_id,
   base_version,valid_until,justification,digest,state)
 VALUES(receipt,subject_id,post.shared,post.owner_id,'appoint',position_key,0,
   ceil(extract(epoch FROM post.decided_at))::bigint,'公共岗位申请已批准',evidence,'applied');
 INSERT INTO torchling_governance.public_roster(principal_id,version,position_id,request_id)
 VALUES(subject_id,1,position_key,receipt);
 UPDATE torchling_governance.principals SET status='active' WHERE principal_id=subject_id;
 INSERT INTO torchling_governance.appointment_audit(trace_id,request_id,actor,action,reason,digest,platform_user_id)
 VALUES(gen_random_uuid(),receipt,post.reviewer_id,'workspace_approve','ACCEPTED',evidence,post.decided_by);
 RETURN subject_id;
END $enrol$;
REVOKE ALL ON FUNCTION torchling_governance.register_public_post(uuid) FROM PUBLIC,rakazo_app;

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
 IF w.kind='bot' AND decision IN ('approved','rejected')
   AND NOT torchling_governance.workspace_bot_approver(sid) THEN RETURN NULL; END IF;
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
     IF NOT torchling_governance.post_candidate(h.org_id,w.applicant,w.source,w.id) THEN RETURN NULL; END IF;
     -- Human enrolment is administered separately. Do not create orphan copies.
     IF NOT EXISTS(SELECT FROM torchling_governance.rakazo_organization_binding ob
        JOIN torchling_governance.principals p ON p.organization_id=ob.organization_id
        WHERE ob.platform_organization_id=w.org AND p.platform='rakazo' AND p.kind='human'
          AND p.platform_account_id=w.applicant AND p.status='active' FOR SHARE OF ob,p)
     THEN RETURN '{"missingOwner":true}'::jsonb; END IF;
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
 IF decision='approved' AND w.kind='bot' THEN
   PERFORM torchling_governance.register_public_post(rid);
 END IF;
 RETURN jsonb_build_object('id',rid,'state',decision,'result',result);
END $$;
REVOKE ALL ON FUNCTION torchling_governance.workspace_submit(text,uuid,text,text,jsonb,text[],text,bigint,uuid),
 torchling_governance.workspace_decide(text,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.workspace_submit(text,uuid,text,text,jsonb,text[],text,bigint,uuid),
 torchling_governance.workspace_decide(text,uuid,text,text) TO rakazo_app;
COMMIT;
