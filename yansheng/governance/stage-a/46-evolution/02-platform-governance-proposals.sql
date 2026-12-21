-- PG15. Install after 46-evolution/01 as the controlled schema administrator.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='5s';
ALTER TABLE torchling_governance.a_evolution_proposals ALTER COLUMN ai_org_id DROP NOT NULL,
 ADD COLUMN IF NOT EXISTS scope_kind text NOT NULL DEFAULT 'ai_org',
 ADD COLUMN IF NOT EXISTS admin_epoch bigint CHECK (admin_epoch>=1),
 DROP CONSTRAINT IF EXISTS a_evolution_proposals_kind_check;
ALTER TABLE torchling_governance.a_evolution_proposals ADD CONSTRAINT a_evolution_proposals_kind_check CHECK (
 (kind='enterprise_standard')=(admin_epoch IS NOT NULL) AND (
 (scope_kind='ai_org' AND ai_org_id IS NOT NULL AND kind IN ('workflow','skill','member_bot','position','org_charter')) OR
 (scope_kind='personal_home' AND ((ai_org_id IS NULL AND kind IN ('create_ai_org','enterprise_standard')) OR (ai_org_id IS NOT NULL AND kind='org_charter')))));
CREATE UNIQUE INDEX IF NOT EXISTS evolution_proposals_home_idem ON torchling_governance.a_evolution_proposals(org,space_id,owner_id,idempotency_key) WHERE scope_kind='personal_home';
CREATE UNIQUE INDEX IF NOT EXISTS evolution_proposals_scope ON torchling_governance.a_evolution_proposals(org,space_id,scope_kind,id);
CREATE UNIQUE INDEX IF NOT EXISTS evolution_event_recipient ON torchling_governance.a_event(org,space_id,recipient_ref,event_id);
ALTER TABLE torchling_governance.a_evolution_decisions ALTER COLUMN ai_org_id DROP NOT NULL,
 ADD COLUMN IF NOT EXISTS scope_kind text NOT NULL DEFAULT 'ai_org',
 ADD COLUMN IF NOT EXISTS proposal_kind text CHECK(proposal_kind IN ('workflow','skill','member_bot','position','create_ai_org','org_charter','enterprise_standard')),
 ADD COLUMN IF NOT EXISTS charter_content_digest text CHECK(charter_content_digest ~ '^[0-9a-f]{64}$'),
 ADD COLUMN IF NOT EXISTS standard_target_revision integer,
 ADD COLUMN IF NOT EXISTS standard_target_version text,
 ADD COLUMN IF NOT EXISTS standard_target_enabled boolean,
 ADD COLUMN IF NOT EXISTS standard_content_digest text CHECK(standard_content_digest ~ '^[0-9a-f]{64}$'),
 DROP CONSTRAINT IF EXISTS a_evolution_decisions_org_space_id_ai_org_id_proposal_id_fkey,
 DROP CONSTRAINT IF EXISTS evolution_parent, DROP CONSTRAINT IF EXISTS evolution_scope_check, DROP CONSTRAINT IF EXISTS evolution_event_scope;
ALTER TABLE torchling_governance.a_evolution_decisions
 ADD CONSTRAINT evolution_scope_check CHECK((scope_kind='ai_org' AND ai_org_id IS NOT NULL) OR (scope_kind='personal_home' AND proposal_kind IS NOT NULL)),
 ADD CONSTRAINT evolution_parent FOREIGN KEY(org,space_id,scope_kind,proposal_id) REFERENCES torchling_governance.a_evolution_proposals(org,space_id,scope_kind,id) ON DELETE RESTRICT,
 ADD CONSTRAINT evolution_event_scope FOREIGN KEY(org,space_id,actor_id,audit_event_id) REFERENCES torchling_governance.a_event(org,space_id,recipient_ref,event_id) ON DELETE RESTRICT NOT VALID;
ALTER TABLE torchling_governance.a_evolution_rollout DROP CONSTRAINT IF EXISTS a_evolution_rollout_allowed_kinds_check;
ALTER TABLE torchling_governance.a_evolution_rollout ADD CONSTRAINT a_evolution_rollout_allowed_kinds_check CHECK(allowed_kinds <@ ARRAY['workflow','skill','member_bot','position','org_charter']::text[]);
GRANT SELECT(org,space) ON torchling_governance.personal_workspaces TO tl_stage_a_migrator;
GRANT SELECT(main_bot) ON torchling_governance.personal_workspaces TO rakazo_stage_a_evolution;
GRANT SELECT(kind) ON torchling_governance.ai_organizations TO rakazo_app, rakazo_stage_a_evolution;
GRANT SELECT(request_id),UPDATE(charter,revision) ON torchling_governance.ai_organizations TO rakazo_stage_a_evolution;
REVOKE UPDATE(id) ON torchling_governance.ai_organizations FROM rakazo_stage_a_evolution;
CREATE TABLE IF NOT EXISTS torchling_governance.a_governance_rollout (
 org text NOT NULL,space_id text NOT NULL,enabled boolean NOT NULL DEFAULT false,
 allowed_kinds text[] NOT NULL DEFAULT ARRAY['create_ai_org','org_charter','enterprise_standard']::text[],
 updated_by text NOT NULL,updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org,space_id),CHECK(allowed_kinds <@ ARRAY['create_ai_org','org_charter','enterprise_standard']::text[]));
CREATE TABLE IF NOT EXISTS torchling_governance.a_enterprise_admin_epochs (
 org text NOT NULL,user_id text NOT NULL,epoch bigint NOT NULL DEFAULT 1 CHECK(epoch>=1),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(org,user_id));
ALTER TABLE torchling_governance.a_governance_rollout OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_governance_rollout ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_governance_rollout FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_governance_rollout FROM PUBLIC,rakazo_stage_a_billing,rakazo_app, rakazo_stage_a_evolution;
REVOKE DELETE ON torchling_governance.a_governance_rollout FROM tl_stage_a_migrator;
GRANT SELECT ON torchling_governance.a_governance_rollout TO rakazo_app, rakazo_stage_a_evolution;
ALTER TABLE torchling_governance.a_enterprise_admin_epochs OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_enterprise_admin_epochs ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_enterprise_admin_epochs FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_enterprise_admin_epochs FROM PUBLIC,rakazo_stage_a_billing,rakazo_app, rakazo_stage_a_evolution;
REVOKE DELETE ON torchling_governance.a_enterprise_admin_epochs FROM tl_stage_a_migrator;
GRANT SELECT ON torchling_governance.a_enterprise_admin_epochs TO rakazo_app, rakazo_stage_a_evolution;
DROP POLICY IF EXISTS governance_read ON torchling_governance.a_governance_rollout;
CREATE POLICY governance_read ON torchling_governance.a_governance_rollout FOR SELECT TO rakazo_app, rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND EXISTS(SELECT FROM torchling_governance.personal_workspaces h WHERE h.org=nullif(current_setting('app.org_id',true),'') AND h.uid=nullif(current_setting('app.user_id',true),'') AND h.space=nullif(current_setting('app.space_id',true),'')));
DROP POLICY IF EXISTS governance_operate ON torchling_governance.a_governance_rollout;
CREATE POLICY governance_operate ON torchling_governance.a_governance_rollout FOR ALL TO tl_stage_a_migrator USING (true) WITH CHECK (EXISTS(SELECT FROM torchling_governance.personal_workspaces h WHERE h.org=a_governance_rollout.org AND h.space=a_governance_rollout.space_id));
GRANT INSERT(org,user_id,epoch,updated_at),UPDATE(epoch,updated_at) ON torchling_governance.a_enterprise_admin_epochs TO rakazo_app;
DROP POLICY IF EXISTS epoch_read ON torchling_governance.a_enterprise_admin_epochs;
CREATE POLICY epoch_read ON torchling_governance.a_enterprise_admin_epochs FOR SELECT TO rakazo_app, rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='on' OR (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND user_id=nullif(current_setting('app.user_id',true),'')));
DROP POLICY IF EXISTS epoch_system_insert ON torchling_governance.a_enterprise_admin_epochs;
CREATE POLICY epoch_system_insert ON torchling_governance.a_enterprise_admin_epochs FOR INSERT TO rakazo_app WITH CHECK (current_setting('app.rls_bypass',true)='on' AND epoch>=2);
DROP POLICY IF EXISTS epoch_system_update ON torchling_governance.a_enterprise_admin_epochs;
CREATE POLICY epoch_system_update ON torchling_governance.a_enterprise_admin_epochs FOR UPDATE TO rakazo_app USING (current_setting('app.rls_bypass',true)='on') WITH CHECK (current_setting('app.rls_bypass',true)='on' AND epoch>=2);
DROP POLICY IF EXISTS epoch_migrator ON torchling_governance.a_enterprise_admin_epochs;
CREATE POLICY epoch_migrator ON torchling_governance.a_enterprise_admin_epochs FOR ALL TO tl_stage_a_migrator USING (true) WITH CHECK (true);
-- Keep ownership checks independent of the charter write policy, including under row locks.
CREATE OR REPLACE VIEW torchling_governance.evolution_owned_targets WITH (security_barrier=true) AS
 SELECT a.id,a.org,a.space_id,a.owner_id,a.is_default FROM torchling_governance.ai_organizations a
 WHERE current_setting('app.rls_bypass',true)='off' AND a.org=nullif(current_setting('app.org_id',true),'')
 AND a.owner_id=nullif(current_setting('app.user_id',true),'')
 AND (a.space_id=nullif(current_setting('app.space_id',true),'') OR EXISTS(SELECT FROM torchling_governance.personal_workspaces h
 WHERE h.org=a.org AND h.uid=a.owner_id AND h.space=nullif(current_setting('app.space_id',true),'')));
ALTER VIEW torchling_governance.evolution_owned_targets OWNER TO tlowner;
REVOKE ALL ON torchling_governance.evolution_owned_targets FROM PUBLIC;
GRANT SELECT ON torchling_governance.evolution_owned_targets TO rakazo_app,rakazo_stage_a_evolution;
DROP POLICY IF EXISTS evolution_read ON torchling_governance.a_evolution_proposals;
CREATE POLICY evolution_read ON torchling_governance.a_evolution_proposals FOR SELECT TO rakazo_app, rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND a_evolution_proposals.org=nullif(current_setting('app.org_id',true),'') AND a_evolution_proposals.space_id=nullif(current_setting('app.space_id',true),'') AND a_evolution_proposals.owner_id=nullif(current_setting('app.user_id',true),'')
 AND ((a_evolution_proposals.scope_kind='ai_org' AND EXISTS(SELECT FROM torchling_governance.evolution_owned_targets a
 WHERE a.id=a_evolution_proposals.ai_org_id AND a.org=a_evolution_proposals.org AND a.owner_id=a_evolution_proposals.owner_id AND a.space_id=a_evolution_proposals.space_id
 AND (NOT a.is_default OR EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin'))))) OR
 (a_evolution_proposals.scope_kind='personal_home' AND EXISTS(SELECT FROM torchling_governance.personal_workspaces h
 WHERE h.org=a_evolution_proposals.org AND h.space=a_evolution_proposals.space_id AND h.uid=a_evolution_proposals.owner_id AND h.main_bot=a_evolution_proposals.proposer_bot_id)
 AND (a_evolution_proposals.kind<>'org_charter' OR EXISTS(SELECT FROM torchling_governance.evolution_owned_targets a
 WHERE a.id=a_evolution_proposals.ai_org_id AND a.org=a_evolution_proposals.org AND a.owner_id=a_evolution_proposals.owner_id AND (NOT a.is_default OR EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin')))))
 AND (a_evolution_proposals.kind<>'enterprise_standard' OR (EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin')) AND a_evolution_proposals.admin_epoch=coalesce((SELECT ep.epoch FROM torchling_governance.a_enterprise_admin_epochs ep WHERE ep.org=nullif(current_setting('app.org_id',true),'') AND ep.user_id=nullif(current_setting('app.user_id',true),'')),1))))));
DROP POLICY IF EXISTS evolution_pending ON torchling_governance.a_evolution_proposals;
CREATE POLICY evolution_pending ON torchling_governance.a_evolution_proposals FOR INSERT TO rakazo_app WITH CHECK (a_evolution_proposals.state='pending' AND current_setting('app.rls_bypass',true)='off' AND a_evolution_proposals.org=nullif(current_setting('app.org_id',true),'') AND a_evolution_proposals.space_id=nullif(current_setting('app.space_id',true),'') AND a_evolution_proposals.owner_id=nullif(current_setting('app.user_id',true),'')
 AND ((a_evolution_proposals.scope_kind='ai_org' AND EXISTS(SELECT FROM torchling_governance.evolution_owned_targets a
 WHERE a.id=a_evolution_proposals.ai_org_id AND a.org=a_evolution_proposals.org AND a.owner_id=a_evolution_proposals.owner_id AND a.space_id=a_evolution_proposals.space_id
 AND (NOT a.is_default OR EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin'))))) OR
 (a_evolution_proposals.scope_kind='personal_home' AND EXISTS(SELECT FROM torchling_governance.personal_workspaces h
 WHERE h.org=a_evolution_proposals.org AND h.space=a_evolution_proposals.space_id AND h.uid=a_evolution_proposals.owner_id AND h.main_bot=a_evolution_proposals.proposer_bot_id)
 AND (a_evolution_proposals.kind<>'org_charter' OR EXISTS(SELECT FROM torchling_governance.evolution_owned_targets a
 WHERE a.id=a_evolution_proposals.ai_org_id AND a.org=a_evolution_proposals.org AND a.owner_id=a_evolution_proposals.owner_id AND (NOT a.is_default OR EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin')))))
 AND (a_evolution_proposals.kind<>'enterprise_standard' OR (EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin')) AND a_evolution_proposals.admin_epoch=coalesce((SELECT ep.epoch FROM torchling_governance.a_enterprise_admin_epochs ep WHERE ep.org=nullif(current_setting('app.org_id',true),'') AND ep.user_id=nullif(current_setting('app.user_id',true),'')),1))))));
DROP POLICY IF EXISTS evolution_close ON torchling_governance.a_evolution_proposals;
CREATE POLICY evolution_close ON torchling_governance.a_evolution_proposals FOR UPDATE TO rakazo_stage_a_evolution USING (a_evolution_proposals.state='pending' AND current_setting('app.rls_bypass',true)='off' AND a_evolution_proposals.org=nullif(current_setting('app.org_id',true),'') AND a_evolution_proposals.space_id=nullif(current_setting('app.space_id',true),'') AND a_evolution_proposals.owner_id=nullif(current_setting('app.user_id',true),'')
 AND ((a_evolution_proposals.scope_kind='ai_org' AND EXISTS(SELECT FROM torchling_governance.evolution_owned_targets a
 WHERE a.id=a_evolution_proposals.ai_org_id AND a.org=a_evolution_proposals.org AND a.owner_id=a_evolution_proposals.owner_id AND a.space_id=a_evolution_proposals.space_id
 AND (NOT a.is_default OR EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin'))))) OR
 (a_evolution_proposals.scope_kind='personal_home' AND EXISTS(SELECT FROM torchling_governance.personal_workspaces h
 WHERE h.org=a_evolution_proposals.org AND h.space=a_evolution_proposals.space_id AND h.uid=a_evolution_proposals.owner_id AND h.main_bot=a_evolution_proposals.proposer_bot_id)
 AND (a_evolution_proposals.kind<>'org_charter' OR EXISTS(SELECT FROM torchling_governance.evolution_owned_targets a
 WHERE a.id=a_evolution_proposals.ai_org_id AND a.org=a_evolution_proposals.org AND a.owner_id=a_evolution_proposals.owner_id AND (NOT a.is_default OR EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin')))))
 AND (a_evolution_proposals.kind<>'enterprise_standard' OR (EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin')) AND a_evolution_proposals.admin_epoch=coalesce((SELECT ep.epoch FROM torchling_governance.a_enterprise_admin_epochs ep WHERE ep.org=nullif(current_setting('app.org_id',true),'') AND ep.user_id=nullif(current_setting('app.user_id',true),'')),1)))))) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND a_evolution_proposals.org=nullif(current_setting('app.org_id',true),'') AND a_evolution_proposals.space_id=nullif(current_setting('app.space_id',true),'') AND a_evolution_proposals.owner_id=nullif(current_setting('app.user_id',true),'')
 AND ((a_evolution_proposals.scope_kind='ai_org' AND EXISTS(SELECT FROM torchling_governance.evolution_owned_targets a
 WHERE a.id=a_evolution_proposals.ai_org_id AND a.org=a_evolution_proposals.org AND a.owner_id=a_evolution_proposals.owner_id AND a.space_id=a_evolution_proposals.space_id
 AND (NOT a.is_default OR EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin'))))) OR
 (a_evolution_proposals.scope_kind='personal_home' AND EXISTS(SELECT FROM torchling_governance.personal_workspaces h
 WHERE h.org=a_evolution_proposals.org AND h.space=a_evolution_proposals.space_id AND h.uid=a_evolution_proposals.owner_id AND h.main_bot=a_evolution_proposals.proposer_bot_id)
 AND (a_evolution_proposals.kind<>'org_charter' OR EXISTS(SELECT FROM torchling_governance.evolution_owned_targets a
 WHERE a.id=a_evolution_proposals.ai_org_id AND a.org=a_evolution_proposals.org AND a.owner_id=a_evolution_proposals.owner_id AND (NOT a.is_default OR EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin')))))
 AND (a_evolution_proposals.kind<>'enterprise_standard' OR (EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin')) AND a_evolution_proposals.admin_epoch=coalesce((SELECT ep.epoch FROM torchling_governance.a_enterprise_admin_epochs ep WHERE ep.org=nullif(current_setting('app.org_id',true),'') AND ep.user_id=nullif(current_setting('app.user_id',true),'')),1)))))
 AND (a_evolution_proposals.state IN ('expired','revoked','superseded') OR EXISTS(SELECT FROM torchling_governance.a_evolution_decisions d
 WHERE d.proposal_id=a_evolution_proposals.id AND d.org=a_evolution_proposals.org AND d.space_id=a_evolution_proposals.space_id AND d.scope_kind=a_evolution_proposals.scope_kind AND d.decision=a_evolution_proposals.state)));
DROP POLICY IF EXISTS evolution_revoke_demoted_read ON torchling_governance.a_evolution_proposals;
CREATE POLICY evolution_revoke_demoted_read ON torchling_governance.a_evolution_proposals FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND a_evolution_proposals.org=nullif(current_setting('app.org_id',true),'') AND a_evolution_proposals.space_id=nullif(current_setting('app.space_id',true),'') AND a_evolution_proposals.owner_id=nullif(current_setting('app.user_id',true),'') AND a_evolution_proposals.scope_kind='personal_home' AND a_evolution_proposals.kind='enterprise_standard'
 AND (NOT EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin')) OR a_evolution_proposals.admin_epoch<coalesce((SELECT ep.epoch FROM torchling_governance.a_enterprise_admin_epochs ep WHERE ep.org=nullif(current_setting('app.org_id',true),'') AND ep.user_id=nullif(current_setting('app.user_id',true),'')),1))
 -- PG15 also checks the SELECT policy on the replacement tuple of a filtered UPDATE.
 AND (state='pending' OR (state='revoked' AND updated_at=statement_timestamp())));
DROP POLICY IF EXISTS evolution_revoke_demoted_update ON torchling_governance.a_evolution_proposals;
CREATE POLICY evolution_revoke_demoted_update ON torchling_governance.a_evolution_proposals FOR UPDATE TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND a_evolution_proposals.org=nullif(current_setting('app.org_id',true),'') AND a_evolution_proposals.space_id=nullif(current_setting('app.space_id',true),'') AND a_evolution_proposals.owner_id=nullif(current_setting('app.user_id',true),'') AND a_evolution_proposals.scope_kind='personal_home' AND a_evolution_proposals.kind='enterprise_standard'
 AND (NOT EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin')) OR a_evolution_proposals.admin_epoch<coalesce((SELECT ep.epoch FROM torchling_governance.a_enterprise_admin_epochs ep WHERE ep.org=nullif(current_setting('app.org_id',true),'') AND ep.user_id=nullif(current_setting('app.user_id',true),'')),1)) AND state='pending') WITH CHECK (current_setting('app.rls_bypass',true)='off' AND a_evolution_proposals.org=nullif(current_setting('app.org_id',true),'') AND a_evolution_proposals.space_id=nullif(current_setting('app.space_id',true),'') AND a_evolution_proposals.owner_id=nullif(current_setting('app.user_id',true),'') AND a_evolution_proposals.scope_kind='personal_home' AND a_evolution_proposals.kind='enterprise_standard'
 AND (NOT EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin')) OR a_evolution_proposals.admin_epoch<coalesce((SELECT ep.epoch FROM torchling_governance.a_enterprise_admin_epochs ep WHERE ep.org=nullif(current_setting('app.org_id',true),'') AND ep.user_id=nullif(current_setting('app.user_id',true),'')),1)) AND state='revoked');
DROP POLICY IF EXISTS evolution_read ON torchling_governance.a_evolution_decisions;
CREATE POLICY evolution_read ON torchling_governance.a_evolution_decisions FOR SELECT TO rakazo_app, rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND a_evolution_decisions.org=nullif(current_setting('app.org_id',true),'') AND a_evolution_decisions.space_id=nullif(current_setting('app.space_id',true),'') AND a_evolution_decisions.actor_id=nullif(current_setting('app.user_id',true),'')
 AND ((a_evolution_decisions.scope_kind='ai_org' AND EXISTS(SELECT FROM torchling_governance.evolution_owned_targets a
 WHERE a.id=a_evolution_decisions.ai_org_id AND a.org=a_evolution_decisions.org AND a.owner_id=a_evolution_decisions.actor_id AND a.space_id=a_evolution_decisions.space_id
 AND (NOT a.is_default OR EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin'))))) OR
 (a_evolution_decisions.scope_kind='personal_home' AND EXISTS(SELECT FROM torchling_governance.personal_workspaces h
 WHERE h.org=a_evolution_decisions.org AND h.space=a_evolution_decisions.space_id AND h.uid=a_evolution_decisions.actor_id)
 AND (a_evolution_decisions.proposal_kind<>'org_charter' OR EXISTS(SELECT FROM torchling_governance.evolution_owned_targets a
 WHERE a.id=a_evolution_decisions.ai_org_id AND a.org=a_evolution_decisions.org AND a.owner_id=a_evolution_decisions.actor_id AND (NOT a.is_default OR EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin')))))
 AND (a_evolution_decisions.proposal_kind<>'enterprise_standard' OR (EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin')))))));
-- A missing legacy event is rejected by the scoped foreign key. An existing one must match in full.
DROP POLICY IF EXISTS evolution_decide ON torchling_governance.a_evolution_decisions;
CREATE POLICY evolution_decide ON torchling_governance.a_evolution_decisions FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND a_evolution_decisions.org=nullif(current_setting('app.org_id',true),'') AND a_evolution_decisions.space_id=nullif(current_setting('app.space_id',true),'') AND a_evolution_decisions.actor_id=nullif(current_setting('app.user_id',true),'')
 AND ((a_evolution_decisions.scope_kind='ai_org' AND EXISTS(SELECT FROM torchling_governance.evolution_owned_targets a
 WHERE a.id=a_evolution_decisions.ai_org_id AND a.org=a_evolution_decisions.org AND a.owner_id=a_evolution_decisions.actor_id AND a.space_id=a_evolution_decisions.space_id
 AND (NOT a.is_default OR EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin'))))) OR
 (a_evolution_decisions.scope_kind='personal_home' AND EXISTS(SELECT FROM torchling_governance.personal_workspaces h
 WHERE h.org=a_evolution_decisions.org AND h.space=a_evolution_decisions.space_id AND h.uid=a_evolution_decisions.actor_id)
 AND (a_evolution_decisions.proposal_kind<>'org_charter' OR EXISTS(SELECT FROM torchling_governance.evolution_owned_targets a
 WHERE a.id=a_evolution_decisions.ai_org_id AND a.org=a_evolution_decisions.org AND a.owner_id=a_evolution_decisions.actor_id AND (NOT a.is_default OR EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin')))))
 AND (a_evolution_decisions.proposal_kind<>'enterprise_standard' OR (EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin'))))))
 AND EXISTS(SELECT FROM torchling_governance.a_evolution_proposals p
 WHERE p.id=a_evolution_decisions.proposal_id AND p.org=a_evolution_decisions.org AND p.space_id=a_evolution_decisions.space_id AND p.scope_kind=a_evolution_decisions.scope_kind
 AND (p.kind=a_evolution_decisions.proposal_kind OR (a_evolution_decisions.scope_kind='ai_org' AND a_evolution_decisions.proposal_kind IS NULL AND p.kind IN ('workflow','skill','member_bot','position')))
 AND p.ai_org_id IS NOT DISTINCT FROM a_evolution_decisions.ai_org_id AND p.state='pending' AND p.required_approver_id=a_evolution_decisions.actor_id
 AND p.diff_digest=a_evolution_decisions.diff_digest AND (p.kind<>'enterprise_standard' OR p.admin_epoch=coalesce((SELECT ep.epoch FROM torchling_governance.a_enterprise_admin_epochs ep WHERE ep.org=nullif(current_setting('app.org_id',true),'') AND ep.user_id=nullif(current_setting('app.user_id',true),'')),1))
 AND (a_evolution_decisions.decision='rejected' OR NOT p.requires_scope_expansion OR a_evolution_decisions.scope_expansion_confirmed)
 AND ((a_evolution_decisions.proposal_kind IS NULL AND NOT EXISTS(SELECT FROM torchling_governance.a_event v WHERE v.org=p.org AND v.event_id=a_evolution_decisions.audit_event_id))
 OR EXISTS(SELECT FROM torchling_governance.a_event ev WHERE ev.org=p.org AND ev.event_id=a_evolution_decisions.audit_event_id AND ev.space_id=p.space_id
 AND ev.actor=a_evolution_decisions.actor_id AND ev.recipient_ref=a_evolution_decisions.actor_id AND ev.operation_id=a_evolution_decisions.request_id::text AND ev.stream_id=p.thread_id
 AND (ev.detail_ref=p.id::text OR (p.scope_kind='ai_org' AND ev.detail_ref IS NULL))
 AND ((a_evolution_decisions.decision='confirmed' AND ev.kind='confirm') OR (a_evolution_decisions.decision='rejected' AND ev.kind='evolution-rejected'))
 AND ev.object_ref IS NOT NULL AND (
 (ev.digest=p.diff_digest AND (ev.object_ref=p.ai_org_id::text
 OR (p.kind='create_ai_org' AND a_evolution_decisions.decision='confirmed' AND a_evolution_decisions.result_ref='ai_org:'||ev.object_ref
 AND EXISTS(SELECT FROM torchling_governance.ai_organizations a WHERE a.id::text=ev.object_ref AND a.org=p.org AND a.owner_id=p.owner_id AND a.request_id=p.id))
 OR ((p.kind='enterprise_standard' OR (p.kind='create_ai_org' AND a_evolution_decisions.decision='rejected')) AND ev.object_ref=p.target_ref)))
 OR (p.scope_kind='ai_org' AND p.kind IN ('workflow','skill','member_bot','position') AND ev.kind='confirm'
 AND ev.object_ref=a_evolution_decisions.result_ref AND ev.digest=a_evolution_decisions.readback_json#>>'{receipt,audit,digest}'
 AND ev.object_ref=a_evolution_decisions.readback_json#>>'{receipt,audit,objectRef}'))))));
DROP POLICY IF EXISTS evolution_lock ON torchling_governance.ai_organizations;
DROP POLICY IF EXISTS evolution_read ON torchling_governance.ai_organizations;
CREATE POLICY evolution_read ON torchling_governance.ai_organizations FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND ai_organizations.org=nullif(current_setting('app.org_id',true),'') AND ai_organizations.owner_id=nullif(current_setting('app.user_id',true),'')
 AND (ai_organizations.space_id=nullif(current_setting('app.space_id',true),'') OR EXISTS(SELECT FROM torchling_governance.personal_workspaces h WHERE h.org=nullif(current_setting('app.org_id',true),'') AND h.uid=nullif(current_setting('app.user_id',true),'') AND h.space=nullif(current_setting('app.space_id',true),''))));
DROP POLICY IF EXISTS evolution_charter_update ON torchling_governance.ai_organizations;
CREATE POLICY evolution_charter_update ON torchling_governance.ai_organizations FOR UPDATE TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND ai_organizations.org=nullif(current_setting('app.org_id',true),'') AND ai_organizations.owner_id=nullif(current_setting('app.user_id',true),'')
 AND (ai_organizations.space_id=nullif(current_setting('app.space_id',true),'') OR EXISTS(SELECT FROM torchling_governance.personal_workspaces h WHERE h.org=nullif(current_setting('app.org_id',true),'') AND h.uid=nullif(current_setting('app.user_id',true),'') AND h.space=nullif(current_setting('app.space_id',true),'')))) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND ai_organizations.org=nullif(current_setting('app.org_id',true),'') AND ai_organizations.owner_id=nullif(current_setting('app.user_id',true),'')
 AND (ai_organizations.space_id=nullif(current_setting('app.space_id',true),'') OR EXISTS(SELECT FROM torchling_governance.personal_workspaces h WHERE h.org=nullif(current_setting('app.org_id',true),'') AND h.uid=nullif(current_setting('app.user_id',true),'') AND h.space=nullif(current_setting('app.space_id',true),''))) AND (NOT ai_organizations.is_default OR EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin')))
 AND EXISTS(SELECT FROM torchling_governance.a_evolution_decisions d JOIN torchling_governance.a_evolution_proposals p ON p.id=d.proposal_id AND p.org=d.org AND p.space_id=d.space_id AND p.scope_kind=d.scope_kind AND p.kind=d.proposal_kind
 JOIN torchling_governance.a_event e ON e.event_id=d.audit_event_id AND e.org=d.org AND e.space_id=d.space_id AND e.kind='confirm' AND e.actor=d.actor_id AND e.detail_ref=p.id::text
 WHERE d.decision='confirmed' AND d.xmin::text=pg_current_xact_id()::xid::text AND e.xmin::text=pg_current_xact_id()::xid::text
 AND p.state='pending' AND d.actor_id=nullif(current_setting('app.user_id',true),'') AND d.org=nullif(current_setting('app.org_id',true),'') AND e.digest=d.diff_digest
 AND p.kind='org_charter' AND p.ai_org_id=ai_organizations.id AND e.object_ref=ai_organizations.id::text AND p.base_revision::int+1=ai_organizations.revision
 AND d.result_ref='ai_org_charter:'||ai_organizations.id::text||':r'||(ai_organizations.revision)::text
 AND d.charter_content_digest=encode(sha256(convert_to(ai_organizations.charter,'UTF8')),'hex') AND d.org=ai_organizations.org AND d.actor_id=ai_organizations.owner_id));
ALTER TABLE torchling_governance.ai_org_changes ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT(ai_org,author,base_revision,charter,approved_message,approved_at) ON torchling_governance.ai_org_changes TO rakazo_stage_a_evolution;
DROP POLICY IF EXISTS evolution_legacy ON torchling_governance.ai_org_changes;
CREATE POLICY evolution_legacy ON torchling_governance.ai_org_changes FOR ALL TO PUBLIC USING (current_user<>'rakazo_stage_a_evolution') WITH CHECK (current_user<>'rakazo_stage_a_evolution');
DROP POLICY IF EXISTS evolution_read ON torchling_governance.ai_org_changes;
CREATE POLICY evolution_read ON torchling_governance.ai_org_changes FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND author=nullif(current_setting('app.user_id',true),'') AND EXISTS(SELECT FROM torchling_governance.ai_organizations a WHERE a.id=ai_org_changes.ai_org));
DROP POLICY IF EXISTS evolution_change ON torchling_governance.ai_org_changes;
CREATE POLICY evolution_change ON torchling_governance.ai_org_changes FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND ai_org_changes.author=nullif(current_setting('app.user_id',true),'') AND ai_org_changes.approved_at IS NOT NULL
 AND EXISTS(SELECT FROM torchling_governance.a_evolution_decisions d JOIN torchling_governance.a_evolution_proposals p ON p.id=d.proposal_id AND p.org=d.org AND p.space_id=d.space_id AND p.scope_kind=d.scope_kind AND p.kind=d.proposal_kind
 JOIN torchling_governance.a_event e ON e.event_id=d.audit_event_id AND e.org=d.org AND e.space_id=d.space_id AND e.kind='confirm' AND e.actor=d.actor_id AND e.detail_ref=p.id::text
 WHERE d.decision='confirmed' AND d.xmin::text=pg_current_xact_id()::xid::text AND e.xmin::text=pg_current_xact_id()::xid::text
 AND p.state='pending' AND d.actor_id=nullif(current_setting('app.user_id',true),'') AND d.org=nullif(current_setting('app.org_id',true),'') AND e.digest=d.diff_digest
 AND p.kind='org_charter' AND p.ai_org_id=ai_org_changes.ai_org AND e.object_ref=ai_org_changes.ai_org::text AND p.base_revision::int+1=ai_org_changes.base_revision+1
 AND d.result_ref='ai_org_charter:'||ai_org_changes.ai_org::text||':r'||(ai_org_changes.base_revision+1)::text
 AND d.charter_content_digest=encode(sha256(convert_to(ai_org_changes.charter,'UTF8')),'hex')
 AND ai_org_changes.approved_message=e.event_id::text AND EXISTS(SELECT FROM torchling_governance.ai_organizations a
 WHERE a.id=ai_org_changes.ai_org AND a.revision=ai_org_changes.base_revision+1 AND a.charter=ai_org_changes.charter AND a.owner_id=ai_org_changes.author)));
GRANT INSERT(org,revision,version,title,scope,content,published_by,publisher),UPDATE(enabled) ON torchling_governance.enterprise_standard_versions TO rakazo_stage_a_evolution;
DROP POLICY IF EXISTS evolution_standard_publish ON torchling_governance.enterprise_standard_versions;
CREATE POLICY evolution_standard_publish ON torchling_governance.enterprise_standard_versions FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND enterprise_standard_versions.org=nullif(current_setting('app.org_id',true),'') AND EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin')) AND EXISTS(SELECT FROM torchling_governance.a_evolution_decisions d JOIN torchling_governance.a_evolution_proposals p ON p.id=d.proposal_id AND p.org=d.org AND p.space_id=d.space_id AND p.scope_kind=d.scope_kind AND p.kind=d.proposal_kind
 JOIN torchling_governance.a_event e ON e.event_id=d.audit_event_id AND e.org=d.org AND e.space_id=d.space_id AND e.kind='confirm' AND e.actor=d.actor_id AND e.detail_ref=p.id::text
 WHERE d.decision='confirmed' AND d.xmin::text=pg_current_xact_id()::xid::text AND e.xmin::text=pg_current_xact_id()::xid::text
 AND p.state='pending' AND d.actor_id=nullif(current_setting('app.user_id',true),'') AND d.org=nullif(current_setting('app.org_id',true),'') AND e.digest=d.diff_digest
 AND p.kind='enterprise_standard' AND p.scope_kind='personal_home' AND p.admin_epoch=coalesce((SELECT ep.epoch FROM torchling_governance.a_enterprise_admin_epochs ep WHERE ep.org=nullif(current_setting('app.org_id',true),'') AND ep.user_id=nullif(current_setting('app.user_id',true),'')),1)
 AND d.org=enterprise_standard_versions.org AND e.object_ref=p.target_ref AND enterprise_standard_versions.published_by=d.actor_id AND enterprise_standard_versions.revision=p.base_revision::int+1
 AND d.standard_target_revision=enterprise_standard_versions.revision AND d.standard_target_version=enterprise_standard_versions.version AND d.standard_target_enabled=enterprise_standard_versions.enabled
 AND d.standard_content_digest=encode(sha256(convert_to(jsonb_build_object('title',enterprise_standard_versions.title,'scope',enterprise_standard_versions.scope,'content',enterprise_standard_versions.content)::text,'UTF8')),'hex')));
DROP POLICY IF EXISTS evolution_standard_toggle ON torchling_governance.enterprise_standard_versions;
CREATE POLICY evolution_standard_toggle ON torchling_governance.enterprise_standard_versions FOR UPDATE TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND enterprise_standard_versions.org=nullif(current_setting('app.org_id',true),'') AND EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin'))) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND enterprise_standard_versions.org=nullif(current_setting('app.org_id',true),'') AND EXISTS(SELECT FROM public.member m WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin')) AND EXISTS(SELECT FROM torchling_governance.a_evolution_decisions d JOIN torchling_governance.a_evolution_proposals p ON p.id=d.proposal_id AND p.org=d.org AND p.space_id=d.space_id AND p.scope_kind=d.scope_kind AND p.kind=d.proposal_kind
 JOIN torchling_governance.a_event e ON e.event_id=d.audit_event_id AND e.org=d.org AND e.space_id=d.space_id AND e.kind='confirm' AND e.actor=d.actor_id AND e.detail_ref=p.id::text
 WHERE d.decision='confirmed' AND d.xmin::text=pg_current_xact_id()::xid::text AND e.xmin::text=pg_current_xact_id()::xid::text
 AND p.state='pending' AND d.actor_id=nullif(current_setting('app.user_id',true),'') AND d.org=nullif(current_setting('app.org_id',true),'') AND e.digest=d.diff_digest
 AND p.kind='enterprise_standard' AND p.scope_kind='personal_home' AND p.admin_epoch=coalesce((SELECT ep.epoch FROM torchling_governance.a_enterprise_admin_epochs ep WHERE ep.org=nullif(current_setting('app.org_id',true),'') AND ep.user_id=nullif(current_setting('app.user_id',true),'')),1)
 AND d.org=enterprise_standard_versions.org AND e.object_ref=p.target_ref AND enterprise_standard_versions.revision=p.base_revision::int
 AND d.standard_target_revision=enterprise_standard_versions.revision AND d.standard_target_version=enterprise_standard_versions.version AND d.standard_target_enabled=enterprise_standard_versions.enabled
 AND d.standard_content_digest=encode(sha256(convert_to(jsonb_build_object('title',enterprise_standard_versions.title,'scope',enterprise_standard_versions.scope,'content',enterprise_standard_versions.content)::text,'UTF8')),'hex')));
GRANT SELECT(id,"organizationId",name,"isDefault","createdByUserId","createdAt","deletingAt","pausedAt"),INSERT(id,"organizationId",name,"isDefault","createdByUserId","createdAt") ON public.spaces TO rakazo_stage_a_evolution;
GRANT SELECT(id,"spaceId","organizationId","userId",role,"createdAt"),INSERT(id,"spaceId","organizationId","userId",role,"createdAt") ON public.space_members TO rakazo_stage_a_evolution;
DROP POLICY IF EXISTS evolution_read ON public.spaces;
CREATE POLICY evolution_read ON public.spaces FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND spaces."organizationId"=nullif(current_setting('app.org_id',true),'') AND (spaces."isDefault" OR spaces.id=nullif(current_setting('app.space_id',true),'') OR spaces."createdByUserId"=nullif(current_setting('app.user_id',true),'') OR spaces.xmin::text=pg_current_xact_id()::xid::text
 OR EXISTS(SELECT FROM torchling_governance.ai_organizations a WHERE a.org=spaces."organizationId" AND a.space_id=spaces.id AND a.owner_id=nullif(current_setting('app.user_id',true),''))));
DROP POLICY IF EXISTS evolution_read ON public.space_members;
CREATE POLICY evolution_read ON public.space_members FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND space_members."organizationId"=nullif(current_setting('app.org_id',true),'') AND space_members."userId"=nullif(current_setting('app.user_id',true),''));
-- Project only this transaction's own new non-default space IDs. Direct self-reference in the
-- INSERT policy would recursively expand the same relation under PG15.
CREATE OR REPLACE VIEW torchling_governance.evolution_new_spaces WITH (security_barrier=true) AS
 SELECT s.id FROM public.spaces s WHERE current_setting('app.rls_bypass',true)='off'
 AND s."organizationId"=nullif(current_setting('app.org_id',true),'') AND s."createdByUserId"=nullif(current_setting('app.user_id',true),'')
 AND NOT s."isDefault" AND s.xmin::text=pg_current_xact_id()::xid::text;
ALTER VIEW torchling_governance.evolution_new_spaces OWNER TO tlowner;
REVOKE ALL ON torchling_governance.evolution_new_spaces FROM PUBLIC,rakazo_app;
GRANT SELECT ON torchling_governance.evolution_new_spaces TO rakazo_stage_a_evolution;
DROP POLICY IF EXISTS evolution_create ON public.spaces;
CREATE POLICY evolution_create ON public.spaces FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND spaces."organizationId"=nullif(current_setting('app.org_id',true),'') AND spaces."createdByUserId"=nullif(current_setting('app.user_id',true),'') AND NOT spaces."isDefault"
 AND spaces.id=nullif(current_setting('app.planned_space_id',true),'') AND EXISTS(SELECT FROM torchling_governance.a_evolution_proposals p WHERE p.id=nullif(current_setting('app.evolution_proposal_id',true),'')::uuid AND p.org=nullif(current_setting('app.org_id',true),'') AND p.space_id=nullif(current_setting('app.space_id',true),'')
 AND p.owner_id=nullif(current_setting('app.user_id',true),'') AND p.scope_kind='personal_home' AND p.kind='create_ai_org' AND p.state='pending') AND NOT EXISTS(SELECT FROM torchling_governance.evolution_new_spaces sp2 WHERE sp2.id<>nullif(current_setting('app.planned_space_id',true),'')));
DROP POLICY IF EXISTS evolution_create ON public.space_members;
CREATE POLICY evolution_create ON public.space_members FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND space_members."organizationId"=nullif(current_setting('app.org_id',true),'') AND space_members."userId"=nullif(current_setting('app.user_id',true),'') AND space_members.role='owner' AND space_members."spaceId"=nullif(current_setting('app.planned_space_id',true),'')
 AND EXISTS(SELECT FROM torchling_governance.a_evolution_proposals p WHERE p.id=nullif(current_setting('app.evolution_proposal_id',true),'')::uuid AND p.org=nullif(current_setting('app.org_id',true),'') AND p.space_id=nullif(current_setting('app.space_id',true),'')
 AND p.owner_id=nullif(current_setting('app.user_id',true),'') AND p.scope_kind='personal_home' AND p.kind='create_ai_org' AND p.state='pending') AND EXISTS(SELECT FROM torchling_governance.evolution_new_spaces sp WHERE sp.id=nullif(current_setting('app.planned_space_id',true),'')) AND NOT EXISTS(SELECT FROM torchling_governance.evolution_new_spaces sp2 WHERE sp2.id<>nullif(current_setting('app.planned_space_id',true),'')));
ALTER TABLE public.memory_documents ENABLE ROW LEVEL SECURITY;
GRANT SELECT(id,"spaceId","userId",scope,path),INSERT(id,"spaceId","userId",scope,path,content,"updatedAt") ON public.memory_documents TO rakazo_stage_a_evolution;
DROP POLICY IF EXISTS evolution_read ON public.memory_documents;
CREATE POLICY evolution_read ON public.memory_documents FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND memory_documents."userId"=nullif(current_setting('app.user_id',true),'') AND memory_documents."spaceId"=nullif(current_setting('app.space_id',true),'') AND memory_documents."spaceId"=nullif(current_setting('app.planned_space_id',true),''));
DROP POLICY IF EXISTS evolution_limit_read ON public.memory_documents;
CREATE POLICY evolution_limit_read ON public.memory_documents AS RESTRICTIVE FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND memory_documents."userId"=nullif(current_setting('app.user_id',true),'') AND memory_documents."spaceId"=nullif(current_setting('app.space_id',true),'') AND memory_documents."spaceId"=nullif(current_setting('app.planned_space_id',true),''));
DROP POLICY IF EXISTS evolution_create ON public.memory_documents;
CREATE POLICY evolution_create ON public.memory_documents FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND memory_documents."userId"=nullif(current_setting('app.user_id',true),'') AND memory_documents."spaceId"=nullif(current_setting('app.space_id',true),'') AND memory_documents."spaceId"=nullif(current_setting('app.planned_space_id',true),''));
DROP POLICY IF EXISTS evolution_limit_create ON public.memory_documents;
CREATE POLICY evolution_limit_create ON public.memory_documents AS RESTRICTIVE FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND memory_documents."userId"=nullif(current_setting('app.user_id',true),'') AND memory_documents."spaceId"=nullif(current_setting('app.space_id',true),'') AND memory_documents."spaceId"=nullif(current_setting('app.planned_space_id',true),'')
 AND EXISTS(SELECT FROM torchling_governance.evolution_new_spaces sp WHERE sp.id=nullif(current_setting('app.planned_space_id',true),'')) AND NOT EXISTS(SELECT FROM torchling_governance.evolution_new_spaces sp2 WHERE sp2.id<>nullif(current_setting('app.planned_space_id',true),'')));
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
GRANT SELECT(id,"spaceId","userId"),INSERT(id,"spaceId","userId",finish,help,takeover) ON public.notification_preferences TO rakazo_stage_a_evolution;
DROP POLICY IF EXISTS evolution_legacy ON public.notification_preferences;
CREATE POLICY evolution_legacy ON public.notification_preferences FOR ALL TO PUBLIC USING (current_user<>'rakazo_stage_a_evolution') WITH CHECK (current_user<>'rakazo_stage_a_evolution');
DROP POLICY IF EXISTS evolution_read ON public.notification_preferences;
CREATE POLICY evolution_read ON public.notification_preferences FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND notification_preferences."userId"=nullif(current_setting('app.user_id',true),'') AND notification_preferences."spaceId"=nullif(current_setting('app.space_id',true),'') AND notification_preferences."spaceId"=nullif(current_setting('app.planned_space_id',true),''));
DROP POLICY IF EXISTS evolution_limit_read ON public.notification_preferences;
CREATE POLICY evolution_limit_read ON public.notification_preferences AS RESTRICTIVE FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND notification_preferences."userId"=nullif(current_setting('app.user_id',true),'') AND notification_preferences."spaceId"=nullif(current_setting('app.space_id',true),'') AND notification_preferences."spaceId"=nullif(current_setting('app.planned_space_id',true),''));
DROP POLICY IF EXISTS evolution_create ON public.notification_preferences;
CREATE POLICY evolution_create ON public.notification_preferences FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND notification_preferences."userId"=nullif(current_setting('app.user_id',true),'') AND notification_preferences."spaceId"=nullif(current_setting('app.space_id',true),'') AND notification_preferences."spaceId"=nullif(current_setting('app.planned_space_id',true),''));
DROP POLICY IF EXISTS evolution_limit_create ON public.notification_preferences;
CREATE POLICY evolution_limit_create ON public.notification_preferences AS RESTRICTIVE FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND notification_preferences."userId"=nullif(current_setting('app.user_id',true),'') AND notification_preferences."spaceId"=nullif(current_setting('app.space_id',true),'') AND notification_preferences."spaceId"=nullif(current_setting('app.planned_space_id',true),'')
 AND EXISTS(SELECT FROM torchling_governance.evolution_new_spaces sp WHERE sp.id=nullif(current_setting('app.planned_space_id',true),'')) AND NOT EXISTS(SELECT FROM torchling_governance.evolution_new_spaces sp2 WHERE sp2.id<>nullif(current_setting('app.planned_space_id',true),'')));
ALTER TABLE public.space_setting_overrides ENABLE ROW LEVEL SECURITY;
GRANT SELECT("spaceId","userId",setting),INSERT("spaceId","userId",setting) ON public.space_setting_overrides TO rakazo_stage_a_evolution;
DROP POLICY IF EXISTS evolution_read ON public.space_setting_overrides;
CREATE POLICY evolution_read ON public.space_setting_overrides FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND space_setting_overrides."userId"=nullif(current_setting('app.user_id',true),'') AND space_setting_overrides."spaceId"=nullif(current_setting('app.space_id',true),'') AND space_setting_overrides."spaceId"=nullif(current_setting('app.planned_space_id',true),''));
DROP POLICY IF EXISTS evolution_limit_read ON public.space_setting_overrides;
CREATE POLICY evolution_limit_read ON public.space_setting_overrides AS RESTRICTIVE FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND space_setting_overrides."userId"=nullif(current_setting('app.user_id',true),'') AND space_setting_overrides."spaceId"=nullif(current_setting('app.space_id',true),'') AND space_setting_overrides."spaceId"=nullif(current_setting('app.planned_space_id',true),''));
DROP POLICY IF EXISTS evolution_create ON public.space_setting_overrides;
CREATE POLICY evolution_create ON public.space_setting_overrides FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND space_setting_overrides."userId"=nullif(current_setting('app.user_id',true),'') AND space_setting_overrides."spaceId"=nullif(current_setting('app.space_id',true),'') AND space_setting_overrides."spaceId"=nullif(current_setting('app.planned_space_id',true),''));
DROP POLICY IF EXISTS evolution_limit_create ON public.space_setting_overrides;
CREATE POLICY evolution_limit_create ON public.space_setting_overrides AS RESTRICTIVE FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND space_setting_overrides."userId"=nullif(current_setting('app.user_id',true),'') AND space_setting_overrides."spaceId"=nullif(current_setting('app.space_id',true),'') AND space_setting_overrides."spaceId"=nullif(current_setting('app.planned_space_id',true),'')
 AND EXISTS(SELECT FROM torchling_governance.evolution_new_spaces sp WHERE sp.id=nullif(current_setting('app.planned_space_id',true),'')) AND NOT EXISTS(SELECT FROM torchling_governance.evolution_new_spaces sp2 WHERE sp2.id<>nullif(current_setting('app.planned_space_id',true),'')));
DROP POLICY IF EXISTS evolution_allow ON public.bots;
DROP POLICY IF EXISTS evolution_limit ON public.bots;
DROP POLICY IF EXISTS evolution_allow_read ON public.bots;
CREATE POLICY evolution_allow_read ON public.bots FOR SELECT TO rakazo_app, rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND bots."userId"=nullif(current_setting('app.user_id',true),'') AND (bots."spaceId"=nullif(current_setting('app.space_id',true),'') OR bots.id IN (SELECT m.bot FROM torchling_governance.ai_org_members m JOIN torchling_governance.ai_organizations a ON a.id=m.ai_org WHERE m.link_space_id=bots."spaceId" AND a.space_id=nullif(current_setting('app.space_id',true),''))
 OR (EXISTS(SELECT FROM torchling_governance.personal_workspaces h WHERE h.org=nullif(current_setting('app.org_id',true),'') AND h.uid=nullif(current_setting('app.user_id',true),'') AND h.space=nullif(current_setting('app.space_id',true),'')) AND EXISTS(SELECT FROM torchling_governance.ai_organizations a WHERE a.org=nullif(current_setting('app.org_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')
 AND a.space_id=bots."spaceId" AND a.leader=bots.id))));
DROP POLICY IF EXISTS evolution_limit_read ON public.bots;
CREATE POLICY evolution_limit_read ON public.bots AS RESTRICTIVE FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND bots."userId"=nullif(current_setting('app.user_id',true),'') AND (bots."spaceId"=nullif(current_setting('app.space_id',true),'') OR bots.id IN (SELECT m.bot FROM torchling_governance.ai_org_members m JOIN torchling_governance.ai_organizations a ON a.id=m.ai_org WHERE m.link_space_id=bots."spaceId" AND a.space_id=nullif(current_setting('app.space_id',true),''))
 OR (EXISTS(SELECT FROM torchling_governance.personal_workspaces h WHERE h.org=nullif(current_setting('app.org_id',true),'') AND h.uid=nullif(current_setting('app.user_id',true),'') AND h.space=nullif(current_setting('app.space_id',true),'')) AND EXISTS(SELECT FROM torchling_governance.ai_organizations a WHERE a.org=nullif(current_setting('app.org_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')
 AND a.space_id=bots."spaceId" AND a.leader=bots.id))));
DROP POLICY IF EXISTS evolution_limit_insert ON public.bots;
CREATE POLICY evolution_limit_insert ON public.bots AS RESTRICTIVE FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND bots."userId"=nullif(current_setting('app.user_id',true),'') AND bots."spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_limit_update ON public.bots;
CREATE POLICY evolution_limit_update ON public.bots AS RESTRICTIVE FOR UPDATE TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND bots."userId"=nullif(current_setting('app.user_id',true),'') AND bots."spaceId"=nullif(current_setting('app.space_id',true),'')) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND bots."userId"=nullif(current_setting('app.user_id',true),'') AND bots."spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_allow_insert ON public.bots;
CREATE POLICY evolution_allow_insert ON public.bots FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND bots."userId"=nullif(current_setting('app.user_id',true),'') AND bots."spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_allow_update ON public.bots;
CREATE POLICY evolution_allow_update ON public.bots FOR UPDATE TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND bots."userId"=nullif(current_setting('app.user_id',true),'') AND bots."spaceId"=nullif(current_setting('app.space_id',true),'')) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND bots."userId"=nullif(current_setting('app.user_id',true),'') AND bots."spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_allow ON public.threads;
DROP POLICY IF EXISTS evolution_limit ON public.threads;
DROP POLICY IF EXISTS evolution_allow_read ON public.threads;
CREATE POLICY evolution_allow_read ON public.threads FOR SELECT TO rakazo_app, rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND threads."userId"=nullif(current_setting('app.user_id',true),'') AND (threads."spaceId"=nullif(current_setting('app.space_id',true),'')
 OR (EXISTS(SELECT FROM torchling_governance.personal_workspaces h WHERE h.org=nullif(current_setting('app.org_id',true),'') AND h.uid=nullif(current_setting('app.user_id',true),'') AND h.space=nullif(current_setting('app.space_id',true),'')) AND EXISTS(SELECT FROM torchling_governance.ai_organizations a WHERE a.org=nullif(current_setting('app.org_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')
 AND a.space_id=threads."spaceId" AND a.leader=threads."botId" AND threads."groupId" IS NULL AND threads."externalConversationId" IS NULL))));
DROP POLICY IF EXISTS evolution_limit_read ON public.threads;
CREATE POLICY evolution_limit_read ON public.threads AS RESTRICTIVE FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND threads."userId"=nullif(current_setting('app.user_id',true),'') AND (threads."spaceId"=nullif(current_setting('app.space_id',true),'')
 OR (EXISTS(SELECT FROM torchling_governance.personal_workspaces h WHERE h.org=nullif(current_setting('app.org_id',true),'') AND h.uid=nullif(current_setting('app.user_id',true),'') AND h.space=nullif(current_setting('app.space_id',true),'')) AND EXISTS(SELECT FROM torchling_governance.ai_organizations a WHERE a.org=nullif(current_setting('app.org_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')
 AND a.space_id=threads."spaceId" AND a.leader=threads."botId" AND threads."groupId" IS NULL AND threads."externalConversationId" IS NULL))));
DROP POLICY IF EXISTS evolution_limit_insert ON public.threads;
CREATE POLICY evolution_limit_insert ON public.threads AS RESTRICTIVE FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND threads."userId"=nullif(current_setting('app.user_id',true),'') AND threads."spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_limit_update ON public.threads;
CREATE POLICY evolution_limit_update ON public.threads AS RESTRICTIVE FOR UPDATE TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND threads."userId"=nullif(current_setting('app.user_id',true),'') AND threads."spaceId"=nullif(current_setting('app.space_id',true),'')) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND threads."userId"=nullif(current_setting('app.user_id',true),'') AND threads."spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_allow_insert ON public.threads;
CREATE POLICY evolution_allow_insert ON public.threads FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND threads."userId"=nullif(current_setting('app.user_id',true),'') AND threads."spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_allow_update ON public.threads;
CREATE POLICY evolution_allow_update ON public.threads FOR UPDATE TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND threads."userId"=nullif(current_setting('app.user_id',true),'') AND threads."spaceId"=nullif(current_setting('app.space_id',true),'')) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND threads."userId"=nullif(current_setting('app.user_id',true),'') AND threads."spaceId"=nullif(current_setting('app.space_id',true),''));
GRANT EXECUTE ON FUNCTION torchling_governance.register_private_team(text,uuid,uuid,text,text,text,jsonb) TO rakazo_stage_a_evolution;
COMMIT;
