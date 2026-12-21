-- A03. Isolated migration owner, after company workspaces, workflow drafts,
-- private positions, public roster, T47 RLS. Reuse the two native revisions.
BEGIN;
SET LOCAL lock_timeout='2s';
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rakazo_app' AND NOT rolsuper AND NOT rolbypassrls)
     OR pg_has_role('rakazo_app',current_user,'MEMBER')
     OR to_regprocedure('torchling_governance.t47_role(text)') IS NULL THEN
    RAISE EXCEPTION 'Require isolated tenant role and native workspace checks';
  END IF;
END $$;

-- Append-only preview and decision, not a second authority table.
CREATE TABLE IF NOT EXISTS torchling_governance.org_transfer_events (
  confirmation_id uuid NOT NULL, action text NOT NULL CHECK(action IN ('asked','decided')),
  org text NOT NULL, team_id uuid NOT NULL, actor_id text NOT NULL, actor_space text NOT NULL,
  session_digest bytea NOT NULL, previous_bot text NOT NULL, next_bot text NOT NULL,
  base_revision integer NOT NULL CHECK(base_revision>0), grant_revision integer NOT NULL CHECK(grant_revision>0),
  expires_at timestamptz NOT NULL, recorded_at timestamptz NOT NULL,
  PRIMARY KEY(confirmation_id,action), CHECK(previous_bot<>next_bot), CHECK(recorded_at<expires_at)
);
CREATE INDEX IF NOT EXISTS org_transfer_history ON torchling_governance.org_transfer_events(org,team_id,recorded_at);
CREATE OR REPLACE TRIGGER immutable_org_transfer_event BEFORE UPDATE OR DELETE OR TRUNCATE
  ON torchling_governance.org_transfer_events FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.reject_event_change();
ALTER TABLE torchling_governance.org_transfer_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.org_transfer_events FROM PUBLIC,rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.org_role(p_org text,p_session text)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor text:=nullif(current_setting('app.user_id',true),'');
  tenant text:=nullif(current_setting('app.space_id',true),'');
  result text;
BEGIN
  SELECT m.role INTO result FROM public.member m
    JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
    JOIN public.session se ON se."userId"=m."userId"
    JOIN public.space_members sm ON sm."userId"=m."userId" AND sm."organizationId"=m."organizationId"
    JOIN public.spaces sp ON sp.id=sm."spaceId" AND sp."organizationId"=m."organizationId"
    WHERE m."userId"=actor AND m."organizationId"=p_org AND sm."spaceId"=tenant
      AND se.id=p_session AND se."expiresAt">timezone('UTC',clock_timestamp())
      AND m.role=torchling_governance.t47_role(p_org)
    FOR SHARE OF m,u,se,sm,sp;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Existing registrations are authoritative. Enrollment of a second human
  -- identity is never required merely to read the organization.
  PERFORM FROM torchling_governance.principals p WHERE p.kind='human'
    AND p.platform='rakazo' AND p.platform_account_id=actor FOR SHARE;
  IF FOUND AND NOT EXISTS (SELECT FROM torchling_governance.principals p
    JOIN torchling_governance.rakazo_organization_binding ob ON ob.organization_id=p.organization_id
    WHERE ob.platform_organization_id=p_org AND p.kind='human' AND p.platform='rakazo'
      AND p.platform_account_id=actor AND p.status='active') THEN RETURN NULL; END IF;
  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.org_bots(p_org text,p_actor text)
RETURNS TABLE(bot text,name text,space_id text,team_id uuid,is_home boolean)
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT b.id,b.name,b."spaceId",a.id,h.uid IS NOT NULL
    FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=p_org
    LEFT JOIN torchling_governance.ai_org_members mm ON mm.bot=b.id
    LEFT JOIN torchling_governance.ai_organizations a ON a.id=mm.ai_org AND a.space_id=s.id AND a.org=p_org
      AND a.owner_id=p_actor AND b."userId"=a.owner_id
    LEFT JOIN torchling_governance.personal_workspaces h ON h.org=p_org AND h.uid=p_actor AND h.space=s.id
      AND h.main_bot=b.id AND b."userId"=h.uid
    WHERE b."archivedAt" IS NULL AND b."parentBotId" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
      AND torchling_governance.bot_access_workspace(p_org,p_actor,b.id,s.id) IS NOT NULL
      AND NOT EXISTS (SELECT FROM torchling_governance.principals p WHERE p.platform='rakazo'
        AND p.bot_id=b.id AND p.status<>'active')
      AND (
        ((a.id IS NOT NULL OR h.uid IS NOT NULL)
          AND NOT EXISTS (SELECT FROM torchling_governance.representative_posts r WHERE r.bot=b.id)
          AND NOT EXISTS (SELECT FROM torchling_governance.principals p WHERE p.platform='rakazo'
            AND p.bot_id=b.id AND p.kind='public_ai'))
        OR EXISTS (SELECT FROM torchling_governance.public_bot_catalog c
          JOIN torchling_governance.representative_posts rp ON rp.bot=c.bot
          JOIN torchling_governance.workspace_requests w ON w.id=rp.request AND w.org=c.org
            AND w.kind='bot' AND w.state='approved' AND w.result_id=c.bot
          WHERE c.org=p_org AND c.bot=b.id AND c.space=s.id AND (rp.recipients IS NULL
            OR p_actor=ANY(rp.recipients) OR p_actor=w.applicant)))
$$;

CREATE OR REPLACE FUNCTION torchling_governance.org_view(p_org text,p_session text,p_design boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
DECLARE
  actor text:=nullif(current_setting('app.user_id',true),'');
  title text:=torchling_governance.org_role(p_org,p_session);
  result jsonb;
BEGIN
  IF title IS NULL OR p_design IS NULL OR (p_design AND title NOT IN ('admin','owner'))
    THEN RETURN '{"code":"FORBIDDEN"}'; END IF;
  WITH bots AS MATERIALIZED (SELECT * FROM torchling_governance.org_bots(p_org,actor)),
  teams AS MATERIALIZED (
    SELECT a.id,a.name,a.space_id,a.leader,a.revision,w.revision AS grant_revision
      FROM torchling_governance.ai_organizations a
      JOIN torchling_governance.current_private_coordinators w ON w.org=a.org AND w.owner_id=a.owner_id
        AND w.space_id=a.space_id AND w.bot=a.leader
      JOIN bots b ON b.team_id=a.id AND b.bot=a.leader
      WHERE a.org=p_org AND a.owner_id=actor
  ), nodes(id,parent,kind,label) AS (
    SELECT 'enterprise/'||o.id,NULL::text,'enterprise',o.name FROM public.organization o WHERE o.id=p_org
    UNION ALL
    SELECT 'human/'||u.id,'enterprise/'||p_org,'human',u.name
      FROM public.member m JOIN public."user" u ON u.id=m."userId"
      WHERE m."organizationId"=p_org AND m.role IN ('owner','admin','member') AND u."deactivatedAt" IS NULL
    UNION ALL
    SELECT 'team/'||t.id::text,'human/'||actor,'aiOrg',t.name FROM teams t
    UNION ALL
    SELECT 'bot/'||b.bot,CASE WHEN b.team_id IS NOT NULL THEN 'team/'||b.team_id::text
      WHEN b.is_home THEN 'human/'||actor ELSE 'enterprise/'||p_org END,'bot',b.name
      FROM bots b WHERE b.team_id IS NULL OR EXISTS (SELECT FROM teams t WHERE t.id=b.team_id)
    UNION ALL
    SELECT DISTINCT 'position/'||jsonb_build_array(b.bot,rc.id)::text,'bot/'||b.bot,'position',rc.name
      FROM bots b JOIN LATERAL torchling_governance.skill_center_bot_roles(p_org,actor,b.space_id,b.bot) r ON true
      JOIN torchling_governance.skill_center_role_catalog(p_org) rc ON rc.id=r.id
      WHERE b.team_id IS NULL OR EXISTS (SELECT FROM teams t WHERE t.id=b.team_id)
  )
  SELECT jsonb_build_object('mode',CASE WHEN p_design THEN 'design' ELSE 'readonly' END,
    'nodes',(SELECT jsonb_agg(jsonb_build_object('id',n.id,'parentId',n.parent,'kind',n.kind,'name',n.label)
      ORDER BY n.parent NULLS FIRST,n.label,n.id) FROM nodes n))
    || CASE WHEN p_design THEN jsonb_build_object('teams',coalesce((SELECT jsonb_agg(jsonb_build_object(
        'teamId',t.id,'spaceId',t.space_id,'name',t.name,'leaderId',t.leader,'revision',t.revision,'grantRevision',t.grant_revision,
        'candidates',coalesce((SELECT jsonb_agg(jsonb_build_object('botId',b.bot,'name',b.name) ORDER BY b.name,b.bot)
          FROM bots b WHERE b.team_id=t.id AND b.bot<>t.leader),'[]'::jsonb))
      ORDER BY t.name,t.id) FROM teams t),'[]'::jsonb)) ELSE '{}'::jsonb END INTO result;
  RETURN result;
END $$;

-- The signed-in administrator must also own the private team. A company role
-- alone never makes someone the owner of a colleague's bots or conversations.
CREATE OR REPLACE FUNCTION torchling_governance.org_transfer(
  p_org text,p_session text,p_team uuid,p_next text,p_revision integer,p_grant integer,p_confirmation uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
DECLARE
  actor text:=nullif(current_setting('app.user_id',true),'');
  tenant text:=nullif(current_setting('app.space_id',true),'');
  digest bytea:=sha256(convert_to(p_session,'UTF8'));
  a torchling_governance.ai_organizations;
  w torchling_governance.workflow_coordinators;
  q torchling_governance.org_transfer_events;
  stamp timestamptz;
  stops timestamptz;
  preparing boolean:=p_confirmation IS NULL;
BEGIN
  IF coalesce(torchling_governance.org_role(p_org,p_session),'') NOT IN ('owner','admin')
    THEN RETURN '{"code":"FORBIDDEN"}'; END IF;
  IF NOT preparing THEN
    SELECT * INTO q FROM torchling_governance.org_transfer_events e
      WHERE e.org=p_org AND e.action='asked' AND e.confirmation_id=p_confirmation
        AND e.actor_id=actor AND e.session_digest=digest AND e.actor_space=tenant;
    IF NOT FOUND OR q.expires_at<=clock_timestamp() OR p_next IS NOT NULL OR p_team IS NOT NULL
      OR p_revision IS NOT NULL OR p_grant IS NOT NULL THEN RETURN '{"code":"CONFLICT"}'; END IF;
    p_team:=q.team_id; p_next:=q.next_bot; p_revision:=q.base_revision; p_grant:=q.grant_revision;
  END IF;
  -- Canonical order: native team, coordinator, membership and Bots by id.
  SELECT * INTO a FROM torchling_governance.ai_organizations
    WHERE id=p_team AND org=p_org AND owner_id=actor FOR UPDATE;
  IF NOT FOUND OR a.revision IS DISTINCT FROM p_revision OR a.leader=p_next OR p_next IS NULL
    OR (NOT preparing AND a.leader IS DISTINCT FROM q.previous_bot)
    THEN RETURN '{"code":"CONFLICT"}'; END IF;
  SELECT * INTO w FROM torchling_governance.workflow_coordinators
    WHERE org=p_org AND owner_id=actor AND space_id=a.space_id FOR UPDATE;
  IF NOT FOUND OR NOT w.active OR w.bot<>a.leader OR w.revision IS DISTINCT FROM p_grant
    THEN RETURN '{"code":"CONFLICT"}'; END IF;
  PERFORM FROM public.spaces s JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."organizationId"=s."organizationId"
    WHERE s.id=a.space_id AND s."organizationId"=p_org AND sm."userId"=actor AND sm.role='owner'
      AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL FOR SHARE OF s,sm;
  IF NOT FOUND THEN RETURN '{"code":"FORBIDDEN"}'; END IF;
  PERFORM FROM torchling_governance.ai_org_members mm JOIN public.bots b ON b.id=mm.bot
    WHERE mm.ai_org=a.id AND b.id IN (a.leader,p_next) AND b."archivedAt" IS NULL
      AND b."spaceId"=a.space_id AND b."userId"=actor ORDER BY b.id FOR SHARE OF mm,b;
  PERFORM FROM torchling_governance.principals p WHERE p.platform='rakazo' AND p.bot_id IN (a.leader,p_next)
    ORDER BY p.bot_id FOR SHARE;
  IF (SELECT count(*) FROM torchling_governance.org_bots(p_org,actor) b
       WHERE b.team_id=a.id AND b.bot IN (a.leader,p_next))<>2
    OR NOT EXISTS (SELECT FROM torchling_governance.current_private_coordinators c
      WHERE c.org=p_org AND c.owner_id=actor AND c.space_id=a.space_id AND c.bot=a.leader AND c.revision=p_grant)
    THEN RETURN '{"code":"CONFLICT"}'; END IF;
  SELECT se."expiresAt" AT TIME ZONE 'UTC' INTO stops FROM public.session se WHERE se.id=p_session AND se."userId"=actor;
  stamp:=clock_timestamp();
  IF stops IS NULL OR stops<=stamp THEN RETURN '{"code":"FORBIDDEN"}'; END IF;
  IF preparing THEN
    p_confirmation:=gen_random_uuid();
    stops:=least(stops,stamp+interval '15 minutes');
    INSERT INTO torchling_governance.org_transfer_events VALUES(p_confirmation,'asked',p_org,a.id,actor,tenant,
      digest,a.leader,p_next,a.revision,w.revision,stops,stamp);
    RETURN jsonb_build_object('confirmationId',p_confirmation,'teamId',a.id,'previousLeaderId',a.leader,
      'nextLeaderId',p_next,'revision',a.revision,'grantRevision',w.revision,'expiresAt',stops);
  END IF;
  IF q.expires_at<=stamp OR EXISTS(SELECT FROM torchling_governance.org_transfer_events
    WHERE confirmation_id=p_confirmation AND action='decided') THEN RETURN '{"code":"CONFLICT"}'; END IF;

  UPDATE torchling_governance.ai_organizations SET leader=p_next,revision=revision+1
    WHERE org=p_org AND id=a.id AND owner_id=actor AND leader=a.leader AND revision=p_revision;
  IF NOT FOUND THEN RAISE EXCEPTION 'Concurrent team change' USING ERRCODE='40001'; END IF;
  UPDATE torchling_governance.workflow_coordinators SET bot=p_next,revision=revision+1,changed_at=stamp
    WHERE org=p_org AND owner_id=actor AND space_id=a.space_id AND active AND bot=a.leader AND revision=p_grant;
  IF NOT FOUND THEN RAISE EXCEPTION 'Concurrent coordinator change' USING ERRCODE='40001'; END IF;
  INSERT INTO torchling_governance.org_transfer_events VALUES(p_confirmation,'decided',p_org,a.id,actor,tenant,
    digest,a.leader,p_next,p_revision,p_grant,q.expires_at,stamp);
  RETURN jsonb_build_object('teamId',a.id,'leaderId',p_next,'revision',p_revision+1,
    'grantRevision',p_grant+1,'effectiveAt',stamp);
END $$;

-- Used inside the same interactive Prisma transaction as the RLS-protected
-- message read. No permission to read the thread follows from the tree view.
CREATE OR REPLACE FUNCTION torchling_governance.org_entry(
  p_org text,p_session text,p_team uuid,p_revision integer,p_grant integer)
RETURNS TABLE(leader text,since_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
DECLARE
  actor text:=nullif(current_setting('app.user_id',true),'');
  tenant text:=nullif(current_setting('app.space_id',true),'');
  a torchling_governance.ai_organizations;
BEGIN
  IF coalesce(torchling_governance.org_role(p_org,p_session),'') NOT IN ('owner','admin') THEN RETURN; END IF;
  SELECT t.* INTO a FROM torchling_governance.ai_organizations t
    WHERE t.org=p_org AND t.id=p_team AND t.owner_id=actor AND t.space_id=tenant
      AND t.revision=p_revision FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY SELECT w.bot,w.changed_at FROM torchling_governance.workflow_coordinators w
    JOIN torchling_governance.ai_org_members mm ON mm.ai_org=a.id AND mm.bot=w.bot
    JOIN public.bots b ON b.id=mm.bot AND b."spaceId"=tenant AND b."userId"=actor AND b."archivedAt" IS NULL
    WHERE w.org=p_org AND w.owner_id=actor AND w.space_id=tenant AND w.active
      AND w.bot=a.leader AND w.revision=p_grant
      AND EXISTS (SELECT FROM torchling_governance.org_bots(p_org,actor) x WHERE x.team_id=a.id AND x.bot=w.bot)
    FOR SHARE OF w,mm,b;
END $$;

REVOKE ALL ON FUNCTION torchling_governance.org_role(text,text),torchling_governance.org_bots(text,text),
  torchling_governance.org_view(text,text,boolean),torchling_governance.org_transfer(text,text,uuid,text,integer,integer,uuid),
  torchling_governance.org_entry(text,text,uuid,integer,integer) FROM PUBLIC,rakazo_app;
GRANT EXECUTE ON FUNCTION torchling_governance.org_view(text,text,boolean),
  torchling_governance.org_transfer(text,text,uuid,text,integer,integer,uuid),
  torchling_governance.org_entry(text,text,uuid,integer,integer) TO rakazo_app;
COMMIT;
