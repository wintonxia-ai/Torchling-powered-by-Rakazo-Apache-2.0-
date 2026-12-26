BEGIN;
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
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
   SELECT o,CASE WHEN h.space IS NOT NULL THEN 'private' WHEN a.id IS NOT NULL THEN 'ai-org' ELSE 'project' END,
    CASE WHEN h.space IS NOT NULL THEN '私人空间' ELSE s.name END,s.id
   FROM public.spaces s LEFT JOIN personal_workspaces h ON h.space=s.id AND h.org=o
    LEFT JOIN ai_organizations a ON a.space_id=s.id AND a.org=o
   WHERE s."organizationId"=o AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL AND
   (h.uid=who OR a.owner_id=who OR EXISTS(SELECT FROM workspace_requests w WHERE w.org=o AND w.kind='project' AND w.state='approved' AND w.result_id=s.id))
   ORDER BY s.id ON CONFLICT(org,native) DO UPDATE SET name=excluded.name WHERE file_spaces.name<>excluded.name;
  IF op='overview' THEN RETURN workspace_overview(o,who); END IF;
 END IF;
 -- Upload finalization already holds the destination row in another transaction.
 -- Recheck the same caller and live rights without upserting (and locking) disks.
 IF op IN ('catalog','catalog_existing') THEN
  SELECT jsonb_build_object('org',o,'uid',who,'createCompany',coalesce(member_role IN ('owner','admin'),false),
   'spaces',coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('used',coalesce((SELECT sum(octet_length(e.content))
     FROM space_entries e WHERE e.space_id=r.id),0)) ORDER BY r.kind,r.name,r.id),'[]')) INTO result FROM file_rights(o,who,agent) r WHERE r.kind<>'private' OR agent IS NULL OR private_run_allowed(r.id,agent,rid);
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
 IF rights.id IS NULL OR (is_write AND rights.permission IS DISTINCT FROM 'manage') THEN RAISE insufficient_privilege; END IF;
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
REVOKE ALL ON FUNCTION torchling_governance.files(text,text,text,jsonb,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.files(text,text,text,jsonb,text,text) TO rakazo_app;
COMMIT;
