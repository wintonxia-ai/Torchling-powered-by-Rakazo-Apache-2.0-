BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
GRANT SELECT(updated_at) ON torchling_governance.workflow_node_runs TO rakazo_app;

-- Preserve the restricted identity tables. Project only published attributes
-- that the role picker, task planner, approver directory and bot catalog need.
CREATE OR REPLACE VIEW torchling_governance.published_positions WITH (security_barrier=true) AS
 SELECT v.id,v.responsibilities,v.exclusions,v.deliverables
 FROM torchling_governance.position_versions v
 JOIN torchling_governance.principals p ON p.principal_id=v.owner_id
 JOIN torchling_governance.rakazo_organization_binding o ON o.organization_id=p.organization_id
 WHERE public.app_rls_bypass() OR torchling_governance.pi_member(o.platform_organization_id,current_setting('app.user_id',true));
CREATE OR REPLACE VIEW torchling_governance.eligible_approvers WITH (security_barrier=true) AS
 SELECT p.principal_id,p.person_id FROM torchling_governance.appointment_people p
 JOIN torchling_governance.principals a USING(principal_id)
 JOIN torchling_governance.rakazo_organization_binding o ON o.organization_id=a.organization_id
 WHERE p.enabled AND p.mandate='summer' AND torchling_governance.pi_member(o.platform_organization_id,current_setting('app.user_id',true));
CREATE OR REPLACE VIEW torchling_governance.excluded_runtime_bots WITH (security_barrier=true) AS
 SELECT p.bot_id FROM torchling_governance.principals p JOIN public.bots b ON b.id=p.bot_id
 WHERE p.platform='rakazo' AND (p.kind='public_ai' OR p.status<>'active')
   AND b."spaceId"=current_setting('app.space_id',true) AND b."userId"=current_setting('app.user_id',true)
   AND current_setting('app.rls_bypass',true)='off';
GRANT SELECT ON torchling_governance.published_positions,torchling_governance.eligible_approvers,
 torchling_governance.excluded_runtime_bots TO rakazo_app;

-- Do not add a permissive policy on top of the legacy PUBLIC policies.
-- Extra column access must also satisfy a restrictive predicate.
DROP POLICY IF EXISTS personal_changes ON torchling_governance.ai_org_changes;
CREATE POLICY personal_changes ON torchling_governance.ai_org_changes AS RESTRICTIVE TO rakazo_app
 USING (public.app_rls_bypass() OR EXISTS (SELECT FROM torchling_governance.ai_organizations a
  WHERE a.id=ai_org AND a.owner_id=author AND torchling_governance.pi_member(a.org,author)));
GRANT SELECT(id,ai_org,author,base_revision,charter,created_at,approved_at,approved_message)
 ON torchling_governance.ai_org_changes TO rakazo_app;
GRANT SELECT(created_at) ON torchling_governance.ai_organizations TO rakazo_app;
DROP POLICY IF EXISTS own_organization ON torchling_governance.ai_organizations;
CREATE POLICY own_organization ON torchling_governance.ai_organizations AS RESTRICTIVE FOR SELECT TO rakazo_app
 USING (public.app_rls_bypass() OR torchling_governance.pi_member(org,owner_id));
-- Row locking stays inside the filtered view. Provisioning forbids membership UPDATE.
CREATE OR REPLACE VIEW torchling_governance.locked_team_leaders WITH (security_barrier=true) AS
 SELECT am.ai_org,am.bot FROM torchling_governance.ai_org_members am
 JOIN torchling_governance.ai_organizations a ON a.id=am.ai_org AND a.leader=am.bot
 WHERE public.app_rls_bypass() OR torchling_governance.pi_member(a.org,a.owner_id) FOR SHARE OF am;
GRANT SELECT(ai_org,bot) ON torchling_governance.locked_team_leaders TO rakazo_app;
DROP POLICY IF EXISTS applicant_audience ON torchling_governance.workspace_requests;
CREATE POLICY applicant_audience ON torchling_governance.workspace_requests FOR UPDATE TO rakazo_app
 USING (state='approved' AND torchling_governance.pi_member(org,applicant))
 WITH CHECK (kind='project' AND state='approved' AND torchling_governance.pi_member(org,applicant));
GRANT UPDATE(audience) ON torchling_governance.workspace_requests TO rakazo_app;

DROP POLICY IF EXISTS work_ledger ON torchling_governance.work_review_events;
CREATE POLICY work_ledger ON torchling_governance.work_review_events FOR SELECT TO rakazo_app
 USING (torchling_governance.pi_member(org,current_setting('app.user_id',true))
   AND space_id=current_setting('app.space_id',true)
   AND EXISTS (SELECT FROM torchling_governance.work_orders w WHERE w.id=work_review_events.work_id
    AND w.org=work_review_events.org AND w.space_id=work_review_events.space_id
    AND current_setting('app.user_id',true) IN (w.creator_id,w.reviewer_id)));
GRANT SELECT(ordinal,event_id,org,space_id,work_id,delivery_id,kind,late,resolves,expected_revision,revision,occurred_at)
 ON torchling_governance.work_review_events TO rakazo_app;
GRANT SELECT(org,uid,bot,conversation,channel,entries,excluded) ON torchling_governance.workbench_exclusions TO rakazo_app;

-- Company-scoped configuration, personal installations and skill history.
DO $org$
DECLARE t text; restriction text;
BEGIN
 FOREACH t IN ARRAY ARRAY['usage_record_org','model_cny_rate','company_approval_rule','company_review_mode',
   'skill_center_versions','skill_center_guides','skill_center_active','skill_center_events',
   'skill_center_role_bindings','skill_center_reads','skill_center_installs','bot_role_proposals','directory_credentials']
 LOOP
  restriction:=CASE t
   WHEN 'bot_role_proposals' THEN ' AND status=''published'''
   WHEN 'skill_center_reads' THEN ' AND uid=current_setting(''app.user_id'',true) AND space=current_setting(''app.space_id'',true)'
   WHEN 'skill_center_installs' THEN ' AND (uid=current_setting(''app.user_id'',true) OR torchling_governance.pi_member(org,current_setting(''app.user_id'',true),true))'
   WHEN 'directory_credentials' THEN ' AND uid=current_setting(''app.user_id'',true)'
   ELSE '' END;
  EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('DROP POLICY IF EXISTS pi_org_read ON torchling_governance.%I',t);
  EXECUTE format('CREATE POLICY pi_org_read ON torchling_governance.%I %s FOR SELECT TO rakazo_app
    USING (public.app_rls_bypass() OR (torchling_governance.pi_member(org,current_setting(''app.user_id'',true))%s))',
   t,CASE WHEN t='skill_center_installs' THEN 'AS RESTRICTIVE' ELSE '' END,restriction);
  IF t IN ('company_approval_rule','company_review_mode','skill_center_active','skill_center_role_bindings') THEN
   EXECUTE format('DROP POLICY IF EXISTS pi_admin_write ON torchling_governance.%I',t);
   EXECUTE format('CREATE POLICY pi_admin_write ON torchling_governance.%I TO rakazo_app
    USING (torchling_governance.pi_member(org,current_setting(''app.user_id'',true),true))',t);
  END IF;
 END LOOP;
END
$org$;
DROP POLICY IF EXISTS usage_append ON torchling_governance.usage_record_org;
CREATE POLICY usage_append ON torchling_governance.usage_record_org FOR INSERT TO rakazo_app
 WITH CHECK (public.app_rls_bypass() OR torchling_governance.pi_member(org,current_setting('app.user_id',true)));
DROP POLICY IF EXISTS recorded_use ON torchling_governance.skill_center_reads;
CREATE POLICY recorded_use ON torchling_governance.skill_center_reads FOR INSERT TO rakazo_app
 WITH CHECK (torchling_governance.worker_scope(org,uid,space));
DROP POLICY IF EXISTS skill_action ON torchling_governance.skill_center_events;
CREATE POLICY skill_action ON torchling_governance.skill_center_events FOR INSERT TO rakazo_app
 WITH CHECK (torchling_governance.pi_member(org,actor_id,action IN ('approved','rejected','activated','disabled')));
DROP POLICY IF EXISTS personal_directory ON torchling_governance.directory_credentials;
CREATE POLICY personal_directory ON torchling_governance.directory_credentials TO rakazo_app
 USING (torchling_governance.pi_member(org,uid));
GRANT SELECT(org,usage_id) ON torchling_governance.usage_record_org TO rakazo_app;
GRANT SELECT(org,provider,model,starts_at,ends_at,input,output,cache_read,cache_write)
 ON torchling_governance.model_cny_rate TO rakazo_app;
GRANT SELECT(org,id,effect,"matchKind","matchValue","createdAt"), INSERT(org,effect,"matchKind","matchValue"),
 UPDATE(effect,"matchValue"),DELETE ON torchling_governance.company_approval_rule TO rakazo_app;
GRANT SELECT(org,enabled,"skipApprovals"),INSERT(org,enabled,"skipApprovals"),UPDATE(enabled,"skipApprovals")
 ON torchling_governance.company_review_mode TO rakazo_app;
GRANT SELECT(org,skill,version,digest,package) ON torchling_governance.skill_center_versions TO rakazo_app;
GRANT SELECT(org,skill,version) ON torchling_governance.skill_center_active TO rakazo_app;
GRANT SELECT(org,digest,title,content,imported_at) ON torchling_governance.skill_center_guides TO rakazo_app;
GRANT SELECT(seq,org,skill,version,actor_id,actor_name,action,case_id,result,note,created_at,test_run,output_hash,test_evidence)
 ON torchling_governance.skill_center_events TO rakazo_app;
GRANT SELECT(org,skill,version,uid,space,bot,run,outcome,created_at) ON torchling_governance.skill_center_reads TO rakazo_app;
GRANT SELECT(org,skill,version,uid,space,native_id) ON torchling_governance.skill_center_installs TO rakazo_app;
GRANT SELECT(org,role_key,skill,version,mode) ON torchling_governance.skill_center_role_bindings TO rakazo_app;
GRANT SELECT(org,id,duties,status,definition) ON torchling_governance.bot_role_proposals TO rakazo_app;
GRANT SELECT(org,uid,id,name,created_at,revoked_at),INSERT(org,uid,name,digest),UPDATE(revoked_at)
 ON torchling_governance.directory_credentials TO rakazo_app;
-- A bearer lookup has no tenant context yet. Never expose credential digests.
CREATE OR REPLACE FUNCTION torchling_governance.pi_directory_owner(company text, proof text)
RETURNS TABLE(org text,uid text) LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT k.org,k.uid FROM torchling_governance.directory_credentials k
 JOIN public.member m ON m."organizationId"=k.org AND m."userId"=k.uid
 JOIN public."user" u ON u.id=k.uid WHERE k.digest=proof AND k.revoked_at IS NULL
 AND k.org=company AND m.role IN ('owner','admin','member') AND u."deactivatedAt" IS NULL FOR SHARE OF k,m,u
$$;
REVOKE ALL ON FUNCTION torchling_governance.pi_directory_owner(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.pi_directory_owner(text,text) TO rakazo_app;
COMMIT;
