-- Run directly as tlowner after stage-a/46 and prod-install/47.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog, pg_temp;
DO $install$
BEGIN
 IF current_user <> 'tlowner' OR session_user <> current_user
    OR current_setting('server_version_num')::integer / 10000 <> 15
    OR NOT pg_try_advisory_xact_lock(195326,7632)
    OR EXISTS (SELECT FROM pg_roles WHERE rolname IN ('tlowner','rakazo_app','tl_stage_a_migrator')
               AND (rolsuper OR rolbypassrls))
    OR NOT EXISTS (SELECT FROM pg_namespace WHERE nspname='torchling_governance' AND nspowner=current_user::regrole)
 THEN RAISE EXCEPTION 'Expected restricted PG15 tlowner and an exclusive migration'; END IF;
END $install$;

-- Preserve the personal-home and admin-epoch invariants. Do not enable new
-- capabilities in existing rollout rows or in the default allowed_kinds.
DO $extend$
BEGIN
 IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='torchling_governance.a_evolution_proposals'::regclass
     AND conname='a_evolution_proposals_kind_check' AND contype='c'
     AND pg_get_constraintdef(oid) LIKE '%knowledge_patch%' AND pg_get_constraintdef(oid) LIKE '%policy_model_hint%') THEN
   ALTER TABLE torchling_governance.a_evolution_proposals DROP CONSTRAINT IF EXISTS a_evolution_proposals_kind_check,
    ADD CONSTRAINT a_evolution_proposals_kind_check CHECK (
     (kind='enterprise_standard')=(admin_epoch IS NOT NULL) AND (
      (scope_kind='ai_org' AND ai_org_id IS NOT NULL AND kind IN
       ('workflow','skill','member_bot','position','org_charter','knowledge_patch','policy_model_hint')) OR
      (scope_kind='personal_home' AND ((ai_org_id IS NULL AND kind IN ('create_ai_org','enterprise_standard'))
       OR (ai_org_id IS NOT NULL AND kind='org_charter')))));
 END IF;
 IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='torchling_governance.a_evolution_rollout'::regclass
     AND conname='a_evolution_rollout_allowed_kinds_check' AND contype='c'
     AND pg_get_constraintdef(oid) LIKE '%knowledge_patch%' AND pg_get_constraintdef(oid) LIKE '%policy_model_hint%') THEN
   ALTER TABLE torchling_governance.a_evolution_rollout DROP CONSTRAINT IF EXISTS a_evolution_rollout_allowed_kinds_check,
    ADD CONSTRAINT a_evolution_rollout_allowed_kinds_check CHECK (allowed_kinds <@
      ARRAY['workflow','skill','member_bot','position','org_charter','knowledge_patch','policy_model_hint']::text[]);
 END IF;
END $extend$;

CREATE TABLE IF NOT EXISTS torchling_governance.a_bot_eval_cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org text NOT NULL,
 space_id text NOT NULL,
 ai_org_id uuid NOT NULL,
 owner_id text NOT NULL,
 subject_kind text NOT NULL CHECK (subject_kind IN ('bot','ai_org','bot_collab','human_bot_collab')),
 target_bot_id text CHECK (btrim(target_bot_id)<>''),
 target_ai_org_id uuid,
 source_ref text NOT NULL CHECK (source_ref ~ '^(run|task|meeting):[A-Za-z0-9_-]{1,180}$'),
 case_kind text NOT NULL CHECK (case_kind IN ('failure','control')),
 sanitized_input jsonb NOT NULL CHECK (jsonb_typeof(sanitized_input)='object' AND sanitized_input<>'{}'::jsonb),
 expected_criteria jsonb NOT NULL,
 human_wait_exempt boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK (target_bot_id IS NOT NULL OR target_ai_org_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS bot_eval_cases_scope ON torchling_governance.a_bot_eval_cases
 (org,space_id,owner_id,ai_org_id,created_at DESC,id DESC);

CREATE OR REPLACE FUNCTION torchling_governance.bot_eval_scores_ok(scores jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path=pg_catalog,pg_temp AS $scores$
 SELECT CASE WHEN jsonb_typeof(scores)='object' THEN
   scores ?& ARRAY['role_fulfillment','goal_attainment','task_quality','proactivity','collaboration','resource_efficiency']
   AND (SELECT count(*)=6 AND bool_and(CASE jsonb_typeof(value)
       WHEN 'null' THEN true WHEN 'number' THEN value::numeric BETWEEN 0 AND 5 ELSE false END)
     FROM jsonb_each(scores))
 ELSE false END
$scores$;
REVOKE ALL ON FUNCTION torchling_governance.bot_eval_scores_ok(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.bot_eval_scores_ok(jsonb) TO rakazo_app;

CREATE TABLE IF NOT EXISTS torchling_governance.a_bot_eval_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org text NOT NULL,
 space_id text NOT NULL,
 ai_org_id uuid NOT NULL,
 owner_id text NOT NULL,
 evaluator_bot_id text NOT NULL,
 proposer_bot_id text,
 proposal_id uuid REFERENCES torchling_governance.a_evolution_proposals(id),
 -- A run can be an aggregate. Individual replays pin the immutable case and its exemption.
 case_id uuid REFERENCES torchling_governance.a_bot_eval_cases(id),
 run_stage text NOT NULL CHECK (run_stage IN ('baseline_eval','regression_verify')),
 scores_json jsonb NOT NULL CONSTRAINT bot_eval_six_scores CHECK (torchling_governance.bot_eval_scores_ok(scores_json)),
 human_wait_exempt_applied boolean NOT NULL DEFAULT false,
 veto_triggered boolean NOT NULL DEFAULT false,
 veto_reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
 cost_fen integer NOT NULL CONSTRAINT bot_eval_budget CHECK (cost_fen BETWEEN 0 AND 200),
 verdict text NOT NULL CHECK (verdict IN ('pass','rejected','unverified')),
 evidence_summary text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT bot_eval_veto CHECK (NOT veto_triggered OR verdict = 'rejected'),
 CONSTRAINT bot_eval_reasons CHECK (jsonb_typeof(veto_reasons)='array'
   AND veto_reasons <@ '["compliance","permission_boundary","security"]'::jsonb
   AND veto_triggered=(veto_reasons<>'[]'::jsonb)),
 CONSTRAINT bot_eval_exempt CHECK (NOT human_wait_exempt_applied OR
   (scores_json->'goal_attainment'='null'::jsonb AND scores_json->'proactivity'='null'::jsonb))
);
-- Also enforce the new invariant when upgrading an existing evaluation table.
DO $regression$
BEGIN
 IF NOT EXISTS (SELECT FROM pg_constraint
    WHERE conrelid='torchling_governance.a_bot_eval_runs'::regclass
      AND conname='bot_eval_regression_proposal' AND contype='c') THEN
   ALTER TABLE torchling_governance.a_bot_eval_runs
     ADD CONSTRAINT bot_eval_regression_proposal CHECK (run_stage <> 'regression_verify' OR proposal_id IS NOT NULL);
 END IF;
END $regression$;
CREATE INDEX IF NOT EXISTS bot_eval_runs_scope ON torchling_governance.a_bot_eval_runs
 (org,space_id,owner_id,ai_org_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS bot_eval_runs_case ON torchling_governance.a_bot_eval_runs(case_id,run_stage,created_at DESC);

ALTER TABLE torchling_governance.a_bot_eval_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_bot_eval_cases FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_bot_eval_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.a_bot_eval_runs FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.a_bot_eval_cases,torchling_governance.a_bot_eval_runs FROM PUBLIC,rakazo_app;
GRANT SELECT, INSERT(org,space_id,ai_org_id,owner_id,subject_kind,target_bot_id,target_ai_org_id,
 source_ref,case_kind,sanitized_input,expected_criteria,human_wait_exempt)
 ON torchling_governance.a_bot_eval_cases TO rakazo_app;
GRANT SELECT, INSERT(org,space_id,ai_org_id,owner_id,evaluator_bot_id,proposer_bot_id,proposal_id,case_id,
 run_stage,scores_json,human_wait_exempt_applied,veto_triggered,veto_reasons,cost_fen,verdict,evidence_summary)
 ON torchling_governance.a_bot_eval_runs TO rakazo_app;

-- PostgreSQL applies USING as WITH CHECK as well. No UPDATE or DELETE privileges.
DROP POLICY IF EXISTS eval_scope ON torchling_governance.a_bot_eval_cases;
CREATE POLICY eval_scope ON torchling_governance.a_bot_eval_cases TO rakazo_app USING (
 current_setting('app.rls_bypass',true)='off'
 AND org=nullif(current_setting('app.org_id',true),'')
 AND space_id=nullif(current_setting('app.space_id',true),'')
 AND owner_id=nullif(current_setting('app.user_id',true),''));
DROP POLICY IF EXISTS eval_scope ON torchling_governance.a_bot_eval_runs;
CREATE POLICY eval_scope ON torchling_governance.a_bot_eval_runs TO rakazo_app USING (
 current_setting('app.rls_bypass',true)='off'
 AND org=nullif(current_setting('app.org_id',true),'')
 AND space_id=nullif(current_setting('app.space_id',true),'')
 AND owner_id=nullif(current_setting('app.user_id',true),''));

-- Do not grant the application access to the principals registry. Project
-- defaults in 26-project-provision can be registered as private_ai.
CREATE OR REPLACE FUNCTION torchling_governance.bot_eval_private_target(team uuid, target text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $target$
 SELECT EXISTS (
   SELECT FROM torchling_governance.evolution_owned_targets a
   JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id AND m.link_space_id IS NULL
   JOIN public.bots b ON b.id=m.bot AND b."spaceId"=a.space_id AND b."userId"=a.owner_id
   WHERE a.id=team AND b.id=target AND b."archivedAt" IS NULL AND b."parentBotId" IS NULL AND b."spawnKey" IS NULL
     AND a.org=current_setting('app.org_id',true) AND a.space_id=current_setting('app.space_id',true)
     AND a.owner_id=current_setting('app.user_id',true) AND current_setting('app.rls_bypass',true)='off'
     AND NOT EXISTS (SELECT FROM torchling_governance.public_bot_catalog c WHERE c.org=a.org AND c.bot=b.id)
     AND NOT EXISTS (SELECT FROM torchling_governance.principals p WHERE p.platform='rakazo' AND p.bot_id=b.id
       AND (p.kind='public_ai' OR p.platform_account_id LIKE 'project-bot:%'))
     AND NOT EXISTS (SELECT FROM torchling_governance.file_spaces f WHERE f.org=a.org AND f.native=a.space_id AND f.kind='project'))
$target$;
REVOKE ALL ON FUNCTION torchling_governance.bot_eval_private_target(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.bot_eval_private_target(uuid,text) TO rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.guard_eval_proposal()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $guard$
BEGIN
 IF NOT EXISTS (SELECT FROM torchling_governance.a_evolution_rollout r
    WHERE r.org=NEW.org AND r.space_id=NEW.space_id AND r.ai_org_id=NEW.ai_org_id
      AND r.enabled AND NEW.kind=ANY(r.allowed_kinds))
 OR (NEW.kind='policy_model_hint' AND (
    NOT torchling_governance.bot_eval_private_target(NEW.ai_org_id,NEW.payload_json->>'targetBotId')
    OR NEW.target_ref IS DISTINCT FROM 'policy_model_hint:'||(NEW.payload_json->>'targetBotId')))
 THEN RAISE insufficient_privilege USING MESSAGE='Evolution proposal target or rollout denied'; END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION torchling_governance.guard_eval_proposal() FROM PUBLIC;
CREATE OR REPLACE TRIGGER guard_eval_proposal BEFORE INSERT ON torchling_governance.a_evolution_proposals
 FOR EACH ROW WHEN (NEW.kind IN ('knowledge_patch','policy_model_hint'))
 EXECUTE FUNCTION torchling_governance.guard_eval_proposal();

-- Check the actual subject as well as the discriminator. In particular, an
-- employee ID must not become a Bot merely by labelling a row 'bot'.
CREATE OR REPLACE FUNCTION torchling_governance.guard_bot_eval_case()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $guard$
BEGIN
 IF NOT EXISTS (SELECT FROM torchling_governance.evolution_owned_targets a
      JOIN torchling_governance.ai_organizations t ON t.id=a.id AND t.kind='evolution'
      WHERE a.id=NEW.ai_org_id AND a.org=NEW.org AND a.space_id=NEW.space_id AND a.owner_id=NEW.owner_id)
 OR (NEW.target_bot_id IS NOT NULL AND NOT EXISTS (
      SELECT FROM public.bots b WHERE b.id=NEW.target_bot_id AND b."userId"=NEW.owner_id
       AND b."spaceId"=NEW.space_id AND b."archivedAt" IS NULL))
 OR (NEW.target_ai_org_id IS NOT NULL AND NOT EXISTS (
      SELECT FROM torchling_governance.evolution_owned_targets a WHERE a.id=NEW.target_ai_org_id
       AND a.org=NEW.org AND a.space_id=NEW.space_id AND a.owner_id=NEW.owner_id))
 THEN RAISE insufficient_privilege USING MESSAGE='Invalid evaluation subject'; END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION torchling_governance.guard_bot_eval_case() FROM PUBLIC;
CREATE OR REPLACE TRIGGER guard_bot_eval_case BEFORE INSERT ON torchling_governance.a_bot_eval_cases
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.guard_bot_eval_case();

-- Invoker rights are essential: an invisible proposal or case cannot authorize a run.
CREATE OR REPLACE FUNCTION torchling_governance.guard_bot_eval_run()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $guard$
BEGIN
 IF NEW.evaluator_bot_id=NEW.proposer_bot_id OR NOT EXISTS (
   SELECT FROM torchling_governance.ai_organizations a
   JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id AND m.link_space_id IS NULL
   JOIN torchling_governance.private_bot_positions p ON p.bot=m.bot AND p.owner_id=a.owner_id AND p.space_id=a.space_id
   JOIN public.bots b ON b.id=m.bot AND b."spaceId"=a.space_id AND b."userId"=a.owner_id AND b."archivedAt" IS NULL
   WHERE a.id=NEW.ai_org_id AND a.org=NEW.org AND a.space_id=NEW.space_id AND a.owner_id=NEW.owner_id
    AND a.kind='evolution' AND a.archived_at IS NULL AND a.paused_at IS NULL
    AND m.bot=NEW.evaluator_bot_id AND m.bot<>a.leader AND m.template_id='BOT-E02'
    AND 'ROLE-012'=ANY(p.roles) AND NOT ('ROLE-011'=ANY(p.roles)))
 OR (NEW.proposal_id IS NOT NULL AND NOT EXISTS (
   SELECT FROM torchling_governance.a_evolution_proposals p
   WHERE p.id=NEW.proposal_id AND p.org=NEW.org AND p.space_id=NEW.space_id
     AND p.owner_id=NEW.owner_id AND p.ai_org_id=NEW.ai_org_id AND p.scope_kind='ai_org'
     AND p.proposer_bot_id<>NEW.evaluator_bot_id
     AND (NEW.proposer_bot_id IS NULL OR NEW.proposer_bot_id=p.proposer_bot_id)))
 THEN RAISE insufficient_privilege USING MESSAGE='Independent E02 evaluator required'; END IF;
 IF NEW.case_id IS NOT NULL AND NOT EXISTS (
   SELECT FROM torchling_governance.a_bot_eval_cases c
   WHERE c.id=NEW.case_id AND c.org=NEW.org AND c.space_id=NEW.space_id AND c.owner_id=NEW.owner_id
    AND c.ai_org_id=NEW.ai_org_id AND c.target_bot_id IS DISTINCT FROM NEW.evaluator_bot_id
    AND c.human_wait_exempt=NEW.human_wait_exempt_applied)
 THEN RAISE insufficient_privilege USING MESSAGE='Evaluation case or exemption mismatch'; END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION torchling_governance.guard_bot_eval_run() FROM PUBLIC;
CREATE OR REPLACE TRIGGER guard_bot_eval_run BEFORE INSERT ON torchling_governance.a_bot_eval_runs
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.guard_bot_eval_run();
COMMIT;
