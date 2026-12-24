BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='4s';

-- A day belongs to the enterprise and human, never to an individual space.
CREATE TABLE IF NOT EXISTS torchling_governance.meta_creation_daily (
 org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
 owner_user_id text NOT NULL, quota_day date NOT NULL,
 kind text NOT NULL CHECK(kind IN ('organization','bot','skill')),
 used int NOT NULL CHECK(used BETWEEN 1 AND CASE kind WHEN 'organization' THEN 1 WHEN 'bot' THEN 3 ELSE 5 END),
 PRIMARY KEY(org,owner_user_id,quota_day,kind)
);
ALTER TABLE torchling_governance.meta_creation_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.meta_creation_daily FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.meta_creation_daily FROM PUBLIC;
DROP POLICY IF EXISTS meta_owner ON torchling_governance.meta_creation_daily;
CREATE POLICY meta_owner ON torchling_governance.meta_creation_daily TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND owner_user_id=nullif(current_setting('app.user_id',true),'') AND EXISTS (SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member'))) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND owner_user_id=nullif(current_setting('app.user_id',true),'') AND EXISTS (SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')));
GRANT SELECT(org,owner_user_id,quota_day,kind,used), INSERT(org,owner_user_id,quota_day,kind,used), UPDATE(used) ON torchling_governance.meta_creation_daily TO rakazo_stage_a_evolution;

CREATE TABLE IF NOT EXISTS torchling_governance.meta_creation_confirmations (
 token_sha256 text PRIMARY KEY CHECK(token_sha256 ~ '^[a-f0-9]{64}$'),
 org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
 owner_user_id text NOT NULL, space_id text NOT NULL, proposal_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('organization','bot','skill','attach','workflow')),
 effect_key text NOT NULL, quota_day date NOT NULL,
 permissions_sha256 text NOT NULL CHECK(permissions_sha256 ~ '^[a-f0-9]{64}$'),
 preview_sha256 text NOT NULL CHECK(preview_sha256 ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL, consumed_at timestamptz,
 CHECK(consumed_at IS NULL OR consumed_at<=expires_at),
 UNIQUE(org,owner_user_id,space_id,proposal_id,kind,effect_key,token_sha256)
);
ALTER TABLE torchling_governance.meta_creation_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.meta_creation_confirmations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.meta_creation_confirmations FROM PUBLIC;
DROP POLICY IF EXISTS meta_owner ON torchling_governance.meta_creation_confirmations;
CREATE POLICY meta_owner ON torchling_governance.meta_creation_confirmations TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND owner_user_id=nullif(current_setting('app.user_id',true),'') AND EXISTS (SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')) AND space_id=nullif(current_setting('app.space_id',true),'')) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND owner_user_id=nullif(current_setting('app.user_id',true),'') AND EXISTS (SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')) AND space_id=nullif(current_setting('app.space_id',true),''));
GRANT SELECT(token_sha256,org,owner_user_id,space_id,proposal_id,kind,effect_key,quota_day,permissions_sha256,preview_sha256,expires_at), INSERT(token_sha256,org,owner_user_id,space_id,proposal_id,kind,effect_key,quota_day,permissions_sha256,preview_sha256,expires_at), UPDATE(consumed_at) ON torchling_governance.meta_creation_confirmations TO rakazo_stage_a_evolution;

GRANT SELECT(consumed_at) ON torchling_governance.meta_creation_confirmations TO rakazo_stage_a_evolution;
DROP POLICY IF EXISTS meta_once ON torchling_governance.meta_creation_confirmations;
CREATE POLICY meta_once ON torchling_governance.meta_creation_confirmations AS RESTRICTIVE FOR UPDATE TO rakazo_stage_a_evolution USING (consumed_at IS NULL AND expires_at>clock_timestamp()) WITH CHECK(consumed_at IS NOT NULL);

CREATE TABLE IF NOT EXISTS torchling_governance.meta_creation_effects (
 org text NOT NULL, owner_user_id text NOT NULL, space_id text NOT NULL, kind text NOT NULL,
 effect_key text NOT NULL, proposal_id uuid NOT NULL, token_sha256 text NOT NULL,
 request_id uuid NOT NULL, result_ref text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org,owner_user_id,kind,effect_key), UNIQUE(org,owner_user_id,request_id),
 FOREIGN KEY(org,owner_user_id,space_id,proposal_id,kind,effect_key,token_sha256)
 REFERENCES torchling_governance.meta_creation_confirmations(org,owner_user_id,space_id,proposal_id,kind,effect_key,token_sha256) ON DELETE CASCADE
);
ALTER TABLE torchling_governance.meta_creation_effects ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.meta_creation_effects FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.meta_creation_effects FROM PUBLIC;
DROP POLICY IF EXISTS meta_owner ON torchling_governance.meta_creation_effects;
CREATE POLICY meta_owner ON torchling_governance.meta_creation_effects TO rakazo_stage_a_evolution USING (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND owner_user_id=nullif(current_setting('app.user_id',true),'') AND EXISTS (SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')) AND space_id=nullif(current_setting('app.space_id',true),'')) WITH CHECK (current_setting('app.rls_bypass',true)='off' AND org=nullif(current_setting('app.org_id',true),'') AND owner_user_id=nullif(current_setting('app.user_id',true),'') AND EXISTS (SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'') AND m."userId"=nullif(current_setting('app.user_id',true),'') AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')) AND space_id=nullif(current_setting('app.space_id',true),''));
GRANT SELECT(org,owner_user_id,space_id,kind,effect_key,proposal_id,token_sha256,request_id,result_ref), INSERT(org,owner_user_id,space_id,kind,effect_key,proposal_id,token_sha256,request_id,result_ref) ON torchling_governance.meta_creation_effects TO rakazo_stage_a_evolution;

DROP POLICY IF EXISTS effect_consumed ON torchling_governance.meta_creation_effects;
CREATE POLICY effect_consumed ON torchling_governance.meta_creation_effects AS RESTRICTIVE FOR INSERT TO rakazo_stage_a_evolution WITH CHECK(EXISTS(SELECT FROM torchling_governance.meta_creation_confirmations c WHERE c.token_sha256=meta_creation_effects.token_sha256 AND c.consumed_at IS NOT NULL));

COMMIT;
