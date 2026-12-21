-- Wave 2C / Lane D: human organization departments, member placement and
-- structure writes. Install after yansheng/governance/torchling-org.sql.
-- Idempotent: safe to run again on an existing database. All table access is
-- through the SECURITY DEFINER functions below; rakazo_app receives EXECUTE
-- only and no direct table privileges.
BEGIN;
SET LOCAL lock_timeout='2s';
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rakazo_app' AND NOT rolsuper AND NOT rolbypassrls)
     OR pg_has_role('rakazo_app',current_user,'MEMBER')
     OR to_regprocedure('torchling_governance.org_role(text,text)') IS NULL
     OR to_regprocedure('torchling_governance.org_view(text,text,boolean)') IS NULL
     OR to_regprocedure('torchling_governance.org_bots(text,text)') IS NULL
     OR to_regprocedure('torchling_governance.reject_event_change()') IS NULL THEN
    RAISE EXCEPTION 'Require torchling-org.sql and the isolated non-bypass tenant role';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS torchling_governance.org_departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org text NOT NULL,
  parent_id uuid REFERENCES torchling_governance.org_departments(id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  composition text NOT NULL CHECK (composition IN ('human','mixed','ai')),
  sort_order integer NOT NULL DEFAULT 0,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX IF NOT EXISTS org_departments_sibling_name_uq
  ON torchling_governance.org_departments
  (org, coalesce(parent_id,'00000000-0000-0000-0000-000000000000'::uuid), lower(name))
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS org_departments_parent_idx
  ON torchling_governance.org_departments (org, parent_id)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS torchling_governance.org_member_departments (
  org text NOT NULL,
  member_kind text NOT NULL CHECK (member_kind IN ('human','bot')),
  member_id text NOT NULL,
  department_id uuid NOT NULL REFERENCES torchling_governance.org_departments(id),
  title text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org, member_kind, member_id, department_id)
);
-- Upgrade single-placement installations without deleting existing relationships.
DO $upgrade$
BEGIN
  IF EXISTS (SELECT FROM pg_constraint WHERE conrelid='torchling_governance.org_member_departments'::regclass
    AND contype='p' AND cardinality(conkey)=3) THEN
    ALTER TABLE torchling_governance.org_member_departments DROP CONSTRAINT org_member_departments_pkey,
      ADD PRIMARY KEY (org,member_kind,member_id,department_id);
  END IF;
END $upgrade$;
CREATE INDEX IF NOT EXISTS org_member_departments_dept_idx
  ON torchling_governance.org_member_departments (org, department_id);

CREATE TABLE IF NOT EXISTS torchling_governance.org_structure_state (
  org text PRIMARY KEY,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0)
);

CREATE TABLE IF NOT EXISTS torchling_governance.org_structure_events (
  org text NOT NULL,
  request_id uuid NOT NULL,
  action text NOT NULL,
  node_id text NOT NULL,
  payload_digest bytea NOT NULL CHECK (octet_length(payload_digest) = 32),
  revision integer NOT NULL CHECK (revision > 0),
  actor_id text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org, request_id)
);
CREATE INDEX IF NOT EXISTS org_structure_events_org_time
  ON torchling_governance.org_structure_events (org, recorded_at, request_id);
CREATE OR REPLACE TRIGGER immutable_org_structure_event BEFORE UPDATE OR DELETE OR TRUNCATE
  ON torchling_governance.org_structure_events FOR EACH STATEMENT
  EXECUTE FUNCTION torchling_governance.reject_event_change();

ALTER TABLE torchling_governance.org_departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.org_member_departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.org_structure_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.org_structure_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.org_departments,
  torchling_governance.org_member_departments,
  torchling_governance.org_structure_state,
  torchling_governance.org_structure_events FROM PUBLIC,rakazo_app;

-- Readonly/design projection with department nodes and the structure revision.
-- Department parents resolve to the enterprise root when parent_id is NULL.
CREATE OR REPLACE FUNCTION torchling_governance.org_view(p_org text,p_session text,p_design boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
DECLARE
  actor text:=nullif(current_setting('app.user_id',true),'');
  title text:=torchling_governance.org_role(p_org,p_session);
  result jsonb;
  rev integer;
BEGIN
  IF title IS NULL OR p_design IS NULL OR (p_design AND title NOT IN ('admin','owner'))
    THEN RETURN '{"code":"FORBIDDEN"}'; END IF;
  SELECT s.revision INTO rev FROM torchling_governance.org_structure_state s WHERE s.org=p_org;
  rev:=coalesce(rev,1);
  WITH bots AS MATERIALIZED (SELECT * FROM torchling_governance.org_bots(p_org,actor)),
  teams AS MATERIALIZED (
    SELECT a.id,a.name,a.space_id,a.leader,a.revision,w.revision AS grant_revision
      FROM torchling_governance.ai_organizations a
      JOIN torchling_governance.current_private_coordinators w ON w.org=a.org AND w.owner_id=a.owner_id
        AND w.space_id=a.space_id AND w.bot=a.leader
      JOIN bots b ON b.team_id=a.id AND b.bot=a.leader
      WHERE a.org=p_org AND a.owner_id=actor
  ),
  depts AS MATERIALIZED (
    SELECT d.id,d.parent_id,d.name,d.composition
      FROM torchling_governance.org_departments d
      WHERE d.org=p_org AND d.deleted_at IS NULL
  ),
  nodes(id,parent,kind,label,composition,department_id,business_title) AS (
    SELECT 'enterprise/'||o.id,NULL::text,'enterprise',o.name,NULL::text,NULL::text,NULL::text
      FROM public.organization o WHERE o.id=p_org
    UNION ALL
    SELECT 'dept/'||d.id::text,
      CASE WHEN d.parent_id IS NULL THEN 'enterprise/'||p_org ELSE 'dept/'||d.parent_id::text END,
      'department',d.name,d.composition,NULL::text,NULL::text
      FROM depts d
    UNION ALL
    SELECT 'human/'||u.id,'enterprise/'||p_org,'human',u.name,NULL::text,
      CASE WHEN dd.id IS NOT NULL THEN 'dept/'||dd.id::text END,
      coalesce(md.title,'')
      FROM public.member m JOIN public."user" u ON u.id=m."userId"
      LEFT JOIN torchling_governance.org_member_departments md
        ON md.org=p_org AND md.member_kind='human' AND md.member_id=u.id
      LEFT JOIN depts dd ON dd.id=md.department_id
      WHERE m."organizationId"=p_org AND m.role IN ('owner','admin','member') AND u."deactivatedAt" IS NULL
    UNION ALL
    SELECT 'team/'||t.id::text,'human/'||actor,'aiOrg',t.name,NULL::text,NULL::text,NULL::text FROM teams t
    UNION ALL
    SELECT 'bot/'||b.bot,
      CASE WHEN b.team_id IS NOT NULL THEN 'team/'||b.team_id::text
        WHEN b.is_home THEN 'human/'||actor ELSE 'enterprise/'||p_org END,
      'bot',b.name,NULL::text,
      CASE WHEN dd.id IS NOT NULL THEN 'dept/'||dd.id::text END,
      coalesce(md.title,'')
      FROM bots b
      LEFT JOIN torchling_governance.org_member_departments md
        ON md.org=p_org AND md.member_kind='bot' AND md.member_id=b.bot
      LEFT JOIN depts dd ON dd.id=md.department_id
      WHERE b.team_id IS NULL OR EXISTS (SELECT FROM teams t WHERE t.id=b.team_id)
    UNION ALL
    SELECT DISTINCT 'position/'||jsonb_build_array(b.bot,rc.id)::text,'bot/'||b.bot,'position',rc.name,NULL::text,NULL::text,NULL::text
      FROM bots b JOIN LATERAL torchling_governance.skill_center_bot_roles(p_org,actor,b.space_id,b.bot) r ON true
      JOIN torchling_governance.skill_center_role_catalog(p_org) rc ON rc.id=r.id
      WHERE b.team_id IS NULL OR EXISTS (SELECT FROM teams t WHERE t.id=b.team_id)
  )
  SELECT jsonb_build_object('mode',CASE WHEN p_design THEN 'design' ELSE 'readonly' END,
    'revision',rev,
    'nodes',(SELECT jsonb_agg(jsonb_build_object('id',n.id,'parentId',n.parent,'kind',n.kind,
        'name',n.label,'composition',n.composition,'departmentId',n.department_id,
        'businessTitle',CASE WHEN n.kind IN ('human','bot') THEN coalesce(n.business_title,'') ELSE NULL END)
      ORDER BY n.parent NULLS FIRST,n.label,n.id) FROM nodes n))
    || CASE WHEN p_design THEN jsonb_build_object('teams',coalesce((SELECT jsonb_agg(jsonb_build_object(
        'teamId',t.id,'spaceId',t.space_id,'name',t.name,'leaderId',t.leader,'revision',t.revision,'grantRevision',t.grant_revision,
        'candidates',coalesce((SELECT jsonb_agg(jsonb_build_object('botId',b.bot,'name',b.name) ORDER BY b.name,b.bot)
          FROM bots b WHERE b.team_id=t.id AND b.bot<>t.leader),'[]'::jsonb))
      ORDER BY t.name,t.id) FROM teams t),'[]'::jsonb)) ELSE '{}'::jsonb END INTO result;
  RETURN result;
END $$;

-- Add a department node or place an existing member/Bot into a department.
-- A member never creates an identity: humans must be active public.member rows
-- in this organization and Bots must be visible through org_bots.
CREATE OR REPLACE FUNCTION torchling_governance.org_node_add(
  p_org text,p_session text,p_request_id uuid,p_parent_id text,p_name text,p_composition text,
  p_member_kind text,p_member_id text,p_role text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
DECLARE
  actor text:=nullif(current_setting('app.user_id',true),'');
  title text:=torchling_governance.org_role(p_org,p_session);
  state_rev integer;
  prev torchling_governance.org_structure_events;
  digest bytea;
  payload text;
  action_name text;
  new_id uuid;
  parent_uuid uuid;
  v_name text;
  v_role text;
  node_id text;
  found_row boolean;
BEGIN
  IF coalesce(title,'') NOT IN ('owner','admin') THEN RETURN '{"code":"FORBIDDEN"}'; END IF;
  IF p_request_id IS NULL OR p_parent_id IS NULL THEN
    RETURN '{"code":"INVALID_REQUEST","error":"缺少请求编号或上级节点"}';
  END IF;
  IF p_member_kind IS NOT NULL OR p_member_id IS NOT NULL THEN
    IF p_member_kind IS NULL OR p_member_id IS NULL OR p_member_kind NOT IN ('human','bot')
       OR btrim(p_member_id)='' OR p_name IS NOT NULL OR p_composition IS NOT NULL THEN
      RETURN '{"code":"INVALID_REQUEST","error":"成员调动参数无效"}';
    END IF;
    action_name:='add-member';
    v_role:=coalesce(btrim(p_role),'');
    IF length(v_role)>120 THEN RETURN '{"code":"INVALID_REQUEST","error":"岗位名称过长"}'; END IF;
    payload:=concat_ws('|','add-member',p_parent_id,p_member_kind,p_member_id,v_role);
  ELSE
    IF p_name IS NULL OR p_composition IS NULL OR p_composition NOT IN ('human','mixed','ai') THEN
      RETURN '{"code":"INVALID_REQUEST","error":"部门名称或构成无效"}';
    END IF;
    v_name:=btrim(p_name);
    IF length(v_name) NOT BETWEEN 1 AND 80 THEN
      RETURN '{"code":"INVALID_REQUEST","error":"部门名称长度需为 1 到 80 个字符"}';
    END IF;
    action_name:='add-department';
    payload:=concat_ws('|','add-department',p_parent_id,v_name,p_composition);
  END IF;
  digest:=sha256(convert_to(payload,'UTF8'));

  INSERT INTO torchling_governance.org_structure_state(org,revision) VALUES(p_org,1)
    ON CONFLICT (org) DO NOTHING;
  SELECT s.revision INTO state_rev FROM torchling_governance.org_structure_state s WHERE s.org=p_org FOR UPDATE;
  IF state_rev IS NULL THEN RETURN '{"code":"CONFLICT","error":"组织结构状态不可用"}'; END IF;

  SELECT * INTO prev FROM torchling_governance.org_structure_events e
    WHERE e.org=p_org AND e.request_id=p_request_id;
  IF FOUND THEN
    IF prev.payload_digest IS DISTINCT FROM digest THEN
      RETURN '{"code":"CONFLICT","error":"请求编号已用于其他变更"}';
    END IF;
    RETURN jsonb_build_object('nodeId',prev.node_id,'revision',prev.revision,'replayed',true);
  END IF;

  IF action_name='add-department' THEN
    IF p_parent_id='enterprise/'||p_org THEN
      parent_uuid:=NULL;
    ELSIF p_parent_id LIKE 'dept/%' THEN
      BEGIN
        parent_uuid:=substring(p_parent_id from 6)::uuid;
      EXCEPTION WHEN others THEN
        RETURN '{"code":"CONFLICT","error":"上级部门不可用"}';
      END;
      PERFORM 1 FROM torchling_governance.org_departments d
        WHERE d.id=parent_uuid AND d.org=p_org AND d.deleted_at IS NULL FOR SHARE;
      IF NOT FOUND THEN RETURN '{"code":"CONFLICT","error":"上级部门不可用"}'; END IF;
    ELSE
      RETURN '{"code":"CONFLICT","error":"上级部门不可用"}';
    END IF;
    IF EXISTS (SELECT 1 FROM torchling_governance.org_departments d
      WHERE d.org=p_org AND d.deleted_at IS NULL AND d.parent_id IS NOT DISTINCT FROM parent_uuid
        AND lower(d.name)=lower(v_name)) THEN
      RETURN '{"code":"CONFLICT","error":"同级已存在同名部门"}';
    END IF;
    INSERT INTO torchling_governance.org_departments(org,parent_id,name,composition)
      VALUES(p_org,parent_uuid,v_name,p_composition) RETURNING id INTO new_id;
    node_id:='dept/'||new_id::text;
  ELSE
    IF p_parent_id='enterprise/'||p_org THEN
      parent_uuid:=NULL;
    ELSIF p_parent_id LIKE 'dept/%' THEN
      BEGIN
        parent_uuid:=substring(p_parent_id from 6)::uuid;
      EXCEPTION WHEN others THEN
        RETURN '{"code":"CONFLICT","error":"目标部门不可用"}';
      END;
      PERFORM 1 FROM torchling_governance.org_departments d
        WHERE d.id=parent_uuid AND d.org=p_org AND d.deleted_at IS NULL FOR SHARE;
      IF NOT FOUND THEN RETURN '{"code":"CONFLICT","error":"目标部门不可用"}'; END IF;
    ELSE
      RETURN '{"code":"CONFLICT","error":"目标部门不可用"}';
    END IF;
    IF p_member_kind='human' THEN
      PERFORM 1 FROM public.member m JOIN public."user" u ON u.id=m."userId"
        WHERE m."organizationId"=p_org AND m."userId"=p_member_id
          AND m.role IN ('owner','admin','member') AND u."deactivatedAt" IS NULL FOR SHARE OF m,u;
      found_row:=FOUND;
    ELSE
      -- A visible private assistant or a team-only member cannot enter the enterprise tree.
      IF v_role<>'' OR EXISTS(SELECT FROM torchling_governance.org_departments d
        WHERE d.id=parent_uuid AND d.org=p_org AND d.composition='human') THEN
        RETURN '{"code":"INVALID_REQUEST","error":"请选择可编入 Bot 的部门，公共岗位需另行审批"}';
      END IF;
      SELECT EXISTS (SELECT 1 FROM torchling_governance.org_services(p_org,actor) b WHERE b.bot=p_member_id)
        INTO found_row;
    END IF;
    IF NOT found_row THEN
      RETURN '{"code":"INVALID_REQUEST","error":"成员不存在或不在本组织可见范围"}';
    END IF;
    IF parent_uuid IS NULL THEN
      IF EXISTS(SELECT FROM torchling_governance.org_member_departments md
        WHERE md.org=p_org AND md.member_kind=p_member_kind AND md.member_id=p_member_id)
      THEN RETURN '{"code":"CONFLICT","error":"已有部门归属，请勿通过添加操作清空部门"}'; END IF;
    ELSE
      INSERT INTO torchling_governance.org_member_departments
        (org,member_kind,member_id,department_id,title,updated_at)
        VALUES(p_org,p_member_kind,p_member_id,parent_uuid,v_role,clock_timestamp())
        ON CONFLICT (org,member_kind,member_id,department_id) DO UPDATE SET
          title=EXCLUDED.title,updated_at=clock_timestamp();
    END IF;
    node_id:=p_member_kind||'/'||p_member_id;
  END IF;

  state_rev:=state_rev+1;
  UPDATE torchling_governance.org_structure_state s SET revision=state_rev WHERE s.org=p_org;
  INSERT INTO torchling_governance.org_structure_events
    (org,request_id,action,node_id,payload_digest,revision,actor_id,recorded_at)
    VALUES(p_org,p_request_id,action_name,node_id,digest,state_rev,coalesce(actor,''),clock_timestamp());
  RETURN jsonb_build_object('nodeId',node_id,'revision',state_rev,'replayed',false);
END $$;

-- Rename/move/change composition of a department with optimistic concurrency
-- and a recursive subtree check that prevents parent cycles.
CREATE OR REPLACE FUNCTION torchling_governance.org_node_adjust(
  p_org text,p_session text,p_request_id uuid,p_node_id text,p_name text,p_parent_id text,
  p_composition text,p_expected_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
DECLARE
  actor text:=nullif(current_setting('app.user_id',true),'');
  title text:=torchling_governance.org_role(p_org,p_session);
  state_rev integer;
  prev torchling_governance.org_structure_events;
  digest bytea;
  payload text;
  dept_id uuid;
  current_parent uuid;
  current_name text;
  current_comp text;
  parent_uuid uuid;
  v_name text;
  v_comp text;
  descendant boolean;
BEGIN
  IF coalesce(title,'') NOT IN ('owner','admin') THEN RETURN '{"code":"FORBIDDEN"}'; END IF;
  IF p_request_id IS NULL OR p_node_id IS NULL OR p_expected_revision IS NULL THEN
    RETURN '{"code":"INVALID_REQUEST","error":"缺少部门编号或版本"}';
  END IF;
  payload:=concat_ws('|','adjust',p_node_id,coalesce(p_name,''),coalesce(p_parent_id,''),
    coalesce(p_composition,''),p_expected_revision::text);
  digest:=sha256(convert_to(payload,'UTF8'));

  INSERT INTO torchling_governance.org_structure_state(org,revision) VALUES(p_org,1)
    ON CONFLICT (org) DO NOTHING;
  SELECT s.revision INTO state_rev FROM torchling_governance.org_structure_state s WHERE s.org=p_org FOR UPDATE;
  IF state_rev IS NULL THEN RETURN '{"code":"CONFLICT","error":"组织结构状态不可用"}'; END IF;
  SELECT * INTO prev FROM torchling_governance.org_structure_events e
    WHERE e.org=p_org AND e.request_id=p_request_id;
  IF FOUND THEN
    IF prev.payload_digest IS DISTINCT FROM digest THEN
      RETURN '{"code":"CONFLICT","error":"请求编号已用于其他变更"}';
    END IF;
    RETURN jsonb_build_object('nodeId',prev.node_id,'revision',prev.revision,'replayed',true);
  END IF;
  IF state_rev IS DISTINCT FROM p_expected_revision THEN
    RETURN '{"code":"CONFLICT","error":"组织结构版本已变化，请刷新后重试"}';
  END IF;
  IF p_node_id NOT LIKE 'dept/%' THEN
    RETURN '{"code":"CONFLICT","error":"仅可调整部门节点"}';
  END IF;
  dept_id:=NULL;
  BEGIN
    dept_id:=substring(p_node_id from 6)::uuid;
  EXCEPTION WHEN others THEN
    dept_id:=NULL;
  END;
  IF dept_id IS NULL THEN RETURN '{"code":"CONFLICT","error":"部门不可用"}'; END IF;
  SELECT d.parent_id,d.name,d.composition INTO current_parent,current_name,current_comp
    FROM torchling_governance.org_departments d
    WHERE d.id=dept_id AND d.org=p_org AND d.deleted_at IS NULL FOR UPDATE;
  IF current_name IS NULL THEN RETURN '{"code":"CONFLICT","error":"部门不可用"}'; END IF;

  IF p_name IS NULL THEN
    v_name:=current_name;
  ELSE
    v_name:=btrim(p_name);
  END IF;
  IF length(v_name) NOT BETWEEN 1 AND 80 THEN
    RETURN '{"code":"INVALID_REQUEST","error":"部门名称长度需为 1 到 80 个字符"}';
  END IF;
  v_comp:=coalesce(p_composition,current_comp);
  IF v_comp NOT IN ('human','mixed','ai') THEN
    RETURN '{"code":"INVALID_REQUEST","error":"部门构成无效"}';
  END IF;

  IF p_parent_id IS NULL THEN
    parent_uuid:=current_parent;
  ELSIF p_parent_id='enterprise/'||p_org THEN
    parent_uuid:=NULL;
  ELSIF p_parent_id LIKE 'dept/%' THEN
    parent_uuid:=NULL;
    BEGIN
      parent_uuid:=substring(p_parent_id from 6)::uuid;
    EXCEPTION WHEN others THEN
      parent_uuid:=NULL;
      RETURN '{"code":"CONFLICT","error":"上级部门不可用"}';
    END;
  ELSE
    RETURN '{"code":"CONFLICT","error":"上级部门不可用"}';
  END IF;
  IF parent_uuid IS NOT NULL THEN
    IF parent_uuid=dept_id THEN RETURN '{"code":"CONFLICT","error":"不能把部门移动到自身之下"}'; END IF;
    PERFORM 1 FROM torchling_governance.org_departments d
      WHERE d.id=parent_uuid AND d.org=p_org AND d.deleted_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RETURN '{"code":"CONFLICT","error":"上级部门不可用"}'; END IF;
    WITH RECURSIVE subtree AS (
      SELECT d.id FROM torchling_governance.org_departments d
        WHERE d.id=dept_id AND d.org=p_org AND d.deleted_at IS NULL
      UNION
      SELECT c.id FROM torchling_governance.org_departments c
        JOIN subtree s ON c.parent_id=s.id
        WHERE c.org=p_org AND c.deleted_at IS NULL
    )
    SELECT EXISTS (SELECT 1 FROM subtree WHERE id=parent_uuid) INTO descendant;
    IF descendant THEN RETURN '{"code":"CONFLICT","error":"不能把部门移动到自身的子部门之下"}'; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM torchling_governance.org_departments d
    WHERE d.org=p_org AND d.deleted_at IS NULL AND d.id<>dept_id
      AND d.parent_id IS NOT DISTINCT FROM parent_uuid AND lower(d.name)=lower(v_name)) THEN
    RETURN '{"code":"CONFLICT","error":"同级已存在同名部门"}';
  END IF;

  UPDATE torchling_governance.org_departments d
    SET parent_id=parent_uuid,name=v_name,composition=v_comp,updated_at=clock_timestamp()
    WHERE d.id=dept_id AND d.org=p_org AND d.deleted_at IS NULL;
  state_rev:=state_rev+1;
  UPDATE torchling_governance.org_structure_state s SET revision=state_rev WHERE s.org=p_org;
  INSERT INTO torchling_governance.org_structure_events
    (org,request_id,action,node_id,payload_digest,revision,actor_id,recorded_at)
    VALUES(p_org,p_request_id,'adjust',p_node_id,digest,state_rev,coalesce(actor,''),clock_timestamp());
  RETURN jsonb_build_object('nodeId',p_node_id,'revision',state_rev,'replayed',false);
END $$;

-- Delete an empty department. The enterprise root is never deletable and a
-- department with children or members is refused with NODE_NOT_EMPTY.
CREATE OR REPLACE FUNCTION torchling_governance.org_node_delete(
  p_org text,p_session text,p_request_id uuid,p_node_id text,p_expected_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
DECLARE
  actor text:=nullif(current_setting('app.user_id',true),'');
  title text:=torchling_governance.org_role(p_org,p_session);
  state_rev integer;
  prev torchling_governance.org_structure_events;
  digest bytea;
  payload text;
  dept_id uuid;
  current_name text;
BEGIN
  IF coalesce(title,'') NOT IN ('owner','admin') THEN RETURN '{"code":"FORBIDDEN"}'; END IF;
  IF p_request_id IS NULL OR p_node_id IS NULL OR p_expected_revision IS NULL THEN
    RETURN '{"code":"INVALID_REQUEST","error":"缺少部门编号或版本"}';
  END IF;
  payload:=concat_ws('|','delete',p_node_id,p_expected_revision::text);
  digest:=sha256(convert_to(payload,'UTF8'));

  INSERT INTO torchling_governance.org_structure_state(org,revision) VALUES(p_org,1)
    ON CONFLICT (org) DO NOTHING;
  SELECT s.revision INTO state_rev FROM torchling_governance.org_structure_state s WHERE s.org=p_org FOR UPDATE;
  IF state_rev IS NULL THEN RETURN '{"code":"CONFLICT","error":"组织结构状态不可用"}'; END IF;
  SELECT * INTO prev FROM torchling_governance.org_structure_events e
    WHERE e.org=p_org AND e.request_id=p_request_id;
  IF FOUND THEN
    IF prev.payload_digest IS DISTINCT FROM digest THEN
      RETURN '{"code":"CONFLICT","error":"请求编号已用于其他变更"}';
    END IF;
    RETURN jsonb_build_object('nodeId',prev.node_id,'revision',prev.revision,'replayed',true);
  END IF;
  IF state_rev IS DISTINCT FROM p_expected_revision THEN
    RETURN '{"code":"CONFLICT","error":"组织结构版本已变化，请刷新后重试"}';
  END IF;
  IF p_node_id LIKE 'enterprise/%' THEN
    RETURN '{"code":"CONFLICT","error":"企业根节点不可删除"}';
  END IF;
  IF p_node_id NOT LIKE 'dept/%' THEN
    RETURN '{"code":"CONFLICT","error":"仅可删除部门节点"}';
  END IF;
  dept_id:=NULL;
  BEGIN
    dept_id:=substring(p_node_id from 6)::uuid;
  EXCEPTION WHEN others THEN
    dept_id:=NULL;
  END;
  IF dept_id IS NULL THEN RETURN '{"code":"CONFLICT","error":"部门不可用"}'; END IF;
  SELECT d.name INTO current_name FROM torchling_governance.org_departments d
    WHERE d.id=dept_id AND d.org=p_org AND d.deleted_at IS NULL FOR UPDATE;
  IF current_name IS NULL THEN RETURN '{"code":"CONFLICT","error":"部门不可用"}'; END IF;
  IF EXISTS (SELECT 1 FROM torchling_governance.org_departments d
    WHERE d.org=p_org AND d.parent_id=dept_id AND d.deleted_at IS NULL) THEN
    RETURN '{"code":"NODE_NOT_EMPTY","error":"部门下仍有子部门，请先迁移后再删除"}';
  END IF;
  IF EXISTS (SELECT 1 FROM torchling_governance.org_member_departments md
    WHERE md.org=p_org AND md.department_id=dept_id) THEN
    RETURN '{"code":"NODE_NOT_EMPTY","error":"部门下仍有成员，请先迁移后再删除"}';
  END IF;
  UPDATE torchling_governance.org_departments d
    SET deleted_at=clock_timestamp(),updated_at=clock_timestamp()
    WHERE d.id=dept_id AND d.org=p_org AND d.deleted_at IS NULL;
  state_rev:=state_rev+1;
  UPDATE torchling_governance.org_structure_state s SET revision=state_rev WHERE s.org=p_org;
  INSERT INTO torchling_governance.org_structure_events
    (org,request_id,action,node_id,payload_digest,revision,actor_id,recorded_at)
    VALUES(p_org,p_request_id,'delete',p_node_id,digest,state_rev,coalesce(actor,''),clock_timestamp());
  RETURN jsonb_build_object('nodeId',p_node_id,'revision',state_rev,'replayed',false);
END $$;

REVOKE ALL ON FUNCTION torchling_governance.org_node_add(text,text,uuid,text,text,text,text,text,text),
  torchling_governance.org_node_adjust(text,text,uuid,text,text,text,text,integer),
  torchling_governance.org_node_delete(text,text,uuid,text,integer),
  torchling_governance.org_view(text,text,boolean)
  FROM PUBLIC,rakazo_app;
GRANT EXECUTE ON FUNCTION torchling_governance.org_view(text,text,boolean),
  torchling_governance.org_node_add(text,text,uuid,text,text,text,text,text,text),
  torchling_governance.org_node_adjust(text,text,uuid,text,text,text,text,integer),
  torchling_governance.org_node_delete(text,text,uuid,text,integer)
  TO rakazo_app;

DO $acl$
BEGIN
  IF has_table_privilege('rakazo_app','torchling_governance.org_departments','SELECT')
     OR has_table_privilege('rakazo_app','torchling_governance.org_member_departments','SELECT')
     OR has_table_privilege('rakazo_app','torchling_governance.org_structure_state','SELECT')
     OR has_table_privilege('rakazo_app','torchling_governance.org_structure_events','SELECT')
     OR has_table_privilege('rakazo_app','torchling_governance.org_departments','INSERT')
     OR has_table_privilege('rakazo_app','torchling_governance.org_departments','UPDATE')
     OR has_table_privilege('rakazo_app','torchling_governance.org_departments','DELETE')
     OR has_table_privilege('rakazo_app','torchling_governance.org_member_departments','INSERT')
     OR has_table_privilege('rakazo_app','torchling_governance.org_member_departments','UPDATE')
     OR has_table_privilege('rakazo_app','torchling_governance.org_member_departments','DELETE')
     OR has_table_privilege('rakazo_app','torchling_governance.org_structure_state','INSERT')
     OR has_table_privilege('rakazo_app','torchling_governance.org_structure_state','UPDATE')
     OR has_table_privilege('rakazo_app','torchling_governance.org_structure_state','DELETE')
     OR has_table_privilege('rakazo_app','torchling_governance.org_structure_events','INSERT')
     OR has_table_privilege('rakazo_app','torchling_governance.org_structure_events','UPDATE')
     OR has_table_privilege('rakazo_app','torchling_governance.org_structure_events','DELETE') THEN
    RAISE EXCEPTION 'rakazo_app must not hold direct table privileges on org structure tables';
  END IF;
  IF NOT has_function_privilege('rakazo_app',
      'torchling_governance.org_node_add(text,text,uuid,text,text,text,text,text,text)','EXECUTE')
     OR NOT has_function_privilege('rakazo_app',
      'torchling_governance.org_node_adjust(text,text,uuid,text,text,text,text,integer)','EXECUTE')
     OR NOT has_function_privilege('rakazo_app',
      'torchling_governance.org_node_delete(text,text,uuid,text,integer)','EXECUTE')
     OR NOT has_function_privilege('rakazo_app',
      'torchling_governance.org_view(text,text,boolean)','EXECUTE') THEN
    RAISE EXCEPTION 'rakazo_app is missing execute grants for org structure functions';
  END IF;
END $acl$;
COMMIT;
