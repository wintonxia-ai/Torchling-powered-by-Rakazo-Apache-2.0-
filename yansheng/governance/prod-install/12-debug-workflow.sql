BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;

-- A NOLOGIN definer owns debug_session. The login may inspect its own active
-- grant, never initialize, edit or reactivate a grant with table DML.
ALTER TABLE torchling_governance.bot_debug_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.bot_debug_grants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS personal_debug ON torchling_governance.bot_debug_grants;
CREATE POLICY personal_debug ON torchling_governance.bot_debug_grants FOR SELECT TO rakazo_app,tlowner
 USING (active AND (public.app_rls_bypass() OR (torchling_governance.pi_member(org,uid)
   AND EXISTS (SELECT FROM torchling_governance.private_skill_workspaces h
    WHERE h.org=bot_debug_grants.org AND h.uid=bot_debug_grants.uid
      AND h.space=current_setting('app.space_id',true)))));
DROP POLICY IF EXISTS debug_session_owner ON torchling_governance.bot_debug_grants;
CREATE POLICY debug_session_owner ON torchling_governance.bot_debug_grants TO torchling_workspace_reader
 USING (torchling_governance.pi_member(org,uid))
 WITH CHECK (torchling_governance.pi_member(org,uid) AND active);
-- An email array supplied by a caller is not authority to self-issue a grant.
DROP POLICY IF EXISTS approve_debug ON torchling_governance.bot_debug_grants;
CREATE POLICY approve_debug ON torchling_governance.bot_debug_grants AS RESTRICTIVE FOR INSERT TO torchling_workspace_reader
 WITH CHECK (torchling_governance.pi_member(org,uid,true) OR EXISTS (SELECT FROM torchling_governance.bot_debug_grants d
   WHERE d.org=bot_debug_grants.org AND d.uid=bot_debug_grants.uid AND d.active));
ALTER VIEW torchling_governance.active_bot_debuggers SET (security_barrier=true);
GRANT SELECT(org,uid) ON torchling_governance.active_bot_debuggers TO rakazo_app;
GRANT SELECT(org,uid,active,can_view_payload,capture_id,capture_thread,capture_after_seq,capture_rounds,capture_until)
 ON torchling_governance.bot_debug_grants TO rakazo_app;

-- Require a live member for the existing worker policies as well. System
-- polls still use the authenticated key, never the bypass flag alone.
CREATE OR REPLACE FUNCTION torchling_governance.worker_scope(company text, actor text, workspace text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $scope$
 SELECT public.app_rls_bypass() OR (workspace=nullif(current_setting('app.space_id',true),'')
   AND torchling_governance.pi_member(company,actor))
$scope$;
DROP POLICY IF EXISTS personal_home ON torchling_governance.personal_workspaces;
CREATE POLICY personal_home ON torchling_governance.personal_workspaces AS RESTRICTIVE FOR SELECT TO rakazo_app
 USING (public.app_rls_bypass() OR torchling_governance.pi_member(org,uid));
CREATE OR REPLACE VIEW torchling_governance.private_skill_workspaces WITH (security_barrier=true) AS
 SELECT org,uid,space,main_bot FROM torchling_governance.personal_workspaces
 WHERE current_user<>'rakazo_app' OR public.app_rls_bypass() OR torchling_governance.pi_member(org,uid)
 UNION ALL
 SELECT org,owner_id,space_id,leader FROM torchling_governance.ai_organizations
 WHERE current_user<>'rakazo_app' OR public.app_rls_bypass() OR torchling_governance.pi_member(org,owner_id);
DROP POLICY IF EXISTS private_exclusions ON torchling_governance.workbench_exclusions;
CREATE POLICY private_exclusions ON torchling_governance.workbench_exclusions AS RESTRICTIVE FOR SELECT TO rakazo_app
 USING (public.app_rls_bypass() OR torchling_governance.pi_member(org,uid));

-- A tenant collector can seal only a live, eligible turn of the same bot.
ALTER POLICY dispatch_record ON torchling_governance.provider_dispatch_events
 WITH CHECK (public.app_rls_bypass() OR (torchling_governance.worker_scope(org,uid,space)
   AND EXISTS (SELECT FROM public.bots b WHERE b.id=bot AND b."spaceId"=space
     AND b."userId"=uid AND b."archivedAt" IS NULL)
   AND EXISTS (SELECT FROM torchling_governance.active_bot_debuggers g
     WHERE (g.org,g.uid)=(provider_dispatch_events.org,provider_dispatch_events.uid))
   AND (payload_sealed IS NULL OR (payload_state='captured'
    AND payload_expires BETWEEN now() AND now()+interval '24 hours'
    AND torchling_governance.debug_capture_id(org,uid,space,coalesce(parent_run,run),conversation,message_ref) IS NOT NULL))));

-- Separate the metadata projection from the retention columns. The owner of
-- the barrier view is itself subject to FORCE. Never reveal an expired sealed
-- value or a value outside the active capture's conversation and turn window.
DROP POLICY IF EXISTS debug_projection ON torchling_governance.provider_dispatch_events;
CREATE POLICY debug_projection ON torchling_governance.provider_dispatch_events FOR SELECT TO tlowner
 USING (torchling_governance.pi_member(org,uid) AND space=current_setting('app.space_id',true));
CREATE OR REPLACE VIEW torchling_governance.personal_debug_events WITH (security_barrier=true) AS
 SELECT e.org,e.uid,e.space,e.bot,e.task,e.run,e.parent_run,e.conversation,e.message_ref,e.attempt,
        e.phase,e.provider,e.model,e.status,e.bytes,e.digest,e.fields,e.provenance,e.wire_info,e.at,
        e.payload_state,e.payload_expires,
        CASE WHEN d.can_view_payload AND d.capture_until>clock_timestamp() AND e.payload_expires>clock_timestamp()
          AND e.payload_state='captured' AND d.capture_id=torchling_governance.debug_capture_id(
            e.org,e.uid,e.space,coalesce(e.parent_run,e.run),e.conversation,e.message_ref)
        THEN e.payload_sealed END AS payload_sealed
 FROM torchling_governance.provider_dispatch_events e
 JOIN torchling_governance.bot_debug_grants d USING(org,uid)
 JOIN public.bots b ON b.id=e.bot AND b."spaceId"=e.space AND b."userId"=e.uid AND b."archivedAt" IS NULL
 WHERE d.active AND e.space=current_setting('app.space_id',true)
   AND torchling_governance.pi_member(e.org,e.uid);
REVOKE ALL ON torchling_governance.personal_debug_events FROM PUBLIC,rakazo_app;
GRANT SELECT ON torchling_governance.personal_debug_events TO rakazo_app;

DROP POLICY IF EXISTS debug_action ON torchling_governance.bot_debug_accesses;
CREATE POLICY debug_action ON torchling_governance.bot_debug_accesses FOR INSERT TO rakazo_app
 WITH CHECK (torchling_governance.pi_member(org,uid) AND space=current_setting('app.space_id',true)
  AND length(btrim(reason)) BETWEEN 1 AND 500 AND result IN ('allowed','denied','unavailable')
  AND ((operation='positionDebug' AND reason IN ('management','bubble') AND run IS NOT NULL
       AND result<>'unavailable' AND attempt IS NULL AND (torchling_governance.pi_member(org,uid,true)
         OR EXISTS (SELECT FROM torchling_governance.bot_debug_grants d
           WHERE d.org=bot_debug_accesses.org AND d.uid=bot_debug_accesses.uid AND d.active
             AND d.capture_id IS NOT NULL AND d.capture_until>clock_timestamp())))
    OR (operation IN ('view','start','stop','detail','copy','export','search','transcript')
       AND (operation NOT IN ('detail','copy','export','search') OR attempt IS NOT NULL)
       AND EXISTS (SELECT FROM torchling_governance.bot_debug_grants d
         WHERE d.org=bot_debug_accesses.org AND d.uid=bot_debug_accesses.uid AND d.active
          AND (result='denied' OR operation='view' OR d.can_view_payload)))));

-- Existing worker_scope is keyed for system work. Scope tenant access to a
-- live native membership and the selected space as well.
DO $work$
DECLARE t text; predicate text;
BEGIN
 FOR t,predicate IN SELECT * FROM (VALUES
  ('workflow_draft_revisions','torchling_governance.worker_scope(org,owner_id,space_id)'),
  ('team_workflow_confirmations','torchling_governance.worker_scope(org,owner_id,space_id)'),
  ('workflow_coordinators','torchling_governance.worker_scope(org,owner_id,space_id)'),
  ('business_task_mirrors','torchling_governance.worker_scope(org,owner_id,space_id)'),
  ('sync_inbox','torchling_governance.worker_scope(org,owner_id,space_id)'),
  ('sync_replays','EXISTS (SELECT FROM torchling_governance.sync_outbox o WHERE o.event_id=sync_replays.event_id
    AND (public.app_rls_bypass() OR actor=current_setting(''app.user_id'',true)))'),
  ('workflow_design_events','public.app_rls_bypass() OR (torchling_governance.pi_member(org,owner_id)
    AND EXISTS (SELECT FROM public.threads t WHERE t.id=workflow_design_events.thread
      AND t."spaceId"=current_setting(''app.space_id'',true) AND t."userId"=owner_id))')
 ) rules(target,condition)
 UNION ALL SELECT x,'EXISTS (SELECT FROM torchling_governance.workflow_instances i WHERE i.id=instance)'
 FROM unnest(ARRAY['workflow_node_runs','workflow_artifacts','workflow_engineering_jobs','workflow_returns',
   'workflow_events','sync_outbox']) x
 LOOP
  EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE torchling_governance.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('DROP POLICY IF EXISTS runtime_work ON torchling_governance.%I',t);
  EXECUTE format('CREATE POLICY runtime_work ON torchling_governance.%I TO rakazo_app,tlowner USING (%s)',t,predicate);
 END LOOP;
END
$work$;
GRANT SELECT(space_id,published_at) ON torchling_governance.workflow_releases TO rakazo_app;
GRANT SELECT(org,owner_id,draft_id,revision,definition,updated_at,space_id) ON torchling_governance.workflow_draft_revisions TO rakazo_app;
GRANT SELECT(org,owner_id,thread,run,draft_id,revision,created_at) ON torchling_governance.workflow_design_events TO rakazo_app;
GRANT SELECT(sequence,instance,node,kind,actor,note,created_at) ON torchling_governance.workflow_events TO rakazo_app;
GRANT SELECT(instance,node,state,attempt,lease,expires_at,artifact,reason,target) ON torchling_governance.workflow_node_runs TO rakazo_app;
GRANT SELECT(id,instance,node,version,label,body,sha256) ON torchling_governance.workflow_artifacts TO rakazo_app;
GRANT SELECT(instance,source,destination,attempt) ON torchling_governance.workflow_returns TO rakazo_app;
GRANT SELECT(instance,node,attempt,request_id,role_key) ON torchling_governance.workflow_engineering_jobs TO rakazo_app;
GRANT SELECT(owner_id,space_id,outcome,at) ON torchling_governance.workflow_routine_events TO rakazo_app;
GRANT SELECT(id,org,owner_id,space_id,leader,grant_revision,charter_revision,operation,draft_id,revision,
 fingerprint,business_task,routine,created_at,expires_at,approved_message) ON torchling_governance.team_workflow_confirmations TO rakazo_app;
GRANT SELECT(org,owner_id,space_id,business_task_id,version,business_state) ON torchling_governance.business_task_mirrors TO rakazo_app;
GRANT SELECT(event_id,instance,version,source_event,envelope,disposition,tries,lease,available_at,delivered_at)
 ON torchling_governance.sync_outbox TO rakazo_app;
GRANT SELECT(org,owner_id,space_id,event_id,idem,payload_hash,disposition) ON torchling_governance.sync_inbox TO rakazo_app;
-- Existing worker projections include RETURNING q.* and the saved delegation.
GRANT SELECT(parent_run,source_message,sent_message,child_run,returned_at,plan_version,dispatch_key,task_digest,
 origin_task,executor_space,role_key,role_name,decision,decision_reason) ON torchling_governance.task_delegations TO rakazo_app;
GRANT SELECT(target,tries,next_at,delivery_id,delivery_digest,evidence,created_at,work_order,grant_id,accepted_at,
 gateway_attempt,gateway_attempt_state,gateway_engine,gateway_trace),INSERT(state)
 ON torchling_governance.engineering_requests TO rakazo_app;
ALTER VIEW torchling_governance.current_workflow_engineering_jobs SET (security_barrier=true);
GRANT SELECT(request_id,workflow_state) ON torchling_governance.current_workflow_engineering_jobs TO rakazo_app;

-- The original role catalogs have tenant identifiers, but no caller filter.
-- Keep their original OIDs as private dependencies and expose scoped wrappers.
DO $roles$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['workflow_engineering_roles','workflow_node_engineering_roles']
 LOOP
  IF to_regclass('torchling_governance.pi_'||t) IS NULL THEN
   EXECUTE format('ALTER VIEW torchling_governance.%I RENAME TO %I',t,'pi_'||t);
  END IF;
  EXECUTE format('REVOKE ALL ON torchling_governance.%I FROM PUBLIC,rakazo_app','pi_'||t);
  EXECUTE format('CREATE OR REPLACE VIEW torchling_governance.%I WITH (security_barrier=true) AS
    SELECT org,uid,home,bot,bot_name,role_key,role_name,task_capabilities FROM torchling_governance.%I
    WHERE torchling_governance.worker_scope(org,uid,home)',t,'pi_'||t);
  EXECUTE format('GRANT SELECT(org,uid,home,bot,bot_name,role_key,role_name,task_capabilities)
    ON torchling_governance.%I TO rakazo_app',t);
 END LOOP;
END
$roles$;

-- Inactive revisions must remain visible for compare-and-swap. No direct
-- coordinator SELECT, including for ON CONFLICT or a lock-only statement.
CREATE OR REPLACE VIEW torchling_governance.own_coordinator WITH (security_barrier=true) AS
 SELECT org,owner_id,space_id,bot,active,revision FROM torchling_governance.workflow_coordinators
 WHERE torchling_governance.worker_scope(org,owner_id,space_id);
GRANT SELECT ON torchling_governance.own_coordinator TO rakazo_app;
CREATE OR REPLACE FUNCTION torchling_governance.pi_coordinate(company text, actor text, workspace text,
 candidate text, enabled boolean, expected integer) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NOT (torchling_governance.pi_member(company,actor) IS TRUE AND workspace=current_setting('app.space_id',true)
   AND EXISTS (SELECT FROM torchling_governance.private_skill_workspaces p JOIN public.bots b ON b.id=p.main_bot
    WHERE (p.org,p.uid,p.space,p.main_bot)=(company,actor,workspace,candidate) AND b."archivedAt" IS NULL
     AND b."userId"=actor AND b."spaceId"=workspace))
 THEN RETURN false; END IF;
 INSERT INTO torchling_governance.workflow_coordinators AS c(org,owner_id,space_id,bot,active,revision)
 SELECT company,actor,workspace,candidate,enabled,1 WHERE expected=0 OR EXISTS (
   SELECT FROM torchling_governance.workflow_coordinators x
   WHERE (x.org,x.owner_id,x.space_id,x.revision)=(company,actor,workspace,expected))
 ON CONFLICT(org,owner_id,space_id) DO UPDATE SET bot=excluded.bot,active=excluded.active,
    revision=c.revision+1,changed_at=now() WHERE c.revision=expected;
 RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION torchling_governance.pi_coordinate(text,text,text,text,boolean,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.pi_coordinate(text,text,text,text,boolean,integer) TO rakazo_app;
COMMIT;
