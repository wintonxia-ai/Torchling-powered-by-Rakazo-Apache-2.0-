-- T47 project_admin_grant：企业管理员直接授撤「项目负责人」。
-- 前置：001-identities.sql 与 company-workspaces.sql 已执行（本表引用 company_workspaces(org)）。
--
-- 主体口径与 T14 work_orders 一致：user_id / granted_by_user_id / revoked_by_user_id
-- 使用原生 public."user".id（text）。torchling_governance.principals 只是可选治理桥接列，
-- 不是授撤或查询的前置条件；普通员工没有登记 principal 也能被授予、撤销、自查与列出。
--
-- 幂等：本文件既可在全新库执行，也可在「已执行过 principal 版初稿」的库上重跑。
-- 初稿列 granted_by / revoked_by 在回填后被安全删除；历史行保留，不物理删除。
-- 本文件包含 PM 要求的最小 GRANT 与 revision 触发器；RLS、事件发布、迁移入口仍由项目经理收尾迁移负责。
BEGIN;

-- 1. 全新库的最终表结构。已存在初稿表时这里整段跳过，由第 2 段增量补齐。
CREATE TABLE IF NOT EXISTS torchling_governance.project_admin_grant (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id text NOT NULL,
    revision integer NOT NULL DEFAULT 1,
    project_id text NOT NULL CHECK (btrim(project_id) <> ''),
    user_id text NOT NULL,
    principal_id uuid,
    granted_by_user_id text NOT NULL,
    granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    revoked_by_user_id text,
    revoked_at timestamptz,
    request_id uuid NOT NULL,
    command_hash text NOT NULL,
    revoke_request_id uuid,
    revoke_command_hash text,
    CONSTRAINT project_admin_grant_org_fk FOREIGN KEY (org_id)
        REFERENCES torchling_governance.company_workspaces(org) ON DELETE RESTRICT,
    CONSTRAINT project_admin_grant_user_fk FOREIGN KEY (user_id)
        REFERENCES public."user"(id) ON DELETE RESTRICT,
    CONSTRAINT project_admin_grant_granted_by_fk FOREIGN KEY (granted_by_user_id)
        REFERENCES public."user"(id) ON DELETE RESTRICT,
    CONSTRAINT project_admin_grant_revoked_by_fk FOREIGN KEY (revoked_by_user_id)
        REFERENCES public."user"(id) ON DELETE RESTRICT,
    CONSTRAINT project_admin_grant_principal_fk FOREIGN KEY (principal_id)
        REFERENCES torchling_governance.principals(principal_id) ON DELETE RESTRICT,
    CONSTRAINT project_admin_grant_revision_positive CHECK (revision > 0),
    CONSTRAINT project_admin_grant_revocation_pair CHECK ((revoked_by_user_id IS NULL) = (revoked_at IS NULL)),
    CONSTRAINT project_admin_grant_revoke_request_pair CHECK ((revoke_request_id IS NULL) = (revoke_command_hash IS NULL)),
    CONSTRAINT project_admin_grant_revoke_requires_revocation CHECK (revoke_request_id IS NULL OR revoked_at IS NOT NULL),
    CONSTRAINT project_admin_grant_distinct_request CHECK (revoke_request_id IS NULL OR revoke_request_id <> request_id),
    CONSTRAINT project_admin_grant_revoked_after_grant CHECK (revoked_at IS NULL OR revoked_at >= granted_at)
);

-- 2. 幂等增量：把 principal 版初稿迁移到 user.id 版最终形态。
ALTER TABLE torchling_governance.project_admin_grant ADD COLUMN IF NOT EXISTS user_id text;
ALTER TABLE torchling_governance.project_admin_grant ADD COLUMN IF NOT EXISTS granted_by_user_id text;
ALTER TABLE torchling_governance.project_admin_grant ADD COLUMN IF NOT EXISTS revoked_by_user_id text;
ALTER TABLE torchling_governance.project_admin_grant ADD COLUMN IF NOT EXISTS request_id uuid;
ALTER TABLE torchling_governance.project_admin_grant ADD COLUMN IF NOT EXISTS command_hash text;
ALTER TABLE torchling_governance.project_admin_grant ADD COLUMN IF NOT EXISTS revoke_request_id uuid;
ALTER TABLE torchling_governance.project_admin_grant ADD COLUMN IF NOT EXISTS revoke_command_hash text;

-- 回填前先校验旧行映射：初稿 principal 必须能解析为 human/rakazo 且对应 public."user" 存在。
-- 任何无法映射的行都让整个事务回滚并给出明确原因，不静默丢数据。
DO $$
DECLARE unmapped integer; unmapped_granted integer; unmapped_revoked integer;
BEGIN
    SELECT count(*) INTO unmapped
    FROM torchling_governance.project_admin_grant g
    WHERE g.user_id IS NULL AND NOT EXISTS (
        SELECT 1 FROM torchling_governance.principals p
        JOIN public."user" u ON u.id = p.platform_account_id
        WHERE p.principal_id = g.principal_id
          AND p.platform = 'rakazo' AND p.kind = 'human'
          AND p.platform_account_id IS NOT NULL
    );
    IF unmapped > 0 THEN
        RAISE EXCEPTION 'T47 迁移中止：% 行 user_id 无法从 human/rakazo principal 映射到 public."user"；请先修复 principals 数据，本事务已回滚', unmapped;
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'torchling_governance' AND table_name = 'project_admin_grant'
                 AND column_name = 'granted_by') THEN
        SELECT count(*) INTO unmapped_granted
        FROM torchling_governance.project_admin_grant g
        WHERE g.granted_by_user_id IS NULL AND NOT EXISTS (
            SELECT 1 FROM torchling_governance.principals p
            JOIN public."user" u ON u.id = p.platform_account_id
            WHERE p.principal_id = g.granted_by
              AND p.platform = 'rakazo' AND p.kind = 'human'
              AND p.platform_account_id IS NOT NULL
        );
        IF unmapped_granted > 0 THEN
            RAISE EXCEPTION 'T47 迁移中止：% 行 granted_by_user_id 无法从 human/rakazo principal 映射到 public."user"；请先修复 principals 数据，本事务已回滚', unmapped_granted;
        END IF;
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'torchling_governance' AND table_name = 'project_admin_grant'
                 AND column_name = 'revoked_by') THEN
        SELECT count(*) INTO unmapped_revoked
        FROM torchling_governance.project_admin_grant g
        WHERE g.revoked_by IS NOT NULL AND g.revoked_by_user_id IS NULL AND NOT EXISTS (
            SELECT 1 FROM torchling_governance.principals p
            JOIN public."user" u ON u.id = p.platform_account_id
            WHERE p.principal_id = g.revoked_by
              AND p.platform = 'rakazo' AND p.kind = 'human'
              AND p.platform_account_id IS NOT NULL
        );
        IF unmapped_revoked > 0 THEN
            RAISE EXCEPTION 'T47 迁移中止：% 行 revoked_by_user_id 无法从 human/rakazo principal 映射到 public."user"；请先修复 principals 数据，本事务已回滚', unmapped_revoked;
        END IF;
    END IF;
END;
$$;

-- 旧行的 principal 列回填到原生 user.id；初稿写入的 principal 必为人类主体，platform_account_id 即用户 id。
UPDATE torchling_governance.project_admin_grant g
SET user_id = p.platform_account_id
FROM torchling_governance.principals p
WHERE g.user_id IS NULL AND p.principal_id = g.principal_id;

-- 初稿的 granted_by / revoked_by 列在第一次迁移后会被删除，因此回填只在列仍存在时执行。
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'torchling_governance' AND table_name = 'project_admin_grant'
                 AND column_name = 'granted_by') THEN
        EXECUTE 'UPDATE torchling_governance.project_admin_grant g
                 SET granted_by_user_id = p.platform_account_id
                 FROM torchling_governance.principals p
                 WHERE g.granted_by_user_id IS NULL AND p.principal_id = g.granted_by';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'torchling_governance' AND table_name = 'project_admin_grant'
                 AND column_name = 'revoked_by') THEN
        EXECUTE 'UPDATE torchling_governance.project_admin_grant g
                 SET revoked_by_user_id = p.platform_account_id
                 FROM torchling_governance.principals p
                 WHERE g.revoked_by_user_id IS NULL AND p.principal_id = g.revoked_by';
    END IF;
END;
$$;

-- 初稿没有 request_id/command_hash。旧行从未对外暴露过请求号，生成新的随机号即可；
-- 旧 command_hash 用 legacy 标记，避免与任何客户端请求的摘要混淆。
UPDATE torchling_governance.project_admin_grant
SET request_id = gen_random_uuid() WHERE request_id IS NULL;
UPDATE torchling_governance.project_admin_grant
SET command_hash = 'legacy:' || id::text WHERE command_hash IS NULL;

-- 回填后、SET NOT NULL 与唯一索引之前再做一次校验：不得有未映射行，也不得出现
-- 同 (org, project, user) 多条未撤销关系；否则用明确异常整体回滚，而不是让后续 DDL 报晦涩错误。
DO $$
DECLARE missing integer; duplicates integer;
BEGIN
    SELECT count(*) INTO missing
    FROM torchling_governance.project_admin_grant
    WHERE user_id IS NULL OR granted_by_user_id IS NULL OR request_id IS NULL OR command_hash IS NULL;
    IF missing > 0 THEN
        RAISE EXCEPTION 'T47 迁移中止：% 行仍有空的 user_id/granted_by_user_id/request_id/command_hash；本事务已回滚', missing;
    END IF;

    SELECT count(*) INTO duplicates FROM (
        SELECT org_id, project_id, user_id
        FROM torchling_governance.project_admin_grant
        WHERE revoked_at IS NULL
        GROUP BY org_id, project_id, user_id
        HAVING count(*) > 1
    ) d;
    IF duplicates > 0 THEN
        RAISE EXCEPTION 'T47 迁移中止：% 组同 org+project+user 存在多条未撤销关系，无法建立唯一索引；请先人工核对，本事务已回滚', duplicates;
    END IF;
END;
$$;

ALTER TABLE torchling_governance.project_admin_grant ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE torchling_governance.project_admin_grant ALTER COLUMN granted_by_user_id SET NOT NULL;
ALTER TABLE torchling_governance.project_admin_grant ALTER COLUMN request_id SET NOT NULL;
ALTER TABLE torchling_governance.project_admin_grant ALTER COLUMN command_hash SET NOT NULL;

-- principal_id 降级为可选桥接；初稿的 granted_by / revoked_by 回填后删除，历史行不丢。
ALTER TABLE torchling_governance.project_admin_grant ALTER COLUMN principal_id DROP NOT NULL;
ALTER TABLE torchling_governance.project_admin_grant DROP CONSTRAINT IF EXISTS project_admin_grant_revocation_pair;
ALTER TABLE torchling_governance.project_admin_grant DROP CONSTRAINT IF EXISTS project_admin_grant_revoked_after_grant;
ALTER TABLE torchling_governance.project_admin_grant DROP COLUMN IF EXISTS granted_by;
ALTER TABLE torchling_governance.project_admin_grant DROP COLUMN IF EXISTS revoked_by;

-- 3. 外键：org 改为 ON DELETE RESTRICT；user 三列补 RESTRICT；principal 只做桥接。
DO $$
DECLARE c name;
BEGIN
    FOR c IN SELECT conname FROM pg_constraint
        WHERE conrelid = 'torchling_governance.project_admin_grant'::regclass
          AND contype = 'f'
          AND confrelid = 'torchling_governance.company_workspaces'::regclass
    LOOP
        EXECUTE format('ALTER TABLE torchling_governance.project_admin_grant DROP CONSTRAINT %I', c);
    END LOOP;
    FOR c IN SELECT conname FROM pg_constraint
        WHERE conrelid = 'torchling_governance.project_admin_grant'::regclass
          AND contype = 'f'
          AND confrelid = 'torchling_governance.principals'::regclass
    LOOP
        EXECUTE format('ALTER TABLE torchling_governance.project_admin_grant DROP CONSTRAINT %I', c);
    END LOOP;
END;
$$;
ALTER TABLE torchling_governance.project_admin_grant
    ADD CONSTRAINT project_admin_grant_org_fk FOREIGN KEY (org_id)
    REFERENCES torchling_governance.company_workspaces(org) ON DELETE RESTRICT;
ALTER TABLE torchling_governance.project_admin_grant
    ADD CONSTRAINT project_admin_grant_principal_fk FOREIGN KEY (principal_id)
    REFERENCES torchling_governance.principals(principal_id) ON DELETE RESTRICT;
ALTER TABLE torchling_governance.project_admin_grant DROP CONSTRAINT IF EXISTS project_admin_grant_user_fk;
ALTER TABLE torchling_governance.project_admin_grant DROP CONSTRAINT IF EXISTS project_admin_grant_granted_by_fk;
ALTER TABLE torchling_governance.project_admin_grant DROP CONSTRAINT IF EXISTS project_admin_grant_revoked_by_fk;
ALTER TABLE torchling_governance.project_admin_grant
    ADD CONSTRAINT project_admin_grant_user_fk FOREIGN KEY (user_id)
    REFERENCES public."user"(id) ON DELETE RESTRICT;
ALTER TABLE torchling_governance.project_admin_grant
    ADD CONSTRAINT project_admin_grant_granted_by_fk FOREIGN KEY (granted_by_user_id)
    REFERENCES public."user"(id) ON DELETE RESTRICT;
ALTER TABLE torchling_governance.project_admin_grant
    ADD CONSTRAINT project_admin_grant_revoked_by_fk FOREIGN KEY (revoked_by_user_id)
    REFERENCES public."user"(id) ON DELETE RESTRICT;

-- 4. 约束：撤销人/时间与撤销请求号/摘要都成对出现；revision 为正。
ALTER TABLE torchling_governance.project_admin_grant DROP CONSTRAINT IF EXISTS project_admin_grant_revision_positive;
ALTER TABLE torchling_governance.project_admin_grant DROP CONSTRAINT IF EXISTS project_admin_grant_revoke_request_pair;
ALTER TABLE torchling_governance.project_admin_grant DROP CONSTRAINT IF EXISTS project_admin_grant_revoke_requires_revocation;
ALTER TABLE torchling_governance.project_admin_grant DROP CONSTRAINT IF EXISTS project_admin_grant_distinct_request;
ALTER TABLE torchling_governance.project_admin_grant
    ADD CONSTRAINT project_admin_grant_revision_positive CHECK (revision > 0);
ALTER TABLE torchling_governance.project_admin_grant
    ADD CONSTRAINT project_admin_grant_revocation_pair CHECK ((revoked_by_user_id IS NULL) = (revoked_at IS NULL));
ALTER TABLE torchling_governance.project_admin_grant
    ADD CONSTRAINT project_admin_grant_revoke_request_pair CHECK ((revoke_request_id IS NULL) = (revoke_command_hash IS NULL));
ALTER TABLE torchling_governance.project_admin_grant
    ADD CONSTRAINT project_admin_grant_revoke_requires_revocation CHECK (revoke_request_id IS NULL OR revoked_at IS NOT NULL);
ALTER TABLE torchling_governance.project_admin_grant
    ADD CONSTRAINT project_admin_grant_distinct_request CHECK (revoke_request_id IS NULL OR revoke_request_id <> request_id);
ALTER TABLE torchling_governance.project_admin_grant
    ADD CONSTRAINT project_admin_grant_revoked_after_grant CHECK (revoked_at IS NULL OR revoked_at >= granted_at);

-- 5. 索引：同 org + project + user 最多一条未撤销关系；请求号按组织唯一（授予/撤销各自）。
DROP INDEX IF EXISTS torchling_governance.project_admin_grant_active;
CREATE UNIQUE INDEX IF NOT EXISTS project_admin_grant_active
    ON torchling_governance.project_admin_grant (org_id, project_id, user_id)
    WHERE revoked_at IS NULL;

-- 授权表的请求号唯一索引曾与回执表同名（PostgreSQL 的表/索引共用 pg_class 名称）。
-- 先安全处理历史对象：旧索引改名，已是回执表则跳过，其他对象一律拒绝继续。
DO $$
DECLARE existing "char"; new_kind "char";
BEGIN
    SELECT c.relkind INTO existing
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'torchling_governance' AND c.relname = 'project_admin_grant_request';

    IF existing IS NULL THEN
        RETURN;  -- 全新库：稍后先建 _uq 索引、再建回执表。
    ELSIF existing = 'r' THEN
        RETURN;  -- 已经是回执表。
    ELSIF existing = 'i' THEN
        SELECT c.relkind INTO new_kind
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'torchling_governance' AND c.relname = 'project_admin_grant_request_uq';
        IF new_kind IS NULL THEN
            ALTER INDEX torchling_governance.project_admin_grant_request
                RENAME TO project_admin_grant_request_uq;
        ELSIF new_kind = 'i' THEN
            -- 新名索引已存在，旧名只可能是上一轮遗留；删除旧名即可。
            DROP INDEX torchling_governance.project_admin_grant_request;
        ELSE
            RAISE EXCEPTION 'T47 迁移中止：project_admin_grant_request_uq 被非索引对象占用，无法安全重命名旧索引';
        END IF;
    ELSE
        RAISE EXCEPTION 'T47 迁移中止：project_admin_grant_request 不是索引或回执表（relkind=%），拒绝继续', existing;
    END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS project_admin_grant_request_uq
    ON torchling_governance.project_admin_grant (org_id, request_id);
CREATE UNIQUE INDEX IF NOT EXISTS project_admin_grant_revoke_request
    ON torchling_governance.project_admin_grant (org_id, revoke_request_id)
    WHERE revoke_request_id IS NOT NULL;
DROP INDEX IF EXISTS torchling_governance.project_admin_grant_project;
CREATE INDEX IF NOT EXISTS project_admin_grant_project
    ON torchling_governance.project_admin_grant (org_id, project_id, user_id, granted_at, id);

-- A stale tab must not revoke a replacement grant for the same member and project.
CREATE OR REPLACE FUNCTION torchling_governance.next_project_admin_revision()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended(
        jsonb_build_array('project-admin',NEW.org_id,NEW.project_id,NEW.user_id)::text,0));
    SELECT COALESCE(MAX(g.revision),0)+1 INTO NEW.revision
      FROM torchling_governance.project_admin_grant g
     WHERE g.org_id=NEW.org_id AND g.project_id=NEW.project_id AND g.user_id=NEW.user_id;
    RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS assign_project_admin_revision ON torchling_governance.project_admin_grant;
CREATE TRIGGER assign_project_admin_revision BEFORE INSERT ON torchling_governance.project_admin_grant
    FOR EACH ROW EXECUTE FUNCTION torchling_governance.next_project_admin_revision();
GRANT SELECT,INSERT,UPDATE(revoked_by_user_id,revoked_at,revision,revoke_request_id,revoke_command_hash)
 ON torchling_governance.project_admin_grant TO rakazo_app;

-- Wall-clock expiry cannot rely on a later webhook. This predicate only removes
-- access. Membership, participation and message visibility are checked separately.
CREATE OR REPLACE FUNCTION torchling_governance.project_group_period_valid(
    p_org text, p_space text, p_user text, p_since timestamptz
) RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $period$
    SELECT p_since IS NOT NULL AND p_user IS NOT NULL AND p_org IS NOT NULL
      AND p_space IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM torchling_governance.workspace_requests w
        JOIN public.spaces s ON s.id=w.result_id AND s."organizationId"=w.org
        JOIN torchling_governance.project_sources ps ON ps.project_id=w.source
        JOIN torchling_governance.principals p ON p.principal_id=ps.owner_id
        JOIN torchling_governance.rakazo_organization_binding b
          ON b.organization_id=p.organization_id AND b.platform_organization_id=w.org
        WHERE w.org=p_org AND w.result_id=p_space AND w.kind='project' AND w.state='approved'
          AND p.kind='human' AND p.platform='rakazo' AND p.platform_account_id=p_user
          AND ps.enabled AND ps.state='active' AND p_since<=ps.valid_until
          AND ps.valid_until<=clock_timestamp()
      );
$period$;
REVOKE ALL ON FUNCTION torchling_governance.project_group_period_valid(text,text,text,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.project_group_period_valid(text,text,text,timestamptz) TO rakazo_app;

-- 6. 仅认同企业已批准的项目空间。来源编号必须有明确映射，歧义拒绝。
CREATE OR REPLACE FUNCTION torchling_governance.resolve_admin_space(
    p_org text, p_project text, p_user text
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE candidate text; resolved text;
BEGIN
    IF p_org IS NULL OR p_project IS NULL OR p_user IS NULL
       OR btrim(p_org) = '' OR btrim(p_project) = '' OR btrim(p_user) = '' THEN
        RETURN NULL;
    END IF;

    -- 复核调用者仍是当前企业的有效成员；非成员不做任何锁。
    PERFORM 1
    FROM public.member m
    JOIN public."user" u ON u.id = m."userId"
    WHERE m."organizationId" = p_org
      AND m."userId" = p_user
      AND m.role IN ('member', 'owner', 'admin')
      AND u."deactivatedAt" IS NULL
    FOR SHARE OF m, u;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    FOR candidate IN
        SELECT w.result_id FROM torchling_governance.workspace_requests w
        JOIN public.spaces s ON s.id=w.result_id AND s."organizationId"=w.org
        WHERE w.org=p_org AND w.kind='project' AND w.state='approved'
          AND (w.result_id=p_project OR w.source=p_project)
        ORDER BY w.id FOR SHARE OF w,s
    LOOP
        IF resolved IS NOT NULL AND resolved <> candidate THEN
            RETURN NULL;
        END IF;
        resolved := candidate;
    END LOOP;
    RETURN resolved;
END;
$$;
REVOKE ALL ON FUNCTION torchling_governance.resolve_admin_space(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.resolve_admin_space(text,text,text) TO rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.lock_project_admin_project(
    p_org text, p_project text, p_user text
) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $$
    SELECT coalesce(torchling_governance.resolve_admin_space(p_org,p_project,p_user)=p_project,false);
$$;
REVOKE ALL ON FUNCTION torchling_governance.lock_project_admin_project(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.lock_project_admin_project(text, text, text) TO rakazo_app;
COMMENT ON FUNCTION torchling_governance.lock_project_admin_project(text, text, text) IS
    'T47 项目归属与防并发窄函数：固定 search_path，只返回存在性；先复核当前企业有效成员，再在 SECURITY DEFINER 权限下对权威行 FOR SHARE，锁持有到事务结束。';

-- 7. 授撤回执：每一次成功授/撤（含“已有有效关系”的 changed=false 分支）都按
-- (org_id, request_id) 留一条回执，重放时返回当时保存的响应快照，不再读当前可变行。
CREATE TABLE IF NOT EXISTS torchling_governance.project_admin_grant_request (
    org_id text NOT NULL REFERENCES torchling_governance.company_workspaces(org) ON DELETE RESTRICT,
    request_id uuid NOT NULL,
    action text NOT NULL CHECK (action IN ('grant','revoke')),
    command_hash text NOT NULL CHECK (btrim(command_hash) <> ''),
    grant_id uuid NOT NULL REFERENCES torchling_governance.project_admin_grant(id) ON DELETE RESTRICT,
    response jsonb NOT NULL CHECK (jsonb_typeof(response) = 'object'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (org_id, request_id)
);
CREATE INDEX IF NOT EXISTS project_admin_grant_request_grant
    ON torchling_governance.project_admin_grant_request (grant_id);
GRANT SELECT, INSERT ON torchling_governance.project_admin_grant_request TO rakazo_app;

-- 回执查询命中同名的其他对象（旧索引冒充回执表）时必须中止，而不是让后续 GRANT/COMMENT 报错。
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'torchling_governance'
          AND c.relname = 'project_admin_grant_request'
          AND c.relkind = 'r'
    ) THEN
        RAISE EXCEPTION 'T47 迁移中止：project_admin_grant_request 不是回执表（可能存在同名索引或其他对象）';
    END IF;
END;
$$;

-- 旧库中真实客户端请求号没有回执：补占位回执，重放时明确拒绝，绝不重新授权。
-- 迁移生成的随机号用 command_hash = 'legacy:<id>' 标记，不补占位回执。
INSERT INTO torchling_governance.project_admin_grant_request
    (org_id, request_id, action, command_hash, grant_id, response)
SELECT g.org_id, g.request_id, 'grant', g.command_hash, g.id,
       '{"legacy": true, "reason": "LEGACY_RECEIPT_UNAVAILABLE"}'::jsonb
FROM torchling_governance.project_admin_grant g
WHERE g.request_id IS NOT NULL AND g.command_hash NOT LIKE 'legacy:%'
ON CONFLICT (org_id, request_id) DO NOTHING;

INSERT INTO torchling_governance.project_admin_grant_request
    (org_id, request_id, action, command_hash, grant_id, response)
SELECT g.org_id, g.revoke_request_id, 'revoke', g.revoke_command_hash, g.id,
       '{"legacy": true, "reason": "LEGACY_RECEIPT_UNAVAILABLE"}'::jsonb
FROM torchling_governance.project_admin_grant g
WHERE g.revoke_request_id IS NOT NULL AND g.revoke_command_hash NOT LIKE 'legacy:%'
ON CONFLICT (org_id, request_id) DO NOTHING;

-- 8. 注释。
COMMENT ON TABLE torchling_governance.project_admin_grant IS
    'T47 企业管理员直接授撤项目负责人：一条记录只表达指定项目内的人类负责人关系，不连带其他项目、公共配置、组织设计或任务验收。主体口径与 T14 一致，使用 public."user".id。';
COMMENT ON COLUMN torchling_governance.project_admin_grant.org_id IS
    '企业；与 company_workspaces.org 相同，不存平台组织之外的归属。删除企业受 RESTRICT 保护。';
COMMENT ON COLUMN torchling_governance.project_admin_grant.revision IS
    '同企业、同项目、同成员的版本在每次授予和撤销时递增。撤销须携带 expectedRevision。';
COMMENT ON COLUMN torchling_governance.project_admin_grant.user_id IS
    '被授权人的原生 public."user".id（text），与 T14 一致，不是 principals.principal_id。';
COMMENT ON COLUMN torchling_governance.project_admin_grant.principal_id IS
    '可选治理桥接：当该用户已登记有效 human principal 时写入，否则为空；不参与授撤/查询判定。';
COMMENT ON COLUMN torchling_governance.project_admin_grant.granted_by_user_id IS
    '实际办理授予的企业管理员原生 user.id。';
COMMENT ON COLUMN torchling_governance.project_admin_grant.revoked_by_user_id IS
    '实际办理撤销的企业管理员原生 user.id；与 revoked_at 同时为空或同时非空。';
COMMENT ON COLUMN torchling_governance.project_admin_grant.request_id IS
    '授予请求号；同 org 内唯一，用于幂等重放。';
COMMENT ON COLUMN torchling_governance.project_admin_grant.command_hash IS
    '授予命令摘要，覆盖 org、动作、projectId、memberId 与 expectedRevision。';
COMMENT ON COLUMN torchling_governance.project_admin_grant.revoke_request_id IS
    '撤销请求号；与 revoke_command_hash 成对出现，每行只能撤销一次且可重放。';
COMMENT ON TABLE torchling_governance.project_admin_grant_request IS
    'T47 授撤回执：按 (org_id, request_id) 唯一，保存动作、命令摘要、关联授权行与当时完整响应快照，用于幂等重放；重放结果不代表当前权限。';
COMMENT ON COLUMN torchling_governance.project_admin_grant_request.action IS
    'grant 或 revoke；同号跨类型复用由主键与会话层摘要校验共同拒绝。';
COMMENT ON COLUMN torchling_governance.project_admin_grant_request.grant_id IS
    '本次响应指向的 project_admin_grant 行；已有有效关系分支指向既存行。';
COMMENT ON COLUMN torchling_governance.project_admin_grant_request.response IS
    '该次成功响应的 jsonb 快照；重放返回此快照，并覆盖 changed=false、replayed=true。';

COMMIT;
