-- The producer and row-lock grants are in 01-runtime. These are the missing
-- reads for the four pollers. Explicit projections keep future columns closed.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '4s';
DO $key$
BEGIN
 IF NOT EXISTS (SELECT FROM rakazo_private.rls_bypass_keys)
    OR has_any_column_privilege('rakazo_app','rakazo_private.rls_bypass_keys','SELECT,INSERT,UPDATE')
 THEN RAISE EXCEPTION 'Expected keyed Worker context'; END IF;
END
$key$;

-- Use native membership instead of trusting a caller-supplied org alone.
-- System polling uses the existing authenticated runAsSystem context.
CREATE FUNCTION torchling_governance.worker_scope(company text, actor text, workspace text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $scope$
 SELECT public.app_rls_bypass() OR (
   current_setting('app.rls_bypass',true)='off'
   AND actor=nullif(current_setting('app.user_id',true),'')
   AND workspace=nullif(current_setting('app.space_id',true),'')
   AND company=coalesce(nullif(current_setting('app.org_id',true),''),company)
   AND EXISTS (SELECT FROM public.spaces s JOIN public.member m ON m."organizationId"=s."organizationId"
     WHERE s.id=workspace AND s."organizationId"=company AND m."userId"=actor))
$scope$;
REVOKE ALL ON FUNCTION torchling_governance.worker_scope(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.worker_scope(text,text,text) TO rakazo_app;

-- A view has no row policies of its own. Keep the admission joins and gate
-- the result before any caller predicate. The underlying table stays private.
CREATE OR REPLACE VIEW torchling_governance.current_private_coordinators
 WITH (security_barrier=true) AS
  SELECT g.* FROM torchling_governance.workflow_coordinators g
  JOIN public.bots b ON b.id=g.bot AND b."spaceId"=g.space_id AND b."userId"=g.owner_id AND b."archivedAt" IS NULL
  JOIN public.spaces s ON s.id=g.space_id AND s."organizationId"=g.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
  JOIN public.member m ON m."organizationId"=g.org AND m."userId"=g.owner_id AND m.role IN ('owner','admin','member')
  JOIN public."user" u ON u.id=g.owner_id AND u."deactivatedAt" IS NULL WHERE g.active
    AND EXISTS (SELECT 1 FROM torchling_governance.private_skill_workspaces h WHERE h.org=g.org AND h.uid=g.owner_id AND h.space=g.space_id AND h.main_bot=g.bot)
    AND torchling_governance.worker_scope(g.org,g.owner_id,g.space_id);

DO $scope$
DECLARE target text;
BEGIN
 FOREACH target IN ARRAY ARRAY['workflow_instances','workflow_releases','workflow_routine_links','workflow_routine_events',
                               'skill_case_runs','task_delegations']
 LOOP
   EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY',target);
   EXECUTE format('ALTER TABLE torchling_governance.%I FORCE ROW LEVEL SECURITY',target);
   -- ALL inherits USING for WITH CHECK. No extra DML rights are granted by the policy.
   EXECUTE format('CREATE POLICY worker_scope ON torchling_governance.%I TO rakazo_app,tlowner
     USING (torchling_governance.worker_scope(org,%I,%I))',target,
     CASE WHEN target LIKE 'workflow%' THEN 'owner_id' ELSE 'uid' END,
     CASE WHEN target LIKE 'workflow%' THEN 'space_id' ELSE 'space' END);
 END LOOP;
END
$scope$;

-- Delegation returns read only the request identity, status and task reference.
ALTER TABLE torchling_governance.engineering_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.engineering_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY worker_request_scope ON torchling_governance.engineering_requests TO rakazo_app,tlowner
 USING (public.app_rls_bypass() OR (
   current_setting('app.rls_bypass',true)='off' AND uid=nullif(current_setting('app.user_id',true),'')
   AND org=coalesce(nullif(current_setting('app.org_id',true),''),org)
   AND EXISTS (SELECT FROM torchling_governance.bot_dm dm WHERE dm.id=conversation
     AND dm.org=engineering_requests.org AND dm.member_id=engineering_requests.uid AND dm.bot=engineering_requests.bot)
   AND EXISTS (SELECT FROM public.member m WHERE m."organizationId"=org AND m."userId"=uid)));

-- workflow-runner.ts selects i.* and locks the current coordinator.
GRANT SELECT(id,org,owner_id,space_id,draft_id,revision,coordinator,grant_revision,state,
  created_at,updated_at,business_task_id,event_version) ON torchling_governance.workflow_instances TO rakazo_app;
GRANT SELECT(org,owner_id,draft_id,revision,definition) ON torchling_governance.workflow_releases TO rakazo_app;
GRANT SELECT(org,owner_id,space_id,bot,revision) ON torchling_governance.current_private_coordinators TO rakazo_app;
-- workflow-routines.ts selects l.* and deduplicates by run and trigger.
GRANT SELECT(org,owner_id,space_id,routine,draft,revision,grant_revision,enabled_since)
 ON torchling_governance.workflow_routine_links TO rakazo_app;
GRANT SELECT(org,native_run,routine,trigger_id,instance) ON torchling_governance.workflow_routine_events TO rakazo_app;
-- skill-case-runner.ts claims by UPDATE ... RETURNING r.*.
GRANT SELECT(id,org,uid,space,bot,skill,version,digest,case_id,state,model,output,sha256,created_at,
 updated_at,native_skill,practice_input,expected_output,evaluation) ON torchling_governance.skill_case_runs TO rakazo_app;
-- delegation-returns.ts uses these in addition to the position lookup columns.
GRANT SELECT(id,executor,kind,engineering_turn,result_message,created_at)
 ON torchling_governance.task_delegations TO rakazo_app;
GRANT SELECT(request_id,conversation,turn_seq,org,bot,uid,state,task_id,terminal_status)
 ON torchling_governance.engineering_requests TO rakazo_app;
COMMIT;
