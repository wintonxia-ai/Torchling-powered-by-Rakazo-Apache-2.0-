-- Install as the governance owner after 01 and 02. No Stage A owner changes.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
DO $guard$
DECLARE r name:='rakazo_ext_callback_worker'; t regclass;
BEGIN
 IF current_user<>'tlowner' OR NOT EXISTS(SELECT FROM pg_class WHERE oid='a_turn_control'::regclass
  AND relrowsecurity AND relforcerowsecurity AND pg_get_userbyid(relowner) IN ('tlowner','tl_stage_a_migrator'))
  OR NOT EXISTS(SELECT FROM pg_class WHERE oid='a_external_service_clients'::regclass
  AND relforcerowsecurity AND pg_get_userbyid(relowner)=current_user) THEN RAISE insufficient_privilege; END IF;
 IF to_regrole(r) IS NULL THEN
  CREATE ROLE rakazo_ext_callback_worker NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
 END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname=r AND (rolsuper OR rolcanlogin OR rolinherit OR rolbypassrls
  OR rolcreaterole OR rolcreatedb OR rolreplication)) OR EXISTS(SELECT FROM pg_auth_members WHERE member=to_regrole(r))
  OR pg_has_role('rakazo_app',r,'MEMBER') OR pg_has_role('rakazo_external_public_gateway',r,'MEMBER')
  OR has_schema_privilege(r,'torchling_governance','CREATE') THEN RAISE insufficient_privilege; END IF;
 FOREACH t IN ARRAY ARRAY['public."user"'::regclass,'public.member'::regclass,'public.spaces'::regclass,
 'public.threads'::regclass,'public.messages'::regclass,'public.artifacts'::regclass,
 'space_entries'::regclass,'public.secrets'::regclass,'public.space_members'::regclass,'public.bots'::regclass,
 'a_external_service_clients'::regclass,'a_external_session_turns'::regclass] LOOP
  IF has_table_privilege(r,t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    OR has_any_column_privilege(r,t,'SELECT,INSERT,UPDATE,REFERENCES')
  THEN RAISE EXCEPTION 'unsafe worker grant on %',t USING ERRCODE='42501'; END IF;
 END LOOP;
END $guard$;
GRANT USAGE ON SCHEMA torchling_governance TO rakazo_ext_callback_worker;

-- Deployment-owned registrations. Empty maps/lists disable dispatch by default.
ALTER TABLE a_external_service_clients
 ADD COLUMN IF NOT EXISTS allowed_callback_hosts text[] NOT NULL DEFAULT '{}',
 ADD COLUMN IF NOT EXISTS job_endpoints jsonb NOT NULL DEFAULT '{}',
 ADD COLUMN IF NOT EXISTS review_routes jsonb NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS torchling_governance.a_external_async_jobs(
 org_id text NOT NULL, job_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 client_id text NOT NULL, ext_tenant_id text NOT NULL, ext_user_id text NOT NULL,
 session_id uuid NOT NULL, project_id text NOT NULL, scheme_id text,
 job_type text NOT NULL CHECK(job_type IN ('simulation','pdf_parse')),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','succeeded','failed','canceled')),
 estimated_sec int NOT NULL CHECK(estimated_sec>0),
 base_version text NOT NULL CHECK(length(base_version) BETWEEN 1 AND 64 AND base_version !~ '["''[:cntrl:]]'),
 request_id uuid NOT NULL UNIQUE, input_jsonb jsonb NOT NULL,
 result_type text, payload_jsonb jsonb, error_code text, worker_lease_until timestamptz, lease_token uuid,
 canceled_at timestamptz, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(org_id,client_id) REFERENCES a_external_service_clients(org_id,client_id),
 CHECK((status='running')=(worker_lease_until IS NOT NULL)),
 CHECK((status='running')=(lease_token IS NOT NULL)),
 CHECK((status='canceled')=(canceled_at IS NOT NULL)),
 CHECK((status='succeeded')=(payload_jsonb IS NOT NULL)),
 CHECK((status='succeeded')=(result_type IS NOT NULL)),
 CHECK((status='failed')=(error_code IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS external_jobs_due ON a_external_async_jobs(org_id,created_at)
 WHERE status IN ('queued','running');
CREATE TABLE IF NOT EXISTS torchling_governance.a_external_inbound_events(
 org_id text NOT NULL, client_id text NOT NULL, event_id uuid NOT NULL, jti uuid NOT NULL,
 event_type text NOT NULL CHECK(event_type IN ('parttime.lead.submitted','parttime.lead.resubmitted',
 'parking.lease.submitted','asset.pack.submitted','microgrid.control.requested')),
 ext_tenant_id text NOT NULL, ext_user_id text NOT NULL, resource_id text NOT NULL,
 resource_version text NOT NULL CHECK(length(resource_version) BETWEEN 1 AND 64 AND resource_version !~ '["''[:cntrl:]]'),
 lead_id text, project_id text, target_bot_id text NOT NULL,
 dispatch_run_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','dispatched','reviewed','failed')),
 payload_jsonb jsonb NOT NULL, review_jsonb jsonb, received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org_id,client_id,event_id), UNIQUE(org_id,client_id,jti),
 FOREIGN KEY(org_id,client_id) REFERENCES a_external_service_clients(org_id,client_id)
);
CREATE TABLE IF NOT EXISTS torchling_governance.a_external_callback_outbox(
 org_id text NOT NULL, seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, client_id text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('job_complete','decision_writeback','microgrid_deploy')),
 idempotency_key uuid NOT NULL UNIQUE,
 if_match_version text CHECK(length(if_match_version) BETWEEN 1 AND 64 AND if_match_version !~ '["''[:cntrl:]]'),
 target_url text NOT NULL, payload_jsonb jsonb NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','delivering','succeeded','conflict_412','dead_letter')),
 attempts int NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 8),
 next_retry_at timestamptz NOT NULL DEFAULT clock_timestamp(), last_http_status int, last_error_code text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), delivered_at timestamptz,
 FOREIGN KEY(org_id,client_id) REFERENCES a_external_service_clients(org_id,client_id),
 CHECK(kind='job_complete' OR if_match_version IS NOT NULL),
 CHECK(NOT jsonb_path_exists(payload_jsonb,'$.**.disclaimerPreChecked'))
);
CREATE INDEX IF NOT EXISTS external_callbacks_due ON a_external_callback_outbox(org_id,next_retry_at,seq)
 WHERE status IN ('pending','delivering');

DO $rls$
DECLARE t text; predicate text;
BEGIN
 FOREACH t IN ARRAY ARRAY['a_external_async_jobs','a_external_inbound_events','a_external_callback_outbox'] LOOP
  IF NOT EXISTS(SELECT FROM pg_class WHERE oid=t::regclass AND pg_get_userbyid(relowner)=current_user)
   THEN RAISE insufficient_privilege; END IF;
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON %I FROM PUBLIC,rakazo_app,rakazo_external_public_gateway,rakazo_ext_callback_worker',t);
  EXECUTE format('DROP POLICY IF EXISTS external_queue_scope ON %I',t);
  predicate:=$p$org_id=nullif(current_setting('app.org_id',true),'') AND (current_user='tlowner'$p$;
  IF t<>'a_external_callback_outbox' THEN
   predicate:=predicate||$p$ OR (current_user='rakazo_external_public_gateway'
     AND client_id=nullif(current_setting('app.ext_client_id',true),'')
     AND ext_tenant_id=nullif(current_setting('app.ext_tenant_id',true),'')
     AND ext_user_id=nullif(current_setting('app.ext_user_id',true),''))$p$;
  END IF;
  IF t<>'a_external_inbound_events' THEN
   predicate:=predicate||$p$ OR current_user='rakazo_ext_callback_worker'$p$;
  END IF;
  predicate:=predicate||')';
  EXECUTE format('CREATE POLICY external_queue_scope ON %I FOR ALL TO tlowner,rakazo_external_public_gateway,rakazo_ext_callback_worker USING (%s) WITH CHECK (%s)',t,predicate,predicate);
  IF (SELECT count(*) FROM pg_policy WHERE polrelid=t::regclass AND polcmd IN ('*','w'))<>1
   THEN RAISE insufficient_privilege; END IF;
 END LOOP;
END $rls$;
GRANT SELECT,INSERT(org_id,client_id,ext_tenant_id,ext_user_id,session_id,project_id,scheme_id,
 job_type,estimated_sec,base_version,request_id,input_jsonb),UPDATE(status)
 ON a_external_async_jobs TO rakazo_external_public_gateway;
GRANT INSERT(org_id,client_id,event_id,jti,event_type,ext_tenant_id,ext_user_id,resource_id,
 resource_version,lead_id,project_id,target_bot_id,payload_jsonb,status),SELECT(event_id,dispatch_run_id,payload_jsonb)
 ON a_external_inbound_events TO rakazo_external_public_gateway;
GRANT SELECT(job_id,org_id,client_id,ext_tenant_id,ext_user_id,session_id,project_id,scheme_id,job_type,
 status,estimated_sec,base_version,input_jsonb,created_at,worker_lease_until,lease_token),
 UPDATE(status,worker_lease_until,lease_token,result_type,payload_jsonb,error_code)
 ON a_external_async_jobs TO rakazo_ext_callback_worker;
GRANT SELECT(org_id,seq,client_id,kind,idempotency_key,if_match_version,target_url,payload_jsonb,status,attempts,next_retry_at),
 UPDATE(status,attempts,next_retry_at,last_http_status,last_error_code,delivered_at)
 ON a_external_callback_outbox TO rakazo_ext_callback_worker;

-- The gateway can only cancel. No writer may reopen an acknowledged terminal row.
CREATE OR REPLACE FUNCTION torchling_governance.external_transition() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='a_external_callback_outbox' THEN
  IF OLD.status NOT IN ('pending','delivering') OR (OLD.status='pending' AND NEW.status<>'delivering')
   OR (NEW.status='delivering' AND (NEW.attempts<>OLD.attempts+1 OR OLD.next_retry_at>clock_timestamp()))
   OR (NEW.status<>'delivering' AND NEW.attempts<>OLD.attempts)
   OR (NEW.last_http_status=412 AND NEW.status<>'conflict_412') THEN RAISE check_violation; END IF;
  RETURN NEW;
 END IF;
 IF OLD.status NOT IN ('queued','running')
  OR (current_user='rakazo_external_public_gateway' AND NEW.status<>'canceled')
  OR (current_user='rakazo_ext_callback_worker' AND
   (NEW.status NOT IN ('running','succeeded','failed') OR (OLD.status='queued' AND NEW.status<>'running')))
 THEN RAISE insufficient_privilege; END IF;
 NEW.updated_at:=clock_timestamp();
 IF NEW.status='canceled' THEN NEW.canceled_at:=NEW.updated_at; END IF;
 IF NEW.status<>'running' THEN NEW.worker_lease_until:=NULL; NEW.lease_token:=NULL; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER external_job_guard BEFORE UPDATE ON a_external_async_jobs
 FOR EACH ROW EXECUTE FUNCTION external_transition();
CREATE OR REPLACE TRIGGER external_delivery_guard BEFORE UPDATE ON a_external_callback_outbox
 FOR EACH ROW EXECUTE FUNCTION external_transition();

-- Exactly one outbox row for every terminal transition, including cancellation.
-- A failed insert rolls back the transition and its transactional NOTIFY.
CREATE OR REPLACE FUNCTION torchling_governance.external_terminal() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 INSERT INTO a_external_callback_outbox(org_id,client_id,kind,idempotency_key,target_url,payload_jsonb)
 SELECT NEW.org_id,NEW.client_id,'job_complete',NEW.job_id,
  rtrim(c.callback_base,'/')||'/ai-jobs/complete',
  jsonb_build_object('jobId',NEW.job_id,'clientId',NEW.client_id,'extTenantId',NEW.ext_tenant_id,
   'extUserId',NEW.ext_user_id,'projectId',NEW.project_id,'sessionId',NEW.session_id,
   'status',NEW.status,'resultType',NEW.result_type,'baseVersion',NEW.base_version,
   'payload',NEW.payload_jsonb,'error',NEW.error_code,'completedAt',NEW.updated_at)
 FROM a_external_service_clients c WHERE c.org_id=NEW.org_id AND c.client_id=NEW.client_id;
 IF NOT FOUND THEN RAISE check_violation; END IF;
 IF NEW.status='canceled' THEN PERFORM pg_notify('a_ext_job_cancel',NEW.job_id::text); END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER external_terminal_outbox AFTER UPDATE OF status ON a_external_async_jobs
 FOR EACH ROW WHEN (NEW.status IN ('succeeded','failed','canceled')) EXECUTE FUNCTION external_terminal();

CREATE OR REPLACE FUNCTION torchling_governance.external_stop_jobs() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='a_external_acl_watermarks' THEN
  UPDATE a_external_async_jobs SET status='canceled' WHERE org_id=NEW.org_id AND client_id=NEW.client_id
   AND ext_tenant_id=NEW.ext_tenant_id AND ext_user_id=NEW.ext_user_id AND status IN ('queued','running')
   AND (input_jsonb->>'epoch')::bigint<NEW.min_acl_epoch;
 ELSE
  UPDATE a_external_async_jobs SET status='canceled' WHERE org_id=NEW.org_id AND client_id=NEW.client_id
   AND status IN ('queued','running');
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER external_stop_revoked AFTER INSERT OR UPDATE OF min_acl_epoch ON a_external_acl_watermarks
 FOR EACH ROW EXECUTE FUNCTION external_stop_jobs();
CREATE OR REPLACE TRIGGER external_stop_offline AFTER UPDATE OF status,version,job_endpoints,allowed_tool_hosts,callback_base,allowed_callback_hosts
 ON a_external_service_clients FOR EACH ROW EXECUTE FUNCTION external_stop_jobs();
REVOKE ALL ON FUNCTION external_transition(),external_terminal(),external_stop_jobs() FROM PUBLIC;

-- No access to client keys, runtime, chats or the audit log for the delivery role.
CREATE OR REPLACE FUNCTION torchling_governance.external_engine(id uuid)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT jsonb_build_object('hosts',c.allowed_tool_hosts,'url',c.job_endpoints->j.job_type->>'endpointUrl')
 FROM a_external_async_jobs j JOIN a_external_service_clients c USING(org_id,client_id)
 WHERE j.org_id=current_setting('app.org_id',true) AND j.job_id=id AND j.status='running'
 AND c.status='published' AND (c.job_endpoints->j.job_type->'allowedRoles') ? (j.input_jsonb->>'role')
$$;
REVOKE ALL ON FUNCTION external_engine(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION external_engine(uuid) TO rakazo_ext_callback_worker;
CREATE OR REPLACE FUNCTION torchling_governance.external_delivery_hosts(client text)
 RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT allowed_callback_hosts FROM a_external_service_clients
 WHERE org_id=current_setting('app.org_id',true) AND client_id=client
$$;
CREATE OR REPLACE FUNCTION torchling_governance.external_event_client(kid text)
 RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT min(client_id) FROM a_external_service_clients
 WHERE org_id=current_setting('app.org_id',true) AND key_id=kid HAVING count(*)=1
$$;
REVOKE ALL ON FUNCTION external_delivery_hosts(text),external_event_client(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION external_delivery_hosts(text) TO rakazo_ext_callback_worker;
GRANT EXECUTE ON FUNCTION external_event_client(text) TO rakazo_external_public_gateway;

-- Recheck the internal duty assignment at receipt, execution and result storage.
CREATE OR REPLACE FUNCTION torchling_governance.external_reviewer_active(o text,b text)
 RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT EXISTS(SELECT FROM public_bot_resource_spaces r
  JOIN public.bots bot ON bot.id=r.bot AND bot."spaceId"=r.space AND bot."archivedAt" IS NULL
  JOIN public.spaces s ON s.id=r.space AND s."organizationId"=o AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
  JOIN rakazo_organization_binding k ON k.platform_organization_id=o
  JOIN principals p ON p.organization_id=k.organization_id AND p.bot_id=b
    AND p.kind='public_ai' AND p.platform='rakazo' AND p.status='active'
  JOIN public_roster a ON a.principal_id=p.principal_id AND a.position_id IS NOT NULL
  WHERE r.org=o AND r.bot=b)
$$;
REVOKE ALL ON FUNCTION external_reviewer_active(text,text) FROM PUBLIC;
-- Only a configured, strict, ledger-backed reviewer can receive an event.
CREATE OR REPLACE FUNCTION torchling_governance.external_review_guard() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 IF NEW.status NOT IN ('queued','dispatched') OR NOT external_reviewer_active(NEW.org_id,NEW.target_bot_id)
 OR NOT EXISTS(SELECT FROM a_external_service_clients c JOIN a_public_bot_task_policy p USING(org_id)
  WHERE c.org_id=NEW.org_id AND c.client_id=NEW.client_id AND c.status='published'
   AND c.review_routes->>NEW.event_type=NEW.target_bot_id AND p.bot_id=NEW.target_bot_id
   AND p.strict_task_mode AND jsonb_array_length(p.skill_bundle)>0)
 THEN RAISE insufficient_privilege; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION external_review_guard() FROM PUBLIC;
CREATE OR REPLACE TRIGGER external_review_route BEFORE INSERT ON a_external_inbound_events
 FOR EACH ROW EXECUTE FUNCTION external_review_guard();

-- An internal login claims a receipt in the same statement as Graphile add_job.
-- This keeps all Graphile schema privileges off both external roles and tlowner.
CREATE INDEX IF NOT EXISTS external_reviews_due ON a_external_inbound_events(org_id,received_at)
 WHERE status='queued';
CREATE OR REPLACE FUNCTION torchling_governance.external_next_review(o text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE dispatch uuid; previous_org text:=current_setting('app.org_id',true);
BEGIN
 IF session_user<>'rakazo_app' THEN RAISE insufficient_privilege; END IF;
 PERFORM set_config('app.org_id',o,true);
 WITH due AS (SELECT dispatch_run_id FROM a_external_inbound_events
   WHERE org_id=o AND status='queued' ORDER BY received_at LIMIT 1 FOR UPDATE SKIP LOCKED)
 UPDATE a_external_inbound_events e SET status='dispatched'
 FROM due WHERE e.dispatch_run_id=due.dispatch_run_id RETURNING e.dispatch_run_id INTO dispatch;
 PERFORM set_config('app.org_id',coalesce(previous_org,''),true);
 RETURN dispatch;
END $$;
REVOKE ALL ON FUNCTION external_next_review(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION external_next_review(text) TO rakazo_app;

-- The internal Graphile host resolves the opaque receipt without granting table access.
CREATE OR REPLACE FUNCTION torchling_governance.external_review(o text,dispatch uuid,result jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE work jsonb; previous_org text:=current_setting('app.org_id',true);
BEGIN
 IF session_user<>'rakazo_app' THEN RAISE insufficient_privilege; END IF;
 PERFORM set_config('app.org_id',o,true);
 SELECT jsonb_build_object('botId',e.target_bot_id,'event',e.payload_jsonb,
  'boundSkillIds',p.bound_skill_ids,'bundle',p.skill_bundle) INTO work
 FROM a_external_inbound_events e JOIN a_external_service_clients c USING(org_id,client_id)
 JOIN a_public_bot_task_policy p ON p.org_id=e.org_id AND p.bot_id=e.target_bot_id
 WHERE e.org_id=o AND e.dispatch_run_id=dispatch AND e.status='dispatched'
  AND c.status='published' AND c.review_routes->>e.event_type=e.target_bot_id AND p.strict_task_mode
  AND external_reviewer_active(o,e.target_bot_id)
 FOR UPDATE OF e;
 IF work IS NULL THEN
  UPDATE a_external_inbound_events SET status='failed'
   WHERE org_id=o AND dispatch_run_id=dispatch AND status='dispatched';
 ELSIF result IS NOT NULL THEN
  IF jsonb_path_exists(result,'$.**.disclaimerPreChecked') THEN RAISE check_violation; END IF;
  UPDATE a_external_inbound_events SET status='reviewed',review_jsonb=result
   WHERE org_id=o AND dispatch_run_id=dispatch AND status='dispatched';
 END IF;
 PERFORM set_config('app.org_id',coalesce(previous_org,''),true);
 RETURN work;
END $$;
REVOKE ALL ON FUNCTION external_review(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION external_review(text,uuid,jsonb) TO rakazo_app;
COMMIT;
