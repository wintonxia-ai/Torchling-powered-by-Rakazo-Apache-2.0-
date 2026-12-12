CREATE OR REPLACE VIEW torchling_governance.workflow_engineering_roles AS
 SELECT h.org,h.uid,h.space AS home,c.bot,b.name AS bot_name,role.id AS role_key,rc.name AS role_name, v.tasks AS task_capabilities
 FROM torchling_governance.personal_workspaces h
 JOIN torchling_governance.public_bot_catalog c ON c.org=h.org
 JOIN public.bots b ON b.id=c.bot AND b."spaceId"=c.space
 CROSS JOIN LATERAL torchling_governance.skill_center_bot_roles(h.org,h.uid,c.space,c.bot) role
 JOIN LATERAL torchling_governance.skill_center_role_catalog(h.org) rc ON rc.id=role.id
 JOIN torchling_governance.position_versions v ON role.id='position/'||v.id::text AND v.tasks && ARRAY['gateway:fix-readme-bom','gateway:add-boundary-test']::text[]
 WHERE role.id LIKE 'position/%' AND torchling_governance.bot_access_workspace(h.org,h.uid,c.bot,c.space) IS NOT NULL;

CREATE TABLE IF NOT EXISTS torchling_governance.workflow_engineering_jobs (
 instance uuid NOT NULL,node uuid NOT NULL,attempt integer NOT NULL CHECK(attempt>0),
 request_id uuid NOT NULL UNIQUE REFERENCES torchling_governance.engineering_requests(request_id),
 role_key text NOT NULL,
 PRIMARY KEY(instance,node,attempt),
 FOREIGN KEY(instance,node) REFERENCES torchling_governance.workflow_node_runs(instance,node)
);

-- Team membership supplies a workflow candidate only. No Gateway authorization is implied.
CREATE OR REPLACE VIEW torchling_governance.workflow_node_engineering_roles AS
 SELECT * FROM torchling_governance.workflow_engineering_roles
 UNION ALL
 SELECT a.org,a.owner_id,a.space_id,b.id,b.name,'private/ROLE-015'::text,'OpenHands 执行控制员'::text,
   ARRAY['gateway:add-boundary-test']::text[]
 FROM torchling_governance.ai_organizations a
 JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id AND m.template_id='BOT-C01'
 JOIN public.member mem ON mem."organizationId"=a.org AND mem."userId"=a.owner_id AND mem.role IN ('owner','admin','member')
 JOIN public."user" u ON u.id=a.owner_id AND u."deactivatedAt" IS NULL
 JOIN public.spaces s ON s.id=a.space_id AND s."organizationId"=a.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 JOIN public.bots b ON b.id=m.bot AND b."userId"=a.owner_id AND b."spaceId"=a.space_id AND b."archivedAt" IS NULL
 JOIN public.computers pc ON pc.id=b."computerId" AND pc."spaceId"=s.id
 JOIN torchling_governance.current_private_coordinators g ON g.org=a.org AND g.owner_id=a.owner_id AND g.space_id=a.space_id AND g.bot=a.leader
 JOIN LATERAL torchling_governance.skill_center_bot_roles(a.org,a.owner_id,a.space_id,b.id) role ON role.id='private/ROLE-015'
 WHERE a.kind='coding' AND b.id<>a.leader AND torchling_governance.bot_access_workspace(a.org,a.owner_id,b.id,a.space_id) IS NOT NULL;

CREATE OR REPLACE VIEW torchling_governance.current_workflow_engineering_jobs AS
 SELECT j.request_id,j.instance,j.node,j.attempt,i.state AS workflow_state
 FROM torchling_governance.workflow_engineering_jobs j
 JOIN torchling_governance.workflow_instances i ON i.id=j.instance
 JOIN torchling_governance.workflow_node_runs n ON n.instance=j.instance AND n.node=j.node AND n.attempt=j.attempt
 JOIN torchling_governance.engineering_requests q ON q.request_id=j.request_id AND q.org=i.org AND q.uid=i.owner_id
 JOIN torchling_governance.current_private_coordinators g ON g.org=i.org AND g.owner_id=i.owner_id
   AND g.space_id=i.space_id AND g.bot=i.coordinator AND g.revision=i.grant_revision
 JOIN torchling_governance.workflow_node_engineering_roles r ON r.org=i.org AND r.uid=i.owner_id AND r.home=i.space_id
   AND r.role_key=j.role_key AND r.bot=q.bot
   AND (CASE WHEN q.work_order IS NULL THEN 'gateway:fix-readme-bom' ELSE 'gateway:add-boundary-test' END)=ANY(r.task_capabilities)
 WHERE i.state IN ('running','paused') AND n.state='running' AND n.expires_at>now();
