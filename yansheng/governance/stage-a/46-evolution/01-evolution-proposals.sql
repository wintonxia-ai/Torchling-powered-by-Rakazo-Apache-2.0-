-- Install as the controlled schema administrator after the base governance migrations.
-- Provision the non-inheriting confirmation login separately. Never grant membership to the app.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='5s';
SELECT 1/count(*) FROM pg_roles WHERE rolname='rakazo_stage_a_evolution'
 AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb
 AND NOT pg_has_role('rakazo_app',oid,'MEMBER') AND NOT pg_has_role(oid,'rakazo_app','MEMBER');
GRANT USAGE ON SCHEMA torchling_governance, public TO rakazo_stage_a_evolution;
GRANT USAGE ON SCHEMA torchling_governance TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.ai_org_members ADD COLUMN IF NOT EXISTS membership_instance_id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE torchling_governance.ai_org_internal_workflows ADD COLUMN IF NOT EXISTS evolution_decision_id uuid UNIQUE;

CREATE TABLE IF NOT EXISTS torchling_governance.a_evolution_proposals (
 id uuid PRIMARY KEY,
 org text NOT NULL,
 space_id text NOT NULL,
 ai_org_id uuid NOT NULL,
 thread_id text NOT NULL,
 run_id text NOT NULL,
 tool_call_id text NOT NULL,
 kind text NOT NULL CHECK (kind IN ('workflow','skill','member_bot','position')),
 target_ref text NOT NULL,
 original_human_id text NOT NULL,
 proposer_bot_id text NOT NULL,
 owner_id text NOT NULL,
 required_approver_id text NOT NULL,
 base_revision text NOT NULL,
 base_digest text NOT NULL CHECK (base_digest ~ '^[0-9a-f]{64}$'),
 payload_json jsonb NOT NULL,
 payload_digest text NOT NULL CHECK (payload_digest ~ '^[0-9a-f]{64}$'),
 diff_summary jsonb NOT NULL,
 diff_digest text NOT NULL CHECK (diff_digest ~ '^[0-9a-f]{64}$'),
 requires_scope_expansion boolean NOT NULL DEFAULT false,
 idempotency_key uuid NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','confirmed','rejected','expired','revoked','superseded')),
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 unique(org,space_id,ai_org_id,owner_id,idempotency_key),
 unique(org,space_id,ai_org_id,id),
 foreign key(ai_org_id) references torchling_governance.ai_organizations(id) on delete restrict,
 check(owner_id=required_approver_id and owner_id=original_human_id)
);
ALTER TABLE torchling_governance.a_evolution_proposals OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_evolution_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_evolution_proposals FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_evolution_proposals FROM PUBLIC,rakazo_stage_a_billing,rakazo_app,rakazo_stage_a_evolution;
GRANT SELECT ON torchling_governance.a_evolution_proposals TO rakazo_app,rakazo_stage_a_evolution;

CREATE TABLE IF NOT EXISTS torchling_governance.a_evolution_decisions (
 id uuid PRIMARY KEY,
 proposal_id uuid NOT NULL UNIQUE,
 org text NOT NULL,
 space_id text NOT NULL,
 ai_org_id uuid NOT NULL,
 actor_id text NOT NULL,
 decision text NOT NULL CHECK (decision IN ('confirmed','rejected')),
 request_id uuid NOT NULL,
 diff_digest text NOT NULL CHECK (diff_digest ~ '^[0-9a-f]{64}$'),
 scope_expansion_confirmed boolean NOT NULL DEFAULT false,
 audit_event_id uuid NOT NULL,
 review_decision_id text,
 review_basis_digest text CHECK (review_basis_digest IS NULL OR review_basis_digest ~ '^[0-9a-f]{64}$'),
 review_preview_digest text CHECK (review_preview_digest IS NULL OR review_preview_digest ~ '^[0-9a-f]{64}$'),
 workflow_target_id uuid,
 workflow_target_edition int,
 workflow_target_version int,
 workflow_content_digest text CHECK (workflow_content_digest IS NULL OR workflow_content_digest ~ '^[0-9a-f]{64}$'),
 result_ref text,
 rollback_revision text,
 readback_json jsonb NOT NULL DEFAULT '{}'::jsonb,
 reason text NOT NULL DEFAULT '',
 decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 unique(org,space_id,actor_id,request_id),
 foreign key(org,space_id,ai_org_id,proposal_id) references torchling_governance.a_evolution_proposals(org,space_id,ai_org_id,id) on delete restrict,
 foreign key(org,audit_event_id) references torchling_governance.a_event(org,event_id) on delete restrict,
 foreign key(review_decision_id) references torchling_governance.a_intent_review(id) on delete restrict,
 check(decision <> 'confirmed' or result_ref is not null)
);
ALTER TABLE torchling_governance.a_evolution_decisions OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_evolution_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_evolution_decisions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_evolution_decisions FROM PUBLIC,rakazo_stage_a_billing,rakazo_app,rakazo_stage_a_evolution;
GRANT SELECT ON torchling_governance.a_evolution_decisions TO rakazo_app,rakazo_stage_a_evolution;

CREATE TABLE IF NOT EXISTS torchling_governance.a_bot_position_profiles (
 org text NOT NULL,
 space_id text NOT NULL,
 ai_org_id uuid NOT NULL,
 bot_id text NOT NULL,
 role_key text NOT NULL,
 membership_kind text NOT NULL CHECK (membership_kind IN ('native','external_link')),
 membership_instance_id uuid NOT NULL,
 link_revision integer NOT NULL DEFAULT 0,
 owner_id text NOT NULL,
 profile_revision integer NOT NULL DEFAULT 1 CHECK (profile_revision > 0),
 positioning text NOT NULL,
 responsibilities jsonb NOT NULL,
 boundaries jsonb NOT NULL,
 acceptance_criteria jsonb NOT NULL,
 supplement text NOT NULL DEFAULT '',
 content_digest text NOT NULL CHECK (content_digest ~ '^[0-9a-f]{64}$'),
 updated_from_proposal_id uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (org, space_id, ai_org_id, bot_id, role_key),
 foreign key(org,space_id,ai_org_id,updated_from_proposal_id) references torchling_governance.a_evolution_proposals(org,space_id,ai_org_id,id) on delete restrict
);
ALTER TABLE torchling_governance.a_bot_position_profiles OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_bot_position_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_bot_position_profiles FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_bot_position_profiles FROM PUBLIC,rakazo_stage_a_billing,rakazo_app,rakazo_stage_a_evolution;
GRANT SELECT ON torchling_governance.a_bot_position_profiles TO rakazo_app,rakazo_stage_a_evolution;

CREATE TABLE IF NOT EXISTS torchling_governance.a_evolution_rollout (
 org text NOT NULL,
 space_id text NOT NULL,
 ai_org_id uuid NOT NULL,
 enabled boolean NOT NULL DEFAULT false,
 allowed_kinds text[] NOT NULL DEFAULT ARRAY['workflow','skill','member_bot','position'],
 updated_by text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (org, space_id, ai_org_id),
 check(allowed_kinds <@ array['workflow','skill','member_bot','position']::text[])
);
ALTER TABLE torchling_governance.a_evolution_rollout OWNER TO tl_stage_a_migrator;
ALTER TABLE torchling_governance.a_evolution_rollout ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_evolution_rollout FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_evolution_rollout FROM PUBLIC,rakazo_stage_a_billing,rakazo_app,rakazo_stage_a_evolution;
GRANT SELECT ON torchling_governance.a_evolution_rollout TO rakazo_app,rakazo_stage_a_evolution;

CREATE INDEX IF NOT EXISTS evolution_by_run ON torchling_governance.a_evolution_proposals(org,space_id,run_id,kind);
CREATE INDEX IF NOT EXISTS evolution_inbox ON torchling_governance.a_evolution_proposals(org,space_id,ai_org_id,state,created_at DESC,id DESC);
GRANT INSERT ON torchling_governance.a_evolution_proposals TO rakazo_app;
GRANT UPDATE(state,updated_at) ON torchling_governance.a_evolution_proposals TO rakazo_stage_a_evolution;
GRANT INSERT ON torchling_governance.a_evolution_decisions TO rakazo_stage_a_evolution;
GRANT INSERT,UPDATE ON torchling_governance.a_bot_position_profiles TO rakazo_stage_a_evolution;
REVOKE DELETE ON torchling_governance.a_evolution_rollout FROM tl_stage_a_migrator;
DROP POLICY IF EXISTS evolution_read ON torchling_governance.a_evolution_proposals;
CREATE POLICY evolution_read ON torchling_governance.a_evolution_proposals
 FOR SELECT TO rakazo_app, rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND EXISTS(SELECT 1 FROM torchling_governance.ai_organizations a WHERE a.id=ai_org_id AND a.org=nullif(current_setting('app.org_id',true),'') AND a.space_id=nullif(current_setting('app.space_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')) AND owner_id=nullif(current_setting('app.user_id',true),''));
DROP POLICY IF EXISTS evolution_read ON torchling_governance.a_evolution_decisions;
CREATE POLICY evolution_read ON torchling_governance.a_evolution_decisions
 FOR SELECT TO rakazo_app, rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND EXISTS(SELECT 1 FROM torchling_governance.ai_organizations a WHERE a.id=ai_org_id AND a.org=nullif(current_setting('app.org_id',true),'') AND a.space_id=nullif(current_setting('app.space_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')) AND actor_id=nullif(current_setting('app.user_id',true),''));
DROP POLICY IF EXISTS evolution_read ON torchling_governance.a_bot_position_profiles;
CREATE POLICY evolution_read ON torchling_governance.a_bot_position_profiles
 FOR SELECT TO rakazo_app, rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND EXISTS(SELECT 1 FROM torchling_governance.ai_organizations a WHERE a.id=ai_org_id AND a.org=nullif(current_setting('app.org_id',true),'') AND a.space_id=nullif(current_setting('app.space_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')) AND owner_id=nullif(current_setting('app.user_id',true),''));
DROP POLICY IF EXISTS evolution_read ON torchling_governance.a_evolution_rollout;
CREATE POLICY evolution_read ON torchling_governance.a_evolution_rollout
 FOR SELECT TO rakazo_app, rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND EXISTS(SELECT 1 FROM torchling_governance.ai_organizations a WHERE a.id=ai_org_id AND a.org=nullif(current_setting('app.org_id',true),'') AND a.space_id=nullif(current_setting('app.space_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')));
DROP POLICY IF EXISTS evolution_pending ON torchling_governance.a_evolution_proposals;
CREATE POLICY evolution_pending ON torchling_governance.a_evolution_proposals
 FOR INSERT TO rakazo_app WITH CHECK (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND EXISTS(SELECT 1 FROM torchling_governance.ai_organizations a WHERE a.id=ai_org_id AND a.org=nullif(current_setting('app.org_id',true),'') AND a.space_id=nullif(current_setting('app.space_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')) AND owner_id=nullif(current_setting('app.user_id',true),'')
 AND state='pending' AND EXISTS (SELECT FROM torchling_governance.ai_organizations a WHERE a.id=ai_org_id AND a.leader=proposer_bot_id));
DROP POLICY IF EXISTS evolution_close ON torchling_governance.a_evolution_proposals;
CREATE POLICY evolution_close ON torchling_governance.a_evolution_proposals
 FOR UPDATE TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND EXISTS(SELECT 1 FROM torchling_governance.ai_organizations a WHERE a.id=ai_org_id AND a.org=nullif(current_setting('app.org_id',true),'') AND a.space_id=nullif(current_setting('app.space_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')) AND owner_id=nullif(current_setting('app.user_id',true),'') AND state='pending')
 WITH CHECK (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND EXISTS(SELECT 1 FROM torchling_governance.ai_organizations a WHERE a.id=ai_org_id AND a.org=nullif(current_setting('app.org_id',true),'') AND a.space_id=nullif(current_setting('app.space_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')) AND owner_id=nullif(current_setting('app.user_id',true),'') AND state<>'pending' AND
 (state IN ('expired','revoked','superseded') OR EXISTS(SELECT FROM torchling_governance.a_evolution_decisions d WHERE d.proposal_id=a_evolution_proposals.id AND d.decision=a_evolution_proposals.state)));
DROP POLICY IF EXISTS evolution_decide ON torchling_governance.a_evolution_decisions;
CREATE POLICY evolution_decide ON torchling_governance.a_evolution_decisions
 FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND EXISTS(SELECT 1 FROM torchling_governance.ai_organizations a WHERE a.id=ai_org_id AND a.org=nullif(current_setting('app.org_id',true),'') AND a.space_id=nullif(current_setting('app.space_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')) AND actor_id=nullif(current_setting('app.user_id',true),'') AND
 EXISTS(SELECT FROM torchling_governance.a_evolution_proposals p WHERE p.id=proposal_id AND p.state='pending'
 AND p.required_approver_id=actor_id AND p.diff_digest=a_evolution_decisions.diff_digest AND p.ai_org_id=a_evolution_decisions.ai_org_id
 AND (decision='rejected' OR NOT p.requires_scope_expansion OR scope_expansion_confirmed)));
DROP POLICY IF EXISTS evolution_publish ON torchling_governance.a_bot_position_profiles;
CREATE POLICY evolution_publish ON torchling_governance.a_bot_position_profiles
 FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND EXISTS(SELECT 1 FROM torchling_governance.ai_organizations a WHERE a.id=ai_org_id AND a.org=nullif(current_setting('app.org_id',true),'') AND a.space_id=nullif(current_setting('app.space_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')) AND owner_id=nullif(current_setting('app.user_id',true),'')) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND EXISTS(SELECT 1 FROM torchling_governance.ai_organizations a WHERE a.id=ai_org_id AND a.org=nullif(current_setting('app.org_id',true),'') AND a.space_id=nullif(current_setting('app.space_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')) AND owner_id=nullif(current_setting('app.user_id',true),'')
 AND EXISTS(SELECT FROM torchling_governance.a_evolution_decisions d JOIN torchling_governance.a_evolution_proposals p ON p.id=d.proposal_id
 JOIN torchling_governance.ai_org_members m ON m.ai_org=d.ai_org_id AND m.bot=a_bot_position_profiles.bot_id
 WHERE d.proposal_id=updated_from_proposal_id AND d.decision='confirmed' AND d.ai_org_id=a_bot_position_profiles.ai_org_id
 AND d.xmin::text=pg_current_xact_id()::xid::text AND p.state='pending' AND p.kind IN ('member_bot','position') AND d.result_ref='bot:'||m.bot
 AND m.membership_instance_id=a_bot_position_profiles.membership_instance_id AND m.link_revision=a_bot_position_profiles.link_revision
 AND (m.link_space_id IS NULL)=(a_bot_position_profiles.membership_kind='native')));
DROP POLICY IF EXISTS evolution_operate ON torchling_governance.a_evolution_rollout;
CREATE POLICY evolution_operate ON torchling_governance.a_evolution_rollout
 FOR ALL TO tl_stage_a_migrator USING (true) WITH CHECK (EXISTS(
 SELECT FROM torchling_governance.ai_organizations a WHERE (a.id,a.org,a.space_id)=(ai_org_id,a_evolution_rollout.org,a_evolution_rollout.space_id)));

GRANT SELECT(id,org,space_id) ON torchling_governance.ai_organizations TO tl_stage_a_migrator;
GRANT SELECT,INSERT ON torchling_governance.a_event TO rakazo_stage_a_evolution;
GRANT SELECT,INSERT,UPDATE(trigger_ids) ON torchling_governance.a_intent_review TO rakazo_stage_a_evolution;
DROP POLICY IF EXISTS evolution_live_read ON torchling_governance.a_event;
CREATE POLICY evolution_live_read ON torchling_governance.a_event
 FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND recipient_ref=nullif(current_setting('app.user_id',true),''));
DROP POLICY IF EXISTS evolution_live_append ON torchling_governance.a_event;
CREATE POLICY evolution_live_append ON torchling_governance.a_event
 FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND actor=nullif(current_setting('app.user_id',true),'') AND recipient_ref=actor);
DROP POLICY IF EXISTS evolution_review_scope ON torchling_governance.a_intent_review;
CREATE POLICY evolution_review_scope ON torchling_governance.a_intent_review
 FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND actor=nullif(current_setting('app.user_id',true),'')) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND actor=nullif(current_setting('app.user_id',true),''));
REVOKE ALL ON torchling_governance.ai_org_internal_workflows,torchling_governance.ai_org_workflow_task_states FROM rakazo_app,rakazo_stage_a_evolution;
GRANT SELECT ON torchling_governance.ai_org_internal_workflows,torchling_governance.ai_org_workflow_task_states TO rakazo_app, rakazo_stage_a_evolution;
GRANT INSERT ON torchling_governance.ai_org_internal_workflows TO rakazo_stage_a_evolution;
ALTER TABLE torchling_governance.ai_org_internal_workflows ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS evolution_view ON torchling_governance.ai_org_internal_workflows;
CREATE POLICY evolution_view ON torchling_governance.ai_org_internal_workflows
 FOR SELECT TO rakazo_app, rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND EXISTS (SELECT 1 FROM torchling_governance.ai_organizations a WHERE a.id=team AND a.org=nullif(current_setting('app.org_id',true),'') AND a.space_id=nullif(current_setting('app.space_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')));
ALTER TABLE torchling_governance.ai_org_workflow_task_states ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS evolution_view ON torchling_governance.ai_org_workflow_task_states;
CREATE POLICY evolution_view ON torchling_governance.ai_org_workflow_task_states
 FOR SELECT TO rakazo_app, rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND EXISTS (SELECT 1 FROM torchling_governance.ai_organizations a WHERE a.id=team AND a.org=nullif(current_setting('app.org_id',true),'') AND a.space_id=nullif(current_setting('app.space_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')));
DROP POLICY IF EXISTS evolution_release ON torchling_governance.ai_org_internal_workflows;
CREATE POLICY evolution_release ON torchling_governance.ai_org_internal_workflows
 FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off'
   AND ai_org_internal_workflows.author=nullif(current_setting('app.user_id',true),'')
   AND ai_org_internal_workflows.evolution_decision_id IS NOT NULL
   AND EXISTS (SELECT 1 FROM torchling_governance.ai_organizations a
 JOIN torchling_governance.a_evolution_decisions d ON d.id=ai_org_internal_workflows.evolution_decision_id
   AND d.xmin::text=pg_current_xact_id()::xid::text
   AND d.org=a.org
   AND d.space_id=a.space_id
   AND d.ai_org_id=a.id
 JOIN torchling_governance.a_evolution_proposals p ON p.id=d.proposal_id
   AND p.org=d.org
   AND p.space_id=d.space_id
   AND p.ai_org_id=d.ai_org_id
   AND p.kind='workflow'
 JOIN torchling_governance.a_event e ON e.org=d.org
   AND e.event_id=d.audit_event_id
   AND e.space_id=d.space_id
   AND e.operation_id=d.request_id::text
   AND e.kind='confirm'
   AND e.actor=ai_org_internal_workflows.author
 JOIN torchling_governance.a_intent_review r ON r.id=d.review_decision_id
   AND r.org=d.org
   AND r.space_id=d.space_id
   AND r.actor=ai_org_internal_workflows.author
   AND r.subject_kind='workflow'
   AND r.subject_id=p.id::text
   AND r.subject_rev=p.base_revision
   AND r.basis_digest=d.review_basis_digest
   AND r.preview_digest=d.review_preview_digest
   AND r.status='pass'
   AND r.trigger_ids && ARRAY['05','08']::text[]
 JOIN torchling_governance.a_event rc ON rc.org=d.org
   AND rc.space_id=d.space_id
   AND rc.actor=ai_org_internal_workflows.author
   AND rc.stream_id=r.subject_id
   AND rc.kind='review-confirmed'
   AND rc.detail_ref=r.id WHERE a.id=ai_org_internal_workflows.team
   AND a.org=nullif(current_setting('app.org_id',true),'')
   AND a.space_id=nullif(current_setting('app.space_id',true),'')
   AND a.owner_id=ai_org_internal_workflows.author
   AND d.decision='confirmed'
   AND d.actor_id=ai_org_internal_workflows.author
   AND d.workflow_target_id=ai_org_internal_workflows.workflow_id
   AND d.workflow_target_edition=ai_org_internal_workflows.edition
   AND d.workflow_target_version=ai_org_internal_workflows.version
   AND d.workflow_content_digest=encode(sha256(convert_to(jsonb_build_object('name',ai_org_internal_workflows.name,'purpose',ai_org_internal_workflows.purpose,'enabled',ai_org_internal_workflows.enabled,'route_source',ai_org_internal_workflows.route_source,'nodes',ai_org_internal_workflows.nodes)::text,'UTF8')),'hex')));

GRANT EXECUTE ON FUNCTION torchling_governance.org_action_policy(text,text,text),torchling_governance.team_members(text,uuid,text,jsonb) TO rakazo_stage_a_evolution;
GRANT SELECT(name,leader,revision,member_revision,charter,is_default,org,space_id,id,owner_id) ON torchling_governance.ai_organizations TO rakazo_app, rakazo_stage_a_evolution;
GRANT SELECT ON torchling_governance.ai_org_members TO rakazo_app, rakazo_stage_a_evolution;
GRANT SELECT ON torchling_governance.enterprise_standard_versions,torchling_governance.project_admin_grant TO rakazo_stage_a_evolution;
GRANT SELECT(id,"userId","activeOrganizationId","expiresAt") ON public.session TO rakazo_stage_a_evolution;
GRANT SELECT(id,name,timezone,"deactivatedAt") ON public."user" TO rakazo_stage_a_evolution;
GRANT SELECT("organizationId","userId",role) ON public.member,public.space_members TO rakazo_stage_a_evolution;
GRANT SELECT("spaceId") ON public.space_members TO rakazo_stage_a_evolution;
GRANT SELECT(id,"organizationId","pausedAt","deletingAt") ON public.spaces TO rakazo_stage_a_evolution;
GRANT SELECT(id,"computerHost") ON public.deployment_settings TO rakazo_stage_a_evolution;
GRANT SELECT(org,uid,space) ON torchling_governance.personal_workspaces TO rakazo_app, rakazo_stage_a_evolution;
GRANT SELECT(native_id) ON torchling_governance.skill_center_installs TO rakazo_app, rakazo_stage_a_evolution;
GRANT SELECT(bot,space_id,owner_id,roles,revision) ON torchling_governance.private_bot_positions TO rakazo_app, rakazo_stage_a_evolution;
-- Existing invoker-rights Bot INSERT guards check both company space maps.
-- Preserve prior callers and restrict confirmation reads to mapped identifiers.
ALTER TABLE torchling_governance.company_workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.public_bot_resource_spaces ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS evolution_legacy ON torchling_governance.company_workspaces;
CREATE POLICY evolution_legacy ON torchling_governance.company_workspaces
 FOR ALL USING (current_user <> 'rakazo_stage_a_evolution') WITH CHECK (current_user <> 'rakazo_stage_a_evolution');
DROP POLICY IF EXISTS evolution_legacy ON torchling_governance.public_bot_resource_spaces;
CREATE POLICY evolution_legacy ON torchling_governance.public_bot_resource_spaces
 FOR ALL USING (current_user <> 'rakazo_stage_a_evolution') WITH CHECK (current_user <> 'rakazo_stage_a_evolution');
GRANT SELECT(org,shared) ON torchling_governance.company_workspaces TO rakazo_stage_a_evolution;
GRANT SELECT(org,space,bot) ON torchling_governance.public_bot_resource_spaces TO rakazo_stage_a_evolution;
DROP POLICY IF EXISTS evolution_company_guard ON torchling_governance.company_workspaces;
CREATE POLICY evolution_company_guard ON torchling_governance.company_workspaces FOR SELECT TO rakazo_stage_a_evolution
 USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'')
 AND EXISTS (SELECT FROM torchling_governance.ai_organizations a WHERE a.org=company_workspaces.org));
DROP POLICY IF EXISTS evolution_resource_guard ON torchling_governance.public_bot_resource_spaces;
CREATE POLICY evolution_resource_guard ON torchling_governance.public_bot_resource_spaces FOR SELECT TO rakazo_stage_a_evolution
 USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'')
 AND EXISTS (SELECT FROM torchling_governance.ai_organizations a WHERE a.org=public_bot_resource_spaces.org));
GRANT SELECT,INSERT ON public.bots,public.threads,public.computers,public.agent_imports,public.agent_skill_spaces TO rakazo_stage_a_evolution;
GRANT UPDATE("computerId","updatedAt") ON public.bots TO rakazo_stage_a_evolution;
GRANT SELECT,INSERT,UPDATE(name,description,content,"updatedAt") ON public.agent_skills TO rakazo_stage_a_evolution;
GRANT SELECT,UPDATE(prompt,"updatedAt") ON public.routines TO rakazo_stage_a_evolution;
GRANT SELECT,INSERT,UPDATE ON torchling_governance.bot_skill_bindings TO rakazo_stage_a_evolution;
GRANT INSERT ON torchling_governance.bot_skill_events TO rakazo_stage_a_evolution;
GRANT SELECT(id,"botId","allowAllTools","allowedTools") ON public.bot_mcp_servers TO rakazo_stage_a_evolution;
GRANT SELECT(id,"botId") ON public.vault_credential_bots TO rakazo_stage_a_evolution;
DROP POLICY IF EXISTS evolution_allow ON public.bots;
CREATE POLICY evolution_allow ON public.bots
 FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND ("spaceId"=nullif(current_setting('app.space_id',true),'') OR id IN (SELECT m.bot FROM torchling_governance.ai_org_members m WHERE m.link_space_id=bots."spaceId"))) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_limit ON public.bots;
CREATE POLICY evolution_limit ON public.bots
 AS RESTRICTIVE FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND ("spaceId"=nullif(current_setting('app.space_id',true),'') OR id IN (SELECT m.bot FROM torchling_governance.ai_org_members m WHERE m.link_space_id=bots."spaceId"))) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_allow ON public.threads;
CREATE POLICY evolution_allow ON public.threads
 FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "spaceId"=nullif(current_setting('app.space_id',true),'')) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_limit ON public.threads;
CREATE POLICY evolution_limit ON public.threads
 AS RESTRICTIVE FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "spaceId"=nullif(current_setting('app.space_id',true),'')) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_allow ON public.agent_imports;
CREATE POLICY evolution_allow ON public.agent_imports
 FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "spaceId"=nullif(current_setting('app.space_id',true),'')) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_limit ON public.agent_imports;
CREATE POLICY evolution_limit ON public.agent_imports
 AS RESTRICTIVE FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "spaceId"=nullif(current_setting('app.space_id',true),'')) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_allow ON public.computers;
CREATE POLICY evolution_allow ON public.computers
 FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "spaceId"=nullif(current_setting('app.space_id',true),'')) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_limit ON public.computers;
CREATE POLICY evolution_limit ON public.computers
 AS RESTRICTIVE FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "spaceId"=nullif(current_setting('app.space_id',true),'')) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_allow ON public.agent_skill_spaces;
CREATE POLICY evolution_allow ON public.agent_skill_spaces
 FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'')) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_limit ON public.agent_skill_spaces;
CREATE POLICY evolution_limit ON public.agent_skill_spaces
 AS RESTRICTIVE FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'')) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_allow ON public.agent_skills;
CREATE POLICY evolution_allow ON public.agent_skills
 FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND ("spaceId"=nullif(current_setting('app.space_id',true),'') OR "spaceId" IN (SELECT space FROM torchling_governance.personal_workspaces WHERE org=nullif(current_setting('app.org_id',true),'') AND uid=nullif(current_setting('app.user_id',true),''))) AND source='user' AND "organizationId" IS NULL AND NOT "allSpaces") WITH CHECK (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND ("spaceId"=nullif(current_setting('app.space_id',true),'') OR "spaceId" IN (SELECT space FROM torchling_governance.personal_workspaces WHERE org=nullif(current_setting('app.org_id',true),'') AND uid=nullif(current_setting('app.user_id',true),''))) AND source='user' AND "organizationId" IS NULL AND NOT "allSpaces");
DROP POLICY IF EXISTS evolution_limit ON public.agent_skills;
CREATE POLICY evolution_limit ON public.agent_skills
 AS RESTRICTIVE FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND ("spaceId"=nullif(current_setting('app.space_id',true),'') OR "spaceId" IN (SELECT space FROM torchling_governance.personal_workspaces WHERE org=nullif(current_setting('app.org_id',true),'') AND uid=nullif(current_setting('app.user_id',true),''))) AND source='user' AND "organizationId" IS NULL AND NOT "allSpaces") WITH CHECK (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND ("spaceId"=nullif(current_setting('app.space_id',true),'') OR "spaceId" IN (SELECT space FROM torchling_governance.personal_workspaces WHERE org=nullif(current_setting('app.org_id',true),'') AND uid=nullif(current_setting('app.user_id',true),''))) AND source='user' AND "organizationId" IS NULL AND NOT "allSpaces");
DROP POLICY IF EXISTS evolution_allow ON public.routines;
CREATE POLICY evolution_allow ON public.routines
 FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND ("spaceId"=nullif(current_setting('app.space_id',true),'') OR "spaceId" IN (SELECT space FROM torchling_governance.personal_workspaces WHERE org=nullif(current_setting('app.org_id',true),'') AND uid=nullif(current_setting('app.user_id',true),'')))) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND ("spaceId"=nullif(current_setting('app.space_id',true),'') OR "spaceId" IN (SELECT space FROM torchling_governance.personal_workspaces WHERE org=nullif(current_setting('app.org_id',true),'') AND uid=nullif(current_setting('app.user_id',true),''))));
DROP POLICY IF EXISTS evolution_limit ON public.routines;
CREATE POLICY evolution_limit ON public.routines
 AS RESTRICTIVE FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND ("spaceId"=nullif(current_setting('app.space_id',true),'') OR "spaceId" IN (SELECT space FROM torchling_governance.personal_workspaces WHERE org=nullif(current_setting('app.org_id',true),'') AND uid=nullif(current_setting('app.user_id',true),'')))) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND ("spaceId"=nullif(current_setting('app.space_id',true),'') OR "spaceId" IN (SELECT space FROM torchling_governance.personal_workspaces WHERE org=nullif(current_setting('app.org_id',true),'') AND uid=nullif(current_setting('app.user_id',true),''))));
DROP POLICY IF EXISTS evolution_allow ON public.bot_mcp_servers;
CREATE POLICY evolution_allow ON public.bot_mcp_servers
 FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND EXISTS(SELECT FROM public.bots b WHERE b.id="botId" AND b."userId"=nullif(current_setting('app.user_id',true),'') AND b."spaceId"=nullif(current_setting('app.space_id',true),''))) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND EXISTS(SELECT FROM public.bots b WHERE b.id="botId" AND b."userId"=nullif(current_setting('app.user_id',true),'') AND b."spaceId"=nullif(current_setting('app.space_id',true),'')));
DROP POLICY IF EXISTS evolution_limit ON public.bot_mcp_servers;
CREATE POLICY evolution_limit ON public.bot_mcp_servers
 AS RESTRICTIVE FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND EXISTS(SELECT FROM public.bots b WHERE b.id="botId" AND b."userId"=nullif(current_setting('app.user_id',true),'') AND b."spaceId"=nullif(current_setting('app.space_id',true),''))) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND EXISTS(SELECT FROM public.bots b WHERE b.id="botId" AND b."userId"=nullif(current_setting('app.user_id',true),'') AND b."spaceId"=nullif(current_setting('app.space_id',true),'')));
DROP POLICY IF EXISTS evolution_allow ON public.vault_credential_bots;
CREATE POLICY evolution_allow ON public.vault_credential_bots
 FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND EXISTS(SELECT FROM public.bots b WHERE b.id="botId" AND b."userId"=nullif(current_setting('app.user_id',true),'') AND b."spaceId"=nullif(current_setting('app.space_id',true),''))) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND EXISTS(SELECT FROM public.bots b WHERE b.id="botId" AND b."userId"=nullif(current_setting('app.user_id',true),'') AND b."spaceId"=nullif(current_setting('app.space_id',true),'')));
DROP POLICY IF EXISTS evolution_limit ON public.vault_credential_bots;
CREATE POLICY evolution_limit ON public.vault_credential_bots
 AS RESTRICTIVE FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND EXISTS(SELECT FROM public.bots b WHERE b.id="botId" AND b."userId"=nullif(current_setting('app.user_id',true),'') AND b."spaceId"=nullif(current_setting('app.space_id',true),''))) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND EXISTS(SELECT FROM public.bots b WHERE b.id="botId" AND b."userId"=nullif(current_setting('app.user_id',true),'') AND b."spaceId"=nullif(current_setting('app.space_id',true),'')));
DROP POLICY IF EXISTS evolution_bindings ON torchling_governance.bot_skill_bindings;
CREATE POLICY evolution_bindings ON torchling_governance.bot_skill_bindings
 FOR ALL TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND user_id=nullif(current_setting('app.user_id',true),'')) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND user_id=nullif(current_setting('app.user_id',true),'') AND bind_kind='direct' AND source_kind='custom');
DROP POLICY IF EXISTS evolution_events ON torchling_governance.bot_skill_events;
CREATE POLICY evolution_events ON torchling_governance.bot_skill_events
 FOR INSERT TO rakazo_stage_a_evolution WITH CHECK (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND actor_id=nullif(current_setting('app.user_id',true),''));

GRANT SELECT(org,uid,bot,role,revision) ON torchling_governance.storage_delegations TO rakazo_app, rakazo_stage_a_evolution;
-- These tables previously had no row policies. Preserve ordinary grants for existing principals.
ALTER TABLE torchling_governance.ai_organizations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS evolution_legacy ON torchling_governance.ai_organizations;
CREATE POLICY evolution_legacy ON torchling_governance.ai_organizations
 FOR ALL USING(current_user <> 'rakazo_stage_a_evolution') WITH CHECK(current_user <> 'rakazo_stage_a_evolution');
DROP POLICY IF EXISTS evolution_read ON torchling_governance.ai_organizations;
CREATE POLICY evolution_read ON torchling_governance.ai_organizations
 FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND owner_id=nullif(current_setting('app.user_id',true),''));
GRANT UPDATE(id) ON torchling_governance.ai_organizations TO rakazo_stage_a_evolution;
DROP POLICY IF EXISTS evolution_lock ON torchling_governance.ai_organizations;
CREATE POLICY evolution_lock ON torchling_governance.ai_organizations
 FOR UPDATE TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND owner_id=nullif(current_setting('app.user_id',true),'')) WITH CHECK(false);
ALTER TABLE torchling_governance.ai_org_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS evolution_legacy ON torchling_governance.ai_org_members;
CREATE POLICY evolution_legacy ON torchling_governance.ai_org_members
 FOR ALL USING(current_user <> 'rakazo_stage_a_evolution') WITH CHECK(current_user <> 'rakazo_stage_a_evolution');
DROP POLICY IF EXISTS evolution_read ON torchling_governance.ai_org_members;
CREATE POLICY evolution_read ON torchling_governance.ai_org_members
 FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND EXISTS(SELECT FROM torchling_governance.ai_organizations a WHERE a.id=ai_org));
GRANT UPDATE(bot) ON torchling_governance.ai_org_members TO rakazo_stage_a_evolution;
DROP POLICY IF EXISTS evolution_lock ON torchling_governance.ai_org_members;
CREATE POLICY evolution_lock ON torchling_governance.ai_org_members
 FOR UPDATE TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND EXISTS(SELECT FROM torchling_governance.ai_organizations a WHERE a.id=ai_org)) WITH CHECK(false);
ALTER TABLE torchling_governance.personal_workspaces ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS evolution_legacy ON torchling_governance.personal_workspaces;
CREATE POLICY evolution_legacy ON torchling_governance.personal_workspaces
 FOR ALL USING(current_user <> 'rakazo_stage_a_evolution') WITH CHECK(current_user <> 'rakazo_stage_a_evolution');
DROP POLICY IF EXISTS evolution_read ON torchling_governance.personal_workspaces;
CREATE POLICY evolution_read ON torchling_governance.personal_workspaces
 FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND uid=nullif(current_setting('app.user_id',true),''));
ALTER TABLE torchling_governance.enterprise_standard_versions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS evolution_legacy ON torchling_governance.enterprise_standard_versions;
CREATE POLICY evolution_legacy ON torchling_governance.enterprise_standard_versions
 FOR ALL USING(current_user <> 'rakazo_stage_a_evolution') WITH CHECK(current_user <> 'rakazo_stage_a_evolution');
DROP POLICY IF EXISTS evolution_read ON torchling_governance.enterprise_standard_versions;
CREATE POLICY evolution_read ON torchling_governance.enterprise_standard_versions
 FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),''));
ALTER TABLE torchling_governance.private_bot_positions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS evolution_legacy ON torchling_governance.private_bot_positions;
CREATE POLICY evolution_legacy ON torchling_governance.private_bot_positions
 FOR ALL USING(current_user <> 'rakazo_stage_a_evolution') WITH CHECK(current_user <> 'rakazo_stage_a_evolution');
DROP POLICY IF EXISTS evolution_read ON torchling_governance.private_bot_positions;
CREATE POLICY evolution_read ON torchling_governance.private_bot_positions
 FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND owner_id=nullif(current_setting('app.user_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),''));
ALTER TABLE torchling_governance.storage_delegations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS evolution_legacy ON torchling_governance.storage_delegations;
CREATE POLICY evolution_legacy ON torchling_governance.storage_delegations
 FOR ALL USING(current_user NOT IN ('rakazo_stage_a_evolution','rakazo_app')) WITH CHECK(current_user NOT IN ('rakazo_stage_a_evolution','rakazo_app'));
DROP POLICY IF EXISTS evolution_read ON torchling_governance.storage_delegations;
CREATE POLICY evolution_read ON torchling_governance.storage_delegations
 FOR SELECT TO rakazo_app, rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND uid=nullif(current_setting('app.user_id',true),''));
ALTER TABLE torchling_governance.skill_center_installs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS evolution_legacy ON torchling_governance.skill_center_installs;
CREATE POLICY evolution_legacy ON torchling_governance.skill_center_installs
 FOR ALL USING(current_user <> 'rakazo_stage_a_evolution') WITH CHECK(current_user <> 'rakazo_stage_a_evolution');
DROP POLICY IF EXISTS evolution_read ON torchling_governance.skill_center_installs;
CREATE POLICY evolution_read ON torchling_governance.skill_center_installs
 FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND uid=nullif(current_setting('app.user_id',true),''));
ALTER TABLE public.session ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS evolution_legacy ON public.session;
CREATE POLICY evolution_legacy ON public.session
 FOR ALL USING(current_user <> 'rakazo_stage_a_evolution') WITH CHECK(current_user <> 'rakazo_stage_a_evolution');
DROP POLICY IF EXISTS evolution_read ON public.session;
CREATE POLICY evolution_read ON public.session
 FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),''));
ALTER TABLE public."user" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS evolution_legacy ON public."user";
CREATE POLICY evolution_legacy ON public."user"
 FOR ALL USING(current_user <> 'rakazo_stage_a_evolution') WITH CHECK(current_user <> 'rakazo_stage_a_evolution');
DROP POLICY IF EXISTS evolution_read ON public."user";
CREATE POLICY evolution_read ON public."user"
 FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND id=nullif(current_setting('app.user_id',true),''));
ALTER TABLE public.member ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS evolution_legacy ON public.member;
CREATE POLICY evolution_legacy ON public.member
 FOR ALL USING(current_user <> 'rakazo_stage_a_evolution') WITH CHECK(current_user <> 'rakazo_stage_a_evolution');
DROP POLICY IF EXISTS evolution_read ON public.member;
CREATE POLICY evolution_read ON public.member
 FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "organizationId"=nullif(current_setting('app.org_id',true),''));
ALTER TABLE public.spaces ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS evolution_legacy ON public.spaces;
CREATE POLICY evolution_legacy ON public.spaces
 FOR ALL USING(current_user <> 'rakazo_stage_a_evolution') WITH CHECK(current_user <> 'rakazo_stage_a_evolution');
DROP POLICY IF EXISTS evolution_read ON public.spaces;
CREATE POLICY evolution_read ON public.spaces
 FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND id=nullif(current_setting('app.space_id',true),'') AND "organizationId"=nullif(current_setting('app.org_id',true),''));
ALTER TABLE public.space_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS evolution_legacy ON public.space_members;
CREATE POLICY evolution_legacy ON public.space_members
 FOR ALL USING(current_user <> 'rakazo_stage_a_evolution') WITH CHECK(current_user <> 'rakazo_stage_a_evolution');
DROP POLICY IF EXISTS evolution_read ON public.space_members;
CREATE POLICY evolution_read ON public.space_members
 FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "organizationId"=nullif(current_setting('app.org_id',true),'') AND "spaceId"=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_project_read ON torchling_governance.project_admin_grant;
CREATE POLICY evolution_project_read ON torchling_governance.project_admin_grant
 FOR SELECT TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org_id=nullif(current_setting('app.org_id',true),'') AND user_id=nullif(current_setting('app.user_id',true),'') AND project_id::text=nullif(current_setting('app.space_id',true),''));
DROP POLICY IF EXISTS evolution_roster_read ON torchling_governance.bot_skill_bindings;
CREATE POLICY evolution_roster_read ON torchling_governance.bot_skill_bindings
 FOR SELECT TO rakazo_app USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND user_id=nullif(current_setting('app.user_id',true),''));
GRANT SELECT ON torchling_governance.bot_skill_bindings TO rakazo_app;
DROP POLICY IF EXISTS evolution_linked ON public.bots;
CREATE POLICY evolution_linked ON public.bots
 FOR SELECT TO rakazo_app USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND EXISTS(SELECT FROM torchling_governance.ai_org_members m JOIN torchling_governance.ai_organizations a ON a.id=m.ai_org WHERE m.bot=bots.id AND m.link_space_id=bots."spaceId" AND a.org=nullif(current_setting('app.org_id',true),'') AND a.space_id=nullif(current_setting('app.space_id',true),'') AND a.owner_id=nullif(current_setting('app.user_id',true),'')));
DROP POLICY IF EXISTS evolution_personal ON public.agent_skills;
CREATE POLICY evolution_personal ON public.agent_skills
 FOR SELECT TO rakazo_app USING (current_setting('app.rls_bypass',true)='off' AND "userId"=nullif(current_setting('app.user_id',true),'') AND "spaceId" IN (SELECT space FROM torchling_governance.personal_workspaces WHERE org=nullif(current_setting('app.org_id',true),'') AND uid=nullif(current_setting('app.user_id',true),'')) AND source='user' AND "organizationId" IS NULL AND NOT "allSpaces");
GRANT SELECT ON torchling_governance.a_position_version TO rakazo_stage_a_evolution;
DROP POLICY IF EXISTS evolution_version ON torchling_governance.a_position_version;
CREATE POLICY evolution_version ON torchling_governance.a_position_version FOR SELECT TO rakazo_stage_a_evolution
 USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'') AND subject_id=nullif(current_setting('app.user_id',true),''));
GRANT EXECUTE ON FUNCTION public.app_organization_item(text),public.app_manage_organization_item(text),public.app_rls_bypass() TO rakazo_stage_a_evolution;
-- A confirmation login cannot call bot_skill_rows (it checks session_user).
-- Expose only fingerprints and labels of active rows for this owner. The view
-- is not updatable. No raw lesson, training, assignment or history grants.
CREATE OR REPLACE VIEW torchling_governance.evolution_position_skills
 WITH (security_barrier=true) AS
 WITH scope AS (
   SELECT a.org,a.space_id,a.owner_id,b.id AS bot
   FROM torchling_governance.ai_organizations a
   JOIN public.bots b ON b."spaceId"=a.space_id AND b."userId"=a.owner_id AND b."archivedAt" IS NULL
   JOIN public.member m ON m."organizationId"=a.org AND m."userId"=a.owner_id
   JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
   JOIN public.spaces s ON s.id=a.space_id AND s."organizationId"=a.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
   JOIN torchling_governance.company_workspaces c ON c.org=a.org
   LEFT JOIN torchling_governance.public_bot_catalog pub ON pub.org=a.org AND pub.bot=b.id AND pub.space=s.id
   LEFT JOIN torchling_governance.representative_posts post ON post.bot=b.id
   LEFT JOIN torchling_governance.workspace_requests req ON req.id=post.request AND req.org=a.org
      AND req.state='approved' AND req.result_id=b.id
   -- bot_access_workspace: for a native owner the logical workspace is
   -- either their AI organization or the company's visible public catalog.
   JOIN public.space_members sm ON sm."organizationId"=a.org AND sm."userId"=a.owner_id
      AND sm."spaceId"=coalesce(pub.catalog,s.id)
   JOIN public.spaces logical ON logical.id=sm."spaceId" AND logical."organizationId"=a.org
      AND logical."pausedAt" IS NULL AND logical."deletingAt" IS NULL
   WHERE session_user='rakazo_stage_a_evolution' AND current_user=session_user
     AND current_setting('app.rls_bypass',true)='off'
     AND a.org=nullif(current_setting('app.org_id',true),'')
     AND a.owner_id=nullif(current_setting('app.user_id',true),'')
     AND a.space_id=nullif(current_setting('app.space_id',true),'')
     AND m.role IN ('owner','admin','member') AND (pub.catalog IS NULL OR pub.catalog=c.shared)
     AND (post.recipients IS NULL OR a.owner_id=ANY(post.recipients) OR req.applicant=a.owner_id)
 ), catalog AS (
   -- Only the custom/trained branch of position_catalog can enter equipped().
   SELECT DISTINCT s.org,s.space_id,s.owner_id,n.id skill,n.name,n.content,
     CASE WHEN t.skill IS NULL THEN 'custom' ELSE 'trained' END AS source,
     encode(sha256(convert_to(n.content,'UTF8')),'hex') AS version
   FROM scope s JOIN public.agent_skills n ON n."spaceId"=s.space_id AND n."userId"=s.owner_id
   LEFT JOIN torchling_governance.personal_skill_training t ON t.skill=n.id
   WHERE n.source='user' AND n."organizationId" IS NULL AND length(n.content) BETWEEN 1 AND 100000
     AND (t.skill IS NULL OR (t.org=s.org AND t.uid=s.owner_id AND t.space=s.space_id))
     AND NOT EXISTS(SELECT FROM torchling_governance.skill_center_installs i WHERE i.native_id=n.id)
 ), bindings AS (
   SELECT s.*,x.user_id,x.skill,x.version,x.state,x.revision,x.source_kind,x.bind_kind
   FROM scope s JOIN torchling_governance.bot_skill_bindings x
     ON x.org=s.org AND x.space_id=s.space_id AND x.bot_id=s.bot
   WHERE x.source_kind IN ('custom','trained') AND x.state<>'unbound'
 ), candidates AS (
   -- An active owner position is precisely the personal/<uuid> catalog row.
   SELECT s.org,s.space_id,s.owner_id,s.bot,n.skill,n.version,n.name,n.content,
     coalesce(x.revision,p.revision) AS revision
   FROM scope s
   CROSS JOIN LATERAL torchling_governance.skill_center_bot_roles(s.org,s.owner_id,s.space_id,s.bot) r
   JOIN torchling_governance.personal_positions p ON p.org=s.org AND p.owner_id=s.owner_id
     AND p.space_id=s.space_id AND p.status='active' AND r.id='personal/'||p.id::text
   CROSS JOIN LATERAL jsonb_array_elements(p.skill_refs) j
   JOIN catalog n ON n.org=s.org AND n.space_id=s.space_id AND n.owner_id=s.owner_id
     AND n.skill=j->>'skill' AND n.version=j->>'version' AND n.source=j->>'sourceKind'
   LEFT JOIN bindings x ON x.org=s.org AND x.space_id=s.space_id AND x.bot=s.bot
     AND x.user_id=s.owner_id AND x.skill=n.skill AND x.source_kind=n.source AND x.version=n.version
   WHERE coalesce(x.state,'enabled')='enabled'
   UNION ALL
   SELECT x.org,x.space_id,x.owner_id,x.bot,x.skill,x.version,n.name,n.content,x.revision
   FROM bindings x JOIN catalog n ON n.org=x.org AND n.space_id=x.space_id AND n.owner_id=x.owner_id
     AND n.skill=x.skill AND n.source=x.source_kind AND n.version=x.version
   WHERE x.user_id=x.owner_id AND x.bind_kind='direct' AND x.state='enabled'
   UNION ALL
   -- As in bot_skill_rows, a confirmed lesson belongs to the visible Bot.
   -- Its author may be another editor. Only verified metadata leaves this view.
   SELECT x.org,x.space_id,x.owner_id,x.bot,x.skill,x.version,t.draft->>'name',t.content,x.revision
   FROM bindings x JOIN torchling_governance.teach_task_drafts t
     ON t.org=x.org AND t.space_id=x.space_id AND t.bot=x.bot AND t.id::text=x.skill AND t.version=x.version
   WHERE t.confirmed_at IS NOT NULL AND x.source_kind='trained' AND x.state='enabled'
 )
 SELECT org,space_id,owner_id,bot,skill,version,name,revision::text
 FROM candidates
 WHERE encode(sha256(convert_to(content,'UTF8')),'hex')=version
 -- Match ECMAScript String.trim(), including NBSP, line separators and BOM.
 AND btrim(content,U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')<>'';
REVOKE ALL ON torchling_governance.evolution_position_skills FROM PUBLIC,rakazo_app,rakazo_stage_a_evolution;
GRANT SELECT ON torchling_governance.evolution_position_skills TO rakazo_stage_a_evolution;
GRANT EXECUTE ON FUNCTION torchling_governance.skill_center_bot_roles(text,text,text,text) TO rakazo_stage_a_evolution;

COMMIT;
