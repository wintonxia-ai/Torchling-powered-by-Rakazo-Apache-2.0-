-- C1. Isolated migration owner only, after T47 RLS and company-workspaces.
-- No service principal, grants, role membership or deployment key is bootstrapped.
BEGIN;
SET LOCAL lock_timeout='2s';
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rakazo_app' AND NOT rolsuper AND NOT rolbypassrls)
     OR pg_has_role('rakazo_app',current_user,'MEMBER')
     OR to_regprocedure('torchling_governance.t47_role(text)') IS NULL THEN
    RAISE EXCEPTION 'Require an isolated owner and tenant role';
  END IF;
END $$;

-- An UNLOGGED latch cannot be trusted after recovery. Also bind it to the
-- database, postmaster and a generation held outside backups by the gateway.
CREATE UNLOGGED TABLE IF NOT EXISTS torchling_governance.customer_gate (
  org text PRIMARY KEY REFERENCES torchling_governance.company_workspaces(org),
  generation uuid NOT NULL UNIQUE, database_oid oid NOT NULL, started timestamptz NOT NULL,
  state text NOT NULL CHECK (state IN ('closed','purged','open'))
);
CREATE TABLE IF NOT EXISTS torchling_governance.customer_scope (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org text NOT NULL REFERENCES torchling_governance.company_workspaces(org),
  generation uuid NOT NULL, service_user text NOT NULL, space_id text NOT NULL,
  customer_key text NOT NULL CHECK (length(btrim(customer_key)) BETWEEN 1 AND 160),
  user_key text NOT NULL CHECK (length(btrim(user_key)) BETWEEN 1 AND 160),
  project_id text NOT NULL, purpose text NOT NULL CHECK (length(btrim(purpose)) BETWEEN 1 AND 160),
  bot_id text NOT NULL, permission_version text NOT NULL CHECK (length(btrim(permission_version)) BETWEEN 1 AND 160),
  epoch bigint NOT NULL, opened_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
  CHECK (expires_at>opened_at AND isfinite(expires_at) AND
    expires_at<=((opened_at AT TIME ZONE 'Asia/Shanghai')::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
);
CREATE INDEX IF NOT EXISTS customer_scope_cutoff ON torchling_governance.customer_scope(org,expires_at);
CREATE TABLE IF NOT EXISTS torchling_governance.customer_record (
  id uuid PRIMARY KEY, scope_id uuid NOT NULL REFERENCES torchling_governance.customer_scope(id) ON DELETE CASCADE,
  request_id uuid NOT NULL, line integer NOT NULL, speaker text NOT NULL,
  body text NOT NULL CHECK(body LIKE 'rkz1:%' AND length(body)<=65536), created_at timestamptz NOT NULL,
  CHECK ((line=1 AND speaker IN ('customer','assistant')) OR (line=2 AND speaker IN ('admin','assistant'))),
  UNIQUE(scope_id,request_id)
);
CREATE TABLE IF NOT EXISTS torchling_governance.customer_audit (
  trace_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org text NOT NULL,
  actor_id text, action text NOT NULL CHECK (action IN ('list','detail','append','revoke','sweep','close','purge','release')),
  affected bigint NOT NULL CHECK(affected>=0), recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE OR REPLACE TRIGGER immutable_customer_audit BEFORE UPDATE OR DELETE OR TRUNCATE
  ON torchling_governance.customer_audit FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.reject_event_change();
-- Deny all direct access. Only the narrow owner projections below can access rows.
ALTER TABLE torchling_governance.customer_gate ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.customer_scope ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.customer_record ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.customer_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.customer_gate,torchling_governance.customer_scope,
  torchling_governance.customer_record,torchling_governance.customer_audit FROM PUBLIC,rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.customer_open(p_org text,p_generation uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM FROM torchling_governance.customer_gate g WHERE g.org=p_org AND g.generation=p_generation
    AND g.state='open' AND g.started=pg_postmaster_start_time()
    AND g.database_oid=(SELECT oid FROM pg_database WHERE datname=current_database()) FOR SHARE;
  RETURN FOUND;
END $$;

-- The native session/member relationship remains required. If a human has
-- also been enrolled, its suspension or revoked binding must take effect.
CREATE OR REPLACE FUNCTION torchling_governance.customer_actor_active(p_org text,p_uid text)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE allowed boolean;
BEGIN
  SELECT p.status='active' AND EXISTS (
    SELECT FROM torchling_governance.rakazo_organization_binding b
      WHERE b.organization_id=p.organization_id AND b.platform_organization_id=p_org)
    INTO allowed FROM torchling_governance.principals p
    WHERE p.kind='human' AND p.platform='rakazo' AND p.platform_account_id=p_uid FOR SHARE;
  RETURN NOT FOUND OR allowed IS TRUE;
END $$;

-- Recheck the approved Space, original source authority and actual Bot on every access.
CREATE OR REPLACE FUNCTION torchling_governance.customer_live(s torchling_governance.customer_scope)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF s.opened_at>clock_timestamp() OR s.expires_at<=clock_timestamp()
    OR NOT torchling_governance.customer_actor_active(s.org,s.service_user) THEN RETURN false; END IF;
  PERFORM FROM torchling_governance.workspace_requests w
    JOIN torchling_governance.project_sources src ON src.project_id=w.source
    JOIN torchling_governance.principals p ON p.principal_id=src.owner_id AND p.kind='human'
      AND p.status='active' AND p.platform='rakazo'
    JOIN torchling_governance.rakazo_organization_binding b ON b.organization_id=p.organization_id
      AND b.platform_organization_id=w.org
    JOIN public.spaces sp ON sp.id=w.result_id AND sp."organizationId"=w.org
    JOIN public.bots bot ON bot.id=s.bot_id AND bot."spaceId"=sp.id AND bot."archivedAt" IS NULL
    JOIN public.member m ON m."organizationId"=w.org AND m."userId"=s.service_user
    JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
    JOIN public.space_members sm ON sm."organizationId"=w.org AND sm."spaceId"=sp.id AND sm."userId"=m."userId"
    WHERE w.org=s.org AND w.kind='project' AND w.state='approved' AND w.source=s.project_id
      AND w.result_id=s.space_id AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL
      AND m.role IN ('member','admin','owner') AND sm.role IN ('owner','member')
      AND src.enabled AND src.state='active' AND src.version>0 AND src.version=src.highest_seen
      AND src.authority_epoch=s.epoch AND src.valid_until>clock_timestamp()
      AND torchling_governance.bot_access_workspace(s.org,s.service_user,s.bot_id,s.space_id)=s.space_id
    FOR SHARE OF w,src,p,b,sp,bot,m,u,sm;
  RETURN FOUND AND s.expires_at>clock_timestamp();
END $$;

-- Privileged service ingestion only. A fresh random authorization id for every
-- acceptance prevents renewal or resubmission from bringing back an old URL.
CREATE OR REPLACE FUNCTION torchling_governance.customer_enroll(
  p_org text,p_generation uuid,p_service text,p_space text,p_customer text,p_user text,
  p_project text,p_purpose text,p_bot text,p_version text,p_issued timestamptz,p_until timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
DECLARE
  s torchling_governance.customer_scope;
  stamp timestamptz;
BEGIN
  IF NOT torchling_governance.customer_open(p_org,p_generation) THEN RETURN NULL; END IF;
  SELECT authority_epoch,valid_until INTO s.epoch,s.expires_at FROM torchling_governance.project_sources
    WHERE project_id=p_project FOR SHARE;
  stamp:=clock_timestamp();
  IF NOT FOUND OR p_issued IS NULL OR p_until IS NULL OR p_issued>stamp OR p_until<=stamp
    OR (p_issued AT TIME ZONE 'Asia/Shanghai')::date<>(stamp AT TIME ZONE 'Asia/Shanghai')::date
    THEN RETURN NULL; END IF;
  s.id:=gen_random_uuid(); s.org:=p_org; s.generation:=p_generation;
  s.service_user:=p_service; s.space_id:=p_space; s.customer_key:=p_customer; s.user_key:=p_user;
  s.project_id:=p_project; s.purpose:=p_purpose; s.bot_id:=p_bot; s.permission_version:=p_version;
  s.opened_at:=stamp;
  s.expires_at:=least(p_until,s.expires_at,
    ((stamp AT TIME ZONE 'Asia/Shanghai')::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai');
  IF NOT torchling_governance.customer_live(s) THEN RETURN NULL; END IF;
  INSERT INTO torchling_governance.customer_scope SELECT s.*;
  RETURN s.id;
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.customer_admin(p_org text,p_session text)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM FROM public.session se JOIN public.member m ON m."userId"=se."userId"
    JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
    JOIN torchling_governance.rakazo_organization_binding b ON b.platform_organization_id=m."organizationId"
    WHERE m."organizationId"=p_org AND m.role IN ('owner','admin') AND b.organization_id='yansheng'
      AND se.id=p_session AND se."userId"=nullif(current_setting('app.user_id',true),'')
      AND se."expiresAt">timezone('UTC',clock_timestamp())
      AND torchling_governance.t47_role(p_org) IN ('owner','admin')
      AND torchling_governance.customer_actor_active(p_org,m."userId") FOR SHARE OF se,m,u,b;
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.customer_identity(s torchling_governance.customer_scope)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('authorizationId',s.id,'customerKey',s.customer_key,'userKey',s.user_key,
    'permissionVersion',s.permission_version,'purpose',s.purpose,'projectId',s.project_id,'botId',s.bot_id,
    'spaceId',s.space_id,'userId',s.service_user)
$$;

-- Internal line ingestion is only callable by the trusted service role at G4.
-- The HTTP app can only append line 1 as customer via customer_exchange.
CREATE OR REPLACE FUNCTION torchling_governance.customer_append(
  p_org text,p_generation uuid,p_scope jsonb,p_line integer,p_speaker text,
  p_request uuid,p_id uuid,p_body text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
DECLARE
  s torchling_governance.customer_scope; r torchling_governance.customer_record;
  replay boolean;
BEGIN
  IF NOT torchling_governance.customer_open(p_org,p_generation) THEN RETURN '{"code":"CLOSED"}'; END IF;
  SELECT * INTO s FROM torchling_governance.customer_scope
    WHERE org=p_org AND generation=p_generation AND id=(p_scope->>'authorizationId')::uuid FOR UPDATE;
  IF NOT FOUND OR torchling_governance.customer_identity(s) IS DISTINCT FROM p_scope
      OR NOT torchling_governance.customer_live(s) THEN RETURN '{"code":"FORBIDDEN"}'; END IF;
  SELECT * INTO r FROM torchling_governance.customer_record WHERE scope_id=s.id AND request_id=p_request;
  replay:=FOUND;
  IF replay THEN
    IF r.line<>p_line OR r.speaker<>p_speaker THEN RETURN '{"code":"CONFLICT"}'; END IF;
  ELSE
    INSERT INTO torchling_governance.customer_record(id,scope_id,request_id,line,speaker,body,created_at)
      VALUES(p_id,s.id,p_request,p_line,p_speaker,p_body,clock_timestamp()) RETURNING * INTO r;
  END IF;
  INSERT INTO torchling_governance.customer_audit(org,actor_id,action,affected)
    VALUES(p_org,s.service_user,'append',CASE WHEN replay THEN 0 ELSE 1 END);
  IF clock_timestamp()>=s.expires_at THEN RAISE EXCEPTION 'Expired' USING ERRCODE='P1103'; END IF;
  RETURN jsonb_build_object('id',r.id,'expiresAt',s.expires_at,'replayed',replay,'body',r.body);
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.customer_exchange(
  p_org text,p_generation uuid,p_session text,p_scope jsonb,p_line integer,p_id uuid,
  p_request uuid,p_new_id uuid,p_body text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
DECLARE
  caller text:=nullif(current_setting('app.user_id',true),'');
  tenant text:=nullif(current_setting('app.space_id',true),'');
  result jsonb; s torchling_governance.customer_scope;
BEGIN
  IF caller IS NULL OR tenant IS NULL OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
    OR p_line IS NULL OR p_line NOT IN (1,2) THEN RETURN '{"code":"FORBIDDEN"}'; END IF;
  IF p_scope IS NULL THEN
    IF p_request IS NOT NULL OR NOT torchling_governance.customer_admin(p_org,p_session)
      THEN RETURN '{"code":"FORBIDDEN"}'; END IF;
  ELSE
    IF p_session IS NOT NULL OR p_line<>1 OR p_scope->>'userId' IS DISTINCT FROM caller
       OR p_scope->>'spaceId' IS DISTINCT FROM tenant
       OR torchling_governance.t47_role(p_org) IS NULL THEN RETURN '{"code":"FORBIDDEN"}'; END IF;
    IF p_request IS NOT NULL THEN
      RETURN torchling_governance.customer_append(p_org,p_generation,p_scope,1,'customer',p_request,p_new_id,p_body);
    END IF;
  END IF;
  IF NOT torchling_governance.customer_open(p_org,p_generation) THEN RETURN '{"code":"CLOSED"}'; END IF;
  IF p_scope IS NOT NULL THEN
    SELECT * INTO s FROM torchling_governance.customer_scope WHERE org=p_org AND generation=p_generation
      AND id=(p_scope->>'authorizationId')::uuid FOR SHARE;
    IF NOT FOUND OR torchling_governance.customer_identity(s) IS DISTINCT FROM p_scope
        OR NOT torchling_governance.customer_live(s) THEN RETURN '{"code":"FORBIDDEN"}'; END IF;
  END IF;
  WITH eligible AS MATERIALIZED (
    SELECT a AS item FROM torchling_governance.customer_scope a
    WHERE a.org=p_org AND a.generation=p_generation AND (p_scope IS NULL OR a.id=s.id)
      AND a.expires_at>clock_timestamp() AND (p_id IS NULL OR EXISTS (
        SELECT FROM torchling_governance.customer_record x WHERE x.id=p_id AND x.scope_id=a.id AND x.line=p_line))
    ORDER BY a.id FOR SHARE OF a
  ), live AS MATERIALIZED (
    SELECT e.item FROM eligible e WHERE torchling_governance.customer_live(e.item)
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'line',r.line,'speaker',r.speaker,
    'createdAt',r.created_at,'expiresAt',(l.item).expires_at,'body',CASE WHEN p_id IS NULL THEN NULL ELSE r.body END,
    'scope',torchling_governance.customer_identity(l.item))
    ORDER BY r.created_at DESC,r.id),'[]'::jsonb) INTO result
    FROM live l JOIN torchling_governance.customer_record r ON r.scope_id=(l.item).id
    WHERE r.line=p_line AND (p_id IS NULL OR r.id=p_id)
      AND r.created_at>=(l.item).opened_at AND r.created_at<=clock_timestamp() AND (l.item).expires_at>clock_timestamp();
  INSERT INTO torchling_governance.customer_audit(org,actor_id,action,affected)
    VALUES(p_org,caller,CASE WHEN p_id IS NULL THEN 'list' ELSE 'detail' END,jsonb_array_length(result));
  RETURN jsonb_build_object('records',result);
END $$;

-- Recheck after key lookup and the gateway's live permission check, without
-- holding locks during external work or returning a second copy of the data.
CREATE OR REPLACE FUNCTION torchling_governance.customer_delivery(
  p_org text,p_generation uuid,p_session text,p_scope jsonb,p_ids uuid[])
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
DECLARE
  caller text:=nullif(current_setting('app.user_id',true),'');
  tenant text:=nullif(current_setting('app.space_id',true),'');
  matched integer:=0;
  cutoff timestamptz:='infinity';
  s torchling_governance.customer_scope;
BEGIN
  IF caller IS NULL OR tenant IS NULL OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
    OR p_ids IS NULL THEN RETURN false; END IF;
  IF p_scope IS NULL THEN
    IF NOT torchling_governance.customer_admin(p_org,p_session) THEN RETURN false; END IF;
  ELSIF p_session IS NOT NULL OR p_scope->>'userId' IS DISTINCT FROM caller
      OR p_scope->>'spaceId' IS DISTINCT FROM tenant OR cardinality(p_ids)<>1
      OR torchling_governance.t47_role(p_org) IS NULL THEN RETURN false;
  END IF;
  IF NOT torchling_governance.customer_open(p_org,p_generation) THEN RETURN false; END IF;
  FOR s IN SELECT a.* FROM torchling_governance.customer_scope a WHERE a.org=p_org
      AND a.generation=p_generation AND a.id=ANY(p_ids) ORDER BY a.id FOR SHARE LOOP
    IF (p_scope IS NOT NULL AND torchling_governance.customer_identity(s) IS DISTINCT FROM p_scope)
      OR NOT torchling_governance.customer_live(s) THEN RETURN false; END IF;
    matched:=matched+1;
    cutoff:=least(cutoff,s.expires_at);
  END LOOP;
  RETURN matched=cardinality(p_ids) AND clock_timestamp()<cutoff;
END $$;

REVOKE ALL ON FUNCTION torchling_governance.customer_delivery(text,uuid,text,jsonb,uuid[]),
  torchling_governance.customer_open(text,uuid),
  torchling_governance.customer_actor_active(text,text),
  torchling_governance.customer_live(torchling_governance.customer_scope),
  torchling_governance.customer_identity(torchling_governance.customer_scope),
  torchling_governance.customer_admin(text,text),
  torchling_governance.customer_enroll(text,uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz),
  torchling_governance.customer_append(text,uuid,jsonb,integer,text,uuid,uuid,text),
  torchling_governance.customer_exchange(text,uuid,text,jsonb,integer,uuid,uuid,uuid,text) FROM PUBLIC,rakazo_app;
GRANT EXECUTE ON FUNCTION torchling_governance.customer_delivery(text,uuid,text,jsonb,uuid[]),
  torchling_governance.customer_exchange(text,uuid,text,jsonb,integer,uuid,uuid,uuid,text)
  TO rakazo_app;
COMMIT;
