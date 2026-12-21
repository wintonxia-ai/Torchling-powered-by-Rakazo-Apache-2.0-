BEGIN;
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
-- Only project the public service status. Do not expose roster rows or principal IDs.
-- Legacy catalog bots without an appointment keep their existing audience checks.
CREATE OR REPLACE VIEW torchling_governance.public_chat_state WITH (security_barrier=true) AS
 SELECT c.org,c.bot,c.space,
   CASE WHEN r.position_id IS NULL AND r.principal_id IS NOT NULL THEN 'retired'
        WHEN p.status IN ('suspended','revoked') THEN 'suspended' END AS reason
 FROM torchling_governance.public_bot_catalog c
 LEFT JOIN torchling_governance.rakazo_organization_binding d ON d.platform_organization_id=c.org
 LEFT JOIN torchling_governance.principals p ON p.organization_id=d.organization_id
   AND p.platform='rakazo' AND p.kind='public_ai' AND p.bot_id=c.bot
 LEFT JOIN torchling_governance.public_roster r ON r.principal_id=p.principal_id;
REVOKE ALL ON torchling_governance.public_chat_state FROM PUBLIC,rakazo_app;
GRANT SELECT ON torchling_governance.public_chat_state TO rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.post_candidate(o text,who text,target text,request_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT EXISTS(SELECT FROM personal_workspaces h JOIN public.bots b ON b."spaceId"=h.space AND b."userId"=h.uid
 JOIN public.spaces s ON s.id=h.space AND s."organizationId"=o AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 WHERE h.org=o AND h.uid=who AND h.main_bot IS DISTINCT FROM target AND b.id=target AND b."parentBotId" IS NULL
 AND b."archivedAt" IS NULL AND NOT EXISTS(SELECT FROM private_position_records r WHERE r.bot=target AND r.active)
 AND NOT EXISTS(SELECT FROM private_bot_positions r WHERE r.bot=target AND cardinality(r.roles)>0)
 AND NOT EXISTS(SELECT FROM principals p WHERE p.bot_id=target AND (p.kind<>'private_ai' OR p.status<>'active'))
 AND NOT EXISTS(SELECT FROM ai_org_members m WHERE m.bot=target)
 AND NOT EXISTS(SELECT FROM public_bot_catalog c WHERE c.bot=target)
 AND NOT EXISTS(SELECT FROM workspace_requests w WHERE w.org=o AND w.kind='bot' AND w.source=target
   AND w.state IN ('pending','approved') AND w.id IS DISTINCT FROM request_id))
$$;
REVOKE ALL ON FUNCTION post_candidate(text,text,text,uuid) FROM PUBLIC,rakazo_app;
-- Only the authenticated files(...,'overview',...) entry point can call this projection.
-- Native membership, drive permissions and assignment authority are independent facts.
CREATE OR REPLACE FUNCTION torchling_governance.workspace_overview(o text,who text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 WITH visible AS MATERIALIZED (
  SELECT v.id,v.kind,CASE v.kind WHEN 'shared' THEN 1 WHEN 'project' THEN 2 WHEN 'private' THEN 3 ELSE 4 END AS ordering,
    CASE v.kind WHEN 'shared' THEN co.name WHEN 'private' THEN u.name
    WHEN 'ai-organization' THEN coalesce(a.name,s.name) ELSE s.name END AS name
  FROM visible_workspaces(o,who) v
  JOIN public.spaces s ON s.id=v.id AND s."organizationId"=o AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
  JOIN public.organization co ON co.id=o JOIN public."user" u ON u.id=who
  LEFT JOIN ai_organizations a ON a.org=o AND a.space_id=s.id
  WHERE v.kind IN ('shared','project','private','ai-organization')
 ), humans AS MATERIALIZED (
  SELECT v.id AS space,m."userId" AS id,u.name,coalesce(d.name,'未设置') AS department,
   coalesce(nullif(btrim(md.title),''),'未设置') AS title,
   CASE WHEN v.kind='project' AND EXISTS(SELECT FROM project_admin_grant g
    WHERE g.org_id=o AND g.project_id=v.id AND g.user_id=u.id AND g.revoked_at IS NULL
    AND project_group_period_valid(o,g.project_id,g.user_id,g.granted_at)) THEN '项目负责人'
   WHEN m.role IN ('owner','admin') THEN '管理员' ELSE '同事' END AS identity,
   CASE WHEN v.kind='private' THEN '管理'
   WHEN v.kind='shared' THEN coalesce((
    SELECT string_agg(r.name||' · '||CASE r.permission WHEN 'manage' THEN '管理' ELSE '访问' END,'、' ORDER BY r.name,r.id)
    FROM file_rights(o,u.id,NULL) r JOIN file_rights(o,who,NULL) mine USING(id) WHERE r.kind='company'),'无共同共享盘权限')
   ELSE coalesce((SELECT CASE r.permission WHEN 'manage' THEN '管理' ELSE '访问' END
    FROM file_rights(o,u.id,NULL) r WHERE r.native=v.id),'未授权') END AS permission
  FROM visible v JOIN public.space_members sm ON sm."spaceId"=v.id AND sm."organizationId"=o AND sm.role IN ('owner','member')
  JOIN public.member m ON m."userId"=sm."userId" AND m."organizationId"=o AND m.role IN ('owner','admin','member')
  JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
  LEFT JOIN org_member_departments md ON md.org=o AND md.member_kind='human' AND md.member_id=u.id
  LEFT JOIN org_departments d ON d.org=o AND d.id=md.department_id AND d.deleted_at IS NULL
  WHERE v.kind<>'private' OR u.id=who
 ), bots AS MATERIALIZED (
  SELECT v.id AS space,b.id,b.name,
    (v.kind='private' AND post_candidate(o,who,b.id,NULL)) AS eligible,
    CASE v.kind WHEN 'private' THEN '私人' WHEN 'shared' THEN '公共' WHEN 'project' THEN '项目' ELSE 'AI 组织' END AS category,
    coalesce(nullif(btrim(b.description),''),'暂无职责简介') AS duties,
    CASE WHEN cs.reason='retired' THEN '已卸任' WHEN p.status='suspended' THEN '已暂停' WHEN p.status='revoked' THEN '已撤销'
      WHEN p.status='pending' THEN '待核验' WHEN v.kind='private' AND h.main_bot=b.id THEN '主 Bot'
      WHEN v.kind='private' AND EXISTS(SELECT FROM workspace_requests w WHERE w.org=o AND w.source=b.id AND w.kind='bot' AND w.state='pending') THEN '待审批'
      WHEN v.kind='private' THEN '可用' ELSE '在岗' END AS status
  FROM visible v JOIN public.bots b ON (
    (v.kind<>'shared' AND b."spaceId"=v.id) OR
    (v.kind='shared' AND EXISTS(SELECT FROM public_bot_catalog c WHERE c.org=o AND c.catalog=v.id AND c.bot=b.id AND c.space=b."spaceId")))
  JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=o AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
  LEFT JOIN public_chat_state cs ON v.kind='shared' AND cs.org=o AND cs.bot=b.id AND cs.space=b."spaceId"
  LEFT JOIN principals p ON p.bot_id=b.id AND p.platform='rakazo'
  LEFT JOIN personal_workspaces h ON h.org=o AND h.space=v.id AND h.uid=who
  LEFT JOIN representative_posts rp ON rp.bot=b.id
  WHERE (b."archivedAt" IS NULL OR (cs.reason='retired' AND rp.bot IS NOT NULL AND EXISTS(
    SELECT FROM bot_dm dm JOIN bot_dm_turn t ON t.conversation=dm.id
    WHERE dm.org=o AND dm.bot=b.id AND dm.member_id=who
      AND NOT torchling_governance.workbench_hidden('service',dm.id::text,t.seq::text))))
   AND (v.kind<>'private' OR b."userId"=who)
   AND (rp.recipients IS NULL OR who=ANY(rp.recipients) OR b."userId"=who)
 )
 SELECT jsonb_build_object('uid',who,'spaces',coalesce(jsonb_agg(jsonb_build_object(
  'id',v.id,'name',v.name,'kind',v.kind,
  'humans',coalesce((SELECT jsonb_agg(to_jsonb(h)-'space' ORDER BY h.name,h.id) FROM humans h WHERE h.space=v.id),'[]'),
  'bots',coalesce((SELECT jsonb_agg(to_jsonb(b)-'space' ORDER BY b.name,b.id) FROM bots b WHERE b.space=v.id),'[]'))
  ORDER BY v.ordering,v.name,v.id),'[]')) FROM visible v
$$;
REVOKE ALL ON FUNCTION workspace_overview(text,text) FROM PUBLIC,rakazo_app;
COMMIT;
