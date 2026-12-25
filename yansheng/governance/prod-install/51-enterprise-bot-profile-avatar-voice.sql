-- Incremental: extend enterprise_bot_profile for avatar/voice fields.
-- Run as tlowner. Idempotent CREATE OR REPLACE. Does not add tables or columns.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL search_path=pg_catalog,pg_temp;

-- The shared catalogue contains pointers, never grant the operator general access
-- to its resource Spaces or the applicant's own Bots, sessions and memory.
CREATE OR REPLACE FUNCTION torchling_governance.enterprise_bot_profile(sid text, target text, op jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $profile$
DECLARE note_path text; touched integer; actor record; instance record; prior jsonb; next_text text; operation text:=op->>'action';
DECLARE next_color text; next_set text; next_voice text; latest record;
BEGIN
 SELECT * INTO actor FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR session_user<>'rakazo_app' OR actor.admin IS NOT TRUE THEN RETURN NULL; END IF;
 -- Writers lock only the requested catalogue Bot, before taking any shared Bot
 -- locks (including those behind public_bot_catalog). Never upgrade a reader.
 IF operation IS DISTINCT FROM 'read' THEN
   PERFORM 1 FROM torchling_governance.public_bot_catalog c
   JOIN public.bots b ON b.id=c.bot AND b."spaceId"=c.space
   WHERE c.org=actor.org_id AND c.catalog=actor.scope_id AND c.bot=target
   FOR UPDATE OF b;
   IF NOT FOUND THEN RETURN NULL; END IF;
 END IF;
 -- Apply org_services visibility to this target only. Calling the set-returning
 -- function here would also take shared locks on unrelated Bots during writes.
 SELECT b.*,p.brief, c.catalog INTO instance FROM torchling_governance.public_bot_catalog c
 JOIN torchling_governance.company_workspaces org ON org.org=c.org AND org.shared=c.catalog
 JOIN torchling_governance.representative_posts p ON p.bot=c.bot
 JOIN torchling_governance.workspace_requests r ON r.id=p.request AND r.org=c.org AND r.kind='bot'
   AND r.state='approved' AND r.result_id=c.bot
 JOIN public.spaces s ON s.id=c.space AND s."organizationId"=c.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 JOIN public.bots b ON b.id=c.bot AND b."spaceId"=s.id AND b."archivedAt" IS NULL AND b."parentBotId" IS NULL
 WHERE c.org=actor.org_id AND c.bot=target AND c.catalog=actor.scope_id
   AND (p.recipients IS NULL OR actor.user_id=ANY(p.recipients) OR r.applicant=actor.user_id)
   AND NOT EXISTS(SELECT FROM torchling_governance.personal_workspaces h WHERE h.space=c.space)
   AND NOT EXISTS(SELECT FROM torchling_governance.ai_organizations a WHERE a.space_id=c.space)
   AND NOT EXISTS(SELECT FROM torchling_governance.principals f WHERE f.organization_id=c.org AND f.platform='rakazo' AND f.bot_id=c.bot AND f.status<>'active')
   AND torchling_governance.bot_access_workspace(actor.org_id,actor.user_id,c.bot,c.space) IS NOT NULL
 FOR SHARE OF b,p,r,s,c;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF operation IS DISTINCT FROM 'read' THEN
   IF op->>'baseline' IS DISTINCT FROM instance."updatedAt"::text THEN RETURN jsonb_build_object('code','CONFLICT'); END IF;
   IF operation='card' AND length(btrim(op->>'name')) BETWEEN 1 AND 80 AND length(op->>'description')<=4000 THEN
     IF op ? 'color' THEN
       next_color:=op->>'color';
       IF next_color IS NULL OR length(next_color)<1 OR length(next_color)>200000 THEN RETURN NULL; END IF;
     END IF;
     IF op ? 'avatarSet' THEN
       next_set:=op->>'avatarSet';
       IF next_set IS NULL OR next_set NOT IN ('organic','rakazo') THEN RETURN NULL; END IF;
     END IF;
     IF op ? 'voiceId' THEN
       next_voice:=op->>'voiceId';
       IF next_voice IS NOT NULL AND length(next_voice)>120 THEN RETURN NULL; END IF;
     END IF;
     UPDATE public.bots SET name=btrim(op->>'name'),description=btrim(op->>'description'),
       color=CASE WHEN op ? 'color' THEN next_color ELSE color END,
       "avatarSet"=CASE WHEN op ? 'avatarSet' THEN next_set ELSE "avatarSet" END,
       "avatarSetPinned"=CASE WHEN op ? 'avatarSet' THEN true ELSE "avatarSetPinned" END,
       "voiceId"=CASE WHEN op ? 'voiceId' THEN next_voice ELSE "voiceId" END,
       "updatedAt"=clock_timestamp() AT TIME ZONE 'UTC'
       WHERE id=target AND "spaceId"=instance."spaceId";
   ELSIF operation='serviceNote' AND op->>'section' IN ('workflow','memory')
     AND length(btrim(op->>'content')) BETWEEN 1 AND 6000 THEN
     -- Only two service-owned paths are writable here. No access to user-scope memory.
     note_path:='service/'||(op->>'section')||'.md';
     IF (op->>'revision')::int=0 THEN
       INSERT INTO public.memory_documents(id,"spaceId","userId","botId",scope,path,content,"updatedAt")
       VALUES(gen_random_uuid()::text,instance."spaceId",instance."userId",target,'bot',note_path,op->>'content',clock_timestamp())
       ON CONFLICT DO NOTHING;
     ELSE
       UPDATE public.memory_documents SET content=op->>'content',revision=revision+1,"updatedAt"=clock_timestamp()
       WHERE "spaceId"=instance."spaceId" AND "userId"=instance."userId" AND "botId"=target AND scope='bot'
         AND path=note_path AND revision=(op->>'revision')::int;
     END IF;
     GET DIAGNOSTICS touched=ROW_COUNT;
     IF touched<>1 THEN RETURN jsonb_build_object('code','CONFLICT'); END IF;
     UPDATE public.bots SET "updatedAt"=clock_timestamp() WHERE id=target;
   ELSIF operation IN ('persona','restore') THEN
     IF operation='restore' THEN
       SELECT entry->>'instructions' INTO next_text FROM jsonb_array_elements(instance."instructionHistory") entry WHERE entry->>'id'=op->>'version';
     ELSE next_text:=op->>'instructions'; END IF;
     IF next_text IS NULL OR length(next_text)>20000 THEN RETURN NULL; END IF;
     IF next_text IS DISTINCT FROM instance.instructions THEN
       SELECT coalesce(jsonb_agg(e ORDER BY i),'[]'::jsonb) INTO prior
         FROM jsonb_array_elements(instance."instructionHistory") WITH ORDINALITY entries(e,i) WHERE i<=19;
       UPDATE public.bots SET instructions=next_text, "updatedAt"=clock_timestamp() AT TIME ZONE 'UTC',
         "instructionHistory"=jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'instructions',instance.instructions,
           'createdAt',clock_timestamp(),'reason','Enterprise profile'))||prior
         WHERE id=target AND "spaceId"=instance."spaceId";
     END IF;
   ELSE RETURN NULL;
   END IF;
   SELECT b.color,b."avatarSet",b."avatarSetPinned",b."voiceId" INTO latest
     FROM public.bots b WHERE b.id=target AND b."spaceId"=instance."spaceId";
   RETURN jsonb_build_object('ok',true,'color',latest.color,'avatarSet',latest."avatarSet",
     'avatarSetPinned',latest."avatarSetPinned",'voiceId',latest."voiceId");
 END IF;
 RETURN jsonb_build_object('name',instance.name,'description',instance.description,'instructions',instance.instructions,
   'baseline',instance."updatedAt"::text,'history',instance."instructionHistory",'brief',instance.brief,
   'color',instance.color,'avatarSet',instance."avatarSet",'avatarSetPinned',instance."avatarSetPinned",
   'voiceId',instance."voiceId",
   'notes',coalesce((SELECT jsonb_object_agg(d.path,jsonb_build_object('content',d.content,'revision',d.revision))
     FROM public.memory_documents d WHERE d."spaceId"=instance."spaceId" AND d."userId"=instance."userId" AND d."botId"=target AND d.scope='bot'
       AND d.path IN ('service/workflow.md','service/memory.md')),'{}'::jsonb),
   'routines',(SELECT count(*) FROM public.routines WHERE "spaceId"=instance."spaceId" AND "botId"=target AND active),
   'apps',(SELECT count(*) FROM public.bot_mcp_servers WHERE "spaceId"=instance."spaceId" AND "botId"=target),
   'memory',(SELECT count(*) FROM public.memory_documents WHERE "spaceId"=instance."spaceId" AND "botId"=target),
   'bound',EXISTS(SELECT FROM torchling_governance.bot_device_binding WHERE space_id=instance."spaceId" AND bot_id=target AND org=actor.org_id AND ends_at IS NULL));
END
$profile$;
REVOKE ALL ON FUNCTION torchling_governance.enterprise_bot_profile(text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.enterprise_bot_profile(text,text,jsonb) TO rakazo_app;
COMMIT;
