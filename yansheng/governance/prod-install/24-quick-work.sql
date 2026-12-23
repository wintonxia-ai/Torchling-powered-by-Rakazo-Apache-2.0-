-- Online, outside the immutable installation ledger.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL statement_timeout='60s';
SET LOCAL search_path=pg_catalog;
DO $install$
BEGIN
  IF current_user <> 'tlowner' OR session_user <> current_user
     OR current_setting('server_version_num')::integer / 10000 <> 15
     OR NOT pg_try_advisory_xact_lock(195326, 7632)
     OR EXISTS (SELECT FROM pg_namespace WHERE nspname='torchling_planner' AND nspowner<>current_user::regrole)
  THEN RAISE EXCEPTION 'Requires PG15 and exclusive tlowner installation'; END IF;
END $install$;
CREATE SCHEMA IF NOT EXISTS torchling_planner AUTHORIZATION tlowner;
REVOKE ALL ON SCHEMA torchling_planner FROM PUBLIC;
GRANT USAGE ON SCHEMA torchling_planner TO rakazo_app, tl_w5_base;

CREATE TABLE IF NOT EXISTS torchling_planner.quick_work (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org text NOT NULL,
  space_id text NOT NULL,
  request_id uuid NOT NULL,
  request_hash text NOT NULL,
  title text NOT NULL CHECK (length(btrim(title))>0),
  time_zone text NOT NULL CHECK (length(time_zone) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  creator_id text NOT NULL,
  assignee_id text NOT NULL,
  reviewer_id text NOT NULL,
  due_at timestamptz NOT NULL,
  bot_id text REFERENCES public.bots(id) ON DELETE SET NULL,
  specification text NOT NULL,
  decision_id uuid REFERENCES torchling_governance.a_ai_meeting_decisions(meeting_decision_id),
  ai_work_id uuid UNIQUE REFERENCES torchling_governance.work_orders(id),
  state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','pending_review','returned','approved')),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(org,space_id,creator_id,request_id),
  UNIQUE(org,space_id,decision_id),
  FOREIGN KEY (space_id,org) REFERENCES public.spaces(id,"organizationId") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS quick_work_dates ON torchling_planner.quick_work(org,space_id,due_at);
ALTER TABLE torchling_planner.quick_work ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_planner.quick_work FORCE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_planner.quick_work FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT,UPDATE(state,updated_at,ai_work_id) ON torchling_planner.quick_work TO rakazo_app;
GRANT SELECT ON torchling_planner.quick_work TO tl_w5_base;
DROP POLICY IF EXISTS scope ON torchling_planner.quick_work;
CREATE POLICY scope ON torchling_planner.quick_work AS RESTRICTIVE FOR ALL TO rakazo_app,tl_w5_base USING (
  org=nullif(current_setting('app.org_id',true),'')
  AND space_id=nullif(current_setting('app.space_id',true),'')
  AND current_setting('app.rls_bypass',true)='off'
  AND EXISTS (
    SELECT FROM public.space_members sm JOIN public.member m USING ("organizationId","userId")
    JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
    JOIN public.spaces s ON s.id=sm."spaceId" AND s."organizationId"=sm."organizationId"
    WHERE sm."organizationId"=quick_work.org AND sm."spaceId"=quick_work.space_id
      AND sm."userId"=nullif(current_setting('app.user_id',true),'') AND m.role IN ('owner','admin','member')
      AND sm.role IN ('owner','member') AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL)
  AND EXISTS (SELECT FROM torchling_governance.visible_workspaces(org,nullif(current_setting('app.user_id',true),'')) v WHERE v.id=quick_work.space_id)
);
DROP POLICY IF EXISTS participant ON torchling_planner.quick_work;
CREATE POLICY participant ON torchling_planner.quick_work FOR SELECT TO rakazo_app,tl_w5_base
  USING (nullif(current_setting('app.user_id',true),'') IN (creator_id,assignee_id,reviewer_id));
DROP POLICY IF EXISTS create_own ON torchling_planner.quick_work;
CREATE POLICY create_own ON torchling_planner.quick_work FOR INSERT TO rakazo_app
  WITH CHECK (nullif(current_setting('app.user_id',true),'')=creator_id AND state='open' AND ai_work_id IS NULL
  AND EXISTS (
    SELECT FROM public.space_members sm JOIN public.member m USING ("organizationId","userId")
    JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
    JOIN public.spaces s ON s.id=sm."spaceId" AND s."organizationId"=sm."organizationId"
    WHERE sm."organizationId"=quick_work.org AND sm."spaceId"=quick_work.space_id
      AND sm."userId"=quick_work.assignee_id AND m.role IN ('owner','admin','member')
      AND sm.role IN ('owner','member') AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL)
  AND EXISTS (
    SELECT FROM public.space_members sm JOIN public.member m USING ("organizationId","userId")
    JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
    JOIN public.spaces s ON s.id=sm."spaceId" AND s."organizationId"=sm."organizationId"
    WHERE sm."organizationId"=quick_work.org AND sm."spaceId"=quick_work.space_id
      AND sm."userId"=quick_work.reviewer_id AND m.role IN ('owner','admin','member')
      AND sm.role IN ('owner','member') AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL));
DROP POLICY IF EXISTS change_state ON torchling_planner.quick_work;
CREATE POLICY change_state ON torchling_planner.quick_work FOR UPDATE TO rakazo_app
  USING (nullif(current_setting('app.user_id',true),'') IN (creator_id,assignee_id,reviewer_id));
-- Column grants keep ownership immutable. Recheck the role and transition
-- under the row lock even for concurrent updates and direct app-role writes.
CREATE OR REPLACE FUNCTION torchling_planner.guard_quick_change()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $guard$
DECLARE actor text := nullif(current_setting('app.user_id',true),'');
BEGIN
  IF NEW.ai_work_id IS DISTINCT FROM OLD.ai_work_id THEN
    IF actor=OLD.creator_id AND OLD.state IN ('open','returned') AND OLD.state=NEW.state
      AND OLD.ai_work_id IS NULL AND EXISTS (
        SELECT FROM torchling_governance.work_orders w WHERE w.id=NEW.ai_work_id
          AND w.org=OLD.org AND w.space_id=OLD.space_id AND w.creator_id=actor
          AND w.lead_bot_id=OLD.bot_id AND w.reviewer_id=OLD.reviewer_id)
    THEN RETURN NEW; END IF;
  ELSIF (actor=OLD.assignee_id AND OLD.state IN ('open','returned') AND NEW.state='pending_review')
     OR (actor=OLD.reviewer_id AND OLD.state='pending_review' AND NEW.state IN ('approved','returned'))
  THEN RETURN NEW; END IF;
  RAISE insufficient_privilege;
END $guard$;
REVOKE ALL ON FUNCTION torchling_planner.guard_quick_change() FROM PUBLIC;
CREATE OR REPLACE TRIGGER guard_quick_change BEFORE UPDATE OF state,ai_work_id
  ON torchling_planner.quick_work FOR EACH ROW EXECUTE FUNCTION torchling_planner.guard_quick_change();
-- public.bots is physically scoped by app.space_id. Only this narrow projection
-- resolves the signed-in member's authorized resources across those spaces.
CREATE OR REPLACE FUNCTION torchling_planner.eligible_bots()
RETURNS TABLE(id text,name text,resource text,kind text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $bots$
  WITH caller AS (
    SELECT nullif(current_setting('app.org_id',true),'') company,
           nullif(current_setting('app.space_id',true),'') workspace,
           torchling_governance.meeting_actor() actor
  )
  SELECT result.* FROM caller CROSS JOIN LATERAL (
    SELECT b.id,b.name,b."spaceId" resource,
    CASE WHEN h.uid IS NOT NULL THEN CASE WHEN h.main_bot=b.id THEN '私人主 Bot' ELSE '私人副 Bot' END
         WHEN cat.bot IS NOT NULL THEN '公共岗' ELSE '空间 Bot' END kind
    FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=company
    JOIN torchling_governance.visible_workspaces(company,actor) v ON v.id=workspace
    LEFT JOIN torchling_governance.personal_workspaces h ON h.org=company AND h.space=s.id AND h.uid=actor AND b."userId"=actor
    LEFT JOIN torchling_governance.public_bot_catalog cat ON cat.org=company AND cat.bot=b.id AND cat.space=s.id
    WHERE actor IS NOT NULL AND b."archivedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
     AND torchling_governance.bot_access_workspace(company,actor,b.id,s.id)=coalesce(cat.catalog,s.id)
     AND ((cat.bot IS NULL AND (h.uid IS NOT NULL OR
       (s.id=workspace AND (v.kind='project' OR (v.kind='ai-organization' AND b."userId"=actor)))))
     OR (cat.bot IS NOT NULL AND EXISTS (
       SELECT FROM torchling_governance.representative_posts p
       JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=company AND w.kind='bot'
        AND w.state='approved' AND w.result_id=p.bot
       JOIN torchling_governance.public_chat_state st ON st.org=w.org AND st.bot=p.bot AND st.reason IS NULL
       WHERE p.bot=b.id AND (p.recipients IS NULL OR actor=ANY(p.recipients)))))
    ORDER BY (h.main_bot=b.id) DESC NULLS LAST,h.uid NULLS LAST,b.name,b.id
  ) result
$bots$;
REVOKE ALL ON FUNCTION torchling_planner.eligible_bots() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_planner.eligible_bots() TO rakazo_app;
COMMIT;
