-- Online expansion as tlowner. PG15 fast defaults do not rewrite the heap.
-- The partial index still scans the table, under the same bounded timeouts.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog;
DO $install$
BEGIN
  IF current_user <> 'tlowner' OR session_user <> current_user
     OR current_setting('server_version_num')::integer / 10000 <> 15
     OR NOT pg_try_advisory_xact_lock(195326, 7632)
     OR NOT EXISTS (
       SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='torchling_planner' AND n.nspowner=current_user::regrole
       AND c.relname='quick_work' AND c.relowner=current_user::regrole
       AND c.relrowsecurity AND c.relforcerowsecurity)
  THEN RAISE EXCEPTION 'Requires PG15, exclusive tlowner ownership and forced RLS'; END IF;
END $install$;

ALTER TABLE torchling_planner.quick_work ALTER COLUMN due_at DROP NOT NULL;
ALTER TABLE torchling_planner.quick_work
  ADD COLUMN IF NOT EXISTS status_note text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS followup_routine_id text,
  ADD COLUMN IF NOT EXISTS parked_at timestamptz;
CREATE INDEX IF NOT EXISTS quick_work_bot_live_idx
  ON torchling_planner.quick_work (org, space_id, bot_id, updated_at DESC, id)
  WHERE state IN ('open', 'returned') AND parked_at IS NULL AND bot_id IS NOT NULL;
GRANT UPDATE (status_note, followup_routine_id, parked_at, due_at, time_zone, state, updated_at, ai_work_id)
  ON torchling_planner.quick_work TO rakazo_app;

CREATE OR REPLACE FUNCTION torchling_planner.guard_quick_change()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $guard$
DECLARE
  actor text := nullif(current_setting('app.user_id',true),'');
  personal_lightweight boolean := OLD.assignee_id=OLD.reviewer_id AND OLD.ai_work_id IS NULL;
  changed boolean;
BEGIN
  IF ROW(NEW.id,NEW.org,NEW.space_id,NEW.bot_id,NEW.creator_id,NEW.assignee_id,NEW.reviewer_id,
         NEW.request_id,NEW.request_hash,NEW.created_at,NEW.title,NEW.specification,NEW.decision_id)
     IS DISTINCT FROM
     ROW(OLD.id,OLD.org,OLD.space_id,OLD.bot_id,OLD.creator_id,OLD.assignee_id,OLD.reviewer_id,
         OLD.request_id,OLD.request_hash,OLD.created_at,OLD.title,OLD.specification,OLD.decision_id)
  THEN RAISE insufficient_privilege; END IF;

  changed := ROW(NEW.status_note,NEW.parked_at,NEW.due_at,NEW.time_zone)
    IS DISTINCT FROM ROW(OLD.status_note,OLD.parked_at,OLD.due_at,OLD.time_zone);
  IF NEW.ai_work_id IS DISTINCT FROM OLD.ai_work_id THEN
    IF NOT changed AND NEW.followup_routine_id IS NOT DISTINCT FROM OLD.followup_routine_id
       AND actor=OLD.creator_id AND OLD.state IN ('open','returned') AND OLD.state=NEW.state
       AND OLD.ai_work_id IS NULL AND EXISTS (
         SELECT FROM torchling_governance.work_orders w WHERE w.id=NEW.ai_work_id
           AND w.org=OLD.org AND w.space_id=OLD.space_id AND w.creator_id=actor
           AND w.lead_bot_id=OLD.bot_id AND w.reviewer_id=OLD.reviewer_id)
    THEN RETURN NEW; END IF;
  ELSIF NEW.state=OLD.state THEN
    IF actor IN (OLD.creator_id,OLD.assignee_id) AND OLD.state IN ('open','returned')
    THEN RETURN NEW; END IF;
  ELSIF NOT changed AND (NEW.followup_routine_id IS NOT DISTINCT FROM OLD.followup_routine_id
                         OR (personal_lightweight AND NEW.state='approved' AND NEW.followup_routine_id IS NULL)) THEN
    IF (personal_lightweight AND actor=OLD.assignee_id AND
          ((OLD.state IN ('open','returned') AND NEW.state='approved')
           OR (OLD.state='approved' AND NEW.state='open')))
       OR (NOT personal_lightweight AND actor=OLD.assignee_id
           AND OLD.state IN ('open','returned') AND NEW.state='pending_review')
       -- Include pre-upgrade personal submissions already waiting for review.
       OR (actor=OLD.reviewer_id AND OLD.state='pending_review' AND NEW.state IN ('approved','returned'))
    THEN
      IF NEW.state='approved' THEN NEW.followup_routine_id := NULL; END IF;
      RETURN NEW;
    END IF;
  END IF;
  RAISE insufficient_privilege;
END $guard$;
REVOKE ALL ON FUNCTION torchling_planner.guard_quick_change() FROM PUBLIC;
CREATE OR REPLACE TRIGGER guard_quick_change BEFORE UPDATE ON torchling_planner.quick_work
  FOR EACH ROW EXECUTE FUNCTION torchling_planner.guard_quick_change();

-- Validate under a row lock even for direct inserts. Routines carry their org via spaces.
-- An AFTER trigger never cancels on a rejected change or ON CONFLICT DO NOTHING.
CREATE OR REPLACE FUNCTION torchling_planner.quick_followup()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $followup$
BEGIN
  IF TG_OP <> 'DELETE' AND NEW.followup_routine_id IS NOT NULL AND
     (TG_OP='INSERT' OR NEW.followup_routine_id IS DISTINCT FROM OLD.followup_routine_id) THEN
    PERFORM 1 FROM public.routines r
      JOIN public.spaces s ON s.id=r."spaceId" AND s."organizationId"=NEW.org
      JOIN public.bots b ON b.id=r."botId" AND b."spaceId"=s.id AND b."userId"=r."userId"
      WHERE r.id=NEW.followup_routine_id AND r."spaceId"=NEW.space_id AND r."botId"=NEW.bot_id
        AND r."userId"=nullif(current_setting('app.user_id',true),'')
        AND r.active AND r.crons=ARRAY['@once']::text[] AND b."archivedAt" IS NULL
      FOR UPDATE OF r;
    IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  END IF;
  IF TG_OP <> 'INSERT' AND OLD.followup_routine_id IS NOT NULL AND
     (TG_OP='DELETE' OR NEW.followup_routine_id IS DISTINCT FROM OLD.followup_routine_id) THEN
    UPDATE public.routines r SET active=false,"nextRunAt"=NULL,"updatedAt"=clock_timestamp()
      FROM public.spaces s JOIN public.bots b ON b."spaceId"=s.id
      WHERE b.id=r."botId" AND b."userId"=r."userId"
        AND r.id=OLD.followup_routine_id AND s.id=r."spaceId" AND s."organizationId"=OLD.org
        AND r."spaceId"=OLD.space_id AND r."botId"=OLD.bot_id
        AND r."userId" IN (OLD.creator_id,OLD.assignee_id)
        AND r.active AND r.crons=ARRAY['@once']::text[];
  END IF;
  RETURN NULL;
END $followup$;
REVOKE ALL ON FUNCTION torchling_planner.quick_followup() FROM PUBLIC;
CREATE OR REPLACE TRIGGER quick_followup AFTER INSERT OR UPDATE OR DELETE ON torchling_planner.quick_work
  FOR EACH ROW EXECUTE FUNCTION torchling_planner.quick_followup();
COMMIT;
