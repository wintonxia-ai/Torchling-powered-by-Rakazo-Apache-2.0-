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
CREATE OR REPLACE FUNCTION torchling_governance.workspace_lead(orgid text, uid text, project text, epoch bigint DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS (SELECT 1 FROM torchling_governance.project_sources s
 JOIN torchling_governance.principals p ON p.principal_id=s.owner_id
 JOIN torchling_governance.rakazo_organization_binding o ON o.organization_id=p.organization_id
 WHERE o.platform_organization_id=orgid AND p.kind='human' AND p.platform='rakazo' AND p.status='active'
 AND p.platform_account_id=uid AND s.project_id=project AND s.enabled AND s.version=s.highest_seen AND s.version>0
 AND s.state='active' AND s.valid_until>clock_timestamp() AND (epoch IS NULL OR epoch=s.authority_epoch))
$$;
CREATE OR REPLACE FUNCTION torchling_governance.ensure_workspaces(orgid text,uid text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE ws text; personal text; r text;
BEGIN
 SELECT shared INTO ws FROM torchling_governance.company_workspaces WHERE org=orgid;
 SELECT role INTO r FROM public.member WHERE "organizationId"=orgid AND "userId"=uid FOR SHARE;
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
 INSERT INTO torchling_governance.personal_workspaces VALUES(orgid,uid,personal);
 END IF;
 INSERT INTO public.space_setting_overrides("spaceId","userId",setting) VALUES(personal,uid,'credentials')
 ON CONFLICT DO NOTHING;
END;$$;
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
   ON CONFLICT("botId") DO NOTHING;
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
 ELSE w.applicant=userid AND (coalesce(w.snapshot->>'origin','')='proposal' OR torchling_governance.workspace_lead(orgid,userid,w.source,w.authority_epoch)) END
 FROM public.space_members sm JOIN public.member m ON m."userId"=sm."userId" AND m."organizationId"=sm."organizationId"
 JOIN torchling_governance.company_workspaces c ON c.org=m."organizationId"
 JOIN public.spaces s ON s.id=sm."spaceId" AND s."deletingAt" IS NULL
 LEFT JOIN torchling_governance.ai_organizations ai ON ai.org=c.org AND ai.owner_id=userid AND ai.space_id=s.id
 LEFT JOIN torchling_governance.personal_workspaces h ON h.org=c.org AND h.space=s.id AND h.uid=userid
 LEFT JOIN torchling_governance.workspace_requests w ON w.org=c.org AND w.kind='project' AND w.state='approved' AND w.result_id=s.id
 WHERE m."userId"=userid AND c.org=orgid AND m.role IN ('owner','admin','member')
 AND (s.id=c.shared OR h.space IS NOT NULL OR ai.id IS NOT NULL OR (w.id IS NOT NULL AND (w.applicant=userid OR userid=ANY(w.audience))))
$$;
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
 WHERE b.id=bot_id AND s.id=native_space AND b."archivedAt" IS NULL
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
COMMIT;
