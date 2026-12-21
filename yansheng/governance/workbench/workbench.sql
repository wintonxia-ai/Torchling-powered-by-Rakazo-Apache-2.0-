-- Apply as the non-superuser owner of the governance schema.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
 THEN RAISE EXCEPTION 'Apply as the restricted migration owner'; END IF;
END $$;

-- A purge is a terminal exclusion, not a mutation of the underlying transcript.
CREATE TABLE IF NOT EXISTS torchling_governance.workbench_exclusions (
 org text NOT NULL,uid text NOT NULL,bot text NOT NULL,channel text NOT NULL,
 conversation text NOT NULL,topic text NOT NULL,entries text[] NOT NULL,
 excluded boolean NOT NULL, revision integer NOT NULL DEFAULT 1,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org,uid,bot,channel,conversation,topic),
 CHECK(channel IN ('service','thread','supervision') AND cardinality(entries) BETWEEN 1 AND 200)
);
ALTER TABLE torchling_governance.workbench_exclusions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON torchling_governance.workbench_exclusions FROM PUBLIC,rakazo_app;
ALTER TABLE torchling_governance.workbench_exclusions ADD COLUMN IF NOT EXISTS purged_at timestamptz;
CREATE INDEX IF NOT EXISTS workbench_purged_scope ON torchling_governance.workbench_exclusions
 (uid,channel,conversation) WHERE purged_at IS NOT NULL;
CREATE OR REPLACE FUNCTION torchling_governance.workbench_hidden(kind text,conv text,entry text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM torchling_governance.workbench_exclusions x
 WHERE x.uid=current_setting('app.user_id',true) AND x.channel=kind AND x.conversation=conv
 AND x.purged_at IS NOT NULL AND entry=ANY(x.entries));
$$;
REVOKE ALL ON FUNCTION torchling_governance.workbench_hidden(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.workbench_hidden(text,text,text) TO rakazo_app;
-- Intersect existing tenant SELECT policies; never grant access through a new permissive policy.
DROP POLICY IF EXISTS workbench_visible_message ON public.messages;
CREATE POLICY workbench_visible_message ON public.messages AS RESTRICTIVE FOR SELECT TO rakazo_app
 USING (NOT torchling_governance.workbench_hidden('thread',"threadId",id));

-- Only governance operators can issue these explicit, revocable mandates.
-- A delegation is tied to exactly one live appointment. Human collaboration
-- additionally requires space membership and an individual Bot allowlist.
CREATE TABLE IF NOT EXISTS torchling_governance.workbench_mandates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org text NOT NULL, uid text NOT NULL,
 kind text NOT NULL CHECK (kind IN ('delegate','responsible','participant')),
 source_id uuid NOT NULL, bot text NOT NULL, granted_by text NOT NULL,
 granted_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
 CHECK (granted_by<>uid), CHECK (revoked_at IS NULL OR revoked_at>=granted_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS workbench_active_mandate
 ON torchling_governance.workbench_mandates(org,uid,source_id,bot) WHERE revoked_at IS NULL;
CREATE TABLE IF NOT EXISTS torchling_governance.workbench_turns (
 org text NOT NULL, uid text NOT NULL, bot text NOT NULL, assignment text NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(), nonce uuid NOT NULL,
 prompt text NOT NULL, answer text, state text NOT NULL DEFAULT 'running',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), finished_at timestamptz, seen_at timestamptz,
 PRIMARY KEY(org,uid,bot,assignment,id), UNIQUE(org,uid,bot,assignment,nonce),
 CHECK (state IN ('running','done','failed')), CHECK ((state='done')=(answer IS NOT NULL)),
 CHECK ((state='running')=(finished_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS workbench_single_run
 ON torchling_governance.workbench_turns(org,uid,bot,assignment) WHERE state='running';
CREATE INDEX IF NOT EXISTS workbench_history
 ON torchling_governance.workbench_turns(org,uid,bot,assignment,created_at DESC);
REVOKE ALL ON torchling_governance.workbench_turns,torchling_governance.workbench_mandates FROM PUBLIC,rakazo_app;

-- The home session remains pinned. Never trust a supplied member, bot or space.
CREATE OR REPLACE FUNCTION torchling_governance.workbench_targets(o text, sid text)
RETURNS TABLE(mode text, bot text, space text, assignment text, team uuid, team_name text,
 leader boolean, name text, color text, avatar_set text, label text, message_id text,
 activity timestamptz, unread int, excerpt text, column_name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u text:=nullif(current_setting('app.user_id',true),'');
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
 OR NOT EXISTS (
   SELECT FROM public.session ss JOIN public."user" usr ON usr.id=ss."userId"
   JOIN public.member m ON m."userId"=usr.id AND m."organizationId"=o
   JOIN public.space_members v ON v."userId"=u AND v."spaceId"=current_setting('app.space_id',true) AND v."organizationId"=o
   JOIN public.spaces s ON s.id=v."spaceId" AND s."organizationId"=o
   WHERE ss.id=sid AND ss."userId"=u AND ss."expiresAt">now() AND usr."deactivatedAt" IS NULL
   AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=o)
   AND m.role IN ('owner','admin','member') AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 ) THEN RAISE insufficient_privilege; END IF;
 RETURN QUERY
 WITH live AS MATERIALIZED (
   SELECT b.id,b."spaceId" AS sp,b."userId" AS owner,b.name,b.color,b."avatarSet"
   FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=o
   WHERE b."archivedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 ), roster AS MATERIALIZED (
   SELECT p.bot_id, r.request_id, r.position_id, h.platform_account_id supervisor,
    p.status, h.status human_status, ap.state, ap.operation, ap.space_id
   FROM torchling_governance.rakazo_organization_binding k
   JOIN torchling_governance.principals p ON p.organization_id=k.organization_id
    AND p.kind='public_ai' AND p.platform='rakazo'
   JOIN torchling_governance.public_roster r ON r.principal_id=p.principal_id
   JOIN torchling_governance.appointments ap ON ap.id=r.request_id AND ap.target=p.principal_id
    AND ap.position_id IS NOT DISTINCT FROM r.position_id
   JOIN torchling_governance.principals h ON h.principal_id=p.owner_id AND h.organization_id=k.organization_id
    AND h.kind='human' AND h.platform='rakazo'
   WHERE k.platform_organization_id=o
 ), posts AS (
   SELECT b.id,b.sp,coalesce(r.request_id,w.id) source,
    CASE WHEN r.bot_id IS NULL THEN w.applicant ELSE r.supervisor END supervisor,'公共岗'::text title
   FROM live b JOIN torchling_governance.public_bot_catalog c ON c.bot=b.id AND c.space=b.sp AND c.org=o
   LEFT JOIN torchling_governance.representative_posts rp ON rp.bot=b.id
   LEFT JOIN torchling_governance.workspace_requests w ON w.id=rp.request AND w.org=o AND w.kind='bot'
    AND w.result_id=b.id AND w.state='approved' AND w.applicant=b.owner
   LEFT JOIN roster r ON r.bot_id=b.id
   WHERE (r.bot_id IS NULL AND w.id IS NOT NULL) OR
    (r.state='applied' AND r.operation IN ('appoint','change') AND r.position_id IS NOT NULL
     AND r.status='active' AND r.human_status='active' AND r.space_id IN (c.catalog,b.sp))
   UNION ALL
   SELECT b.id,b.sp,w.id,w.applicant,'项目岗'
   FROM live b JOIN torchling_governance.workspace_requests w ON w.org=o AND w.kind='project'
    AND w.state='approved' AND w.result_id=b.sp AND w.applicant=b.owner
   JOIN public.space_members v ON v."organizationId"=o AND v."userId"=w.applicant AND v."spaceId"=b.sp
   WHERE w.snapshot->>'origin'='proposal' OR EXISTS (
     SELECT FROM torchling_governance.rakazo_organization_binding k
     JOIN torchling_governance.principals h ON h.organization_id=k.organization_id
      AND h.kind='human' AND h.platform='rakazo' AND h.status='active' AND h.platform_account_id=w.applicant
     JOIN torchling_governance.project_sources s ON s.owner_id=h.principal_id AND s.project_id=w.source
     WHERE k.platform_organization_id=o AND s.enabled AND s.state='active' AND s.valid_until>clock_timestamp()
      AND s.version=s.highest_seen AND s.version>0 AND s.authority_epoch=w.authority_epoch
   )
 ), teams AS (
   SELECT a.id,a.name,a.space_id,a.owner_id,a.leader
   FROM torchling_governance.ai_organizations a JOIN public.spaces s ON s.id=a.space_id AND s."organizationId"=o
   JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."organizationId"=o AND sm."userId"=u
   WHERE a.org=o AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
    AND (a.owner_id=u OR EXISTS (SELECT FROM torchling_governance.workbench_mandates d
     WHERE d.org=o AND d.uid=u AND d.source_id=a.id AND d.kind='participant' AND d.revoked_at IS NULL))
 ), items AS (
   SELECT 'supervision'::text md,p.id,p.sp,
    encode(sha256(convert_to(jsonb_build_array(o,u,p.id,p.source,p.supervisor,d.id)::text,'UTF8')),'hex') aid,
    NULL::uuid tid,NULL::text tn,false first,p.title title
   FROM posts p JOIN public.member m ON m."userId"=p.supervisor AND m."organizationId"=o AND m.role IN ('member','admin','owner')
   JOIN public."user" x ON x.id=p.supervisor AND x."deactivatedAt" IS NULL
   LEFT JOIN torchling_governance.workbench_mandates d ON d.org=o AND d.source_id=p.source AND d.bot=p.id
    AND d.uid=u AND d.revoked_at IS NULL AND d.kind IN ('delegate','responsible') AND p.supervisor<>u
   WHERE p.supervisor=u OR d.id IS NOT NULL
   UNION ALL
   SELECT 'private',b.id,b.sp,NULL,NULL,NULL,h.main_bot=b.id,
    CASE WHEN h.main_bot=b.id THEN '私人主 Bot' ELSE '私人副 Bot' END
   FROM torchling_governance.personal_workspaces h JOIN live b ON b.sp=h.space AND b.owner=u
   JOIN public.space_members v ON v."organizationId"=o AND v."userId"=u AND v."spaceId"=b.sp
   WHERE h.org=o AND h.uid=u
   UNION ALL
   SELECT 'organization',members.id,t.space_id,members.aid,t.id,t.name,t.leader=members.id,
    CASE WHEN t.leader=members.id THEN '负责人' ELSE '组织成员' END
   FROM teams t LEFT JOIN LATERAL (
     SELECT b.id,CASE WHEN t.owner_id<>u THEN d.id::text END aid
     FROM torchling_governance.ai_org_members am JOIN live b ON b.id=am.bot AND b.sp=t.space_id AND b.owner=t.owner_id
     LEFT JOIN torchling_governance.workbench_mandates d ON d.org=o AND d.uid=u AND d.source_id=t.id
       AND d.bot=b.id AND d.kind='participant' AND d.revoked_at IS NULL
     WHERE am.ai_org=t.id AND (t.owner_id=u OR d.id IS NOT NULL)
   ) members ON true
 )
 SELECT DISTINCT ON(i.md,i.tid,i.id) i.md,i.id,i.sp,i.aid,i.tid,i.tn,i.first,b.name,b.color,b."avatarSet",i.title,
  coalesce(n.id,z.id::text),coalesce(n.at,z.at),coalesce(n.count,z.count,0),
  coalesce(z.answer,z.prompt),CASE WHEN z.answer IS NULL THEN 'prompt' ELSE 'answer' END
 FROM items i LEFT JOIN live b ON b.id=i.id
 LEFT JOIN LATERAL (
   SELECT m.id,m."createdAt" AT TIME ZONE 'UTC' AS at,
    (SELECT count(*)::int FROM public.messages x WHERE x."threadId"=t.id AND x.role='bot'
      AND NOT torchling_governance.workbench_hidden('thread',t.id,x.id)
      AND x.seq>coalesce(tr."lastReadSeq",-1)) AS count
   FROM public.threads t JOIN public.messages m ON m."threadId"=t.id AND m.role IN ('bot','user')
   LEFT JOIN public.thread_reads tr ON tr."threadId"=t.id AND tr."userId"=u AND tr."spaceId"=i.sp
   WHERE i.aid IS NULL AND t."userId"=u AND t."botId"=i.id AND t."spaceId"=i.sp
    AND t."groupId" IS NULL AND t."externalConversationId" IS NULL AND t."helperBotId" IS NULL
   AND NOT torchling_governance.workbench_hidden('thread',t.id,m.id)
   ORDER BY m.seq DESC LIMIT 1
 ) n ON true
 LEFT JOIN LATERAL (
   SELECT j.id,j.prompt,j.answer,coalesce(j.finished_at,j.created_at) AS at,
    (count(*) FILTER (WHERE j.state='done' AND j.seen_at IS NULL) OVER ())::int AS count
   FROM torchling_governance.workbench_turns j WHERE j.org=o AND j.uid=u AND j.bot=i.id AND j.assignment=i.aid
    AND NOT torchling_governance.workbench_hidden('supervision',i.aid,j.id::text)
   ORDER BY j.created_at DESC LIMIT 1
 ) z ON true
 ORDER BY i.md,i.tid,i.id,i.aid;
END $$;
REVOKE ALL ON FUNCTION torchling_governance.workbench_targets(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.workbench_targets(text,text) TO rakazo_app;

-- Reads and writes share the exact same revocation predicate. No service
-- conversation, file, collaboration or space grant is resolved here.
CREATE OR REPLACE FUNCTION torchling_governance.workbench_conversation(
 o text,sid text,aid text,op text,turn_id uuid DEFAULT NULL,request_nonce uuid DEFAULT NULL,
 body text DEFAULT NULL,before_time timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u text:=current_setting('app.user_id',true); t record; history jsonb; created boolean:=false;
BEGIN
 SELECT * INTO t FROM torchling_governance.workbench_targets(o,sid) x WHERE x.assignment=aid;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 IF op='send' THEN
   UPDATE torchling_governance.workbench_turns SET state='failed',finished_at=clock_timestamp()
    WHERE org=o AND uid=u AND bot=t.bot AND assignment=aid AND state='running' AND created_at<now()-interval '2 minutes';
   INSERT INTO torchling_governance.workbench_turns(org,uid,bot,assignment,id,nonce,prompt)
    VALUES(o,u,t.bot,aid,turn_id,request_nonce,body) ON CONFLICT DO NOTHING;
   created:=FOUND;
   IF NOT created AND NOT EXISTS (SELECT FROM torchling_governance.workbench_turns
     WHERE org=o AND uid=u AND bot=t.bot AND assignment=aid AND nonce=request_nonce)
    THEN RETURN '{"busy":true}'::jsonb; END IF;
 ELSIF op IN ('done','failed') THEN
   UPDATE torchling_governance.workbench_turns SET state=op,answer=body,finished_at=clock_timestamp()
   WHERE org=o AND uid=u AND bot=t.bot AND assignment=aid AND id=turn_id AND state='running';
   IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 ELSIF op='seen' THEN
   UPDATE torchling_governance.workbench_turns SET seen_at=clock_timestamp()
   WHERE org=o AND uid=u AND bot=t.bot AND assignment=aid AND seen_at IS NULL AND state='done'
    AND created_at<=(SELECT created_at FROM torchling_governance.workbench_turns
      WHERE org=o AND uid=u AND bot=t.bot AND assignment=aid AND id=turn_id);
 ELSIF op<>'history' THEN RAISE insufficient_privilege;
 END IF;
 SELECT jsonb_agg(to_jsonb(r) ORDER BY r."createdAt") INTO history FROM (
   SELECT j.id,j.created_at::text AS "createdAt",j.prompt,j.answer,
    CASE WHEN j.state='running' AND j.created_at<now()-interval '2 minutes' THEN 'failed' ELSE j.state END state
   FROM torchling_governance.workbench_turns j
   WHERE j.org=o AND j.uid=u AND j.bot=t.bot AND j.assignment=aid AND NOT torchling_governance.workbench_hidden('supervision',aid,j.id::text)
    AND (before_time IS NULL OR j.created_at<before_time)
   ORDER BY j.created_at DESC LIMIT 61
 ) r;
 RETURN jsonb_build_object('botId',t.bot,'spaceId',t.space,'created',created,'turns',coalesce(history,'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION torchling_governance.workbench_conversation(text,text,text,text,uuid,uuid,text,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.workbench_conversation(text,text,text,text,uuid,uuid,text,timestamptz) TO rakazo_app;
COMMIT;
