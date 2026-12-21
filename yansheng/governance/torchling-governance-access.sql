-- Incremental, transactional. Install after 001..013, company-workspaces,
-- private-positions, and the R1 ACL replay. The application receives EXECUTE only.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $prereq$
BEGIN
 PERFORM torchling_governance.check_workspace_reader();
 IF NOT has_column_privilege('torchling_workspace_reader','torchling_governance.principals','principal_id','SELECT')
   OR to_regclass('torchling_governance.private_position_records') IS NULL
   OR to_regprocedure('torchling_governance.private_position_eligible(text,text,text,text)') IS NULL
   OR NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid='torchling_governance.appointment_audit'::regclass
     AND attname='platform_user_id' AND NOT attisdropped)
 THEN RAISE EXCEPTION 'Install governance through 013 and replay the company R1 ACL first'; END IF;
END
$prereq$;

-- A withdrawn proposal stays in the ledger and cannot be approved later.
ALTER TABLE torchling_governance.appointments DROP CONSTRAINT IF EXISTS appointments_state_check;
ALTER TABLE torchling_governance.appointments ADD CONSTRAINT appointments_state_check
 CHECK(state IN ('requested','reviewed','approved','rejected','applied','withdrawn','expired'));

-- Never take a platform user, role or company from a request parameter.
-- Lock the session, platform memberships, Space and the binding on the same
-- connection. A web session without a registered principal can read or
-- administer as before, but cannot submit proposals or exercise holds.
CREATE OR REPLACE FUNCTION torchling_governance.gov_employee(sid text)
RETURNS TABLE(org_id text,scope_id text,user_id text,mandate text,admin boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a record;
BEGIN
 IF current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off' THEN RETURN; END IF;
 SELECT s."organizationId" AS org,s.id AS space,u.id AS uid,m.role AS role INTO a
 FROM public.session ss JOIN public."user" u ON u.id=ss."userId"
 JOIN public.space_members sm ON sm."userId"=u.id
 JOIN public.spaces s ON s.id=sm."spaceId" AND s."organizationId"=sm."organizationId"
 JOIN public.member m ON m."userId"=u.id AND m."organizationId"=s."organizationId"
 WHERE ss.id=sid AND ss."expiresAt">clock_timestamp() AND u."deactivatedAt" IS NULL
   AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=s."organizationId")
   AND u.id=nullif(current_setting('app.user_id',true),'') AND s.id=nullif(current_setting('app.space_id',true),'')
   AND m.role IN ('admin','owner','member') AND sm.role IN ('member','owner')
   AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL FOR SHARE OF u,ss,sm,s,m;
 IF NOT FOUND THEN RETURN; END IF;
 IF NOT EXISTS (SELECT FROM torchling_governance.visible_workspaces(a.org,a.uid) v WHERE v.id=a.space) THEN RETURN; END IF;
 RETURN QUERY SELECT a.org,a.space,a.uid,a.role,a.role IN ('admin','owner');
END
$$;

-- Native private positions need no independent governance registration.
-- Appointments, holds and evidence require the additional locked binding.
CREATE OR REPLACE FUNCTION torchling_governance.gov_actor(sid text)
RETURNS TABLE(org_id text,scope_id text,domain_id text,user_id text,mandate text,admin boolean,principal_id uuid,person_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a record; pid uuid; st text; person uuid;
BEGIN
 SELECT e.org_id AS org,e.scope_id AS space,e.user_id AS uid,e.mandate AS role,o.organization_id AS domain INTO a
 FROM torchling_governance.gov_employee(sid) e JOIN torchling_governance.rakazo_organization_binding o
 ON o.platform_organization_id=e.org_id FOR SHARE OF o;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT p.principal_id,p.status INTO pid,st FROM torchling_governance.principals p
 WHERE p.organization_id=a.domain AND p.platform_account_id=a.uid AND p.platform='rakazo' AND p.kind='human' FOR SHARE OF p;
 IF FOUND AND st<>'active' THEN RETURN; END IF;
 SELECT i.person_id INTO person FROM torchling_governance.appointment_people i WHERE i.principal_id=pid FOR SHARE OF i;
 RETURN QUERY SELECT a.org,a.space,a.domain,a.uid,a.role,a.role IN ('admin','owner'),pid,person;
END
$$;

CREATE OR REPLACE FUNCTION torchling_governance.gov_identity(sid text)
RETURNS TABLE(principal_id uuid,admin boolean)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT a.principal_id,a.admin FROM torchling_governance.gov_actor(sid) a
$$;

CREATE OR REPLACE FUNCTION torchling_governance.gov_positions(sid text,role_id uuid)
RETURNS TABLE(id uuid,code text,name text,revision int,goal text,responsibilities text,exclusions text,
 tasks text[],operations jsonb,requires_approval text[],deliverables text[],definition text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT v.id,v.code,v.name,v.revision,v.goal,v.responsibilities,v.exclusions,
 v.tasks,v.operations,v.requires_approval,v.deliverables,to_jsonb(v)::text
 FROM torchling_governance.gov_actor(sid) a
 JOIN torchling_governance.principals p ON p.organization_id=a.domain_id
 JOIN torchling_governance.position_versions v ON v.owner_id=p.principal_id
 JOIN torchling_governance.principals reports ON reports.principal_id=v.reports_to AND reports.organization_id=a.domain_id
 WHERE role_id IS NULL OR v.id=role_id ORDER BY v.name,v.revision DESC,v.id
$$;

-- Proposal reads and revision reads are not covered by the R1 insert-only
-- initialization grant. Keep the home triggers and all writer ACLs untouched.
CREATE OR REPLACE FUNCTION torchling_governance.gov_proposals(sid text)
RETURNS TABLE(id uuid,name text,duties text,status text,definition jsonb)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT p.id,p.name,p.duties,p.status,p.definition
 FROM torchling_governance.gov_employee(sid) a JOIN torchling_governance.bot_role_proposals p ON p.org=a.org_id
 WHERE p.status='published' OR p.applicant=a.user_id OR a.admin
 ORDER BY p.created_at DESC,p.id
$$;
CREATE OR REPLACE FUNCTION torchling_governance.gov_private_roles(sid text,wanted text)
RETURNS TABLE(roles text[],revision integer)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT p.roles,p.revision FROM torchling_governance.gov_employee(sid) a
 JOIN torchling_governance.private_bot_positions p ON p.space_id=a.scope_id AND p.owner_id=a.user_id AND p.bot=wanted
 WHERE torchling_governance.workspace_private_bot(a.org_id,a.user_id,a.scope_id,p.bot)
 AND NOT EXISTS(SELECT FROM torchling_governance.representative_posts rp WHERE rp.bot=p.bot)
$$;

-- Internal only. A catalog entry can point to a dedicated Bot Space without
-- a membership there. Resolve it solely from a locked mapping under the
-- actor's own organization and catalog. Never accept a Space argument.
-- Only app.space_id is changed locally and is restored before yielding rows.
CREATE OR REPLACE FUNCTION torchling_governance.gov_bots(sid text,wanted text,writing boolean)
RETURNS TABLE(id text,name text,owner_account text,native_space text,live boolean,thread_ready boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE h record; resource record; item record; allowed boolean; ready boolean;
BEGIN
 SELECT * INTO h FROM torchling_governance.gov_actor(sid);
 IF NOT FOUND OR (writing AND wanted IS NULL) THEN RETURN; END IF;
 FOR resource IN
  SELECT h.scope_id AS space,NULL::text AS bot
  UNION ALL
  SELECT r.space,r.bot FROM torchling_governance.public_bot_resource_spaces r
   JOIN torchling_governance.company_workspaces c ON c.org=r.org AND c.shared=h.scope_id
   JOIN public.spaces s ON s.id=r.space AND s."organizationId"=r.org
   WHERE r.org=h.org_id AND r.space<>h.scope_id AND EXISTS (
     SELECT FROM torchling_governance.principals p WHERE p.organization_id=h.domain_id
       AND p.bot_id=r.bot AND p.platform='rakazo' AND p.kind='public_ai') AND (wanted IS NULL OR r.bot=wanted)
    AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 LOOP
  IF resource.bot IS NOT NULL THEN
   PERFORM FROM torchling_governance.public_bot_resource_spaces r JOIN torchling_governance.company_workspaces c ON c.org=r.org
    WHERE r.org=h.org_id AND r.space=resource.space AND c.shared=h.scope_id AND r.bot=resource.bot FOR SHARE OF r,c;
   IF NOT FOUND THEN CONTINUE; END IF;
   PERFORM set_config('app.space_id',resource.space,true);
  END IF;
  FOR item IN SELECT b.id,b.name,b."userId" AS uid,b."archivedAt" IS NULL AS live
    FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=h.org_id
    WHERE b."spaceId"=resource.space AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
     AND (wanted IS NOT NULL OR EXISTS(SELECT FROM torchling_governance.principals p
       WHERE p.organization_id=h.domain_id AND p.platform='rakazo' AND p.kind='public_ai' AND p.bot_id=b.id))
     AND (wanted IS NULL OR b.id=wanted) AND (resource.bot IS NULL OR b.id=resource.bot)
     AND (resource.bot IS NULL OR EXISTS (SELECT FROM torchling_governance.public_bot_catalog cat
       WHERE cat.org=h.org_id AND cat.bot=b.id AND cat.catalog=h.scope_id AND cat.space=resource.space))
    FOR SHARE OF b,s
  LOOP
   SELECT post.recipients IS NULL OR h.user_id=ANY(post.recipients) OR w.applicant=h.user_id INTO allowed
   FROM torchling_governance.representative_posts post LEFT JOIN torchling_governance.workspace_requests w
    ON w.id=post.request AND w.org=h.org_id AND w.result_id=item.id AND w.state='approved'
   WHERE post.bot=item.id FOR SHARE OF post;
   IF FOUND AND allowed IS NOT TRUE THEN CONTINUE; END IF;
   ready:=false;
   IF writing THEN
    PERFORM FROM public.threads t WHERE t."botId"=item.id AND t."spaceId"=resource.space AND t."userId"=item.uid FOR SHARE OF t;
    ready:=FOUND;
   END IF;
   RETURN QUERY SELECT item.id,item.name,item.uid,resource.space,item.live,ready;
  END LOOP;
  IF resource.bot IS NOT NULL THEN PERFORM set_config('app.space_id',h.scope_id,true); END IF;
 END LOOP;
END
$$;

-- Scope all projections, including queue and detail, to both the principal
-- domain and the catalog Space. Do not return service key IDs or evidence.
CREATE OR REPLACE FUNCTION torchling_governance.gov_subjects(sid text)
RETURNS TABLE(id uuid,bot text,name text,status text,version int,"positionId" uuid)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT p.principal_id,b.id,b.name,p.status,coalesce(r.version,0),r.position_id
 FROM torchling_governance.gov_actor(sid) a JOIN torchling_governance.principals p ON p.organization_id=a.domain_id
 JOIN torchling_governance.gov_bots(sid,NULL,false) b ON b.id=p.bot_id AND b.live
 LEFT JOIN torchling_governance.public_roster r ON r.principal_id=p.principal_id
 WHERE p.kind='public_ai' AND p.platform='rakazo' AND p.status<>'revoked'
 ORDER BY b.name,p.principal_id
$$;

CREATE OR REPLACE FUNCTION torchling_governance.gov_requests(sid text,queue text,cursor_id uuid,detail uuid)
RETURNS SETOF jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 -- One deadline for the page and its totals. Keep the original state and
 -- expired rows visible for review, without counting them as actionable.
 WITH visible AS (
 SELECT r.*,b.name AS bot_name,v.name AS position_name,v.revision,v.definition,
   (r.state='expired' OR (r.state IN ('requested','reviewed','approved')
     AND r.valid_until<=extract(epoch FROM statement_timestamp()))) AS expired
 FROM torchling_governance.gov_actor(sid) a JOIN torchling_governance.appointments r ON r.space_id=a.scope_id
 JOIN torchling_governance.principals p ON p.principal_id=r.target AND p.organization_id=a.domain_id
 JOIN torchling_governance.principals applicant ON applicant.principal_id=r.requested_by AND applicant.organization_id=a.domain_id
 JOIN torchling_governance.gov_bots(sid,NULL,false) b ON b.id=p.bot_id
 LEFT JOIN torchling_governance.gov_positions(sid,NULL) v ON v.id=r.position_id
 WHERE p.kind='public_ai' AND p.platform='rakazo'
   AND (r.position_id IS NULL OR v.id IS NOT NULL)
   AND (detail IS NULL OR r.id=detail)
   AND (r.requested_by=a.principal_id OR (a.admin AND (detail IS NOT NULL OR queue IN ('pending','processed'))))
   AND (queue IS NULL OR (a.admin AND queue IN ('pending','processed') AND
     (r.state IN ('applied','rejected','withdrawn'))=(queue='processed')))
 ), totals AS (
   SELECT count(*) FILTER (WHERE NOT expired) AS pending_count,count(*) FILTER (WHERE expired) AS expired_count
   FROM visible WHERE queue='pending'
 )
 SELECT CASE WHEN detail IS NULL THEN jsonb_build_object('id',r.id,'digest',r.digest,'operation',r.operation,
   'state',r.state,'justification',r.justification,'validUntil',r.valid_until::text,'baseVersion',r.base_version,
   'bot',r.bot_name,'position',r.position_name,'revision',r.revision,'expired',r.expired)
   || CASE WHEN queue='pending' THEN jsonb_build_object('pendingCount',pending_count,'expiredCount',expired_count)
           ELSE '{}'::jsonb END
 ELSE jsonb_build_object('id',r.id,'operation',r.operation,'target',r.target,'applicant',r.requested_by,
   'positionId',r.position_id,'justification',r.justification,'baseVersion',r.base_version,'validUntil',r.valid_until::text,
   'state',r.state,'expired',r.expired,'digest',r.digest,'position',r.definition::jsonb,'timeline',
   coalesce((SELECT jsonb_agg(jsonb_build_object('action',ev.action,'traceId',ev.trace_id,'mandate',ev.mandate,'time',ev.recorded_at)
       ORDER BY ev.recorded_at,ev.trace_id) FROM torchling_governance.appointment_audit ev
       WHERE ev.request_id=r.id AND ev.reason='ACCEPTED'),'[]'::jsonb)) END
 FROM visible r CROSS JOIN totals
 WHERE cursor_id IS NULL OR r.id>cursor_id
 ORDER BY r.id LIMIT 26
$$;

-- Only the validated transition may change a principal status. Reacquire
-- the active actor, lock the immutable proposal, target, owner and roster,
-- and evaluate the native platform state just before applying the decision.
CREATE OR REPLACE FUNCTION torchling_governance.gov_transition(sid text,cmd jsonb,proposal_digest text,trace uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 h record; bot record; applicant record; pos record; roster record; r torchling_governance.appointments%ROWTYPE;
 rid uuid:=(cmd->>'id')::uuid; act text:=cmd->>'action'; target_id uuid; role_id uuid; expiry bigint;
 op text; rev integer; why text; outcome text; accepted text; replay boolean:=false; legacy boolean:=false;
BEGIN
 SELECT * INTO h FROM torchling_governance.gov_actor(sid);
 IF NOT FOUND THEN RETURN jsonb_build_object('error','HUMAN_MEMBERSHIP_REQUIRED','status',403); END IF;
 BEGIN
  IF act IS NULL OR act NOT IN ('request','approve','reject','withdraw') OR rid IS NULL THEN RAISE SQLSTATE 'P0403' USING MESSAGE='UNAVAILABLE'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('appointment/'||rid,0));
  SELECT * INTO r FROM torchling_governance.appointments WHERE id=rid AND space_id=h.scope_id FOR UPDATE;
  IF r.id IS NULL AND (act<>'request' OR EXISTS(SELECT FROM torchling_governance.appointments WHERE id=rid))
   THEN RAISE SQLSTATE 'P0404' USING MESSAGE='UNAVAILABLE'; END IF;
  target_id:=CASE WHEN act='request' THEN (cmd->>'target')::uuid ELSE r.target END;
  SELECT p.status,p.verification_reference IS NOT NULL AS verified,p.bot_id,p.platform_account_id AS key_id,
     owner.status AS owner_status,owner.platform_account_id AS owner_account,oh.person_id AS beneficiary,
     b.native_space,b.live,b.thread_ready
   INTO bot
   FROM torchling_governance.principals p JOIN torchling_governance.principals owner
     ON owner.principal_id=p.owner_id AND owner.organization_id=p.organization_id
   LEFT JOIN torchling_governance.appointment_people oh ON oh.principal_id=owner.principal_id
   JOIN LATERAL torchling_governance.gov_bots(sid,p.bot_id,true) b ON b.id=p.bot_id AND b.owner_account=owner.platform_account_id
   WHERE p.principal_id=target_id AND p.organization_id=h.domain_id AND p.kind='public_ai' AND p.platform='rakazo'
    AND owner.kind='human' AND owner.platform='rakazo'
   FOR UPDATE OF p FOR SHARE OF owner;
  IF NOT FOUND THEN RAISE SQLSTATE 'P0404' USING MESSAGE='UNAVAILABLE'; END IF;
  SELECT version,position_id INTO roster FROM torchling_governance.public_roster WHERE principal_id=target_id FOR UPDATE;
  IF act='request' THEN
   IF h.principal_id IS NULL THEN RAISE SQLSTATE 'P0403' USING MESSAGE='HUMAN_REGISTRATION_REQUIRED'; END IF;
   op:=cmd->>'operation'; role_id:=(cmd->>'position')::uuid; expiry:=(cmd->>'validUntil')::bigint;
   rev:=(cmd->>'baseVersion')::integer;
   IF op IS NULL OR op NOT IN ('appoint','change','retire') OR (op='retire')<>(role_id IS NULL)
    THEN RAISE SQLSTATE 'P0403' USING MESSAGE='POSITION_REQUIRED'; END IF;
   IF proposal_digest IS NULL OR proposal_digest !~ '^[0-9a-f]{64}$' OR btrim(coalesce(cmd->>'reason',''))=''
       OR length(cmd->>'reason')>500 THEN RAISE SQLSTATE 'P0403' USING MESSAGE='POSITION_NOT_ADMISSIBLE'; END IF;
   IF r.id IS NOT NULL THEN
    IF r.digest<>proposal_digest OR r.requested_by<>h.principal_id OR r.target<>target_id
      THEN RAISE SQLSTATE 'P0409' USING MESSAGE='REQUEST_CONFLICT'; END IF;
    replay:=true; outcome:=r.state;
   ELSE
    IF expiry<=floor(extract(epoch FROM clock_timestamp())) THEN RAISE SQLSTATE 'P0403' USING MESSAGE='PROPOSAL_EXPIRED'; END IF;
    IF coalesce(roster.version,0)<>rev OR (op='appoint')<>(roster.position_id IS NULL) OR (op='change' AND roster.position_id=role_id)
     THEN RAISE SQLSTATE 'P0409' USING MESSAGE='STALE_ROSTER'; END IF;
    IF bot.status='revoked' THEN RAISE SQLSTATE 'P0403' USING MESSAGE='SUBJECT_REVOKED'; END IF;
    outcome:='requested';
   END IF;
  ELSIF act='withdraw' THEN
   IF h.principal_id IS DISTINCT FROM r.requested_by THEN RAISE SQLSTATE 'P0403' USING MESSAGE='APPLICANT_REQUIRED'; END IF;
   IF r.digest IS DISTINCT FROM cmd->>'digest' THEN RAISE SQLSTATE 'P0409' USING MESSAGE='PROPOSAL_MISMATCH'; END IF;
   IF r.state NOT IN ('requested','withdrawn') THEN RAISE SQLSTATE 'P0409' USING MESSAGE='STEP_OUT_OF_ORDER'; END IF;
   outcome:='withdrawn'; replay:=r.state=outcome; proposal_digest:=r.digest;
  ELSE
   IF r.digest IS DISTINCT FROM cmd->>'digest' THEN RAISE SQLSTATE 'P0409' USING MESSAGE='PROPOSAL_MISMATCH'; END IF;
   IF NOT h.admin THEN RAISE SQLSTATE 'P0403' USING MESSAGE='ADMIN_REQUIRED'; END IF;
   SELECT p.platform_account_id,i.person_id INTO applicant FROM torchling_governance.principals p
    LEFT JOIN torchling_governance.appointment_people i USING(principal_id)
    WHERE p.principal_id=r.requested_by AND p.organization_id=h.domain_id AND p.kind='human' AND p.platform='rakazo' FOR SHARE OF p;
   IF NOT FOUND OR h.user_id IN (applicant.platform_account_id,bot.owner_account)
     OR h.person_id IN (applicant.person_id,bot.beneficiary)
    THEN RAISE SQLSTATE 'P0403' USING MESSAGE='PERSON_CONFLICT'; END IF;
   outcome:=CASE WHEN act='approve' THEN 'applied' ELSE 'rejected' END;
   replay:=r.state=outcome; role_id:=r.position_id; op:=r.operation; rev:=r.base_version; proposal_digest:=r.digest;
   IF act='approve' AND (r.state='expired' OR r.valid_until<=extract(epoch FROM clock_timestamp()))
    THEN RAISE SQLSTATE 'P0403' USING MESSAGE='PROPOSAL_EXPIRED'; END IF;
   IF NOT replay AND r.state NOT IN ('requested','reviewed','approved') THEN RAISE SQLSTATE 'P0409' USING MESSAGE='STEP_OUT_OF_ORDER'; END IF;
   legacy:=r.state='approved' AND act='approve';
   IF NOT replay AND act='approve' THEN
    IF coalesce(roster.version,0)<>rev THEN RAISE SQLSTATE 'P0409' USING MESSAGE='STALE_ROSTER'; END IF;
    IF (op='change' AND bot.status<>'active') OR (op='appoint' AND NOT
       (bot.status='pending' OR (bot.status='suspended' AND roster.version IS NOT NULL AND roster.position_id IS NULL)))
      THEN RAISE SQLSTATE 'P0403' USING MESSAGE='SUBJECT_INACTIVE'; END IF;
    IF op<>'retire' THEN
     PERFORM FROM public."user" u
      JOIN public.space_members sm ON sm."userId"=u.id AND sm."spaceId"=h.scope_id AND sm."organizationId"=h.org_id
      JOIN public.member m ON m."userId"=u.id AND m."organizationId"=h.org_id
      JOIN public.api_keys k ON k.id=bot.key_id AND k."referenceId"=u.id
      WHERE u.id=bot.owner_account AND u."deactivatedAt" IS NULL AND k.enabled IS NOT FALSE
      AND (k."expiresAt" IS NULL OR k."expiresAt">clock_timestamp()) FOR SHARE OF u,sm,m,k;
     IF NOT FOUND OR NOT bot.thread_ready OR NOT bot.live OR NOT bot.verified OR bot.owner_status<>'active' OR bot.status='revoked'
      THEN RAISE SQLSTATE 'P0403' USING MESSAGE='ADMISSION_FAILED'; END IF;
    END IF;
   END IF;
  END IF;
  IF role_id IS NOT NULL AND (act='request' OR (act='approve' AND NOT replay)) THEN
   SELECT * INTO pos FROM torchling_governance.gov_positions(sid,role_id);
   IF NOT FOUND OR cardinality(pos.requires_approval)>0 OR EXISTS (
     SELECT FROM unnest(ARRAY[pos.code,pos.name,pos.goal,pos.responsibilities,pos.exclusions]||pos.tasks||pos.deliverables) x
     WHERE x IS NULL OR btrim(x) IN ('','*')) OR EXISTS (
     SELECT FROM jsonb_array_elements(pos.operations) x WHERE x NOT IN
      ('{"resource":"project-draft","tool":"drafts","action":"append"}'::jsonb,
       '{"resource":"project-draft","tool":"drafts","action":"download"}'::jsonb,
       '{"resource":"task-transcript","tool":"tasks","action":"read"}'::jsonb))
    THEN RAISE SQLSTATE 'P0403' USING MESSAGE=CASE WHEN act='request' THEN 'POSITION_NOT_ADMISSIBLE' ELSE 'ADMISSION_FAILED' END; END IF;
  END IF;
  PERFORM FROM torchling_governance.gov_actor(sid) fresh WHERE fresh.user_id=h.user_id AND fresh.mandate=h.mandate
    AND fresh.principal_id IS NOT DISTINCT FROM h.principal_id;
  IF NOT FOUND THEN RAISE SQLSTATE 'P0403' USING MESSAGE='HUMAN_MEMBERSHIP_REQUIRED'; END IF;
  IF NOT replay AND act='request' THEN
   INSERT INTO torchling_governance.appointments(id,target,space_id,requested_by,operation,position_id,base_version,valid_until,justification,digest)
    VALUES(rid,target_id,h.scope_id,h.principal_id,op,role_id,rev,expiry,cmd->>'reason',proposal_digest);
  ELSIF NOT replay THEN
   IF act='approve' THEN
    INSERT INTO torchling_governance.public_roster(principal_id,version,position_id,request_id)
     VALUES(target_id,rev+1,role_id,rid) ON CONFLICT(principal_id) DO UPDATE
     SET version=excluded.version,position_id=excluded.position_id,request_id=excluded.request_id;
    IF role_id IS NOT NULL AND EXISTS (
     SELECT FROM unnest(pos.tasks) task CROSS JOIN jsonb_array_elements(pos.operations) x
      WHERE NOT torchling_governance.position_guard(target_id,rev+1,task,x)
       OR torchling_governance.position_guard(target_id,rev+1,task,'{"resource":"organization","tool":"roster","action":"admin"}'))
     THEN RAISE SQLSTATE 'P0403' USING MESSAGE='ADMISSION_FAILED'; END IF;
    UPDATE torchling_governance.principals SET status=CASE WHEN op='retire' THEN 'suspended' ELSE 'active' END
     WHERE principal_id=target_id AND organization_id=h.domain_id AND kind='public_ai' AND status<>'revoked';
   END IF;
   UPDATE torchling_governance.appointments SET state=outcome WHERE id=rid AND space_id=h.scope_id;
  END IF;
  accepted:=CASE WHEN replay THEN 'REPLAY' ELSE 'ACCEPTED' END;
  INSERT INTO torchling_governance.appointment_audit(trace_id,request_id,actor,action,reason,digest,person_id,mandate,platform_user_id)
  VALUES(trace,rid,h.principal_id,CASE WHEN legacy THEN 'apply_legacy' ELSE act END,
     accepted,proposal_digest,h.person_id,h.mandate,h.user_id);
  -- A lock wait or trigger can cross the deadline. Roll back the entire
  -- decision, including its success audit, before recording the denial.
  IF act='approve' AND r.valid_until<=extract(epoch FROM clock_timestamp())
   THEN RAISE SQLSTATE 'P0403' USING MESSAGE='PROPOSAL_EXPIRED'; END IF;
 EXCEPTION WHEN SQLSTATE 'P0403' OR SQLSTATE 'P0404' OR SQLSTATE 'P0409' THEN
  why:=SQLERRM; accepted:=SQLSTATE;
  INSERT INTO torchling_governance.appointment_audit(trace_id,request_id,actor,action,reason,person_id,mandate,platform_user_id)
  VALUES(trace,rid,h.principal_id,act,why,h.person_id,h.mandate,h.user_id);
 END;
 IF why IS NOT NULL THEN RETURN jsonb_build_object('error',why,'status',right(accepted,3)::int); END IF;
 RETURN jsonb_build_object('digest',proposal_digest,'state',outcome,'replay',replay);
END
$$;

-- Employee evidence and holds require the selected native Space. The original
-- invoker function and its current_hold_authority trigger run as this narrow
-- owner only for a checked, non-global target.
CREATE OR REPLACE FUNCTION torchling_governance.gov_decisions(sid text,trace uuid)
RETURNS TABLE(phase text,reason text,revision bigint,epoch bigint,"recordedAt" timestamptz,"revocationTrace" uuid)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT a.phase,a.reason,a.revision,a.epoch,a.recorded_at,r.trace_id
 FROM torchling_governance.gov_actor(sid) h JOIN torchling_governance.bot_draft_jobs j ON j.space_id=h.scope_id
 JOIN torchling_governance.bot_draft_audit a ON a.trace_id=j.trace_id AND a.grant_id=j.grant_id
 JOIN torchling_governance.project_sources src ON src.project_id=j.project_id AND src.owner_id=h.principal_id
 LEFT JOIN torchling_governance.grant_revocations r ON r.grant_id=j.grant_id AND r.revocation_epoch=a.epoch
 WHERE j.trace_id=trace AND src.enabled AND src.state='active' AND src.version=src.highest_seen
 AND src.valid_until>clock_timestamp() ORDER BY a.recorded_at,a.phase
$$;

CREATE OR REPLACE FUNCTION torchling_governance.gov_hold(sid text,scope_arg text,target_arg text,expected bigint,
 freeze_arg boolean,reason_arg text,approval_arg uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE h record;
BEGIN
 SELECT * INTO h FROM torchling_governance.gov_actor(sid);
 IF h.principal_id IS NULL OR scope_arg NOT IN ('project','bot') OR scope_arg IS NULL THEN RAISE EXCEPTION 'HOLD_SCOPE_DENIED'; END IF;
 IF scope_arg='bot' THEN
  PERFORM FROM torchling_governance.gov_bots(sid,target_arg,false) b WHERE b.id=target_arg;
 ELSE
  PERFORM FROM torchling_governance.project_sources src JOIN torchling_governance.principals p ON p.principal_id=src.owner_id
    WHERE src.project_id=target_arg AND p.organization_id=h.domain_id AND p.kind='human' AND p.platform='rakazo'
     AND (p.principal_id=h.principal_id OR EXISTS (SELECT FROM torchling_governance.workspace_requests w
       WHERE w.kind='project' AND w.org=h.org_id AND w.result_id=h.scope_id AND w.state='approved' AND w.source=src.project_id)
       OR EXISTS (SELECT FROM torchling_governance.bot_draft_jobs j WHERE j.project_id=src.project_id AND j.space_id=h.scope_id))
    FOR SHARE OF src,p;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'HOLD_SCOPE_DENIED'; END IF;
 RETURN torchling_governance.set_execution_hold(h.principal_id,scope_arg,target_arg,expected,freeze_arg,reason_arg,approval_arg);
END
$$;
CREATE OR REPLACE FUNCTION torchling_governance.gov_hold_log(sid text,trace uuid,scope_arg text,target_arg text,why text,event uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE h record;
BEGIN
 SELECT * INTO h FROM torchling_governance.gov_actor(sid);
 IF NOT FOUND THEN RAISE EXCEPTION 'HOLD_SCOPE_DENIED'; END IF;
 IF why IS NULL OR why NOT IN ('APPLIED','HIGH_ASSURANCE_REQUIRED','HOLD_STATE_CONFLICT','HOLD_SCOPE_DENIED',
    'INDEPENDENT_THAW_APPROVAL_REQUIRED','INVALID_HOLD','UNEXPECTED_APPROVAL')
    OR (event IS NULL)<>(why<>'APPLIED') OR (event IS NOT NULL AND NOT EXISTS (
   SELECT FROM torchling_governance.hold_events e WHERE e.event_id=event AND e.actor_id=h.principal_id
     AND e.scope=scope_arg AND e.target=target_arg)) THEN RAISE EXCEPTION 'HOLD_SCOPE_DENIED'; END IF;
 INSERT INTO torchling_governance.hold_requests VALUES(trace,h.user_id,scope_arg,target_arg,why,event,clock_timestamp());
END
$$;

-- No employee session as a fallback for API keys. Recheck the actual platform
-- identity on every enqueue, dispatch, download, transcript and worker write.
-- Do not grant access to public_key_pem or to an arbitrary project oracle.
CREATE OR REPLACE FUNCTION torchling_governance.gov_draft(grant_arg uuid,bot_arg text,key_arg text,task_arg text,operation jsonb)
RETURNS TABLE(reason text,grant_id uuid,status text,project_id text,task_id text,policy_version text,valid_from timestamptz,
 expires_at timestamptz,operations jsonb,prohibitions jsonb,revision bigint,revocation_epoch bigint,actor_status text,kind text,
 organization_id text,principal_id uuid,owner_id uuid,platform text,platform_account_id text,bot_id text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE uid text:=nullif(current_setting('app.user_id',true),''); space text:=nullif(current_setting('app.space_id',true),'');
 g record; src record; domain text; until_at timestamptz; held text;
BEGIN
 IF current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off' OR uid IS NULL OR space IS NULL THEN RETURN; END IF;
 SELECT org.organization_id,k."expiresAt" INTO domain,until_at
 FROM public.api_keys k JOIN public."user" u ON u.id=k."referenceId"
 JOIN public.space_members sm ON sm."userId"=u.id JOIN public.spaces s ON s.id=sm."spaceId" AND s."organizationId"=sm."organizationId"
 JOIN torchling_governance.rakazo_organization_binding org ON org.platform_organization_id=s."organizationId"
 JOIN public.member m ON m."organizationId"=s."organizationId" AND m."userId"=u.id
 JOIN public.bots b ON b."spaceId"=s.id AND b."userId"=u.id
 WHERE k.id=key_arg AND u.id=uid AND b.id=bot_arg AND s.id=space AND org.organization_id='yansheng'
  AND m.role IN ('admin','owner','member') AND sm.role IN ('owner','member')
  AND k.enabled IS NOT FALSE AND u."deactivatedAt" IS NULL AND b."archivedAt" IS NULL
  AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL FOR SHARE OF k,u,sm,s,b,org,m;
 IF NOT FOUND THEN reason:='PLATFORM_ACCESS_INACTIVE'; RETURN NEXT; RETURN; END IF;
 IF until_at<=clock_timestamp() THEN reason:='PLATFORM_KEY_EXPIRED'; RETURN NEXT; RETURN; END IF;
 SELECT x.grant_id,x.status,x.project_id,x.task_id,x.policy_version,x.valid_from,x.expires_at,x.operations,
  x.prohibitions,x.revision,x.revocation_epoch,x.approved_by,x.source_epoch,x.roster_version,
  p.status AS actor_status,p.kind,p.organization_id,p.principal_id,p.owner_id,p.platform,p.platform_account_id,p.bot_id,o.status AS owner_status
  INTO g FROM torchling_governance.project_grants x JOIN torchling_governance.principals p ON p.principal_id=x.principal_id
  JOIN torchling_governance.principals o ON o.principal_id=p.owner_id AND o.organization_id=p.organization_id
  WHERE x.grant_id=grant_arg AND p.organization_id=domain AND p.platform='rakazo' AND o.platform='rakazo' AND o.kind='human'
   AND p.bot_id=bot_arg AND p.platform_account_id=key_arg AND o.platform_account_id=uid FOR SHARE OF x,p,o;
 IF NOT FOUND THEN RETURN; END IF;
 held:=torchling_governance.execution_hold(g.project_id,bot_arg);
 IF g.status='revoked' THEN reason:='GRANT_REVOKED';
 ELSIF held IS NOT NULL THEN reason:=held;
 ELSE
  -- Equivalent to project_guard, but deliberately exclude the signing key.
  SELECT s.enabled,s.version,s.highest_seen,s.state,s.valid_until,s.owner_id,s.authority_epoch INTO src
   FROM torchling_governance.project_sources s WHERE s.project_id=g.project_id FOR SHARE;
  IF NOT FOUND OR NOT src.enabled OR src.version<>src.highest_seen OR src.state='unknown' OR src.valid_until<=clock_timestamp()
   THEN reason:='PROJECT_AUTHORITY_UNAVAILABLE';
  ELSIF src.state='closed' THEN reason:='PROJECT_CLOSED';
  ELSIF src.owner_id IS DISTINCT FROM g.approved_by OR src.authority_epoch IS DISTINCT FROM g.source_epoch THEN reason:='PROJECT_REAPPROVAL_REQUIRED';
  ELSE
   PERFORM FROM torchling_governance.principals p WHERE p.principal_id=g.approved_by AND p.organization_id=domain
    AND p.kind='human' AND p.status='active' FOR SHARE;
   IF NOT FOUND THEN reason:='PROJECT_AUTHORITY_UNAVAILABLE';
   ELSIF g.kind='public_ai' AND NOT torchling_governance.position_guard(g.principal_id,g.roster_version,task_arg,operation)
    THEN reason:='PUBLIC_POSITION_SCOPE_DENIED';
   ELSIF g.owner_status<>'active' THEN reason:='OWNER_INACTIVE';
   ELSIF until_at<=clock_timestamp() THEN reason:='PLATFORM_KEY_EXPIRED';
   END IF;
  END IF;
 END IF;
 IF reason IS NOT NULL THEN revision:=g.revision; revocation_epoch:=g.revocation_epoch; RETURN NEXT; RETURN; END IF;
 RETURN QUERY SELECT NULL::text,g.grant_id,g.status,g.project_id,g.task_id,g.policy_version,g.valid_from,g.expires_at,g.operations,
 g.prohibitions,g.revision,g.revocation_epoch,g.actor_status,g.kind,g.organization_id,g.principal_id,g.owner_id,g.platform,g.platform_account_id,g.bot_id;
END
$$;

-- A chat invocation has no bearer key. Resolve its non-secret key ID only
-- from the live leased native task and the scheduler's immutable binding.
CREATE OR REPLACE FUNCTION torchling_governance.gov_task_grant(job text,task text,bot text,lease text,fence bigint)
RETURNS TABLE(grant_id uuid,project_id text,task_id text,platform_account_id text,revision bigint,epoch bigint)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT g.grant_id,g.project_id,g.task_id,p.platform_account_id,b.revision,b.epoch
 FROM public.runs r JOIN public.tasks t ON t.id=r."taskId" AND t."botId"=r."botId"
 JOIN public.threads h ON h.id=t."threadId" AND h.id=r."threadId" AND h."botId"=r."botId"
 JOIN public.bots x ON x.id=r."botId" AND x."userId"=r."userId" AND x."spaceId"=r."spaceId"
 JOIN public.spaces s ON s.id=x."spaceId" JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."userId"=r."userId" AND sm."organizationId"=s."organizationId"
 JOIN public.member m ON m."userId"=r."userId" AND m."organizationId"=s."organizationId"
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN torchling_governance.rakazo_organization_binding o ON o.platform_organization_id=s."organizationId"
 JOIN torchling_governance.chat_task_grants b ON b.native_task_id=t.id
 JOIN torchling_governance.project_grants g ON g.grant_id=b.grant_id
 JOIN torchling_governance.principals p ON p.principal_id=g.principal_id AND p.bot_id=x.id AND p.organization_id=o.organization_id
 JOIN torchling_governance.principals own ON own.principal_id=p.owner_id AND own.organization_id=o.organization_id
 WHERE r.id=job AND t.id=task AND x.id=bot AND r."leaseOwner"=lease AND r."leaseFence"=fence AND r."leaseExpiresAt">clock_timestamp()
  AND current_setting('app.rls_bypass',true)='off' AND r."spaceId"=nullif(current_setting('app.space_id',true),'')
  AND r."userId"=nullif(current_setting('app.user_id',true),'') AND t."spaceId"=s.id AND h."spaceId"=s.id AND t."userId"=u.id
  AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL AND m.role IN ('member','admin','owner') AND sm.role IN ('member','owner')
  AND own.platform='rakazo' AND own.kind='human' AND own.platform_account_id=u.id AND p.platform='rakazo'
 FOR SHARE OF b,g,p,own,o,r,t,h
$$;

-- Explicit owner-managed grants only. Missing, empty and deleted rows deny
-- every conversation, even for the designated verified mailbox.
-- The application cannot list, create, remove or edit these assignments.
CREATE TABLE IF NOT EXISTS torchling_governance.dm_review_scope (
 org text PRIMARY KEY REFERENCES torchling_governance.company_workspaces(org) ON DELETE CASCADE,
 reviewer text NOT NULL CHECK (reviewer <> ''),
 conversations uuid[] NOT NULL DEFAULT '{}'
);
REVOKE ALL ON torchling_governance.dm_review_scope FROM PUBLIC, rakazo_app;
GRANT SELECT(org,reviewer,conversations) ON torchling_governance.dm_review_scope TO torchling_workspace_reader;
-- A matching UUID is necessary. This check never replaces the caller's
-- session, verified mailbox, Bot, conversation, or file checks.
CREATE OR REPLACE FUNCTION torchling_governance.gov_review_scope(org_id text,uid text,conversation_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT current_setting('app.rls_bypass',true)='off'
   AND uid=nullif(current_setting('app.user_id',true),'')
   AND NOT row_security_active('torchling_governance.dm_review_scope'::regclass)
   AND EXISTS (
     SELECT FROM public.member m
     JOIN public.spaces s ON s."organizationId"=m."organizationId"
     JOIN torchling_governance.dm_review_scope r ON r.org=m."organizationId"
     WHERE m."organizationId"=org_id AND m."userId"=uid AND m.role IN ('owner','admin','member')
       AND s.id=nullif(current_setting('app.space_id',true),'')
       AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
       AND r.reviewer=uid AND conversation_id IS NOT NULL AND conversation_id=ANY(r.conversations)
   )
$$;

-- Row locks require one UPDATE column, even for FOR SHARE. No role membership
-- or table access is added to the application or to a service login.
GRANT SELECT(owner_id,verification_reference),UPDATE(status) ON torchling_governance.principals TO torchling_workspace_reader;
GRANT UPDATE(organization_id) ON torchling_governance.rakazo_organization_binding TO torchling_workspace_reader;
GRANT SELECT(id,"userId","expiresAt","activeOrganizationId"),UPDATE(id) ON public.session TO torchling_workspace_reader;
GRANT UPDATE(id) ON public."user",public.spaces TO torchling_workspace_reader;
GRANT UPDATE("userId") ON public.member,public.space_members TO torchling_workspace_reader;
GRANT SELECT(bot,org,space),UPDATE(bot) ON torchling_governance.public_bot_resource_spaces TO torchling_workspace_reader;
GRANT UPDATE(org) ON torchling_governance.company_workspaces TO torchling_workspace_reader;
GRANT SELECT(bot,request,recipients),UPDATE(bot) ON torchling_governance.representative_posts TO torchling_workspace_reader;
GRANT SELECT(id) ON torchling_governance.ai_organizations TO torchling_workspace_reader;
GRANT SELECT(audience) ON torchling_governance.workspace_requests TO torchling_workspace_reader;
GRANT SELECT(id,name,duties,status,definition,org,applicant,created_at) ON torchling_governance.bot_role_proposals TO torchling_workspace_reader;
GRANT SELECT(bot,space_id,owner_id,roles,revision) ON torchling_governance.private_bot_positions TO torchling_workspace_reader;
GRANT EXECUTE ON FUNCTION torchling_governance.visible_workspaces(text,text) TO torchling_workspace_reader;
GRANT SELECT(name),UPDATE(id) ON public.bots TO torchling_workspace_reader;
GRANT SELECT(id,"botId","spaceId","userId"),UPDATE(id) ON public.threads TO torchling_workspace_reader;
GRANT SELECT(id,"referenceId",enabled,"expiresAt"),UPDATE(id) ON public.api_keys TO torchling_workspace_reader;
GRANT SELECT(id,"botId","userId","spaceId","threadId","taskId","leaseOwner","leaseFence","leaseExpiresAt"),UPDATE(id)
 ON public.runs TO torchling_workspace_reader;
GRANT SELECT(id,"botId","userId","spaceId","threadId"),UPDATE(id) ON public.tasks TO torchling_workspace_reader;
GRANT SELECT ON torchling_governance.public_bot_catalog,torchling_governance.position_versions TO torchling_workspace_reader;
GRANT SELECT(principal_id,person_id),UPDATE(principal_id) ON torchling_governance.appointment_people TO torchling_workspace_reader;
GRANT SELECT,INSERT,UPDATE(state) ON torchling_governance.appointments TO torchling_workspace_reader;
GRANT SELECT,INSERT,UPDATE(version,position_id,request_id) ON torchling_governance.public_roster TO torchling_workspace_reader;
GRANT SELECT(action,trace_id,mandate,recorded_at,request_id,reason),
 INSERT(trace_id,request_id,actor,action,reason,digest,person_id,mandate,platform_user_id)
 ON torchling_governance.appointment_audit TO torchling_workspace_reader;
GRANT SELECT(human_id,role,project_id),UPDATE(human_id) ON torchling_governance.hold_authorities TO torchling_workspace_reader;
GRANT SELECT,INSERT(scope,target,version,frozen,reason,actor_id,approval_id) ON torchling_governance.hold_events TO torchling_workspace_reader;
GRANT INSERT ON torchling_governance.hold_requests TO torchling_workspace_reader;
GRANT SELECT(trace_id,grant_id,project_id,space_id) ON torchling_governance.bot_draft_jobs TO torchling_workspace_reader;
GRANT SELECT(trace_id,grant_id,phase,reason,revision,epoch,recorded_at) ON torchling_governance.bot_draft_audit TO torchling_workspace_reader;
GRANT SELECT(grant_id,trace_id,revocation_epoch) ON torchling_governance.grant_revocations TO torchling_workspace_reader;
GRANT SELECT(native_task_id,grant_id,revision,epoch),UPDATE(native_task_id) ON torchling_governance.chat_task_grants TO torchling_workspace_reader;
GRANT SELECT(grant_id,principal_id,project_id,task_id,status,policy_version,valid_from,expires_at,operations,prohibitions,
 revision,revocation_epoch,approved_by,source_epoch,roster_version),UPDATE(grant_id) ON torchling_governance.project_grants TO torchling_workspace_reader;
GRANT EXECUTE ON FUNCTION torchling_governance.set_execution_hold(uuid,text,text,bigint,boolean,text,uuid),
 torchling_governance.execution_hold(text,text),torchling_governance.position_guard(uuid,integer,text,jsonb) TO torchling_workspace_reader;

-- Keep the allow-list explicit. Never adopt similarly named functions from
-- a restore, allow grant options, or expose internal actor rows to the app.
CREATE OR REPLACE FUNCTION torchling_governance.check_governance_access()
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE reader oid:='torchling_workspace_reader'::regrole; app oid:='rakazo_app'::regrole; f regprocedure; n record; rel regclass;
BEGIN
 FOREACH f IN ARRAY ARRAY[
   'torchling_governance.gov_review_scope(text,text,uuid)'::regprocedure,
   'torchling_governance.gov_employee(text)'::regprocedure,
   'torchling_governance.gov_actor(text)'::regprocedure,
   'torchling_governance.gov_bots(text,text,boolean)'::regprocedure,
   'torchling_governance.gov_identity(text)'::regprocedure,
   'torchling_governance.gov_proposals(text)'::regprocedure,
   'torchling_governance.gov_private_roles(text,text)'::regprocedure,
   'torchling_governance.gov_positions(text,uuid)'::regprocedure,
   'torchling_governance.gov_subjects(text)'::regprocedure,
   'torchling_governance.gov_requests(text,text,uuid,uuid)'::regprocedure,
   'torchling_governance.gov_transition(text,jsonb,text,uuid)'::regprocedure,
   'torchling_governance.gov_decisions(text,uuid)'::regprocedure,
   'torchling_governance.gov_hold(text,text,text,bigint,boolean,text,uuid)'::regprocedure,
   'torchling_governance.gov_hold_log(text,uuid,text,text,text,uuid)'::regprocedure,
   'torchling_governance.gov_draft(uuid,text,text,text,jsonb)'::regprocedure,
   'torchling_governance.gov_task_grant(text,text,text,text,bigint)'::regprocedure
 ] LOOP
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=f AND p.proowner=reader AND p.prosecdef
   AND p.prokind='f' AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp']
   AND has_function_privilege(app,p.oid,'EXECUTE')=(p.proname NOT IN ('gov_actor','gov_bots'))
   AND NOT EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE a.grantee<>reader AND (a.grantee<>app OR a.is_grantable OR p.proname IN ('gov_actor','gov_bots'))))
  THEN RAISE EXCEPTION 'Unsafe governance function %',f; END IF;
 END LOOP;
 IF has_any_column_privilege(app,'torchling_governance.dm_review_scope','SELECT,INSERT,UPDATE,REFERENCES')
    OR has_table_privilege(app,'torchling_governance.dm_review_scope','DELETE,TRUNCATE,TRIGGER')
    OR EXISTS (SELECT FROM pg_class WHERE oid='torchling_governance.dm_review_scope'::regclass AND relrowsecurity)
 THEN RAISE EXCEPTION 'Unsafe review scope privileges'; END IF;
 IF NOT has_function_privilege(reader,'torchling_governance.set_execution_hold(uuid,text,text,bigint,boolean,text,uuid)','EXECUTE')
  OR NOT has_function_privilege(reader,'torchling_governance.execution_hold(text,text)','EXECUTE')
  OR NOT has_function_privilege(reader,'torchling_governance.position_guard(uuid,integer,text,jsonb)','EXECUTE')
  OR NOT has_function_privilege(reader,'torchling_governance.visible_workspaces(text,text)','EXECUTE')
  OR NOT has_table_privilege(reader,'torchling_governance.appointments','INSERT')
  OR NOT has_table_privilege(reader,'torchling_governance.public_roster','INSERT')
  OR NOT has_table_privilege(reader,'torchling_governance.hold_requests','INSERT')
  OR NOT has_table_privilege(reader,'torchling_governance.public_bot_catalog','SELECT')
  OR NOT has_table_privilege(reader,'torchling_governance.position_versions','SELECT')
  OR NOT has_table_privilege(reader,'torchling_governance.hold_events','SELECT')
  OR EXISTS(SELECT FROM unnest(ARRAY['trace_id','request_id','actor','action','reason','digest','person_id','mandate','platform_user_id']) col
   WHERE NOT has_column_privilege(reader,'torchling_governance.appointment_audit',col,'INSERT'))
  OR EXISTS(SELECT FROM unnest(ARRAY['scope','target','version','frozen','reason','actor_id','approval_id']) col
   WHERE NOT has_column_privilege(reader,'torchling_governance.hold_events',col,'INSERT'))
  OR has_schema_privilege(reader,'public','CREATE')
  OR EXISTS(SELECT FROM pg_proc p WHERE p.oid IN (
   'torchling_governance.position_guard(uuid,integer,text,jsonb)'::regprocedure,
   'torchling_governance.execution_hold(text,text)'::regprocedure,
   'torchling_governance.set_execution_hold(uuid,text,text,bigint,boolean,text,uuid)'::regprocedure,
   'torchling_governance.current_hold_authority()'::regprocedure,
   'torchling_governance.require_public_roster()'::regprocedure)
    AND (p.prosecdef OR pg_has_role(app,p.proowner,'MEMBER')))
 THEN RAISE EXCEPTION 'Unsafe governance prerequisites'; END IF;
 -- Check the actual invoker dependencies and locks too, not just ownership
 -- of the wrappers. A drifted restore must not look ready.
 FOR n IN SELECT * FROM (VALUES
  ('public.session','id,userId,expiresAt,activeOrganizationId','id'),
  ('public.member','organizationId,userId,role','userId'),
  ('public.space_members','organizationId,userId,spaceId,role','userId'),
  ('public.user','id,deactivatedAt','id'),
  ('public.spaces','id,organizationId,pausedAt,deletingAt','id'),
  ('public.bots','id,spaceId,userId,archivedAt,name','id'),
  ('public.threads','id,spaceId,userId,botId','id'),
  ('public.api_keys','id,referenceId,enabled,expiresAt','id'),
  ('public.tasks','id,botId,userId,spaceId,threadId','id'),
  ('public.runs','id,botId,userId,spaceId,threadId,taskId,leaseOwner,leaseFence,leaseExpiresAt','id'),
  ('torchling_governance.company_workspaces','org,shared','org'),
  ('torchling_governance.dm_review_scope','org,reviewer,conversations',''),
  ('torchling_governance.public_bot_resource_spaces','org,bot,space','bot'),
  ('torchling_governance.representative_posts','bot,request,recipients','bot'),
  ('torchling_governance.workspace_requests','id,org,applicant,audience,kind,source,snapshot,authority_epoch,state,result_id',''),
  ('torchling_governance.ai_organizations','id,owner_id,space_id,org',''),
  ('torchling_governance.personal_workspaces','space,org,uid',''),
  ('torchling_governance.bot_role_proposals','id,name,duties,status,definition,org,applicant,created_at',''),
  ('torchling_governance.private_bot_positions','bot,space_id,owner_id,roles,revision',''),
  ('torchling_governance.appointment_people','principal_id,person_id','principal_id'),
  ('torchling_governance.appointment_audit','action,trace_id,mandate,recorded_at,request_id,reason',''),
  ('torchling_governance.public_roster','principal_id,position_id,version,request_id','version,position_id,request_id'),
  ('torchling_governance.appointments','id,space_id,state','state'),
  ('torchling_governance.hold_authorities','human_id,role,project_id','human_id'),
  ('torchling_governance.bot_draft_jobs','trace_id,grant_id,project_id,space_id',''),
  ('torchling_governance.bot_draft_audit','trace_id,grant_id,phase,reason,revision,epoch,recorded_at',''),
  ('torchling_governance.grant_revocations','grant_id,trace_id,revocation_epoch',''),
  ('torchling_governance.chat_task_grants','native_task_id,grant_id,revision,epoch','native_task_id'),
  ('torchling_governance.project_grants','grant_id,principal_id,project_id,task_id,status,policy_version,valid_from,expires_at,operations,prohibitions,revision,revocation_epoch,approved_by,source_epoch,roster_version','grant_id')
 ) AS needs(tbl,cols,writes) LOOP
  rel:=n.tbl::regclass;
  IF EXISTS (SELECT FROM unnest(string_to_array(n.cols,',')) col WHERE NOT has_column_privilege(reader,rel,col,'SELECT'))
    OR EXISTS (SELECT FROM unnest(string_to_array(n.writes,',')) col WHERE NOT has_column_privilege(reader,rel,col,'UPDATE'))
  THEN RAISE EXCEPTION 'Missing governance reader or lock column on %',rel; END IF;
 END LOOP;
 FOR n IN SELECT * FROM (VALUES
   ('appointments','preserve_appointment'),('principals','protect_principal'),('principals','require_public_roster'),
   ('hold_events','current_hold_authority'),('appointment_audit','immutable_appointment_audit')
 ) AS critical(tbl,trig) LOOP
   IF NOT EXISTS (SELECT FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid WHERE
     t.tgrelid=format('torchling_governance.%I',n.tbl)::regclass AND t.tgname=n.trig AND t.tgenabled IN ('O','A')
     AND NOT p.prosecdef AND NOT pg_has_role(app,p.proowner,'MEMBER'))
    THEN RAISE EXCEPTION 'Missing or unsafe governance trigger %',n.trig; END IF;
 END LOOP;
 FOR n IN SELECT * FROM (VALUES
   ('project_sources','project_id,owner_id,enabled,version,highest_seen,state,valid_until,authority_epoch','project_id'),
   ('principals','principal_id,organization_id,kind,platform,status,platform_account_id,bot_id,owner_id,verification_reference','principal_id,status'),
   ('rakazo_organization_binding','organization_id,platform_organization_id','organization_id')
 ) AS needs(tbl,cols,writes) LOOP
   rel:=format('torchling_governance.%I',n.tbl)::regclass;
   IF has_table_privilege(reader,rel,'SELECT,UPDATE,DELETE,TRUNCATE,TRIGGER')
      OR has_any_column_privilege(reader,rel,'INSERT,REFERENCES')
      OR EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid=rel AND a.attnum>0 AND NOT a.attisdropped
        AND (has_column_privilege(reader,rel,a.attnum,'SELECT') IS DISTINCT FROM
               (a.attname=ANY(string_to_array(n.cols,',')))
          OR has_column_privilege(reader,rel,a.attnum,'UPDATE') IS DISTINCT FROM
               (a.attname=ANY(string_to_array(n.writes,',')))))
   THEN RAISE EXCEPTION 'Unexpected workspace reader grants on %',rel; END IF;
 END LOOP;
END
$$;
REVOKE EXECUTE ON FUNCTION torchling_governance.check_governance_access() FROM PUBLIC;
DO $owner$
DECLARE f regprocedure;
BEGIN
 GRANT CREATE ON SCHEMA torchling_governance TO torchling_workspace_reader;
 FOREACH f IN ARRAY ARRAY[
   'torchling_governance.gov_review_scope(text,text,uuid)'::regprocedure,
   'torchling_governance.gov_employee(text)'::regprocedure,
   'torchling_governance.gov_actor(text)'::regprocedure,
   'torchling_governance.gov_bots(text,text,boolean)'::regprocedure,
   'torchling_governance.gov_identity(text)'::regprocedure,
   'torchling_governance.gov_proposals(text)'::regprocedure,
   'torchling_governance.gov_private_roles(text,text)'::regprocedure,
   'torchling_governance.gov_positions(text,uuid)'::regprocedure,
   'torchling_governance.gov_subjects(text)'::regprocedure,
   'torchling_governance.gov_requests(text,text,uuid,uuid)'::regprocedure,
   'torchling_governance.gov_transition(text,jsonb,text,uuid)'::regprocedure,
   'torchling_governance.gov_decisions(text,uuid)'::regprocedure,
   'torchling_governance.gov_hold(text,text,text,bigint,boolean,text,uuid)'::regprocedure,
   'torchling_governance.gov_hold_log(text,uuid,text,text,text,uuid)'::regprocedure,
   'torchling_governance.gov_draft(uuid,text,text,text,jsonb)'::regprocedure,
   'torchling_governance.gov_task_grant(text,text,text,text,bigint)'::regprocedure
 ] LOOP
   EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC',f);
   EXECUTE format('ALTER FUNCTION %s OWNER TO torchling_workspace_reader',f);
   IF f NOT IN ('torchling_governance.gov_actor(text)'::regprocedure,'torchling_governance.gov_bots(text,text,boolean)'::regprocedure) THEN
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO rakazo_app',f);
   END IF;
 END LOOP;
 REVOKE CREATE ON SCHEMA torchling_governance FROM torchling_workspace_reader;
END
$owner$;

-- Same check as company-workspaces.sql, so the increment can upgrade an
-- installed R1 without rerunning its unrelated migrations or backfills.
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
        WHERE acl.grantee<>reader AND (acl.grantee<>to_regrole('rakazo_app') OR acl.is_grantable)))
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
