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

-- Refuse drift instead of repairing cluster roles, ownership, native RLS or grants to the reader.
DO $baseline$
DECLARE rel regclass;
BEGIN
 PERFORM torchling_governance.check_governance_access();
 PERFORM torchling_governance.check_workspace_reader();
 PERFORM torchling_governance.check_home_role();
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rakazo_app' AND rolcanlogin AND NOT
     (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication))
   OR EXISTS (SELECT FROM pg_auth_members WHERE member='rakazo_app'::regrole)
   OR has_schema_privilege('rakazo_app','torchling_governance','CREATE')
   OR has_schema_privilege('rakazo_app','public','CREATE')
   OR has_schema_privilege('rakazo_app','graphile_worker','CREATE')
   OR NOT EXISTS (SELECT FROM rakazo_private.rls_bypass_keys)
   OR has_any_column_privilege('rakazo_app','rakazo_private.rls_bypass_keys','SELECT,INSERT,UPDATE')
   OR NOT EXISTS (SELECT FROM pg_proc WHERE oid='public.app_rls_bypass()'::regprocedure AND prosecdef
      AND proowner='tlowner'::regrole AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'])
 THEN RAISE EXCEPTION 'unexpected role or unkeyed system context'; END IF;
 FOREACH rel IN ARRAY ARRAY['torchling_governance.project_sources'::regclass,'torchling_governance.principals',
  'torchling_governance.rakazo_organization_binding','torchling_governance.dm_review_scope','torchling_governance.router_plans']
 LOOP
   IF has_any_column_privilege('rakazo_app',rel,'SELECT,INSERT,UPDATE,REFERENCES')
      OR has_table_privilege('rakazo_app',rel,'DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'direct access to protected relation'; END IF;
 END LOOP;
 IF EXISTS (SELECT FROM pg_proc p WHERE pronamespace='torchling_governance'::regnamespace
    AND proname IN ('gov_actor','gov_bots','check_workspace_reader','check_governance_access','t47_bind_principal',
      'customer_enroll','customer_append','customer_revoke','customer_quarantine','customer_sweep','customer_release')
    AND has_function_privilege('rakazo_app',p.oid,'EXECUTE'))
 THEN RAISE EXCEPTION 'privileged function exposed'; END IF;
 IF (SELECT count(*) FROM graphile_worker.migrations WHERE id BETWEEN 1 AND 20)<>20
    OR (SELECT max(id) FROM graphile_worker.migrations)<>20
    OR (SELECT count(*) FROM pg_class c JOIN pg_policy p ON p.polrelid=c.oid
        WHERE c.relnamespace='graphile_worker'::regnamespace
        AND c.relname IN ('_private_jobs','_private_tasks','_private_job_queues','_private_known_crontabs')
        AND c.relrowsecurity AND p.polname='rakazo_app_queue' AND p.polroles=ARRAY['rakazo_app'::regrole::oid]
        AND p.polcmd='*' AND p.polpermissive AND pg_get_expr(p.polqual,c.oid)='true'
        AND pg_get_expr(p.polwithcheck,c.oid)='true')<>4
 THEN RAISE EXCEPTION 'expected existing approved queue RLS and Graphile schema 20'; END IF;
END
$baseline$;

-- Model configuration, signed-in admin save, main/backup lookup, per-chat override.
GRANT SELECT(org,base_connection,version,revision),INSERT(org,base_connection,version,revision,updated_by),
 UPDATE(base_connection,version,revision,updated_by,updated_at) ON torchling_governance.router_settings TO rakazo_app;
GRANT SELECT(org,version,source,digest,registered_at),INSERT(org,version,source,digest,registered_by)
 ON torchling_governance.router_versions TO rakazo_app;
GRANT INSERT(org,base_connection,version,revision,actor) ON torchling_governance.router_changes TO rakazo_app;
GRANT SELECT(id,"organizationId",provider,"modelId",label),UPDATE(id) ON torchling_governance.available_router_models TO rakazo_app;
GRANT SELECT(org,membership),INSERT(org,membership),UPDATE(membership) ON torchling_governance.platform_reply_source TO rakazo_app;
GRANT INSERT(org,uid,bot,connection),UPDATE(connection),DELETE ON torchling_governance.chat_reply_choice TO rakazo_app;

-- Runtime decision, role pin, usage and delivery. No debug grant changes.
GRANT INSERT(usage_id,org) ON torchling_governance.usage_record_org TO rakazo_app;
GRANT INSERT(org,uid,space,initiator,thread,parent_run,source_message,executor,kind,plan_version,dispatch_key,task_digest,
 origin_task,executor_space,role_key,role_name,decision,decision_reason),
 UPDATE(decision,decision_reason,sent_message,child_run,result_message,return_run,returned_at,engineering_turn)
 ON torchling_governance.task_delegations TO rakazo_app;
GRANT INSERT(org,uid,space,bot,task,role_key,role_name),UPDATE(skill_manifest) ON torchling_governance.task_role_bindings TO rakazo_app;
GRANT INSERT(org,uid,space,bot,task,run,attempt,phase,provider,model,status,bytes,digest,fields,provenance,parent_run,
 conversation,message_ref,payload_state,payload_sealed,payload_expires,wire_info) ON torchling_governance.provider_dispatch_events TO rakazo_app;
GRANT INSERT(sender,recipient,nonce) ON torchling_governance.main_bot_deliveries TO rakazo_app;
GRANT INSERT(org,revision,version,content,published_by,publisher) ON torchling_governance.enterprise_standard_versions TO rakazo_app;
GRANT INSERT(request_id,conversation,turn_seq,org,bot,uid,target,work_order),
 UPDATE(next_at,tries,task_id,accepted_at,state,gateway_attempt,gateway_attempt_state,gateway_engine,gateway_trace,
 terminal_status,delivery_id,delivery_digest,grant_id,evidence) ON torchling_governance.engineering_requests TO rakazo_app;

-- Runtime can record trials and installations, never import or rewrite packaged skills.
GRANT INSERT(skill,org,uid,space,author_bot,author_run,roles,revision),UPDATE(roles,revision)
 ON torchling_governance.personal_skill_training TO rakazo_app;
GRANT INSERT(id,org,uid,space,bot,skill,version,digest,case_id,native_skill,practice_input,expected_output),
 UPDATE(state,output,model,sha256,updated_at,evaluation) ON torchling_governance.skill_case_runs TO rakazo_app;
GRANT INSERT(org,skill,version,digest,uid,space,bot,run,outcome) ON torchling_governance.skill_center_reads TO rakazo_app;
GRANT INSERT(org,role_key,skill,version,uid,bot,run,task,event,reason) ON torchling_governance.skill_center_role_events TO rakazo_app;
GRANT INSERT(org,skill,version,actor_id,actor_name,action,case_id,result,note,test_run,output_hash,test_evidence)
 ON torchling_governance.skill_center_events TO rakazo_app;
GRANT INSERT(org,skill,version,uid,space,native_id) ON torchling_governance.skill_center_installs TO rakazo_app;
GRANT INSERT(org,skill,version),DELETE ON torchling_governance.skill_center_active TO rakazo_app;
GRANT INSERT(org,role_key,skill,version,mode),UPDATE(version,mode),DELETE ON torchling_governance.skill_center_role_bindings TO rakazo_app;

-- Existing a01_home_guard still owns the admission rules for team/coordinator records.
GRANT UPDATE(charter,revision) ON torchling_governance.ai_organizations TO rakazo_app;
GRANT INSERT(ai_org,author,base_revision,charter),UPDATE(approved_message,approved_at) ON torchling_governance.ai_org_changes TO rakazo_app;
GRANT UPDATE(bot,active,revision,changed_at) ON torchling_governance.workflow_coordinators TO rakazo_app;
GRANT UPDATE(changed_at) ON torchling_governance.current_private_coordinators TO rakazo_app;
GRANT INSERT(id,org,owner_id,space_id,leader,grant_revision,charter_revision,operation,draft_id,revision,fingerprint,business_task,routine),
 UPDATE(approved_message,approved_at) ON torchling_governance.team_workflow_confirmations TO rakazo_app;
-- PostgreSQL requires one UPDATE column even for FOR SHARE. No definition write.
GRANT INSERT(space_id,org,owner_id,draft_id,revision,definition),UPDATE(updated_at) ON torchling_governance.workflow_draft_revisions TO rakazo_app;
GRANT INSERT(space_id,org,owner_id,draft_id,revision,definition),UPDATE(published_at) ON torchling_governance.workflow_releases TO rakazo_app;
GRANT INSERT(org,owner_id,thread,run,draft_id,revision) ON torchling_governance.workflow_design_events TO rakazo_app;
GRANT INSERT(id,org,owner_id,space_id,draft_id,revision,coordinator,grant_revision,state,business_task_id),
 UPDATE(state,updated_at,event_version) ON torchling_governance.workflow_instances TO rakazo_app;
GRANT INSERT(instance,node,state),UPDATE(state,attempt,lease,expires_at,artifact,reason,target,updated_at)
 ON torchling_governance.workflow_node_runs TO rakazo_app;
GRANT INSERT(instance,node,kind,actor,note) ON torchling_governance.workflow_events TO rakazo_app;
GRANT INSERT(id,instance,node,version,label,body,sha256) ON torchling_governance.workflow_artifacts TO rakazo_app;
GRANT INSERT(instance,source,destination,attempt) ON torchling_governance.workflow_returns TO rakazo_app;
GRANT INSERT(instance,node,attempt,request_id,role_key) ON torchling_governance.workflow_engineering_jobs TO rakazo_app;
GRANT INSERT(org,owner_id,space_id,routine,draft,revision,grant_revision),UPDATE(enabled_since),DELETE ON torchling_governance.workflow_routine_links TO rakazo_app;
GRANT INSERT(org,native_run,owner_id,space_id,routine,trigger_id,instance,outcome) ON torchling_governance.workflow_routine_events TO rakazo_app;

-- available_router_models is a read-only catalog. In particular, UPDATE(id)
-- must never give the worker a path to rename a credential-backed connection
-- as the view owner. current_private_coordinators is already a join view.
CREATE OR REPLACE FUNCTION torchling_governance.pi_lock_only()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $guard$
BEGIN
 IF TG_WHEN='INSTEAD OF' OR current_user='rakazo_app' THEN
   RAISE EXCEPTION 'lock-only projection or timestamp' USING ERRCODE='42501';
 END IF;
 RETURN NULL;
END
$guard$;
REVOKE EXECUTE ON FUNCTION torchling_governance.pi_lock_only() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER pi_catalog_lock INSTEAD OF UPDATE ON torchling_governance.available_router_models
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.pi_lock_only();
CREATE OR REPLACE TRIGGER pi_draft_lock BEFORE UPDATE OF updated_at ON torchling_governance.workflow_draft_revisions
 FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.pi_lock_only();
CREATE OR REPLACE TRIGGER pi_release_lock BEFORE UPDATE OF published_at ON torchling_governance.workflow_releases
 FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.pi_lock_only();
CREATE OR REPLACE TRIGGER pi_routine_lock BEFORE UPDATE OF enabled_since ON torchling_governance.workflow_routine_links
 FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.pi_lock_only();

-- export_workflow_event is an invoker trigger, including during ordinary worker execution.
GRANT INSERT(event_id,instance,version,source_event,envelope),UPDATE(disposition,tries,available_at,lease,delivered_at)
 ON torchling_governance.sync_outbox TO rakazo_app;
GRANT INSERT(event_id,actor,reason) ON torchling_governance.sync_replays TO rakazo_app;
GRANT INSERT(org,owner_id,space_id,event_id,idem,task,version,state,payload_hash,disposition) ON torchling_governance.sync_inbox TO rakazo_app;
GRANT INSERT(org,owner_id,space_id,business_task_id),UPDATE(version,business_state,last_event)
 ON torchling_governance.business_task_mirrors TO rakazo_app;

-- Keep the two lookup functions INVOKER. Their public-position arms used to
-- join protected identity tables directly. Only return published role id/name.
CREATE OR REPLACE FUNCTION torchling_governance.pi_public_positions(company text,actor text,workspace text,selected_bot text)
RETURNS TABLE(id text,name text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $positions$
 WITH allowed AS (
   SELECT 1 WHERE session_user='rakazo_app' AND (
     (public.app_rls_bypass() AND EXISTS(SELECT FROM rakazo_private.rls_bypass_keys))
     OR EXISTS (SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
       JOIN public.space_members sm ON sm."userId"=u.id AND sm."organizationId"=m."organizationId"
       JOIN public.spaces s ON s.id=sm."spaceId" AND s."organizationId"=m."organizationId"
       WHERE m."organizationId"=company AND u.id=nullif(current_setting('app.user_id',true),'')
         AND s.id=nullif(current_setting('app.space_id',true),'') AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
         AND ($4 IS NULL OR (actor=u.id AND workspace=s.id))))
 )
 SELECT 'position/'||v.id::text,v.name||' · 第 '||v.revision::text||' 版'
 FROM allowed CROSS JOIN torchling_governance.position_versions v
 JOIN torchling_governance.principals p ON p.principal_id=v.owner_id
 JOIN torchling_governance.rakazo_organization_binding o ON o.organization_id=p.organization_id
 WHERE o.platform_organization_id=company AND $4 IS NULL AND actor IS NULL AND workspace IS NULL
 UNION ALL
 SELECT 'position/'||v.id::text,v.name||' · 第 '||v.revision::text||' 版'
 FROM allowed CROSS JOIN torchling_governance.principals p
 JOIN torchling_governance.rakazo_organization_binding o ON o.organization_id=p.organization_id
 JOIN torchling_governance.public_roster r ON r.principal_id=p.principal_id
 JOIN torchling_governance.position_versions v ON v.id=r.position_id
 WHERE p.bot_id=$4 AND o.platform_organization_id=company AND p.kind='public_ai' AND p.platform='rakazo'
  AND p.status='active' AND torchling_governance.bot_access_workspace(company,actor,$4,workspace) IS NOT NULL
$positions$;
REVOKE ALL ON FUNCTION torchling_governance.pi_public_positions(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.pi_public_positions(text,text,text,text) TO rakazo_app;
DO $projection$
DECLARE rec record; body text; marker text:=E' UNION ALL\n SELECT ''position/''';
BEGIN
 FOR rec IN SELECT * FROM (VALUES
  ('skill_center_bot_roles(orgid text,uid text,spaceid text,botid text)','TABLE(id text)',
   'bce7d779bbc9aee020042dfbc1d346551858b7734e2a4b4d7b28cd2b07007d05',
   'SELECT x.id FROM visible b CROSS JOIN LATERAL torchling_governance.pi_public_positions(orgid,$2,spaceid,b.id) x'),
  ('skill_center_role_catalog(orgid text)','TABLE(id text,name text)',
   '1815e5b7bb702b14c3918f590f5c774a01583bf4e4f15eeed3c166a883c9ffa5',
   'SELECT x.id,x.name FROM torchling_governance.pi_public_positions(orgid,NULL,NULL,NULL) x')
 ) AS f(sig,ret,digest,suffix)
 LOOP
  SELECT replace(p.prosrc,chr(13)||chr(10),chr(10)) INTO STRICT body FROM pg_proc p
   WHERE p.pronamespace='torchling_governance'::regnamespace AND p.proname=split_part(rec.sig,'(',1)
      AND p.proowner='tlowner'::regrole AND NOT p.prosecdef;
  IF encode(sha256(convert_to(body,'UTF8')),'hex')=rec.digest AND strpos(body,marker)>0 THEN
    body:=split_part(body,marker,1)||E' UNION ALL\n '||rec.suffix;
    EXECUTE format('CREATE OR REPLACE FUNCTION torchling_governance.%s RETURNS %s LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS %L',rec.sig,rec.ret,body);
  ELSIF right(body,length(rec.suffix))<>rec.suffix OR body LIKE '%torchling_governance.principals%' THEN
    RAISE EXCEPTION 'review custom skill role lookup before install';
  END IF;
 END LOOP;
END
$projection$;

-- claim, lockedJob, finish and retry in db/src/torchling/bot-drafts.ts.
-- The worker restores its original verified context after the tenant-scoped decision.
-- A claim never changes the payload. An output must exactly match the locked job.
CREATE OR REPLACE FUNCTION torchling_governance.pi_draft_write_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $guard$
DECLARE j torchling_governance.bot_draft_jobs%ROWTYPE;
BEGIN
 IF current_user='tlowner' OR (current_user<>'rakazo_app' AND NOT pg_has_role(current_user,'rakazo_app','USAGE')) THEN RETURN NEW; END IF;
 IF session_user<>'rakazo_app' OR public.app_rls_bypass() IS NOT TRUE THEN
   RAISE EXCEPTION 'trusted draft worker required' USING ERRCODE='42501';
 END IF;
 IF TG_TABLE_NAME='bot_draft_jobs' THEN
   IF OLD.state='queued' AND (
     (NEW.state='queued' AND NEW.body=OLD.body AND NEW.available_at>clock_timestamp() AND (
       (OLD.available_at<=clock_timestamp() AND NEW.claim_id IS NOT NULL AND NEW.claim_id IS DISTINCT FROM OLD.claim_id
        AND NEW.attempts=least(3,OLD.attempts+1))
       OR (NEW.claim_id=OLD.claim_id AND NEW.attempts=OLD.attempts AND EXISTS(
         SELECT FROM torchling_governance.draft_attempt_events e WHERE e.trace_id=OLD.trace_id AND e.attempt=OLD.attempts))))
     OR (NEW.state IN ('denied','written') AND NEW.body IS NULL AND NEW.claim_id=OLD.claim_id
       AND NEW.attempts=OLD.attempts AND NEW.available_at=OLD.available_at AND EXISTS(
         SELECT FROM torchling_governance.bot_draft_audit a WHERE a.trace_id=OLD.trace_id AND a.phase='write'
           AND a.grant_id=OLD.grant_id AND (a.reason='WRITTEN')=(NEW.state='written'))))
   THEN RETURN NEW; END IF;
 ELSE
   SELECT * INTO j FROM torchling_governance.bot_draft_jobs q WHERE q.trace_id=NEW.trace_id AND q.state='queued'
     AND q.claim_id IS NOT NULL AND q.attempts>0 AND q.xmax=pg_current_xact_id()::xid;
   IF FOUND THEN
    CASE TG_TABLE_NAME
     WHEN 'project_drafts' THEN
      IF NEW.project_id=j.project_id AND NEW.task_id=j.task_id AND NEW.body=j.body THEN RETURN NEW; END IF;
     WHEN 'bot_draft_audit' THEN
      IF NEW.phase='write' AND NEW.grant_id=j.grant_id AND NEW.bot_id=j.bot_id
        AND (NEW.reason='WRITTEN')=EXISTS(SELECT FROM torchling_governance.project_drafts d WHERE d.trace_id=j.trace_id)
      THEN RETURN NEW; END IF;
     WHEN 'draft_attempt_events' THEN
      IF NEW.attempt=j.attempts THEN RETURN NEW; END IF;
    END CASE;
   END IF;
 END IF;
 RAISE EXCEPTION 'invalid draft transition' USING ERRCODE='42501';
END
$guard$;
REVOKE EXECUTE ON FUNCTION torchling_governance.pi_draft_write_guard() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER pi_claim_guard BEFORE UPDATE ON torchling_governance.bot_draft_jobs
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.pi_draft_write_guard();
CREATE OR REPLACE TRIGGER pi_output_guard BEFORE INSERT ON torchling_governance.project_drafts
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.pi_draft_write_guard();
CREATE OR REPLACE TRIGGER pi_audit_guard BEFORE INSERT ON torchling_governance.bot_draft_audit
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.pi_draft_write_guard();
CREATE OR REPLACE TRIGGER pi_attempt_guard BEFORE INSERT ON torchling_governance.draft_attempt_events
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.pi_draft_write_guard();
GRANT UPDATE(attempts,claim_id,available_at,state,body) ON torchling_governance.bot_draft_jobs TO rakazo_app;
GRANT INSERT(trace_id,project_id,task_id,body) ON torchling_governance.project_drafts TO rakazo_app;
GRANT INSERT(trace_id,phase,grant_id,bot_id,reason,revision,epoch,policy_version) ON torchling_governance.bot_draft_audit TO rakazo_app;
GRANT INSERT(trace_id,attempt,reason) ON torchling_governance.draft_attempt_events TO rakazo_app;

-- Only the worker's keyed system scope may operate on a currently held attempt.
-- SECURITY DEFINER has no dynamic SQL. Never accept a plan's own actor or skill id as authority.
CREATE OR REPLACE FUNCTION torchling_governance.pi_route_plan(ctx jsonb, op text, data jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $route$
DECLARE
 company text:=ctx->>'org'; actor text:=ctx->>'userId'; workspace text:=ctx->>'spaceId';
 bot_id text:=ctx->>'botId'; run_id text:=ctx->>'runId'; thread_id text:=ctx->>'threadId';
 task_id text:=ctx->>'taskId'; ref text:=ctx->>'messageRef'; claim text:=ctx->>'dmClaimXid';
 is_dm boolean:=ctx->>'publicConversation' IS NOT NULL;
 can_train boolean:=false;
 held boolean:=false;
 result jsonb;
BEGIN
 IF session_user<>'rakazo_app' OR public.app_rls_bypass() IS NOT TRUE
    OR NOT EXISTS (SELECT FROM rakazo_private.rls_bypass_keys)
    OR op IS NULL OR op NOT IN ('read','save','remember','recent')
    OR num_nonnulls(company,actor,workspace,bot_id,run_id,thread_id,task_id,ref)<>8
 THEN RAISE EXCEPTION 'missing trusted execution' USING ERRCODE='42501'; END IF;
 PERFORM FROM public.member m
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN torchling_governance.company_workspaces w ON w.org=m."organizationId"
 JOIN public.spaces s ON s."organizationId"=w.org AND s.id=workspace AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 JOIN public.bots b ON b.id=bot_id AND b."spaceId"=s.id AND b."archivedAt" IS NULL
 WHERE m."organizationId"=company AND m."userId"=actor AND m.role IN ('owner','admin','member')
 FOR SHARE OF m,u,s,b;
 IF NOT FOUND THEN RAISE EXCEPTION 'inactive assignment' USING ERRCODE='42501'; END IF;

 IF is_dm THEN
   -- Different connections hold the DM row and execute Prisma queries. Compare this exact
   -- tuple's single locker with the live application transaction. A concurrent UPDATE,
   -- shared/multiple lockers, an unrelated live xid or a recycled xid cannot substitute.
   IF claim IS NULL OR claim !~ '^[1-9][0-9]{0,9}$' OR ctx->>'publicConversation'<>thread_id
     OR run_id<>thread_id||':'||ref OR task_id<>run_id OR ctx->>'leaseRun' IS NOT NULL
     OR op NOT IN ('read','save')
   THEN RAISE EXCEPTION 'invalid turn claim' USING ERRCODE='42501'; END IF;
   PERFORM FROM torchling_governance.bot_dm d
    JOIN torchling_governance.public_bot_catalog cat ON cat.org=d.org AND cat.bot=d.bot AND cat.space=workspace
    JOIN public.bots b ON b.id=cat.bot
    JOIN public.computers pc ON pc.id=b."computerId" AND pc."spaceId"=workspace AND pc.scope='dedicated' AND pc."scopeKey"='bot:'||b.id
    LEFT JOIN torchling_governance.representative_posts p ON p.bot=b.id
    LEFT JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=company AND w.result_id=b.id AND w.state='approved'
    WHERE d.id::text=thread_id AND d.org=company AND d.bot=bot_id AND d.member_id=actor
      AND (p.recipients IS NULL OR actor=ANY(p.recipients) OR w.applicant=actor)
    FOR SHARE OF d,pc;
   IF NOT FOUND THEN RAISE EXCEPTION 'invalid turn scope' USING ERRCODE='42501'; END IF;
   BEGIN
     PERFORM FROM torchling_governance.bot_dm_turn t
       WHERE t.seq::text=ref AND t.conversation::text=thread_id AND t.state='pending'
       FOR KEY SHARE NOWAIT;
   EXCEPTION WHEN lock_not_available THEN held:=true;
   END;
   IF NOT held OR NOT EXISTS (
     SELECT FROM torchling_governance.bot_dm_turn t
     JOIN pg_stat_activity a ON a.backend_xid=t.xmax AND a.datname=current_database()
       AND a.usename=session_user AND a.pid<>pg_backend_pid()
     JOIN pg_locks l ON l.pid=a.pid AND l.locktype='transactionid' AND l.transactionid=t.xmax
       AND l.mode='ExclusiveLock' AND l.granted
     WHERE t.seq::text=ref AND t.conversation::text=thread_id AND t.state='pending' AND t.answer IS NULL
       AND t.model_connection IS NULL AND t.xmax::text=claim
       AND EXISTS (SELECT FROM pg_locks x WHERE x.pid=a.pid AND x.relation=t.tableoid AND x.mode='RowShareLock' AND x.granted)
       AND NOT EXISTS (SELECT FROM pg_locks x WHERE x.pid=a.pid AND x.relation=t.tableoid AND x.mode='RowExclusiveLock' AND x.granted)
       AND NOT EXISTS (SELECT FROM torchling_governance.bot_dm_turn prev WHERE prev.conversation=t.conversation AND prev.seq<t.seq AND prev.state='pending'))
   THEN RAISE EXCEPTION 'turn lock not held' USING ERRCODE='42501'; END IF;
 ELSE
   SELECT r.trigger='user' AND h."groupId" IS NULL AND h."externalConversationId" IS NULL
     AND b."userId"=actor AND EXISTS (SELECT FROM torchling_governance.private_skill_workspaces pw
       WHERE pw.org=company AND pw.uid=actor AND pw.space=workspace)
   INTO can_train
   FROM public.runs r
   JOIN public.attempts a ON a."runId"=r.id AND a.fence=r."leaseFence" AND a.status='running'
   JOIN public.tasks t ON t.id=r."taskId" AND t."spaceId"=workspace AND t."userId"=actor AND t."botId"=bot_id AND t."threadId"=thread_id
   JOIN public.threads h ON h.id=t."threadId" AND h."spaceId"=workspace AND h."userId"=actor AND h."botId"=bot_id
   JOIN public.bots b ON b.id=bot_id
   JOIN public.space_members sm ON sm."spaceId"=workspace AND sm."userId"=actor
   WHERE r.id=run_id AND r."spaceId"=workspace AND r."userId"=actor AND r."botId"=bot_id
    AND r."threadId"=thread_id AND r."taskId"=task_id AND r.status='running'
    AND r.trigger IN ('user','messaging','bot_message','follow_up')
    AND ctx->>'leaseRun'=r.id AND r."leaseOwner"=ctx->>'leaseOwner' AND r."leaseFence"::text=ctx->>'leaseFence'
    AND r."leaseExpiresAt">clock_timestamp() AT TIME ZONE 'UTC' AND claim IS NULL
    AND coalesce(r."sourceMessageId",r."taskId")=ref
    AND (r."sourceMessageId" IS NULL OR EXISTS (SELECT FROM public.messages msg
         WHERE msg.id=ref AND msg."threadId"=thread_id AND (r.trigger<>'user' OR
           (msg.role='user' AND (msg."authorUserId" IS NULL OR msg."authorUserId"=actor)))))
   FOR SHARE OF r,a,t,h,sm;
   IF NOT FOUND THEN RAISE EXCEPTION 'live run lease required' USING ERRCODE='42501'; END IF;
 END IF;

 IF op IN ('remember','recent') AND can_train IS NOT TRUE THEN
   RAISE EXCEPTION 'private training required' USING ERRCODE='42501';
 END IF;
 IF op='recent' THEN
   SELECT jsonb_build_object('id',n.id,'name',n.name) INTO result
   FROM public.messages m
   JOIN public.messages prev ON prev."threadId"=m."threadId" AND prev.seq=m.seq-1 AND prev.role='bot'
   JOIN torchling_governance.router_plans p ON p.run_key=prev."runId" AND p.conversation=m."threadId"
   JOIN torchling_governance.personal_skill_training tr ON tr.org=p.org AND tr.uid=p.member_id AND tr.space=p.space
     AND tr.author_bot=p.bot AND tr.skill=p.plan->>'personalSkillId'
   JOIN public.agent_skills n ON n.id=tr.skill AND n."userId"=actor AND n."spaceId"=workspace
     AND n.source='user' AND n."organizationId" IS NULL AND NOT n."allSpaces"
   WHERE m.id=ref AND m."threadId"=thread_id AND m.role='user'
     AND p.org=company AND p.member_id=actor AND p.bot=bot_id AND p.space=workspace
     AND NOT EXISTS (SELECT FROM public.agent_skill_spaces ss WHERE ss."skillId"=n.id);
   RETURN result;
 ELSIF op='remember' THEN
   UPDATE torchling_governance.router_plans p SET plan=p.plan||jsonb_build_object('personalSkillId',data->>'skill')
    FROM torchling_governance.personal_skill_training tr JOIN public.agent_skills n ON n.id=tr.skill
    WHERE p.org=company AND p.run_key=run_id AND p.member_id=actor AND p.space=workspace AND p.bot=bot_id
      AND p.task=task_id AND p.conversation=thread_id AND p.message_ref=ref
      AND p.plan->>'skillAction'=data->>'action' AND data->>'action' IN ('create','revise','practice','inspect')
      AND (NOT p.plan?'personalSkillId' OR p.plan->>'personalSkillId'=n.id)
      AND tr.org=company AND tr.uid=actor AND tr.space=workspace AND tr.author_bot=bot_id
      AND (data->>'action'<>'create' OR tr.author_run=run_id)
      AND n.id=data->>'skill' AND n."userId"=actor AND n."spaceId"=workspace AND n.source='user'
      AND n."organizationId" IS NULL AND NOT n."allSpaces"
      AND NOT EXISTS (SELECT FROM public.agent_skill_spaces ss WHERE ss."skillId"=n.id);
   IF NOT FOUND THEN RAISE EXCEPTION 'unverified private skill' USING ERRCODE='42501'; END IF;
   RETURN 'true'::jsonb;
 ELSIF op='save' THEN
   IF jsonb_typeof(data->'plan') IS DISTINCT FROM 'object' OR data->'plan'?'personalSkillId'
     OR (data->'plan'->>'status' IN ('ready','clarify','blocked','coordinate')) IS NOT TRUE
     OR NOT EXISTS (SELECT FROM torchling_governance.router_versions v WHERE v.org IN ('',company)
       AND v.version=data->>'version' AND v.digest=data->>'digest'
       AND v.digest=encode(sha256(convert_to(v.source,'UTF8')),'hex'))
   THEN RAISE EXCEPTION 'invalid route proposal' USING ERRCODE='42501'; END IF;
   INSERT INTO torchling_governance.router_plans(org,run_key,bot,member_id,space,conversation,task,message_ref,
     version,digest,revision,classifier,executor,plan)
   VALUES(company,run_id,bot_id,actor,workspace,thread_id,task_id,ref,data->>'version',data->>'digest',
      (data->>'revision')::integer,data->>'classifier',data->>'executor',data->'plan')
   ON CONFLICT(org,run_key) DO NOTHING;
 END IF;
 SELECT p.plan INTO result FROM torchling_governance.router_plans p
 WHERE p.org=company AND p.run_key=run_id AND p.member_id=actor AND p.bot=bot_id AND p.space=workspace
   AND p.conversation=thread_id AND p.task=task_id AND p.message_ref=ref;
 IF op='save' AND NOT FOUND THEN RAISE EXCEPTION 'route collision' USING ERRCODE='42501'; END IF;
 RETURN result;
END
$route$;
REVOKE ALL ON FUNCTION torchling_governance.pi_route_plan(jsonb,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.pi_route_plan(jsonb,text,jsonb) TO rakazo_app;
DO $verify$
BEGIN
 IF (SELECT count(*) FROM pg_proc p WHERE oid IN ('torchling_governance.pi_route_plan(jsonb,text,jsonb)'::regprocedure,
     'torchling_governance.pi_public_positions(text,text,text,text)'::regprocedure)
     AND p.proowner='tlowner'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp']
     AND has_function_privilege('rakazo_app',p.oid,'EXECUTE')
     AND NOT EXISTS (SELECT FROM aclexplode(p.proacl) a WHERE a.grantee<>p.proowner
       AND (a.grantee<>'rakazo_app'::regrole OR a.is_grantable)))<>2 THEN RAISE EXCEPTION 'unsafe projection function'; END IF;
 PERFORM torchling_governance.check_workspace_reader();
END
$verify$;
COMMIT;
