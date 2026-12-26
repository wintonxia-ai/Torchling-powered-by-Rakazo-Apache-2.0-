-- Run as tlowner after 52. No table changes or data backfill.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;

CREATE OR REPLACE FUNCTION torchling_governance.wf_init(p_team uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE a torchling_governance.ai_organizations; roster text[]; workers int;
BEGIN
 SELECT * INTO a FROM torchling_governance.ai_organizations WHERE id=p_team;
 IF NOT FOUND OR a.service_scope IS DISTINCT FROM 'internal' OR EXISTS(SELECT FROM torchling_governance.ai_org_internal_workflows WHERE team=p_team) THEN RETURN; END IF;
 SELECT array_agg(m.bot ORDER BY m.created_at,b."createdAt",m.bot) INTO roster FROM torchling_governance.ai_org_members m
 JOIN public.bots b ON b.id=m.bot AND b."spaceId"=a.space_id AND b."userId"=a.owner_id AND b."archivedAt" IS NULL
 WHERE m.ai_org=p_team AND m.bot<>a.leader AND m.link_space_id IS NULL
 AND torchling_governance.bot_principal_active(a.org,m.bot);
 workers:=coalesce(cardinality(roster),0);
 -- A full 16-seat team has room for one leader node. Keep final sign-off and
 -- include goal clarification in the first handoff instead of dropping a seat.
 INSERT INTO torchling_governance.ai_org_internal_workflows(team,version,nodes,author,reason)
 SELECT p_team,1,jsonb_agg(jsonb_build_object('nodeId',k,'name',n,'duty',d,'assigneeBotId',b,
 'entry',e,'handoff',h) ORDER BY i),a.leader,'组织初始分工' FROM (
 SELECT * FROM (VALUES
 (1,'goal','目标澄清与分工','确认目标、边界和验收标准',a.leader,'已收到任务','确认分工和验收标准'),
 (2,'build',CASE WHEN workers=15 THEN '目标澄清与方案执行' ELSE '方案与执行交付' END,
  '按授权执行并记录依据',CASE WHEN workers>=3 THEN roster[1] ELSE coalesce(roster[2],a.leader) END,
  CASE WHEN workers=15 THEN '已收到任务' ELSE '分工已确认' END,'提交成果与证据'),
 (workers+3,'verify','独立复核与把关','由独立复核人核对证据，不通过则退回',CASE WHEN workers>=3 THEN roster[workers] ELSE coalesce(roster[1],a.leader) END,'成果已提交','提交复核结论并请负责人签收'),
 (workers+4,'deliver','汇总签收与归档','核对签收记录并归档',a.leader,'已复核并签收','交付并归档')
 ) base(i,k,n,d,b,e,h) WHERE i<>1 OR workers<15
 UNION ALL
 SELECT j+1,'build-'||j,'协作交付 · '||j,'接续上一环节并补充交付证据',roster[j],'已收到上一步成果','提交协作成果与证据'
 FROM generate_series(2,workers-1) j
 ) n(i,k,n,d,b,e,h) ON CONFLICT DO NOTHING;
 IF FOUND THEN
 INSERT INTO torchling_governance.workflow_human_gates(org,space_id,team,workflow_id,edition,node_id,reviewer_ref)
 VALUES(a.org,a.space_id,p_team,p_team,1,'verify',a.owner_id);
 END IF;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.wf_init(uuid) FROM PUBLIC;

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

-- PG15 checks the incoming ledger FK with FOR KEY SHARE on every entry deletion.
-- The owner needs one column privilege for that check. ledger_immutable still rejects all updates.
GRANT UPDATE (file_id) ON torchling_governance.a_public_bot_ledger_writes TO tlowner;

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
             (h.uid IS NOT NULL AND r.bot IS NULL AND (h.uid=caller OR s.share_id IS NOT NULL)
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
        CASE WHEN v.team_seat THEN true
             WHEN v.category='private' THEN v.share_id IS NOT NULL
             WHEN v.category='public' THEN EXISTS (SELECT FROM torchling_discussion.candidates(p_org,p_space) d WHERE d.kind='public' AND d.id=v.id)
             ELSE EXISTS (SELECT 1 FROM permitted a WHERE a.bot_kind=v.category) END,
      p.participant_id,p.joined_at
    FROM visible v LEFT JOIN torchling_governance.group_participants p
      ON p.group_id=p_group AND p.kind='bot' AND p.subject_id=v.id AND p.bot_kind=v.category
      AND p.share_id IS NOT DISTINCT FROM v.share_id AND p.left_at IS NULL AND p.revoked_at IS NULL
    ORDER BY p.joined_at,v.id;
END;
$$;
REVOKE ALL ON FUNCTION torchling_governance.group_bots(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.group_bots(text,text,text) TO rakazo_app;
COMMIT;
