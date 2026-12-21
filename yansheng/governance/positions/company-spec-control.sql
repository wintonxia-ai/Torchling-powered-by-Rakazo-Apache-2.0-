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
CREATE OR REPLACE FUNCTION torchling_governance.spec_control(
 company text,sid text,pub text,op text,p jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $control$
DECLARE
 actor text:=nullif(current_setting('app.user_id',true),'');
 resource text:=nullif(current_setting('app.space_id',true),'');
 manager boolean; caller text:=p->>'consumer'; home text; result jsonb;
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
 IF NOT FOUND THEN RETURN NULL; END IF;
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
   JOIN torchling_governance.public_bot_catalog p ON p.bot=s.publisher AND p.org=company
   WHERE s.id=target_id AND s.active FOR SHARE OF s;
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
COMMIT;
