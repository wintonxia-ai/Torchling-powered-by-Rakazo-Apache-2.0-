-- Independent online increment. Leave installation ledgers unchanged.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
DO $$ BEGIN IF current_user <> 'tlowner' THEN RAISE EXCEPTION 'Install as tlowner'; END IF; END $$;

ALTER TABLE group_conversations ADD COLUMN IF NOT EXISTS lifecycle_version bigint NOT NULL DEFAULT 1,
 ADD COLUMN IF NOT EXISTS dissolved_at timestamptz, ADD COLUMN IF NOT EXISTS dissolved_by text,
 ADD COLUMN IF NOT EXISTS final_seq integer;

-- A message or a membership change makes an outstanding governance confirmation stale.
CREATE OR REPLACE FUNCTION torchling_governance.advance_group_version() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
 IF NEW.lifecycle_version=OLD.lifecycle_version AND
 (NEW.visibility_epoch,NEW.next_seq) IS DISTINCT FROM (OLD.visibility_epoch,OLD.next_seq) THEN
  NEW.lifecycle_version:=OLD.lifecycle_version+1;
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION advance_group_version() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER group_version BEFORE UPDATE OF visibility_epoch,next_seq ON group_conversations
 FOR EACH ROW EXECUTE FUNCTION advance_group_version();

CREATE TABLE IF NOT EXISTS torchling_governance.group_lifecycle_events(
 org text NOT NULL, space_id text NOT NULL,group_id text NOT NULL,request_id uuid NOT NULL,
 actor text NOT NULL,period uuid NOT NULL, action text NOT NULL, target uuid, fingerprint text NOT NULL,
 version bigint NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org,space_id,group_id,request_id),
 FOREIGN KEY(org,space_id,group_id) REFERENCES group_conversations(org,space_id,group_id));
ALTER TABLE group_lifecycle_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE group_lifecycle_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON group_lifecycle_events FROM PUBLIC,rakazo_app;
DROP POLICY IF EXISTS scoped ON group_lifecycle_events;
CREATE POLICY scoped ON group_lifecycle_events TO tlowner USING (
 org=current_setting('app.org_id',true) AND space_id=current_setting('app.space_id',true)
 AND actor=nullif(current_setting('app.user_id',true),'') AND current_setting('app.rls_bypass',true)='off');

-- A shared catalog is selectable only in this group projection. Never synthesize a period.
CREATE OR REPLACE FUNCTION torchling_governance.group_people(p_org text,p_space text,p_target text)
RETURNS TABLE(id text,name text,space_name text,member_key text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE caller text:=nullif(current_setting('app.user_id',true),'');
BEGIN
 IF caller IS NULL OR p_space IS DISTINCT FROM nullif(current_setting('app.space_id',true),'')
 OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off' THEN RETURN; END IF;
 IF EXISTS(SELECT FROM torchling_governance.company_workspaces c WHERE c.org=p_org AND c.shared=p_space FOR SHARE) THEN
 RETURN QUERY WITH people AS MATERIALIZED (
  SELECT u.id,u.name,s.name AS title,sm.id AS period FROM public.space_members sm
  JOIN public.member m ON m."organizationId"=p_org AND m."userId"=sm."userId"
  JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
  JOIN public.spaces s ON s."organizationId"=p_org AND s.id=p_space AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
  WHERE sm."organizationId"=p_org AND sm."spaceId"=p_space AND sm.role IN ('owner','member')
  AND m.role IN ('owner','admin','member') AND (p_target IS NULL OR u.id IN (caller,p_target))
  ORDER BY u.id FOR SHARE OF sm,m,u,s)
 SELECT p.id,p.name,p.title,p.period FROM people p WHERE (p_target IS NULL OR p.id=p_target)
 AND EXISTS(SELECT FROM people who WHERE who.id=caller);
 ELSE
 RETURN QUERY SELECT w.id,w.name,w.space_name,s.id FROM torchling_governance.work_people(p_org,p_space,p_target) w
 JOIN public.space_members s ON s."organizationId"=p_org AND s."spaceId"=p_space AND s."userId"=w.id;
 END IF;
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.group_lifecycle(o text,s text,g text,r uuid,v bigint,
 op text,period_id uuid,target_id uuid,title text,confirmation text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE caller text:=nullif(current_setting('app.user_id',true),''); c torchling_governance.group_conversations;
 prior torchling_governance.group_lifecycle_events; sig text; target_user text;
BEGIN
 IF caller IS NULL OR o IS DISTINCT FROM current_setting('app.org_id',true) OR r IS NULL OR v IS NULL
 OR op IS NULL OR op NOT IN ('rename','transfer','dissolve') THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO c FROM torchling_governance.group_conversations WHERE org=o AND space_id=s AND group_id=g FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT FROM torchling_governance.group_participants p
 JOIN torchling_governance.group_people(o,s,caller) h ON h.member_key=p.member_key AND h.id=p.subject_id
 WHERE p.group_id=g AND p.participant_id=period_id AND p.kind='human' AND p.left_at IS NULL AND p.revoked_at IS NULL
 AND torchling_governance.project_group_period_valid(o,s,caller,p.joined_at) FOR UPDATE OF p)
 THEN RAISE insufficient_privilege; END IF;
 sig:=encode(sha256(convert_to(jsonb_build_array(v,op,period_id,target_id,title,confirmation)::text,'UTF8')),'hex');
 SELECT * INTO prior FROM torchling_governance.group_lifecycle_events
 WHERE org=o AND space_id=s AND group_id=g AND request_id=r;
 IF FOUND THEN
  IF prior.fingerprint<>sig THEN RAISE serialization_failure; END IF;
  RETURN prior.version;
 END IF;
 IF c.lifecycle_version<>v OR c.dissolved_at IS NOT NULL THEN RAISE serialization_failure; END IF;
 IF NOT torchling_governance.group_management_open(o,s,g) OR NOT EXISTS (
 SELECT FROM torchling_governance.group_participants WHERE participant_id=period_id AND role='owner')
 THEN RAISE insufficient_privilege; END IF;
 IF op='transfer' THEN
  SELECT p.subject_id INTO target_user FROM torchling_governance.group_participants p
   WHERE p.group_id=g AND p.participant_id=target_id AND p.subject_id<>caller
   AND p.kind='human' AND p.left_at IS NULL AND p.revoked_at IS NULL
   AND torchling_governance.project_group_period_valid(o,s,p.subject_id,p.joined_at)
   AND EXISTS(SELECT FROM torchling_governance.group_people(o,s,p.subject_id) h WHERE h.member_key=p.member_key)
   FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  UPDATE torchling_governance.group_participants SET role='member' WHERE participant_id=period_id AND role='owner';
  IF NOT FOUND THEN RAISE serialization_failure; END IF;
  UPDATE torchling_governance.group_participants SET role='owner' WHERE participant_id=target_id AND role<>'owner';
  IF NOT FOUND THEN RAISE serialization_failure; END IF;
 ELSIF op='dissolve' THEN
  IF confirmation IS DISTINCT FROM c.name THEN RAISE serialization_failure; END IF;
  INSERT INTO torchling_discussion.switches AS sw(org,space_id,group_id,paused_by,paused_at,pause_version)
  VALUES(o,s,g,caller,clock_timestamp(),1) ON CONFLICT(org,space_id,group_id) DO UPDATE
   SET paused_at=excluded.paused_at,paused_by=caller,pause_version=sw.pause_version+1;
  UPDATE torchling_discussion.replies SET state='discarded',answered_at=clock_timestamp()
   WHERE group_id=g AND state IN ('queued','running');
 ELSIF title IS NULL OR length(btrim(title)) NOT BETWEEN 1 AND 80 THEN RAISE serialization_failure;
 END IF;
 IF op IN ('transfer','dissolve') THEN
  UPDATE torchling_governance.group_invites SET state='withdrawn',decided_at=clock_timestamp(),decided_by=caller
   WHERE group_id=g AND state='pending' AND (op='dissolve' OR inviter_period=period_id);
 END IF;
 UPDATE torchling_governance.group_conversations SET lifecycle_version=v+1,visibility_epoch=visibility_epoch+1,
  name=CASE WHEN op='rename' THEN btrim(title) ELSE name END,
  dissolved_at=CASE WHEN op='dissolve' THEN clock_timestamp() END,dissolved_by=CASE WHEN op='dissolve' THEN caller END,
  final_seq=CASE WHEN op='dissolve' THEN next_seq-1 END
 WHERE group_id=g AND lifecycle_version=v AND dissolved_at IS NULL;
 IF NOT FOUND THEN RAISE serialization_failure; END IF;
 INSERT INTO torchling_governance.group_lifecycle_events(org,space_id,group_id,request_id,actor,period,action,target,fingerprint,version)
 VALUES(o,s,g,r,caller,period_id,op,target_id,sig,v+1);
 RETURN v+1;
END $$;
REVOKE ALL ON FUNCTION group_lifecycle(text,text,text,uuid,bigint,text,uuid,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION group_lifecycle(text,text,text,uuid,bigint,text,uuid,uuid,text,text) TO rakazo_app;
CREATE OR REPLACE FUNCTION torchling_governance.group_management_open(p_org text,p_space text,p_group text)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (SELECT FROM torchling_governance.group_conversations c
    JOIN torchling_governance.group_participants p ON p.group_id=c.group_id
    WHERE c.org=p_org AND c.space_id=p_space AND c.group_id=p_group AND c.freeze_id IS NULL AND c.dissolved_at IS NULL
      AND p.kind='human' AND p.role='owner' AND p.left_at IS NULL AND p.revoked_at IS NULL
      AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE);
$$;
CREATE OR REPLACE VIEW torchling_governance.group_readable_messages WITH (security_barrier=true) AS
SELECT m.* FROM torchling_governance.group_messages m
WHERE m.space_id=NULLIF(current_setting('app.space_id',true),'')
  AND current_setting('app.rls_bypass',true)='off' AND m.revoked_at IS NULL
  AND EXISTS (
    SELECT 1 FROM torchling_governance.group_participants p
    JOIN public.space_members sm ON sm."organizationId"=p.org AND sm."spaceId"=p.space_id
      AND sm."userId"=p.subject_id AND sm.id=p.member_key AND sm.role IN ('owner','member')
    JOIN public.member e ON e."organizationId"=p.org AND e."userId"=p.subject_id
      AND e.role IN ('owner','admin','member')
    JOIN public."user" u ON u.id=p.subject_id AND u."deactivatedAt" IS NULL
    WHERE p.org=m.org AND p.space_id=m.space_id AND p.group_id=m.group_id
      AND p.kind='human' AND p.subject_id=NULLIF(current_setting('app.user_id',true),'')
      AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE
      AND EXISTS (SELECT FROM torchling_governance.group_conversations gc WHERE gc.group_id=m.group_id
        AND (gc.dissolved_at IS NULL OR (p.left_at IS NULL AND m.seq<=gc.final_seq)))
      AND p.revoked_at IS NULL AND p.visible_from<=m.seq
      AND (p.left_at IS NULL OR m.seq<=p.last_visible_seq)
      AND EXISTS (SELECT 1 FROM torchling_governance.visible_workspaces(p.org,p.subject_id) v
                  WHERE v.id=p.space_id)
    -- Also defend a standalone view read spanning a bridge commit. If the
    -- checked period changed, the row lock rechecks the updated tuple.
    FOR SHARE OF p
  );
CREATE OR REPLACE FUNCTION torchling_discussion.candidates(o text,s text)
RETURNS TABLE(id text,name text,kind text) LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT b.id,b.name,CASE WHEN h.uid IS NULL THEN 'public' ELSE 'private' END
 FROM group_people(o,s,current_setting('app.user_id',true)) a
 JOIN public.spaces x ON x."organizationId"=o AND x."deletingAt" IS NULL AND x."pausedAt" IS NULL
 JOIN public.bots b ON b."spaceId"=x.id AND b."archivedAt" IS NULL AND b."spawnKey" IS NULL AND b."parentBotId" IS NULL
 LEFT JOIN personal_workspaces h ON h.org=o AND h.uid=a.id AND h.uid=b."userId" AND h.space=x.id
 WHERE a.id=current_setting('app.user_id',true) AND (
   (h.uid IS NOT NULL AND bot_access_workspace(o,a.id,b.id,x.id)=x.id)
   OR EXISTS(SELECT FROM public_bot_catalog c JOIN representative_posts p ON p.bot=c.bot
      JOIN workspace_requests w ON w.org=c.org AND w.id=p.request AND w.kind='bot' AND w.state='approved' AND w.result_id=c.bot
      JOIN public_bot_resource_spaces rs ON rs.org=c.org AND rs.bot=b.id AND rs.space=x.id
      WHERE c.org=o AND c.bot=b.id AND c.space=x.id
       AND (p.recipients IS NULL OR a.id=ANY(p.recipients))
       AND NOT EXISTS(SELECT FROM group_bot_invite_grants g WHERE g.org=c.org AND g.user_id=a.id
         AND g.bot_kind='public' AND g.project_space_id IS NULL AND g.revoked_at IS NOT NULL)
       AND bot_access_workspace(o,a.id,b.id,x.id)=c.catalog AND bot_principal_active(o,b.id)))
 ORDER BY b.name,b.id
$$;
REVOKE ALL ON FUNCTION torchling_discussion.candidates(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_discussion.candidates(text,text) TO rakazo_app;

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

-- Limit the owner-side closure path to an authenticated owner or project applicant.
DO $close$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['switches','replies'] LOOP
 EXECUTE format('DROP POLICY IF EXISTS lifecycle_close ON torchling_discussion.%I',t);
 EXECUTE format($def$CREATE POLICY lifecycle_close ON torchling_discussion.%1$I TO tlowner USING (
  org=current_setting('app.org_id',true) AND space_id=current_setting('app.space_id',true)
  AND current_setting('app.rls_bypass',true)='off' AND
  (EXISTS(SELECT FROM torchling_governance.group_participants p WHERE p.group_id=%1$I.group_id AND p.kind='human'
   AND p.role='owner' AND p.subject_id=current_setting('app.user_id',true) AND p.left_at IS NULL AND p.revoked_at IS NULL)
  OR EXISTS(SELECT FROM torchling_governance.workspace_requests w WHERE w.org=%1$I.org AND w.result_id=%1$I.space_id
    AND w.applicant=current_setting('app.user_id',true) AND w.state='approved' AND w.kind='project')))$def$,t);
 END LOOP;
END $close$;

-- Serialize storage writes with dissolution, including queued discussion completions.
CREATE OR REPLACE FUNCTION torchling_governance.group_terminal_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT FROM torchling_governance.group_conversations c WHERE c.group_id=NEW.group_id FOR SHARE)
 AND EXISTS(SELECT FROM torchling_governance.group_conversations c WHERE c.group_id=NEW.group_id AND c.dissolved_at IS NOT NULL)
 THEN RAISE insufficient_privilege; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION group_terminal_guard() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER terminal BEFORE INSERT OR UPDATE ON group_messages FOR EACH ROW EXECUTE FUNCTION group_terminal_guard();
CREATE OR REPLACE TRIGGER terminal BEFORE INSERT OR UPDATE ON torchling_discussion.switches FOR EACH ROW EXECUTE FUNCTION group_terminal_guard();
CREATE OR REPLACE TRIGGER terminal BEFORE INSERT OR UPDATE ON torchling_discussion.replies FOR EACH ROW EXECUTE FUNCTION group_terminal_guard();
CREATE OR REPLACE TRIGGER terminal BEFORE INSERT ON group_participants FOR EACH ROW EXECUTE FUNCTION group_terminal_guard();
CREATE OR REPLACE TRIGGER terminal BEFORE INSERT ON group_invites FOR EACH ROW EXECUTE FUNCTION group_terminal_guard();
COMMIT;
