-- Install after the native platform schema, only on an enrolled test instance.
BEGIN;
CREATE TABLE IF NOT EXISTS torchling_governance.company_workspaces (
 org text PRIMARY KEY REFERENCES public.organization(id) ON DELETE CASCADE,
 shared text NOT NULL UNIQUE, FOREIGN KEY(shared,org) REFERENCES public.spaces(id,"organizationId")
);
CREATE TABLE IF NOT EXISTS torchling_governance.public_bot_resource_spaces (
  bot text PRIMARY KEY REFERENCES public.bots(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  org text NOT NULL REFERENCES torchling_governance.company_workspaces(org),
  space text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (space,org) REFERENCES public.spaces(id,"organizationId")
);
CREATE OR REPLACE FUNCTION torchling_governance.reserve_public_bot_space(org_id text, bot_id text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  catalog text;
  dest text;
BEGIN
  SELECT shared INTO STRICT catalog FROM torchling_governance.company_workspaces WHERE org=org_id FOR SHARE;
  PERFORM pg_advisory_xact_lock(hashtextextended('public_bot_space/'||bot_id,0));
  SELECT space INTO dest FROM torchling_governance.public_bot_resource_spaces
    WHERE bot=bot_id AND org=org_id;
  IF dest IS NOT NULL THEN RETURN dest; END IF;
  IF EXISTS (SELECT 1 FROM public.bots WHERE id=bot_id AND "spaceId"<>catalog) THEN
    RAISE EXCEPTION 'Bot outside enterprise catalog' USING ERRCODE='23514';
  END IF;
  dest:=gen_random_uuid()::text;
  INSERT INTO public.spaces(id,"organizationId",name) VALUES(dest,org_id,'公共 Bot 资源空间');
  INSERT INTO torchling_governance.public_bot_resource_spaces(bot,org,space) VALUES(bot_id,org_id,dest);
  RETURN dest;
END; $$;

CREATE OR REPLACE FUNCTION torchling_governance.guard_public_bot_resource_space()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='space_members' THEN
    IF EXISTS(SELECT 1 FROM torchling_governance.public_bot_resource_spaces WHERE space=NEW."spaceId") THEN
      RAISE EXCEPTION 'Use the enterprise workspace to access this Bot' USING ERRCODE='23514';
    END IF;
  ELSE
    IF NEW."archivedAt" IS NULL AND EXISTS(
      SELECT 1 FROM torchling_governance.company_workspaces WHERE shared=NEW."spaceId") THEN
      RAISE EXCEPTION 'Active public Bots require a dedicated resource Space' USING ERRCODE='23514';
    END IF;
    IF EXISTS(SELECT 1 FROM torchling_governance.public_bot_resource_spaces
              WHERE space=NEW."spaceId" AND bot<>NEW.id) OR
       EXISTS(SELECT 1 FROM torchling_governance.public_bot_resource_spaces r
              JOIN torchling_governance.company_workspaces c ON c.org=r.org
              WHERE r.bot=NEW.id AND NEW."spaceId" NOT IN (r.space,c.shared)) THEN
      RAISE EXCEPTION 'Bot resource Space mismatch' USING ERRCODE='23514';
    END IF;
    IF TG_OP='UPDATE' AND OLD."spaceId"<>NEW."spaceId" AND EXISTS(
      SELECT 1 FROM torchling_governance.public_bot_resource_spaces WHERE bot=OLD.id AND space=OLD."spaceId") THEN
      RAISE EXCEPTION 'Public Bot already bound to a resource Space' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END; $$;
CREATE OR REPLACE TRIGGER public_bot_space_boundary BEFORE INSERT OR UPDATE OF "spaceId","archivedAt" ON public.bots
  FOR EACH ROW EXECUTE FUNCTION torchling_governance.guard_public_bot_resource_space();
CREATE OR REPLACE TRIGGER public_bot_space_membership BEFORE INSERT OR UPDATE OF "spaceId" ON public.space_members
  FOR EACH ROW EXECUTE FUNCTION torchling_governance.guard_public_bot_resource_space();

-- Existing callers can use the catalog during a rolling upgrade. Bot identity must
-- match its registered Space once the native bot is moved to it.
CREATE OR REPLACE VIEW torchling_governance.public_bot_catalog AS
SELECT c.org,c.shared AS catalog,b.id AS bot,b."spaceId" AS space
FROM torchling_governance.company_workspaces c
JOIN public.spaces s ON s.id=c.shared AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
JOIN public.bots b ON b."spaceId"=c.shared
UNION ALL
SELECT r.org,c.shared,r.bot,r.space
FROM torchling_governance.public_bot_resource_spaces r
JOIN torchling_governance.company_workspaces c ON c.org=r.org
JOIN public.spaces s ON s.id=c.shared AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
JOIN public.spaces d ON d.id=r.space AND d."pausedAt" IS NULL AND d."deletingAt" IS NULL
JOIN public.bots b ON b.id=r.bot AND b."spaceId"=r.space;

CREATE TABLE IF NOT EXISTS torchling_governance.personal_workspaces (
 org text NOT NULL, uid text NOT NULL, space text NOT NULL UNIQUE,
 PRIMARY KEY(org,uid), FOREIGN KEY(org,uid) REFERENCES public.member("organizationId","userId") ON DELETE CASCADE,
 FOREIGN KEY(space,org) REFERENCES public.spaces(id,"organizationId") ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS torchling_governance.workspace_requests (
 id uuid PRIMARY KEY, org text NOT NULL REFERENCES torchling_governance.company_workspaces(org),
 applicant text NOT NULL, kind text NOT NULL CHECK(kind IN ('bot','project')), source text NOT NULL,
 snapshot jsonb NOT NULL, audience text[] NOT NULL, reason text NOT NULL, authority_epoch bigint,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','rejected')),
 result_id text, decided_by text, created_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS workspace_request_once ON torchling_governance.workspace_requests(org,kind,source)
 WHERE state IN ('approved','pending');
CREATE TABLE IF NOT EXISTS torchling_governance.representative_posts (
 bot text PRIMARY KEY REFERENCES public.bots(id) ON DELETE CASCADE,
 request uuid NOT NULL UNIQUE REFERENCES torchling_governance.workspace_requests(id),
 brief text NOT NULL DEFAULT '', skills text NOT NULL DEFAULT '', recipients text[], revision integer NOT NULL DEFAULT 1
);
ALTER TABLE torchling_governance.representative_posts ADD COLUMN IF NOT EXISTS selected_by text;
ALTER TABLE torchling_governance.representative_posts ADD COLUMN IF NOT EXISTS selected_at timestamptz;
-- The membership bootstrap can enumerate candidate Spaces before runAsTenant.
-- It must not learn a source decision from an unbound (org,uid) pair. Recompute
-- manager after selecting the Space. A caller's home can anchor a different
-- project, but only in the same company. No raw source rows go to the app.
CREATE OR REPLACE FUNCTION torchling_governance.workspace_lead(orgid text, uid text, project text, epoch bigint DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS (
   SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId"
   JOIN public.space_members sm ON sm."userId"=u.id AND sm."organizationId"=m."organizationId"
   JOIN public.spaces a ON a.id=sm."spaceId" AND a."organizationId"=m."organizationId"
   JOIN torchling_governance.company_workspaces c ON c.org=m."organizationId"
   JOIN torchling_governance.rakazo_organization_binding o ON o.platform_organization_id=c.org
   JOIN torchling_governance.principals p ON p.organization_id=o.organization_id AND p.platform_account_id=u.id
   JOIN torchling_governance.project_sources s ON s.owner_id=p.principal_id
   WHERE current_setting('app.rls_bypass',true)='off' AND uid=nullif(current_setting('app.user_id',true),'')
     AND a.id=nullif(current_setting('app.space_id',true),'') AND m."organizationId"=orgid AND u.id=uid
     AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member') AND sm.role IN ('owner','member')
     AND a."pausedAt" IS NULL AND a."deletingAt" IS NULL AND (a.id<>c.shared OR m.role IN ('admin','owner'))
     AND p.kind='human' AND p.platform='rakazo' AND p.status='active'
     AND s.project_id=project AND s.enabled AND s.version=s.highest_seen AND s.version>0
     AND s.state='active' AND s.valid_until>clock_timestamp()
     AND (epoch IS NULL OR (epoch=s.authority_epoch AND EXISTS (
       SELECT FROM torchling_governance.workspace_requests w
       JOIN public.spaces target ON target.id=w.result_id AND target."organizationId"=w.org
       JOIN public.space_members owner_member ON owner_member."spaceId"=target.id
          AND owner_member."organizationId"=w.org AND owner_member."userId"=w.applicant
       WHERE w.org=orgid AND w.applicant=uid AND w.kind='project' AND w.state='approved'
         AND w.source=s.project_id AND w.authority_epoch=epoch
         AND target."pausedAt" IS NULL AND target."deletingAt" IS NULL
     )))
 )
$$;

-- Sources eligible for a new application need not have an approved Space yet.
CREATE OR REPLACE FUNCTION torchling_governance.workspace_sources(orgid text,uid text)
RETURNS TABLE(project_id text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT s.project_id FROM torchling_governance.project_sources s
 WHERE torchling_governance.workspace_lead(orgid,uid,s.project_id,NULL)
$$;

-- Preserve the original FOR SHARE on both authority rows. The only delegated
-- check is for an admin deciding the exact pending request, never an arbitrary uid.
CREATE OR REPLACE FUNCTION torchling_governance.lock_workspace_source(
 orgid text,uid text,project text,epoch bigint,approval uuid)
RETURNS TABLE(authority_epoch bigint) LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor text:=nullif(current_setting('app.user_id',true),'');
BEGIN
 IF approval IS NULL THEN
   IF NOT torchling_governance.workspace_lead(orgid,uid,project,epoch) THEN RETURN; END IF;
 ELSIF current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off' OR NOT EXISTS (
   SELECT FROM torchling_governance.workspace_requests w
   JOIN public.member m ON m."organizationId"=w.org AND m."userId"=actor AND m.role IN ('admin','owner')
   JOIN public."user" u ON u.id=actor AND u."deactivatedAt" IS NULL
   JOIN public.spaces a ON a."organizationId"=w.org AND a.id=nullif(current_setting('app.space_id',true),'')
   JOIN public.space_members sm ON sm."spaceId"=a.id AND sm."organizationId"=w.org AND sm."userId"=actor
   WHERE w.id=approval AND w.org=orgid AND w.kind='project' AND w.applicant=uid AND w.state='pending'
     AND w.source=project AND w.authority_epoch=epoch AND coalesce(w.snapshot->>'origin','')<>'proposal'
     AND a."pausedAt" IS NULL AND a."deletingAt" IS NULL AND sm.role IN ('member','owner')
 ) THEN RETURN; END IF;
 RETURN QUERY SELECT s.authority_epoch FROM torchling_governance.project_sources s
 JOIN torchling_governance.principals p ON p.principal_id=s.owner_id
 JOIN torchling_governance.rakazo_organization_binding o ON o.organization_id=p.organization_id
 JOIN public.member m ON m."organizationId"=o.platform_organization_id AND m."userId"=p.platform_account_id
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 WHERE o.platform_organization_id=orgid AND u.id=uid AND m.role IN ('admin','owner','member')
   AND p.kind='human' AND p.platform='rakazo' AND p.status='active'
   AND s.project_id=project AND s.enabled AND s.version=s.highest_seen AND s.version>0
   AND s.state='active' AND s.valid_until>clock_timestamp() AND (epoch IS NULL OR epoch=s.authority_epoch)
 FOR SHARE OF s,p;
END;
$$;
-- Home creation is a system operation before a session exists. Use the same
-- verified context as native RLS. A tenant may never bootstrap a different home.
CREATE OR REPLACE FUNCTION torchling_governance.check_home_context()
RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp AS $context$
BEGIN
  IF public.app_rls_bypass() IS NOT TRUE
     OR nullif(current_setting('app.user_id',true),'') IS NOT NULL
     OR nullif(current_setting('app.space_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'Company initialization requires system context' USING ERRCODE='42501';
  END IF;
END;
$context$;
REVOKE EXECUTE ON FUNCTION torchling_governance.check_home_context() FROM PUBLIC;
CREATE OR REPLACE FUNCTION torchling_governance.ensure_workspaces(orgid text,uid text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE ws text; personal text; r text;
BEGIN
 IF pg_has_role(current_user,to_regrole('rakazo_app'),'USAGE') AND NOT pg_has_role(current_user,
   (SELECT relowner FROM pg_class WHERE oid='torchling_governance.personal_workspaces'::regclass),'USAGE')
 THEN PERFORM torchling_governance.check_home_context(); END IF;
 SELECT shared INTO ws FROM torchling_governance.company_workspaces WHERE org=orgid;
 SELECT m.role INTO r FROM public.member m JOIN public."user" u ON u.id=m."userId"
   WHERE m."organizationId"=orgid AND m."userId"=uid AND u."deactivatedAt" IS NULL FOR SHARE OF m,u;
 IF ws IS NULL OR r IS NULL OR r NOT IN ('admin','owner','member') THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('company-home/'||orgid||'/'||uid,0));
 INSERT INTO public.space_members(id,"spaceId","organizationId","userId",role,"createdAt")
 VALUES(gen_random_uuid()::text,ws,orgid,uid,CASE WHEN r='member' THEN 'member' ELSE 'owner' END,now())
 ON CONFLICT("spaceId","userId") DO UPDATE SET role=EXCLUDED.role WHERE space_members.role<>EXCLUDED.role;
 SELECT space INTO personal FROM torchling_governance.personal_workspaces WHERE org=orgid AND personal_workspaces.uid=ensure_workspaces.uid;
 IF personal IS NULL THEN
 SELECT s.id INTO personal FROM public.spaces s JOIN public.space_members m ON m."spaceId"=s.id
 WHERE s."organizationId"=orgid AND s."createdByUserId"=uid AND m."userId"=uid AND m.role='owner' AND s.id<>ws
 AND s."deletingAt" IS NULL AND NOT EXISTS(SELECT 1 FROM public.space_members x WHERE x."spaceId"=s.id AND x."userId"<>uid)
 AND NOT EXISTS(SELECT 1 FROM torchling_governance.workspace_requests w WHERE w.kind='project' AND w.result_id=s.id)
 ORDER BY s."createdAt",s.id LIMIT 1;
 IF personal IS NULL THEN
 personal:=gen_random_uuid()::text;
 INSERT INTO public.spaces(id,"organizationId",name,"createdByUserId") VALUES(personal,orgid,'私人空间',uid);
 INSERT INTO public.space_members(id,"spaceId","organizationId","userId",role,"createdAt") VALUES(gen_random_uuid()::text,personal,orgid,uid,'owner',now());
 END IF;
 INSERT INTO torchling_governance.personal_workspaces(org,uid,space) VALUES(orgid,uid,personal);
 END IF;
 INSERT INTO public.space_setting_overrides("spaceId","userId",setting) VALUES(personal,uid,'credentials')
 ON CONFLICT DO NOTHING;
END;$$;
REVOKE EXECUTE ON FUNCTION torchling_governance.ensure_workspaces(text,text) FROM PUBLIC;
-- One designated recipient for each personal workspace, including existing homes.
ALTER TABLE torchling_governance.personal_workspaces ADD COLUMN IF NOT EXISTS main_bot text
 REFERENCES public.bots(id) DEFERRABLE INITIALLY DEFERRED;
CREATE OR REPLACE FUNCTION torchling_governance.bind_main_bot() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE candidate text;
BEGIN
 IF NEW.main_bot IS NULL THEN
   SELECT id INTO candidate FROM public.bots WHERE "spaceId"=NEW.space AND "userId"=NEW.uid
     AND "archivedAt" IS NULL ORDER BY "createdAt",id LIMIT 1 FOR SHARE;
   IF candidate IS NULL THEN
     candidate:=gen_random_uuid()::text;
     INSERT INTO public.bots(id,"spaceId","userId",name,color,"updatedAt","crossSpaceCommunication")
       VALUES(candidate,NEW.space,NEW.uid,coalesce((SELECT 'Torchling · '||nullif(trim(name),'') FROM public."user" WHERE id=NEW.uid),'我的 Torchling'),'#0e7490',now(),false);
   END IF;
   NEW.main_bot:=candidate;
 END IF;
 PERFORM 1 FROM public.bots WHERE id=NEW.main_bot AND "spaceId"=NEW.space AND "userId"=NEW.uid
   AND "archivedAt" IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION '请选择本人私人空间内的可用 Bot'; END IF;
 INSERT INTO public.threads(id,"spaceId","userId","botId") VALUES(gen_random_uuid()::text,NEW.space,NEW.uid,NEW.main_bot)
   ON CONFLICT ("botId") WHERE "botId" IS NOT NULL AND "isHome" = true DO NOTHING;
 RETURN NEW;
END;$$;
CREATE OR REPLACE TRIGGER bind_main_bot BEFORE INSERT OR UPDATE OF main_bot,uid,space ON torchling_governance.personal_workspaces
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.bind_main_bot();
UPDATE torchling_governance.personal_workspaces SET main_bot=NULL WHERE main_bot IS NULL;
SET CONSTRAINTS torchling_governance.personal_workspaces_main_bot_fkey IMMEDIATE;
ALTER TABLE torchling_governance.personal_workspaces ALTER COLUMN main_bot SET NOT NULL;
SET CONSTRAINTS torchling_governance.personal_workspaces_main_bot_fkey DEFERRED;
CREATE OR REPLACE FUNCTION torchling_governance.keep_main_bot_active() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM torchling_governance.personal_workspaces WHERE main_bot=OLD.id) THEN
   RAISE EXCEPTION '请先更换私人空间的主 Bot';
 END IF;
 RETURN NEW;
END;$$;
CREATE OR REPLACE TRIGGER keep_main_bot_active BEFORE UPDATE OF "spaceId","userId","archivedAt" ON public.bots
 FOR EACH ROW WHEN(NEW."spaceId" IS DISTINCT FROM OLD."spaceId" OR NEW."userId" IS DISTINCT FROM OLD."userId" OR NEW."archivedAt" IS DISTINCT FROM OLD."archivedAt")
 EXECUTE FUNCTION torchling_governance.keep_main_bot_active();
CREATE TABLE IF NOT EXISTS torchling_governance.main_bot_deliveries(
 sender text NOT NULL REFERENCES public.bots(id) ON DELETE CASCADE, recipient text NOT NULL, nonce uuid NOT NULL,
 PRIMARY KEY(sender,recipient,nonce)
);

-- Existing private homes get the same dedicated vault without copying or removing credentials.
INSERT INTO public.space_setting_overrides("spaceId","userId",setting)
 SELECT home.space,home.uid,'credentials' FROM torchling_governance.personal_workspaces home
 JOIN public.space_members m ON m."spaceId"=home.space AND m."userId"=home.uid
 ON CONFLICT DO NOTHING;
-- Private AI organizations have a native Space and an identity independent of the enterprise.
CREATE TABLE IF NOT EXISTS torchling_governance.ai_organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org text NOT NULL, owner_id text NOT NULL,
  space_id text NOT NULL UNIQUE, leader text NOT NULL REFERENCES public.bots(id),
  kind text NOT NULL CHECK(kind IN ('evolution','coding','custom')), is_default boolean NOT NULL DEFAULT false,
  name text NOT NULL, charter text NOT NULL, template_version text NOT NULL DEFAULT 'V2.3',
  request_id uuid NOT NULL, revision integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(org,owner_id,request_id), FOREIGN KEY(org,owner_id) REFERENCES public.member("organizationId","userId") ON DELETE CASCADE,
  FOREIGN KEY(space_id,org) REFERENCES public.spaces(id,"organizationId") ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS one_default_evolution ON torchling_governance.ai_organizations(org,owner_id) WHERE is_default;
CREATE OR REPLACE VIEW torchling_governance.private_skill_workspaces AS
 SELECT org,uid,space,main_bot FROM torchling_governance.personal_workspaces
 UNION ALL
 SELECT org,owner_id,space_id,leader FROM torchling_governance.ai_organizations;

CREATE TABLE IF NOT EXISTS torchling_governance.ai_org_members (
  ai_org uuid NOT NULL REFERENCES torchling_governance.ai_organizations(id) ON DELETE CASCADE,
  bot text PRIMARY KEY REFERENCES public.bots(id) ON DELETE CASCADE, template_id text NOT NULL,
  template_revision integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS torchling_governance.ai_org_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ai_org uuid NOT NULL REFERENCES torchling_governance.ai_organizations(id) ON DELETE CASCADE,
  author text NOT NULL, base_revision integer NOT NULL, charter text NOT NULL,
  approved_message text UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), approved_at timestamptz
);

CREATE OR REPLACE FUNCTION torchling_governance.visible_workspaces(orgid text, userid text)
RETURNS TABLE(id text,kind text,manager boolean) LANGUAGE sql STABLE AS $$
 SELECT sm."spaceId",CASE WHEN sm."spaceId"=c.shared THEN 'shared' WHEN h.space IS NOT NULL THEN 'private' WHEN ai.id IS NOT NULL THEN 'ai-organization' ELSE 'project' END,
 CASE WHEN sm."spaceId"=c.shared THEN m.role IN ('admin','owner') WHEN h.space IS NOT NULL THEN true WHEN ai.id IS NOT NULL THEN false
 ELSE w.applicant=userid AND (coalesce(w.snapshot->>'origin','')='proposal' OR (w.authority_epoch IS NOT NULL AND torchling_governance.workspace_lead(orgid,userid,w.source,w.authority_epoch))) END
 FROM public.space_members sm JOIN public.member m ON m."userId"=sm."userId" AND m."organizationId"=sm."organizationId"
 JOIN torchling_governance.company_workspaces c ON c.org=m."organizationId"
 JOIN public.spaces s ON s.id=sm."spaceId" AND s."organizationId"=c.org AND s."deletingAt" IS NULL AND s."pausedAt" IS NULL
 LEFT JOIN torchling_governance.ai_organizations ai ON ai.org=c.org AND ai.owner_id=userid AND ai.space_id=s.id
 LEFT JOIN torchling_governance.personal_workspaces h ON h.org=c.org AND h.space=s.id AND h.uid=userid
 LEFT JOIN torchling_governance.workspace_requests w ON w.org=c.org AND w.kind='project' AND w.state='approved' AND w.result_id=s.id
 WHERE m."userId"=userid AND c.org=orgid AND m.role IN ('owner','admin','member')
 AND (s.id=c.shared OR h.space IS NOT NULL OR ai.id IS NOT NULL OR (w.id IS NOT NULL AND (w.applicant=userid OR userid=ANY(w.audience))))
$$;
CREATE OR REPLACE FUNCTION torchling_governance.bot_principal_active(company text, target_bot text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 SELECT NOT EXISTS (
   SELECT 1 FROM torchling_governance.rakazo_organization_binding ob
   JOIN torchling_governance.principals f ON f.organization_id=ob.organization_id
   WHERE ob.platform_organization_id=company AND f.platform = 'rakazo'
     AND f.bot_id = target_bot AND f.status <> 'active'
 )
$$;
ALTER FUNCTION torchling_governance.bot_principal_active(text, text) OWNER TO tlowner;
REVOKE ALL ON FUNCTION torchling_governance.bot_principal_active(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.bot_principal_active(text, text) TO rakazo_app;

-- Resolve the employee-facing workspace for a Bot without giving the employee
-- membership of the Bot's storage Space. Audience restrictions apply on every use.
CREATE OR REPLACE FUNCTION torchling_governance.bot_access_workspace(org_id text, uid text, bot_id text, native_space text)
RETURNS text LANGUAGE sql STABLE AS $$
 SELECT coalesce(pub.catalog,s.id) FROM public.bots b
 JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=org_id
 LEFT JOIN torchling_governance.public_bot_catalog pub ON pub.org=org_id AND pub.bot=b.id AND pub.space=s.id
 LEFT JOIN torchling_governance.representative_posts post ON post.bot=b.id
 LEFT JOIN torchling_governance.workspace_requests w ON w.id=post.request AND w.org=org_id AND w.state='approved' AND w.result_id=b.id
 JOIN torchling_governance.visible_workspaces(org_id,uid) v ON v.id=coalesce(pub.catalog,s.id)
 JOIN public."user" u ON u.id=uid AND u."deactivatedAt" IS NULL
 WHERE b.id=bot_id AND torchling_governance.bot_principal_active(org_id, b.id) AND s.id=native_space AND b."archivedAt" IS NULL
 AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 AND (post.recipients IS NULL OR uid=ANY(post.recipients) OR w.applicant=uid)
$$;
CREATE TABLE IF NOT EXISTS torchling_governance.chat_model_choice (
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  uid text NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  bot text NOT NULL REFERENCES public.bots(id) ON DELETE CASCADE,
  connection text NOT NULL REFERENCES public.organization_model_connections(id) ON DELETE CASCADE,
  PRIMARY KEY(org,uid,bot)
);
CREATE TABLE IF NOT EXISTS torchling_governance.directory_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  uid text NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  name text NOT NULL, digest text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS directory_credentials_owner ON torchling_governance.directory_credentials(org,uid);
-- Attribute each call once, even if its space is later removed or transferred.
CREATE TABLE IF NOT EXISTS torchling_governance.usage_record_org (
  usage_id text PRIMARY KEY REFERENCES public.usage_records(id) ON DELETE CASCADE, org text NOT NULL
);
CREATE INDEX IF NOT EXISTS usage_record_org_org_idx ON torchling_governance.usage_record_org(org,usage_id);
CREATE OR REPLACE FUNCTION torchling_governance.attribute_usage_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO torchling_governance.usage_record_org(usage_id,org)
    SELECT NEW.id,"organizationId" FROM public.spaces WHERE id=NEW."spaceId" ON CONFLICT DO NOTHING;
  RETURN NEW;
END; $$;
CREATE OR REPLACE TRIGGER torchling_usage_org AFTER INSERT ON public.usage_records FOR EACH ROW EXECUTE FUNCTION torchling_governance.attribute_usage_record();
INSERT INTO torchling_governance.usage_record_org(usage_id,org)
  SELECT u.id,s."organizationId" FROM public.usage_records u JOIN public.spaces s ON s.id=u."spaceId"
  WHERE NOT EXISTS(SELECT 1 FROM torchling_governance.usage_record_org a WHERE a.usage_id=u.id) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS torchling_governance.company_approval_rule (
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text, effect text NOT NULL,
  "matchKind" text NOT NULL, "matchValue" text NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS company_approval_rule_match ON torchling_governance.company_approval_rule(org,"matchKind",lower("matchValue"));
CREATE TABLE IF NOT EXISTS torchling_governance.company_review_mode (
  org text PRIMARY KEY REFERENCES public.organization(id) ON DELETE CASCADE, enabled boolean NOT NULL, "skipApprovals" boolean NOT NULL
);
CREATE TABLE IF NOT EXISTS torchling_governance.bot_specs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), publisher text NOT NULL REFERENCES public.bots(id) ON DELETE CASCADE,
 title text NOT NULL, payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'), version integer NOT NULL DEFAULT 1,
 active boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS bot_specs_publisher ON torchling_governance.bot_specs(publisher);
CREATE TABLE IF NOT EXISTS torchling_governance.bot_spec_grants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), spec uuid NOT NULL REFERENCES torchling_governance.bot_specs ON DELETE CASCADE,
 consumer text NOT NULL REFERENCES public.bots(id) ON DELETE CASCADE, owner_id text NOT NULL, space_id text NOT NULL,
 reason text NOT NULL, state text NOT NULL CHECK(state IN ('registered','pending','approved','denied','revoked')),
 key_hash text UNIQUE, decided_by text, decided_at timestamptz, UNIQUE(spec,consumer)
);
-- Each operation derives eligibility from current membership and both bots' current locations.
CREATE OR REPLACE FUNCTION torchling_governance.spec_catalog(orgid text, caller text, viewer text, runspace text)
RETURNS TABLE(id uuid,title text,version integer,publisher text,source_name text,owner_id text,space_id text) LANGUAGE sql STABLE AS $$
 SELECT spec.id,spec.title,spec.version,p.id,p.name,b."userId",src.id
 FROM public.bots b JOIN public.spaces src ON src.id=b."spaceId" AND src."organizationId"=orgid
 JOIN public.member m ON m."organizationId"=orgid AND m."userId"=b."userId" AND m.role IN ('owner','admin','member')
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN public.member vm ON vm."organizationId"=orgid AND vm."userId"=viewer AND vm.role IN ('owner','admin','member')
 JOIN public."user" vu ON vu.id=viewer AND vu."deactivatedAt" IS NULL
 LEFT JOIN torchling_governance.public_bot_catalog caller_pub ON caller_pub.org=orgid AND caller_pub.bot=b.id AND caller_pub.space=src.id
 JOIN torchling_governance.visible_workspaces(orgid,viewer) v ON v.id=coalesce(caller_pub.catalog,src.id)
 JOIN torchling_governance.visible_workspaces(orgid,b."userId") ov ON ov.id=v.id
 JOIN torchling_governance.company_workspaces cw ON cw.org=orgid
 JOIN torchling_governance.public_bot_catalog pub ON pub.org=cw.org
 JOIN public.spaces dest ON dest.id=pub.space AND dest."organizationId"=orgid
 JOIN public.bots p ON p.id=pub.bot AND p."spaceId"=dest.id JOIN torchling_governance.bot_specs spec ON spec.publisher=p.id
 LEFT JOIN torchling_governance.representative_posts pp ON pp.bot=p.id
 LEFT JOIN torchling_governance.representative_posts cp ON cp.bot=b.id
 WHERE b.id=caller AND src.id=runspace AND b.id<>p.id AND spec.active
 AND b."archivedAt" IS NULL AND p."archivedAt" IS NULL AND src."pausedAt" IS NULL AND dest."pausedAt" IS NULL
 AND src."deletingAt" IS NULL AND dest."deletingAt" IS NULL
 AND (cp.recipients IS NULL OR viewer=b."userId" OR viewer=ANY(cp.recipients))
 AND (pp.recipients IS NULL OR ((viewer=p."userId" OR viewer=ANY(pp.recipients)) AND (b."userId"=p."userId" OR b."userId"=ANY(pp.recipients))))
$$;
CREATE OR REPLACE FUNCTION torchling_governance.call_spec(orgid text, caller text, viewer text, runspace text, operation text, spec_id uuid, purpose text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE item record; grant_state text; answer jsonb;
BEGIN
 IF operation='list' THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'version',c.version,'publisher',c.source_name,'access',coalesce(g.state,'none')) ORDER BY c.title,c.id),'[]'::jsonb)
  INTO answer FROM torchling_governance.spec_catalog(orgid,caller,viewer,runspace) c LEFT JOIN torchling_governance.bot_spec_grants g ON g.spec=c.id AND g.consumer=caller AND g.owner_id=c.owner_id AND g.space_id=c.space_id;
  RETURN jsonb_build_object('interfaces',answer);
 END IF;
 SELECT * INTO item FROM torchling_governance.spec_catalog(orgid,caller,viewer,runspace) WHERE id=spec_id;
 IF NOT FOUND THEN RETURN '{"error":"接口不可用"}'::jsonb; END IF;
 IF operation='request' THEN
  IF viewer<>item.owner_id OR purpose IS NULL OR length(trim(purpose)) NOT BETWEEN 1 AND 500 THEN RETURN '{"error":"请由调用 Bot 的负责人提交用途"}'::jsonb; END IF;
  INSERT INTO torchling_governance.bot_spec_grants AS g(spec,consumer,owner_id,space_id,reason,state)
   VALUES(spec_id,caller,item.owner_id,item.space_id,trim(purpose),'pending')
   ON CONFLICT(spec,consumer) DO UPDATE SET state='pending',reason=excluded.reason,id=gen_random_uuid(),
   owner_id=excluded.owner_id,space_id=excluded.space_id,decided_by=NULL,decided_at=NULL,key_hash=CASE WHEN g.owner_id=excluded.owner_id AND g.space_id=excluded.space_id THEN g.key_hash END
   WHERE g.state IN ('registered','denied','revoked') OR g.owner_id<>excluded.owner_id OR g.space_id<>excluded.space_id;
  SELECT state INTO grant_state FROM torchling_governance.bot_spec_grants WHERE spec=spec_id AND consumer=caller;
  RETURN jsonb_build_object('access',grant_state);
 END IF;
 IF operation='read' THEN
  SELECT jsonb_build_object('id',s.id,'title',s.title,'version',s.version,'data',s.payload) INTO answer
  FROM torchling_governance.spec_catalog(orgid,caller,viewer,runspace) c JOIN torchling_governance.bot_specs s ON s.id=c.id
  JOIN torchling_governance.bot_spec_grants g ON g.spec=s.id AND g.consumer=caller AND g.owner_id=c.owner_id AND g.space_id=c.space_id AND g.state='approved'
  WHERE c.id=spec_id FOR SHARE OF g,s;
  IF FOUND THEN RETURN answer; END IF;
 END IF;
 RETURN '{"error":"尚未获得该接口的读取授权"}'::jsonb;
END; $$;

CREATE TABLE IF NOT EXISTS torchling_governance.public_bot_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bot text NOT NULL REFERENCES public.bots(id) ON DELETE CASCADE,
  name text NOT NULL, contents bytea NOT NULL CHECK (octet_length(contents) BETWEEN 1 AND 10485760),
  publisher text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS public_bot_files_by_bot ON torchling_governance.public_bot_files(bot,created_at DESC);
CREATE TABLE IF NOT EXISTS torchling_governance.public_bot_guides (
  bot text PRIMARY KEY REFERENCES public.bots(id) ON DELETE CASCADE,
  responsibilities text NOT NULL, collaboration text NOT NULL, example text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0)
);
CREATE TABLE IF NOT EXISTS torchling_governance.company_voice (
  org text PRIMARY KEY REFERENCES public.organization(id) ON DELETE CASCADE, provider text NOT NULL,
  "voiceId" text NOT NULL, "speechModel" text NOT NULL, "secretId" text NOT NULL, ciphertext text NOT NULL
);
-- Contracted RMB rates, specific to an endpoint/provider, exact model and time period.
CREATE TABLE IF NOT EXISTS torchling_governance.model_cny_rate (
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  provider text NOT NULL, model text NOT NULL, starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK(ends_at > starts_at),
  input numeric NOT NULL CHECK(input>=0), output numeric NOT NULL CHECK(output>=0),
  cache_read numeric NOT NULL CHECK(cache_read>=0), cache_write numeric NOT NULL CHECK(cache_write>=0),
  PRIMARY KEY(org,provider,model,starts_at)
);
CREATE TABLE IF NOT EXISTS torchling_governance.enterprise_standard_versions (
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision > 0),
  version text NOT NULL CHECK (version = btrim(version) AND length(version) BETWEEN 1 AND 64),
  content text NOT NULL CHECK (length(btrim(content)) BETWEEN 1 AND 32000),
  published_by text NOT NULL,
  publisher text NOT NULL,
  published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org, revision),
  UNIQUE (org, version)
);

-- The private-position triggers need a negative public-Bot check. Do not
-- grant them a directory of Bot identities. Preserve the native bots RLS.
CREATE OR REPLACE FUNCTION torchling_governance.workspace_private_bot(
 orgid text,uid text,spaceid text,botid text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS (
  SELECT FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=orgid
  JOIN public.member m ON m."organizationId"=s."organizationId" AND m."userId"=b."userId"
  JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
  JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."organizationId"=orgid AND sm."userId"=u.id
  WHERE b.id=botid AND b."spaceId"=spaceid AND b."userId"=uid AND b."archivedAt" IS NULL
    AND m.role IN ('member','admin','owner') AND sm.role='owner' AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
    AND ((current_setting('app.rls_bypass',true)='off' AND nullif(current_setting('app.user_id',true),'')=uid
          AND nullif(current_setting('app.space_id',true),'')=spaceid)
      OR (public.app_rls_bypass() IS TRUE AND nullif(current_setting('app.user_id',true),'') IS NULL
          AND nullif(current_setting('app.space_id',true),'') IS NULL))
    AND (EXISTS (SELECT FROM torchling_governance.personal_workspaces h WHERE (h.org,h.uid,h.space)=(orgid,uid,spaceid))
      OR EXISTS (SELECT FROM torchling_governance.ai_organizations a WHERE (a.org,a.owner_id,a.space_id)=(orgid,uid,spaceid)))
    AND NOT EXISTS (SELECT FROM torchling_governance.principals p
      WHERE p.bot_id=b.id AND p.platform='rakazo' AND p.kind='public_ai')
 )
$$;

-- Keep existing owner backfills invoker-only. This branch confers no rights.
CREATE OR REPLACE FUNCTION torchling_governance.private_position_eligible(
 orgid text,uid text,spaceid text,botid text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF pg_has_role(current_user,(SELECT relowner FROM pg_class
       WHERE oid='torchling_governance.principals'::regclass),'USAGE') THEN
   RETURN NOT EXISTS (SELECT FROM torchling_governance.principals p
     WHERE p.bot_id=botid AND p.platform='rakazo' AND p.kind='public_ai');
 END IF;
 RETURN torchling_governance.workspace_private_bot(orgid,uid,spaceid,botid);
END;
$$;
REVOKE EXECUTE ON FUNCTION torchling_governance.private_position_eligible(text,text,text,text) FROM PUBLIC;

-- A dedicated NOLOGIN owner must be pre-created by the DBA. It is never
-- granted to the runtime. Only a migration administrator may assume it.
DO $reader$
DECLARE f regprocedure;
BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='torchling_workspace_reader'
    AND NOT (rolsuper OR rolbypassrls OR rolcanlogin OR rolcreatedb OR rolcreaterole OR rolreplication))
    OR EXISTS (SELECT FROM pg_auth_members WHERE member=to_regrole('torchling_workspace_reader'))
    OR has_schema_privilege('torchling_workspace_reader','torchling_governance','CREATE')
 THEN RAISE EXCEPTION 'Pre-create an isolated torchling_workspace_reader NOLOGIN without schema CREATE'; END IF;
 GRANT USAGE ON SCHEMA public,torchling_governance TO torchling_workspace_reader;
 GRANT SELECT(id,"deactivatedAt") ON public."user" TO torchling_workspace_reader;
 GRANT SELECT("organizationId","userId",role) ON public.member TO torchling_workspace_reader;
 GRANT SELECT("organizationId","userId","spaceId",role) ON public.space_members TO torchling_workspace_reader;
 GRANT SELECT(id,"organizationId","pausedAt","deletingAt") ON public.spaces TO torchling_workspace_reader;
 GRANT SELECT(id,"spaceId","userId","archivedAt") ON public.bots TO torchling_workspace_reader;
 GRANT SELECT(org,shared) ON torchling_governance.company_workspaces TO torchling_workspace_reader;
 GRANT SELECT(org,uid,space) ON torchling_governance.personal_workspaces TO torchling_workspace_reader;
 GRANT SELECT(org,owner_id,space_id) ON torchling_governance.ai_organizations TO torchling_workspace_reader;
 GRANT SELECT(id,org,applicant,kind,state,source,snapshot,authority_epoch,result_id)
   ON torchling_governance.workspace_requests TO torchling_workspace_reader;
 -- PostgreSQL row locks require UPDATE on at least one column of each
 -- locked table. Only the non-login function owner holds those privileges.
 GRANT SELECT(project_id,owner_id,enabled,version,highest_seen,state,valid_until,authority_epoch), UPDATE(project_id)
   ON torchling_governance.project_sources TO torchling_workspace_reader;
 GRANT SELECT(principal_id,organization_id,kind,platform,status,platform_account_id,bot_id), UPDATE(principal_id)
   ON torchling_governance.principals TO torchling_workspace_reader;
 GRANT SELECT(organization_id,platform_organization_id)
   ON torchling_governance.rakazo_organization_binding TO torchling_workspace_reader;
 GRANT CREATE ON SCHEMA torchling_governance TO torchling_workspace_reader;
 FOREACH f IN ARRAY ARRAY[
   'torchling_governance.workspace_lead(text,text,text,bigint)'::regprocedure,
   'torchling_governance.workspace_sources(text,text)'::regprocedure,
   'torchling_governance.lock_workspace_source(text,text,text,bigint,uuid)'::regprocedure,
   'torchling_governance.workspace_private_bot(text,text,text,text)'::regprocedure
 ] LOOP
   EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC',f);
   EXECUTE format('ALTER FUNCTION %s OWNER TO torchling_workspace_reader',f);
 END LOOP;
 REVOKE CREATE ON SCHEMA torchling_governance FROM torchling_workspace_reader;
END;
$reader$;

-- Fail closed on a restore with older grants. Never infer who granted
-- SELECT from the column list: drafts, appointments and webhooks have
-- separate owners and must be reconciled before enabling this runtime.
CREATE OR REPLACE FUNCTION torchling_governance.check_workspace_reader(candidate name DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 reader oid:=to_regrole('torchling_workspace_reader');
 caller record;
 rel regclass;
 f regprocedure;
BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE oid=reader AND NOT
    (rolsuper OR rolbypassrls OR rolcanlogin OR rolcreatedb OR rolcreaterole OR rolreplication))
    OR EXISTS (SELECT FROM pg_auth_members WHERE member=reader)
    OR has_schema_privilege(reader,'torchling_governance','CREATE')
    OR EXISTS (SELECT FROM pg_class WHERE relowner=reader AND relkind IN ('r','p','v','m','f'))
 THEN RAISE EXCEPTION 'Unsafe or missing workspace reader owner'; END IF;
 FOREACH f IN ARRAY ARRAY[
   'torchling_governance.workspace_lead(text,text,text,bigint)'::regprocedure,
   'torchling_governance.workspace_sources(text,text)'::regprocedure,
   'torchling_governance.lock_workspace_source(text,text,text,bigint,uuid)'::regprocedure,
   'torchling_governance.workspace_private_bot(text,text,text,text)'::regprocedure
 ] LOOP
   IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=f AND p.proowner=reader AND p.prosecdef
      AND p.prokind='f' AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp']
      AND NOT EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
        WHERE acl.grantee<>reader AND (acl.grantee<>to_regrole('rakazo_app') OR acl.is_grantable)))
   THEN RAISE EXCEPTION 'Unsafe workspace function %, reapply company-workspaces.sql as migration owner',f; END IF;
 END LOOP;
 IF NOT has_schema_privilege(reader,'torchling_governance','USAGE')
   OR NOT has_schema_privilege(reader,'public','USAGE')
   OR EXISTS (SELECT FROM pg_auth_members a JOIN pg_roles r ON r.oid=a.member
     JOIN pg_namespace n ON n.nspname='torchling_governance'
     WHERE a.roleid=reader AND NOT pg_has_role(r.oid,n.nspowner,'MEMBER'))
 THEN RAISE EXCEPTION 'Review workspace reader membership and schema grants'; END IF;
 IF to_regprocedure('torchling_governance.check_governance_access()') IS NOT NULL THEN
   IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid='torchling_governance.check_governance_access()'::regprocedure
      AND p.proowner=(SELECT proowner FROM pg_proc WHERE oid='torchling_governance.check_workspace_reader(name)'::regprocedure)
      AND NOT p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'])
   THEN RAISE EXCEPTION 'Unsafe governance preflight'; END IF;
   PERFORM torchling_governance.check_governance_access();
 ELSE
  FOR caller IN SELECT * FROM (VALUES
    ('project_sources','project_id,owner_id,enabled,version,highest_seen,state,valid_until,authority_epoch','project_id'),
    ('principals','principal_id,organization_id,kind,platform,status,platform_account_id,bot_id','principal_id'),
    ('rakazo_organization_binding','organization_id,platform_organization_id','')
  ) AS needs(tbl,cols,lock_col) LOOP
    rel:=format('torchling_governance.%I',caller.tbl)::regclass;
    IF has_table_privilege(reader,rel,'SELECT,UPDATE,DELETE,TRUNCATE,TRIGGER')
       OR has_any_column_privilege(reader,rel,'INSERT,REFERENCES')
       OR EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid=rel AND a.attnum>0 AND NOT a.attisdropped
         AND (has_column_privilege(reader,rel,a.attnum,'SELECT') IS DISTINCT FROM
                (a.attname=ANY(string_to_array(caller.cols,',')))
           OR has_column_privilege(reader,rel,a.attnum,'UPDATE') IS DISTINCT FROM (a.attname=caller.lock_col)))
    THEN RAISE EXCEPTION 'Unexpected workspace reader grants on %',rel; END IF;
  END LOOP;
 END IF;
 -- Check direct, inherited, PUBLIC and SET ROLE paths of each app login.
 FOR caller IN
   SELECT DISTINCT r.oid,r.rolname,r.rolsuper,r.rolbypassrls,r.rolcreaterole
   FROM pg_roles login JOIN pg_roles r ON pg_has_role(login.oid,r.oid,'MEMBER')
   WHERE NOT login.rolsuper AND (pg_has_role(login.oid,'rakazo_app','MEMBER') OR login.rolname=candidate)
 LOOP
   IF caller.rolsuper OR caller.rolbypassrls OR caller.rolcreaterole OR caller.oid=reader
     OR has_schema_privilege(caller.oid,'torchling_governance','CREATE')
   THEN RAISE EXCEPTION 'Unsafe runtime membership for %',caller.rolname; END IF;
   FOREACH rel IN ARRAY ARRAY[
     'torchling_governance.project_sources'::regclass,
     'torchling_governance.principals'::regclass,
     'torchling_governance.rakazo_organization_binding'::regclass
   ] LOOP
     IF has_any_column_privilege(caller.oid,rel,'SELECT,INSERT,UPDATE,REFERENCES')
        OR has_table_privilege(caller.oid,rel,'DELETE,TRUNCATE,TRIGGER') THEN
       RAISE EXCEPTION 'Review existing authority grants for % on % before enabling the runtime',caller.rolname,rel;
     END IF;
   END LOOP;
 END LOOP;
END;
$$;
REVOKE EXECUTE ON FUNCTION torchling_governance.check_workspace_reader(name) FROM PUBLIC;

-- Keep this block in sync with provisioning in database-access.ts.
-- Reject privileged group configurations before applying any new grants.
CREATE OR REPLACE FUNCTION torchling_governance.check_home_role()
RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp AS $role$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='rakazo_app' AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'Unsafe company runtime role';
  END IF;
END;
$role$;
REVOKE EXECUTE ON FUNCTION torchling_governance.check_home_role() FROM PUBLIC;

-- Column grants alone would allow direct writes from ordinary tenant requests.
-- Check the target on the invoker's connection, retaining all native RLS checks.
CREATE OR REPLACE FUNCTION torchling_governance.guard_home_initialization()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp AS $home$
DECLARE
  company text;
  member_id text;
  workspace text;
  candidate text;
BEGIN
  -- Owner backfills and the native maintenance scripts retain their existing rights.
  IF pg_has_role(current_user,(SELECT relowner FROM pg_class WHERE oid=TG_RELID),'USAGE')
     OR NOT pg_has_role(current_user,'rakazo_app','USAGE') THEN RETURN NEW; END IF;
  PERFORM torchling_governance.check_home_context();
  CASE TG_TABLE_NAME
    WHEN 'personal_workspaces' THEN
      -- Runs alphabetically before bind_main_bot. A repair can only ask that
      -- trigger to fill a missing value, never replace a user's chosen Bot.
      IF NEW.main_bot IS NOT NULL OR (TG_OP='UPDATE' AND OLD.main_bot IS NOT NULL) THEN
        RAISE EXCEPTION 'Invalid main Bot repair' USING ERRCODE='42501';
      END IF;
      company:=NEW.org; member_id:=NEW.uid; workspace:=NEW.space;
    WHEN 'ai_organizations' THEN
      IF NOT NEW.is_default OR NEW.kind<>'evolution' OR NOT EXISTS (
        SELECT FROM torchling_governance.personal_workspaces h
        WHERE h.org=NEW.org AND h.uid=NEW.owner_id AND h.space<>NEW.space_id
      ) THEN RAISE EXCEPTION 'Invalid default team' USING ERRCODE='42501'; END IF;
      company:=NEW.org; member_id:=NEW.owner_id; workspace:=NEW.space_id; candidate:=NEW.leader;
    WHEN 'workflow_coordinators' THEN
      IF NEW.revision<>1 OR NOT NEW.active OR NOT (
        EXISTS (SELECT FROM torchling_governance.personal_workspaces h
          WHERE (h.org,h.uid,h.space,h.main_bot)=(NEW.org,NEW.owner_id,NEW.space_id,NEW.bot))
        OR EXISTS (SELECT FROM torchling_governance.ai_organizations a
          WHERE (a.org,a.owner_id,a.space_id,a.leader)=(NEW.org,NEW.owner_id,NEW.space_id,NEW.bot) AND a.is_default)
      ) THEN RAISE EXCEPTION 'Invalid initial coordinator' USING ERRCODE='42501'; END IF;
      company:=NEW.org; member_id:=NEW.owner_id; workspace:=NEW.space_id; candidate:=NEW.bot;
    WHEN 'ai_org_members' THEN
      SELECT a.org,a.owner_id,a.space_id INTO company,member_id,workspace
      FROM torchling_governance.ai_organizations a WHERE a.id=NEW.ai_org AND a.is_default;
      candidate:=NEW.bot;
    WHEN 'private_bot_positions' THEN
      SELECT a.org,a.owner_id,a.space_id INTO company,member_id,workspace
      FROM torchling_governance.ai_organizations a JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id
      WHERE a.owner_id=NEW.owner_id AND a.space_id=NEW.space_id AND a.is_default
        AND m.bot=NEW.bot AND NEW.revision=1;
      candidate:=NEW.bot;
    WHEN 'private_position_records' THEN
      -- Only the existing role-selection triggers maintain this history.
      IF pg_trigger_depth()<2 THEN
        RAISE EXCEPTION 'Direct position history write' USING ERRCODE='42501';
      END IF;
      RETURN NEW;
    ELSE RAISE EXCEPTION 'Unknown initialization target' USING ERRCODE='42501';
  END CASE;
  PERFORM FROM public.member m JOIN public."user" u ON u.id=m."userId"
    JOIN torchling_governance.company_workspaces c ON c.org=m."organizationId"
    JOIN public.spaces s ON s."organizationId"=c.org AND s.id=workspace AND s.id<>c.shared
    JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."userId"=u.id AND sm.role='owner'
    WHERE c.org=company AND u.id=member_id AND u."deactivatedAt" IS NULL
      AND m.role IN ('member','admin','owner') AND s."deletingAt" IS NULL AND s."pausedAt" IS NULL
      AND NOT EXISTS (SELECT FROM torchling_governance.workspace_requests w
                      WHERE w.org=company AND w.kind='project' AND w.result_id=workspace)
      AND (candidate IS NULL OR EXISTS (SELECT FROM public.bots b WHERE b.id=candidate
           AND b."userId"=member_id AND b."spaceId"=workspace AND b."archivedAt" IS NULL))
    FOR SHARE OF m,u,s,sm;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid home owner or Space' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END;
$home$;
REVOKE EXECUTE ON FUNCTION torchling_governance.guard_home_initialization() FROM PUBLIC;

DO $company_bot_acl$
DECLARE target text; inserts text; updates text; expected_updates text; relation regclass; role_body text;
BEGIN
  IF to_regrole('rakazo_app') IS NULL OR to_regclass('torchling_governance.company_workspaces') IS NULL THEN
    RETURN;
  END IF;
  GRANT USAGE ON SCHEMA torchling_governance TO rakazo_app;
  -- visible_workspaces, the approved applicant and the catalog's membership checks.
  GRANT SELECT ON torchling_governance.company_workspaces TO rakazo_app;
  IF to_regclass('torchling_governance.workspace_requests') IS NOT NULL THEN
    GRANT SELECT(id,org,applicant,kind,result_id,state,snapshot,source,authority_epoch,audience,
                 reason,created_at,decided_at,decided_by) ON torchling_governance.workspace_requests TO rakazo_app;
  END IF;
  IF to_regclass('torchling_governance.personal_workspaces') IS NOT NULL THEN
    GRANT SELECT(org,uid,space) ON torchling_governance.personal_workspaces TO rakazo_app;
    IF EXISTS (SELECT FROM pg_attribute WHERE attrelid='torchling_governance.personal_workspaces'::regclass
               AND attname='main_bot' AND NOT attisdropped) THEN
      GRANT SELECT(main_bot) ON torchling_governance.personal_workspaces TO rakazo_app;
    END IF;
  END IF;
  IF to_regclass('torchling_governance.ai_organizations') IS NOT NULL THEN
    GRANT SELECT(id,org,owner_id,space_id,is_default) ON torchling_governance.ai_organizations TO rakazo_app;
  END IF;
  IF to_regclass('torchling_governance.public_bot_catalog') IS NOT NULL THEN
    GRANT SELECT ON torchling_governance.public_bot_catalog TO rakazo_app;
  END IF;
  IF to_regclass('torchling_governance.public_bot_resource_spaces') IS NOT NULL THEN
    -- reserve_public_bot_space is an invoker function. Mappings are immutable.
    REVOKE INSERT,UPDATE,DELETE ON torchling_governance.public_bot_resource_spaces FROM rakazo_app;
    GRANT SELECT, INSERT(bot,org,space) ON torchling_governance.public_bot_resource_spaces TO rakazo_app;
  END IF;
  IF to_regclass('torchling_governance.representative_posts') IS NOT NULL THEN
    REVOKE INSERT,UPDATE,DELETE ON torchling_governance.representative_posts FROM rakazo_app;
    GRANT SELECT, INSERT(bot,request,brief,skills), UPDATE(skills,brief,recipients,revision)
      ON torchling_governance.representative_posts TO rakazo_app;
    IF (SELECT count(*) FROM pg_attribute WHERE attrelid='torchling_governance.representative_posts'::regclass
        AND attname IN ('selected_by','selected_at') AND NOT attisdropped)=2 THEN
      GRANT UPDATE(selected_by,selected_at) ON torchling_governance.representative_posts TO rakazo_app;
    END IF;
  END IF;
  IF to_regclass('torchling_governance.public_bot_guides') IS NOT NULL THEN
    REVOKE INSERT,UPDATE,DELETE ON torchling_governance.public_bot_guides FROM rakazo_app;
    GRANT SELECT, INSERT(bot,responsibilities,collaboration,example,revision),
      UPDATE(responsibilities,collaboration,example,revision) ON torchling_governance.public_bot_guides TO rakazo_app;
  END IF;
  IF to_regclass('torchling_governance.public_bot_files') IS NOT NULL THEN
    REVOKE INSERT,UPDATE,DELETE ON torchling_governance.public_bot_files FROM rakazo_app;
    GRANT SELECT, INSERT(bot,name,contents,publisher), DELETE ON torchling_governance.public_bot_files TO rakazo_app;
  END IF;
  -- A partial restore must not silently reinstall the old column grants.
  IF to_regprocedure('torchling_governance.check_workspace_reader(name)') IS NULL THEN
    RAISE EXCEPTION 'Reapply company-workspaces.sql before enabling workspace source access';
  END IF;
  PERFORM torchling_governance.check_workspace_reader();
  GRANT EXECUTE ON FUNCTION torchling_governance.workspace_lead(text,text,text,bigint),
    torchling_governance.workspace_sources(text,text),
    torchling_governance.lock_workspace_source(text,text,text,bigint,uuid),
    torchling_governance.workspace_private_bot(text,text,text,text),
    torchling_governance.private_position_eligible(text,text,text,text) TO rakazo_app;
  -- private-positions.sql is optional and can run after company-workspaces.
  -- Adapt only its known invoker body, preserving its owner, signature,
  -- role filters and trigger behavior. Refuse any unreviewed variant.
  IF to_regprocedure('torchling_governance.private_roles_for(text,text,text,text)') IS NOT NULL THEN
    SELECT replace(prosrc,chr(13)||chr(10),chr(10)) INTO role_body FROM pg_proc
      WHERE oid='torchling_governance.private_roles_for(text,text,text,text)'::regprocedure
        AND NOT prosecdef AND prolang=(SELECT oid FROM pg_language WHERE lanname='sql')
        AND NOT pg_has_role('rakazo_app',proowner,'MEMBER');
    IF encode(sha256(convert_to(role_body,'UTF8')),'hex') =
       'b388d8344a6451a711c2cb5284328069a1ba41c1ceab8b5056d7fb7d54fc7296' THEN
      role_body:=replace(role_body,
        'NOT EXISTS(SELECT 1 FROM torchling_governance.principals g WHERE g.bot_id=b.id AND g.platform=''rakazo'' AND g.kind=''public_ai'')',
        'torchling_governance.private_position_eligible(orgid,userid,spaceid,botid)');
      EXECUTE format('CREATE OR REPLACE FUNCTION torchling_governance.private_roles_for(orgid text,userid text,spaceid text,botid text)
        RETURNS TABLE(id text) LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS %L',role_body);
    END IF;
    IF encode(sha256(convert_to(role_body,'UTF8')),'hex') IS DISTINCT FROM
       '1f387afed9d9f11a7438c86219948975b350762c685d734a0772d158c45ed7a3' THEN
      RAISE EXCEPTION 'Review custom private_roles_for before installing workspace privileges';
    END IF;
  ELSIF to_regclass('torchling_governance.private_position_records') IS NOT NULL THEN
    RAISE EXCEPTION 'Incomplete private-positions migration';
  END IF;
  -- A legacy restore must first install the invoker guards. Never grant
  -- write access merely because a table with the expected name exists.
  IF to_regprocedure('torchling_governance.guard_home_initialization()') IS NULL THEN
    RAISE NOTICE 'Reapply company-workspaces.sql before enabling invited account initialization';
    RETURN;
  END IF;
  IF to_regprocedure('public.app_rls_bypass()') IS NULL THEN
    RAISE NOTICE 'Install native RLS and rerun provisioning before initializing company homes';
    RETURN;
  END IF;
  PERFORM torchling_governance.check_home_role();
  IF EXISTS (SELECT FROM pg_proc WHERE oid IN (
        'torchling_governance.guard_home_initialization()'::regprocedure,
        'torchling_governance.check_home_context()'::regprocedure,
        'torchling_governance.ensure_workspaces(text,text)'::regprocedure)
        AND (prosecdef OR pg_has_role('rakazo_app',proowner,'USAGE'))) THEN
    RAISE EXCEPTION 'Unsafe or incomplete company initialization prerequisites';
  END IF;
  REVOKE EXECUTE ON FUNCTION torchling_governance.ensure_workspaces(text,text),
    torchling_governance.guard_home_initialization(), torchling_governance.check_home_context() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION torchling_governance.ensure_workspaces(text,text),
    torchling_governance.check_home_context() TO rakazo_app;

  -- The optional workflow and private-position migrations can be installed
  -- later. Rerun this block as owner after those migrations or a restore.
  FOR target, inserts, updates IN SELECT * FROM (VALUES
    ('company_workspaces','',''),
    ('personal_workspaces','org,uid,space','main_bot'),
    ('ai_organizations','id,org,owner_id,space_id,leader,kind,is_default,name,charter,request_id',''),
    ('workflow_coordinators','org,owner_id,space_id,bot,revision,active',''),
    ('ai_org_members','ai_org,bot,template_id,template_revision',''),
    ('private_bot_positions','bot,owner_id,space_id,roles,revision',''),
    ('private_position_records','bot,role_id,active,created_at','active,updated_at')
  ) AS rights(name,ins,upd) LOOP
    relation:=to_regclass(format('torchling_governance.%I',target));
    IF relation IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT FROM pg_class WHERE oid=relation AND pg_has_role('rakazo_app',relowner,'USAGE'))
       OR has_table_privilege('rakazo_app',relation,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') THEN
      RAISE EXCEPTION 'Unexpected company table privileges on %',target;
    END IF;
    IF inserts<>'' THEN
      EXECUTE format('CREATE OR REPLACE TRIGGER a01_home_guard BEFORE INSERT OR UPDATE ON %s
        FOR EACH ROW EXECUTE FUNCTION torchling_governance.guard_home_initialization()',relation);
      EXECUTE format('GRANT INSERT(%s) ON %s TO rakazo_app',inserts,relation);
    END IF;
    IF updates<>'' THEN
      EXECUTE format('GRANT UPDATE(%s) ON %s TO rakazo_app',updates,relation);
    END IF;
    -- Wave 1 grants UPDATE on the approval records together with these exact
    -- sets. The tables alone exist before Wave 1. Never create the UPDATE rights.
    expected_updates:=CASE
      WHEN target='ai_organizations' AND EXISTS (
        SELECT FROM pg_attribute WHERE attrelid=to_regclass('torchling_governance.ai_org_changes')
          AND attname='approved_at' AND NOT attisdropped
          AND has_column_privilege('rakazo_app',attrelid,attnum,'UPDATE'))
        THEN 'charter,revision'
      WHEN target='workflow_coordinators' AND EXISTS (
        SELECT FROM pg_attribute WHERE attrelid=to_regclass('torchling_governance.team_workflow_confirmations')
          AND attname='approved_at' AND NOT attisdropped
          AND has_column_privilege('rakazo_app',attrelid,attnum,'UPDATE'))
        THEN 'bot,active,revision,changed_at'
      ELSE updates END;
    IF EXISTS (SELECT FROM pg_attribute a WHERE attrelid=relation AND attnum>0 AND NOT attisdropped
      AND (has_column_privilege('rakazo_app',relation,a.attnum,'INSERT') IS DISTINCT FROM
          (a.attname=ANY(string_to_array(inserts,',')))
        OR has_column_privilege('rakazo_app',relation,a.attnum,'UPDATE') IS DISTINCT FROM
          (a.attname=ANY(string_to_array(expected_updates,','))))) THEN
      RAISE EXCEPTION 'Unexpected company column privileges on %',target;
    END IF;
  END LOOP;
  GRANT SELECT(request_id,leader) ON torchling_governance.ai_organizations TO rakazo_app;
  GRANT SELECT(ai_org,bot) ON torchling_governance.ai_org_members TO rakazo_app;
  IF to_regclass('torchling_governance.private_bot_positions') IS NOT NULL THEN
    GRANT SELECT(bot,owner_id,space_id,roles) ON torchling_governance.private_bot_positions TO rakazo_app;
  END IF;
  IF to_regclass('torchling_governance.private_position_records') IS NOT NULL THEN
    GRANT SELECT(bot,role_id,active) ON torchling_governance.private_position_records TO rakazo_app;
  END IF;
END;
$company_bot_acl$;
COMMIT;
