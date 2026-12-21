BEGIN;
SET LOCAL lock_timeout='3s';

-- The app's tenant policy on bots only exposes one space. Resolve both ends
-- inside this narrow projection. Never project a linked bot's private tools.
CREATE OR REPLACE FUNCTION torchling_governance.org_member_directory(sid text, team uuid)
RETURNS TABLE(id text, name text, template text, applications text[], "membershipKind" text,
 "isLead" boolean, "isPersonalMain" boolean, "hasActivePublicOrProjectPost" boolean, "canRemoveOrArchive" boolean)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH scope AS MATERIALIZED (
   SELECT a.*, (torchling_governance.team_members(sid,a.id,'capability','{}'::jsonb)
      ->'canManageMembers') IS NOT DISTINCT FROM 'true'::jsonb AS manages
   FROM torchling_governance.gov_employee(sid) e
   JOIN torchling_governance.ai_organizations a ON a.org=e.org_id AND a.owner_id=e.user_id AND a.space_id=e.scope_id
   WHERE a.id=team AND session_user='rakazo_app'
 ), members AS (
   SELECT b.id,b.name,m.template_id,
     CASE WHEN m.link_space_id IS NULL THEN ARRAY(
       SELECT server.name FROM public.bot_mcp_servers link
       JOIN public.mcp_servers server ON server.id=link."serverId" AND server.enabled
       WHERE link."botId"=b.id AND link."spaceId"=b."spaceId" AND link."userId"=b."userId"
       ORDER BY server.name) ELSE ARRAY[]::text[] END AS tools,
     CASE WHEN m.link_space_id IS NULL THEN 'native' ELSE 'external_link' END AS kind,
     b.id=a.leader AS lead, (h.main_bot=b.id) IS TRUE AS main,
     (EXISTS(SELECT FROM torchling_governance.representative_posts p WHERE p.bot=b.id)
       OR EXISTS(SELECT FROM torchling_governance.public_bot_catalog c WHERE c.bot=b.id)
       OR EXISTS(SELECT FROM torchling_governance.principals f WHERE f.platform='rakazo' AND f.bot_id=b.id
         AND f.kind='public_ai' AND f.status='active')) AS posted, a.manages
   FROM scope a JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id
   JOIN public.bots b ON b.id=m.bot AND b."spaceId"=coalesce(m.link_space_id,a.space_id) AND b."userId"=a.owner_id
   JOIN torchling_governance.visible_workspaces(a.org,a.owner_id) w ON w.id=a.space_id AND w.kind='ai-organization'
   LEFT JOIN torchling_governance.personal_workspaces h ON h.org=a.org AND h.uid=a.owner_id AND h.space=b."spaceId"
   WHERE b."archivedAt" IS NULL AND (m.link_space_id IS NULL OR (h.space=m.link_space_id AND EXISTS(
     SELECT FROM torchling_governance.visible_workspaces(a.org,a.owner_id) v WHERE v.id=h.space AND v.kind='private')))
 )
 SELECT id,name,template_id,tools,kind,lead,main,posted,manages AND NOT (lead OR main OR posted)
 FROM members ORDER BY lead DESC,name,id
$$;
REVOKE ALL ON FUNCTION torchling_governance.org_member_directory(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.org_member_directory(text,uuid) TO rakazo_app;

-- Archive/restore evidence is written by the same transaction as the status
-- change. Member decisions and appointment evidence remain their own ledgers.
CREATE TABLE IF NOT EXISTS torchling_governance.bot_lifecycle_events(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org text NOT NULL, space_id text NOT NULL,
 bot text NOT NULL, actor text NOT NULL, archived boolean NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE torchling_governance.bot_lifecycle_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.bot_lifecycle_events FROM PUBLIC,rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.record_bot_lifecycle()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE company text;
BEGIN
 SELECT w.org INTO company FROM public.spaces s JOIN torchling_governance.company_workspaces w
 ON w.org=s."organizationId" WHERE s.id=OLD."spaceId";
 IF NOT FOUND THEN RETURN NEW; END IF;
 -- A link and a private archive can race. team_members holds the same bot
 -- row lock on link; recheck after acquiring it, before committing any effects.
 IF NEW."archivedAt" IS NOT NULL AND (
    EXISTS(SELECT FROM torchling_governance.ai_org_members m WHERE m.bot=OLD.id AND m.link_space_id IS NOT NULL)
    OR EXISTS(SELECT FROM torchling_governance.ai_organizations a WHERE a.leader=OLD.id AND a.archived_at IS NULL)
    OR EXISTS(SELECT FROM torchling_governance.principals f WHERE f.platform='rakazo' AND f.bot_id=OLD.id
       AND f.kind='public_ai' AND f.status='active')
 ) THEN RAISE EXCEPTION 'Bot still assigned' USING ERRCODE='42501'; END IF;
 INSERT INTO torchling_governance.bot_lifecycle_events(org,space_id,bot,actor,archived)
 VALUES(company,OLD."spaceId",OLD.id,coalesce(nullif(current_setting('app.user_id',true),''),session_user),NEW."archivedAt" IS NOT NULL);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.record_bot_lifecycle() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER record_bot_lifecycle AFTER UPDATE OF "archivedAt" ON public.bots
 FOR EACH ROW WHEN ((OLD."archivedAt" IS NULL)<>(NEW."archivedAt" IS NULL))
 EXECUTE FUNCTION torchling_governance.record_bot_lifecycle();

-- A suspended Bot is absent from the live service directory. Only return its
-- name and retirement receipt to authorized managers. Revalidate the current
-- roster under lock when archiving, never trust a UI flag or a past approval.
CREATE OR REPLACE FUNCTION torchling_governance.org_retired_services(company text,sid text,target text,retirement uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='3s' AS $$
DECLARE actor record; item record; result jsonb:='[]';
BEGIN
 SELECT * INTO actor FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR session_user<>'rakazo_app' OR actor.org_id IS DISTINCT FROM company OR actor.admin IS NOT TRUE
    OR (target IS NULL)<>(retirement IS NULL) THEN
   RETURN CASE WHEN target IS NULL THEN result ELSE 'false'::jsonb END;
 END IF;
 FOR item IN
   SELECT b.id,b.name,b."spaceId" AS resource,b."userId" AS owner_uid,v.id AS scope,v.kind,r.id AS receipt,p.principal_id
   FROM torchling_governance.rakazo_organization_binding d
   JOIN torchling_governance.principals p ON p.organization_id=d.organization_id AND p.kind='public_ai'
     AND p.platform='rakazo' AND p.status='suspended'
   JOIN torchling_governance.public_roster l ON l.principal_id=p.principal_id AND l.position_id IS NULL
   JOIN torchling_governance.appointments r ON r.id=l.request_id AND r.target=p.principal_id
     AND r.operation='retire' AND r.state='applied' AND r.base_version=l.version-1
   JOIN torchling_governance.visible_workspaces(company,actor.user_id) v ON v.id=r.space_id AND v.manager
   JOIN public.bots b ON b.id=p.bot_id AND b."archivedAt" IS NULL AND b."parentBotId" IS NULL
   JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=company AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
   WHERE d.platform_organization_id=company
    AND ($3 IS NULL OR (b.id=$3 AND r.id=retirement AND actor.scope_id=v.id))
    AND ((v.kind='project' AND v.id=b."spaceId") OR (v.kind='shared' AND EXISTS(
      SELECT FROM torchling_governance.public_bot_catalog c
      JOIN torchling_governance.public_bot_resource_spaces q ON q.bot=c.bot AND q.org=c.org AND q.space=c.space
      JOIN torchling_governance.representative_posts post ON post.bot=c.bot
      JOIN torchling_governance.workspace_requests w ON w.id=post.request AND w.state='approved'
       AND w.org=c.org AND w.result_id=c.bot AND w.kind='bot'
      WHERE c.bot=b.id AND c.org=company AND c.space=b."spaceId" AND c.catalog=v.id
       AND (post.recipients IS NULL OR actor.user_id=ANY(post.recipients) OR w.applicant=actor.user_id))))
    AND NOT EXISTS(SELECT FROM torchling_governance.ai_org_members m WHERE m.bot=b.id)
    AND NOT EXISTS(SELECT FROM torchling_governance.personal_workspaces h WHERE h.space=b."spaceId")
    AND NOT EXISTS(SELECT FROM torchling_governance.ai_organizations a WHERE a.space_id=b."spaceId")
   ORDER BY b.id FOR SHARE OF p,l,r,b,s
 LOOP
   IF target IS NULL THEN
     result:=result||jsonb_build_array(jsonb_build_object('id',item.id,'name',item.name,'space',item.scope,
       'retirement',item.receipt,'kind',CASE WHEN item.kind='project' THEN 'project' ELSE 'public' END));
   ELSE
     PERFORM FROM public.bots b WHERE b.id=item.id AND b."archivedAt" IS NULL FOR UPDATE;
     IF NOT FOUND OR EXISTS(SELECT FROM torchling_governance.appointments a WHERE a.target=item.principal_id
        AND a.state IN ('requested','reviewed','approved') AND a.valid_until>extract(epoch FROM clock_timestamp()))
       OR EXISTS(SELECT FROM public.runs r WHERE r."botId"=item.id AND r.status IN ('queued','running','leased','waiting_input','waiting_takeover'))
       OR EXISTS(SELECT FROM public.tasks t WHERE t."botId"=item.id AND t.status NOT IN ('completed','failed','cancelled'))
     THEN RETURN '"CONFLICT"'::jsonb; END IF;
     UPDATE public.routines SET active=false,"nextRunAt"=NULL WHERE "botId"=item.id AND active;
     -- The existing helper also resolves the managed computer lease notification trigger.
     PERFORM torchling_governance.archive_member_bot(item.id,item.owner_uid,item.resource);
     RETURN 'true'::jsonb;
   END IF;
 END LOOP;
 RETURN CASE WHEN target IS NULL THEN result ELSE 'false'::jsonb END;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.org_retired_services(text,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.org_retired_services(text,text,text,uuid) TO rakazo_app;
COMMIT;
