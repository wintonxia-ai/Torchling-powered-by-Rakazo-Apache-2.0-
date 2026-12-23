-- Independent online increment. Leave installation ledgers unchanged.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
DO $$ BEGIN IF current_user <> 'tlowner' THEN RAISE EXCEPTION 'Install as tlowner'; END IF; END $$;

CREATE TABLE IF NOT EXISTS torchling_governance.thread_boundaries(
 org text NOT NULL,space_id text NOT NULL,uid text NOT NULL,thread_id text NOT NULL REFERENCES public.threads(id) ON DELETE CASCADE,
 bot_id text NOT NULL,generation integer NOT NULL CHECK(generation>0),start_seq integer NOT NULL CHECK(start_seq>=0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),request_id uuid NOT NULL,
 PRIMARY KEY(thread_id,generation), UNIQUE(thread_id,request_id));
ALTER TABLE thread_boundaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE thread_boundaries FORCE ROW LEVEL SECURITY;
REVOKE ALL ON thread_boundaries FROM PUBLIC,rakazo_app;
DROP POLICY IF EXISTS scoped ON thread_boundaries;
CREATE POLICY scoped ON thread_boundaries TO tlowner USING (
 org=current_setting('app.org_id',true) AND space_id=current_setting('app.space_id',true)
 AND uid=nullif(current_setting('app.user_id',true),'') AND current_setting('app.rls_bypass',true)='off');

-- Read projection and command share all ownership checks and the native sequence.
CREATE OR REPLACE FUNCTION torchling_governance.thread_boundary(o text,s text,u text,t text,b text)
RETURNS TABLE(generation int,start_seq int,next_seq int) LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF u IS DISTINCT FROM nullif(current_setting('app.user_id',true),'') OR s IS DISTINCT FROM current_setting('app.space_id',true)
 OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off' THEN RETURN; END IF;
 IF NOT EXISTS(SELECT FROM torchling_governance.personal_workspaces h
 JOIN public.spaces x ON x."organizationId"=o AND x.id=s AND x."pausedAt" IS NULL AND x."deletingAt" IS NULL
 JOIN public.space_members sm ON sm."spaceId"=s AND sm."organizationId"=o AND sm."userId"=u AND sm.role='owner'
 JOIN public.member m ON m."organizationId"=o AND m."userId"=u AND m.role IN ('member','admin','owner')
 JOIN public."user" a ON a.id=u AND a."deactivatedAt" IS NULL
 JOIN public.bots z ON z.id=b AND z."spaceId"=s AND z."userId"=u AND z."archivedAt" IS NULL
 AND z."spawnKey" IS NULL AND z."parentBotId" IS NULL
 WHERE h.uid=u AND h.space=s AND h.org=o AND NOT EXISTS(SELECT FROM public.space_members q WHERE q."spaceId"=s AND q."userId"<>u))
 THEN RETURN; END IF;
 PERFORM set_config('app.org_id',o,true);
 RETURN QUERY SELECT coalesce(d.generation,0),coalesce(d.start_seq,0),th."nextMessageSeq" FROM public.threads th
 LEFT JOIN LATERAL (SELECT * FROM torchling_governance.thread_boundaries f WHERE f.thread_id=th.id AND f.bot_id=b
 ORDER BY f.generation DESC LIMIT 1) d ON true
 WHERE th.id=t AND th."spaceId"=s AND th."userId"=u AND th."botId"=b
 AND th."groupId" IS NULL AND th."helperBotId" IS NULL AND th."externalConversationId" IS NULL;
END $$;
CREATE OR REPLACE FUNCTION torchling_governance.open_topic(o text,s text,u text,t text,b text,r uuid,v int,n int)
RETURNS TABLE(generation int,start_seq int) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE d record;prev torchling_governance.thread_boundaries;
BEGIN
 PERFORM FROM public.threads WHERE id=t AND "spaceId"=s AND "userId"=u AND "botId"=b FOR UPDATE;
 SELECT * INTO d FROM torchling_governance.thread_boundary(o,s,u,t,b);
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO prev FROM torchling_governance.thread_boundaries WHERE thread_id=t AND request_id=r;
 IF FOUND THEN
 IF prev.generation IS DISTINCT FROM v+1 OR prev.start_seq IS DISTINCT FROM n THEN RAISE serialization_failure; END IF;
 RETURN QUERY SELECT prev.generation,prev.start_seq; RETURN;
 END IF;
 IF d.generation IS DISTINCT FROM v OR d.next_seq IS DISTINCT FROM n OR n<=d.start_seq OR EXISTS(
 SELECT FROM public.runs x WHERE (x."threadId"=t OR EXISTS(SELECT FROM public.messages m WHERE m.id=x."sourceMessageId" AND m."threadId"=t))
 AND x.status IN ('queued','leased','running','waiting_input','waiting_takeover') FOR UPDATE)
 THEN RAISE serialization_failure; END IF;
 INSERT INTO torchling_governance.thread_boundaries(org,space_id,uid,thread_id,bot_id,generation,start_seq,request_id)
 VALUES(o,s,u,t,b,v+1,n,r);
 UPDATE public.threads SET "historyCompactionSummary"=NULL,"historyCompactedUpToSeq"=NULL,
 "historyCompactionRetryAfterSeq"=NULL,"historyCompactionGeneration"="historyCompactionGeneration"+1,
 composer_ranges='[]'::jsonb,composer_compaction_source=NULL,composer_compacted_at=NULL WHERE id=t;
 UPDATE public.runs SET checkpoint=NULL WHERE "threadId"=t AND checkpoint IS NOT NULL;
 RETURN QUERY SELECT v+1,n;
END $$;
REVOKE ALL ON FUNCTION thread_boundary(text,text,text,text,text),open_topic(text,text,text,text,text,uuid,int,int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION thread_boundary(text,text,text,text,text),open_topic(text,text,text,text,text,uuid,int,int) TO rakazo_app;

-- A retained reply or retry must not reintroduce a previous topic, including late worker writes.
DROP POLICY IF EXISTS topic_write_guard ON thread_boundaries;
CREATE POLICY topic_write_guard ON thread_boundaries FOR SELECT TO tlowner USING (pg_trigger_depth()>0);
CREATE OR REPLACE FUNCTION torchling_governance.topic_reference() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE t text:=NEW."threadId"; start_at int; born timestamptz; ref text;
BEGIN
 IF t IS NULL THEN RETURN NEW; END IF;
 PERFORM FROM public.threads WHERE id=t FOR SHARE;
 SELECT start_seq,created_at INTO start_at,born FROM torchling_governance.thread_boundaries WHERE thread_id=t
 ORDER BY generation DESC LIMIT 1;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='messages' THEN
  ref:=NEW."replyToMessageId";
  IF NEW.seq<start_at OR EXISTS(SELECT FROM public.runs x WHERE x.id=NEW."runId" AND x."createdAt"<born)
  THEN RAISE serialization_failure; END IF;
 ELSE
  ref:=NEW."sourceMessageId";
  IF EXISTS(SELECT FROM public.runs x WHERE x.id=NEW."retryOfRunId" AND x."createdAt"<born)
  THEN RAISE serialization_failure; END IF;
 END IF;
 IF ref IS NOT NULL AND NOT EXISTS(SELECT FROM public.messages m WHERE m.id=ref AND m."threadId"=t AND m.seq>=start_at)
 THEN RAISE serialization_failure; END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION topic_reference() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER topic_reference BEFORE INSERT ON public.messages FOR EACH ROW
 WHEN (NEW."replyToMessageId" IS NOT NULL OR NEW."runId" IS NOT NULL) EXECUTE FUNCTION topic_reference();
CREATE OR REPLACE TRIGGER topic_reference BEFORE INSERT ON public.runs FOR EACH ROW
 WHEN (NEW."sourceMessageId" IS NOT NULL OR NEW."retryOfRunId" IS NOT NULL) EXECUTE FUNCTION topic_reference();

-- Native clear emits this event in its own cancellation transaction.
CREATE OR REPLACE FUNCTION torchling_governance.clear_topic_cursor() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE o text; who text:=current_setting('app.user_id',true);
BEGIN
 SELECT org INTO o FROM torchling_governance.personal_workspaces WHERE space=NEW."spaceId" AND uid=who;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT FROM torchling_governance.thread_boundary(o,NEW."spaceId",who,NEW."threadId",NEW."botId"))
 THEN RAISE insufficient_privilege; END IF;
 DELETE FROM torchling_governance.thread_boundaries WHERE thread_id=NEW."threadId";
 UPDATE public.threads SET "historyCompactionRetryAfterSeq"=NULL,composer_ranges='[]'::jsonb,
 composer_compaction_source=NULL,composer_compacted_at=NULL WHERE id=NEW."threadId";
 UPDATE public.runs SET checkpoint=NULL WHERE "threadId"=NEW."threadId" AND checkpoint IS NOT NULL;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clear_topic_cursor() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER clear_topic_cursor AFTER INSERT ON public.events FOR EACH ROW
 WHEN (NEW.type='thread.cleared') EXECUTE FUNCTION clear_topic_cursor();
COMMIT;
