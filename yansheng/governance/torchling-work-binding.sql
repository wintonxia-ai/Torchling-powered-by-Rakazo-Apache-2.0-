-- Apply after torchling-work.sql v2, only in the isolated environment.
BEGIN;
SET LOCAL lock_timeout='1s';

-- An issued ticket is immutable. The unique second row is its one consumption.
CREATE TABLE IF NOT EXISTS torchling_governance.work_binding_tickets (
  id uuid PRIMARY KEY, ticket_digest text NOT NULL UNIQUE CHECK (ticket_digest ~ '^[a-f0-9]{64}$'),
  org text NOT NULL, space_id text NOT NULL, creator_id text NOT NULL,
  work_id uuid NOT NULL, revision int NOT NULL CHECK (revision>0), bot_id text NOT NULL,
  thread_id text NOT NULL CHECK (left(thread_id,4)<>'tlt_'),
  group_id text CHECK (left(group_id,4)<>'tlg_'),
  client_nonce uuid NOT NULL, text_digest text NOT NULL CHECK (text_digest ~ '^[a-f0-9]{64}$'),
  confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(org,space_id,thread_id,client_nonce),
  FOREIGN KEY(org,space_id,work_id,bot_id,creator_id)
    REFERENCES torchling_governance.work_assignments(org,space_id,work_id,bot_id,granted_by)
);
CREATE TABLE IF NOT EXISTS torchling_governance.work_run_bindings (
  ticket_id uuid PRIMARY KEY REFERENCES torchling_governance.work_binding_tickets(id),
  org text NOT NULL, space_id text NOT NULL, creator_id text NOT NULL,
  run_id text UNIQUE NOT NULL REFERENCES torchling_governance.work_run_grants(run_id),
  task_id text UNIQUE NOT NULL, message_id text UNIQUE NOT NULL,
  bound_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['work_binding_tickets','work_run_bindings'] LOOP
    EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY',t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='torchling_governance'
                   AND tablename=t AND policyname='binding_owner') THEN
      EXECUTE format('CREATE POLICY binding_owner ON torchling_governance.%I USING
        (space_id=nullif(current_setting(''app.space_id'',true),'''')
         AND creator_id=nullif(current_setting(''app.user_id'',true),''''))',t);
    END IF;
    EXECUTE format('CREATE OR REPLACE TRIGGER immutable_binding BEFORE UPDATE OR DELETE OR TRUNCATE
      ON torchling_governance.%I FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.reject_event_change()',t);
  END LOOP;
END;
$$;
REVOKE ALL ON torchling_governance.work_binding_tickets,torchling_governance.work_run_bindings FROM PUBLIC;
GRANT SELECT,INSERT ON torchling_governance.work_binding_tickets,torchling_governance.work_run_bindings TO rakazo_app;

-- One locking check for confirmation, native send and successful completion.
-- The caller is the database tenant, never a parameter supplied by a client.
CREATE OR REPLACE FUNCTION torchling_governance.work_binding_scope(
  p_org text,p_space text,p_work uuid,p_revision int,p_bot text,p_thread text,p_group text,p_min int
) RETURNS TABLE(creator_name text,bot_name text,reviewer_id text,reviewer_name text,
                criteria_version int,previous_id uuid,batch_no int)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  caller text := nullif(current_setting('app.user_id',true),'');
  w torchling_governance.work_orders%ROWTYPE;
BEGIN
  IF caller IS NULL OR p_space IS DISTINCT FROM nullif(current_setting('app.space_id',true),'')
    OR left(p_thread,4)='tlt_' OR left(p_group,4)='tlg_' THEN RETURN; END IF;
  SELECT o.* INTO w FROM torchling_governance.work_orders o
    WHERE o.org=p_org AND o.space_id=p_space AND o.creator_id=caller AND o.id=p_work
      AND o.revision=p_revision AND o.lead_bot_id=p_bot AND o.state IN ('open','returned')
    FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_group IS NULL THEN
    IF w.thread_id IS NOT NULL THEN RETURN; END IF;
    PERFORM 1 FROM public.threads t WHERE t.id=p_thread AND t."spaceId"=p_space
      AND t."botId"=p_bot AND t."groupId" IS NULL AND t."externalConversationId" IS NULL
      AND t."helperBotId" IS NULL FOR SHARE;
  ELSE
    IF w.thread_id IS DISTINCT FROM p_thread OR left(w.message_id,4)='tlm_' THEN RETURN; END IF;
    PERFORM 1 FROM public.threads t
      JOIN public.chat_groups g ON g.id=t."groupId" AND g."spaceId"=t."spaceId"
      JOIN public.messages m ON m."threadId"=t.id AND m.id=w.message_id AND m.role IN ('user','bot')
      WHERE t.id=p_thread AND t."spaceId"=p_space AND t."userId"=caller
        AND g.id=p_group AND g."userId"=caller AND g."archivedAt" IS NULL
        AND t."botId" IS NULL AND t."externalConversationId" IS NULL AND t."helperBotId" IS NULL
      FOR SHARE OF g,t,m;
  END IF;
  IF NOT FOUND THEN RETURN; END IF;
  batch_no := 1;
  IF w.state='returned' THEN
    SELECT d.batch_no+1 INTO batch_no FROM torchling_governance.work_deliveries d
      JOIN torchling_governance.work_reviews r ON r.delivery_id=d.id AND r.work_id=d.work_id
        AND r.org=d.org AND r.space_id=d.space_id AND r.criteria_version=d.criteria_version
      WHERE d.id=w.current_delivery_id AND d.work_id=w.id AND d.org=p_org AND d.space_id=p_space
        AND d.criteria_version=w.criteria_version AND r.decision='return';
    IF NOT FOUND THEN RETURN; END IF;
  END IF;
  RETURN QUERY WITH choices AS MATERIALIZED (
    SELECT * FROM torchling_governance.work_bot_choices(p_org,p_space,p_group)
  )
    SELECT h.name,b.name,w.reviewer_id,w.reviewer_name,w.criteria_version,w.current_delivery_id,batch_no
    FROM torchling_governance.work_assignments a
    JOIN choices b ON b.id=a.bot_id AND b.authority=a.authority AND b.authority<>'catalog'
      AND a.ai_org_id IS NOT DISTINCT FROM b.ai_org_id
      AND a.leader_revision IS NOT DISTINCT FROM b.leader_revision
    JOIN torchling_governance.work_people(p_org,p_space,caller) h ON h.id=caller
    JOIN torchling_governance.work_people(p_org,p_space,w.reviewer_id) v ON v.id=w.reviewer_id
    WHERE a.org=p_org AND a.space_id=p_space AND a.work_id=w.id AND a.bot_id=p_bot AND a.granted_by=caller
      AND (p_group IS NULL OR (SELECT count(*) FROM choices)>=greatest(2,p_min));
END;
$$;
REVOKE ALL ON FUNCTION torchling_governance.work_binding_scope(text,text,uuid,int,text,text,text,int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.work_binding_scope(text,text,uuid,int,text,text,text,int) TO rakazo_app;

-- Legacy grants alone must never satisfy the Bot write path, even via the
-- older server entry point. The completion transaction also sets a local proof.
CREATE OR REPLACE FUNCTION torchling_governance.require_work_binding()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF current_setting('app.work_binding',true) IS DISTINCT FROM NEW.request_id::text OR NOT EXISTS (
    SELECT 1 FROM torchling_governance.work_run_bindings b
    JOIN torchling_governance.work_binding_tickets t ON t.id=b.ticket_id
    JOIN torchling_governance.work_run_grants g ON g.run_id=b.run_id AND g.task_id=b.task_id
    JOIN torchling_governance.work_orders w ON w.id=t.work_id AND w.revision=t.revision
    WHERE b.run_id=NEW.run_id AND b.ticket_id=NEW.request_id AND b.org=NEW.org AND b.space_id=NEW.space_id
      AND b.creator_id=NEW.delegated_by_user_id AND t.org=b.org AND t.space_id=b.space_id
      AND t.creator_id=b.creator_id AND t.bot_id=NEW.submitter_id AND t.work_id=NEW.work_id
      AND g.org=b.org AND g.space_id=b.space_id AND g.granted_by=b.creator_id
      AND g.work_id=t.work_id AND g.bot_id=t.bot_id AND g.revision=t.revision
      AND b.bound_at>=t.confirmed_at AND b.bound_at<t.confirmed_at+interval '5 minutes'
      AND clock_timestamp()<b.bound_at+interval '1 hour'
  ) THEN RAISE EXCEPTION 'Missing current work binding' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION torchling_governance.require_work_binding() FROM PUBLIC;
CREATE OR REPLACE TRIGGER require_work_binding BEFORE INSERT ON torchling_governance.work_deliveries
  FOR EACH ROW WHEN (NEW.submitter_is_bot) EXECUTE FUNCTION torchling_governance.require_work_binding();
COMMIT;
