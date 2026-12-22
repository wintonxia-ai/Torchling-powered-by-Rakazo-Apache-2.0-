-- P4a, DBA only. Existing Wave 5 schema and six specialist roles required.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL search_path=pg_catalog;
DO $prepare$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='tl_w5_base') THEN
    CREATE ROLE tl_w5_base NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='tl_w5_base' AND NOT
      (rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication))
     OR EXISTS (SELECT FROM pg_auth_members WHERE member='tl_w5_base'::regrole)
     OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='tl_w5_seal_session' AND rolcanlogin AND NOT
      (rolinherit OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication))
     OR EXISTS (SELECT FROM pg_auth_members WHERE member='tl_w5_seal_session'::regrole AND admin_option)
     OR pg_has_role('rakazo_app','tl_w5_base','MEMBER')
     OR pg_has_role('rakazo_app','tl_w5_seal_session','MEMBER')
     OR (SELECT count(*) FROM pg_roles WHERE rolname IN (
    'rakazo_w5_seal_closer',
    'rakazo_w5_schedule',
    'rakazo_w5_goal_complete',
    'rakazo_w5_reminder_worker',
    'rakazo_w5_reminder_rebinder',
    'rakazo_w5_replan_coordinator')
       AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)
       AND pg_has_role('tl_w5_seal_session',oid,'MEMBER')
       AND NOT pg_has_role('rakazo_app',oid,'MEMBER')
       AND NOT pg_has_role(oid,'rakazo_app','MEMBER')) <> 6 THEN
    RAISE EXCEPTION 'Unsafe W5 membership or attributes';
  END IF;
END
$prepare$;
-- The grant predicate joins these columns as the specialist, not the pool base.
GRANT USAGE ON SCHEMA torchling_governance TO rakazo_w5_schedule;
GRANT SELECT ("organizationId", "userId", role) ON TABLE public.member TO rakazo_w5_schedule;
GRANT SELECT (id, "deactivatedAt") ON TABLE public."user" TO rakazo_w5_schedule;

-- evolution_legacy is permissive. Restrict both sides of the join independently.
DROP POLICY IF EXISTS narrow_w5_schedule ON public.member;
CREATE POLICY narrow_w5_schedule ON public.member AS RESTRICTIVE FOR SELECT TO rakazo_w5_schedule
 USING (current_setting('app.rls_bypass',true)='off'
   AND nullif(current_setting('app.space_id',true),'') IS NOT NULL
   AND "organizationId"=nullif(current_setting('app.org_id',true),'')
   AND "userId"=nullif(current_setting('app.user_id',true),'')
   AND role IN ('owner','admin','member'));
DROP POLICY IF EXISTS narrow_w5_schedule ON public."user";
CREATE POLICY narrow_w5_schedule ON public."user" AS RESTRICTIVE FOR SELECT TO rakazo_w5_schedule
 USING (current_setting('app.rls_bypass',true)='off'
   AND nullif(current_setting('app.space_id',true),'') IS NOT NULL
   AND id=nullif(current_setting('app.user_id',true),'')
   AND "deactivatedAt" IS NULL
   AND EXISTS (SELECT FROM public.member m
     WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'')
       AND m."userId"="user".id AND m.role IN ('owner','admin','member')));

GRANT USAGE ON SCHEMA public, torchling_governance TO tl_w5_base;
GRANT EXECUTE ON FUNCTION public.app_rls_bypass(),
 torchling_governance.visible_workspaces(text,text),
 torchling_governance.workspace_lead(text,text,text,bigint) TO tl_w5_base;
GRANT SELECT ("userId","organizationId",role) ON public.member TO tl_w5_base;
GRANT SELECT (id,name,"deactivatedAt",timezone) ON public."user" TO tl_w5_base;
GRANT SELECT (id,"spaceId","userId","organizationId",role,"createdAt") ON public.space_members TO tl_w5_base;
GRANT SELECT (id,name,"organizationId","createdByUserId","deletingAt","pausedAt") ON public.spaces TO tl_w5_base;
GRANT SELECT (org,shared) ON torchling_governance.company_workspaces TO tl_w5_base;
GRANT SELECT (org,uid,space) ON torchling_governance.personal_workspaces TO tl_w5_base;
GRANT SELECT (org,id,owner_id,space_id,leader,revision) ON torchling_governance.ai_organizations TO tl_w5_base;
-- visible_workspaces is an invoker and reads workspace_requests.snapshot.
-- This legacy table originally has no RLS. Preserve its existing readers and
-- column-limited insert path, without granting any legacy ACL. Refuse drift.
LOCK TABLE torchling_governance.workspace_requests IN ACCESS EXCLUSIVE MODE;
DO $workspace$
DECLARE
  target regclass := 'torchling_governance.workspace_requests'::regclass;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=target) THEN
    IF EXISTS (SELECT FROM pg_policy WHERE polrelid=target)
       OR EXISTS (
         SELECT FROM pg_roles r JOIN pg_class c ON c.oid=target
          WHERE NOT (r.rolsuper OR r.rolbypassrls OR r.oid=c.relowner)
            AND r.rolname NOT IN ('pg_read_all_data','pg_write_all_data')
            AND ((has_any_column_privilege(r.oid,target,'SELECT') AND r.rolname NOT IN
                   ('rakazo_app','rakazo_w5_goal_complete','torchling_workspace_reader','tl_w5_base'))
              OR (has_any_column_privilege(r.oid,target,'INSERT') AND r.rolname<>'rakazo_app')
              OR has_any_column_privilege(r.oid,target,'UPDATE') OR has_table_privilege(r.oid,target,'DELETE'))
       ) THEN
      RAISE EXCEPTION 'Review workspace_requests ACL or policies before P4';
    END IF;
    CREATE POLICY w5_existing_workspace_select ON torchling_governance.workspace_requests
      FOR SELECT TO rakazo_app,rakazo_w5_goal_complete,torchling_workspace_reader USING (true);
    CREATE POLICY w5_existing_workspace_insert ON torchling_governance.workspace_requests
      FOR INSERT TO rakazo_app WITH CHECK (true);
    ALTER TABLE torchling_governance.workspace_requests ENABLE ROW LEVEL SECURITY;
  ELSIF NOT EXISTS (SELECT FROM pg_policy WHERE polrelid=target AND polname='w5_existing_workspace_select') THEN
    RAISE EXCEPTION 'Review existing workspace_requests row security before P4';
  END IF;
END
$workspace$;
DROP POLICY IF EXISTS narrow_w5_project ON torchling_governance.workspace_requests;
CREATE POLICY narrow_w5_project ON torchling_governance.workspace_requests FOR SELECT TO tl_w5_base
 USING (current_setting('app.rls_bypass',true)='off'
   AND org=nullif(current_setting('app.org_id',true),'')
   AND result_id=nullif(current_setting('app.space_id',true),'')
   AND kind='project' AND state='approved'
   AND (applicant=nullif(current_setting('app.user_id',true),'')
     OR nullif(current_setting('app.user_id',true),'')=ANY(audience)));
GRANT SELECT (org,id,applicant,kind,state,result_id,audience,snapshot,authority_epoch,source)
 ON torchling_governance.workspace_requests TO tl_w5_base;
GRANT SELECT (id,name,"nextRunAt",timezone,"spaceId","updatedAt",active,"userId") ON public.routines TO tl_w5_base;
GRANT SELECT (id,"botId","spaceId","userId") ON public.threads TO tl_w5_base;
GRANT SELECT (id,"spaceId","userId",version,hash) ON public.artifacts TO tl_w5_base;
GRANT SELECT (id,"spaceId","archivedAt") ON public.bots TO tl_w5_base;
GRANT SELECT (org,space_id,work_id,ai_org_id,granted_by,bot_id,leader_revision)
 ON torchling_governance.work_assignments TO tl_w5_base;
-- Legacy pin is owned by tlowner. Restrict to the current actor.
GRANT SELECT (org,space_id,work_id,subject_id,dispatch_id,step_key,bot_id)
 ON torchling_governance.a_context_pin TO tl_w5_base;
DROP POLICY IF EXISTS narrow_w5_pin ON torchling_governance.a_context_pin;
CREATE POLICY narrow_w5_pin ON torchling_governance.a_context_pin FOR SELECT TO tl_w5_base
 USING (org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'')
 AND subject_id=nullif(current_setting('app.user_id',true),'') AND current_setting('app.rls_bypass',true)='off');

-- loadOrder and loadOrderReadOnly project the current row in full. Enumerate
-- current columns so a future addition cannot silently become readable.
GRANT SELECT (org,space_id,id,creator_id,creator_name,confirm_id,preview_revision,preview_digest,default_bot_id,
 reassignment_digest,command_hash,thread_id,message_id,title,objective,scope,deliverable,criteria,lead_bot_id,
 lead_bot_name,reviewer_id,reviewer_name,criteria_version,state,revision,current_delivery_id,created_at,
 updated_at,showcase_archived_at), UPDATE(updated_at) ON torchling_governance.work_orders TO tl_w5_base;
DROP POLICY IF EXISTS narrow_w5_order_lock ON torchling_governance.work_orders;
CREATE POLICY narrow_w5_order_lock ON torchling_governance.work_orders AS RESTRICTIVE FOR UPDATE TO tl_w5_base
 USING (creator_id=nullif(current_setting('app.user_id',true),'')) WITH CHECK (false);
GRANT SELECT (org,space_id,id,work_id,criteria_version,artifact_id,manifest_hash,version)
 ON torchling_governance.work_deliveries TO tl_w5_base;
GRANT SELECT (org,space_id,work_id,criteria_version,decision,delivery_id)
 ON torchling_governance.work_reviews TO tl_w5_base;
GRANT SELECT (org,space_id,id,owner_id,bot_id,status,revision), UPDATE (revision,updated_at)
 ON torchling_governance.goals TO tl_w5_base;

DROP POLICY IF EXISTS narrow_w5_read ON public.member;
CREATE POLICY narrow_w5_read ON public.member AS RESTRICTIVE FOR SELECT TO tl_w5_base
 USING (current_setting('app.rls_bypass',true)='off' AND "organizationId"=nullif(current_setting('app.org_id',true),''));
DROP POLICY IF EXISTS narrow_w5_read ON public.spaces;
CREATE POLICY narrow_w5_read ON public.spaces AS RESTRICTIVE FOR SELECT TO tl_w5_base
 USING (current_setting('app.rls_bypass',true)='off' AND "organizationId"=nullif(current_setting('app.org_id',true),''));
DROP POLICY IF EXISTS narrow_w5_read ON public.space_members;
CREATE POLICY narrow_w5_read ON public.space_members AS RESTRICTIVE FOR SELECT TO tl_w5_base
 USING (current_setting('app.rls_bypass',true)='off' AND "organizationId"=nullif(current_setting('app.org_id',true),''));
DROP POLICY IF EXISTS narrow_w5_read ON public."user";
CREATE POLICY narrow_w5_read ON public."user" AS RESTRICTIVE FOR SELECT TO tl_w5_base
 USING (current_setting('app.rls_bypass',true)='off' AND EXISTS (SELECT 1 FROM public.member m WHERE m."userId"="user".id AND m."organizationId"=nullif(current_setting('app.org_id',true),'')));
DROP POLICY IF EXISTS narrow_w5_read ON public.artifacts;
CREATE POLICY narrow_w5_read ON public.artifacts AS RESTRICTIVE FOR SELECT TO tl_w5_base
 USING (current_setting('app.rls_bypass',true)='off' AND "spaceId"=nullif(current_setting('app.space_id',true),'') AND "userId"=nullif(current_setting('app.user_id',true),''));
DROP POLICY IF EXISTS narrow_w5_read ON public.threads;
CREATE POLICY narrow_w5_read ON public.threads AS RESTRICTIVE FOR SELECT TO tl_w5_base
 USING (current_setting('app.rls_bypass',true)='off' AND "spaceId"=nullif(current_setting('app.space_id',true),'') AND "userId"=nullif(current_setting('app.user_id',true),''));
DROP POLICY IF EXISTS narrow_w5_read ON public.routines;
CREATE POLICY narrow_w5_read ON public.routines AS RESTRICTIVE FOR SELECT TO tl_w5_base
 USING (current_setting('app.rls_bypass',true)='off' AND "spaceId"=nullif(current_setting('app.space_id',true),'') AND "userId"=nullif(current_setting('app.user_id',true),''));
DROP POLICY IF EXISTS narrow_w5_read ON public.bots;
CREATE POLICY narrow_w5_read ON public.bots AS RESTRICTIVE FOR SELECT TO tl_w5_base
 USING (current_setting('app.rls_bypass',true)='off' AND "spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS narrow_w5_read ON torchling_governance.company_workspaces;
CREATE POLICY narrow_w5_read ON torchling_governance.company_workspaces AS RESTRICTIVE FOR SELECT TO tl_w5_base
 USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),''));
DROP POLICY IF EXISTS narrow_w5_read ON torchling_governance.personal_workspaces;
CREATE POLICY narrow_w5_read ON torchling_governance.personal_workspaces AS RESTRICTIVE FOR SELECT TO tl_w5_base
 USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),''));
DROP POLICY IF EXISTS narrow_w5_read ON torchling_governance.ai_organizations;
CREATE POLICY narrow_w5_read ON torchling_governance.ai_organizations AS RESTRICTIVE FOR SELECT TO tl_w5_base
 USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),''));
DROP POLICY IF EXISTS narrow_w5_read ON torchling_governance.work_orders;
CREATE POLICY narrow_w5_read ON torchling_governance.work_orders AS RESTRICTIVE FOR SELECT TO tl_w5_base
 USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'')
 AND (current_setting('app.user_id',true) IN (creator_id,reviewer_id) OR EXISTS (
 SELECT 1 FROM torchling_governance.a_w5_object_grants g WHERE g.org=work_orders.org AND g.space_id=work_orders.space_id
 AND g.object_type='task' AND g.object_id=work_orders.id AND g.grantee_user_id=current_setting('app.user_id',true)
 AND g.revoked_at IS NULL AND g.permission IN ('work_read','work_supplement','work_schedule_write'))));
DROP POLICY IF EXISTS narrow_w5_read ON torchling_governance.work_reviews;
CREATE POLICY narrow_w5_read ON torchling_governance.work_reviews AS RESTRICTIVE FOR SELECT TO tl_w5_base
 USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS narrow_w5_read ON torchling_governance.work_deliveries;
CREATE POLICY narrow_w5_read ON torchling_governance.work_deliveries AS RESTRICTIVE FOR SELECT TO tl_w5_base
 USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS narrow_w5_read ON torchling_governance.work_assignments;
CREATE POLICY narrow_w5_read ON torchling_governance.work_assignments AS RESTRICTIVE FOR SELECT TO tl_w5_base
 USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),''));
-- Goal predicates are copied from migration 09 and remain separate across replay.
DROP POLICY IF EXISTS narrow_w5_goals_read ON torchling_governance.goals;
CREATE POLICY narrow_w5_goals_read ON torchling_governance.goals FOR SELECT TO tl_w5_base
  USING (
    goals.org = nullif(current_setting('app.org_id', true), '')
    AND goals.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND (
      (goals.owner_id = nullif(current_setting('app.user_id', true), '')
        AND EXISTS (
          SELECT 1 FROM torchling_governance.visible_workspaces(goals.org, goals.owner_id) v
          WHERE v.id = goals.space_id AND v.kind IN ('private','ai-organization','project')
        ))
      OR EXISTS (
        SELECT 1 FROM torchling_governance.a_w5_object_grants og
        WHERE og.org = goals.org AND og.space_id = goals.space_id
          AND og.object_type = 'goal' AND og.object_id = goals.id
          AND og.grantee_user_id = nullif(current_setting('app.user_id', true), '')
          AND og.permission IN ('goal_read','goal_evidence_submit','goal_evidence_verify','goal_complete')
          AND og.revoked_at IS NULL
      )
    )
  );
DROP POLICY IF EXISTS narrow_w5_goals_update_manage ON torchling_governance.goals;
CREATE POLICY narrow_w5_goals_update_manage ON torchling_governance.goals FOR UPDATE TO tl_w5_base
  USING (
    goals.org = nullif(current_setting('app.org_id', true), '')
    AND goals.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND goals.owner_id = nullif(current_setting('app.user_id', true), '')
    AND goals.status IN ('active','paused')
    AND EXISTS (
      SELECT 1 FROM torchling_governance.visible_workspaces(goals.org, goals.owner_id) v
      WHERE v.id = goals.space_id AND v.kind IN ('private','ai-organization','project')
    )
  )
  WITH CHECK (
    goals.org = nullif(current_setting('app.org_id', true), '')
    AND goals.space_id = nullif(current_setting('app.space_id', true), '')
    AND current_setting('app.rls_bypass', true) = 'off'
    AND goals.owner_id = nullif(current_setting('app.user_id', true), '')
    AND goals.status IN ('active','paused') AND goals.achieved_at IS NULL
  );
GRANT tl_w5_base TO tl_w5_seal_session;
COMMIT;
