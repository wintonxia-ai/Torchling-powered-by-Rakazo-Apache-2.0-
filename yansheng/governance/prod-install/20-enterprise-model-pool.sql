-- Online PG15 extension. No ledger mutation. During a legacy cutover use the
-- migration command, which runs this DDL and imports the pool in one transaction.
BEGIN;
SET LOCAL search_path = pg_catalog,pg_temp;
SET LOCAL lock_timeout = '5s';
DO $check$
BEGIN
 IF current_user <> 'tlowner' OR session_user <> current_user OR pg_is_in_recovery()
    OR current_setting('server_version_num')::int / 10000 <> 15 THEN
   RAISE EXCEPTION 'Requires direct owner on PG15 primary';
 END IF;
END
$check$;

CREATE TABLE IF NOT EXISTS torchling_governance.enterprise_model_map (
 org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
 source text NOT NULL, -- opaque grouping only, deliberately no personal foreign key
 model text NOT NULL,
 connection text NOT NULL UNIQUE REFERENCES public.organization_model_connections(id) ON DELETE CASCADE,
 alias text NOT NULL UNIQUE CHECK (alias ~ '^reply_[0-9a-f]{64}$'),
 enabled boolean NOT NULL DEFAULT true,
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 PRIMARY KEY(org,source,model), UNIQUE(org,connection)
);
CREATE TABLE IF NOT EXISTS torchling_governance.enterprise_model_roles (
 org text NOT NULL, role text NOT NULL CHECK(role IN ('main','approval','computer','media')),
 position integer NOT NULL CHECK(position >= 0 AND (role='main' OR position=0)),
 connection text NOT NULL, thinking_level text,
 PRIMARY KEY(org,role,position), UNIQUE(org,role,connection),
 FOREIGN KEY(org,connection) REFERENCES torchling_governance.enterprise_model_map(org,connection) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS torchling_governance.enterprise_model_events (
 org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
 revision integer NOT NULL CHECK(revision>0), actor text NOT NULL, action text NOT NULL,
 target text, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(org,revision)
);
DO $policies$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['enterprise_model_map','enterprise_model_roles','enterprise_model_events'] LOOP
   EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('ALTER TABLE torchling_governance.%I FORCE ROW LEVEL SECURITY',t);
   EXECUTE format('DROP POLICY IF EXISTS pool_access ON torchling_governance.%I',t);
   EXECUTE format('CREATE POLICY pool_access ON torchling_governance.%I TO tlowner
      USING (session_user=''tlowner'' OR public.app_rls_bypass()
        OR torchling_governance.pi_member(org,current_setting(''app.user_id'',true)))
      WITH CHECK (session_user=''tlowner'' OR public.app_rls_bypass())',t);
   EXECUTE format('DROP POLICY IF EXISTS pool_system ON torchling_governance.%I',t);
   EXECUTE format('CREATE POLICY pool_system ON torchling_governance.%I TO rakazo_app
      USING (public.app_rls_bypass()) WITH CHECK (public.app_rls_bypass())',t);
 END LOOP;
END
$policies$;
GRANT SELECT,INSERT,DELETE,UPDATE ON torchling_governance.enterprise_model_map,
 torchling_governance.enterprise_model_roles TO rakazo_app;
GRANT SELECT,INSERT ON torchling_governance.enterprise_model_events TO rakazo_app;

-- The catalog exposes role metadata only. Neither the original source nor
-- any key material is projected. Never publish an account-linked row.
CREATE OR REPLACE VIEW torchling_governance.enterprise_role_models WITH (security_barrier=true) AS
 SELECT r.org AS "organizationId",r.role,r.position,r.thinking_level AS "thinkingLevel",
   c.id,c.provider,c."modelId",c.label,p.alias,c."supportsImages"
 FROM torchling_governance.enterprise_model_roles r
 JOIN torchling_governance.enterprise_model_map p USING(org,connection)
 JOIN public.organization_model_connections c ON c."organizationId"=p.org
   AND c.id=p.connection AND c."modelId"=p.model
 WHERE p.enabled AND c."torchlingCredentialId" IS NULL AND c."torchlingMemberId" IS NULL
   AND c."secretId"<>'' AND c.ciphertext<>''
   AND (session_user='tlowner' OR public.app_rls_bypass()
     OR torchling_governance.pi_member(p.org,current_setting('app.user_id',true)));
GRANT SELECT ON torchling_governance.enterprise_role_models TO rakazo_app;

CREATE OR REPLACE VIEW torchling_governance.platform_reply_models WITH (security_barrier=true) AS
 SELECT "organizationId",position,provider,"modelId",alias AS id,"thinkingLevel"
 FROM torchling_governance.enterprise_role_models WHERE role='main';
CREATE OR REPLACE VIEW torchling_governance.available_router_models WITH (security_barrier=true) AS
 SELECT id,"organizationId",provider,"modelId",label
 FROM torchling_governance.enterprise_role_models WHERE role='main';
COMMIT;
