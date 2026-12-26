-- Item 1136 P1A. Apply as tlowner after 53. No changes to tenant policies or native space IDs.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL search_path = pg_catalog, torchling_governance, pg_temp;
DO $$ BEGIN
 IF current_user <> 'tlowner' OR session_user <> current_user THEN RAISE insufficient_privilege; END IF;
END $$;

-- One ownership predicate for seats, disk grants and the tenant-bound runtime lookup.
-- No direct grant on this internal helper. In particular the app cannot query principals.
CREATE OR REPLACE FUNCTION torchling_governance.private_resource_home(o text,s text,u text,agent text)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT h.space FROM personal_workspaces h
 JOIN public.member m ON m."organizationId"=h.org AND m."userId"=h.uid AND m.role IN ('owner','admin','member')
 JOIN public."user" usr ON usr.id=m."userId" AND usr."deactivatedAt" IS NULL
 JOIN public.spaces home ON home.id=h.space AND home."organizationId"=o AND home."pausedAt" IS NULL AND home."deletingAt" IS NULL
 JOIN public.space_members hm ON hm."spaceId"=home.id AND hm."organizationId"=o AND hm."userId"=u AND hm.role='owner'
 JOIN public.spaces src ON src.id=s AND src."organizationId"=o AND src."pausedAt" IS NULL AND src."deletingAt" IS NULL
 JOIN public.space_members sm ON sm."spaceId"=s AND sm."organizationId"=o AND sm."userId"=u AND sm.role='owner'
 JOIN public.bots b ON b.id=agent AND b."userId"=u AND b."spaceId"=s AND b."archivedAt" IS NULL
 WHERE h.org=o AND h.uid=u AND b."parentBotId" IS NULL AND b."spawnKey" IS NULL
 AND NOT EXISTS (SELECT FROM public.space_members peer WHERE peer."spaceId" IN (h.space,s) AND peer."userId"<>u)
 AND NOT EXISTS (SELECT FROM public_bot_catalog c WHERE c.bot=b.id)
 AND NOT EXISTS (SELECT FROM public_bot_resource_spaces r WHERE r.bot=b.id)
 AND NOT EXISTS (SELECT FROM representative_posts r WHERE r.bot=b.id)
 AND NOT EXISTS (SELECT FROM principals p WHERE p.bot_id=b.id AND (p.kind<>'private_ai' OR p.status<>'active'))
 AND NOT EXISTS (SELECT FROM workspace_requests w WHERE w.org=o AND w.kind='project' AND w.result_id IN (s,h.space))
 AND NOT EXISTS (SELECT FROM company_workspaces c WHERE c.org=o AND c.shared IN (s,h.space))
 AND (s=h.space OR EXISTS (
   SELECT FROM ai_organizations a JOIN ai_org_members seat ON seat.ai_org=a.id AND seat.bot=b.id AND seat.link_space_id IS NULL
   WHERE a.org=o AND a.space_id=s AND a.owner_id=u AND a.service_scope='internal'
   AND a.archived_at IS NULL AND a.paused_at IS NULL))
$$;
REVOKE ALL ON FUNCTION private_resource_home(text,text,text,text) FROM PUBLIC,rakazo_app;

-- Resolve only the caller's mapping. Never read credentials, settings or computers as the definer.
CREATE OR REPLACE FUNCTION torchling_governance.personal_bot_home(
 o text,s text,u text,agent text,tid text,rid text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT private_resource_home(o,s,u,agent)
 WHERE session_user='rakazo_app' AND current_setting('app.rls_bypass',true)='off'
 AND coalesce(nullif(current_setting('app.channel',true),''),'native')='native'
 AND s=current_setting('app.space_id',true) AND u=current_setting('app.user_id',true)
 AND coalesce(nullif(current_setting('app.org_id',true),''),o)=o
 AND (tid IS NULL AND rid IS NULL OR EXISTS (
   SELECT FROM public.threads t WHERE t."spaceId"=s AND t."userId"=u AND t."botId"=agent
   AND t."groupId" IS NULL AND t."externalConversationId" IS NULL AND t."helperBotId" IS NULL
   AND (tid IS NULL OR t.id=tid) AND (rid IS NULL OR EXISTS (
     SELECT FROM public.runs r WHERE r.id=rid AND r."threadId"=t.id AND r."spaceId"=s
     AND r."botId"=agent AND r."userId"=u AND r.status='running'))))
$$;
REVOKE ALL ON FUNCTION personal_bot_home(text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION personal_bot_home(text,text,text,text,text,text) TO rakazo_app;

-- Revocation deletes space_grants. The append-only event survives it, including on a reinstall.
CREATE OR REPLACE FUNCTION torchling_governance.seed_private_seat(p_team uuid,p_bot text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE target record; disk uuid;
BEGIN
 SELECT a.org,a.owner_id,h.space INTO target FROM ai_organizations a
 JOIN personal_workspaces h ON h.org=a.org AND h.uid=a.owner_id
 WHERE a.id=p_team AND a.space_id<>h.space AND private_resource_home(a.org,a.space_id,a.owner_id,p_bot)=h.space;
 IF NOT FOUND THEN RETURN; END IF;
 INSERT INTO file_spaces(org,kind,name,native) VALUES(target.org,'private','私人空间',target.space)
 ON CONFLICT(org,native) DO NOTHING;
 SELECT id INTO disk FROM file_spaces WHERE org=target.org AND kind='private' AND native=target.space FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 INSERT INTO space_grants(space_id,subject_type,subject_id,role,private_since)
 SELECT disk,'bot',p_bot,'manage',clock_timestamp()
 WHERE NOT EXISTS(SELECT FROM file_grant_events e WHERE e.space_id=disk AND e.subject_type='bot' AND e.subject_id=p_bot)
 ON CONFLICT(space_id,subject_type,subject_id) DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION seed_private_seat(uuid,text) FROM PUBLIC,rakazo_app;
CREATE OR REPLACE FUNCTION torchling_governance.grant_new_private_seat()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 PERFORM seed_private_seat(NEW.ai_org,NEW.bot);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION grant_new_private_seat() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER grant_new_private_seat AFTER INSERT ON ai_org_members
 FOR EACH ROW WHEN (NEW.link_space_id IS NULL) EXECUTE FUNCTION grant_new_private_seat();
SELECT seed_private_seat(m.ai_org,m.bot) FROM ai_org_members m WHERE m.link_space_id IS NULL ORDER BY m.ai_org,m.bot;

CREATE OR REPLACE FUNCTION torchling_governance.file_rights_before_hybrid(o text,who text,agent text)
RETURNS TABLE(id uuid,kind text,name text,native text,quota bigint,authority boolean,owner_access boolean,permission text)
LANGUAGE sql STABLE SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 WITH facts AS (
 SELECT f.*,agent IS NULL AND CASE f.kind
 WHEN 'private' THEN coalesce(h.uid=who,false)
 WHEN 'company' THEN m.role IN ('owner','admin')
 WHEN 'project' THEN EXISTS(SELECT FROM project_admin_grant p WHERE p.org_id=o AND p.project_id=f.native AND p.user_id=who AND p.revoked_at IS NULL
 AND project_group_period_valid(o,f.native,who,p.granted_at))
 WHEN 'ai-org' THEN false
 ELSE false END AS authority,
 false AS owner_access,
 CASE WHEN f.kind='private' AND h.uid=who AND agent IS NOT NULL THEN (
   SELECT g.role FROM space_grants g JOIN public.bots b ON b.id=g.subject_id
   WHERE g.space_id=f.id AND g.subject_type='bot' AND g.subject_id=agent AND g.private_since IS NOT NULL
   AND private_resource_home(o,b."spaceId",who,agent)=h.space)
 WHEN f.kind='ai-org' AND ((agent IS NULL AND a.owner_id=who) OR EXISTS(SELECT FROM file_officers l WHERE l.space_id=f.id AND l.uid=who AND agent IS NULL)
   OR EXISTS(SELECT FROM ai_org_members am WHERE am.ai_org=a.id AND am.bot=agent)) THEN 'access' END AS preset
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
 SELECT id,kind,name,native,quota,authority,owner_access,CASE WHEN kind='ai-org' THEN 'access' ELSE perm END FROM rights WHERE perm IS NOT NULL
$$;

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
     OR (b.kind='private' AND bot."spaceId"=current_setting('app.space_id',true)
       AND private_resource_home(o,bot."spaceId",who,agent)=b.native)
     OR (b.kind='project' AND bot."spaceId"=b.native
       AND b.native=current_setting('app.space_id',true)
       AND bot_access_workspace(o,who,agent,b.native)=b.native))
   AND NOT EXISTS(SELECT FROM representative_posts p WHERE p.bot=agent)
   AND NOT EXISTS(SELECT FROM public_bot_catalog c WHERE c.bot=agent)
$$;

CREATE OR REPLACE FUNCTION torchling_governance.private_run_allowed(sid uuid,agent text,rid text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT EXISTS(SELECT FROM space_grants g JOIN file_spaces f ON f.id=g.space_id AND f.kind='private'
 JOIN public.runs r ON r.id=rid AND r."botId"=agent
 WHERE g.space_id=sid AND g.subject_type='bot' AND g.subject_id=agent
 AND g.private_since <= r."createdAt" AT TIME ZONE 'UTC'
 AND private_resource_home(f.org,r."spaceId",r."userId",agent)=f.native
 AND coalesce(nullif(current_setting('app.channel',true),''),'native')='native'
 AND file_caller(f.org,r."userId",agent,rid))
$$;
CREATE OR REPLACE FUNCTION torchling_governance.file_subjects(o text,who text,sid uuid)
RETURNS TABLE(kind text,id text,name text) LANGUAGE sql STABLE SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT t.* FROM file_targets(o,who) t JOIN file_spaces f ON f.id=sid AND f.org=o
 WHERE f.kind<>'private' OR (t.kind='bot' AND EXISTS(
   SELECT FROM public.bots b WHERE b.id=t.id AND private_resource_home(o,b."spaceId",who,b.id)=f.native))
$$;
REVOKE ALL ON FUNCTION file_subjects(text,text,uuid),private_run_allowed(uuid,text,text) FROM PUBLIC,rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.files(o text,sess text,op text,x jsonb,agent text DEFAULT NULL,rid text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE who text:=current_setting('app.user_id',true); member_role text; rights record;
 sid uuid:=nullif(x->>'space','')::uuid; eid uuid:=nullif(x->>'id','')::uuid;
 dest uuid:=nullif(x->>'parent','')::uuid; nm text:=btrim(x->>'name');
 subject text:=x->>'subject'; typ text:=x->>'type'; desired text:=x->>'role'; prior text;
 prior_org text:=current_setting('app.org_id',true); public_mount boolean; result jsonb; payload bytea; is_write boolean:=op IN ('upload','mkdir','rename','move','trash','restore','purge','edit');
BEGIN
 IF op='purge' AND (agent IS NOT NULL OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
  OR (nullif(prior_org,'') IS NOT NULL AND prior_org IS DISTINCT FROM o)) THEN RAISE insufficient_privilege; END IF;
 -- The hybrid installation wraps files() to restrict public mounts to ledger roots.
 -- Keep that boundary when this definition replaces the wrapper on an existing DB.
 public_mount:=EXISTS(SELECT FROM file_spaces WHERE id=sid AND kind='public-bot');
 IF public_mount OR op IN ('catalog','catalog_existing') THEN PERFORM set_config('app.org_id',o,true); END IF;
 IF public_mount THEN
  IF op IS NULL OR op NOT IN ('list','read','thumbnail','catalog','catalog_existing')
  OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
  OR (agent IS NULL AND org_role(o,sess) IS NULL) OR (agent IS NOT NULL AND NOT file_caller(o,who,agent,rid))
  OR NOT EXISTS(SELECT FROM file_rights(o,who,agent) r WHERE r.id=sid AND r.permission='access')
  THEN RAISE insufficient_privilege; END IF;
  IF op IN ('read','thumbnail') AND NOT EXISTS(SELECT FROM space_entries e JOIN space_entries d ON d.id=e.parent_id
    WHERE e.space_id=sid AND e.id=(x->>'id')::uuid AND d.name IN ('ledgers','finalized') AND d.parent_id IS NULL)
  THEN RAISE insufficient_privilege; END IF;
  IF op='list' THEN
   IF nullif(x->>'parent','') IS NOT NULL AND NOT EXISTS(SELECT FROM space_entries WHERE space_id=sid
     AND id=(x->>'parent')::uuid AND folder AND name IN ('ledgers','finalized') AND parent_id IS NULL)
    THEN RAISE insufficient_privilege; END IF;
   WITH roots AS (SELECT id FROM space_entries WHERE space_id=sid AND folder AND name IN ('ledgers','finalized') AND parent_id IS NULL),
   visible AS (SELECT e.id,e.name,e.parent_id AS parent,e.folder,e.modified,e.media,coalesce(octet_length(e.content),0) AS size,
     rv.viewed,true AS active FROM space_entries e LEFT JOIN recent_views rv ON rv.entry_id=e.id AND rv.uid=who
     WHERE e.space_id=sid AND e.trashed IS NULL AND (e.id IN (SELECT id FROM roots) OR e.parent_id IN (SELECT id FROM roots)))
   SELECT jsonb_build_object('folders',coalesce(jsonb_agg(to_jsonb(i) ORDER BY name) FILTER(WHERE folder),'[]'),
    'rows',coalesce(jsonb_agg(to_jsonb(i) ORDER BY folder DESC,name) FILTER(WHERE coalesce(x->>'view','')<>'trash' AND
    (CASE WHEN x->>'view'='recent' THEN i.viewed IS NOT NULL ELSE coalesce(x->>'q','')<>'' OR i.parent IS NOT DISTINCT FROM dest END)
    AND strpos(lower(i.name),lower(coalesce(x->>'q','')))>0),'[]')) INTO result FROM visible i;
   PERFORM set_config('app.org_id',coalesce(prior_org,''),true);
   RETURN result;
  END IF;
 END IF;
 IF agent IS NULL THEN
  member_role:=org_role(o,sess);
  IF member_role IS NULL THEN RAISE insufficient_privilege; END IF;
 ELSIF NOT file_caller(o,who,agent,rid) OR op NOT IN ('catalog','list','read','upload','mkdir','rename','move','trash','restore','edit')
 THEN RAISE insufficient_privilege; END IF;
 IF op IN ('catalog','overview') THEN
  INSERT INTO file_spaces(org,kind,name,native)
   SELECT o,CASE WHEN h.space IS NOT NULL THEN 'private' ELSE 'project' END,
    CASE WHEN h.space IS NOT NULL THEN '私人空间' ELSE s.name END,s.id
   FROM public.spaces s LEFT JOIN personal_workspaces h ON h.space=s.id AND h.org=o
    LEFT JOIN ai_organizations a ON a.space_id=s.id AND a.org=o
   WHERE s."organizationId"=o AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL AND
   a.id IS NULL AND (h.uid=who OR EXISTS(SELECT FROM workspace_requests w WHERE w.org=o AND w.kind='project' AND w.state='approved' AND w.result_id=s.id))
   ORDER BY s.id ON CONFLICT(org,native) DO UPDATE SET name=excluded.name WHERE file_spaces.name<>excluded.name;
  IF op='overview' THEN RETURN workspace_overview(o,who); END IF;
 END IF;
 -- Upload finalization already holds the destination row in another transaction.
 -- Recheck the same caller and live rights without upserting (and locking) disks.
 IF op IN ('catalog','catalog_existing') THEN
  SELECT jsonb_build_object('org',o,'uid',who,'createCompany',coalesce(member_role IN ('owner','admin'),false),
   'spaces',coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('used',coalesce((SELECT sum(octet_length(e.content))
     FROM space_entries e WHERE e.space_id=r.id),0)) ORDER BY r.kind,r.name,r.id),'[]')) INTO result FROM file_rights(o,who,agent) r
   WHERE (r.kind<>'private' OR agent IS NULL OR private_run_allowed(r.id,agent,rid))
     AND (r.kind<>'ai-org' OR EXISTS(SELECT 1 FROM space_entries e WHERE e.space_id = r.id));
  PERFORM set_config('app.org_id',coalesce(prior_org,''),true);
  RETURN result;
 END IF;
 IF op='create' AND member_role IN ('owner','admin') THEN
  INSERT INTO file_spaces(org,kind,name) VALUES(o,'company',nm) RETURNING id INTO sid;
  INSERT INTO file_grant_events(org,actor,space_id,subject_type,subject_id,new_role) VALUES(o,who,sid,'company',who,'create');
  RETURN jsonb_build_object('id',sid);
 END IF;
 IF is_write OR op='grant' THEN PERFORM FROM file_spaces WHERE id=sid AND org=o FOR UPDATE; END IF;
 SELECT * INTO rights FROM file_rights(o,who,agent) r WHERE r.id=sid
  AND (r.kind<>'private' OR agent IS NULL OR private_run_allowed(r.id,agent,rid));
 IF public_mount THEN PERFORM set_config('app.org_id',coalesce(prior_org,''),true); END IF;
 IF rights.id IS NULL OR (is_write AND (rights.kind='ai-org' OR rights.permission IS DISTINCT FROM 'manage')) THEN RAISE insufficient_privilege; END IF;
 IF op IN ('grant','members') THEN
  IF NOT rights.authority OR agent IS NOT NULL THEN RAISE insufficient_privilege; END IF;
  IF op='members' THEN
   RETURN jsonb_build_object('targets',coalesce((SELECT jsonb_agg(to_jsonb(t)||jsonb_build_object('role',g.role,'officer',l.uid IS NOT NULL)
    ORDER BY t.kind,t.name) FROM file_subjects(o,who,sid) t LEFT JOIN space_grants g ON g.space_id=sid AND g.subject_type=t.kind AND g.subject_id=t.id
     AND (rights.kind<>'private' OR g.private_since IS NOT NULL)
    LEFT JOIN file_officers l ON l.space_id=sid AND t.kind='user' AND l.uid=t.id),'[]'));
  END IF;
  IF NOT EXISTS(SELECT FROM file_subjects(o,who,sid) t WHERE t.id=subject AND t.kind=typ) THEN RAISE insufficient_privilege; END IF;
  IF desired IN ('officer','dismiss') THEN
   IF NOT rights.owner_access OR typ<>'user' OR subject=who THEN RAISE insufficient_privilege; END IF;
   DELETE FROM file_officers WHERE space_id=sid AND uid=subject RETURNING 'officer' INTO prior;
   IF desired='officer' THEN INSERT INTO file_officers VALUES(sid,subject); END IF;
  ELSE
   DELETE FROM space_grants WHERE space_id=sid AND subject_id=subject AND subject_type=typ RETURNING role INTO prior;
   IF desired IS DISTINCT FROM 'revoke' THEN
    INSERT INTO space_grants(space_id,subject_type,subject_id,role,private_since)
    VALUES(sid,typ,subject,desired,CASE WHEN rights.kind='private' THEN clock_timestamp() END);
   END IF;
  END IF;
  INSERT INTO file_grant_events(org,actor,space_id,subject_type,subject_id,previous,new_role) VALUES(o,who,sid,typ,subject,prior,desired);
  RETURN '{"ok":true}';
 END IF;
 IF op='list' THEN
  IF dest IS NOT NULL AND NOT EXISTS(SELECT FROM file_live(sid) l JOIN space_entries e ON e.id=l.entry WHERE e.id=dest AND e.folder)
    THEN RAISE insufficient_privilege; END IF;
  WITH live AS MATERIALIZED (SELECT * FROM file_live(sid)),
  items AS (SELECT e.id,e.name,e.parent_id AS parent,e.folder,e.modified,e.media,coalesce(octet_length(e.content),0) AS size,
    rv.viewed,l.entry IS NOT NULL AS active FROM space_entries e LEFT JOIN live l ON l.entry=e.id
    LEFT JOIN recent_views rv ON rv.entry_id=e.id AND rv.uid=who WHERE e.space_id=sid)
  SELECT jsonb_build_object('folders',coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'parent',i.parent,'folder',true)
   ORDER BY i.name) FILTER(WHERE i.active AND i.folder),'[]'),
   'rows',coalesce(jsonb_agg(to_jsonb(i) ORDER BY CASE WHEN x->>'view'='recent' THEN i.viewed END DESC,i.folder DESC,i.name)
   FILTER(WHERE CASE WHEN x->>'view'='trash' THEN NOT i.active AND EXISTS(SELECT FROM space_entries q WHERE q.id=i.id AND q.trashed IS NOT NULL)
    WHEN x->>'view'='recent' THEN i.active AND i.viewed IS NOT NULL ELSE i.active AND
     (coalesce(x->>'q','')<>'' OR i.parent IS NOT DISTINCT FROM dest) END
   AND strpos(lower(i.name),lower(coalesce(x->>'q','')))>0),'[]')) INTO result FROM items i;
  RETURN result;
 END IF;
 IF op='purge' THEN
  -- The disk row lock above serializes trash/restore/move with this traversal.
  -- Children hidden by a trashed folder need not carry their own trash timestamp.
  WITH RECURSIVE tree AS (
   SELECT e.id,e.folder FROM space_entries e WHERE e.space_id=sid AND e.id=eid AND e.trashed IS NOT NULL
   UNION
   SELECT e.id,e.folder FROM tree p JOIN space_entries e ON p.folder AND e.parent_id=p.id AND e.space_id=sid
  ), cleared AS (
   DELETE FROM recent_views rv USING tree t WHERE rv.entry_id=t.id
  ), removed AS (
   DELETE FROM space_entries e USING tree t WHERE e.space_id=sid AND e.id=t.id
   RETURNING e.id,e.folder,e.media
  )
  SELECT jsonb_build_object('id',eid,'entryIds',coalesce(jsonb_agg(id) FILTER(WHERE NOT folder),'[]'),
    'hasDocuments',bool_or(media='application/x-torchling-document'))
   INTO result FROM removed HAVING count(*)>0;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  RETURN result;
 END IF;
 IF op='restore' THEN
  UPDATE space_entries SET trashed=NULL,modified=clock_timestamp() WHERE id=eid AND space_id=sid AND trashed IS NOT NULL;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  RETURN '{"ok":true}';
 END IF;
 IF op NOT IN ('upload','mkdir') AND NOT EXISTS(SELECT FROM file_live(sid) WHERE entry=eid) THEN RAISE insufficient_privilege; END IF;
 IF op IN ('read','thumbnail') THEN
  SELECT jsonb_build_object('name',e.name,'media',e.media,'content',encode(e.content,'base64')) INTO result
   FROM space_entries e WHERE e.id=eid AND e.space_id=sid AND NOT e.folder;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  IF agent IS NULL AND op='read' THEN INSERT INTO recent_views VALUES(who,eid,clock_timestamp())
   ON CONFLICT(uid,entry_id) DO UPDATE SET viewed=excluded.viewed; END IF;
  RETURN result;
 END IF;
 IF op IN ('upload','edit') THEN
  payload:=decode(x->>'content','base64');
  IF payload IS NULL OR octet_length(payload)>16777216 OR
   (SELECT coalesce(sum(octet_length(content)),0) FROM space_entries WHERE space_id=sid AND (op<>'edit' OR id<>eid))+octet_length(payload)>rights.quota
  THEN RAISE check_violation; END IF;
 END IF;
 CASE op
  WHEN 'upload','mkdir' THEN
   INSERT INTO space_entries(space_id,parent_id,name,folder,content,media,created_by)
   VALUES(sid,dest,nm,op='mkdir',payload,coalesce(x->>'media','application/octet-stream'),coalesce(agent,who)) RETURNING id INTO eid;
  WHEN 'edit' THEN UPDATE space_entries SET content=payload,modified=clock_timestamp() WHERE id=eid AND NOT folder;
  WHEN 'move' THEN UPDATE space_entries SET parent_id=dest,modified=clock_timestamp() WHERE id=eid;
  WHEN 'rename' THEN UPDATE space_entries SET name=nm,modified=clock_timestamp() WHERE id=eid;
  WHEN 'trash' THEN UPDATE space_entries SET trashed=clock_timestamp(),modified=clock_timestamp() WHERE id=eid;
  ELSE RAISE insufficient_privilege;
 END CASE;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 RETURN jsonb_build_object('id',eid);
END $$;

-- The worker joins composer_mentions to composer_topic. Resolve only the committed
-- private source, keeping the real topic cursor and the session's native space.
CREATE OR REPLACE FUNCTION torchling_governance.composer_seat_topic(o text,s text,u text,t text)
RETURNS TABLE(generation bigint,start_seq integer) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT coalesce(d.generation,0)::bigint,coalesce(d.start_seq,0)
 FROM public.threads th
 LEFT JOIN LATERAL (SELECT f.generation,f.start_seq FROM thread_boundaries f
   WHERE f.thread_id=th.id AND f.bot_id=th."botId" ORDER BY f.generation DESC LIMIT 1) d ON true
 WHERE th.id=t AND o=current_setting('app.org_id',true)
 AND personal_bot_home(o,s,u,th."botId",t,NULL)<>s
 AND EXISTS(SELECT FROM public.runs r WHERE r."threadId"=t
   AND r."sourceMessageId"=current_setting('app.composer_source',true)
   AND file_caller(o,u,th."botId",r.id))
$$;
REVOKE ALL ON FUNCTION composer_seat_topic(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION composer_seat_topic(text,text,text,text) TO rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.composer_topic(o text,s text,u text,t text)
RETURNS TABLE(generation bigint,start_seq integer) LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE prior_org text:=current_setting('app.org_id',true);
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
 OR current_setting('app.user_id',true) IS DISTINCT FROM u OR current_setting('app.space_id',true) IS DISTINCT FROM s
 OR NOT EXISTS(SELECT FROM public.threads h JOIN public.spaces w ON w.id=h."spaceId" AND w."organizationId"=o
 WHERE h.id=t AND h."spaceId"=s AND h."userId"=u AND h."groupId" IS NULL AND h."helperBotId" IS NULL
 AND h."externalConversationId" IS NULL AND w."pausedAt" IS NULL AND w."deletingAt" IS NULL) THEN RETURN; END IF;
 IF nullif(current_setting('app.composer_source',true),'') IS NOT NULL THEN
  RETURN QUERY SELECT * FROM torchling_governance.composer_seat_topic(o,s,u,t);
  IF FOUND THEN RETURN; END IF;
 END IF;
 IF to_regprocedure('torchling_governance.thread_boundary(text,text,text,text,text)') IS NOT NULL THEN
  -- SQL 33 owns both the row policy and the membership checks. Never substitute zero on denial.
  RETURN QUERY EXECUTE 'SELECT b.generation::bigint,b.start_seq FROM public.threads h
   CROSS JOIN LATERAL torchling_governance.thread_boundary($1,$2,$3,$4,h."botId") b WHERE h.id=$4' USING o,s,u,t;
  PERFORM set_config('app.org_id',coalesce(prior_org,''),true);
  RETURN;
 END IF;
 IF to_regclass('torchling_governance.thread_boundaries') IS NOT NULL THEN RAISE insufficient_privilege; END IF;
 RETURN QUERY SELECT 0::bigint,0;
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.composer_disks(o text,sid text,agent text)
RETURNS TABLE(disk uuid,kind text,name text,native text,readable boolean,authority boolean)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH allowed AS MATERIALIZED (
 SELECT h.user_id AS uid FROM torchling_governance.gov_employee(sid) h
 WHERE h.org_id=o AND h.user_id=current_setting('app.user_id',true) AND h.scope_id=current_setting('app.space_id',true)
 AND o=current_setting('app.org_id',true) AND torchling_governance.personal_bot_home(o,h.scope_id,h.user_id,agent,NULL,NULL) IS NOT NULL
 UNION ALL
 -- A background run has no HTTP session. Require a committed message from this actor and Bot.
 SELECT t."userId" FROM public.threads t JOIN public.messages m ON m."threadId"=t.id
 WHERE sid IS NULL AND m.id=current_setting('app.composer_source',true) AND m.role='user'
 AND (m."authorUserId" IS NULL OR m."authorUserId"=t."userId")
 AND t."botId"=agent AND t."groupId" IS NULL AND t."helperBotId" IS NULL AND t."externalConversationId" IS NULL
 AND o=current_setting('app.org_id',true) AND torchling_governance.personal_bot_home(o,t."spaceId",t."userId",agent,t.id,NULL) IS NOT NULL)
 SELECT d.id,d.kind,d.name,d.native,
 EXISTS(SELECT FROM torchling_governance.file_rights(o,h.uid,agent) br WHERE br.id=d.id)
 OR (d.kind='project' AND EXISTS(SELECT FROM torchling_governance.space_grants g
 WHERE g.space_id=d.id AND g.subject_type='bot' AND g.subject_id=agent AND g.role IN ('access','manage'))),
 d.authority
 FROM allowed h CROSS JOIN LATERAL torchling_governance.file_rights(o,h.uid,NULL) d
 WHERE d.kind IN ('private','company','project')
 AND coalesce(nullif(current_setting('app.channel',true),''),'native')='native'
 AND (d.kind<>'private' OR d.native=torchling_governance.private_resource_home(o,current_setting('app.space_id',true),h.uid,agent))
 AND (d.kind='private' OR d.native=current_setting('app.space_id',true)
   OR torchling_governance.composer_private(o,current_setting('app.space_id',true),h.uid,agent))
 AND (d.kind<>'private' OR sid IS NOT NULL OR EXISTS (
   SELECT FROM public.runs r WHERE r."sourceMessageId"=current_setting('app.composer_source',true)
   AND torchling_governance.private_run_allowed(d.id,agent,r.id)))
 ORDER BY (d.kind='private') DESC,d.name,d.id
$$;

CREATE OR REPLACE FUNCTION torchling_governance.composer_mentions(o text,sid text,agent text,needle text,chosen uuid,doc uuid,rev uuid,skip_rows integer)
RETURNS TABLE(disk uuid,kind text,"driveName" text,native text,"docId" uuid,"revisionId" uuid,name text,parent uuid,folder text)
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 WITH disks AS MATERIALIZED (SELECT * FROM torchling_governance.composer_disks(o,sid,agent) d WHERE d.readable AND (chosen IS NULL OR d.disk=chosen))
 SELECT d.disk,d.kind,d.name,d.native,a.id,a.current_revision_id,a.file_name,e.parent,e.folder
 FROM disks d JOIN torchling_governance.a_doc_assets a ON a.org=o AND a.source_file_space_id=d.disk::text AND a.owner_kind=d.kind||'_disk'
 LEFT JOIN LATERAL torchling_governance.composer_entry(o,sid,agent,d.disk,a.legacy_ref) e ON a.legacy_ref IS NOT NULL
 WHERE a.deleted_at IS NULL AND a.security_state='verified' AND a.current_revision_id IS NOT NULL
 AND (a.legacy_ref IS NULL OR e.found)
 AND (doc IS NULL OR (a.id=doc AND a.current_revision_id=rev)) AND strpos(lower(a.file_name),lower(needle))>0
 ORDER BY (d.kind='private') DESC,d.kind,d.name,a.file_name,a.id LIMIT 40 OFFSET least(greatest(skip_rows,0),10000)
$$;

CREATE OR REPLACE FUNCTION torchling_governance.group_bots(p_org text,p_space text,p_group text)
RETURNS TABLE(id text,name text,bot_kind text,own_private boolean,share_id uuid,
              can_invite boolean,participant_id uuid,joined_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  caller text := NULLIF(current_setting('app.user_id',true),'');
  login_key text;
BEGIN
  IF caller IS NULL THEN RETURN; END IF;
  SELECT x.member_key INTO login_key FROM torchling_governance.group_people(p_org,p_space,caller) x;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM 1 FROM torchling_governance.group_conversations c
    WHERE c.org=p_org AND c.space_id=p_space AND c.group_id=p_group FOR SHARE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM torchling_governance.group_participants p
      WHERE p.group_id=p_group AND p.kind='human' AND p.subject_id=caller AND p.member_key=login_key
        AND p.left_at IS NULL AND p.revoked_at IS NULL
        AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE)
    THEN RETURN; END IF;

  PERFORM 1 FROM torchling_governance.group_bot_invite_grants g
    WHERE g.org=p_org AND g.user_id=caller
      AND (g.project_space_id IS NULL OR g.project_space_id=p_space)
    ORDER BY g.grant_id FOR SHARE;
  PERFORM 1 FROM torchling_governance.personal_workspaces h
    WHERE h.org=p_org AND (h.uid=caller OR EXISTS (
      SELECT 1 FROM torchling_governance.group_bot_shares s
      WHERE s.group_id=p_group AND s.owner_id=h.uid AND s.revoked_at IS NULL))
    ORDER BY h.uid FOR SHARE;
  PERFORM 1 FROM public.space_members sm JOIN torchling_governance.company_workspaces c
    ON c.org=sm."organizationId" AND c.shared=sm."spaceId"
    WHERE c.org=p_org AND sm."userId"=caller FOR SHARE OF sm;
  PERFORM 1 FROM torchling_governance.public_bot_resource_spaces r
    WHERE r.org=p_org ORDER BY r.bot FOR SHARE;
  PERFORM 1 FROM torchling_governance.public_bot_resource_spaces r
    JOIN torchling_governance.representative_posts post ON post.bot=r.bot
    JOIN torchling_governance.workspace_requests req ON req.id=post.request
    WHERE r.org=p_org ORDER BY r.bot FOR SHARE OF post,req;

  RETURN QUERY
    WITH permitted AS MATERIALIZED (
      SELECT g.bot_kind FROM torchling_governance.group_bot_invite_grants g
      WHERE g.org=p_org AND g.user_id=caller AND g.revoked_at IS NULL
        AND g.granted_at<=clock_timestamp() AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp())
        AND ((g.bot_kind='public' AND g.project_space_id IS NULL)
          OR (g.bot_kind='project' AND g.project_space_id=p_space AND g.project_member_key=login_key))
    ), shares AS MATERIALIZED (
      SELECT s.* FROM torchling_governance.group_bot_shares s
      JOIN LATERAL torchling_governance.group_people(p_org,p_space,s.owner_id) a
        ON a.id=s.owner_id AND a.member_key=s.owner_key
      WHERE s.org=p_org AND s.space_id=p_space AND s.group_id=p_group AND s.revoked_at IS NULL
        AND torchling_governance.group_share_valid(s.group_id,s.share_id)
    ), ai_scope AS MATERIALIZED (
      SELECT v.id FROM torchling_governance.visible_workspaces(p_org,caller) v
      WHERE v.id=p_space AND v.kind='ai-organization'
    ), visible AS MATERIALIZED (
      SELECT b.id,b.name,
        CASE WHEN h.uid IS NOT NULL THEN 'private' WHEN r.bot IS NOT NULL THEN 'public' ELSE 'project' END AS category,
        (h.uid IS NOT NULL AND h.uid=caller) AS mine,s.share_id,ai.id IS NOT NULL AS team_seat
      FROM public.bots b
      JOIN public.spaces ws ON ws.id=b."spaceId" AND ws."organizationId"=p_org
      JOIN torchling_governance.company_workspaces c ON c.org=p_org
      JOIN public.spaces catalog ON catalog.id=c.shared AND catalog."organizationId"=p_org
      LEFT JOIN torchling_governance.personal_workspaces h ON h.org=p_org AND h.space=ws.id AND h.uid=b."userId"
      LEFT JOIN shares s ON s.bot_id=b.id AND s.owner_id=h.uid
      LEFT JOIN ai_scope ai ON ai.id=ws.id
      LEFT JOIN torchling_governance.public_bot_resource_spaces r ON r.org=p_org AND r.space=ws.id AND r.bot=b.id
      WHERE b."archivedAt" IS NULL AND b."parentBotId" IS NULL AND b."spawnKey" IS NULL
        AND ws."pausedAt" IS NULL AND ws."deletingAt" IS NULL
        AND ((ai.id IS NOT NULL AND ws.id=p_space AND h.uid IS NULL AND r.bot IS NULL
              AND coalesce(nullif(current_setting('app.org_id',true),''),p_org)=p_org
              AND EXISTS (SELECT FROM torchling_governance.ai_organizations a
                JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id AND m.bot=b.id AND m.link_space_id IS NULL
                WHERE a.org=p_org AND a.space_id=p_space AND a.owner_id=caller AND b."userId"=a.owner_id
                  AND a.archived_at IS NULL AND a.paused_at IS NULL AND a.service_scope='internal')
              AND torchling_governance.bot_principal_active(p_org,b.id)
              AND torchling_governance.bot_access_workspace(p_org,caller,b.id,ws.id)=p_space)
          OR (NOT EXISTS (SELECT FROM ai_scope) AND (
             (h.uid IS NOT NULL AND b.id = h.main_bot AND r.bot IS NULL AND (h.uid=caller OR s.share_id IS NOT NULL)
              AND torchling_governance.private_resource_home(p_org,ws.id,h.uid,b.id)=ws.id
              AND torchling_governance.bot_access_workspace(p_org,h.uid,b.id,ws.id)=ws.id)
          OR (r.bot IS NOT NULL AND h.uid IS NULL AND catalog."pausedAt" IS NULL AND catalog."deletingAt" IS NULL
              AND EXISTS (SELECT 1 FROM torchling_governance.public_bot_catalog pub
                          WHERE pub.org=p_org AND pub.catalog=c.shared AND pub.bot=b.id AND pub.space=ws.id)
              AND NOT EXISTS (SELECT 1 FROM torchling_governance.representative_posts rp
                WHERE rp.bot=b.id AND NOT EXISTS (
                  SELECT 1 FROM torchling_governance.workspace_requests w WHERE w.org=p_org AND w.id=rp.request
                    AND w.result_id=b.id AND w.kind='bot' AND w.state='approved'))
              AND torchling_governance.bot_access_workspace(p_org,caller,b.id,ws.id)=c.shared)
          OR (r.bot IS NULL AND h.uid IS NULL AND ws.id=p_space
              AND EXISTS (SELECT 1 FROM torchling_governance.visible_workspaces(p_org,caller) v
                          WHERE v.id=p_space AND v.kind='project')
              AND torchling_governance.bot_access_workspace(p_org,caller,b.id,ws.id)=p_space))))
      ORDER BY b.id FOR SHARE OF b,ws,catalog
    )
    SELECT v.id,v.name,v.category,v.mine,v.share_id,
      torchling_governance.group_management_open(p_org,p_space,p_group) AND
        CASE WHEN v.team_seat THEN false
             WHEN v.category='private' THEN v.share_id IS NOT NULL
             WHEN v.category='public' THEN EXISTS (SELECT FROM torchling_discussion.candidates(p_org,p_space) d WHERE d.kind='public' AND d.id=v.id)
             ELSE EXISTS (SELECT 1 FROM permitted a WHERE a.bot_kind=v.category) END,
      p.participant_id,p.joined_at
    FROM visible v LEFT JOIN torchling_governance.group_participants p
      ON p.group_id=p_group AND p.kind='bot' AND p.subject_id=v.id AND p.bot_kind=v.category
      AND p.share_id IS NOT DISTINCT FROM v.share_id AND p.left_at IS NULL AND p.revoked_at IS NULL
    WHERE NOT v.team_seat OR p.participant_id IS NOT NULL
    ORDER BY p.joined_at,v.id;
END;
$$;

REVOKE ALL ON FUNCTION group_bots(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION group_bots(text,text,text) TO rakazo_app;

-- Enforce the same identity on direct inserts, including older API instances during rollout.
CREATE OR REPLACE FUNCTION torchling_governance.require_group_main_bot()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 PERFORM FROM personal_workspaces h
 WHERE h.org=NEW.org AND h.uid=NEW.owner_id AND h.main_bot=NEW.bot_id
 AND private_resource_home(h.org,h.space,h.uid,NEW.bot_id)=h.space FOR SHARE;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION require_group_main_bot() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER require_group_main_bot BEFORE INSERT ON group_bot_shares
 FOR EACH ROW EXECUTE FUNCTION require_group_main_bot();

-- Keep history. End the participant period and invalidate the roster in the same transaction.
WITH withdrawn AS (
 UPDATE group_bot_shares s SET revoked_at=clock_timestamp() WHERE s.revoked_at IS NULL
 AND NOT EXISTS (SELECT FROM personal_workspaces h WHERE h.org=s.org AND h.uid=s.owner_id AND h.main_bot=s.bot_id
 AND private_resource_home(h.org,h.space,h.uid,s.bot_id)=h.space)
 RETURNING s.group_id,s.share_id,s.owner_id,s.revoked_at
), closed AS (
 UPDATE group_participants p SET left_at=w.revoked_at,end_kind='share_revoked',end_actor_id=w.owner_id,
 last_visible_seq=c.next_seq-1 FROM withdrawn w JOIN group_conversations c ON c.group_id=w.group_id
 WHERE p.group_id=w.group_id AND p.share_id=w.share_id AND p.kind='bot' AND p.left_at IS NULL
)
UPDATE group_conversations c SET visibility_epoch=visibility_epoch+1 WHERE c.group_id IN (SELECT group_id FROM withdrawn);
COMMIT;
