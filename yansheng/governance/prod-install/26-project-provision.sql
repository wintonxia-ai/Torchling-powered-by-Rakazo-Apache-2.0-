-- Online after 20/21/22. The application runs both phases in one interactive
-- transaction so the regular Bot repository owns all native resource creation.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
DO $$ BEGIN
 IF current_user<>'tlowner' OR EXISTS (SELECT FROM pg_roles WHERE rolname IN ('tlowner','rakazo_app')
   AND (rolsuper OR rolbypassrls)) THEN RAISE insufficient_privilege; END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS torchling_projects AUTHORIZATION tlowner;
REVOKE ALL ON SCHEMA torchling_projects FROM PUBLIC,rakazo_app;
CREATE TABLE IF NOT EXISTS torchling_projects.defaults(
 org text NOT NULL, project_space_id text NOT NULL, bot text NOT NULL UNIQUE REFERENCES public.bots(id),
 request uuid NOT NULL UNIQUE REFERENCES workspace_requests(id),
 PRIMARY KEY(org,project_space_id),
 FOREIGN KEY(project_space_id,org) REFERENCES public.spaces(id,"organizationId"));
ALTER TABLE torchling_projects.defaults ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_projects.defaults FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_projects.defaults FROM PUBLIC,rakazo_app;
DROP POLICY IF EXISTS project_scope ON torchling_projects.defaults;
CREATE POLICY project_scope ON torchling_projects.defaults TO tlowner USING (
 org=current_setting('app.org_id',true) AND project_space_id=current_setting('app.space_id',true)
 AND EXISTS (SELECT FROM workspace_requests w WHERE w.org=defaults.org AND w.result_id=defaults.project_space_id
   AND w.id=defaults.request AND w.state='approved' AND w.kind='project'
   AND w.applicant=current_setting('app.user_id',true)));

-- Preserve all pre-existing hybrid mount and private grant checks.
DO $$ BEGIN
 IF to_regprocedure('file_rights_before_projects(text,text,text)') IS NULL THEN
  ALTER FUNCTION file_rights(text,text,text) RENAME TO file_rights_before_projects;
 END IF;
END $$;
REVOKE ALL ON FUNCTION file_rights_before_projects(text,text,text) FROM PUBLIC,rakazo_app;
CREATE OR REPLACE FUNCTION torchling_governance.file_rights(o text,who text,agent text)
 RETURNS TABLE(id uuid,kind text,name text,native text,quota bigint,authority boolean,owner_access boolean,permission text)
 LANGUAGE sql STABLE SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 WITH human AS MATERIALIZED (
   SELECT r.*,w.applicant FROM file_rights_before_projects(o,who,NULL) r
   LEFT JOIN workspace_requests w ON w.org=o AND w.result_id=r.native AND w.kind='project' AND w.state='approved'
   WHERE r.kind<>'project' OR ((w.applicant=who OR who=ANY(w.audience)) AND EXISTS (
     SELECT FROM public.space_members sm JOIN public.member m USING ("organizationId","userId")
     JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
     WHERE sm."organizationId"=o AND sm."spaceId"=r.native AND sm."userId"=who
       AND sm.role IN ('owner','admin','member') AND m.role IN ('owner','admin','member'))))
 SELECT h.id,h.kind,h.name,h.native,h.quota,
   h.authority OR (h.kind='project' AND h.applicant=who AND h.permission='manage'),h.owner_access,h.permission
 FROM human h WHERE agent IS NULL
 UNION ALL
 SELECT b.id,b.kind,b.name,b.native,b.quota,false,false,least(h.permission,b.permission)
 FROM file_rights_before_projects(o,who,agent) b JOIN human h USING(id)
 JOIN public.bots bot ON bot.id=agent AND bot."archivedAt" IS NULL
 WHERE agent IS NOT NULL
   -- Company disks have no native space. Hybrid mounts and linked AI
   -- members use the source and membership checks in the original rights.
   AND (b.kind IN ('public-bot','ai-org') OR (b.kind='company' AND b.native IS NULL)
     OR (b.kind IN ('project','private') AND bot."spaceId"=b.native
       AND b.native=current_setting('app.space_id',true)
       AND bot_access_workspace(o,who,agent,b.native)=b.native))
   AND NOT EXISTS(SELECT FROM representative_posts p WHERE p.bot=agent)
   AND NOT EXISTS(SELECT FROM public_bot_catalog c WHERE c.bot=agent)
$$;
REVOKE ALL ON FUNCTION file_rights(text,text,text) FROM PUBLIC,rakazo_app;

-- The ACL check above takes effect even if a member has left through a path
-- which does not delete the native membership. Remove direct grants on exit
-- too, so re-enrolment cannot revive a previous term.
CREATE OR REPLACE FUNCTION torchling_governance.project_grant_exit() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE old_space text; old_org text; old_uid text;
BEGIN
 IF TG_TABLE_NAME='user' THEN
   old_uid:=OLD.id;
 ELSE
   old_uid:=OLD."userId"; old_org:=OLD."organizationId";
   IF TG_TABLE_NAME='space_members' THEN old_space:=OLD."spaceId"; END IF;
 END IF;
 WITH removed AS (
   DELETE FROM space_grants g USING file_spaces f WHERE f.kind='project' AND g.space_id=f.id
     AND g.subject_type='user' AND g.subject_id=old_uid AND (old_org IS NULL OR f.org=old_org)
     AND (old_space IS NULL OR f.native=old_space)
   RETURNING g.*,f.org)
 INSERT INTO file_grant_events(org,actor,space_id,subject_type,subject_id,previous,new_role)
   SELECT org,old_uid,space_id,subject_type,subject_id,role,'membership_ended' FROM removed;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION project_grant_exit() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER project_term_changed AFTER UPDATE OF "userId","spaceId","organizationId",role ON public.space_members
 FOR EACH ROW WHEN ((OLD."userId",OLD."spaceId",OLD."organizationId") IS DISTINCT FROM
  (NEW."userId",NEW."spaceId",NEW."organizationId") OR NEW.role NOT IN ('member','admin','owner'))
 EXECUTE FUNCTION project_grant_exit();
CREATE OR REPLACE TRIGGER project_member_exit AFTER DELETE ON public.space_members
 FOR EACH ROW EXECUTE FUNCTION project_grant_exit();
CREATE OR REPLACE TRIGGER project_org_changed AFTER UPDATE OF "userId","organizationId",role ON public.member
 FOR EACH ROW WHEN ((OLD."userId",OLD."organizationId") IS DISTINCT FROM (NEW."userId",NEW."organizationId")
  OR NEW.role NOT IN ('member','admin','owner'))
 EXECUTE FUNCTION project_grant_exit();
CREATE OR REPLACE TRIGGER project_org_exit AFTER DELETE ON public.member
 FOR EACH ROW EXECUTE FUNCTION project_grant_exit();
CREATE OR REPLACE TRIGGER project_disabled AFTER UPDATE OF "deactivatedAt" ON public."user"
 FOR EACH ROW WHEN (NEW."deactivatedAt" IS NOT NULL AND OLD."deactivatedAt" IS NULL)
 EXECUTE FUNCTION project_grant_exit();

CREATE OR REPLACE FUNCTION torchling_governance.provision_project(o text,rid uuid,target text,sid text,created text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,torchling_governance,pg_temp
 AS $$
DECLARE w workspace_requests; disk uuid; project_name text; mapped text; owner_pid uuid; domain text;
 old_org text:=current_setting('app.org_id',true); old_uid text:=current_setting('app.user_id',true);
 old_space text:=current_setting('app.space_id',true);
 actor text; person record; grants int:=0; conflicts int:=0; disks int:=0; bots int:=0;
BEGIN
 IF session_user='rakazo_app' THEN
   SELECT user_id INTO actor FROM gov_employee(sid) WHERE org_id=o AND (admin OR (target IS NOT NULL AND created IS NULL));
   IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 ELSIF session_user<>'tlowner' OR sid IS NOT NULL THEN RAISE insufficient_privilege; END IF;
 IF rid IS NULL AND target IS NULL THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO STRICT w FROM workspace_requests WHERE org=o AND kind='project' AND state='approved'
   AND (rid IS NULL OR id=rid) AND (target IS NULL OR result_id=target) FOR UPDATE;
 IF actor IS NOT NULL AND NOT ((actor IS NOT DISTINCT FROM w.decided_by AND EXISTS(SELECT FROM gov_employee(sid) WHERE admin))
   OR (actor=w.applicant AND target IS NOT NULL AND created IS NULL)) THEN RAISE insufficient_privilege; END IF;
 PERFORM set_config('app.org_id',o,true),set_config('app.space_id',w.result_id,true),set_config('app.user_id',w.applicant,true);
 SELECT s.name INTO STRICT project_name FROM public.spaces s WHERE s.id=w.result_id AND s."organizationId"=o
   AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL FOR UPDATE;
 IF NOT EXISTS (SELECT FROM visible_workspaces(o,w.applicant) v WHERE v.id=w.result_id AND v.kind='project')
 THEN RAISE insufficient_privilege; END IF;
 SELECT ob.organization_id,p.principal_id INTO STRICT domain,owner_pid FROM rakazo_organization_binding ob
 JOIN principals p ON p.organization_id=ob.organization_id AND p.kind='human' AND p.platform='rakazo'
   AND p.platform_account_id=w.applicant AND p.status='active'
 JOIN appointment_people i ON i.principal_id=p.principal_id AND i.enabled
 WHERE ob.platform_organization_id=o FOR SHARE OF p,ob,i;
 INSERT INTO file_spaces(org,native,kind,name) VALUES(o,w.result_id,'project',left(project_name,120))
 ON CONFLICT(org,native) DO NOTHING;
 GET DIAGNOSTICS disks=ROW_COUNT;
 SELECT id INTO STRICT disk FROM file_spaces WHERE org=o AND native=w.result_id AND kind='project' FOR UPDATE;
 SELECT bot INTO mapped FROM torchling_projects.defaults WHERE org=o AND project_space_id=w.result_id AND request=w.id;
 IF mapped IS NULL AND actor IS DISTINCT FROM w.applicant AND NOT EXISTS (
   SELECT FROM platform_reply_models m WHERE m."organizationId"=o AND m.position=0)
 THEN RAISE EXCEPTION 'Project model unavailable' USING ERRCODE='P0002'; END IF;
 IF created IS NOT NULL THEN
   -- Only a root made in this transaction may be bound. Never adopt an
   -- arbitrary personal Bot passed by a client or an earlier worker.
   IF mapped IS NOT NULL OR NOT EXISTS (
     SELECT FROM public.bots b JOIN public.threads t ON t."botId"=b.id AND t."spaceId"=b."spaceId"
       AND t."userId"=w.applicant AND t."groupId" IS NULL AND t."externalConversationId" IS NULL
     JOIN public.computers c ON c.id=b."computerId" AND c."spaceId"=b."spaceId"
     WHERE b.id=created AND b."userId"=w.applicant AND b."spaceId"=w.result_id AND b."archivedAt" IS NULL
      AND b.xmin=pg_current_xact_id()::xid AND b."parentBotId" IS NULL AND b."spawnKey" IS NULL
      AND b."modelProvider" IS NULL AND b."modelId" IS NULL AND b."modelCredentialId" IS NULL
      AND NOT b."crossSpaceCommunication" AND NOT b."fleetManagement" AND NOT b."dailyCheckIns"
      AND NOT EXISTS(SELECT FROM public_bot_catalog c WHERE c.bot=b.id))
   THEN RAISE insufficient_privilege; END IF;
   INSERT INTO principals(organization_id,kind,platform,platform_account_id,owner_id,bot_id,verification_reference)
    VALUES(domain,'private_ai','rakazo','project-bot:'||created,owner_pid,created,'project-request:'||w.id);
   UPDATE principals SET status='active' WHERE platform='rakazo' AND bot_id=created;
   INSERT INTO torchling_projects.defaults VALUES(o,w.result_id,created,w.id);
   bots:=1; mapped:=created;
 END IF;
 FOR person IN SELECT sm."userId" AS uid FROM public.space_members sm
   JOIN public.member m USING("organizationId","userId") JOIN public."user" u ON u.id=m."userId"
   WHERE sm."organizationId"=o AND sm."spaceId"=w.result_id AND u."deactivatedAt" IS NULL
    AND sm.role IN ('owner','member','admin') AND m.role IN ('owner','member','admin')
    AND (u.id=w.applicant OR u.id=ANY(w.audience)) ORDER BY sm."userId" FOR SHARE OF sm,m,u
 LOOP
   IF EXISTS(SELECT FROM space_grants WHERE space_id=disk AND subject_type='user' AND subject_id=person.uid)
    THEN CONTINUE; END IF;
   IF (SELECT coalesce(new_role,'revoke') NOT IN ('membership_ended') FROM file_grant_events
     WHERE space_id=disk AND subject_type='user' AND subject_id=person.uid ORDER BY at DESC,id DESC LIMIT 1)
    THEN conflicts:=conflicts+1; CONTINUE; END IF;
   -- manage allows file writes. Only authority may change grants.
   INSERT INTO space_grants(space_id,subject_type,subject_id,role) VALUES(disk,'user',person.uid,'manage');
   INSERT INTO file_grant_events(org,actor,space_id,subject_type,subject_id,new_role)
     VALUES(o,coalesce(actor,session_user),disk,'user',person.uid,'manage');
   grants:=grants+1;
 END LOOP;
 IF created IS NOT NULL THEN
   INSERT INTO space_grants(space_id,subject_type,subject_id,role) VALUES(disk,'bot',created,'access');
   INSERT INTO file_grant_events(org,actor,space_id,subject_type,subject_id,new_role)
     VALUES(o,coalesce(actor,session_user),disk,'bot',created,'access');
 END IF;
 PERFORM set_config('app.org_id',coalesce(old_org,''),true),set_config('app.user_id',coalesce(old_uid,''),true),
   set_config('app.space_id',coalesce(old_space,''),true);
 RETURN jsonb_build_object('space',w.result_id,'owner',w.applicant,'bot',mapped,'disk',disk,
  'disksAdded',disks,'membersAdded',grants,'botsAdded',bots,'conflicts',conflicts);
END $$;
REVOKE ALL ON FUNCTION provision_project(text,uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION provision_project(text,uuid,text,text,text) TO rakazo_app;
-- Session-scoped metadata only. Content and both subject grants still require
-- the DOC engine, its revision lock and revocation fences.
CREATE OR REPLACE FUNCTION torchling_governance.document_disk(o text,sid text,native_id text,agent text,rid text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE who text:=current_setting('app.user_id',true); disk uuid;
BEGIN
 IF session_user<>'rakazo_app' OR native_id IS DISTINCT FROM current_setting('app.space_id',true)
 OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off' OR agent IS NULL OR org_role(o,sid) IS NULL
 THEN RETURN NULL; END IF;
 SELECT f.id INTO disk FROM file_spaces f
 JOIN public.bots b ON b.id=agent AND b."spaceId"=f.native AND b."parentBotId" IS NULL AND b."archivedAt" IS NULL
 JOIN public.space_members m ON m."organizationId"=o AND m."spaceId"=f.native AND m."userId"=who
 JOIN public.spaces s ON s."organizationId"=o AND s.id=f.native AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 WHERE f.org=o AND f.native=native_id AND f.kind IN ('project','ai-org','private')
   AND m.role IN ('owner','admin','member') AND (f.kind<>'private' OR b."userId"=who)
   AND NOT EXISTS(SELECT FROM representative_posts p WHERE p.bot=b.id)
   AND NOT EXISTS(SELECT FROM public_bot_catalog c WHERE c.bot=b.id)
 FOR SHARE OF f,b,m,s;
 IF rid IS NOT NULL AND NOT file_caller(o,who,agent,rid) THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM file_rights(o,who,agent) r WHERE r.id=disk AND
   (r.kind<>'private' OR rid IS NULL OR private_run_allowed(r.id,agent,rid))) THEN RETURN disk; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION document_disk(text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION document_disk(text,text,text,text,text) TO rakazo_app;
CREATE OR REPLACE FUNCTION torchling_governance.configured_project_disks(o text,sid text)
 RETURNS SETOF text LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $fn$
 SELECT f.native FROM gov_employee(sid) h JOIN file_spaces f ON f.org=h.org_id
 JOIN LATERAL visible_workspaces(o,h.user_id) v ON v.id=f.native AND v.kind='project'
 WHERE f.org=o AND f.kind='project' AND session_user='rakazo_app'
$fn$;
REVOKE ALL ON FUNCTION configured_project_disks(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION configured_project_disks(text,text) TO rakazo_app;
COMMIT;
