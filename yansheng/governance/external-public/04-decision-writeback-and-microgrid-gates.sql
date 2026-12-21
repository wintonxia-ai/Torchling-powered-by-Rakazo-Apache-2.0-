-- Run as tlowner after 01..03, organization/decision-target.sql and 04a (W5 owner).
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
DO $$
BEGIN
 IF current_user<>'tlowner' OR NOT EXISTS(SELECT FROM pg_class c JOIN pg_policy p ON p.polrelid=c.oid
  WHERE c.oid='a_w5_work_decisions'::regclass AND c.relrowsecurity AND c.relforcerowsecurity
  AND pg_get_userbyid(c.relowner) IN ('tlowner','tl_stage_a_migrator')
  AND p.polname='w5_answer_target_only' AND NOT p.polpermissive AND p.polcmd='w')
  OR EXISTS(SELECT FROM pg_roles WHERE rolname='rakazo_ext_callback_worker' AND (rolsuper OR rolbypassrls OR rolinherit))
  OR pg_has_role('rakazo_ext_callback_worker','rakazo_app','MEMBER')
  OR pg_has_role('rakazo_ext_callback_worker','tlowner','MEMBER')
 THEN RAISE insufficient_privilege; END IF;
END $$;

-- Only explicit stream revocation cancels in-flight work. Offline still stops all jobs.
CREATE OR REPLACE FUNCTION torchling_governance.external_stop_jobs() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='a_external_acl_watermarks' THEN
  UPDATE a_external_async_jobs SET status='canceled' WHERE org_id=NEW.org_id AND client_id=NEW.client_id
   AND ext_tenant_id=NEW.ext_tenant_id AND ext_user_id=NEW.ext_user_id AND status IN ('queued','running')
   AND (input_jsonb->>'epoch')::bigint<NEW.min_stream_epoch;
 ELSE
  UPDATE a_external_async_jobs SET status='canceled' WHERE org_id=NEW.org_id AND client_id=NEW.client_id
   AND status IN ('queued','running');
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER external_stop_revoked AFTER INSERT OR UPDATE OF min_stream_epoch ON a_external_acl_watermarks
 FOR EACH ROW EXECUTE FUNCTION external_stop_jobs();

CREATE TABLE IF NOT EXISTS torchling_governance.a_microgrid_gate_attestations(
 org_id text NOT NULL, space_id text NOT NULL, attestation_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 dispatch_id uuid NOT NULL REFERENCES a_external_inbound_events(dispatch_run_id),
 operator_id text NOT NULL DEFAULT nullif(current_setting('app.user_id',true),''),
 station_id text NOT NULL,target_resource_id text NOT NULL,
 base_version text NOT NULL CHECK(length(base_version) BETWEEN 1 AND 64 AND base_version !~ '["''[:cntrl:]]'),
 script_sha256 text NOT NULL CHECK(script_sha256 ~ '^[a-f0-9]{64}$'),
 script_language text NOT NULL,script_body text NOT NULL CHECK(length(script_body) BETWEEN 1 AND 64000),
 static_check_id text NOT NULL,static_pass boolean NOT NULL,static_violations_jsonb jsonb NOT NULL DEFAULT '[]',
 checked_at timestamptz NOT NULL,sim_id text,sim_pass boolean NOT NULL,sim_risk_level text,
 sim_metrics_jsonb jsonb NOT NULL DEFAULT '{}',impact_summary text,simulated_at timestamptz,
 diff_summary text NOT NULL CHECK(length(diff_summary) BETWEEN 1 AND 64000),
 expires_at timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(script_sha256=encode(sha256(convert_to(script_body,'UTF8')),'hex')),
 CHECK(expires_at<=least(created_at,checked_at)+interval '15 minutes' AND checked_at<=created_at+interval '10 seconds'),
 CHECK(NOT static_pass OR static_violations_jsonb='[]'),
 CHECK(NOT sim_pass OR (static_pass AND sim_id IS NOT NULL AND impact_summary IS NOT NULL AND simulated_at IS NOT NULL
  AND sim_risk_level IS NOT NULL AND sim_risk_level IN ('low','medium','high'))),
 CHECK(jsonb_typeof(sim_metrics_jsonb)='object' AND NOT jsonb_path_exists(sim_metrics_jsonb,'$.**.disclaimerPreChecked'))
);
CREATE TABLE IF NOT EXISTS torchling_governance.a_decision_external_writebacks(
 org_id text NOT NULL,space_id text NOT NULL,client_id text NOT NULL,
 decision_id uuid PRIMARY KEY REFERENCES torchling_governance.a_w5_work_decisions(decision_id),
 decision_kind text NOT NULL CHECK(decision_kind IN ('lead_review','asset_review','microgrid_control')),
 dispatch_id uuid NOT NULL UNIQUE REFERENCES a_external_inbound_events(dispatch_run_id),
 source_thread_id text NOT NULL,requester_bot_id text NOT NULL,reviewer_bot_id text NOT NULL,
 CHECK(requester_bot_id<>reviewer_bot_id),
 target_url text NOT NULL,resource_id text NOT NULL,
 if_match_version text NOT NULL CHECK(length(if_match_version) BETWEEN 1 AND 64 AND if_match_version !~ '["''[:cntrl:]]'),
 writeback_payload_jsonb jsonb NOT NULL CHECK(NOT jsonb_path_exists(writeback_payload_jsonb,'$.**.disclaimerPreChecked')),
 requires_confirm_identity boolean NOT NULL DEFAULT false,requires_disclaimer_ack boolean NOT NULL DEFAULT false,
 disclaimer_text text,disclaimer_acknowledged boolean NOT NULL DEFAULT false,
 attestation_id uuid UNIQUE REFERENCES a_microgrid_gate_attestations(attestation_id),gate_snapshot jsonb,
 rollback_token_hash text CHECK(rollback_token_hash ~ '^[0-9a-f]{64}$'),
 rollback_nonce text CHECK(rollback_nonce ~ '^[A-Za-z0-9_-]{43}$'),
 outbox_seq bigint UNIQUE REFERENCES a_external_callback_outbox(seq),
 writeback_status text NOT NULL DEFAULT 'pending_decision'
 CHECK(writeback_status IN ('pending_decision','queued','succeeded','conflict_412','dead_letter','rejected')),
 conflict_notice text,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(org_id,client_id) REFERENCES a_external_service_clients(org_id,client_id),
 CHECK((decision_kind='microgrid_control')=requires_confirm_identity AND requires_confirm_identity=(attestation_id IS NOT NULL)
 AND requires_confirm_identity=(gate_snapshot IS NOT NULL) AND requires_disclaimer_ack<>requires_confirm_identity),
 CHECK((writeback_status IN ('pending_decision','rejected'))=(outbox_seq IS NULL)),
 CHECK((outbox_seq IS NOT NULL AND requires_disclaimer_ack)=disclaimer_acknowledged),
 CHECK((outbox_seq IS NOT NULL AND requires_confirm_identity)=(rollback_token_hash IS NOT NULL)
 AND (rollback_nonce IS NULL)=(rollback_token_hash IS NULL))
);
ALTER TABLE a_microgrid_gate_attestations ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_microgrid_gate_attestations FORCE ROW LEVEL SECURITY;
ALTER TABLE a_decision_external_writebacks ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_decision_external_writebacks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON a_microgrid_gate_attestations,a_decision_external_writebacks
 FROM PUBLIC,rakazo_app,rakazo_external_public_gateway,rakazo_ext_callback_worker;
GRANT SELECT(attestation_id,org_id,space_id,dispatch_id,script_sha256,static_pass,sim_pass,expires_at),
 INSERT(org_id,space_id,dispatch_id,station_id,target_resource_id,base_version,script_sha256,script_language,
 script_body,diff_summary,static_check_id,static_pass,static_violations_jsonb,checked_at,sim_id,sim_pass,
 sim_risk_level,sim_metrics_jsonb,impact_summary,simulated_at,expires_at)
 ON a_microgrid_gate_attestations TO rakazo_app;
GRANT SELECT(org_id,space_id,decision_id,decision_kind,resource_id,if_match_version,requires_confirm_identity,
 requires_disclaimer_ack,disclaimer_text,writeback_status,conflict_notice,gate_snapshot,dispatch_id,attestation_id,
 source_thread_id,requester_bot_id,reviewer_bot_id),
 INSERT(org_id,space_id,decision_id,dispatch_id,attestation_id,decision_kind,source_thread_id,requester_bot_id),
 UPDATE(writeback_status,disclaimer_acknowledged,rollback_nonce,rollback_token_hash)
 ON a_decision_external_writebacks TO rakazo_app;

DROP POLICY IF EXISTS gate_scope ON a_microgrid_gate_attestations;
CREATE POLICY gate_scope ON a_microgrid_gate_attestations TO tlowner,rakazo_app
 USING(org_id=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'')
 AND current_setting('app.rls_bypass',true)='off' AND operator_id=nullif(current_setting('app.user_id',true),''));
-- The decision owner can be different from the operator who ran the tools.
DROP POLICY IF EXISTS gate_read ON a_microgrid_gate_attestations;
CREATE POLICY gate_read ON a_microgrid_gate_attestations FOR SELECT TO tlowner
 USING(org_id=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS wb_read ON a_decision_external_writebacks;
CREATE POLICY wb_read ON a_decision_external_writebacks FOR SELECT TO rakazo_app
 USING(EXISTS(SELECT FROM a_w5_work_decisions w WHERE w.org_id=a_decision_external_writebacks.org_id
 AND w.space_id=a_decision_external_writebacks.space_id AND w.decision_id=a_decision_external_writebacks.decision_id));
DROP POLICY IF EXISTS wb_insert ON a_decision_external_writebacks;
CREATE POLICY wb_insert ON a_decision_external_writebacks FOR INSERT TO rakazo_app
 WITH CHECK(EXISTS(SELECT FROM a_w5_work_decisions w
 JOIN work_orders o ON o.org=w.org_id AND o.space_id=w.space_id AND o.id=w.work_item_id
  AND o.lead_bot_id=w.requester_bot_id AND o.state IN ('open','returned') AND o.showcase_archived_at IS NULL
 JOIN public.bots lead ON lead.id=o.lead_bot_id AND lead."spaceId"=o.space_id AND lead."archivedAt" IS NULL
 JOIN public.threads t ON t.id=w.source_thread_id AND t."spaceId"=o.space_id AND t."botId"=lead.id
  AND t."userId"=current_setting('app.user_id',true) AND t."groupId" IS NULL AND t."externalConversationId" IS NULL
 WHERE w.org_id=a_decision_external_writebacks.org_id
 AND w.space_id=a_decision_external_writebacks.space_id AND w.decision_id=a_decision_external_writebacks.decision_id
 AND w.requester_bot_id=a_decision_external_writebacks.requester_bot_id AND w.source_thread_id=a_decision_external_writebacks.source_thread_id
 AND w.idempotency_key='external:'||a_decision_external_writebacks.dispatch_id::text AND w.status='open'));
DROP POLICY IF EXISTS wb_sync_read ON a_decision_external_writebacks;
CREATE POLICY wb_sync_read ON a_decision_external_writebacks FOR SELECT TO tlowner
 USING(org_id=nullif(current_setting('app.org_id',true),''));
DROP POLICY IF EXISTS wb_update ON a_decision_external_writebacks;
CREATE POLICY wb_update ON a_decision_external_writebacks FOR UPDATE TO tlowner,rakazo_app
 USING(org_id=nullif(current_setting('app.org_id',true),'') AND (current_user='tlowner' OR
 (space_id=nullif(current_setting('app.space_id',true),'') AND current_setting('app.rls_bypass',true)='off')))
 WITH CHECK(org_id=nullif(current_setting('app.org_id',true),'') AND (current_user='tlowner' OR
 (space_id=nullif(current_setting('app.space_id',true),'') AND current_setting('app.rls_bypass',true)='off')));

-- Resolve tenant, station, version, reviewer, tool origins and role from the
-- signed event and the active registration. No user-provided destination.
CREATE OR REPLACE FUNCTION torchling_governance.external_decision_source(dispatch uuid) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT jsonb_build_object('clientId',c.client_id,'botId',e.target_bot_id,'resourceId',e.resource_id,
 'version',e.resource_version,'callbackBase',c.callback_base,'hosts',c.allowed_callback_hosts,
 'summary',e.review_jsonb->>'summary','eventId',e.event_id,
 'kind',CASE e.event_type WHEN 'microgrid.control.requested' THEN 'microgrid_control'
 WHEN 'asset.pack.submitted' THEN 'asset_review' ELSE 'lead_review' END,
 'config',jsonb_build_object('hosts',c.allowed_tool_hosts,'microgrid_static_check',c.job_endpoints->'microgrid_static_check',
 'microgrid_simulate',c.job_endpoints->'microgrid_simulate','tenant',e.ext_tenant_id,'sub',e.ext_user_id,
 'role',e.payload_jsonb#>>'{payload,role}','acl_epoch',e.payload_jsonb#>'{payload,aclEpoch}',
 'stationId',e.payload_jsonb#>>'{payload,stationId}','targetResourceId',e.resource_id,'baseVersion',e.resource_version))
 FROM a_external_inbound_events e JOIN a_external_service_clients c USING(org_id,client_id)
 JOIN public_bot_resource_spaces r ON r.org=e.org_id AND r.bot=e.target_bot_id
 JOIN public.bots b ON b.id=r.bot AND b."spaceId"=r.space AND b."archivedAt" IS NULL
 JOIN public_bot_catalog pub ON pub.org=r.org AND pub.bot=r.bot AND pub.space=r.space
 JOIN a_public_bot_task_policy p ON p.org_id=e.org_id AND p.bot_id=b.id AND p.strict_task_mode
 LEFT JOIN a_external_acl_watermarks a ON a.org_id=e.org_id AND a.client_id=e.client_id AND a.ext_tenant_id=e.ext_tenant_id AND a.ext_user_id=e.ext_user_id
 WHERE e.org_id=current_setting('app.org_id',true) AND current_setting('app.rls_bypass',true)='off'
 AND EXISTS(SELECT FROM visible_workspaces(e.org_id,current_setting('app.user_id',true)) v
  WHERE v.id=current_setting('app.space_id',true) AND v.id<>r.space)
 AND e.dispatch_run_id=dispatch AND e.status='reviewed' AND e.review_jsonb->>'summary' IS NOT NULL
 AND c.status='published' AND c.callback_base IS NOT NULL AND c.review_routes->>e.event_type=e.target_bot_id
 AND external_reviewer_active(e.org_id,e.target_bot_id)
 AND NOT jsonb_path_exists(e.payload_jsonb,'$.**.disclaimerPreChecked')
 AND NOT jsonb_path_exists(e.review_jsonb,'$.**.disclaimerPreChecked')
 AND (e.event_type<>'microgrid.control.requested' OR
 (e.payload_jsonb#>>'{payload,role}'='station_ops_admin' AND (e.payload_jsonb#>>'{payload,aclEpoch}')::bigint>=coalesce(a.min_acl_epoch,1)))
$$;
REVOKE ALL ON FUNCTION external_decision_source(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION external_decision_source(uuid) TO rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.external_bind_gate() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE src jsonb:=external_decision_source(NEW.dispatch_id); g a_microgrid_gate_attestations; grid boolean;
BEGIN
 IF src IS NULL OR NEW.org_id IS DISTINCT FROM current_setting('app.org_id',true)
 OR NEW.space_id IS DISTINCT FROM current_setting('app.space_id',true) THEN RAISE insufficient_privilege; END IF;
 IF TG_TABLE_NAME='a_microgrid_gate_attestations' THEN
  IF src->>'kind'<>'microgrid_control' OR NEW.station_id IS DISTINCT FROM src#>>'{config,stationId}'
   OR NEW.target_resource_id<>src->>'resourceId' OR NEW.base_version<>src->>'version' THEN RAISE insufficient_privilege; END IF;
  RETURN NEW;
 END IF;
 -- Only the event can supply the reviewer. The invoker's W5 policy checks the local requester.
 NEW.reviewer_bot_id:=src->>'botId';
 IF NEW.decision_kind<>src->>'kind' OR NEW.requester_bot_id=NEW.reviewer_bot_id THEN RAISE insufficient_privilege; END IF;
 grid:=NEW.decision_kind='microgrid_control';
 NEW.client_id:=src->>'clientId'; NEW.resource_id:=src->>'resourceId'; NEW.if_match_version:=src->>'version';
 NEW.requires_confirm_identity:=grid; NEW.requires_disclaimer_ack:=NOT grid;
 NEW.target_url:=rtrim(src->>'callbackBase','/')||CASE WHEN grid THEN '/microgrid/deploy' ELSE '/decisions/apply' END;
 NEW.writeback_payload_jsonb:=jsonb_build_object('decisionId',NEW.decision_id,'resourceId',NEW.resource_id,
 'baseVersion',NEW.if_match_version,'eventId',src->>'eventId','extTenantId',src#>>'{config,tenant}','extUserId',src#>>'{config,sub}');
 IF grid THEN
  SELECT * INTO g FROM a_microgrid_gate_attestations WHERE attestation_id=NEW.attestation_id
   AND org_id=NEW.org_id AND space_id=NEW.space_id AND dispatch_id=NEW.dispatch_id
   AND operator_id=current_setting('app.user_id',true) AND station_id=src#>>'{config,stationId}'
   AND target_resource_id=NEW.resource_id AND base_version=NEW.if_match_version
   AND static_pass AND sim_pass AND expires_at>clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'MICROGRID_GATE_INCOMPLETE' USING ERRCODE='23514'; END IF;
  NEW.gate_snapshot:=jsonb_build_object('attestationId',g.attestation_id,'stationId',g.station_id,
   'scriptSha256',g.script_sha256,'diffUnified',g.diff_summary,'expiresAt',g.expires_at,
   'staticCheck',jsonb_build_object('checkId',g.static_check_id,'pass',true,'scriptSha256',g.script_sha256,
    'violations',g.static_violations_jsonb,'checkedAt',g.checked_at),
   'simulation',jsonb_build_object('checkId',g.static_check_id,'simId',g.sim_id,'pass',true,'scriptSha256',g.script_sha256,
    'metrics',g.sim_metrics_jsonb,'riskLevel',g.sim_risk_level,'impactSummary',g.impact_summary,'simulatedAt',g.simulated_at));
  NEW.writeback_payload_jsonb:=NEW.writeback_payload_jsonb||jsonb_build_object('stationId',g.station_id,
   'targetResourceId',g.target_resource_id,'scriptLanguage',g.script_language,'scriptBody',g.script_body,
   'diffUnified',g.diff_summary,'scriptSha256',g.script_sha256,'staticCheckId',g.static_check_id,'simulationId',g.sim_id);
 ELSE
  NEW.disclaimer_text:='平台不提供尽调服务。平台仅提供信息与协作工具，非平台方负责核实材料、独立尽调和交易决策并承担相应责任。';
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER external_gate_origin BEFORE INSERT ON a_microgrid_gate_attestations
 FOR EACH ROW EXECUTE FUNCTION external_bind_gate();
CREATE OR REPLACE TRIGGER external_decision_origin BEFORE INSERT ON a_decision_external_writebacks
 FOR EACH ROW EXECUTE FUNCTION external_bind_gate();

-- Check the W5 row as the invoker, so its existing RLS (and split ownership)
-- applies. Only the next trigger can insert a callback, never the app itself.
CREATE OR REPLACE FUNCTION torchling_governance.external_answer_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 IF current_user='rakazo_app' THEN
  IF OLD.writeback_status<>'pending_decision' OR NEW.writeback_status NOT IN ('queued','rejected')
   OR NOT EXISTS(SELECT FROM a_w5_work_decisions w WHERE w.org_id=OLD.org_id AND w.space_id=OLD.space_id
   AND w.decision_id=OLD.decision_id AND w.status='answered' AND w.target_user_id=current_setting('app.user_id',true)
   AND w.answered_by=w.target_user_id AND w.selected_option_index=CASE WHEN NEW.writeback_status='queued' THEN 0 ELSE 1 END)
  THEN RAISE insufficient_privilege; END IF;
 ELSIF current_user<>'tlowner' OR OLD.writeback_status<>'queued'
 OR NEW.writeback_status NOT IN ('succeeded','conflict_412','dead_letter') THEN RAISE insufficient_privilege; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION torchling_governance.external_queue_answer() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE payload jsonb; src jsonb; grid boolean:=OLD.requires_confirm_identity;
BEGIN
 NEW.updated_at:=clock_timestamp();
 IF NEW.writeback_status<>'queued' THEN RETURN NEW; END IF;
 src:=external_decision_source(OLD.dispatch_id);
 IF src IS NULL OR OLD.reviewer_bot_id IS DISTINCT FROM src->>'botId' OR OLD.target_url<>(rtrim(src->>'callbackBase','/')||CASE WHEN grid THEN '/microgrid/deploy' ELSE '/decisions/apply' END)
 THEN RAISE insufficient_privilege; END IF;
 payload:=OLD.writeback_payload_jsonb||jsonb_build_object('approved',true,'approvedBy',current_setting('app.user_id',true));
 IF grid THEN
  IF NOT EXISTS(SELECT FROM a_microgrid_gate_attestations WHERE attestation_id=OLD.attestation_id
   AND org_id=OLD.org_id AND space_id=OLD.space_id AND dispatch_id=OLD.dispatch_id
   AND static_pass AND sim_pass AND expires_at>clock_timestamp() AND script_sha256=payload->>'scriptSha256'
   AND base_version=OLD.if_match_version AND target_resource_id=OLD.resource_id)
  THEN RAISE EXCEPTION 'MICROGRID_GATE_INCOMPLETE' USING ERRCODE='23514'; END IF;
  payload:=payload||jsonb_build_object('rollbackNonce',NEW.rollback_nonce,'rollbackHash',NEW.rollback_token_hash);
 ELSIF NOT NEW.disclaimer_acknowledged THEN RAISE check_violation;
 END IF;
 INSERT INTO a_external_callback_outbox(org_id,client_id,kind,idempotency_key,if_match_version,target_url,payload_jsonb)
 VALUES(OLD.org_id,OLD.client_id,CASE WHEN grid THEN 'microgrid_deploy' ELSE 'decision_writeback' END,
 OLD.decision_id,OLD.if_match_version,OLD.target_url,payload) RETURNING seq INTO NEW.outbox_seq;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER external_answer_guard BEFORE UPDATE ON a_decision_external_writebacks
 FOR EACH ROW EXECUTE FUNCTION external_answer_guard();
CREATE OR REPLACE TRIGGER external_queue_answer BEFORE UPDATE ON a_decision_external_writebacks
 FOR EACH ROW EXECUTE FUNCTION external_queue_answer();

-- Includes an expired final lease, which is settled directly during claim.
-- No direct grants or callable status setter for the callback role.
CREATE OR REPLACE FUNCTION torchling_governance.external_sync_result() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE thread text;
BEGIN
 UPDATE a_decision_external_writebacks SET writeback_status=NEW.status,
 conflict_notice=CASE NEW.status WHEN 'conflict_412' THEN '目标资源版本已变更（412 冲突），已停止自动回写，请核对最新状态后重新决策'
 WHEN 'dead_letter' THEN '外部回调投递失败，已转入死信，请人工核查。' END
 WHERE org_id=NEW.org_id AND client_id=NEW.client_id AND outbox_seq=NEW.seq AND decision_id=NEW.idempotency_key
 AND writeback_status='queued' RETURNING source_thread_id INTO thread;
 IF FOUND THEN PERFORM pg_notify('a_live',thread); END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER external_sync_result AFTER UPDATE OF status ON a_external_callback_outbox
 FOR EACH ROW WHEN(NEW.kind IN ('decision_writeback','microgrid_deploy') AND NEW.status IN ('succeeded','conflict_412','dead_letter'))
 EXECUTE FUNCTION external_sync_result();
REVOKE ALL ON FUNCTION external_sync_result(),external_answer_guard(),external_queue_answer(),external_bind_gate(),external_stop_jobs()
 FROM PUBLIC,rakazo_app,rakazo_external_public_gateway,rakazo_ext_callback_worker;
DO $$
DECLARE t regclass;
BEGIN
 FOREACH t IN ARRAY ARRAY['a_microgrid_gate_attestations'::regclass,'a_decision_external_writebacks'::regclass] LOOP
  IF (SELECT count(*) FROM pg_policy WHERE polrelid=t AND polcmd IN ('*','w'))<>1
  OR has_any_column_privilege('rakazo_ext_callback_worker',t,'SELECT,INSERT,UPDATE,REFERENCES')
  OR NOT EXISTS(SELECT FROM pg_class WHERE oid=t AND pg_get_userbyid(relowner)='tlowner')
  THEN RAISE insufficient_privilege; END IF;
 END LOOP;
END $$;
COMMIT;
