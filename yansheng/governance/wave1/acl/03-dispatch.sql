BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
DO $target$
BEGIN
 IF current_setting('wave1.target_db',true) IS DISTINCT FROM current_database()::text
 OR current_database() !~ '^torchling_[a-z0-9_]*[a-f0-9]{10,}$'
 OR current_user <> 'tlowner' OR session_user <> current_user
 OR current_setting('server_version_num')::int / 10000 <> 15 OR pg_is_in_recovery()
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR inet_server_port() <> 55434
 OR (SELECT system_identifier FROM pg_control_system()) <> 7718798608938556652
 OR NOT EXISTS (SELECT FROM pg_database d JOIN pg_namespace n ON n.nspowner=d.datdba
    WHERE d.datname=current_database() AND d.datdba='tlowner'::regrole AND d.oid<>16384
    AND d.datcollate='C' AND d.datctype='C' AND d.encoding=6 AND n.nspname='torchling_governance')
 OR (SELECT count(*)<>1 OR bool_and(id='tl3-local') IS NOT TRUE FROM public.organization)
 OR (SELECT count(*)<13 OR bool_and(email LIKE '%@example.invalid') IS NOT TRUE FROM public."user")
 THEN RAISE EXCEPTION 'expected verified local Wave 1 clone'; END IF;
END
$target$;

DO $baseline$
BEGIN
 PERFORM torchling_governance.check_workspace_reader();
 PERFORM torchling_governance.check_home_role();
 IF session_user <> 'tlowner' OR has_schema_privilege('rakazo_app','torchling_governance','CREATE')
 OR EXISTS (SELECT FROM pg_roles WHERE rolname='rakazo_app' AND (rolsuper OR rolbypassrls))
 OR EXISTS (SELECT FROM pg_auth_members WHERE member='rakazo_app'::regrole)
 OR NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid='torchling_governance.gov_draft(uuid,text,text,text,jsonb)'::regprocedure
    AND p.proowner='torchling_workspace_reader'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'])
 OR has_any_column_privilege('rakazo_app','torchling_governance.chat_task_grants','INSERT,UPDATE')
 OR has_any_column_privilege('rakazo_app','torchling_governance.chat_dispatch','UPDATE')
 OR has_any_column_privilege('rakazo_app','torchling_governance.router_plans','SELECT,INSERT,UPDATE')
 THEN RAISE EXCEPTION 'unexpected project or route privileges'; END IF;
END
$baseline$;

-- Worker supplies a full xid8. Never treat a recycled 32-bit tuple locker
-- as proof. pg_xact_status validates the epoch before matching the low word.
CREATE OR REPLACE FUNCTION torchling_governance.pi_live_xid(proof text, locker xid)
RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $xid$
DECLARE full_id xid8;
BEGIN
 IF proof !~ '^[1-9][0-9]{0,19}$' THEN RETURN false; END IF;
 full_id:=proof::xid8;
 RETURN full_id::text=proof AND full_id::xid=locker AND pg_xact_status(full_id) IS NOT DISTINCT FROM 'in progress';
EXCEPTION WHEN data_exception THEN RETURN false;
END
$xid$;
REVOKE EXECUTE ON FUNCTION torchling_governance.pi_live_xid(text,xid) FROM PUBLIC,rakazo_app;

-- Only transform the two exact, versioned 01 bodies. Re-running 03 is a no-op
-- for either body. Subtransactions or unprovable locks must fail closed.
DO $upgrade$
DECLARE body text;
BEGIN
 SELECT replace(p.prosrc,chr(13)||chr(10),chr(10)) INTO STRICT body FROM pg_proc p
 WHERE p.oid='torchling_governance.pi_route_plan(jsonb,text,jsonb)'::regprocedure
   AND p.proowner='tlowner'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'];
 IF encode(sha256(convert_to(body,'UTF8')),'hex')='e5670873a2022312852ad1c869a7d11fd0c7ea503db22d453f8b897ecc123d19' THEN
   body:=replace(body,$old$claim !~ '^[1-9][0-9]{0,9}$'$old$,$new$claim !~ '^[1-9][0-9]{0,19}$'$new$);
   body:=replace(body,$old$AND t.xmax::text=claim$old$,$new$AND torchling_governance.pi_live_xid(claim,t.xmax)$new$);
   EXECUTE format('CREATE OR REPLACE FUNCTION torchling_governance.pi_route_plan(ctx jsonb, op text, data jsonb)
      RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS %L',body);
 END IF;
 IF encode(sha256(convert_to(body,'UTF8')),'hex')<>'20e29987745c0a344bafbc8efc9d4f3d920f67529d2072d3e66eb39d62c72a6a'
 THEN RAISE EXCEPTION 'review pi_route_plan before upgrade'; END IF;
END
$upgrade$;
DO $upgrade$
DECLARE body text;
BEGIN
 SELECT replace(p.prosrc,chr(13)||chr(10),chr(10)) INTO STRICT body FROM pg_proc p
 WHERE p.oid='torchling_governance.pi_draft_write_guard()'::regprocedure
   AND p.proowner='tlowner'::regrole AND NOT p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'];
 IF encode(sha256(convert_to(body,'UTF8')),'hex')='ee1184bb44ab47a38950a32e131934172d211e2dc2b98b3e5e52933914c43109' THEN
   body:=replace(body,$old$AND q.xmax=pg_current_xact_id()::xid;$old$,$new$AND q.xmax=pg_current_xact_id()::xid FOR UPDATE OF q NOWAIT;$new$);
   EXECUTE format('CREATE OR REPLACE FUNCTION torchling_governance.pi_draft_write_guard()
      RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS %L',body);
 END IF;
 IF encode(sha256(convert_to(body,'UTF8')),'hex')<>'a92af7dce88cb6deaebee03d7e05617ecdad262b0609e4ac99761e784c8067cf'
 THEN RAISE EXCEPTION 'review pi_draft_write_guard before upgrade'; END IF;
END
$upgrade$;

-- Private predicate reused by the producer triggers and the one-shot binding.
-- gov_draft locks the live user, space, key, project authority, grant, owner,
-- execution hold and, for a public Bot, its appointment. Return no identity.
CREATE OR REPLACE FUNCTION torchling_governance.pi_append_allowed(
 gid uuid, bid text, uid text, sid text, rev bigint, epoch_arg bigint,
 expected_key text, expected_project text, expected_task text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $permit$
DECLARE
 subject record;
 g record;
 op CONSTANT jsonb:='{"resource":"project-draft","tool":"drafts","action":"append"}';
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
    OR nullif(current_setting('app.user_id',true),'') IS DISTINCT FROM uid
    OR nullif(current_setting('app.space_id',true),'') IS DISTINCT FROM sid
    OR num_nonnulls(gid,bid,uid,sid,rev,epoch_arg)<>6 THEN RETURN false; END IF;
 SELECT x.task_id,p.platform_account_id INTO subject
 FROM torchling_governance.project_grants x JOIN torchling_governance.principals p ON p.principal_id=x.principal_id
 WHERE x.grant_id=gid AND p.bot_id=bid;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO g FROM torchling_governance.gov_draft(gid,bid,subject.platform_account_id,subject.task_id,op);
 IF NOT FOUND OR g.reason IS NOT NULL OR g.grant_id IS DISTINCT FROM gid
   OR (g.actor_status='active' AND g.kind IN ('private_ai','temporary_ai','public_ai')
    AND g.status='active' AND g.policy_version='torchling-isolated-draft-v1'
    AND g.revision=rev AND g.revocation_epoch=epoch_arg
    AND g.valid_from<=clock_timestamp() AND g.expires_at>clock_timestamp()
    AND (expected_key IS NULL OR g.platform_account_id=expected_key)
    AND (expected_project IS NULL OR g.project_id=expected_project)
    AND (expected_task IS NULL OR g.task_id=expected_task)
    AND jsonb_typeof(g.operations)='array' AND jsonb_typeof(g.prohibitions)='array') IS NOT TRUE
 THEN RETURN false; END IF;
 RETURN EXISTS (SELECT FROM jsonb_array_elements(g.operations) x WHERE x @> op)
    AND NOT EXISTS (SELECT FROM jsonb_array_elements(g.prohibitions) x WHERE x @> op)
    AND NOT EXISTS (SELECT FROM jsonb_array_elements(g.operations || g.prohibitions) x
      CROSS JOIN unnest(ARRAY['resource','tool','action']) k
      WHERE jsonb_typeof(x->k) IS DISTINCT FROM 'string' OR btrim(x->>k) IN ('','*'));
END
$permit$;
REVOKE ALL ON FUNCTION torchling_governance.pi_append_allowed(uuid,text,text,text,bigint,bigint,text,text,text)
 FROM PUBLIC,rakazo_app;

-- Called between native message/task creation and run insertion. The actor,
-- nonce and prompt hash must match an audited, unconsumed intent. No existing
-- task, bare grant id or unrelated thread may be attached to the intent.
CREATE OR REPLACE FUNCTION torchling_governance.pi_bind_project_dispatch(
 intent uuid, uid text, sid text, bid text, digest text, task text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $bind$
DECLARE d record;
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
    OR nullif(current_setting('app.user_id',true),'') IS DISTINCT FROM uid
    OR nullif(current_setting('app.space_id',true),'') IS DISTINCT FROM sid
    OR num_nonnulls(intent,uid,sid,bid,digest,task)<>6 THEN RETURN false; END IF;
 SELECT x.grant_id,x.revision,x.epoch,x.expires_at INTO d
 FROM torchling_governance.chat_dispatch x
 JOIN torchling_governance.bot_draft_audit a ON a.trace_id=x.id AND a.phase='enqueue'
    AND a.grant_id=x.grant_id AND a.bot_id=x.bot_id AND a.revision=x.revision AND a.epoch=x.epoch
    AND a.reason='DISPATCH_PREPARED' AND a.policy_version='torchling-isolated-draft-v1'
 JOIN public.tasks t ON t.id=task AND t."spaceId"=x.space_id AND t."userId"=x.user_id
    AND t."botId"=x.bot_id AND t.status='queued' AND t.xmin=pg_current_xact_id()::xid
 JOIN public.threads h ON h.id=t."threadId" AND h."spaceId"=t."spaceId" AND h."userId"=t."userId"
    AND h."botId"=t."botId" AND h."groupId" IS NULL AND h."externalConversationId" IS NULL
 JOIN public.messages m ON m."threadId"=h.id AND m.role='user' AND m."authorUserId"=x.user_id
    AND m."clientNonce"='torchling-draft:'||x.id::text AND m."runId" IS NULL AND m.xmin=pg_current_xact_id()::xid
 WHERE x.id=intent AND x.native_task_id IS NULL AND x.expires_at>clock_timestamp()
    AND x.user_id=uid AND x.space_id=sid AND x.bot_id=bid AND x.prompt_digest=digest
    AND NOT EXISTS (SELECT FROM public.runs r WHERE r."taskId"=task)
 FOR UPDATE OF x FOR SHARE OF t,h,m;
 IF NOT FOUND OR NOT torchling_governance.pi_append_allowed(d.grant_id,bid,uid,sid,d.revision,d.epoch,NULL,NULL,NULL)
    OR d.expires_at<=clock_timestamp() THEN RETURN false; END IF;
 INSERT INTO torchling_governance.chat_task_grants(native_task_id,grant_id,revision,epoch)
 VALUES (task,d.grant_id,d.revision,d.epoch);
 UPDATE torchling_governance.chat_dispatch SET native_task_id=task
 WHERE id=intent AND native_task_id IS NULL AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'dispatch expired' USING ERRCODE='42501'; END IF;
 RETURN true;
END
$bind$;
REVOKE ALL ON FUNCTION torchling_governance.pi_bind_project_dispatch(uuid,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.pi_bind_project_dispatch(uuid,text,text,text,text,text) TO rakazo_app;

-- Column writes for existing prepareChatDispatch, enqueueDraft and chatDraftService.
-- Reject forged positive receipts. Denial events confer no ability to run or read.
CREATE OR REPLACE FUNCTION torchling_governance.pi_draft_admit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $admit$
BEGIN
 IF session_user='tlowner' THEN RETURN NEW; END IF;
 IF session_user<>'rakazo_app' OR TG_OP<>'INSERT' OR TG_TABLE_SCHEMA<>'torchling_governance'
 THEN RAISE EXCEPTION 'invalid draft caller' USING ERRCODE='42501'; END IF;
 CASE TG_TABLE_NAME
 WHEN 'chat_dispatch' THEN
   IF NEW.native_task_id IS NULL AND NEW.prompt_digest ~ '^[0-9a-f]{64}$'
      AND NEW.expires_at>clock_timestamp() AND NEW.expires_at<=clock_timestamp()+interval '2 minutes'
      AND torchling_governance.pi_append_allowed(NEW.grant_id,NEW.bot_id,NEW.user_id,NEW.space_id,
        NEW.revision,NEW.epoch,NULL,NULL,NULL) THEN RETURN NEW; END IF;
 WHEN 'bot_draft_jobs' THEN
   IF NEW.state='queued' AND NEW.claim_id IS NULL AND NEW.attempts=0 AND length(NEW.body) BETWEEN 1 AND 8192
      AND torchling_governance.pi_append_allowed(NEW.grant_id,NEW.bot_id,NEW.user_id,NEW.space_id,
        NEW.revision,NEW.epoch,NEW.key_id,NEW.project_id,NEW.task_id) THEN RETURN NEW; END IF;
 WHEN 'bot_draft_audit' THEN
   IF NEW.phase='enqueue' AND NEW.policy_version='torchling-isolated-draft-v1'
      AND current_setting('app.rls_bypass',true)='off'
      AND nullif(current_setting('app.user_id',true),'') IS NOT NULL
      AND nullif(current_setting('app.space_id',true),'') IS NOT NULL AND (
       (NEW.reason='QUEUED' AND EXISTS (SELECT FROM torchling_governance.bot_draft_jobs j
         WHERE j.trace_id=NEW.trace_id AND j.grant_id=NEW.grant_id AND j.bot_id=NEW.bot_id
           AND j.revision=NEW.revision AND j.epoch=NEW.epoch AND j.xmin=pg_current_xact_id()::xid))
       OR (NEW.reason='DISPATCH_PREPARED' AND EXISTS (SELECT FROM torchling_governance.chat_dispatch d
         WHERE d.id=NEW.trace_id AND d.grant_id=NEW.grant_id AND d.bot_id=NEW.bot_id
           AND d.revision=NEW.revision AND d.epoch=NEW.epoch AND d.xmin=pg_current_xact_id()::xid))
       OR (NEW.reason ~ '^[A-Z_]{1,64}$' AND NEW.reason NOT IN ('WRITTEN','QUEUED','DISPATCH_PREPARED','SCOPE_MATCH')
         AND NOT EXISTS(SELECT FROM torchling_governance.bot_draft_jobs j WHERE j.trace_id=NEW.trace_id)
         AND NOT EXISTS(SELECT FROM torchling_governance.chat_dispatch d WHERE d.id=NEW.trace_id))
      ) THEN RETURN NEW; END IF;
 WHEN 'chat_tool_events' THEN
   IF NEW.reason ~ '^[A-Z_]{1,64}$' AND NEW.reason NOT IN ('QUEUED','ALREADY_QUEUED','WRITTEN','SCOPE_MATCH')
      THEN RETURN NEW; END IF;
   IF NEW.tool='project_draft_append' AND NEW.request_digest ~ '^[0-9a-f]{64}$' AND EXISTS (
     SELECT FROM public.runs r JOIN torchling_governance.chat_task_grants b ON b.native_task_id=r."taskId"
      JOIN torchling_governance.chat_dispatch d ON d.native_task_id=b.native_task_id AND d.grant_id=b.grant_id
     WHERE r.id=NEW.run_id AND r."taskId"=NEW.native_task_id AND r."botId"=NEW.bot_id
       AND r."userId"=current_setting('app.user_id',true) AND r."spaceId"=current_setting('app.space_id',true)
       AND r.status='running' AND r."leaseExpiresAt">clock_timestamp() AT TIME ZONE 'UTC'
       AND b.grant_id=NEW.grant_id AND d.user_id=r."userId" AND d.space_id=r."spaceId" AND d.bot_id=r."botId"
       AND ((NEW.reason='QUEUED' AND EXISTS (SELECT FROM torchling_governance.bot_draft_jobs j
         JOIN torchling_governance.bot_draft_audit a ON a.trace_id=j.trace_id AND a.reason='QUEUED' AND a.phase='enqueue'
         WHERE j.trace_id=NEW.trace_id AND j.grant_id=b.grant_id AND j.bot_id=NEW.bot_id AND j.state='queued'
           AND j.revision=b.revision AND j.epoch=b.epoch AND j.xmin=pg_current_xact_id()::xid
           AND encode(sha256(convert_to(j.body,'UTF8')),'hex')=NEW.request_digest))
        OR (NEW.reason='ALREADY_QUEUED' AND EXISTS (SELECT FROM torchling_governance.chat_tool_events e
         WHERE e.run_id=r.id AND e.execution_id=NEW.execution_id AND e.reason='QUEUED'
           AND e.trace_id=NEW.trace_id AND e.request_digest=NEW.request_digest)))
    ) THEN RETURN NEW; END IF;
 END CASE;
 RAISE EXCEPTION 'draft admission rejected' USING ERRCODE='42501';
END
$admit$;
REVOKE ALL ON FUNCTION torchling_governance.pi_draft_admit() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER pi_prepare_guard BEFORE INSERT ON torchling_governance.chat_dispatch
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.pi_draft_admit();
CREATE OR REPLACE TRIGGER pi_enqueue_guard BEFORE INSERT ON torchling_governance.bot_draft_jobs
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.pi_draft_admit();
CREATE OR REPLACE TRIGGER pi_enqueue_audit_guard BEFORE INSERT ON torchling_governance.bot_draft_audit
 FOR EACH ROW WHEN (NEW.phase='enqueue') EXECUTE FUNCTION torchling_governance.pi_draft_admit();
CREATE OR REPLACE TRIGGER pi_audit_guard BEFORE INSERT ON torchling_governance.bot_draft_audit
 FOR EACH ROW WHEN (NEW.phase='write') EXECUTE FUNCTION torchling_governance.pi_draft_write_guard();
CREATE OR REPLACE TRIGGER pi_tool_guard BEFORE INSERT ON torchling_governance.chat_tool_events
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.pi_draft_admit();
GRANT INSERT(id,grant_id,revision,epoch,user_id,bot_id,space_id,prompt_digest,expires_at)
 ON torchling_governance.chat_dispatch TO rakazo_app;
GRANT INSERT(trace_id,grant_id,bot_id,user_id,key_id,space_id,project_id,task_id,revision,epoch,body)
 ON torchling_governance.bot_draft_jobs TO rakazo_app;
GRANT INSERT(trace_id,run_id,execution_id,bot_id,native_task_id,tool,reason,grant_id,request_digest)
 ON torchling_governance.chat_tool_events TO rakazo_app;

DO $verify$
BEGIN
 IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace='torchling_governance'::regnamespace
   AND p.proname IN ('pi_bind_project_dispatch','pi_draft_admit','pi_append_allowed','pi_live_xid','pi_route_plan','pi_draft_write_guard')
   AND p.proowner='tlowner'::regrole AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp']
   AND p.prosecdef=(p.proname IN ('pi_bind_project_dispatch','pi_draft_admit','pi_route_plan'))
   AND has_function_privilege('rakazo_app',p.oid,'EXECUTE')=(p.proname IN ('pi_bind_project_dispatch','pi_route_plan'))
   AND NOT EXISTS (SELECT FROM aclexplode(p.proacl) a WHERE a.grantee<>p.proowner
     AND (a.grantee<>'rakazo_app'::regrole OR a.is_grantable)))<>6 THEN RAISE EXCEPTION 'unexpected dispatch ACL'; END IF;
 PERFORM torchling_governance.check_workspace_reader();
END
$verify$;
COMMIT;
