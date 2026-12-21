-- Upgrade after harness-bindings.sql. For a new database apply this file again after harness-bindings.sql.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE TABLE IF NOT EXISTS torchling_governance.local_orca_hosts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org text NOT NULL,user_id text NOT NULL,device_id text NOT NULL REFERENCES public.user_devices ON DELETE CASCADE,
 runtime_id uuid NOT NULL,instance_key text NOT NULL,instance_digest bytea NOT NULL CHECK(octet_length(instance_digest)=32),
 app_version text NOT NULL,host_label text NOT NULL,verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,revoked_at timestamptz,UNIQUE(org,user_id,device_id,runtime_id));
CREATE TABLE IF NOT EXISTS torchling_governance.local_orca_root_map(
 root_ref text PRIMARY KEY CHECK(root_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
 org text NOT NULL,user_id text NOT NULL,device_id text NOT NULL,runtime_id uuid NOT NULL,repo_id text,
 display_label text NOT NULL,canonical_path text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),revoked_at timestamptz);
CREATE TABLE IF NOT EXISTS torchling_governance.execution_outbox(
 attempt_id uuid PRIMARY KEY REFERENCES torchling_governance.execution_attempt,org text NOT NULL,space_id text NOT NULL,work_id uuid NOT NULL,
 route_id uuid NOT NULL,generation bigint NOT NULL,fence bigint NOT NULL,work_revision int NOT NULL,device_id text NOT NULL,binding_id uuid NOT NULL,
 binding_version bigint NOT NULL,grant_id uuid NOT NULL,grant_version bigint NOT NULL,root_ref text NOT NULL REFERENCES torchling_governance.local_orca_root_map,
 dispatch_state text NOT NULL CHECK(dispatch_state IN ('queued','dispatched','running','completed','failed','cancelled')),
 local_run_id text UNIQUE,orca_session_id text,worker_dispatch_id text,summary text,output_excerpt text,artifacts jsonb NOT NULL DEFAULT '[]',
 error_message text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),UNIQUE(org,space_id,work_id,route_id));
ALTER TABLE torchling_governance.execution_outbox ADD COLUMN IF NOT EXISTS worker_task_id text, ADD COLUMN IF NOT EXISTS bot_context jsonb;
ALTER TABLE torchling_governance.execution_outbox ADD COLUMN IF NOT EXISTS baseline jsonb;
ALTER TABLE torchling_governance.runtime_receipt ADD COLUMN IF NOT EXISTS host_summary text,
 ADD COLUMN IF NOT EXISTS file_changes jsonb,ADD COLUMN IF NOT EXISTS inventory_hash text;
CREATE UNIQUE INDEX IF NOT EXISTS orca_dispatch_unique ON torchling_governance.execution_outbox(worker_dispatch_id);
ALTER TABLE torchling_governance.runtime_receipt ADD COLUMN IF NOT EXISTS worker_dispatch_id text,
 ADD COLUMN IF NOT EXISTS worker_task_id text, ADD COLUMN IF NOT EXISTS bot_context jsonb;
-- Reject direct submissions while an Orca order is incomplete, failed, unverified or stopped.
CREATE OR REPLACE FUNCTION torchling_governance.local_review_gate() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $gate$
BEGIN
 IF EXISTS(SELECT FROM torchling_governance.execution_route r
 WHERE r.work_id=NEW.work_id AND r.space_id=NEW.space_id AND r.org=NEW.org AND r.path='orca_local'
 AND NOT EXISTS(SELECT FROM torchling_governance.execution_outbox x JOIN torchling_governance.runtime_receipt rr
 ON rr.attempt_id=x.attempt_id AND rr.kind='completed' AND rr.disposition='recorded'
 AND rr.worker_dispatch_id=x.worker_dispatch_id AND rr.orca_session_id=x.orca_session_id
 WHERE x.route_id=r.id AND x.work_id=NEW.work_id AND x.org=NEW.org AND x.space_id=NEW.space_id
 AND x.dispatch_state='completed' AND x.worker_dispatch_id IS NOT NULL AND rr.file_changes=x.artifacts AND rr.host_summary=x.summary
 AND rr.worker_task_id=x.worker_task_id AND rr.bot_context=x.bot_context AND rr.local_run_id=x.local_run_id
 AND rr.epoch=x.generation AND rr.fence=x.fence AND rr.work_id=x.work_id AND rr.work_revision=x.work_revision
 AND jsonb_array_length(x.artifacts) BETWEEN 1 AND 32))
 THEN RAISE EXCEPTION 'Missing current work binding: no verified local delivery' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $gate$;
REVOKE ALL ON FUNCTION torchling_governance.local_review_gate() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER local_review_gate BEFORE INSERT ON torchling_governance.work_deliveries
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.local_review_gate();
ALTER TABLE torchling_governance.local_orca_hosts ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.local_orca_root_map ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.execution_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.local_orca_hosts,torchling_governance.local_orca_root_map,torchling_governance.execution_outbox FROM PUBLIC,rakazo_app;
CREATE OR REPLACE FUNCTION torchling_governance.directory_actions(p jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT CASE WHEN jsonb_typeof(p)='array' THEN CASE WHEN jsonb_array_length(p) BETWEEN 1 AND 5
 AND p <@ '["search","read","execute_local","send_model","send_group"]'::jsonb
 AND jsonb_array_length(p)=(SELECT count(DISTINCT a) FROM jsonb_array_elements_text(p) a)
 THEN (SELECT jsonb_agg(a ORDER BY a) FROM jsonb_array_elements_text(p) a) END END
$$;

CREATE OR REPLACE FUNCTION torchling_governance.device_pair_local_orca(o text,s text,sid text,r uuid,version text,platform text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u text:=current_setting('app.user_id',true); d text; k text:='orca-runtime:'||r; until_at timestamptz; label text:='本机 Orca';
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
 OR torchling_governance.device_space(o,s,sid) IS NULL OR r IS NULL OR platform NOT IN ('linux','darwin','win32')
 OR NOT EXISTS(SELECT FROM torchling_governance.gov_employee(sid) e WHERE e.org_id=o AND e.scope_id=s AND e.user_id=u)

 THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(o,u,r,sid)::text,0));
 SELECT x.device_id INTO d FROM torchling_governance.local_orca_hosts x JOIN public.user_devices a ON a.id=x.device_id
 WHERE x.org=o AND x.user_id=u AND x.runtime_id=r AND x.revoked_at IS NULL AND a."sessionId"=sid
 AND a."userId"=u AND a."revokedAt" IS NULL AND a.kind='computer' FOR UPDATE OF a,x;
 IF d IS NULL THEN
  d:=gen_random_uuid()::text;
  INSERT INTO public.user_devices(id,"userId",name,platform,"tokenHash","sessionId",kind,"lastSeenAt")
  VALUES(d,u,label||' · '||left(d,8),platform,encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex'),sid,'computer',now());
 END IF;
 INSERT INTO torchling_governance.local_orca_hosts(org,user_id,device_id,runtime_id,instance_key,instance_digest,app_version,host_label,expires_at)
 VALUES(o,u,d,r,k,sha256(convert_to(k,'UTF8')),version,label,clock_timestamp()+interval '1 hour')
 ON CONFLICT(org,user_id,device_id,runtime_id) DO UPDATE SET verified_at=clock_timestamp(),app_version=excluded.app_version,expires_at=excluded.expires_at
 RETURNING expires_at INTO until_at;
 RETURN jsonb_build_object('deviceId',d,'runtimeId',r,'hostLabel',label,'instanceKey',k,'expiresAt',until_at);
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.device_bind_orca_target(o text,s text,sid text,b text,t uuid,v bigint,r uuid,k text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE x torchling_governance.bot_device_binding%ROWTYPE;
BEGIN
 x:=torchling_governance.directory_target(o,s,sid,t,v,true);
 IF x.id IS NULL OR x.bot_id IS DISTINCT FROM b OR k IS DISTINCT FROM 'orca-worker:codex'
 OR (x.instance_key IS NOT NULL AND (x.instance_key IS DISTINCT FROM 'orca-runtime:'||r OR x.orca_bot_key IS DISTINCT FROM k))
 OR NOT EXISTS(SELECT FROM torchling_governance.local_orca_hosts h JOIN public.user_devices d ON d.id=h.device_id AND d."sessionId"=sid
 WHERE h.org=o AND h.user_id=x.user_id AND h.device_id=x.device_id AND h.runtime_id=r AND h.revoked_at IS NULL
 AND h.expires_at>clock_timestamp() FOR SHARE OF h,d) THEN RETURN NULL; END IF;
 UPDATE torchling_governance.bot_device_binding SET instance_key='orca-runtime:'||r,orca_bot_key=k WHERE id=t;
 RETURN jsonb_build_object('bindingId',t,'bindingVersion',v,'orcaBotKey',k,'runtimeId',r);
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.directory_register_local_selection(o text,s text,sid text,t uuid,v bigint,r uuid,
 ref text,repo text,label text,canonical text,actions_arg jsonb,expiry timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE x torchling_governance.bot_device_binding%ROWTYPE; a jsonb:=torchling_governance.directory_actions(actions_arg);
 sel uuid:=gen_random_uuid(); old_ref text; last_version bigint;
BEGIN
 x:=torchling_governance.directory_target(o,s,sid,t,v,true);
 IF repo IS NULL OR repo !~ '^[0-9a-f-]{36}$' OR x.id IS NULL OR x.instance_key IS DISTINCT FROM 'orca-runtime:'||r OR x.harness_bot_id IS NULL OR x.harness_host_id IS DISTINCT FROM 'local'
 OR a IS NULL OR NOT a<@'["search","read","execute_local"]'::jsonb OR expiry IS NULL OR expiry<=clock_timestamp()
 OR expiry>clock_timestamp()+interval '1 hour' OR NOT EXISTS(
 SELECT FROM torchling_governance.local_orca_hosts h JOIN public.user_devices d ON d.id=h.device_id AND d."sessionId"=sid
 WHERE h.org=o AND h.user_id=x.user_id AND h.runtime_id=r AND h.device_id=x.device_id AND h.revoked_at IS NULL AND h.expires_at>=expiry FOR SHARE OF h,d)
 THEN RETURN NULL; END IF;
 SELECT m.root_ref INTO old_ref FROM torchling_governance.local_orca_root_map m
 JOIN torchling_governance.directory_host_selection i ON i.root_ref=m.root_ref
 WHERE m.org=o AND m.user_id=x.user_id AND m.runtime_id=r AND m.device_id=x.device_id AND m.canonical_path=canonical
 AND m.repo_id=repo AND i.binding_id=t AND m.revoked_at IS NULL LIMIT 1;
 IF old_ref IS NULL THEN
 INSERT INTO torchling_governance.local_orca_root_map(root_ref,org,user_id,device_id,runtime_id,repo_id,display_label,canonical_path)
 VALUES(ref,o,x.user_id,x.device_id,r,repo,label,canonical);
 ELSE ref:=old_ref; END IF;
 SELECT coalesce(max(version),0) INTO last_version FROM torchling_governance.directory_grant WHERE binding_id=t AND root_ref=ref;
 INSERT INTO torchling_governance.directory_host_selection(id,org,space_id,user_id,bot_id,binding_id,binding_version,device_id,instance_digest,
 orca_bot_digest,root_ref,actions,verified_at,expires_at)
 VALUES(sel,o,s,x.user_id,x.bot_id,t,v,x.device_id,sha256(convert_to(x.instance_key,'UTF8')),sha256(convert_to(x.orca_bot_key,'UTF8')),ref,a,clock_timestamp(),expiry);
 RETURN jsonb_build_object('selectionId',sel,'rootRef',ref,'actions',a,'expiresAt',expiry,'expectedVersion',last_version);
END $$;

-- Work from the authorized T24 grant list. No path is ever returned.
CREATE OR REPLACE FUNCTION torchling_governance.directory_local_list(o text,s text,sid text,t uuid,v bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE grants jsonb;
BEGIN
 grants:=torchling_governance.directory_list(o,s,sid,t,v);
 IF grants IS NULL OR jsonb_typeof(grants)<>'array' THEN RETURN grants; END IF;
 RETURN coalesce((SELECT jsonb_agg(CASE WHEN m.display_label IS NULL THEN j ELSE j||jsonb_build_object('displayLabel',m.display_label) END ORDER BY n)
  FROM jsonb_array_elements(grants) WITH ORDINALITY x(j,n)
  LEFT JOIN torchling_governance.directory_grant d ON d.id=(j->>'grantId')::uuid AND d.binding_id=t AND d.binding_version=v AND d.org=o AND d.space_id=s
  LEFT JOIN torchling_governance.directory_host_selection hs ON hs.id=d.selection_id AND hs.binding_id=t AND hs.binding_version=v
  LEFT JOIN torchling_governance.local_orca_root_map m ON m.root_ref=d.root_ref AND m.org=d.org AND m.user_id=d.user_id AND m.device_id=hs.device_id AND m.revoked_at IS NULL),'[]');
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.execution_local_view(o text,s text,u text,sid text,wid uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE w torchling_governance.work_orders%ROWTYPE; snap jsonb; grants jsonb; box jsonb; receipts jsonb; current_target jsonb; issue text;
BEGIN
 SELECT * INTO w FROM torchling_governance.work_orders WHERE org=o AND space_id=s AND id=wid AND creator_id=u;
 IF NOT FOUND THEN RETURN NULL; END IF;
 snap:=torchling_governance.execution_record(o,s,u,sid,wid,w.revision,'read');
 -- execution_record checks the viewer, membership, work assignment and holds before STALE_BINDING.
 -- A closed binding may still explain a terminal outcome. It can never authorize another dispatch.
 IF snap->>'code'='STALE_BINDING' THEN
  SELECT jsonb_build_object('workId',w.id,'revision',w.revision,'workState',w.state,'attemptId',x.attempt_id,
   'route',jsonb_build_object('routeId',x.route_id,'generation',x.generation,'fence',x.fence,'path','orca_local','state','ended'))
   INTO snap FROM torchling_governance.execution_outbox x JOIN torchling_governance.execution_route r
    ON r.id=x.route_id AND r.work_id=w.id AND r.closed_at IS NULL
   WHERE x.org=o AND x.space_id=s AND x.work_id=w.id AND x.dispatch_state IN ('completed','failed','cancelled');
  IF NOT FOUND THEN RETURN '{"code":"STALE_BINDING"}'; END IF;
 END IF;
 IF snap IS NULL OR snap?'code' THEN RETURN snap; END IF;
 SELECT torchling_governance.harness_target(t) INTO current_target FROM torchling_governance.bot_device_binding t
 WHERE t.bot_id=w.lead_bot_id AND t.org=o AND t.space_id=s AND t.user_id=u AND t.ends_at IS NULL;
 SELECT jsonb_agg(jsonb_build_object('grantId',g.id,'grantVersion',g.version,'rootRef',g.root_ref,'displayLabel',m.display_label,
 'actions',g.actions,'expiresAt',least(h.expires_at,g.expires_at),'deviceId',t.device_id,'device',h.host_label,'bindingId',g.binding_id,
 'bindingVersion',g.binding_version,'target',t.harness_bot_name,'runtimeId',h.runtime_id)) INTO grants
 FROM torchling_governance.directory_grant g JOIN torchling_governance.bot_device_binding t ON t.id=g.binding_id
 JOIN torchling_governance.local_orca_root_map m ON m.root_ref=g.root_ref AND m.revoked_at IS NULL AND m.org=o AND m.user_id=u
 JOIN torchling_governance.local_orca_hosts h ON h.device_id=m.device_id AND h.runtime_id=m.runtime_id AND h.user_id=u
 JOIN public.user_devices d ON d.id=t.device_id AND d."sessionId"=sid
 WHERE h.org=o AND g.org=o AND g.space_id=s AND g.user_id=u AND g.bot_id=w.lead_bot_id AND h.device_id=t.device_id
 AND h.instance_key=t.instance_key AND h.revoked_at IS NULL AND h.expires_at>clock_timestamp()
 AND torchling_governance.directory_matches(o,s,sid,g.bot_id,t.device_id,g.binding_id,g.binding_version,g.id,g.version,g.root_ref,'execute_local');
 SELECT jsonb_build_object('dispatchState',dispatch_state,'localRunId',local_run_id,'orcaSessionId',orca_session_id,
 'harness',bot_context->'harness','leadBotId',bot_context->>'botId','leadBotName',bot_context->>'botName','summary',summary,'outputExcerpt',output_excerpt,'artifacts',artifacts,'updatedAt',updated_at) INTO box
 FROM torchling_governance.execution_outbox WHERE attempt_id=(snap->>'attemptId')::uuid;
 SELECT jsonb_agg(jsonb_build_object('eventSeq',event_seq,'kind',kind,'at',recorded_at,'payloadHash',payload_hash,'harness',bot_context->'harness')
 ORDER BY event_seq) INTO receipts FROM torchling_governance.runtime_receipt WHERE attempt_id=(snap->>'attemptId')::uuid;
 IF current_target IS NULL THEN issue:='主责炬灵 Bot 尚未绑定具体 Orca Bot';
 ELSIF current_target->>'hostId'<>'local' THEN issue:='配对端没有本机工作树授权，不能使用本机执行路径';
 ELSIF grants IS NULL THEN issue:='目录执行授权已撤销、过期或未配置，请检查宿主配对和授权';
 END IF;
 RETURN snap||jsonb_build_object('harness',coalesce(box->'harness',current_target),
 'leadBotId',coalesce(box->>'leadBotId',w.lead_bot_id),'leadBotName',coalesce(box->>'leadBotName',w.lead_bot_name),
 'blocked',issue,'grants',CASE WHEN box IS NOT NULL THEN '[]'::jsonb ELSE coalesce(grants,'[]') END,'outbox',box,'receipts',coalesce(receipts,'[]'));
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.execution_dispatch_commit(o text,s text,u text,sid text,wid uuid,p jsonb,phase text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE snap jsonb; a torchling_governance.execution_attempt%ROWTYPE; g torchling_governance.directory_grant%ROWTYPE;
 x torchling_governance.execution_outbox%ROWTYPE; path_info record; spec jsonb; aid uuid:=(p->>'attemptId')::uuid;
BEGIN
 snap:=torchling_governance.execution_record(o,s,u,sid,wid,(p->>'expectedRevision')::int,'preflight',NULL,NULL,NULL,NULL,NULL,
  (p->>'routeId')::uuid,(p->>'generation')::bigint,(p->>'fence')::bigint,aid);
 IF snap IS NULL OR snap?'code' THEN RETURN snap; END IF;
 IF snap#>>'{route,path}' IS DISTINCT FROM 'orca_local' THEN RETURN NULL; END IF;
 SELECT * INTO STRICT a FROM torchling_governance.execution_attempt WHERE id=aid AND work_id=wid;
 SELECT * INTO x FROM torchling_governance.execution_outbox WHERE attempt_id=aid FOR UPDATE;
 IF phase='cancel' AND x.attempt_id IS NULL THEN
   snap:=torchling_governance.execution_record(o,s,u,sid,wid,(p->>'expectedRevision')::int,'unknown',gen_random_uuid(),NULL,NULL,NULL,NULL,
    a.route_id,a.epoch,a.fence,aid);
   IF snap#>>'{route,state}' IS DISTINCT FROM 'unknown' THEN RETURN NULL; END IF;
   RETURN snap;
 END IF;
 IF phase IN ('inspect','queue') THEN
  IF x.attempt_id IS NOT NULL OR p->>'action' IS DISTINCT FROM 'execute_local' THEN RETURN '{"code":"ROUTE_OCCUPIED"}'; END IF;
  SELECT * INTO g FROM torchling_governance.directory_grant WHERE id=(p->>'grantId')::uuid AND version=(p->>'grantVersion')::bigint AND root_ref=p->>'rootRef';
 ELSE
  IF (phase='launch' AND x.dispatch_state IS DISTINCT FROM 'queued') OR
    (phase IN ('sync','cancel') AND coalesce(x.dispatch_state,'') NOT IN ('dispatched','running')) OR phase NOT IN ('launch','sync','cancel') THEN RETURN '{"code":"ROUTE_OCCUPIED"}'; END IF;
  SELECT * INTO g FROM torchling_governance.directory_grant WHERE id=x.grant_id AND version=x.grant_version AND root_ref=x.root_ref;
 END IF;
 IF g.id IS NULL OR NOT torchling_governance.directory_matches(o,s,sid,a.bot_id,a.device_id,a.binding_id,a.binding_version,
  g.id,g.version,g.root_ref,'execute_local') THEN RETURN '{"code":"DIRECTORY_FORBIDDEN"}'; END IF;
 SELECT m.canonical_path,m.repo_id,h.runtime_id,h.instance_key,t.orca_bot_key,torchling_governance.harness_target(t) AS harness,least(g.expires_at,h.expires_at) AS expires_at INTO path_info
 FROM torchling_governance.local_orca_root_map m JOIN torchling_governance.local_orca_hosts h
 ON h.org=o AND h.user_id=u AND h.device_id=m.device_id AND h.runtime_id=m.runtime_id
 JOIN public.user_devices d ON d.id=m.device_id AND d."userId"=u AND d."revokedAt" IS NULL
 -- A fresh login may only reconcile an existing dispatch, with another live pairing
 -- of the same owner and runtime. Starting and stopping always require the original session.
 AND (d."sessionId"=sid OR (phase='sync' AND x.worker_dispatch_id IS NOT NULL AND EXISTS (
 SELECT FROM torchling_governance.local_orca_hosts h2 JOIN public.user_devices d2 ON d2.id=h2.device_id
 AND d2."userId"=u AND d2."sessionId"=sid AND d2."revokedAt" IS NULL
 WHERE h2.org=o AND h2.user_id=u AND h2.runtime_id=h.runtime_id AND h2.revoked_at IS NULL
 AND h2.expires_at>clock_timestamp() FOR SHARE OF h2,d2)))
 JOIN torchling_governance.bot_device_binding t ON t.id=a.binding_id AND t.instance_key=h.instance_key AND t.harness_host_id='local'
 AND t.harness_bot_id IS NOT NULL AND t.bot_id=a.bot_id AND t.binding_version=a.binding_version AND t.ends_at IS NULL
 WHERE m.org=o AND m.user_id=u AND m.device_id=a.device_id AND m.root_ref=g.root_ref AND m.revoked_at IS NULL
 AND h.revoked_at IS NULL AND h.expires_at>clock_timestamp() FOR SHARE OF m,h,d,t;
 IF NOT FOUND THEN RETURN '{"code":"HOST_EXPIRED"}'; END IF;
 SELECT jsonb_build_object('harness',path_info.harness,'workId',id,'title',title,'botId',lead_bot_id,'botName',lead_bot_name,'objective',objective,'scope',scope,'deliverable',deliverable,'criteria',criteria)
 INTO spec FROM torchling_governance.work_orders WHERE id=wid;
 IF phase IN ('inspect','queue','launch') THEN
  SELECT spec||jsonb_build_object('roles',coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.key),'[]'::jsonb))
  INTO spec FROM torchling_governance.execution_role_details(o,u,s,a.bot_id) r;
 ELSE
  -- Preserve the authorized role snapshot for reconciliation even after a role change.
  spec:=spec||jsonb_build_object('roles',x.bot_context->'roles');
 END IF;
 IF phase IN ('inspect','queue') THEN
 IF spec->>'botId' IS DISTINCT FROM a.bot_id OR
  -- Mixed snapshots may contain five independently sealed fields. Never
  -- charge envelope overhead to the 16 KiB opened work body.
  (SELECT sum(octet_length(v)) > CASE WHEN bool_or(left(v,5)='rkz1:') THEN 131072
    ELSE 16384 + count(*) FILTER (WHERE left(v,1)=chr(92)) END
   FROM jsonb_each_text(spec) f(k,v) WHERE k IN ('title','objective','scope','deliverable','criteria'))
  OR EXISTS(SELECT FROM jsonb_each_text(spec) f(k,v) WHERE k<>'roles' AND
    (v IS NULL OR btrim(v)='' OR translate(v,chr(9)||chr(10)||chr(13),'') ~ '[[:cntrl:]]'))
 THEN RETURN '{"code":"UNSUPPORTED_LOCAL_ORDER"}'; END IF;
 IF phase='inspect' THEN RETURN jsonb_build_object('spec',spec,'host',to_jsonb(path_info)); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(lower(path_info.canonical_path),131));
 IF EXISTS(SELECT FROM torchling_governance.execution_outbox z
  JOIN torchling_governance.local_orca_root_map m ON m.root_ref=z.root_ref
  WHERE z.dispatch_state IN ('queued','dispatched','running') AND lower(m.canonical_path)=lower(path_info.canonical_path))
 THEN RETURN '{"code":"WORKSPACE_BUSY"}'; END IF;
 INSERT INTO torchling_governance.execution_outbox(attempt_id,org,space_id,work_id,route_id,generation,fence,work_revision,
 device_id,binding_id,binding_version,grant_id,grant_version,root_ref,dispatch_state,bot_context)
 VALUES(aid,o,s,wid,a.route_id,a.epoch,a.fence,(p->>'expectedRevision')::int,a.device_id,a.binding_id,a.binding_version,g.id,g.version,g.root_ref,'queued',spec);
 RETURN snap;
 END IF;
 IF x.bot_context IS DISTINCT FROM spec OR spec->>'botId' IS DISTINCT FROM a.bot_id THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('workerDispatchId',x.worker_dispatch_id,'workerTaskId',x.worker_task_id,'dispatchState',x.dispatch_state,
 'baseline',x.baseline,'lastSequence',(SELECT count(*) FROM torchling_governance.runtime_receipt WHERE attempt_id=aid),'snapshot',snap,'host',to_jsonb(path_info),'spec',spec,'deviceId',a.device_id,'botId',a.bot_id,
 'bindingId',a.binding_id,'bindingVersion',a.binding_version,'rootRef',g.root_ref,'actions',g.actions,'localRunId',x.local_run_id,
 'orcaSessionId',x.orca_session_id,'artifacts',x.artifacts,'outputExcerpt',x.output_excerpt);
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.execution_receipt_ingest(o text,s text,u text,sid text,wid uuid,p jsonb,e jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE x torchling_governance.execution_outbox%ROWTYPE; auth jsonb; seq int:=(e->>'eventSeq')::int; stage text:=e->>'kind';
 lid text:=e->>'localRunId'; osid text:=e->>'orcaSessionId'; stamp timestamptz:=clock_timestamp(); instance text;
BEGIN
 auth:=torchling_governance.execution_dispatch_commit(o,s,u,sid,wid,p,CASE WHEN seq=1 THEN 'launch' ELSE 'sync' END);
 IF auth IS NULL OR auth?'code' THEN RETURN auth; END IF;
 instance:=auth#>>'{host,runtime_id}';
 SELECT * INTO STRICT x FROM torchling_governance.execution_outbox WHERE attempt_id=(p->>'attemptId')::uuid FOR UPDATE;
 IF auth#>'{host,harness}' IS DISTINCT FROM e->'harness' OR x.bot_context->'harness' IS DISTINCT FROM e->'harness'
 OR instance IS DISTINCT FROM e->>'instanceId' OR lid IS NULL OR lid !~ '^(ctx_|restricted_run:)[a-f0-9]{12,64}$'
 OR lid IS DISTINCT FROM e->>'workerDispatchId' OR coalesce(e->>'workerTaskId','') !~ '^(task_|restricted_task:)[a-f0-9]{12,64}$'
 OR osid IS NULL OR osid !~ '^(orca_session_id|restricted_session):[0-9a-f-]{36}$' OR (lid LIKE 'restricted_run:%') IS DISTINCT FROM (osid LIKE 'restricted_session:%')
 OR (lid LIKE 'restricted_run:%') IS DISTINCT FROM ((e->>'workerTaskId') LIKE 'restricted_task:%') OR lid=osid OR seq IS NULL OR stage IS NULL
 OR NOT ((seq=1 AND stage='dispatched') OR (seq IN (2,3) AND
 ((stage='running' AND x.dispatch_state='dispatched') OR stage IN ('completed','failed','cancelled'))
 AND lid=x.local_run_id AND osid=x.orca_session_id AND x.worker_dispatch_id=lid AND x.worker_task_id=e->>'workerTaskId'))
 OR coalesce(length(e->>'summary'),0) NOT BETWEEN 1 AND 3500
 OR (seq=1 AND (jsonb_typeof(e#>'{baseline,files}') IS DISTINCT FROM 'array'
    OR coalesce(e#>>'{baseline,internal}','') !~ '^[a-f0-9]{64}$'))
 OR (stage='completed' AND (x.baseline IS NULL OR coalesce(e->>'outputExcerpt','') !~ '^本单文件差异 SHA-256 [a-f0-9]{64}$'
  OR jsonb_array_length(e->'artifacts') NOT BETWEEN 1 AND 32
  OR (SELECT count(DISTINCT j->>'path') FROM jsonb_array_elements(e->'artifacts') j)<>jsonb_array_length(e->'artifacts')
  OR EXISTS(SELECT FROM jsonb_array_elements(e->'artifacts') j
     WHERE coalesce(j->>'change','') NOT IN ('added','modified','deleted')
        OR coalesce(j->>'sha256','') !~ '^[a-f0-9]{64}$' OR coalesce(j->>'bytes','') !~ '^[0-9]{1,8}$'
        OR coalesce(octet_length(j->>'path'),0) NOT BETWEEN 1 AND 240
        OR j->>'path' ~ '(^/|/$|//|[[:cntrl:]:\\]|(^|/)(\.{1,2}|\.git|\.env|\.orca|\.torchling-order-[^/]*)(/|$))'
        OR (j->>'change'='modified' AND coalesce(j->>'previousSha256','') !~ '^[a-f0-9]{64}$'))))
 OR (stage<>'completed' AND e->'artifacts' IS DISTINCT FROM '[]'::jsonb)
 OR (select count(*) FROM torchling_governance.runtime_receipt WHERE attempt_id=x.attempt_id)<>seq-1
 OR (auth#>>'{host,expires_at}')::timestamptz<=stamp OR jsonb_typeof(e->'artifacts') IS DISTINCT FROM 'array'
 THEN RETURN NULL; END IF;
 INSERT INTO torchling_governance.runtime_receipt(org,space_id,work_id,attempt_id,path,producer,instance_id,event_key,event_seq,kind,epoch,fence,
 work_revision,evidence_id,occurred_at,expires_at,disposition,payload_hash,local_run_id,orca_session_id,worker_dispatch_id,worker_task_id,bot_context,host_summary,file_changes,inventory_hash)
 VALUES(o,s,wid,x.attempt_id,'orca_local',CASE WHEN lid LIKE 'restricted_run:%' THEN 'restricted-worker' ELSE 'orca-cli' END,instance,x.attempt_id||':'||seq,seq,stage,x.generation,x.fence,
 x.work_revision,(e->>'evidenceId')::uuid,stamp,(auth#>>'{host,expires_at}')::timestamptz,'recorded',e->>'payloadHash',lid,osid,lid,e->>'workerTaskId',x.bot_context,
 e->>'summary',e->'artifacts',encode(sha256(convert_to(coalesce(x.baseline,e->'baseline')::text,'UTF8')),'hex'));
 UPDATE torchling_governance.execution_outbox SET baseline=coalesce(x.baseline,e->'baseline'),dispatch_state=stage,worker_dispatch_id=lid,worker_task_id=e->>'workerTaskId',local_run_id=lid,orca_session_id=osid,
 summary=e->>'summary',output_excerpt=e->>'outputExcerpt',artifacts=e->'artifacts',updated_at=clock_timestamp() WHERE attempt_id=x.attempt_id;
 RETURN jsonb_build_object('dispatchState',stage,'attemptId',x.attempt_id,'localRunId',lid,'orcaSessionId',osid);
END $$;
DO $acl$
DECLARE fn regprocedure;
BEGIN
 FOREACH fn IN ARRAY ARRAY[
 'torchling_governance.device_pair_local_orca(text,text,text,uuid,text,text)'::regprocedure,
 'torchling_governance.directory_register_local_selection(text,text,text,uuid,bigint,uuid,text,text,text,text,jsonb,timestamptz)'::regprocedure,
 'torchling_governance.directory_local_list(text,text,text,uuid,bigint)'::regprocedure,
 'torchling_governance.execution_local_view(text,text,text,text,uuid)'::regprocedure,
 'torchling_governance.execution_dispatch_commit(text,text,text,text,uuid,jsonb,text)'::regprocedure,
 'torchling_governance.execution_receipt_ingest(text,text,text,text,uuid,jsonb,jsonb)'::regprocedure] LOOP
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',fn);
 EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO rakazo_app',fn);
 END LOOP;
END $acl$;
REVOKE ALL ON FUNCTION torchling_governance.device_bind_orca_target(text,text,text,text,uuid,bigint,uuid,text) FROM PUBLIC,rakazo_app;
COMMIT;
