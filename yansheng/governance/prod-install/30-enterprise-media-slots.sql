-- Online PG15 extension after 20–29. Keep both installation ledgers immutable.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '30s';

DO $guard$
BEGIN
 IF current_user <> 'tlowner' OR session_user <> current_user OR pg_is_in_recovery()
    OR current_setting('server_version_num')::int / 10000 <> 15
    OR NOT EXISTS (SELECT FROM torchling_install.migrations
      HAVING min(step)=378 AND max(step) IN (526,530) AND count(*)=max(step)-377
         AND count(DISTINCT step)=count(*))
    OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rakazo_app' AND NOT rolsuper AND NOT rolbypassrls)
    OR NOT EXISTS (SELECT FROM pg_class WHERE oid='public.organization_model_connections'::regclass
      AND relrowsecurity AND relkind='r')
    OR NOT EXISTS (SELECT FROM pg_class WHERE oid='torchling_governance.enterprise_role_models'::regclass
      AND relkind='v' AND relowner='tlowner'::regrole AND 'security_barrier=true'=ANY(reloptions))
    OR (SELECT count(*) FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace
      AND relkind='r' AND relowner='tlowner'::regrole AND relname IN
        ('enterprise_model_map','enterprise_model_roles','enterprise_model_events')) <> 3
    OR EXISTS (SELECT FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace
      AND relkind IN ('r','p') AND NOT (relrowsecurity AND relforcerowsecurity))
 THEN RAISE EXCEPTION 'Requires direct tlowner on PG15 primary with complete 526/530 ledger and protected enterprise pool';
 END IF;
END $guard$;

-- Only migrate rows that predate the second seat. Never reclassify later custom assignments.
LOCK TABLE torchling_governance.enterprise_model_roles IN SHARE ROW EXCLUSIVE MODE;
DO $slots$
DECLARE old_rule text;
BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO old_rule FROM pg_constraint
 WHERE conrelid='torchling_governance.enterprise_model_roles'::regclass AND conname='enterprise_model_roles_check';
 IF old_rule IS NOT NULL THEN
   IF old_rule <> $rule$(("position" >= 0) AND ((role = 'main'::text) OR ("position" = 0)))$rule$
     THEN RAISE EXCEPTION 'Unexpected prior role check'; END IF;
   ALTER TABLE torchling_governance.enterprise_model_roles
     DROP CONSTRAINT enterprise_model_roles_check,
     ADD CONSTRAINT enterprise_model_roles_slots CHECK (
       position >= 0 AND (role='main' OR position=0 OR (role='media' AND position=1)));
   UPDATE torchling_governance.enterprise_model_roles r SET position=1
   FROM torchling_governance.enterprise_model_map p
   WHERE r.role='media' AND r.position=0 AND p.org=r.org AND p.connection=r.connection
     AND lower(p.model) IN ('happywan','happywan-prime','wan3.0-video-prime',
       'doubao-seedance-2.6-flash','doubao-seedance-2.6',
       'google/veo-3.1-lite','google/veo-3.1-fast','google/veo-3.1');
 END IF;
 IF NOT EXISTS (SELECT FROM pg_constraint
   WHERE conrelid='torchling_governance.enterprise_model_roles'::regclass
     AND conname='enterprise_model_roles_slots' AND convalidated AND contype='c'
     AND pg_get_expr(conbin,conrelid)=$rule$(("position" >= 0) AND ((role = 'main'::text) OR ("position" = 0) OR ((role = 'media'::text) AND ("position" = 1))))$rule$)
 THEN RAISE EXCEPTION 'Unexpected media slot constraint'; END IF;
END $slots$;

-- Expose a purpose bit, never the approver's identity or any key material.
-- Endpoint aliases carry the same restriction as their declared premium SKU.
ALTER TABLE torchling_governance.enterprise_model_map
  ADD COLUMN IF NOT EXISTS premium_video boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS premium_authorized_by text;
CREATE OR REPLACE VIEW torchling_governance.enterprise_role_models_with_access
 WITH (security_barrier=true) AS
 SELECT r.*, (p.premium_video OR lower(p.model)='doubao-seedance-2.6') AS admin_only
 FROM torchling_governance.enterprise_role_models r
 JOIN torchling_governance.enterprise_model_map p ON p.org=r."organizationId" AND p.connection=r.id
 WHERE NOT (p.premium_video OR lower(p.model)='doubao-seedance-2.6')
   OR (r.role='media' AND r.position=1 AND nullif(btrim(p.premium_authorized_by),'') IS NOT NULL);
GRANT SELECT ON torchling_governance.enterprise_role_models_with_access TO rakazo_app;

-- One organization-wide cap in yuan. Absence and zero both prohibit paid requests.
CREATE TABLE IF NOT EXISTS torchling_governance.enterprise_model_budgets (
 org text PRIMARY KEY REFERENCES public.organization(id) ON DELETE CASCADE,
 monthly_budget_cny numeric(15,6) NOT NULL CHECK (monthly_budget_cny BETWEEN 0 AND 999999999.999999),
 updated_by text NOT NULL CHECK (length(updated_by)>0)
);
ALTER TABLE torchling_governance.enterprise_model_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.enterprise_model_budgets FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.enterprise_model_budgets FROM PUBLIC;
DO $budget$
BEGIN
 IF NOT EXISTS (SELECT FROM pg_policy WHERE polrelid='torchling_governance.enterprise_model_budgets'::regclass) THEN
   CREATE POLICY budget_system ON torchling_governance.enterprise_model_budgets FOR ALL TO rakazo_app
     USING (public.app_rls_bypass()) WITH CHECK (public.app_rls_bypass());
 END IF;
 IF (SELECT count(*) FROM pg_policy WHERE polrelid='torchling_governance.enterprise_model_budgets'::regclass) <> 1
    OR NOT EXISTS (SELECT FROM pg_policy WHERE polrelid='torchling_governance.enterprise_model_budgets'::regclass
      AND polname='budget_system' AND polroles=ARRAY['rakazo_app'::regrole::oid]
      AND pg_get_expr(polqual,polrelid)='public.app_rls_bypass()'
      AND pg_get_expr(polwithcheck,polrelid)='public.app_rls_bypass()')
 THEN RAISE EXCEPTION 'Unexpected budget access policy'; END IF;
END $budget$;
GRANT SELECT, INSERT, UPDATE ON torchling_governance.enterprise_model_budgets TO rakazo_app;
COMMIT;
