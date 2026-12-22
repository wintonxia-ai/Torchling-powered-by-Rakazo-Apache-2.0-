BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
GRANT SELECT(seq) ON torchling_governance.skill_center_reads TO rakazo_app;

-- Public readers get titles only. Raw spec data is for the actual publishing
-- manager, checked by the existing session-bound spec_control routine.
CREATE OR REPLACE FUNCTION torchling_governance.pi_specs(company text, sid text, publisher_id text, details boolean)
RETURNS TABLE(id uuid,title text,version integer,active boolean,data jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE permission jsonb; manager boolean;
BEGIN
 permission:=torchling_governance.spec_control(company,sid,publisher_id,'permission','{}'::jsonb);
 IF permission IS NULL THEN RETURN; END IF;
 manager:=details AND coalesce((permission->>'manager')::boolean,false);
 RETURN QUERY SELECT b.id,b.title,b.version::integer,b.active,CASE WHEN manager THEN b.payload END
 FROM torchling_governance.bot_specs b WHERE b.publisher=publisher_id AND (b.active OR manager)
 ORDER BY b.active DESC,b.title,b.id;
END
$$;
REVOKE ALL ON FUNCTION torchling_governance.pi_specs(text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.pi_specs(text,text,text,boolean) TO rakazo_app;
ALTER TABLE torchling_governance.bot_specs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS spec_target ON torchling_governance.bot_specs;
CREATE POLICY spec_target ON torchling_governance.bot_specs TO rakazo_app
 USING (EXISTS (SELECT FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId" WHERE b.id=publisher
   AND s.id=current_setting('app.space_id',true) AND torchling_governance.pi_member(s."organizationId",current_setting('app.user_id',true))));
GRANT SELECT(id,title,version,active,publisher) ON torchling_governance.bot_specs TO rakazo_app;

ALTER TABLE torchling_governance.company_voice ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS voice_metadata ON torchling_governance.company_voice;
CREATE POLICY voice_metadata ON torchling_governance.company_voice FOR SELECT TO rakazo_app
 USING (torchling_governance.pi_member(org,current_setting('app.user_id',true)));
GRANT SELECT(org,provider,"voiceId","speechModel") ON torchling_governance.company_voice TO rakazo_app;
CREATE OR REPLACE VIEW torchling_governance.service_voice WITH (security_barrier=true) AS
 SELECT org,provider,"voiceId","speechModel","secretId",ciphertext FROM torchling_governance.company_voice
 WHERE public.app_rls_bypass();
GRANT SELECT ON torchling_governance.service_voice TO rakazo_app;

-- Project authority is a signed service webhook. Keep public keys, identity
-- rows and the source of truth off the application's direct grants.
CREATE OR REPLACE VIEW torchling_governance.service_sources WITH (security_barrier=true) AS
 SELECT project_id,public_key_pem,enabled,version,highest_seen,authority_epoch,owner_id,state,valid_until
 FROM torchling_governance.project_sources WHERE public.app_rls_bypass() WITH CASCADED CHECK OPTION;
CREATE OR REPLACE VIEW torchling_governance.service_owners WITH (security_barrier=true) AS
 SELECT o.project_id,o.external_id,o.human_id FROM torchling_governance.source_owners o
 JOIN torchling_governance.principals p ON p.principal_id=o.human_id
 WHERE p.kind='human' AND p.status='active' AND public.app_rls_bypass() FOR SHARE OF o,p;
GRANT SELECT,UPDATE(version,highest_seen,authority_epoch,owner_id,state,valid_until)
 ON torchling_governance.service_sources TO rakazo_app;
GRANT SELECT ON torchling_governance.service_owners TO rakazo_app;
ALTER TABLE torchling_governance.project_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS service_event ON torchling_governance.project_events;
CREATE POLICY service_event ON torchling_governance.project_events TO rakazo_app USING (public.app_rls_bypass());
GRANT SELECT(event_id,project_id,version,digest),INSERT(event_id,project_id,version,digest,trace_id)
 ON torchling_governance.project_events TO rakazo_app;

-- Existing dispatch admission and locked-job triggers remain mandatory.
DO $draft$
DECLARE t text; pred text;
BEGIN
 FOR t,pred IN SELECT * FROM (VALUES
  ('chat_dispatch','user_id=current_setting(''app.user_id'',true) AND space_id=current_setting(''app.space_id'',true)'),
  ('chat_task_grants','EXISTS (SELECT FROM public.tasks t WHERE t.id=native_task_id
   AND t."userId"=current_setting(''app.user_id'',true) AND t."spaceId"=current_setting(''app.space_id'',true))'),
  ('chat_tool_events','EXISTS (SELECT FROM public.runs r WHERE r.id=run_id AND r."userId"=current_setting(''app.user_id'',true)
   AND r."spaceId"=current_setting(''app.space_id'',true))'),
  ('bot_draft_jobs','user_id=current_setting(''app.user_id'',true) AND (space_id=current_setting(''app.space_id'',true)
    OR key_id=nullif(current_setting(''app.draft_key_id'',true),''''))'),
  ('bot_draft_audit','EXISTS (SELECT FROM torchling_governance.bot_draft_jobs j WHERE j.trace_id=bot_draft_audit.trace_id)'),
  ('project_drafts','EXISTS (SELECT FROM torchling_governance.bot_draft_jobs j WHERE j.trace_id=project_drafts.trace_id
    AND j.key_id=nullif(current_setting(''app.draft_key_id'',true),''''))'),
  ('draft_downloads','EXISTS (SELECT FROM torchling_governance.project_drafts d WHERE d.trace_id=draft_id)'),
  ('draft_attempt_events','false'),
  ('task_access_events','user_id=current_setting(''app.user_id'',true)'),
  ('download_audit','user_id=current_setting(''app.user_id'',true)')
 ) rules(target,condition)
 LOOP
  EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('DROP POLICY IF EXISTS pi_draft ON torchling_governance.%I',t);
  EXECUTE format('CREATE POLICY pi_draft ON torchling_governance.%I TO rakazo_app
   USING (public.app_rls_bypass() OR (current_setting(''app.rls_bypass'',true)=''off'' AND (%s)))',t,pred);
 END LOOP;
END
$draft$;
-- Rejected enqueue and tool attempts can lack an admitted job. Admission
-- triggers still verify their phase, reason, caller and matching dispatch.
DROP POLICY IF EXISTS enqueue_denial ON torchling_governance.bot_draft_audit;
CREATE POLICY enqueue_denial ON torchling_governance.bot_draft_audit FOR INSERT TO rakazo_app
 WITH CHECK (phase='enqueue' AND current_setting('app.rls_bypass',true)='off' AND nullif(current_setting('app.user_id',true),'') IS NOT NULL);
CREATE OR REPLACE VIEW torchling_governance.bound_project_tasks WITH (security_barrier=true) AS
 SELECT g.grant_id,g.project_id,g.task_id FROM torchling_governance.project_grants g
 WHERE public.app_rls_bypass() OR EXISTS (SELECT FROM torchling_governance.chat_task_grants b
   JOIN public.tasks t ON t.id=b.native_task_id WHERE b.grant_id=g.grant_id
    AND t."userId"=current_setting('app.user_id',true) AND t."spaceId"=current_setting('app.space_id',true)
    AND current_setting('app.rls_bypass',true)='off');
GRANT SELECT ON torchling_governance.bound_project_tasks TO rakazo_app;
GRANT SELECT(native_task_id,grant_id) ON torchling_governance.chat_task_grants TO rakazo_app;
GRANT SELECT(id,grant_id,space_id,bot_id,user_id,revision,epoch,native_task_id) ON torchling_governance.chat_dispatch TO rakazo_app;
GRANT SELECT(trace_id,request_digest,run_id,execution_id,reason) ON torchling_governance.chat_tool_events TO rakazo_app;
GRANT SELECT(trace_id,grant_id,bot_id,user_id,key_id,space_id,project_id,task_id,revision,epoch,body,state,queued_at,attempts,claim_id,available_at)
 ON torchling_governance.bot_draft_jobs TO rakazo_app;
GRANT SELECT(trace_id,phase,grant_id,reason) ON torchling_governance.bot_draft_audit TO rakazo_app;
GRANT SELECT(trace_id,attempt) ON torchling_governance.draft_attempt_events TO rakazo_app;
GRANT SELECT(trace_id,body) ON torchling_governance.project_drafts TO rakazo_app;
GRANT SELECT(token_digest,draft_id,expires_at),INSERT(token_digest,draft_id,expires_at) ON torchling_governance.draft_downloads TO rakazo_app;
GRANT INSERT(trace_id,native_task_id,grant_id,user_id,operation,reason) ON torchling_governance.task_access_events TO rakazo_app;
GRANT INSERT(trace_id,user_id,operation,reason,draft_id) ON torchling_governance.download_audit TO rakazo_app;
COMMIT;
