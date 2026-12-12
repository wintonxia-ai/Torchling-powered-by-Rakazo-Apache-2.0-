BEGIN;
CREATE TABLE IF NOT EXISTS torchling_governance.private_bot_positions (
  bot text PRIMARY KEY REFERENCES public.bots(id) ON DELETE CASCADE,
  owner_id text NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  space_id text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  roles text[] NOT NULL, revision integer NOT NULL CHECK(revision>0)
);
CREATE TABLE IF NOT EXISTS torchling_governance.bot_role_proposals (
  id uuid PRIMARY KEY, org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  source_bot text NOT NULL, applicant text NOT NULL, name text NOT NULL, duties text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','published','declined')),
  created_at timestamptz NOT NULL DEFAULT now(), decided_by text, decided_at timestamptz
);
ALTER TABLE torchling_governance.bot_role_proposals ADD COLUMN IF NOT EXISTS definition jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS bot_role_pending_name ON torchling_governance.bot_role_proposals(org,source_bot,applicant,name) WHERE status='pending';
CREATE OR REPLACE FUNCTION torchling_governance.private_roles_for(orgid text, userid text, spaceid text, botid text)
RETURNS TABLE(id text) LANGUAGE sql STABLE AS $body$
 SELECT r.role_id
 FROM public.bots b JOIN (SELECT org,uid,space,main_bot FROM torchling_governance.personal_workspaces
 UNION ALL SELECT org,owner_id,space_id,NULL::text FROM torchling_governance.ai_organizations) h
 ON h.space=b."spaceId" AND h.uid=b."userId" AND h.org=orgid
 JOIN public.spaces s ON s.id=h.space AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 JOIN public."user" u ON u.id=h.uid AND u."deactivatedAt" IS NULL
 LEFT JOIN torchling_governance.private_bot_positions a ON a.bot=b.id AND a.owner_id=h.uid AND a.space_id=h.space
 CROSS JOIN LATERAL unnest(coalesce(a.roles, CASE WHEN h.main_bot=b.id THEN ARRAY['ROLE-001'] ELSE ARRAY[]::text[] END)) AS r(role_id)
 WHERE r.role_id NOT IN ('ROLE-009','ROLE-010') AND b.id=botid AND b."spaceId"=spaceid AND h.uid=userid AND b."archivedAt" IS NULL
 AND NOT EXISTS(SELECT 1 FROM torchling_governance.principals g WHERE g.bot_id=b.id AND g.platform='rakazo' AND g.kind='public_ai')
 AND NOT EXISTS(SELECT 1 FROM torchling_governance.representative_posts rp WHERE rp.bot=b.id)
$body$;
CREATE OR REPLACE FUNCTION torchling_governance.skill_center_bot_roles(orgid text,uid text,spaceid text,botid text)
RETURNS TABLE(id text) LANGUAGE sql STABLE AS $body$
 WITH visible AS (
 SELECT b.id FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId"
 JOIN public."user" u ON u.id=uid AND u."deactivatedAt" IS NULL

 WHERE torchling_governance.bot_access_workspace(orgid,uid,b.id,s.id) IS NOT NULL AND b.id=botid AND s.id=spaceid AND s."organizationId"=orgid AND b."archivedAt" IS NULL AND s."pausedAt" IS NULL
 )
 SELECT CASE WHEN r.id='ROLE-001' THEN 'personal-main' ELSE 'private/'||r.id END FROM torchling_governance.private_roles_for(orgid,uid,spaceid,botid) r
 UNION ALL
 SELECT 'position/'||v.id::text FROM visible b JOIN torchling_governance.principals p ON p.bot_id=b.id
 JOIN torchling_governance.rakazo_organization_binding o ON o.organization_id=p.organization_id AND o.platform_organization_id=orgid
 JOIN torchling_governance.public_roster r ON r.principal_id=p.principal_id
 JOIN torchling_governance.position_versions v ON v.id=r.position_id
 WHERE p.kind='public_ai' AND p.platform='rakazo' AND p.status='active'
$body$;

CREATE OR REPLACE FUNCTION torchling_governance.skill_center_role_catalog(orgid text)
RETURNS TABLE(id text,name text) LANGUAGE sql STABLE AS $$
 SELECT * FROM (VALUES ('personal-main','私人主助手'),
    ('private/ROLE-002','项目经理 / 项目协调员'),
    ('private/ROLE-003','研究分析师'),
    ('private/ROLE-004','产品经理'),
    ('private/ROLE-005','软件开发工程师'),
    ('private/ROLE-006','UIUX 设计师'),
    ('private/ROLE-007','测试工程师 / 质量验证员'),
    ('private/ROLE-008','文档与内容专员'),
    ('private/ROLE-011','进化官'),
    ('private/ROLE-012','进化评测官'),
    ('private/ROLE-013','进化工程师'),
    ('private/ROLE-014','进化研究员'),
    ('private/ROLE-015','OpenHands 执行控制员')) AS builtin_role(id,name)
 UNION ALL
 SELECT 'private/'||p.id::text,p.name FROM torchling_governance.bot_role_proposals p WHERE p.org=orgid AND p.status='published'
 UNION ALL
 SELECT 'position/'||v.id::text,v.name||' · 第 '||v.revision::text||' 版'
 FROM torchling_governance.position_versions v JOIN torchling_governance.principals p ON p.principal_id=v.owner_id
 JOIN torchling_governance.rakazo_organization_binding o ON o.organization_id=p.organization_id
 WHERE o.platform_organization_id=orgid
$$;

CREATE TABLE IF NOT EXISTS torchling_governance.task_role_bindings (
  org text NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  uid text NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  space text NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  bot text NOT NULL REFERENCES public.bots(id) ON DELETE CASCADE,
  task text NOT NULL, role_key text, role_name text, bound_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org,uid,space,bot,task)
);

ALTER TABLE torchling_governance.task_role_bindings ADD COLUMN IF NOT EXISTS skill_manifest jsonb;

CREATE TABLE IF NOT EXISTS torchling_governance.provider_dispatch_events(
 org text NOT NULL,uid text NOT NULL,space text NOT NULL,bot text NOT NULL,task text NOT NULL,run text NOT NULL,attempt uuid NOT NULL,
 phase text NOT NULL CHECK(phase IN ('dispatch','response','transport_error')),provider text NOT NULL,model text NOT NULL,
 status integer,bytes integer,digest text,fields jsonb NOT NULL,at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(org,attempt,phase)
);
CREATE INDEX IF NOT EXISTS provider_dispatch_scope ON torchling_governance.provider_dispatch_events(org,uid,space,bot,at DESC);

-- Project grants and public appointments have their own records.
CREATE TABLE IF NOT EXISTS torchling_governance.private_position_records (
  bot text NOT NULL REFERENCES public.bots(id) ON DELETE CASCADE,
  role_id text NOT NULL,
  active boolean NOT NULL,
  created_at timestamptz,
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (bot, role_id)
);

CREATE OR REPLACE FUNCTION torchling_governance.sync_private_positions(botid text, imported boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql AS $sync$
DECLARE
  selected text[];
BEGIN
  PERFORM id FROM public.bots WHERE id=botid FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT array(SELECT r.id FROM torchling_governance.private_roles_for(h.org,h.uid,h.space,b.id) r)
    INTO selected FROM public.bots b
    JOIN (SELECT org,uid,space FROM torchling_governance.personal_workspaces
      UNION ALL SELECT org,owner_id,space_id FROM torchling_governance.ai_organizations) h ON h.space=b."spaceId" AND h.uid=b."userId"
    WHERE b.id=botid;
  selected := coalesce(selected,ARRAY[]::text[]);

  UPDATE torchling_governance.private_position_records
    SET active=false,updated_at=statement_timestamp()
    WHERE bot=botid AND active AND NOT(role_id=ANY(selected));
  INSERT INTO torchling_governance.private_position_records(bot,role_id,active,created_at)
    SELECT botid,r,true,CASE WHEN NOT imported THEN statement_timestamp() END
    FROM (SELECT DISTINCT unnest(selected) AS r) roles
    ON CONFLICT(bot,role_id) DO UPDATE SET active=true,updated_at=statement_timestamp()
      WHERE NOT private_position_records.active;
END;
$sync$;

CREATE OR REPLACE FUNCTION torchling_governance.observe_private_role_selection()
RETURNS trigger LANGUAGE plpgsql AS $observe$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM torchling_governance.sync_private_positions(OLD.bot); END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.bot IS DISTINCT FROM OLD.bot) THEN
    PERFORM torchling_governance.sync_private_positions(NEW.bot);
  END IF;
  RETURN NULL;
END;
$observe$;
CREATE OR REPLACE TRIGGER record_private_position AFTER INSERT OR UPDATE OR DELETE
  ON torchling_governance.private_bot_positions FOR EACH ROW
  EXECUTE FUNCTION torchling_governance.observe_private_role_selection();

CREATE OR REPLACE FUNCTION torchling_governance.observe_main_role_selection()
RETURNS trigger LANGUAGE plpgsql AS $observe$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM torchling_governance.sync_private_positions(OLD.main_bot); END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.main_bot IS DISTINCT FROM OLD.main_bot) THEN
    PERFORM torchling_governance.sync_private_positions(NEW.main_bot);
  END IF;
  RETURN NULL;
END;
$observe$;
CREATE OR REPLACE TRIGGER record_private_main_role AFTER INSERT OR UPDATE OF main_bot OR DELETE
  ON torchling_governance.personal_workspaces FOR EACH ROW
  EXECUTE FUNCTION torchling_governance.observe_main_role_selection();

-- Older selections have no reliable creation timestamp. Preserve that distinction.
SELECT torchling_governance.sync_private_positions(affected.bot,true) FROM (
  SELECT bot FROM torchling_governance.private_bot_positions
  UNION SELECT main_bot FROM torchling_governance.personal_workspaces
) affected ORDER BY affected.bot;

COMMIT;
