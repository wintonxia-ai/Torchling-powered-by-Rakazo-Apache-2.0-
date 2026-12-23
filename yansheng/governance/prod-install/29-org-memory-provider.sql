-- Online only. Keep the immutable installation ledger and plan intact.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog, torchling_governance, pg_temp;
DO $guard$
BEGIN
  IF current_user <> 'tlowner' OR NOT EXISTS (
    SELECT FROM torchling_install.migrations
    HAVING min(step)=378 AND max(step) IN (526,530) AND count(*)=max(step)-377
       AND count(DISTINCT step)=count(*)
  ) OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rakazo_app' AND NOT rolsuper AND NOT rolbypassrls)
  THEN RAISE EXCEPTION 'Expected tlowner, restricted app and complete 526/530 installation'; END IF;
END $guard$;

CREATE TABLE IF NOT EXISTS torchling_governance.org_memory_provider (
  org text PRIMARY KEY REFERENCES public.organization(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (length(provider) BETWEEN 1 AND 120),
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings)='object'),
  default_scope text NOT NULL CHECK (default_scope IN ('shared','isolated')),
  secret_id text NOT NULL UNIQUE CHECK (length(secret_id)>0),
  sealed text NOT NULL CHECK (length(sealed)>0),
  updated_at timestamptz(3) NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS torchling_governance.org_rerank_health (
  org text PRIMARY KEY REFERENCES public.organization(id) ON DELETE CASCADE,
  state text NOT NULL CHECK (state IN ('verified','reachable','offline')),
  checked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE org_memory_provider ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_memory_provider FORCE ROW LEVEL SECURITY;
ALTER TABLE org_rerank_health ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_rerank_health FORCE ROW LEVEL SECURITY;
REVOKE ALL ON org_memory_provider, org_rerank_health FROM PUBLIC;
DO $access$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_policy WHERE polrelid='org_memory_provider'::regclass AND polname='memory_admin') THEN
    CREATE POLICY memory_admin ON org_memory_provider FOR ALL TO rakazo_app USING (
      EXISTS (SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId"
        JOIN public.spaces s ON s."organizationId"=m."organizationId"
        WHERE m."organizationId"=org AND m."userId"=nullif(current_setting('app.user_id',true),'')
          AND s.id=current_setting('app.space_id',true) AND s."deletingAt" IS NULL
          AND m.role IN ('admin','owner') AND u."deactivatedAt" IS NULL)
    );
    CREATE POLICY memory_runtime ON org_memory_provider FOR SELECT TO rakazo_app USING (public.app_rls_bypass());
  END IF;
  IF NOT EXISTS (SELECT FROM pg_policy WHERE polrelid='org_rerank_health'::regclass AND polname='rerank_runtime') THEN
    CREATE POLICY rerank_runtime ON org_rerank_health FOR ALL TO rakazo_app USING (public.app_rls_bypass());
    CREATE POLICY rerank_member ON org_rerank_health FOR SELECT TO rakazo_app USING
      (torchling_governance.pi_member(org,current_setting('app.user_id',true)));
  END IF;
  IF (SELECT count(*) FROM pg_policy WHERE polrelid IN ('org_memory_provider'::regclass,'org_rerank_health'::regclass)) <> 4
  THEN RAISE EXCEPTION 'Unexpected enterprise memory policies'; END IF;
END $access$;
GRANT SELECT, INSERT, DELETE, UPDATE (provider,settings,default_scope,secret_id,sealed,updated_at)
  ON org_memory_provider TO rakazo_app;
GRANT SELECT, INSERT, UPDATE(state,checked_at) ON org_rerank_health TO rakazo_app;
COMMIT;
