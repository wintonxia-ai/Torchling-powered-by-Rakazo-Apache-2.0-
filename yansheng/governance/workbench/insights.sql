-- Requires the existing workbench and work review migrations.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='3s';
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
 THEN RAISE EXCEPTION 'Apply as the restricted migration owner'; END IF;
END $$;

-- Resolve a service Bot's catalog independently of its dedicated resource Space.
-- Authorization stays tied to this login and (for supervisors) this appointment.
CREATE OR REPLACE FUNCTION torchling_governance.workbench_lens(
 o text,sid text,target text,aid text)
RETURNS TABLE(bot text, resource text, business text, title text, owned boolean,
 thread_id text, last_turn uuid, history_size int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH chosen AS (
  SELECT w.*,current_setting('app.user_id',true) AS actor
  FROM torchling_governance.workbench_targets(o,sid) w
  WHERE target IS NULL OR (w.bot=target AND w.assignment IS NOT DISTINCT FROM aid)
 )
 SELECT w.bot,w.space,coalesce(c.catalog,w.space),CASE WHEN w.mode='private' THEN u.name||'的私人空间'
   WHEN w.mode='organization' THEN coalesce(nullif(regexp_replace(w.team_name,'^我的','','g'),''),w.team_name)||'的工作空间'
   WHEN c.bot IS NOT NULL THEN company.name||'的工作空间'
   ELSE s.name||'的工作空间' END,
   b."userId"=w.actor AND EXISTS(SELECT FROM public.space_members sm
    WHERE sm."spaceId"=w.space AND sm."userId"=w.actor AND sm."organizationId"=o),
   t.id,latest.id,coalesce(latest.n,0)
 FROM chosen w JOIN public.bots b ON b.id=w.bot AND b."spaceId"=w.space
 LEFT JOIN torchling_governance.public_bot_catalog c
  ON w.mode='supervision' AND c.org=o AND c.space=w.space AND c.bot=w.bot
 JOIN public.spaces s ON s.id=coalesce(c.catalog,w.space) AND s."organizationId"=o
 JOIN public."user" u ON u.id=w.actor
 JOIN public.organization company ON company.id=o
 LEFT JOIN public.threads t ON w.assignment IS NULL AND t."botId"=w.bot AND t."userId"=w.actor
  AND t."spaceId"=w.space AND t."groupId" IS NULL AND t."externalConversationId" IS NULL AND t."helperBotId" IS NULL
 LEFT JOIN LATERAL (
  SELECT j.id,least(10,(count(*) OVER ())::int-1)*2 AS n
  FROM torchling_governance.workbench_turns j WHERE j.org=o AND j.uid=w.actor
   AND j.bot=w.bot AND j.assignment=w.assignment AND j.state='done'
   AND NOT torchling_governance.workbench_hidden('supervision',w.assignment,j.id::text)
  ORDER BY j.created_at DESC LIMIT 1
 ) latest ON true WHERE s."pausedAt" IS NULL AND s."deletingAt" IS NULL;
$$;
REVOKE ALL ON FUNCTION torchling_governance.workbench_lens(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.workbench_lens(text,text,text,text) TO rakazo_app;

-- Only counts are retained. The service and the showcase operator never expose
-- payloads, provider endpoints, debug captures or deleted memory text here.
CREATE TABLE IF NOT EXISTS torchling_governance.workbench_slices (
 org text NOT NULL, uid text NOT NULL, space text NOT NULL, bot text NOT NULL,
 operation text NOT NULL, model text NOT NULL,
 system_count integer NOT NULL CHECK(system_count>=0),
 memory_count integer NOT NULL CHECK(memory_count>=0),
 rule_count integer NOT NULL CHECK(rule_count>=0),
 history_count integer NOT NULL CHECK(history_count>=0),
 tool_count integer NOT NULL CHECK(tool_count>=0),
 PRIMARY KEY(org,uid,space,bot,operation)
);
ALTER TABLE torchling_governance.workbench_slices ADD COLUMN IF NOT EXISTS evidence jsonb;
REVOKE ALL ON torchling_governance.workbench_slices FROM PUBLIC,rakazo_app;
ALTER TABLE torchling_governance.workbench_slices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workbench_own_slices ON torchling_governance.workbench_slices;
CREATE POLICY workbench_own_slices ON torchling_governance.workbench_slices TO rakazo_app
 USING(uid=current_setting('app.user_id',true) AND space=current_setting('app.space_id',true)
 AND current_setting('app.rls_bypass',true)='off'
 AND EXISTS(SELECT FROM public.spaces s WHERE s.id=space AND s."organizationId"=org));
CREATE OR REPLACE VIEW torchling_governance.own_workbench_slices WITH (security_barrier=true) AS
 SELECT w.* FROM torchling_governance.workbench_slices w
 WHERE w.uid=current_setting('app.user_id',true) AND w.space=current_setting('app.space_id',true)
 AND current_setting('app.rls_bypass',true)='off'
 AND EXISTS(SELECT FROM public.spaces s WHERE s.id=w.space AND s."organizationId"=w.org)
 WITH CASCADED CHECK OPTION;
REVOKE ALL ON torchling_governance.own_workbench_slices FROM PUBLIC,rakazo_app;
GRANT SELECT,INSERT ON torchling_governance.own_workbench_slices TO rakazo_app;
DROP POLICY IF EXISTS workbench_exclusion_read ON torchling_governance.workbench_exclusions;
CREATE POLICY workbench_exclusion_read ON torchling_governance.workbench_exclusions FOR SELECT TO rakazo_app USING (
 public.app_rls_bypass() OR (uid=current_setting('app.user_id',true) AND current_setting('app.rls_bypass',true)='off'
 AND EXISTS(SELECT FROM public.member m WHERE m."organizationId"=org AND m."userId"=uid)));
CREATE OR REPLACE VIEW torchling_governance.own_workbench_exclusions WITH (security_barrier=true) AS
 SELECT x.* FROM torchling_governance.workbench_exclusions x WHERE public.app_rls_bypass()
 OR (x.uid=current_setting('app.user_id',true) AND current_setting('app.rls_bypass',true)='off'
 AND EXISTS(SELECT FROM public.member m WHERE m."organizationId"=x.org AND m."userId"=x.uid));
REVOKE ALL ON torchling_governance.own_workbench_exclusions FROM PUBLIC,rakazo_app;
GRANT SELECT ON torchling_governance.own_workbench_exclusions TO rakazo_app;

-- Maintenance-only display marks. Never mutate messages, memory or user exclusions.
CREATE TABLE IF NOT EXISTS torchling_governance.workbench_topic_archive (
 org text NOT NULL,uid text NOT NULL,space_id text NOT NULL,bot text NOT NULL,
 conversation text NOT NULL,topic text NOT NULL,entries text[] NOT NULL,
 reference text, batch text NOT NULL, fingerprint text NOT NULL,
 archived_at timestamptz NOT NULL DEFAULT transaction_timestamp(), restored_at timestamptz,
 PRIMARY KEY(org,uid,space_id,bot,conversation,topic),
 CHECK(cardinality(entries) BETWEEN 1 AND 200 AND entries[1]=topic),
 CHECK(reference IS NULL OR length(reference) BETWEEN 1 AND 80)
);
REVOKE ALL ON torchling_governance.workbench_topic_archive FROM PUBLIC,rakazo_app;
CREATE OR REPLACE VIEW torchling_governance.own_workbench_topic_archive WITH (security_barrier=true) AS
 SELECT a.org,a.uid,a.space_id,a.bot,a.conversation,a.topic,a.entries,a.reference
 FROM torchling_governance.workbench_topic_archive a
 JOIN torchling_governance.personal_workspaces h
 ON (h.org,h.uid,h.space,h.main_bot)=(a.org,a.uid,a.space_id,a.bot)
 WHERE a.restored_at IS NULL AND a.uid=current_setting('app.user_id',true)
 AND a.space_id=current_setting('app.space_id',true) AND current_setting('app.rls_bypass',true)='off'
 AND EXISTS(SELECT FROM public.member m WHERE m."organizationId"=a.org AND m."userId"=a.uid);
REVOKE ALL ON torchling_governance.own_workbench_topic_archive FROM PUBLIC,rakazo_app;
GRANT SELECT ON torchling_governance.own_workbench_topic_archive TO rakazo_app;

-- The conversation always belongs to this session's actor. A reviewer mandate
-- or workbench appointment cannot substitute for enterprise or T47 authority.
CREATE OR REPLACE FUNCTION torchling_governance.workbench_service(o text,sid text,target text)
RETURNS TABLE(resource text,business text,title text,conversation text,project boolean,latest text,role_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor text:=current_setting('app.user_id',true);
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
 OR NOT EXISTS(SELECT FROM public.session ss JOIN public."user" u ON u.id=ss."userId"
  WHERE ss.id=sid AND u.id=actor AND u."deactivatedAt" IS NULL AND ss."expiresAt">now()
  AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=o)) THEN RAISE insufficient_privilege; END IF;
 RETURN QUERY SELECT b."spaceId",coalesce(c.catalog,s.id),s.name,d.id::text,c.bot IS NULL,
 (SELECT t.seq::text FROM torchling_governance.bot_dm_turn t WHERE t.conversation=d.id AND state='done'
  AND NOT torchling_governance.workbench_hidden('service',d.id::text,t.seq::text) ORDER BY seq DESC LIMIT 1),
 CASE WHEN c.bot IS NULL THEN '项目岗' ELSE '公共岗' END
 FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=o
 LEFT JOIN torchling_governance.public_bot_catalog c ON c.org=o AND c.bot=b.id AND c.space=s.id
 LEFT JOIN torchling_governance.bot_dm d ON d.org=o AND d.bot=b.id AND d.member_id=actor
 WHERE b.id=target AND b."archivedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 AND torchling_governance.bot_access_workspace(o,actor,b.id,s.id)=coalesce(c.catalog,s.id)
 AND (torchling_governance.t47_role(o) IN ('owner','admin') OR
       (c.bot IS NULL AND torchling_governance.t47_current_lead(o,s.id)))
 AND ((c.bot IS NOT NULL AND NOT EXISTS(
   SELECT FROM torchling_governance.representative_posts p WHERE p.bot=b.id AND p.recipients IS NOT NULL
   AND NOT actor=ANY(p.recipients) AND NOT EXISTS(SELECT FROM torchling_governance.workspace_requests w
   WHERE w.id=p.request AND w.org=o AND w.result_id=b.id AND w.state='approved' AND w.applicant=actor)))
 OR (c.bot IS NULL AND b."parentBotId" IS NULL AND b."spawnKey" IS NULL
   AND EXISTS(SELECT FROM torchling_governance.workspace_requests w WHERE w.org=o AND w.kind='project' AND w.state='approved'
   AND w.result_id=s.id AND (w.applicant=actor OR actor=ANY(w.audience)))
   AND EXISTS(SELECT FROM torchling_governance.visible_workspaces(o,actor) v WHERE v.id=s.id AND v.kind='project')));
END $$;
REVOKE ALL ON FUNCTION torchling_governance.workbench_service(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.workbench_service(text,text,text) TO rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.workbench_change_topic(
 o text,sid text,target text,aid text,kind text,conv text,anchor text,ids text[],remove_topic boolean,expected integer,purge boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor text:=current_setting('app.user_id',true); allowed boolean:=false;
BEGIN
 IF kind='service' THEN
  SELECT EXISTS(SELECT FROM torchling_governance.workbench_service(o,sid,target) s
   JOIN torchling_governance.bot_dm_turn t ON t.conversation::text=s.conversation AND t.seq::text=anchor
   WHERE s.conversation=conv AND ids=ARRAY[anchor] AND t.state='done') INTO allowed;
 ELSIF kind='supervision' THEN
  SELECT EXISTS(SELECT FROM torchling_governance.workbench_targets(o,sid) w
   JOIN torchling_governance.workbench_turns t ON t.assignment=w.assignment AND t.org=o AND t.uid=actor AND t.bot=w.bot
   WHERE w.bot=target AND w.assignment=aid AND aid=conv AND ids=ARRAY[anchor] AND t.id::text=anchor AND t.state='done'
   AND (w.mode='organization' OR EXISTS(SELECT FROM torchling_governance.workbench_service(o,sid,target)))) INTO allowed;
 ELSIF kind='thread' AND aid IS NULL THEN
  SELECT EXISTS(SELECT FROM torchling_governance.workbench_lens(o,sid,target,NULL) l
    WHERE l.thread_id=conv AND l.owned AND ids[1]=anchor
    AND (SELECT count(*) FROM public.messages m WHERE m."threadId"=conv AND m.id=ANY(ids))=cardinality(ids)) INTO allowed;
 END IF;
 IF NOT allowed OR allowed IS NULL OR remove_topic IS NULL THEN RAISE insufficient_privilege; END IF;
 IF purge THEN
  IF NOT remove_topic OR expected<1 THEN RAISE insufficient_privilege; END IF;
  UPDATE torchling_governance.workbench_exclusions SET purged_at=clock_timestamp(),
   changed_at=clock_timestamp(),revision=revision+1
  WHERE org=o AND uid=actor AND bot=target AND channel=kind AND conversation=conv AND topic=anchor
   AND entries=ids AND revision=expected AND excluded AND purged_at IS NULL;
 ELSIF expected=0 AND remove_topic THEN
  INSERT INTO torchling_governance.workbench_exclusions(org,uid,bot,channel,conversation,topic,entries,excluded)
  VALUES(o,actor,target,kind,conv,anchor,ids,true) ON CONFLICT DO NOTHING;
 ELSE
  UPDATE torchling_governance.workbench_exclusions SET excluded=remove_topic,entries=ids,
   changed_at=clock_timestamp(),revision=revision+1
  WHERE org=o AND uid=actor AND bot=target AND channel=kind AND conversation=conv AND topic=anchor
   AND revision=expected AND purged_at IS NULL AND excluded<>remove_topic;
 END IF;
 IF NOT FOUND THEN RETURN false; END IF;
 IF kind='thread' THEN
  UPDATE public.threads SET "historyCompactionSummary"=NULL,"historyCompactedUpToSeq"=NULL,
    "historyCompactionGeneration"="historyCompactionGeneration"+1,"historyCompactionRetryAfterSeq"=NULL
   WHERE id=conv AND "userId"=actor AND "botId"=target;
  IF EXISTS(SELECT FROM pg_attribute WHERE attrelid='public.threads'::regclass AND attname='composer_compacted_at' AND NOT attisdropped) THEN
   UPDATE public.threads SET composer_compacted_at=NULL WHERE id=conv AND "userId"=actor AND "botId"=target;
  END IF;
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.workbench_change_topic(text,text,text,text,text,text,text,text[],boolean,integer,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.workbench_change_topic(text,text,text,text,text,text,text,text[],boolean,integer,boolean) TO rakazo_app;
CREATE OR REPLACE FUNCTION torchling_governance.workbench_set_topic(
 o text,sid text,target text,aid text,kind text,conv text,anchor text,ids text[],remove_topic boolean,expected integer)
RETURNS boolean LANGUAGE sql SET search_path=pg_catalog,pg_temp AS $$
 SELECT torchling_governance.workbench_change_topic(o,sid,target,aid,kind,conv,anchor,ids,remove_topic,expected,false);
$$;
REVOKE ALL ON FUNCTION torchling_governance.workbench_set_topic(text,text,text,text,text,text,text,text[],boolean,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.workbench_set_topic(text,text,text,text,text,text,text,text[],boolean,integer) TO rakazo_app;
-- W4F is optional. Never return summary text, prompts or another user's marker.
CREATE OR REPLACE FUNCTION torchling_governance.workbench_manual(o text,sid text,target text,conv text,kind text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor text:=current_setting('app.user_id',true); mark text;
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
 OR NOT EXISTS(SELECT FROM public.session s WHERE s.id=sid AND s."userId"=actor AND s."expiresAt">now())
 THEN RAISE insufficient_privilege; END IF;
 IF kind='thread' THEN
  SELECT t."historyCompactedUpToSeq"::text INTO mark FROM public.threads t JOIN public.spaces s ON s.id=t."spaceId"
  WHERE t.id=conv AND t."userId"=actor AND t."botId"=target AND s."organizationId"=o
  AND coalesce(to_jsonb(t)->>'composer_compaction_source','manual')='manual'
  AND to_jsonb(t)->>'composer_compacted_at' IS NOT NULL AND t."historyCompactionSummary" IS NOT NULL;
 ELSIF kind='service' THEN
  SELECT to_jsonb(d)->>'compacted_seq' INTO mark FROM torchling_governance.bot_dm d
  WHERE d.org=o AND d.member_id=actor AND d.bot=target AND d.id::text=conv
  AND EXISTS(SELECT FROM torchling_governance.workbench_service(o,sid,target) x WHERE x.conversation=conv)
  AND to_jsonb(d)->>'compacted_at' IS NOT NULL AND length(btrim(to_jsonb(d)->>'rolling_summary'))>0;
 ELSIF kind='supervision' THEN
  SELECT t.id::text INTO mark FROM torchling_governance.workbench_turns t
  WHERE t.org=o AND t.uid=actor AND t.bot=target AND t.assignment=conv
  AND EXISTS(SELECT FROM torchling_governance.workbench_targets(o,sid) x WHERE x.assignment=conv AND x.bot=target
    AND (x.mode='organization' OR EXISTS(SELECT FROM torchling_governance.workbench_service(o,sid,target))))
  AND to_jsonb(t)->>'compacted_at' IS NOT NULL AND length(btrim(to_jsonb(t)->>'rolling_summary'))>0
  ORDER BY to_jsonb(t)->>'compacted_at' DESC LIMIT 1;
 END IF;
 RETURN mark;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.workbench_manual(text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.workbench_manual(text,text,text,text,text) TO rakazo_app;
COMMIT;
