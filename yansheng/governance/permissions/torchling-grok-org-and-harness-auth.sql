-- Apply after bot-skill-overrides, workbench and local-orca-runtime. Run as the governance owner.
BEGIN;
SET LOCAL lock_timeout='4s';
CREATE TABLE IF NOT EXISTS torchling_governance.org_permissions (
 org text NOT NULL, space_id text NOT NULL REFERENCES public.spaces ON DELETE CASCADE,
 review_mode text NOT NULL CHECK(review_mode IN ('auto_review','run_all')),
 ask_first_rules jsonb NOT NULL, never_ask_rules jsonb NOT NULL, never_ask_connectors jsonb NOT NULL,
 revision int NOT NULL, PRIMARY KEY(org,space_id));
CREATE TABLE IF NOT EXISTS torchling_governance.harness_auth (
 binding uuid PRIMARY KEY REFERENCES torchling_governance.bot_device_binding(id),
 review_mode text NOT NULL CHECK(review_mode IN ('ask_first','inherit_auto_review','terminal_run_all')),
 ask_first_rules jsonb NOT NULL, never_ask_rules jsonb NOT NULL, revision int NOT NULL);
CREATE TABLE IF NOT EXISTS torchling_governance.harness_reviews (
 attempt uuid PRIMARY KEY REFERENCES torchling_governance.execution_attempt(id), binding uuid NOT NULL,
 work_id uuid NOT NULL, work_revision int NOT NULL, pin jsonb NOT NULL, decision text NOT NULL CHECK(decision IN ('pending','approved','rejected','automatic')),
 actor text, changed_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE torchling_governance.harness_reviews ADD COLUMN IF NOT EXISTS operation_hash bytea;
CREATE TABLE IF NOT EXISTS torchling_governance.composer_events (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org text NOT NULL, space_id text NOT NULL, actor text NOT NULL,
 bot text, action text NOT NULL, detail jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS torchling_governance.teach_task_drafts (
 id uuid PRIMARY KEY, org text NOT NULL, space_id text NOT NULL, bot text NOT NULL REFERENCES public.bots ON DELETE CASCADE,
 actor text NOT NULL, capture_source text NOT NULL CHECK(capture_source IN ('chat_teach','local_runtime_trace')),
 runtime_trace jsonb, draft jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 confirmed_at timestamptz, content text, version text);
ALTER TABLE torchling_governance.org_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.harness_auth ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.harness_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.composer_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.teach_task_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.org_permissions,torchling_governance.harness_auth,
 torchling_governance.harness_reviews,torchling_governance.composer_events,torchling_governance.teach_task_drafts FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER immutable_composer_events BEFORE UPDATE OR DELETE OR TRUNCATE ON torchling_governance.composer_events
 FOR EACH STATEMENT EXECUTE FUNCTION torchling_governance.reject_event_change();

-- A DM belongs to its member. Native threads retain the platform's encrypted summary fields.
ALTER TABLE torchling_governance.bot_dm ADD COLUMN IF NOT EXISTS rolling_summary text,
 ADD COLUMN IF NOT EXISTS compacted_seq bigint, ADD COLUMN IF NOT EXISTS compacted_at timestamptz;
ALTER TABLE torchling_governance.workbench_turns ADD COLUMN IF NOT EXISTS rolling_summary text,
 ADD COLUMN IF NOT EXISTS compacted_at timestamptz;
ALTER TABLE public.threads ADD COLUMN IF NOT EXISTS composer_compacted_at timestamptz;


ALTER TABLE public.threads ADD COLUMN IF NOT EXISTS composer_compaction_source text,
 ADD COLUMN IF NOT EXISTS composer_ranges jsonb NOT NULL DEFAULT '[]';
ALTER TABLE torchling_governance.bot_dm ADD COLUMN IF NOT EXISTS compaction_source text;
ALTER TABLE torchling_governance.workbench_turns ADD COLUMN IF NOT EXISTS compaction_source text;

-- The native rolling writer and the composer share this cursor. Stamp provenance
-- within the same write, and retain previous intervals across subsequent batches.
CREATE OR REPLACE FUNCTION torchling_governance.track_composer_source()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE origin text;
BEGIN
 IF NEW."historyCompactionSummary" IS NULL OR NEW."historyCompactedUpToSeq" IS NULL THEN
  NEW.composer_compaction_source:=NULL;
  NEW.composer_compacted_at:=NULL;
  NEW.composer_ranges:='[]';
 ELSIF NEW."historyCompactionGeneration" IS DISTINCT FROM OLD."historyCompactionGeneration"
  OR NEW."historyCompactionSummary" IS DISTINCT FROM OLD."historyCompactionSummary" THEN
  origin:=CASE WHEN current_setting('app.composer_manual',true)=NEW.id THEN 'manual' ELSE 'auto' END;
  NEW.composer_compacted_at:=clock_timestamp();
  NEW.composer_compaction_source:=origin;
  NEW.composer_ranges:=coalesce(OLD.composer_ranges,'[]')||jsonb_build_array(jsonb_build_object(
   'through',NEW."historyCompactedUpToSeq",'source',origin,'generation',NEW."historyCompactionGeneration"));
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER track_composer_source BEFORE UPDATE OF "historyCompactionSummary","historyCompactedUpToSeq"
 ON public.threads FOR EACH ROW EXECUTE FUNCTION torchling_governance.track_composer_source();

-- Use invoker privileges so the same helper works with or without the W4-5 ledger.
CREATE OR REPLACE FUNCTION torchling_governance.composer_omissions(o text,u text,b text,ch text,conv text)
RETURNS text[] LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE ids text[];
BEGIN
 IF to_regclass('torchling_governance.workbench_exclusions') IS NOT NULL THEN
  EXECUTE 'SELECT array_agg(i ORDER BY i) FROM torchling_governance.workbench_exclusions x CROSS JOIN LATERAL unnest(x.entries) i
    WHERE org=$1 AND uid=$2 AND bot=$3 AND conversation=$4 AND channel=$5 AND excluded' INTO ids USING o,u,b,conv,ch;
 END IF;
 RETURN coalesce(ids,'{}');
END $$;
REVOKE ALL ON FUNCTION torchling_governance.composer_omissions(text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.composer_omissions(text,text,text,text,text) TO rakazo_app;

-- W4-5 already invalidates native thread summaries. A service or supervision
-- topic change must also discard summaries that may contain its previous text.
CREATE OR REPLACE FUNCTION torchling_governance.invalidate_composer_summary()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.channel='service' THEN
  UPDATE torchling_governance.bot_dm SET rolling_summary=NULL,compaction_source=NULL,compacted_at=NULL,compacted_seq=NULL
   WHERE id::text=NEW.conversation AND org=NEW.org AND bot=NEW.bot AND member_id=NEW.uid;
 ELSIF NEW.channel='supervision' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.conversation,7));
  UPDATE torchling_governance.workbench_turns SET rolling_summary=NULL,compaction_source=NULL,compacted_at=NULL
   WHERE assignment=NEW.conversation AND org=NEW.org AND bot=NEW.bot AND uid=NEW.uid AND compacted_at IS NOT NULL;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.invalidate_composer_summary() FROM PUBLIC;
DO $$
BEGIN
 IF to_regclass('torchling_governance.workbench_exclusions') IS NOT NULL THEN
  EXECUTE 'CREATE OR REPLACE TRIGGER invalidate_composer_summary AFTER INSERT OR UPDATE ON torchling_governance.workbench_exclusions
   FOR EACH ROW EXECUTE FUNCTION torchling_governance.invalidate_composer_summary()';
 END IF;
END $$;

-- Re-resolve the employee, live audience, physical Bot space and policy space for every operation.
CREATE OR REPLACE FUNCTION torchling_governance.composer_command(sid text,b text,requested text,cmd jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE e record; o text; u text; s text; logical text; k text; manage boolean; editor boolean; owner_id text;
 act text:=cmd->>'action'; a torchling_governance.bot_device_binding%ROWTYPE; host text;
 policy jsonb; terminal jsonb; devices jsonb; people jsonb; files jsonb; plugins jsonb;
 did uuid; doc jsonb; body text; ver text; rev int; conv text; response jsonb; home text; topic_ids text[]; service uuid; changed timestamptz; measured jsonb;
BEGIN
 SELECT * INTO e FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR session_user<>'rakazo_app' THEN RETURN NULL; END IF;
 o:=e.org_id; u:=e.user_id; home:=e.scope_id;
 IF act='resolve' THEN
  conv:=cmd->>'conversation';
  SELECT jsonb_build_object('channel','thread','botId',t."botId") INTO response FROM public.threads t
   WHERE t.id=conv AND t."userId"=u AND t."botId" IS NOT NULL AND t."groupId" IS NULL;
  IF FOUND THEN RETURN response; END IF;
  SELECT jsonb_build_object('channel','service','botId',d.bot) INTO response FROM torchling_governance.bot_dm d WHERE d.id::text=conv AND d.org=o AND d.member_id=u;
  IF FOUND THEN RETURN response; END IF;
  SELECT jsonb_build_object('channel','supervision','botId',t.bot) INTO response FROM torchling_governance.workbench_targets(o,sid) t WHERE t.assignment=conv;
  RETURN response;
 END IF;
 IF b IS NULL THEN
  -- The scope comes from the authenticated company. Never redirect a stale space URL.
  IF act NOT IN ('read','org') OR cmd->>'company' IS DISTINCT FROM o THEN RETURN NULL; END IF;
  SELECT c.shared INTO logical FROM torchling_governance.company_workspaces c
    WHERE c.org=o AND c.shared=requested;
  IF NOT FOUND OR (act='org' AND e.admin IS NOT TRUE) THEN RETURN NULL; END IF;
 ELSE
  IF act='org' THEN RETURN NULL; END IF;
  SELECT x."spaceId",x."userId",torchling_governance.bot_access_workspace(o,u,b,x."spaceId")
    INTO s,owner_id,logical FROM public.bots x WHERE x.id=b AND x."archivedAt" IS NULL AND x."parentBotId" IS NULL FOR SHARE;
  IF logical IS NULL OR (requested IS NOT NULL AND logical<>requested) THEN RETURN NULL; END IF;
 END IF;
 SELECT v.kind INTO k FROM torchling_governance.visible_workspaces(o,u) v WHERE v.id=logical;
 IF k IS NULL OR (b IS NULL AND k<>'shared') THEN RETURN NULL; END IF;
 manage:=CASE k
  WHEN 'private' THEN EXISTS(SELECT FROM torchling_governance.personal_workspaces p WHERE p.org=o AND p.space=logical AND p.uid=u)
  WHEN 'ai-organization' THEN EXISTS(SELECT FROM torchling_governance.ai_organizations i WHERE i.org=o AND i.space_id=logical AND i.owner_id=u)
  WHEN 'project' THEN e.admin OR torchling_governance.t47_current_lead(o,logical)
  ELSE e.admin END;
 IF b IS NOT NULL THEN
  IF (k='private' AND owner_id<>u) OR (k='shared' AND NOT EXISTS(SELECT FROM torchling_governance.public_bot_catalog x
    WHERE x.org=o AND x.bot=b AND x.catalog=logical AND x.space=s)) THEN RETURN NULL; END IF;
  editor:=manage OR (k='shared' AND EXISTS(SELECT FROM torchling_governance.representative_posts p
    JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=o AND w.state='approved'
    WHERE p.bot=b AND w.result_id=b AND w.applicant=u));
  SELECT t.* INTO a FROM torchling_governance.bot_device_binding t JOIN public.user_devices d ON d.id=t.device_id
    AND d."userId"=t.user_id AND d."revokedAt" IS NULL
    WHERE t.org=o AND t.space_id=s AND t.bot_id=b AND t.ends_at IS NULL AND t.starts_at<=now() FOR SHARE OF t,d;
  SELECT d.name INTO host FROM public.user_devices d WHERE d.id=a.device_id;
  SELECT d.id INTO service FROM torchling_governance.bot_dm d WHERE d.org=o AND d.bot=b AND d.member_id=u;
 END IF;
 IF act IN ('terminal','decide') AND (editor IS NOT TRUE OR a.id IS NULL OR (cmd->>'binding')::uuid IS DISTINCT FROM a.id) THEN RETURN NULL; END IF;
 IF act IN ('org','terminal') AND (cmd->>'revision')::int>0 AND NOT
 ((act='org' AND EXISTS(SELECT FROM torchling_governance.org_permissions r WHERE r.org=o AND r.space_id=logical))
 OR (act='terminal' AND EXISTS(SELECT FROM torchling_governance.harness_auth r WHERE r.binding=a.id))) THEN
   IF (act='org' AND manage) OR (act='terminal' AND editor) THEN RETURN '{"conflict":true}'; END IF;
   RETURN NULL;
 END IF;
 IF act='org' THEN
  IF e.admin IS NOT TRUE OR k<>'shared' OR b IS NOT NULL THEN RETURN NULL; END IF;
  INSERT INTO torchling_governance.org_permissions AS x VALUES(o,logical,cmd->>'mode',cmd->'ask',cmd->'never',cmd->'connectors',1)
  ON CONFLICT(org,space_id) DO UPDATE SET review_mode=excluded.review_mode,ask_first_rules=excluded.ask_first_rules,
   never_ask_rules=excluded.never_ask_rules,never_ask_connectors=excluded.never_ask_connectors,revision=x.revision+1
  WHERE x.revision=(cmd->>'revision')::int;
  IF NOT FOUND THEN RETURN '{"conflict":true}'; END IF;
 ELSIF act IN ('terminal','decide') THEN
  IF act='terminal' THEN
   INSERT INTO torchling_governance.harness_auth AS x VALUES(a.id,cmd->>'mode',cmd->'ask',cmd->'never',1)
   ON CONFLICT(binding) DO UPDATE SET review_mode=excluded.review_mode,ask_first_rules=excluded.ask_first_rules,
    never_ask_rules=excluded.never_ask_rules,revision=x.revision+1 WHERE x.revision=(cmd->>'revision')::int;
  ELSE
   UPDATE torchling_governance.harness_reviews j SET decision=cmd->>'decision',actor=u,changed_at=clock_timestamp()
   FROM torchling_governance.execution_attempt x JOIN torchling_governance.execution_route r ON r.id=x.route_id
    JOIN torchling_governance.work_orders w ON w.id=x.work_id
   WHERE j.binding=a.id AND j.attempt=(cmd->>'attempt')::uuid AND j.decision='pending'
    AND x.id=j.attempt AND x.binding_id=a.id AND x.binding_version=a.binding_version AND x.bot_id=b
    AND w.id=j.work_id AND w.revision=j.work_revision AND w.org=o AND w.space_id=s AND r.state='active'
    AND j.changed_at>clock_timestamp()-interval '30 minutes' AND j.operation_hash IS NOT NULL;
   IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;
  IF NOT FOUND THEN RETURN '{"conflict":true}'; END IF;
 ELSIF act IN ('teach','load','confirm') THEN
  IF b IS NULL THEN RETURN NULL; END IF;
  did:=(cmd->>'id')::uuid;
  IF act='teach' THEN
   INSERT INTO torchling_governance.teach_task_drafts(id,org,space_id,bot,actor,capture_source,runtime_trace,draft)
    VALUES(did,o,s,b,u,cmd->>'captureSource',cmd->'runtimeTrace',cmd->'draft');
   RETURN jsonb_build_object('id',did,'canEdit',editor);
  END IF;
  IF editor IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT t.draft INTO doc FROM torchling_governance.teach_task_drafts t WHERE t.id=did AND t.org=o AND t.space_id=s
    AND t.actor=u AND t.bot=b AND t.confirmed_at IS NULL AND t.created_at>now()-interval '24 hours' FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"conflict":true}'; END IF;
  IF act='load' THEN RETURN doc; END IF;
  doc:=doc||jsonb_build_object('name',cmd->>'name','steps',cmd->'steps');
  body:=cmd->>'content'; ver:=encode(sha256(convert_to(body,'UTF8')),'hex');
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(o,s,b)::text,0));
  SELECT coalesce(max(revision),0)+1 INTO rev FROM torchling_governance.bot_skill_bindings WHERE org=o AND space_id=s AND bot_id=b;
  UPDATE torchling_governance.teach_task_drafts SET confirmed_at=now(),draft=doc,content=body,version=ver WHERE id=did;
  INSERT INTO torchling_governance.bot_skill_bindings(org,space_id,user_id,bot_id,skill,version,source_kind,bind_kind,state,revision)
   VALUES(o,s,u,b,did::text,ver,'trained','direct','enabled',rev);
  INSERT INTO torchling_governance.bot_skill_events(org,space_id,bot_id,skill,version,action,actor_id,revision)
   VALUES(o,s,b,did::text,ver,'mount',u,rev);
  RETURN jsonb_build_object('skill',did,'name',doc->>'name','version',ver);
 END IF;
 IF act IN ('org','terminal','decide') THEN
  INSERT INTO torchling_governance.composer_events(org,space_id,bot,actor,action,detail) VALUES(o,logical,b,u,act,cmd);
 END IF;
 IF act='context' OR act='compact' THEN
  conv:=cmd->>'conversation';
  IF act='compact' THEN
   IF cmd->>'channel'='service' THEN PERFORM FROM torchling_governance.bot_dm WHERE id=service FOR UPDATE;
   ELSIF cmd->>'channel'='supervision' THEN PERFORM pg_advisory_xact_lock(hashtextextended(conv,7)); END IF;
  END IF;
  topic_ids:=torchling_governance.composer_omissions(o,u,b,cmd->>'channel',conv);
  IF to_regclass('torchling_governance.workbench_exclusions') IS NOT NULL THEN
   EXECUTE 'SELECT max(changed_at) FROM torchling_governance.workbench_exclusions
    WHERE org=$1 AND uid=$2 AND bot=$3 AND conversation=$4 AND channel=$5'
    INTO changed USING o,u,b,conv,cmd->>'channel';
  END IF;
  IF act='compact' AND (to_jsonb(topic_ids) IS DISTINCT FROM cmd->'exclusions'
   OR changed IS DISTINCT FROM (cmd->>'epoch')::timestamptz) THEN RETURN '{"conflict":true}'; END IF;
  IF cmd->>'channel'='service' AND service::text=conv THEN
   IF act='compact' THEN
    UPDATE torchling_governance.bot_dm d SET compaction_source='manual',rolling_summary=cmd->>'summary',compacted_seq=(cmd->>'through')::bigint,compacted_at=clock_timestamp()
     WHERE d.id=service AND d.compacted_seq IS NOT DISTINCT FROM (cmd->>'expected')::bigint
     AND EXISTS(SELECT FROM torchling_governance.bot_dm_turn x WHERE x.conversation=service AND x.state='done' AND x.seq=(cmd->>'through')::bigint);
    IF NOT FOUND THEN RETURN '{"conflict":true}'; END IF;
   END IF;
   SELECT jsonb_build_object('summary',d.rolling_summary,'through',d.compacted_seq::text,'at',d.compacted_at,'source',d.compaction_source,
    'topicSources',(SELECT jsonb_object_agg(x.seq::text,coalesce(d.compaction_source,'auto')) FROM torchling_governance.bot_dm_turn x WHERE x.conversation=d.id AND x.seq<=d.compacted_seq AND NOT x.seq::text=ANY(topic_ids)),
    'turns',(SELECT jsonb_agg(v ORDER BY v.ord) FROM (SELECT t.seq AS ord,t.seq::text AS id,t.prompt,t.answer FROM torchling_governance.bot_dm_turn t
     WHERE t.conversation=service AND t.state='done' AND (d.compacted_seq IS NULL OR t.seq>d.compacted_seq)
     AND NOT (t.seq::text=ANY(coalesce(topic_ids,'{}'))) ORDER BY t.seq DESC LIMIT 24) v)) INTO response
    FROM torchling_governance.bot_dm d WHERE d.id=service;
  ELSIF cmd->>'channel'='supervision' AND EXISTS(SELECT FROM torchling_governance.workbench_targets(o,sid) t
    WHERE t.assignment=conv AND t.bot=b AND t.space=s) THEN
   PERFORM pg_advisory_xact_lock(hashtextextended(conv,7));
   IF act='compact' THEN
    UPDATE torchling_governance.workbench_turns t SET compaction_source='manual',rolling_summary=cmd->>'summary',compacted_at=clock_timestamp()
    WHERE t.org=o AND t.uid=u AND t.bot=b AND t.assignment=conv AND t.id=(cmd->>'through')::uuid AND t.state='done'
     AND (SELECT j.id::text FROM torchling_governance.workbench_turns j WHERE j.org=o AND j.uid=u AND j.bot=b
      AND j.assignment=conv AND j.compacted_at IS NOT NULL ORDER BY j.compacted_at DESC LIMIT 1) IS NOT DISTINCT FROM (cmd->>'expected');
    IF NOT FOUND THEN RETURN '{"conflict":true}'; END IF;
   END IF;
   SELECT jsonb_build_object('summary',t.rolling_summary,'through',t.id,'at',t.compacted_at,'source',t.compaction_source,
    'topicSources',(SELECT jsonb_object_agg(x.id::text,coalesce(t.compaction_source,'auto')) FROM torchling_governance.workbench_turns x
     WHERE x.org=o AND x.uid=u AND x.bot=b AND x.assignment=conv AND x.created_at<=t.created_at AND NOT x.id::text=ANY(topic_ids))) INTO response FROM torchling_governance.workbench_turns t
    WHERE t.org=o AND t.uid=u AND t.bot=b AND t.assignment=conv AND t.compacted_at IS NOT NULL ORDER BY t.compacted_at DESC LIMIT 1;
   response:=coalesce(response,'{}');
  ELSIF cmd->>'channel'='thread' AND EXISTS(SELECT FROM public.threads t WHERE t.id=conv AND t."userId"=u AND t."botId"=b
    AND t."spaceId"=s AND t."groupId" IS NULL AND t."externalConversationId" IS NULL AND t."helperBotId" IS NULL) THEN
   SELECT jsonb_build_object('at',t.composer_compacted_at,'source',t.composer_compaction_source,
    'topicSources',(SELECT jsonb_object_agg(m.id,coalesce((
     SELECT range_data->>'source' FROM jsonb_array_elements(t.composer_ranges) range_data
     WHERE m.seq<=(range_data->>'through')::int ORDER BY (range_data->>'through')::int LIMIT 1),'auto'))
     FROM public.messages m WHERE m."threadId"=conv AND m.role='user' AND NOT m.id=ANY(topic_ids) AND m.seq<=t."historyCompactedUpToSeq"))
   INTO response FROM public.threads t WHERE t.id=conv;
  ELSE RETURN NULL; END IF;
  -- The last answer request measures context. Summing setup, answer and tool requests double counts history.
  SELECT jsonb_build_object('provider',v.provider,'model',v.model,'at',v."createdAt" AT TIME ZONE 'UTC',
    'promptTokens',coalesce(v."inputTokens",0)+coalesce(v."cacheReadTokens",0)+coalesce(v."cacheWriteTokens",0),
    'totalTokens',coalesce(nullif(v."totalTokens",0),v."inputTokens"+v."outputTokens"+coalesce(v."cacheReadTokens",0)+coalesce(v."cacheWriteTokens",0)))
  INTO measured FROM public.usage_records v
  WHERE v."spaceId"=s AND v."userId"=u AND v."botId"=b AND v."operationKind"='answer' AND v."usageSource"='provider-reported-via-pi'
   AND (v."createdAt" AT TIME ZONE 'UTC')>coalesce(greatest(changed,(response->>'at')::timestamptz),'-infinity')
   AND CASE cmd->>'channel'
    WHEN 'thread' THEN EXISTS(SELECT FROM public.runs r WHERE r.id=v."runId" AND r."userId"=u AND r."threadId"=conv AND r."botId"=b AND r.status='completed')
    WHEN 'service' THEN EXISTS(SELECT FROM torchling_governance.bot_dm_turn x WHERE x.conversation=service AND x.state='done' AND v."runId"=conv||':'||x.seq)
    WHEN 'supervision' THEN EXISTS(SELECT FROM torchling_governance.workbench_turns x WHERE x.org=o AND x.uid=u AND x.bot=b AND x.assignment=conv AND x.state='done'
     AND v."operationId"='workbench:'||x.id) ELSE false END
   ORDER BY v."createdAt" DESC,v.id DESC LIMIT 1;
  RETURN response||jsonb_build_object('excluded',topic_ids,'epoch',changed,'usage',measured);
 END IF;
 -- Historical per-space rows stay inert. Private Bots inherit restrictions only.
 SELECT jsonb_build_object('mode',CASE WHEN k='private' THEN 'auto_review' ELSE x.review_mode END,
  'ask',x.ask_first_rules,'never',CASE WHEN k='private' THEN '[]'::jsonb ELSE x.never_ask_rules END,
  'connectors',CASE WHEN k='private' THEN '[]'::jsonb ELSE x.never_ask_connectors END,'revision',x.revision)
  INTO policy FROM torchling_governance.company_workspaces c
  JOIN torchling_governance.org_permissions x ON x.org=c.org AND x.space_id=c.shared WHERE c.org=o;
 IF b IS NULL THEN
  -- Offer connector types, never another employee's account labels or device names.
  SELECT jsonb_agg(DISTINCT x."connectorId") INTO plugins FROM public.connections x
   JOIN torchling_governance.visible_workspaces(o,u) v ON v.id=x."spaceId"
   WHERE x."userId"=u AND x.status='connected';
  SELECT jsonb_agg(DISTINCT d.name) INTO devices FROM torchling_governance.bot_device_binding t
   JOIN public.user_devices d ON d.id=t.device_id AND d."userId"=t.user_id AND d."revokedAt" IS NULL
   JOIN public.bots bot ON bot.id=t.bot_id AND bot."spaceId"=t.space_id AND bot."archivedAt" IS NULL
   WHERE t.org=o AND t.user_id=u AND t.starts_at<=now() AND t.ends_at IS NULL
     AND torchling_governance.bot_access_workspace(o,u,t.bot_id,t.space_id) IS NOT NULL;
 ELSE
  SELECT jsonb_agg(DISTINCT coalesce(nullif(x."displayName",''),x."connectorId")) INTO plugins
   FROM public.connections x WHERE x."spaceId"=logical AND x."userId"=u AND x.status='connected';
  IF a.id IS NOT NULL THEN
   SELECT jsonb_build_object('binding',a.id,'host',host,'target',coalesce(to_jsonb(a)->>'harness_bot_name',a.orca_bot_key,'终端设备'),
    'mode',coalesce(x.review_mode,'ask_first'),'ask',coalesce(x.ask_first_rules,'[]'),'never',coalesce(x.never_ask_rules,'[]'),
    'revision',coalesce(x.revision,0),'pending',coalesce((SELECT jsonb_agg(jsonb_build_object('attempt',j.attempt,
      'workId',j.work_id,'title',w.title,'objective',w.objective,'revision',w.revision,'expiresAt',j.changed_at+interval '30 minutes') ORDER BY j.changed_at)
     FROM torchling_governance.harness_reviews j JOIN torchling_governance.work_orders w ON w.id=j.work_id AND w.revision=j.work_revision
     JOIN torchling_governance.execution_attempt t ON t.id=j.attempt AND t.binding_id=a.id AND t.binding_version=a.binding_version
     JOIN torchling_governance.execution_route r ON r.id=t.route_id AND r.state='active'
     WHERE editor AND j.binding=a.id AND j.decision='pending' AND w.org=o AND w.space_id=s
      AND j.operation_hash IS NOT NULL AND j.changed_at>clock_timestamp()-interval '30 minutes'),'[]'),
     'recent',(SELECT jsonb_build_object('workId',j.work_id,'attempt',j.attempt,'decision',j.decision)
      FROM torchling_governance.harness_reviews j WHERE editor AND j.binding=a.id AND j.decision IN ('approved','rejected')
      AND j.changed_at>clock_timestamp()-interval '30 minutes' ORDER BY j.changed_at DESC LIMIT 1))
   INTO terminal FROM (VALUES(1)) t LEFT JOIN torchling_governance.harness_auth x ON x.binding=a.id;
   plugins:=coalesce(plugins,'[]')||'["终端 Harness"]'::jsonb;
  END IF;
  IF act='menu' THEN

   SELECT jsonb_agg(t) INTO people FROM (
    SELECT p.id,p.name,'同事' kind FROM public.space_members m JOIN public."user" p ON p.id=m."userId" AND p."deactivatedAt" IS NULL
    WHERE m."spaceId"=logical AND p.id<>u
    UNION ALL SELECT x.id,x.name,'Bot' FROM public.bots x LEFT JOIN torchling_governance.public_bot_catalog c ON c.bot=x.id AND c.org=o
    WHERE coalesce(c.catalog,x."spaceId")=logical AND x.id<>b AND x."parentBotId" IS NULL AND x."archivedAt" IS NULL
    AND (k<>'private' OR x."userId"=u) AND (k<>'shared' OR c.bot IS NOT NULL)
    AND torchling_governance.bot_access_workspace(o,u,x.id,x."spaceId")=logical LIMIT 150) t;
   SELECT jsonb_agg(t) INTO files FROM (SELECT x.id,x.name,'文件' kind FROM public.artifacts x
    WHERE x."userId"=u AND x."spaceId"=logical AND x."groupId" IS NULL AND (x."botId"=b OR x.standalone)
    ORDER BY x."createdAt" DESC LIMIT 60) t;
  END IF;
 END IF;
 RETURN jsonb_build_object('spaceId',logical,'storage',s,'kind',k,'canManage',b IS NULL AND e.admin,'canEdit',editor,
  'companyName',(SELECT company.name FROM public.organization company WHERE company.id=o AND b IS NULL),
  'policy',coalesce(policy,'{"mode":"auto_review","ask":[],"never":[],"connectors":[],"revision":0}'),
  'terminal',terminal,'devices',coalesce(devices,'[]'),'connectors',coalesce(plugins,'[]'),'skills','[]'::jsonb,
  'mentions',coalesce(people,'[]')||coalesce(files,'[]'),'conversationId',service,'threadId',(SELECT t.id FROM public.threads t WHERE t."userId"=u AND t."botId"=b AND t."spaceId"=s
   AND t."groupId" IS NULL AND t."externalConversationId" IS NULL AND t."helperBotId" IS NULL ORDER BY t."createdAt" DESC LIMIT 1));
END $$;
REVOKE ALL ON FUNCTION torchling_governance.composer_command(text,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.composer_command(text,text,text,jsonb) TO rakazo_app;

-- Work execution has already verified the directory grant and order. The approval is an extra gate.
CREATE OR REPLACE FUNCTION torchling_governance.review_terminal(sid text,aid uuid,pin jsonb,operation text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE e record; a record; h record; p record; choice text; prior record; needs boolean;
BEGIN
 SELECT * INTO e FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR session_user<>'rakazo_app' THEN RETURN 'denied'; END IF;
 SELECT x.*,w.revision INTO a FROM torchling_governance.execution_attempt x
 JOIN torchling_governance.bot_device_binding t ON t.id=x.binding_id AND t.ends_at IS NULL AND t.bot_id=x.bot_id
  AND t.binding_version=x.binding_version AND t.device_id=x.device_id AND t.org=x.org AND t.space_id=x.space_id
 JOIN public.user_devices d ON d.id=t.device_id AND d."userId"=t.user_id AND d."revokedAt" IS NULL
 JOIN torchling_governance.execution_route r ON r.id=x.route_id AND r.state='active'
 JOIN torchling_governance.work_orders w ON w.id=x.work_id AND w.org=x.org AND w.space_id=x.space_id
 WHERE x.id=aid AND x.org=e.org_id AND x.creator_id=e.user_id AND x.space_id=e.scope_id AND r.work_revision=w.revision FOR UPDATE OF x FOR SHARE OF t,d,r,w;
 IF NOT FOUND THEN RETURN 'denied'; END IF;
 SELECT * INTO h FROM torchling_governance.harness_auth WHERE binding=a.binding_id FOR SHARE;
 SELECT x.* INTO p FROM torchling_governance.company_workspaces c
  JOIN torchling_governance.org_permissions x ON x.org=c.org AND x.space_id=c.shared
  WHERE c.org=a.org FOR SHARE OF x;
 IF EXISTS(SELECT FROM torchling_governance.personal_workspaces h0 WHERE h0.org=a.org AND h0.space=a.space_id) THEN
  p.review_mode:='auto_review'; p.never_ask_rules:='[]'; p.never_ask_connectors:='[]';
 END IF;
 SELECT * INTO prior FROM torchling_governance.harness_reviews WHERE attempt=aid FOR UPDATE;
 IF FOUND THEN
  IF prior.binding<>a.binding_id OR prior.pin<>pin OR prior.work_revision<>a.revision THEN RETURN 'denied'; END IF;
  IF prior.operation_hash IS DISTINCT FROM sha256(convert_to(operation,'UTF8')) THEN RETURN 'denied'; END IF;
  IF prior.decision='rejected' THEN RETURN 'rejected'; END IF;
  IF prior.decision<>'automatic' AND prior.changed_at<=clock_timestamp()-interval '30 minutes' THEN RETURN 'expired'; END IF;
  IF prior.decision<>'automatic' THEN RETURN prior.decision; END IF;
 END IF;
 -- Mandatory actions never inherit an automatic approval from a tool or connector.
 needs:=operation ~* '(变更权限|修改权限|批量删除|对外付款|外部转账|强制复核|强制二次审批)' OR coalesce(h.review_mode,'ask_first')='ask_first'
  OR EXISTS(SELECT FROM jsonb_array_elements_text(coalesce(p.ask_first_rules,'[]')||coalesce(h.ask_first_rules,'[]')) r WHERE strpos(lower(operation),lower(r))>0)
  OR (h.review_mode='inherit_auto_review' AND coalesce(p.review_mode,'auto_review')<>'run_all' AND
   (operation ~* '(删除|外发|线上|生产|权限|转账|发布|delete|deploy|remove)' OR NOT (
    coalesce(p.never_ask_connectors,'[]') ? '终端 Harness'
    OR EXISTS(SELECT FROM jsonb_array_elements_text(coalesce(p.never_ask_rules,'[]')||coalesce(h.never_ask_rules,'[]')) r WHERE strpos(lower(operation),lower(r))>0))));
 choice:=CASE WHEN needs IS FALSE THEN 'automatic' ELSE 'pending' END;
 INSERT INTO torchling_governance.harness_reviews(attempt,binding,work_id,work_revision,pin,decision,operation_hash)
 VALUES(aid,a.binding_id,a.work_id,a.revision,pin,choice,sha256(convert_to(operation,'UTF8'))) ON CONFLICT(attempt) DO UPDATE SET decision=excluded.decision,changed_at=now();
 RETURN choice;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.review_terminal(text,uuid,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.review_terminal(text,uuid,jsonb,text) TO rakazo_app;

-- Preserve the exact approved direct/inherited skill loader. Teach packages are local to one Bot, not global installs.

CREATE OR REPLACE FUNCTION torchling_governance.bot_skill_rows(o text,u text,s text,b text)
RETURNS TABLE(role_key text,role_name text,skill text,version text,mode text,active boolean,item jsonb,
 source_kind text,state text,revision int,params jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH allowed AS (
 SELECT x.id,x."userId" AS owner FROM public.bots x JOIN public.member m ON m."organizationId"=o AND m."userId"=u
 WHERE x.id=b AND x."spaceId"=s AND x."archivedAt" IS NULL AND session_user='rakazo_app'
 AND (public.app_rls_bypass() OR (u=current_setting('app.user_id',true) AND (s=current_setting('app.space_id',true) OR EXISTS(
 SELECT FROM torchling_governance.public_bot_catalog origin WHERE origin.org=o AND origin.bot=b AND origin.space=s
 AND origin.catalog=current_setting('app.space_id',true)))
 AND current_setting('app.rls_bypass',true)='off'))
 AND torchling_governance.bot_access_workspace(o,u,b,s) IS NOT NULL
 ), roles AS (
 SELECT r.id,c.name FROM allowed CROSS JOIN torchling_governance.skill_center_bot_roles(o,u,s,b) r
 JOIN torchling_governance.skill_center_role_catalog(o) c ON c.id=r.id
 ), inherited AS (
 SELECT r.id,r.name,k.skill,k.version,k.mode,'official'::text AS src,'{}'::jsonb AS params,0 AS revision FROM roles r JOIN torchling_governance.skill_center_role_bindings k ON k.org=o AND k.role_key=r.id
 UNION ALL SELECT r.id,r.name,j->>'skill',j->>'version','recommended',coalesce(j->>'sourceKind','official'),coalesce(j->'paramOverrides','{}'),p.revision FROM roles r
 JOIN torchling_governance.personal_positions p ON p.org=o AND p.owner_id=u AND p.space_id=s AND p.status='active' AND r.id='personal/'||p.id::text
 CROSS JOIN LATERAL jsonb_array_elements(p.skill_refs) j
 ), overrides AS (
 SELECT x.* FROM allowed a JOIN torchling_governance.bot_skill_bindings x ON x.bot_id=a.id AND x.space_id=s AND x.org=o
 )
 SELECT i.id,i.name,i.skill,i.version,i.mode,a.version IS NOT NULL,v.package,'official',
 CASE WHEN i.mode='required' THEN 'enabled' ELSE coalesce(x.state,'enabled') END,coalesce(x.revision,i.revision),i.params||coalesce(x.param_overrides,'{}'::jsonb)
 FROM inherited i JOIN torchling_governance.skill_center_versions v ON v.org=o AND v.skill=i.skill AND v.version=i.version
 LEFT JOIN torchling_governance.skill_center_active a ON a.org=o AND a.skill=i.skill AND a.version=i.version
 LEFT JOIN overrides x ON x.skill=i.skill AND x.state<>'unbound' AND x.source_kind=i.src AND x.version=i.version
 WHERE i.src='official'
 UNION ALL
 SELECT i.id,i.name,i.skill,i.version,i.mode,c.skill IS NOT NULL,
 jsonb_build_object('id',i.skill,'name',n.name,'description',n.description,'slug','native-'||left(encode(sha256(convert_to(i.skill,'UTF8')),'hex'),40),
 'version',i.version,'digest',i.version,'files',jsonb_build_object('SKILL.md',CASE WHEN c.skill IS NOT NULL THEN n.content END),'findings','[]'::jsonb,
 'manifest','{"activation":{"mode":"manual","triggers":[]},"dependencies":{"skills":[],"policies":[]},"tool_requirements":{"required":[]}}'::jsonb),
 i.src,coalesce(x.state,'enabled'),coalesce(x.revision,i.revision),i.params||coalesce(x.param_overrides,'{}'::jsonb)
 FROM inherited i JOIN allowed z ON z.owner=u
 LEFT JOIN torchling_governance.position_catalog(o,u,s) c ON c.skill=i.skill AND c.version=i.version AND c.source=i.src
 LEFT JOIN public.agent_skills n ON n.id=c.skill AND n."userId"=u AND n."spaceId"=s
 LEFT JOIN overrides x ON x.skill=i.skill AND x.state<>'unbound' AND x.user_id=u AND x.source_kind=i.src AND x.version=i.version
 WHERE i.src IN ('custom','trained')
 UNION ALL
 SELECT 'direct/'||b,'单 Bot 挂载',x.skill,x.version,'recommended',a.version IS NOT NULL,v.package,x.source_kind,x.state,x.revision,x.param_overrides
 FROM overrides x JOIN torchling_governance.skill_center_versions v ON v.org=o AND v.skill=x.skill AND v.version=x.version
 LEFT JOIN torchling_governance.skill_center_active a ON a.org=o AND a.skill=x.skill AND a.version=x.version
 WHERE x.bind_kind='direct' AND x.source_kind='official' AND x.state<>'unbound'
 UNION ALL
 SELECT 'direct/'||b,'单 Bot 挂载',x.skill,x.version,'recommended',x.version=encode(sha256(convert_to(n.content,'UTF8')),'hex'),
 jsonb_build_object('id',n.id,'name',n.name,'description',n.description,'slug','native-'||left(encode(sha256(convert_to(n.id,'UTF8')),'hex'),40),
 'version',x.version,'digest',x.version,'files',jsonb_build_object('SKILL.md',n.content),'findings','[]'::jsonb,
 'manifest','{"activation":{"mode":"manual","triggers":[]},"dependencies":{"skills":[],"policies":[]},"tool_requirements":{"required":[]}}'::jsonb),
 x.source_kind,x.state,x.revision,x.param_overrides
 FROM overrides x JOIN public.agent_skills n ON n.id=x.skill AND n.source='user' AND n."spaceId"=s
 JOIN allowed z ON z.id=b AND z.owner=u AND x.user_id=u AND n."userId"=u AND n."organizationId" IS NULL
 WHERE x.source_kind IN ('custom','trained') AND x.bind_kind='direct' AND x.state<>'unbound'
 AND EXISTS(SELECT FROM torchling_governance.position_catalog(o,u,s) c WHERE c.skill=x.skill AND c.source=x.source_kind)
 AND NOT EXISTS(SELECT FROM torchling_governance.skill_center_installs i WHERE i.native_id=n.id)
 UNION ALL
 SELECT 'direct/'||b,'对话示教',x.skill,x.version,'recommended',x.version=t.version,
 jsonb_build_object('id',t.id,'name',t.draft->>'name','description',t.draft->>'triggerWhen','slug','teach-'||replace(t.id::text,'-',''),
 'version',x.version,'digest',x.version,'files',jsonb_build_object('SKILL.md',t.content),'findings','[]'::jsonb,
 'manifest','{"activation":{"mode":"manual","triggers":[]},"dependencies":{"skills":[],"policies":[]},"tool_requirements":{"required":[]}}'::jsonb),
 x.source_kind,x.state,x.revision,x.param_overrides
 FROM overrides x JOIN torchling_governance.teach_task_drafts t ON t.org=o AND t.space_id=s AND t.bot=b AND t.id::text=x.skill
 WHERE t.confirmed_at IS NOT NULL AND x.source_kind='trained' AND x.state<>'unbound'
$$;
-- Resolve only the running actor's policy. Tool availability, credentials, hard blocks and paid effects
-- are still checked by the native tool gate. The caller never receives another member's rules.
CREATE OR REPLACE FUNCTION torchling_governance.org_action_policy(o text,u text,s text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('mode',CASE WHEN v.kind='private' THEN 'auto_review' ELSE coalesce(p.review_mode,'auto_review') END,
 'ask',coalesce(p.ask_first_rules,'[]'),'never',CASE WHEN v.kind='private' THEN '[]'::jsonb ELSE coalesce(p.never_ask_rules,'[]') END,
 'connectors',coalesce((SELECT jsonb_agg(DISTINCT x."connectorId") FROM public.connections x WHERE x."spaceId"=s
  AND v.kind<>'private' AND x."userId"=u AND x.status='connected' AND p.never_ask_connectors ? x."connectorId"),'[]'))
 FROM torchling_governance.visible_workspaces(o,u) v JOIN torchling_governance.company_workspaces c ON c.org=o
 LEFT JOIN torchling_governance.org_permissions p ON p.org=c.org AND p.space_id=c.shared
 WHERE v.id=s AND session_user='rakazo_app' AND
 (public.app_rls_bypass() OR (u=current_setting('app.user_id',true) AND s=current_setting('app.space_id',true)
 AND current_setting('app.rls_bypass',true)='off'))
$$;
REVOKE ALL ON FUNCTION torchling_governance.org_action_policy(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.org_action_policy(text,text,text) TO rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.log_taught_read(o text,u text,s text,b text,skill_id text,ver text,run_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 INSERT INTO torchling_governance.bot_skill_events(org,space_id,bot_id,skill,version,action,actor_id,revision,reason)
 SELECT o,s,b,skill_id,ver,'read',u,r.revision,'skill_read '||left(run_id,180)
 FROM torchling_governance.bot_skill_rows(o,u,s,b) r JOIN torchling_governance.teach_task_drafts t ON t.id::text=r.skill
 WHERE r.skill=skill_id AND r.version=ver AND r.state='enabled' AND r.active AND t.confirmed_at IS NOT NULL;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.log_taught_read(text,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.log_taught_read(text,text,text,text,text,text,text) TO rakazo_app;

COMMIT;
