-- Install as the deployment owner after the Wave 1 ACLs. The runtime never
-- receives a direct grant on active, publisher or the grant decisions.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE TABLE IF NOT EXISTS torchling_governance.bot_spec_state_audit(
 event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org text NOT NULL, publisher text NOT NULL,
 spec uuid NOT NULL, version integer NOT NULL, active boolean NOT NULL,
 actor text NOT NULL, changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON torchling_governance.bot_spec_state_audit FROM PUBLIC,rakazo_app;
CREATE OR REPLACE FUNCTION torchling_governance.spec_catalog(orgid text, caller text, viewer text, runspace text)
RETURNS TABLE(id uuid,title text,version integer,publisher text,source_name text,owner_id text,space_id text) LANGUAGE sql STABLE AS $$
 SELECT spec.id,spec.title,spec.version,p.id,p.name,b."userId",src.id
 FROM public.bots b JOIN public.spaces src ON src.id=b."spaceId" AND src."organizationId"=orgid
 JOIN public.member m ON m."organizationId"=orgid AND m."userId"=b."userId" AND m.role IN ('owner','admin','member')
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN public.member vm ON vm."organizationId"=orgid AND vm."userId"=viewer AND vm.role IN ('owner','admin','member')
 JOIN public."user" vu ON vu.id=viewer AND vu."deactivatedAt" IS NULL
 LEFT JOIN torchling_governance.public_bot_catalog caller_pub ON caller_pub.org=orgid AND caller_pub.bot=b.id AND caller_pub.space=src.id
 JOIN torchling_governance.visible_workspaces(orgid,viewer) v ON v.id=coalesce(caller_pub.catalog,src.id)
 JOIN torchling_governance.visible_workspaces(orgid,b."userId") ov ON ov.id=v.id
 JOIN torchling_governance.company_workspaces cw ON cw.org=orgid
 JOIN torchling_governance.public_bot_catalog pub ON pub.org=cw.org
 JOIN public.spaces dest ON dest.id=pub.space AND dest."organizationId"=orgid
 JOIN public.bots p ON p.id=pub.bot AND p."spaceId"=dest.id JOIN torchling_governance.bot_specs spec ON spec.publisher=p.id
 LEFT JOIN torchling_governance.representative_posts pp ON pp.bot=p.id
 LEFT JOIN torchling_governance.representative_posts cp ON cp.bot=b.id
 WHERE b.id=caller AND src.id=runspace AND b.id<>p.id AND spec.active
 AND b."archivedAt" IS NULL AND p."archivedAt" IS NULL AND src."pausedAt" IS NULL AND dest."pausedAt" IS NULL
 AND src."deletingAt" IS NULL AND dest."deletingAt" IS NULL
 AND (cp.recipients IS NULL OR viewer=b."userId" OR viewer=ANY(cp.recipients))
 AND (pp.recipients IS NULL OR ((viewer=p."userId" OR viewer=ANY(pp.recipients)) AND (b."userId"=p."userId" OR b."userId"=ANY(pp.recipients))))
 UNION ALL
 SELECT spec.id,spec.title,spec.version,p.id,p.name,b."userId",src.id
 FROM public.bots b JOIN public.spaces src ON src.id=b."spaceId" AND src."organizationId"=orgid
 JOIN public.bots p ON p."spaceId"=src.id AND p."parentBotId" IS NULL AND p."spawnKey" IS NULL
 JOIN torchling_governance.bot_specs spec ON spec.publisher=p.id AND spec.active
 JOIN torchling_governance.visible_workspaces(orgid,viewer) v ON v.id=src.id AND v.kind='project'
 JOIN torchling_governance.visible_workspaces(orgid,b."userId") own ON own.id=src.id AND own.kind='project'
 WHERE b.id=caller AND src.id=runspace AND b.id<>p.id AND b."archivedAt" IS NULL AND p."archivedAt" IS NULL
 AND torchling_governance.bot_access_workspace(orgid,viewer,p.id,src.id)=src.id
 AND torchling_governance.bot_access_workspace(orgid,b."userId",p.id,src.id)=src.id
 AND torchling_governance.bot_access_workspace(orgid,viewer,b.id,src.id)=src.id
 AND NOT EXISTS(SELECT FROM torchling_governance.principals f WHERE f.platform='rakazo' AND f.bot_id=p.id AND f.status<>'active')
$$;
CREATE OR REPLACE FUNCTION torchling_governance.spec_control(
 company text,sid text,pub text,op text,p jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $control$
DECLARE
 actor text:=nullif(current_setting('app.user_id',true),'');
 resource text:=nullif(current_setting('app.space_id',true),'');
 is_project boolean:=false; manager boolean; caller text:=p->>'consumer'; home text; result jsonb;
 key_id uuid:=(p->>'id')::uuid;
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
    OR public.app_rls_bypass() OR actor IS NULL OR resource IS NULL THEN RETURN NULL; END IF;
 PERFORM FROM public.session ss
 JOIN public."user" u ON u.id=ss."userId" AND u."deactivatedAt" IS NULL
 JOIN public.member m ON m."userId"=actor AND m."organizationId"=company AND m.role IN ('owner','admin','member')
 JOIN public.spaces s ON s.id=resource AND s."organizationId"=company
 JOIN public.bots b ON b."spaceId"=resource AND b.id=pub AND b."archivedAt" IS NULL
 WHERE ss.id=sid AND ss."userId"=actor AND ss."expiresAt">clock_timestamp()
   AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=company)
   AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL FOR SHARE OF ss,u,m,s,b;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT m.role IN ('owner','admin') OR w.applicant=actor INTO manager
 FROM torchling_governance.public_bot_catalog c
 JOIN public.member m ON m."organizationId"=c.org AND m."userId"=actor
 LEFT JOIN torchling_governance.representative_posts rep ON rep.bot=c.bot
 LEFT JOIN torchling_governance.workspace_requests w ON w.id=rep.request AND w.org=c.org
   AND w.result_id=c.bot AND w.state='approved' AND w.kind='bot'
 WHERE c.org=company AND c.bot=pub AND c.space=resource
   AND (rep.recipients IS NULL OR actor=ANY(rep.recipients) OR w.applicant=actor);
 IF NOT FOUND THEN
   SELECT m.role IN ('owner','admin') OR (v.manager AND b."userId"=actor) INTO manager
   FROM torchling_governance.visible_workspaces(company,actor) v
   JOIN public.member m ON m."organizationId"=company AND m."userId"=actor
   JOIN public.bots b ON b."spaceId"=v.id AND b.id=pub AND b."parentBotId" IS NULL AND b."spawnKey" IS NULL
   JOIN public.space_members sm ON sm."spaceId"=v.id AND sm."userId"=actor AND sm."organizationId"=company
   JOIN torchling_governance.workspace_requests wr ON wr.org=company AND wr.result_id=v.id AND wr.kind='project' AND wr.state='approved'
   WHERE v.id=resource AND v.kind='project' AND (wr.applicant=actor OR actor=ANY(wr.audience))
    AND torchling_governance.bot_access_workspace(company,actor,pub,resource)=resource
    AND NOT EXISTS(SELECT FROM torchling_governance.public_bot_catalog c WHERE c.bot=pub)
   FOR SHARE OF wr,sm;
   IF NOT FOUND THEN RETURN NULL; END IF;
   is_project:=true;
 END IF;
 IF EXISTS(SELECT FROM torchling_governance.principals f WHERE f.platform='rakazo' AND f.bot_id=pub AND f.status<>'active') THEN RETURN NULL; END IF;
 IF op='permission' THEN RETURN jsonb_build_object('manager',manager IS TRUE,'project',is_project); END IF;
 IF op='list' THEN
   SELECT jsonb_build_object(
    'consumers',coalesce((SELECT jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) ORDER BY b.name,b.id)
     FROM public.bots b JOIN torchling_governance.visible_workspaces(company,actor) v ON v.id=b."spaceId"
     JOIN public.spaces s ON s.id=v.id AND s."organizationId"=company
     WHERE b."userId"=actor AND b."archivedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
       AND b.id<>pub AND v.kind IN ('private','ai-organization','project')),'[]'::jsonb),
    'grants',coalesce((SELECT jsonb_agg(jsonb_build_object('id',g.id,'spec',g.spec,'consumer',g.consumer,
       'name',b.name,'owner',u.name,'reason',g.reason,'state',g.state) ORDER BY b.name,g.id)
      FROM torchling_governance.bot_spec_grants g JOIN torchling_governance.bot_specs s ON s.id=g.spec
      JOIN public.bots b ON b.id=g.consumer AND b."userId"=g.owner_id AND b."spaceId"=g.space_id
      JOIN public."user" u ON u.id=g.owner_id
      WHERE s.publisher=pub AND s.active AND (manager OR g.owner_id=actor)),'[]'::jsonb)
   ) INTO result;
 ELSIF op IN ('request','credential') THEN
   SELECT b."spaceId" INTO home FROM public.bots b
    WHERE b.id=caller AND b."userId"=actor AND b."archivedAt" IS NULL FOR SHARE;
   IF home IS NULL OR NOT EXISTS(SELECT FROM torchling_governance.spec_catalog(company,caller,actor,home) c
       WHERE c.id=key_id AND c.publisher=pub) THEN RETURN NULL; END IF;
   PERFORM FROM torchling_governance.bot_specs WHERE id=key_id AND publisher=pub AND active FOR SHARE;
   IF NOT FOUND THEN RETURN NULL; END IF;
   IF op='request' THEN
     RETURN torchling_governance.call_spec(company,caller,actor,home,'request',key_id,p->>'reason');
   ELSIF p->>'digest' ~ '^[a-f0-9]{64}$' THEN
     INSERT INTO torchling_governance.bot_spec_grants AS g(spec,consumer,owner_id,space_id,reason,state,key_hash)
     VALUES(key_id,caller,actor,home,'','registered',p->>'digest')
     ON CONFLICT(spec,consumer) DO UPDATE SET key_hash=excluded.key_hash
     WHERE g.owner_id=excluded.owner_id AND g.space_id=excluded.space_id
     RETURNING jsonb_build_object('id',g.id) INTO result;
   END IF;
 ELSIF manager AND op IN ('withdraw','reactivate') THEN
   -- An activation advances the revision to reject stale pre-withdraw commands.
   UPDATE torchling_governance.bot_specs SET active=(op='reactivate'),
     version=version+CASE WHEN op='reactivate' THEN 1 ELSE 0 END
    WHERE publisher=pub AND id=key_id AND version=(p->>'version')::integer AND active=(op='withdraw')
    RETURNING jsonb_build_object('id',id,'version',version,'active',active) INTO result;
   IF result IS NOT NULL THEN
     INSERT INTO torchling_governance.bot_spec_state_audit(org,publisher,spec,version,active,actor)
       VALUES(company,pub,key_id,(result->>'version')::integer,op='reactivate',actor);
     -- Never revive old credentials or requests, even for legacy inactive rows.
     UPDATE torchling_governance.bot_spec_grants SET state='revoked',key_hash=NULL,decided_at=now(),decided_by=actor
     WHERE spec=key_id AND (key_hash IS NOT NULL OR state IN ('pending','approved','registered'));
   END IF;
 ELSIF manager AND op='decide' AND p->>'state' IN ('approved','denied','revoked') THEN
   UPDATE torchling_governance.bot_spec_grants g SET state=p->>'state',decided_by=actor,decided_at=now(),
    key_hash=CASE WHEN p->>'state'='approved' THEN g.key_hash ELSE NULL END
   FROM torchling_governance.bot_specs s
   WHERE s.publisher=pub AND s.active AND s.id=g.spec AND g.id=(p->>'grant')::uuid
    AND g.state=CASE WHEN p->>'state'='revoked' THEN 'approved' ELSE 'pending' END
    AND (p->>'state'<>'approved' OR EXISTS(SELECT FROM torchling_governance.spec_catalog(company,g.consumer,g.owner_id,g.space_id) c WHERE c.id=g.spec))
   RETURNING jsonb_build_object('id',g.id,'state',g.state) INTO result;
 END IF;
 RETURN result;
END
$control$;
REVOKE ALL ON FUNCTION torchling_governance.spec_control(text,text,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.spec_control(text,text,text,text,jsonb) TO rakazo_app;
-- Keep row locks inside a narrow definer. SELECT ... FOR SHARE/UPDATE
-- requires UPDATE privilege which the application must never hold here.
CREATE OR REPLACE FUNCTION torchling_governance.spec_interface_call(
 company text, target_id uuid, token_digest text, op text, purpose text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $interface$
DECLARE caller record;
BEGIN
 IF session_user<>'rakazo_app' OR op IS NULL OR op NOT IN ('read','request')
   OR token_digest IS NULL OR token_digest !~ '^[a-f0-9]{64}$' THEN RETURN NULL; END IF;
 PERFORM FROM torchling_governance.bot_specs s
   JOIN public.bots p ON p.id=s.publisher AND p."archivedAt" IS NULL
   JOIN public.spaces sp ON sp.id=p."spaceId" AND sp."organizationId"=company
   WHERE s.id=target_id AND s.active AND sp."deletingAt" IS NULL AND sp."pausedAt" IS NULL FOR SHARE OF s;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT consumer,owner_id,space_id INTO caller FROM torchling_governance.bot_spec_grants
   WHERE spec=target_id AND key_hash=token_digest FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN torchling_governance.call_spec(company,caller.consumer,caller.owner_id,caller.space_id,op,target_id,purpose);
END
$interface$;
REVOKE ALL ON FUNCTION torchling_governance.spec_interface_call(text,uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.spec_interface_call(text,uuid,text,text,text) TO rakazo_app;
DO $check$
BEGIN
 IF has_column_privilege('rakazo_app','torchling_governance.bot_specs','active','UPDATE')
   OR has_column_privilege('rakazo_app','torchling_governance.bot_specs','publisher','UPDATE')
   OR has_any_column_privilege('rakazo_app','torchling_governance.bot_spec_grants','INSERT,UPDATE')
 THEN RAISE EXCEPTION 'unsafe spec privileges'; END IF;
END $check$;
-- Preserve the original proposal guard and public audience rules. Project publishers must be in the active project.
CREATE OR REPLACE FUNCTION torchling_governance.pi_publish_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $guard$
DECLARE actor_uid text:=nullif(current_setting('app.user_id',true),'');
 sid text:=nullif(current_setting('app.space_id',true),'');
 company text; org_manager boolean;
BEGIN
 IF current_user<>'rakazo_app' THEN RETURN NEW; END IF;
 IF session_user='rakazo_app' AND current_setting('app.rls_bypass',true)='off' THEN
   SELECT s."organizationId",m.role IN ('owner','admin') INTO company,org_manager
   FROM public.spaces s JOIN public.member m ON m."organizationId"=s."organizationId"
   JOIN public."user" u ON u.id=m."userId"
   WHERE s.id=sid AND m."userId"=actor_uid AND m.role IN ('owner','admin','member')
    AND u."deactivatedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL FOR SHARE OF s,u,m;
 END IF;
 IF company IS NULL THEN RAISE EXCEPTION 'active tenant required' USING ERRCODE='42501'; END IF;
 IF TG_TABLE_NAME='workspace_requests' THEN
   IF NEW.org=company AND NEW.applicant=actor_uid AND NEW.state='pending' AND NEW.authority_epoch IS NULL
     AND NEW.result_id IS NULL AND NEW.decided_by IS NULL AND NEW.decided_at IS NULL
     AND EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=sid AND sm."userId"=actor_uid
        AND sm."organizationId"=company AND sm.role IN ('owner','member') FOR SHARE) THEN
    IF NEW.kind='bot' AND cardinality(NEW.audience)=0 AND NEW.snapshot->'representative'='true'::jsonb
     AND EXISTS(SELECT FROM torchling_governance.personal_workspaces h
       JOIN public.bots b ON b."userId"=h.uid AND b."spaceId"=h.space
       WHERE h.org=company AND h.uid=actor_uid AND h.space=sid AND b.id=NEW.source
         AND b."archivedAt" IS NULL AND b.name=NEW.snapshot->>'name' FOR SHARE OF b,h)
    THEN RETURN NEW; END IF;
    IF NEW.kind='project' AND NEW.snapshot->>'origin'='proposal' AND length(btrim(NEW.snapshot->>'name'))>0
     AND NEW.source='proposal:['||to_json(actor_uid)::text||','||to_json(lower(NEW.snapshot->>'name'))::text||']'
     AND cardinality(NEW.audience)<=100 AND NOT EXISTS(
       SELECT FROM unnest(NEW.audience) x WHERE x=actor_uid OR NOT EXISTS(
        SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
         WHERE m."organizationId"=company AND u.id=x AND m.role IN ('member','owner','admin') FOR SHARE OF m,u))
    THEN RETURN NEW; END IF;
   END IF;
 ELSIF TG_TABLE_NAME='bot_specs' THEN
   IF NEW.active AND length(btrim(NEW.title)) BETWEEN 1 AND 120 AND NEW.payload<>'{}'::jsonb
    AND ((TG_OP='INSERT' AND NEW.version=1) OR (TG_OP='UPDATE' AND OLD.active AND NEW.id=OLD.id
          AND NEW.publisher=OLD.publisher AND NEW.version=OLD.version+1))
    AND (EXISTS (SELECT FROM torchling_governance.public_bot_catalog c
      JOIN public.bots b ON b."spaceId"=c.space AND b.id=c.bot AND b."archivedAt" IS NULL
      LEFT JOIN torchling_governance.representative_posts p ON p.bot=c.bot
      LEFT JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=c.org
      AND w.result_id=c.bot AND w.state='approved' AND w.kind='bot'
      WHERE c.bot=NEW.publisher AND c.space=sid AND c.org=company
       AND (p.recipients IS NULL OR actor_uid=ANY(p.recipients) OR w.applicant=actor_uid)
       AND (org_manager OR w.applicant=actor_uid) FOR SHARE OF b)
     OR EXISTS(SELECT FROM public.bots b
      JOIN public.space_members sm ON sm."spaceId"=sid AND sm."organizationId"=company AND sm."userId"=actor_uid
      JOIN torchling_governance.visible_workspaces(company,actor_uid) proj ON proj.id=sid AND proj.kind='project'
      WHERE b.id=NEW.publisher AND b."spaceId"=sid AND b."archivedAt" IS NULL AND b."parentBotId" IS NULL AND b."spawnKey" IS NULL
       AND (org_manager OR (proj.manager AND b."userId"=actor_uid))
       AND torchling_governance.bot_access_workspace(company,actor_uid,b.id,sid)=sid
       AND NOT EXISTS(SELECT FROM torchling_governance.public_bot_catalog c WHERE c.bot=b.id)
      FOR SHARE OF b,sm))
   THEN RETURN NEW; END IF;
 END IF;
 RAISE EXCEPTION 'publication outside authorized scope' USING ERRCODE='42501';
END
$guard$;
REVOKE EXECUTE ON FUNCTION torchling_governance.pi_publish_guard() FROM PUBLIC,rakazo_app;

COMMIT;
