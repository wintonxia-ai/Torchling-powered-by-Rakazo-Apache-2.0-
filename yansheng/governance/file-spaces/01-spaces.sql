BEGIN;
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
SET LOCAL lock_timeout='4s';
DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rakazo_app' AND NOT rolsuper AND NOT rolbypassrls)
 OR pg_has_role('rakazo_app',current_user,'MEMBER') THEN RAISE EXCEPTION 'tenant role required'; END IF;
END $$;
CREATE TABLE IF NOT EXISTS torchling_governance.file_spaces(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org text NOT NULL REFERENCES public.organization(id),
 kind text NOT NULL CHECK(kind IN ('private','company','project','ai-org')),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
 native text, quota bigint NOT NULL DEFAULT 10737418240 CHECK(quota>0),
 CHECK((kind='company')=(native IS NULL)), UNIQUE(org,native),
 FOREIGN KEY(native,org) REFERENCES public.spaces(id,"organizationId"));
CREATE UNIQUE INDEX IF NOT EXISTS file_company_name ON file_spaces(org,lower(name)) WHERE kind='company';
CREATE TABLE IF NOT EXISTS torchling_governance.space_entries(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),space_id uuid NOT NULL REFERENCES file_spaces(id),
 parent_id uuid,name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 200 AND name !~ '[/\\[:cntrl:]]' AND name NOT IN ('.','..')),
 folder boolean NOT NULL,content bytea,media text NOT NULL DEFAULT 'application/octet-stream',
 created_by text NOT NULL,modified timestamptz NOT NULL DEFAULT clock_timestamp(),trashed timestamptz,
 UNIQUE(space_id,id), FOREIGN KEY(space_id,parent_id) REFERENCES space_entries(space_id,id),
 CHECK(folder=(content IS NULL)),CHECK(parent_id IS DISTINCT FROM id));
CREATE UNIQUE INDEX IF NOT EXISTS file_live_name ON space_entries(space_id,parent_id,lower(name)) NULLS NOT DISTINCT WHERE trashed IS NULL;
CREATE TABLE IF NOT EXISTS torchling_governance.space_grants(
 space_id uuid NOT NULL REFERENCES file_spaces(id), subject_type text NOT NULL CHECK(subject_type IN ('user','department','bot')),
 subject_id text NOT NULL,role text NOT NULL CHECK(role IN ('access','manage')),PRIMARY KEY(space_id,subject_type,subject_id));
-- Historical rows must never turn into a private Bot grant on upgrade.
ALTER TABLE space_grants ADD COLUMN IF NOT EXISTS private_since timestamptz;
CREATE TABLE IF NOT EXISTS torchling_governance.file_officers(
 space_id uuid NOT NULL REFERENCES file_spaces(id),uid text NOT NULL,PRIMARY KEY(space_id,uid));
CREATE TABLE IF NOT EXISTS torchling_governance.recent_views(
 uid text NOT NULL,entry_id uuid NOT NULL REFERENCES space_entries(id),viewed timestamptz NOT NULL,PRIMARY KEY(uid,entry_id));
CREATE TABLE IF NOT EXISTS torchling_governance.file_grant_events(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org text NOT NULL,actor text NOT NULL,space_id uuid,
 subject_type text NOT NULL,subject_id text NOT NULL,previous text,new_role text,at timestamptz NOT NULL DEFAULT clock_timestamp());
DROP TRIGGER IF EXISTS frozen_grants ON file_grant_events;
CREATE TRIGGER frozen_grants BEFORE UPDATE OR DELETE OR TRUNCATE ON file_grant_events
 FOR EACH STATEMENT EXECUTE FUNCTION reject_event_change();
REVOKE ALL ON file_spaces,space_entries,space_grants,recent_views,file_officers,file_grant_events FROM PUBLIC,rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.file_parent_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' AND (OLD.space_id,OLD.id,OLD.folder) IS DISTINCT FROM (NEW.space_id,NEW.id,NEW.folder)
 THEN RAISE check_violation; END IF;
 PERFORM FROM file_spaces WHERE id=NEW.space_id FOR UPDATE;
 IF NEW.parent_id IS NOT NULL AND (NOT EXISTS(SELECT FROM space_entries
   WHERE id=NEW.parent_id AND space_id=NEW.space_id AND folder AND trashed IS NULL)
   OR EXISTS(WITH RECURSIVE chain AS (
    SELECT id,parent_id,trashed FROM space_entries WHERE id=NEW.parent_id
    UNION SELECT e.id,e.parent_id,e.trashed FROM chain c JOIN space_entries e ON e.id=c.parent_id)
    SELECT FROM chain WHERE id=NEW.id OR trashed IS NOT NULL))
 THEN RAISE check_violation; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS valid_parent ON space_entries;
CREATE TRIGGER valid_parent BEFORE INSERT OR UPDATE ON space_entries FOR EACH ROW EXECUTE FUNCTION file_parent_guard();

CREATE OR REPLACE FUNCTION torchling_governance.file_live(sid uuid)
 RETURNS TABLE(entry uuid,depth integer) LANGUAGE sql STABLE SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 WITH RECURSIVE tree AS (
 SELECT id,0 AS depth FROM space_entries WHERE space_id=sid AND parent_id IS NULL AND trashed IS NULL
 UNION ALL SELECT e.id,t.depth+1 FROM tree t JOIN space_entries e ON e.parent_id=t.id AND e.space_id=sid WHERE e.trashed IS NULL)
 SELECT * FROM tree
$$;
CREATE OR REPLACE FUNCTION torchling_governance.file_caller(o text,uid text,bot text,rid text)
 RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT EXISTS(SELECT FROM public.runs r JOIN public.threads t ON t.id=r."threadId" AND t."spaceId"=r."spaceId"
 JOIN public.messages m ON m.id=r."sourceMessageId" AND m."threadId"=t.id
 JOIN public.bots b ON b.id=r."botId" AND b."spaceId"=r."spaceId" AND b."archivedAt" IS NULL
 JOIN public.spaces s ON s.id=r."spaceId" AND s."organizationId"=o AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 JOIN public.member me ON me."organizationId"=o AND me."userId"=uid AND me.role IN ('owner','admin','member')
 JOIN public."user" u ON u.id=uid AND u."deactivatedAt" IS NULL
 WHERE r.id=rid AND r."userId"=uid AND r."botId"=bot AND r.trigger='user' AND r.status='running'
 AND t."groupId" IS NULL AND t."externalConversationId" IS NULL AND t."botId"=bot AND t."userId"=uid
 AND m.role='user' AND m."authorUserId"=uid AND r."spaceId"=current_setting('app.space_id',true)
 AND current_setting('app.rls_bypass',true)='off' AND current_setting('app.user_id',true)=uid
 AND NOT EXISTS(SELECT FROM principals p WHERE p.bot_id=b.id AND p.platform='rakazo' AND p.status<>'active'))
$$;

CREATE OR REPLACE FUNCTION torchling_governance.file_rights(o text,who text,agent text)
RETURNS TABLE(id uuid,kind text,name text,native text,quota bigint,authority boolean,owner_access boolean,permission text)
LANGUAGE sql STABLE SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 WITH facts AS (
 SELECT f.*,agent IS NULL AND CASE f.kind
 WHEN 'private' THEN coalesce(h.uid=who,false)
 WHEN 'company' THEN m.role IN ('owner','admin')
 WHEN 'project' THEN EXISTS(SELECT FROM project_admin_grant p WHERE p.org_id=o AND p.project_id=f.native AND p.user_id=who AND p.revoked_at IS NULL
 AND project_group_period_valid(o,f.native,who,p.granted_at))
 WHEN 'ai-org' THEN a.owner_id=who OR EXISTS(SELECT FROM file_officers l WHERE l.space_id=f.id AND l.uid=who)
 ELSE false END AS authority,
 coalesce(a.owner_id=who AND agent IS NULL,false) AS owner_access,
 CASE WHEN f.kind='private' AND h.uid=who AND agent IS NOT NULL THEN (
   SELECT g.role FROM space_grants g JOIN public.bots b ON b.id=g.subject_id
   WHERE g.space_id=f.id AND g.subject_type='bot' AND g.subject_id=agent AND g.private_since IS NOT NULL
   AND b."userId"=who AND b."spaceId"=h.space AND b."archivedAt" IS NULL
   AND NOT EXISTS(SELECT FROM representative_posts r WHERE r.bot=b.id)
   AND NOT EXISTS(SELECT FROM public_bot_catalog r WHERE r.bot=b.id)
   AND NOT EXISTS(SELECT FROM principals p WHERE p.bot_id=b.id AND p.kind<>'private_ai'))
 WHEN f.kind='ai-org' AND EXISTS(SELECT FROM ai_org_members am WHERE am.ai_org=a.id AND am.bot=agent) THEN 'access' END AS preset
 FROM file_spaces f JOIN public.member m ON m."userId"=who AND m."organizationId"=o
 LEFT JOIN public.spaces s ON s.id=f.native AND s."organizationId"=o
 LEFT JOIN personal_workspaces h ON h.org=o AND h.space=s.id
 LEFT JOIN ai_organizations a ON a.org=o AND a.space_id=s.id
 WHERE f.org=o AND (f.native IS NULL OR (s.id IS NOT NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL))
 AND (f.kind<>'project' OR EXISTS(SELECT FROM workspace_requests w WHERE w.org=o AND w.kind='project' AND w.state='approved' AND w.result_id=f.native))
 AND (f.kind<>'ai-org' OR a.id IS NOT NULL)
 ), rights AS (
 SELECT f.*,CASE WHEN f.authority THEN 'manage' WHEN f.kind='private' THEN preset
 ELSE greatest(preset,(SELECT max(g.role) FROM space_grants g WHERE g.space_id=f.id AND
 ((g.subject_type=CASE WHEN agent IS NULL THEN 'user' ELSE 'bot' END AND g.subject_id=coalesce(agent,who))
 OR (g.subject_type='department' AND EXISTS(SELECT FROM org_member_departments md JOIN org_departments d
 ON d.org=md.org AND d.id=md.department_id AND d.deleted_at IS NULL WHERE md.org=o AND d.id::text=g.subject_id
 AND md.member_kind=CASE WHEN agent IS NULL THEN 'human' ELSE 'bot' END AND md.member_id=coalesce(agent,who)))))) END AS perm
 FROM facts f)
 SELECT id,kind,name,native,quota,authority,owner_access,perm FROM rights WHERE perm IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION torchling_governance.file_targets(o text,who text)
RETURNS TABLE(kind text,id text,name text) LANGUAGE sql STABLE SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT 'user',u.id,u.name FROM public.member m JOIN public."user" u ON u.id=m."userId"
 WHERE m."organizationId"=o AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member')
 UNION ALL SELECT 'department',d.id::text,d.name FROM org_departments d WHERE d.org=o AND d.deleted_at IS NULL
 UNION ALL SELECT 'bot',b.id,b.name FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=o
 WHERE b."archivedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL AND b."parentBotId" IS NULL
 AND (b."userId"=who OR EXISTS(SELECT FROM public_bot_catalog c WHERE c.bot=b.id AND c.org=o))
$$;
CREATE OR REPLACE FUNCTION torchling_governance.private_run_allowed(sid uuid,agent text,rid text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT EXISTS(SELECT FROM space_grants g JOIN public.runs r ON r.id=rid AND r."botId"=agent
 WHERE g.space_id=sid AND g.subject_type='bot' AND g.subject_id=agent
 AND g.private_since <= r."createdAt" AT TIME ZONE 'UTC')
$$;
CREATE OR REPLACE FUNCTION torchling_governance.file_subjects(o text,who text,sid uuid)
RETURNS TABLE(kind text,id text,name text) LANGUAGE sql STABLE SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT t.* FROM file_targets(o,who) t JOIN file_spaces f ON f.id=sid AND f.org=o
 WHERE f.kind<>'private' OR (t.kind='bot' AND EXISTS(
   SELECT FROM public.bots b JOIN personal_workspaces h ON h.space=b."spaceId" AND h.uid=b."userId"
   WHERE b.id=t.id AND h.org=o AND h.uid=who AND h.space=f.native
    AND NOT EXISTS(SELECT FROM representative_posts r WHERE r.bot=b.id)
    AND NOT EXISTS(SELECT FROM public_bot_catalog r WHERE r.bot=b.id)
    AND NOT EXISTS(SELECT FROM principals p WHERE p.bot_id=b.id AND (p.kind<>'private_ai' OR p.status<>'active'))))
$$;
REVOKE ALL ON FUNCTION file_subjects(text,text,uuid),private_run_allowed(uuid,text,text) FROM PUBLIC,rakazo_app;
REVOKE ALL ON FUNCTION file_parent_guard(),file_live(uuid),file_caller(text,text,text,text),
 file_rights(text,text,text),file_targets(text,text) FROM PUBLIC,rakazo_app;
COMMIT;
