-- Apply after torchling-work.sql. Preserve leader-first order and group restrictions.
BEGIN;
CREATE OR REPLACE FUNCTION torchling_governance.work_bot_choices(p_org text,p_space text,p_group text)
RETURNS TABLE(id text,name text,authority text,ai_org_id uuid,leader_revision int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  caller text := nullif(current_setting('app.user_id',true),'');
  scope_kind text;
BEGIN
  IF caller IS NULL OR NOT EXISTS (SELECT 1 FROM torchling_governance.work_people(p_org,p_space,caller)) THEN RETURN; END IF;
  SELECT v.kind INTO scope_kind FROM torchling_governance.visible_workspaces(p_org,caller) v WHERE v.id=p_space;
  IF p_group IS NOT NULL THEN
    PERFORM 1 FROM public.chat_groups g JOIN public.chat_group_members gm ON gm."groupId"=g.id
      WHERE g.id=p_group AND g."spaceId"=p_space AND g."userId"=caller AND g."archivedAt" IS NULL
      FOR SHARE OF g,gm;
    IF NOT FOUND THEN RETURN; END IF;
  END IF;
  IF scope_kind IN ('project','shared') THEN
    PERFORM 1 FROM public.space_members sm
      JOIN torchling_governance.company_workspaces c ON c.shared=sm."spaceId" AND c.org=sm."organizationId"
      WHERE c.org=p_org AND sm."userId"=caller FOR SHARE OF sm;
    PERFORM 1 FROM torchling_governance.public_bot_resource_spaces r
      WHERE r.org=p_org AND (p_group IS NULL OR EXISTS (
        SELECT 1 FROM public.chat_group_members gm WHERE gm."groupId"=p_group AND gm."botId"=r.bot))
      ORDER BY r.bot FOR SHARE OF r;
    PERFORM 1 FROM torchling_governance.public_bot_resource_spaces r
      JOIN torchling_governance.representative_posts rp ON rp.bot=r.bot
      JOIN torchling_governance.workspace_requests w ON w.id=rp.request AND w.org=r.org
      WHERE r.org=p_org AND (p_group IS NULL OR EXISTS (
        SELECT 1 FROM public.chat_group_members gm WHERE gm."groupId"=p_group AND gm."botId"=r.bot))
      ORDER BY r.bot FOR SHARE OF rp,w;
  END IF;
  RETURN QUERY
    SELECT b.id,b.name,CASE WHEN r.bot IS NOT NULL THEN 'catalog' ELSE scope_kind END,a.id,a.revision
    FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=p_org
    JOIN torchling_governance.company_workspaces c ON c.org=p_org
    JOIN public.spaces catalog ON catalog.id=c.shared AND catalog."organizationId"=p_org
    LEFT JOIN public.chat_group_members gm ON gm."groupId"=p_group AND gm."botId"=b.id
    LEFT JOIN torchling_governance.personal_workspaces h ON h.org=p_org AND h.uid=caller AND h.space=p_space
    LEFT JOIN torchling_governance.ai_organizations a ON a.org=p_org AND a.owner_id=caller AND a.space_id=p_space
    LEFT JOIN torchling_governance.public_bot_resource_spaces r ON r.org=p_org AND r.space=s.id AND r.bot=b.id
    WHERE b."archivedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
      AND (p_group IS NULL OR gm.id IS NOT NULL)
      AND ((b."spaceId"=p_space AND r.bot IS NULL AND
        ((scope_kind='private' AND h.uid=caller AND b."userId"=caller) OR
         (scope_kind='project') OR
         (scope_kind='ai-organization' AND (a.leader=b.id OR (p_group IS NULL AND EXISTS (
           SELECT FROM torchling_governance.ai_org_members am WHERE am.ai_org=a.id AND am.bot=b.id))) AND b."userId"=caller))
        AND torchling_governance.bot_access_workspace(p_org,caller,b.id,s.id)=p_space)
       OR (scope_kind IN ('project','shared') AND r.bot IS NOT NULL
         AND catalog."pausedAt" IS NULL AND catalog."deletingAt" IS NULL
         AND EXISTS (SELECT 1 FROM torchling_governance.public_bot_catalog pub
           WHERE pub.org=p_org AND pub.catalog=c.shared AND pub.bot=b.id AND pub.space=s.id)
         AND NOT EXISTS (SELECT 1 FROM torchling_governance.representative_posts rp
           WHERE rp.bot=b.id AND NOT EXISTS (
             SELECT 1 FROM torchling_governance.workspace_requests w WHERE w.id=rp.request
               AND w.org=p_org AND w.result_id=b.id AND w.kind='bot' AND w.state='approved'))
         AND torchling_governance.bot_access_workspace(p_org,caller,b.id,s.id)=c.shared))
    ORDER BY gm."createdAt", (p_group IS NULL AND (b.id=h.main_bot OR b.id=a.leader)) DESC NULLS LAST,
             CASE WHEN p_group IS NULL THEN b.name END,b.id FOR SHARE OF b,s,catalog;
END;
$$;
REVOKE ALL ON FUNCTION torchling_governance.work_bot_choices(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.work_bot_choices(text,text,text) TO rakazo_app;
COMMIT;
