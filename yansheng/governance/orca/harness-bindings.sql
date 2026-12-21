-- W4-C. Apply after the local Orca runtime and workbench. Keep T23 as the only ledger.
BEGIN;
SET LOCAL lock_timeout='3s';
ALTER TABLE torchling_governance.bot_device_binding
 ADD COLUMN IF NOT EXISTS harness_host_id text,
 ADD COLUMN IF NOT EXISTS harness_bot_id uuid,
 ADD COLUMN IF NOT EXISTS harness_bot_name text,
 ADD COLUMN IF NOT EXISTS harness_agent text;
DO $$
BEGIN
 IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='torchling_governance.bot_device_binding'::regclass
   AND conname='harness_complete_target') THEN
  ALTER TABLE torchling_governance.bot_device_binding ADD CONSTRAINT harness_complete_target CHECK(
   num_nonnulls(harness_host_id,harness_bot_id,harness_bot_name,harness_agent)=0 OR (
   num_nonnulls(harness_host_id,harness_bot_id,harness_bot_name,harness_agent,instance_key,orca_bot_key)=6
   AND harness_host_id ~ '^(local|server:.+)$' AND btrim(harness_bot_name)<>'' AND btrim(harness_agent)<>''
   AND orca_bot_key='bot:'||harness_bot_id::text));
 END IF;
END $$;
-- device_one_open_per_bot covers the other direction, including legacy rows.
CREATE UNIQUE INDEX IF NOT EXISTS harness_one_active_target
 ON torchling_governance.bot_device_binding(org,harness_host_id,harness_bot_id)
 WHERE ends_at IS NULL AND harness_bot_id IS NOT NULL;
CREATE OR REPLACE VIEW torchling_governance.harness_bindings AS
 SELECT id binding_id,org org_id,bot_id torchling_bot_id,harness_host_id,harness_bot_id,harness_bot_name,
 binding_version revision,user_id bound_by,starts_at bound_at,ends_at ended_at,harness_agent
 FROM torchling_governance.bot_device_binding WHERE harness_bot_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS torchling_governance.harness_requests (
 org text NOT NULL,uid text NOT NULL,request_id uuid NOT NULL,bot text NOT NULL,expected bigint NOT NULL,
 sid_hash bytea NOT NULL,target jsonb,confirmation uuid NOT NULL DEFAULT gen_random_uuid(),
 expires timestamptz NOT NULL DEFAULT clock_timestamp()+interval '5 minutes',result jsonb,
 PRIMARY KEY(org,uid,request_id)
);
ALTER TABLE torchling_governance.harness_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.harness_requests,torchling_governance.harness_bindings FROM PUBLIC,rakazo_app;
-- No parallel writer can silently replace an exact target with a generic device.
REVOKE EXECUTE ON FUNCTION torchling_governance.device_change(text,text,text,text,text,uuid,bigint,text,uuid,boolean),
 torchling_governance.device_bind_orca_target(text,text,text,text,uuid,bigint,uuid,text) FROM PUBLIC,rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.harness_managed(o text,sid text)
RETURNS TABLE(bot text,space text,category text,team text,job text,name text,color text,avatar text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT b.id,b."spaceId",w.mode,w.team_name,
  coalesce((SELECT string_agg(c.name,'、' ORDER BY c.id)
    FROM torchling_governance.private_roles_for(o,e.user_id,w.space,b.id) p
    JOIN torchling_governance.skill_center_role_catalog(o) c
      ON c.id=CASE WHEN p.id='ROLE-001' THEN 'personal-main' WHEN p.id LIKE 'personal/%' THEN p.id ELSE 'private/'||p.id END),
   (SELECT v.name FROM torchling_governance.principals i JOIN torchling_governance.public_roster r ON r.principal_id=i.principal_id
    JOIN torchling_governance.position_versions v ON v.id=r.position_id
    JOIN torchling_governance.rakazo_organization_binding k ON k.organization_id=i.organization_id
    WHERE k.platform_organization_id=o AND i.kind='public_ai' AND i.platform='rakazo' AND i.bot_id=b.id AND i.status='active' LIMIT 1),w.label),
   b.name,b.color,b."avatarSet"::text
 FROM torchling_governance.gov_employee(sid) e
 JOIN torchling_governance.workbench_targets(o,sid) w ON true
 JOIN public.bots b ON b.id=w.bot AND b."spaceId"=w.space AND b."archivedAt" IS NULL
  AND b."parentBotId" IS NULL AND b."spawnKey" IS NULL
 WHERE e.org_id=o AND e.user_id=current_setting('app.user_id',true) AND e.scope_id=current_setting('app.space_id',true)
 AND ((w.mode='private' AND b."userId"=e.user_id)
 OR (w.mode='organization' AND b."userId"=e.user_id AND EXISTS(SELECT FROM torchling_governance.ai_organizations a
    WHERE a.org=o AND a.id=w.team AND a.owner_id=e.user_id AND a.space_id=w.space))
 OR (w.mode='supervision' AND EXISTS(SELECT FROM torchling_governance.public_bot_catalog c
    WHERE c.org=o AND c.bot=w.bot AND c.space=w.space)))
$$;
CREATE OR REPLACE FUNCTION torchling_governance.harness_target(t torchling_governance.bot_device_binding)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT CASE WHEN t.harness_bot_id IS NOT NULL THEN jsonb_build_object(
  'hostId',t.harness_host_id,'id',t.harness_bot_id,'name',t.harness_bot_name,'agent',t.harness_agent,
  'runtimeId',substr(t.instance_key,14),'bindingId',t.id,'revision',t.binding_version,'boundAt',t.starts_at) END
$$;
CREATE OR REPLACE FUNCTION torchling_governance.harness_catalog(o text,sid text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('uid',e.user_id,'bots',coalesce((
  SELECT jsonb_agg(jsonb_build_object('botId',m.bot,'name',m.name,'spaceId',m.space,
   'category',m.category,'team',m.team,'job',m.job,'color',m.color,'avatar',m.avatar,
   'revision',coalesce(t.binding_version,(SELECT max(x.version) FROM torchling_governance.device_binding_events x
    WHERE x.org=o AND x.bot_id=m.bot AND x.action<>'prepare-replace'),0),
   'legacy',t.id IS NOT NULL AND t.harness_bot_id IS NULL,'binding',torchling_governance.harness_target(t))
   ORDER BY m.team,m.space,m.name,m.bot)
   FROM torchling_governance.harness_managed(o,sid) m LEFT JOIN torchling_governance.bot_device_binding t
    ON t.org=o AND t.bot_id=m.bot AND t.ends_at IS NULL),'[]'),
   'occupied',coalesce((SELECT jsonb_agg(jsonb_build_array(harness_host_id,harness_bot_id))
    FROM torchling_governance.bot_device_binding WHERE org=o AND ends_at IS NULL AND harness_bot_id IS NOT NULL),'[]'))
 FROM torchling_governance.gov_employee(sid) e WHERE e.org_id=o AND session_user='rakazo_app'
 AND current_setting('app.rls_bypass',true)='off' AND e.scope_id=current_setting('app.space_id',true)
$$;

CREATE OR REPLACE FUNCTION torchling_governance.harness_change(o text,sid text,b text,rid uuid,expected_revision bigint,
 choice jsonb,confirm_id uuid,platform text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='3s' AS $$
DECLARE
 u text:=current_setting('app.user_id',true); home text:=current_setting('app.space_id',true);
 digest bytea:=sha256(convert_to(sid,'UTF8')); p torchling_governance.harness_requests%ROWTYPE;
 prev torchling_governance.bot_device_binding%ROWTYPE; ver bigint; sp text; device text; proof text;
 runtime uuid:=(choice->>'runtimeId')::uuid; target uuid:=(choice->>'id')::uuid; new_id uuid; answer jsonb; stamp timestamptz;
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
  OR platform IS NULL OR platform NOT IN ('linux','win32','darwin') OR expected_revision IS NULL OR rid IS NULL OR NOT EXISTS(SELECT FROM torchling_governance.personal_workspaces h
  WHERE h.org=o AND h.uid=u AND h.space=home) THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.bots WHERE id=b AND "archivedAt" IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT m.space INTO sp FROM torchling_governance.harness_managed(o,sid) m WHERE m.bot=b;
 IF sp IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO p FROM torchling_governance.harness_requests WHERE org=o AND uid=u AND request_id=rid FOR UPDATE;
 IF FOUND THEN
   IF p.bot<>b OR p.expected<>expected_revision OR p.sid_hash<>digest OR p.target IS DISTINCT FROM choice
    OR (confirm_id IS NOT NULL AND p.confirmation<>confirm_id) THEN RETURN '{"code":"REQUEST_CONFLICT"}'; END IF;
   IF p.result IS NOT NULL THEN RETURN p.result||'{"replayed":true}'::jsonb; END IF;
   IF p.expires<=clock_timestamp() THEN RETURN '{"code":"CONFIRMATION_INVALID"}'; END IF;
 ELSIF confirm_id IS NOT NULL THEN RETURN '{"code":"CONFIRMATION_INVALID"}';
 END IF;
 SELECT * INTO prev FROM torchling_governance.bot_device_binding WHERE bot_id=b AND ends_at IS NULL FOR UPDATE;
 IF prev.id IS NOT NULL AND (prev.org<>o OR prev.space_id<>sp OR prev.user_id<>u) THEN RETURN NULL; END IF;
 SELECT coalesce(max(version),0) INTO ver FROM torchling_governance.device_binding_events
 WHERE org=o AND bot_id=b AND action<>'prepare-replace';
 IF ver<>expected_revision OR (prev.id IS NOT NULL AND prev.binding_version<>ver) THEN RETURN '{"code":"VERSION_CONFLICT"}'; END IF;
 IF choice IS NULL AND prev.id IS NULL THEN RETURN '{"code":"NOT_BOUND"}'; END IF;
 IF choice IS NOT NULL THEN
  IF runtime IS NULL OR target IS NULL OR nullif(choice->>'name','') IS NULL OR nullif(choice->>'agent','') IS NULL
   OR nullif(choice->>'hostId','') IS NULL THEN RETURN NULL; END IF;
  IF EXISTS(SELECT FROM torchling_governance.bot_device_binding WHERE org=o AND ends_at IS NULL
   AND harness_host_id=choice->>'hostId' AND harness_bot_id=target AND bot_id<>b) THEN RETURN '{"code":"TARGET_BUSY"}'; END IF;
 END IF;
 IF confirm_id IS NULL THEN
  IF p.request_id IS NULL THEN
   INSERT INTO torchling_governance.harness_requests(org,uid,request_id,bot,expected,sid_hash,target)
    VALUES(o,u,rid,b,ver,digest,choice) RETURNING * INTO p;
  END IF;
  RETURN jsonb_build_object('confirmationId',p.confirmation,'expiresAt',p.expires,'revision',ver,
   'before',torchling_governance.harness_target(prev),'after',choice,'legacy',prev.id IS NOT NULL AND prev.harness_bot_id IS NULL);
 END IF;
 IF EXISTS(SELECT FROM torchling_governance.execution_outbox x WHERE x.binding_id=prev.id
   AND dispatch_state IN ('queued','dispatched','running')) THEN RETURN '{"code":"BINDING_IN_USE"}'; END IF;
 IF choice IS NOT NULL THEN
  device:=torchling_governance.device_pair_local_orca(o,home,sid,runtime,choice->>'version',platform)->>'deviceId';
  IF device IS NULL THEN RETURN NULL; END IF;
  SELECT d.proof_ref INTO proof FROM torchling_governance.device_computers(device) d;
  IF NOT FOUND THEN RETURN NULL; END IF;
 END IF;
 stamp:=clock_timestamp();
 IF prev.id IS NOT NULL THEN
  UPDATE torchling_governance.bot_device_binding SET ends_at=stamp WHERE id=prev.id;
  UPDATE torchling_governance.directory_host_selection SET revoked_at=stamp WHERE binding_id=prev.id AND revoked_at IS NULL;
 END IF;
 IF choice IS NOT NULL THEN
  INSERT INTO torchling_governance.bot_device_binding(org,space_id,user_id,bot_id,device_id,binding_version,starts_at,proof_ref,
    instance_key,orca_bot_key,harness_host_id,harness_bot_id,harness_bot_name,harness_agent)
  VALUES(o,sp,u,b,device,ver+1,stamp,proof,'orca-runtime:'||runtime,'bot:'||target,choice->>'hostId',target,choice->>'name',choice->>'agent')
  RETURNING id INTO new_id;
 END IF;
 -- Never attach another operator's grant or device to this session.
 INSERT INTO torchling_governance.device_binding_events(org,space_id,user_id,bot_id,request_id,action,version,old_id,new_id,
 device_id,confirmation_id,session_digest,recorded_at)
 VALUES(o,sp,u,b,rid,CASE WHEN device IS NULL THEN 'unbind' WHEN prev.id IS NULL THEN 'bind' ELSE 'replace' END,ver+1,
   prev.id,new_id,device,CASE WHEN prev.id IS NOT NULL AND device IS NOT NULL THEN confirm_id END,digest,stamp);
 answer:=jsonb_build_object('botId',b,'bindingId',new_id,'revision',ver+1,'target',choice,'replayed',false);
 UPDATE torchling_governance.harness_requests SET result=answer WHERE org=o AND uid=u AND request_id=rid;
 RETURN answer;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.harness_managed(text,text),torchling_governance.harness_target(torchling_governance.bot_device_binding),
 torchling_governance.harness_catalog(text,text),torchling_governance.harness_change(text,text,text,uuid,bigint,jsonb,uuid,text) FROM PUBLIC,rakazo_app;
GRANT EXECUTE ON FUNCTION torchling_governance.harness_catalog(text,text),
 torchling_governance.harness_change(text,text,text,uuid,bigint,jsonb,uuid,text) TO rakazo_app;
CREATE OR REPLACE FUNCTION torchling_governance.device_current_binding(
  p_org text,p_space text,p_session text,p_bot text,p_device text,p_binding uuid,p_version bigint
) RETURNS TABLE(instance_key text,orca_bot_key text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
BEGIN
  IF p_device IS NULL OR torchling_governance.device_space(p_org,p_space,p_session) IS NULL
    THEN RETURN; END IF;
  RETURN QUERY SELECT t.instance_key,t.orca_bot_key
    FROM torchling_governance.bot_device_binding t
    JOIN torchling_governance.device_bots(p_org,p_space) b ON b.id=t.bot_id
    JOIN torchling_governance.device_computers(p_device) d ON d.id=t.device_id AND d.proof_ref=t.proof_ref
    WHERE t.id=p_binding AND t.binding_version=p_version AND t.bot_id=p_bot AND t.device_id=p_device
      AND t.org=p_org AND t.space_id=p_space AND t.user_id=nullif(current_setting('app.user_id',true),'')
      AND t.harness_bot_id IS NOT NULL AND t.harness_host_id='local'
      AND EXISTS(SELECT FROM torchling_governance.harness_managed(p_org,p_session) m WHERE m.bot=t.bot_id AND m.space=t.space_id)
      AND t.starts_at<=clock_timestamp() AND t.ends_at IS NULL FOR SHARE OF t;
END;
$$;

COMMIT;
