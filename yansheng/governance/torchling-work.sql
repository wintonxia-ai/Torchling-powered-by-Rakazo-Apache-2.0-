-- Run this entire file, in order, with ON_ERROR_STOP after native migrations, governance
-- 001-012 and company-workspaces.sql. Both a fresh install and v1 use the v2 block below.
-- If lock_timeout fires, roll back and retry the entire file when the affected tables are idle.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE IF NOT EXISTS torchling_governance.work_previews (
  org text NOT NULL, space_id text NOT NULL, creator_id text NOT NULL, confirm_id uuid NOT NULL,
  thread_id text, message_id text, revision int NOT NULL CHECK (revision > 0),
  digest text NOT NULL, default_bot_id text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '15 minutes'),
  PRIMARY KEY (org, creator_id, confirm_id),
  FOREIGN KEY (space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE CASCADE,
  CHECK ((thread_id IS NULL) = (message_id IS NULL))
);

-- T14. The source pair is the group card link. Native chat bodies are never copied.
CREATE TABLE IF NOT EXISTS torchling_governance.work_orders (
  id uuid PRIMARY KEY, org text NOT NULL, space_id text NOT NULL,
  creator_id text NOT NULL, creator_name text NOT NULL, confirm_id uuid NOT NULL,
  preview_revision int NOT NULL CHECK (preview_revision > 0), preview_digest text NOT NULL,
  default_bot_id text NOT NULL, reassignment_digest text, command_hash text NOT NULL,
  thread_id text, message_id text, title text NOT NULL, objective text NOT NULL,
  scope text NOT NULL, deliverable text NOT NULL, criteria text NOT NULL,
  lead_bot_id text NOT NULL, lead_bot_name text NOT NULL,
  reviewer_id text NOT NULL, reviewer_name text NOT NULL,
  criteria_version int NOT NULL DEFAULT 1 CHECK (criteria_version > 0),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','pending_review','returned','approved')),
  revision int NOT NULL DEFAULT 1 CHECK (revision > 0), current_delivery_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(org, space_id, id), UNIQUE(org, creator_id, confirm_id),
  UNIQUE(org, space_id, thread_id, message_id),
  FOREIGN KEY (space_id, org) REFERENCES public.spaces(id, "organizationId") ON DELETE RESTRICT,
  CHECK ((thread_id IS NULL) = (message_id IS NULL)),
  CHECK ((current_delivery_id IS NULL) = (state = 'open')),
  CHECK ((default_bot_id = lead_bot_id AND reassignment_digest IS NULL) OR
    (default_bot_id <> lead_bot_id AND reassignment_digest IS NOT NULL AND reassignment_digest = preview_digest))
);
-- Owner-only maintenance marks. Detail, event history and original content stay intact.
ALTER TABLE torchling_governance.work_orders ADD COLUMN IF NOT EXISTS showcase_archived_at timestamptz;
CREATE INDEX IF NOT EXISTS work_orders_creator
  ON torchling_governance.work_orders(org, space_id, creator_id, updated_at DESC, id);
CREATE INDEX IF NOT EXISTS work_orders_reviewer
  ON torchling_governance.work_orders(org, space_id, reviewer_id, updated_at DESC, id);

-- T32. Evidence, its version and the submitter are immutable snapshots.
CREATE TABLE IF NOT EXISTS torchling_governance.work_deliveries (
  id uuid PRIMARY KEY, org text NOT NULL, space_id text NOT NULL, work_id uuid NOT NULL,
  batch_no int NOT NULL CHECK (batch_no > 0), previous_delivery_id uuid,
  submitter_id text NOT NULL, submitter_name text NOT NULL,
  criteria_version int NOT NULL CHECK (criteria_version > 0),
  request_id uuid NOT NULL, command_hash text NOT NULL, manifest_hash text NOT NULL,
  summary text NOT NULL, version text NOT NULL, evidence text NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(work_id,batch_no), UNIQUE(work_id,request_id), UNIQUE(org,space_id,work_id,id),
  UNIQUE(org,space_id,work_id,id,criteria_version),
  CHECK ((previous_delivery_id IS NULL) = (batch_no = 1)),
  FOREIGN KEY (org,space_id,work_id) REFERENCES torchling_governance.work_orders(org,space_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (org,space_id,work_id,previous_delivery_id)
    REFERENCES torchling_governance.work_deliveries(org,space_id,work_id,id)
);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='torchling_governance.work_orders'::regclass
                 AND conname='work_current_batch') THEN
    ALTER TABLE torchling_governance.work_orders ADD CONSTRAINT work_current_batch
      FOREIGN KEY (org,space_id,id,current_delivery_id,criteria_version)
      REFERENCES torchling_governance.work_deliveries(org,space_id,work_id,id,criteria_version);
  END IF;
END;
$$;

-- T34. Only one final decision for a batch, including competing return and approve requests.
CREATE TABLE IF NOT EXISTS torchling_governance.work_reviews (
  delivery_id uuid PRIMARY KEY, org text NOT NULL, space_id text NOT NULL, work_id uuid NOT NULL,
  reviewer_id text NOT NULL, reviewer_name text NOT NULL, criteria_version int NOT NULL,
  expected_revision int NOT NULL CHECK (expected_revision > 0),
  request_id uuid NOT NULL, command_hash text NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approve','return')), reason text,
  reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (decision <> 'return' OR (reason IS NOT NULL AND length(trim(reason)) > 0)),
  UNIQUE(work_id,request_id),
  FOREIGN KEY (org,space_id,work_id,delivery_id,criteria_version)
    REFERENCES torchling_governance.work_deliveries(org,space_id,work_id,id,criteria_version) ON DELETE RESTRICT
);

-- T19 is also the receipt for every command, including a change of reviewer.
CREATE TABLE IF NOT EXISTS torchling_governance.work_events (
  org text NOT NULL, space_id text NOT NULL, work_id uuid NOT NULL,
  revision int NOT NULL CHECK (revision > 0), request_id uuid NOT NULL, command_hash text NOT NULL,
  actor_id text NOT NULL, actor_name text NOT NULL, action text NOT NULL,
  state text NOT NULL, delivery_id uuid,
  previous_reviewer_id text, previous_reviewer_name text, reviewer_id text NOT NULL, reviewer_name text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (work_id,revision), UNIQUE(work_id,request_id),
  CHECK (action IN ('create','submit','setReviewer','approve','return')),
  CHECK (state IN ('open','pending_review','returned','approved')),
  CHECK ((action='setReviewer') = (previous_reviewer_id IS NOT NULL)),
  CHECK ((previous_reviewer_id IS NULL) = (previous_reviewer_name IS NULL)),
  FOREIGN KEY (org,space_id,work_id) REFERENCES torchling_governance.work_orders(org,space_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (org,space_id,work_id,delivery_id)
    REFERENCES torchling_governance.work_deliveries(org,space_id,work_id,id)
);

-- BEGIN v2 upgrade. Preserve v1 receipts and all existing rows. Only the four known
-- cascading foreign keys are replaced, with their original names, within this transaction.
DO $$
DECLARE fk record;
BEGIN
  FOR fk IN
    SELECT c.conrelid::regclass AS child, c.conname, pg_get_constraintdef(c.oid) AS definition
    FROM pg_constraint c
    WHERE c.contype='f' AND c.confdeltype='c' AND (c.conrelid,c.confrelid) IN (
      ('torchling_governance.work_orders'::regclass,'public.spaces'::regclass),
      ('torchling_governance.work_deliveries'::regclass,'torchling_governance.work_orders'::regclass),
      ('torchling_governance.work_reviews'::regclass,'torchling_governance.work_deliveries'::regclass),
      ('torchling_governance.work_events'::regclass,'torchling_governance.work_orders'::regclass)
    )
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I, ADD CONSTRAINT %I %s',
      fk.child,fk.conname,fk.conname,replace(fk.definition,'ON DELETE CASCADE','ON DELETE RESTRICT'));
  END LOOP;
END;
$$;

-- T17 and native run authorization. Old orders have no grant and cannot be used
-- for delegated submission without evidence of a real, authorized assignment.
CREATE TABLE IF NOT EXISTS torchling_governance.work_assignments (
  org text NOT NULL, space_id text NOT NULL, work_id uuid PRIMARY KEY,
  bot_id text NOT NULL, granted_by text NOT NULL,
  authority text NOT NULL CHECK (authority IN ('private','project','catalog','ai-organization')),
  ai_org_id uuid, leader_revision int,
  assigned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(org,space_id,work_id,bot_id,granted_by),
  CHECK ((authority='ai-organization') = (ai_org_id IS NOT NULL)),
  CHECK ((ai_org_id IS NULL) = (leader_revision IS NULL)),
  FOREIGN KEY(org,space_id,work_id) REFERENCES torchling_governance.work_orders(org,space_id,id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS torchling_governance.work_run_grants (
  org text NOT NULL, space_id text NOT NULL, work_id uuid NOT NULL, bot_id text NOT NULL, granted_by text NOT NULL,
  run_id text PRIMARY KEY, task_id text NOT NULL, revision int NOT NULL CHECK (revision>0),
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(org,space_id,work_id,bot_id,granted_by)
    REFERENCES torchling_governance.work_assignments(org,space_id,work_id,bot_id,granted_by) ON DELETE RESTRICT
);
ALTER TABLE torchling_governance.work_deliveries
  ADD COLUMN IF NOT EXISTS submitter_is_bot boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS delegated_by_user_id text,
  ADD COLUMN IF NOT EXISTS delegated_by_name text,
  ADD COLUMN IF NOT EXISTS run_id text REFERENCES torchling_governance.work_run_grants(run_id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS artifact_id text;
CREATE UNIQUE INDEX IF NOT EXISTS work_delivered_run ON torchling_governance.work_deliveries(run_id) WHERE run_id IS NOT NULL;
ALTER TABLE torchling_governance.work_events ADD COLUMN IF NOT EXISTS actor_is_bot boolean NOT NULL DEFAULT false;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='torchling_governance.work_deliveries'::regclass
                 AND conname='work_submitter_proof') THEN
    ALTER TABLE torchling_governance.work_deliveries ADD CONSTRAINT work_submitter_proof CHECK (
      submitter_is_bot=(delegated_by_user_id IS NOT NULL) AND submitter_is_bot=(delegated_by_name IS NOT NULL)
      AND submitter_is_bot=(run_id IS NOT NULL) AND submitter_is_bot=(artifact_id IS NOT NULL));
  END IF;
END;
$$;

-- Restrict accidental unscoped queries even when the caller forgets its Space predicate.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['work_previews','work_orders','work_deliveries','work_reviews','work_events',
                           'work_assignments','work_run_grants']
  LOOP
    EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY',t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='torchling_governance' AND tablename=t
                   AND policyname='work_space') THEN
      EXECUTE format('CREATE POLICY work_space ON torchling_governance.%I
        USING (space_id = NULLIF(current_setting(''app.space_id'', true), ''''))',t);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='torchling_governance' AND tablename=t
                   AND policyname='work_system') THEN
      EXECUTE format('CREATE POLICY work_system ON torchling_governance.%I USING ((SELECT public.app_rls_bypass()))',t);
    END IF;
    IF t NOT IN ('work_previews','work_orders') THEN
      EXECUTE format('CREATE OR REPLACE TRIGGER immutable_work_record BEFORE UPDATE OR DELETE OR TRUNCATE
        ON torchling_governance.%I FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.reject_event_change()',t);
    END IF;
  END LOOP;
END;
$$;
-- Scope the governance locks to the verified request context. The application role
-- does not need UPDATE on membership, approval or catalog records to take these locks.
CREATE OR REPLACE FUNCTION torchling_governance.work_people(p_org text,p_space text,p_target text)
RETURNS TABLE(id text,name text,space_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  caller text := nullif(current_setting('app.user_id',true),'');
  title text;
BEGIN
  IF caller IS NULL OR p_space IS DISTINCT FROM nullif(current_setting('app.space_id',true),'') THEN RETURN; END IF;
  SELECT s.name INTO title FROM public.spaces s JOIN torchling_governance.company_workspaces c
    ON c.org=s."organizationId" WHERE s."organizationId"=p_org AND s.id=p_space
    AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL FOR SHARE OF s,c;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM 1 FROM torchling_governance.workspace_requests w WHERE w.org=p_org AND w.result_id=p_space
    AND w.kind='project' AND w.state='approved' FOR SHARE;
  PERFORM 1 FROM torchling_governance.personal_workspaces h WHERE h.org=p_org AND h.space=p_space FOR SHARE;
  PERFORM 1 FROM torchling_governance.ai_organizations a WHERE a.org=p_org AND a.space_id=p_space FOR SHARE;
  PERFORM 1 FROM public.space_members sm
    JOIN public.member m ON m."userId"=sm."userId" AND m."organizationId"=sm."organizationId"
    JOIN public."user" u ON u.id=sm."userId"
    WHERE sm."organizationId"=p_org AND sm."spaceId"=p_space AND u.id IN (caller,p_target)
    ORDER BY u.id FOR SHARE OF sm,m,u;
  RETURN QUERY WITH eligible AS MATERIALIZED (
    SELECT u.id,u.name FROM public.space_members sm
    JOIN public.member m ON m."userId"=sm."userId" AND m."organizationId"=sm."organizationId"
    JOIN public."user" u ON u.id=sm."userId"
    WHERE sm."organizationId"=p_org AND sm."spaceId"=p_space
      AND (p_target IS NULL OR u.id IN (caller,p_target))
      AND sm.role IN ('owner','member') AND m.role IN ('owner','admin','member') AND u."deactivatedAt" IS NULL
      AND EXISTS (SELECT 1 FROM torchling_governance.visible_workspaces(p_org,u.id) v
                  WHERE v.id=p_space AND (v.kind<>'shared' OR v.manager))
  ) SELECT e.id,e.name,title FROM eligible e WHERE (p_target IS NULL OR e.id=p_target)
      AND EXISTS (SELECT 1 FROM eligible who WHERE who.id=caller) ORDER BY e.name,e.id;
END;
$$;
REVOKE ALL ON FUNCTION torchling_governance.work_people(text,text,text) FROM PUBLIC;

-- Only a projected Bot identity and its assignment type cross the resource-Space
-- boundary. Never return private resource Space IDs, instructions or chat bodies.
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
         (scope_kind='ai-organization' AND a.leader=b.id AND b."userId"=caller))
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
    ORDER BY gm."createdAt", (p_group IS NULL AND b.id=h.main_bot) DESC NULLS LAST,
             CASE WHEN p_group IS NULL THEN b.name END,b.id FOR SHARE OF b,s,catalog;
END;
$$;
REVOKE ALL ON FUNCTION torchling_governance.work_bot_choices(text,text,text) FROM PUBLIC;
GRANT USAGE ON SCHEMA torchling_governance TO rakazo_app;
GRANT EXECUTE ON FUNCTION torchling_governance.work_people(text,text,text),
  torchling_governance.work_bot_choices(text,text,text) TO rakazo_app;
GRANT SELECT,INSERT,UPDATE ON torchling_governance.work_previews TO rakazo_app;
GRANT SELECT,INSERT,UPDATE (revision,state,current_delivery_id,reviewer_id,reviewer_name,updated_at)
  ON torchling_governance.work_orders TO rakazo_app;
GRANT SELECT,INSERT ON torchling_governance.work_assignments,torchling_governance.work_run_grants,
  torchling_governance.work_deliveries,torchling_governance.work_reviews,torchling_governance.work_events TO rakazo_app;
REVOKE UPDATE,DELETE,TRUNCATE ON torchling_governance.work_assignments,torchling_governance.work_run_grants,
  torchling_governance.work_deliveries,torchling_governance.work_reviews,torchling_governance.work_events FROM rakazo_app;
REVOKE DELETE,TRUNCATE ON torchling_governance.work_orders FROM rakazo_app;
-- END v2 upgrade. Verify seven work_space + seven work_system policies, five
-- immutable_work_record triggers, no CASCADE from work_orders or its children,
-- and has_table_privilege('rakazo_app','torchling_governance.work_deliveries','UPDATE') = false.
COMMIT;
