-- After bot-debug.sql, router/schema.sql and torchling-governance-access.sql.
-- The runtime keeps its existing read/audit ACL. Only the NOLOGIN reader
-- initializes a personal grant or changes a capture, never the export flag.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SELECT torchling_governance.check_workspace_reader();

GRANT SELECT(email,"emailVerified") ON public."user" TO torchling_workspace_reader;
GRANT SELECT("groupId","externalConversationId") ON public.threads TO torchling_workspace_reader;
GRANT SELECT("threadId",seq) ON public.messages TO torchling_workspace_reader;
GRANT SELECT(org,uid,space) ON torchling_governance.private_skill_workspaces TO torchling_workspace_reader;
GRANT SELECT(org,uid,active,can_view_payload,can_export_payload,capture_until,capture_id,
             capture_thread,capture_rounds,capture_after_seq),
      INSERT(org,uid,active,reason,can_view_payload),
      UPDATE(capture_id,capture_thread,capture_after_seq,capture_rounds,capture_until)
 ON torchling_governance.bot_debug_grants TO torchling_workspace_reader;
GRANT SELECT(org,member_id,space,conversation,message_ref,created_at,plan)
 ON torchling_governance.router_plans TO torchling_workspace_reader;

-- The deployment allow-list is supplied by the API configuration. Email,
-- verified status, enterprise role and private scope come from the locked
-- session, never from the HTTP body or the selected organization alone.
CREATE OR REPLACE FUNCTION torchling_governance.debug_session(
 sid text,wanted_org text,admin_emails text[],command text,target_thread text,rounds integer,expected uuid
) RETURNS TABLE(can_view_payload boolean,can_export_payload boolean,capture_until timestamptz,
 capture_id uuid,capture_thread text,capture_rounds integer,capture_after_seq integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a record; g record; thread_id text;
BEGIN
 SELECT e.org_id,e.user_id,e.scope_id INTO a
 FROM torchling_governance.gov_employee(sid) e
 JOIN public."user" u ON u.id=e.user_id
 JOIN torchling_governance.private_skill_workspaces h
   ON h.org=e.org_id AND h.uid=e.user_id AND h.space=e.scope_id
 WHERE e.org_id=wanted_org AND (e.admin OR (u."emailVerified" AND lower(u.email)=ANY(admin_emails)));
 IF NOT FOUND THEN RETURN; END IF;
 IF command='access' THEN
  INSERT INTO torchling_governance.bot_debug_grants(org,uid,active,reason,can_view_payload)
   VALUES(a.org_id,a.user_id,true,'本人账户的 Bot 上下文调试',true)
   ON CONFLICT(org,uid) DO NOTHING;
 END IF;
 SELECT d.can_view_payload,d.capture_id,d.capture_thread INTO g
 FROM torchling_governance.bot_debug_grants d
 WHERE d.org=a.org_id AND d.uid=a.user_id AND d.active FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT t.id INTO thread_id FROM public.threads t
 JOIN public.bots b ON b.id=t."botId" AND b."spaceId"=t."spaceId" AND b."userId"=t."userId"
 WHERE t.id=CASE WHEN command='start' THEN target_thread ELSE g.capture_thread END
   AND t."spaceId"=a.scope_id AND t."userId"=a.user_id
   AND t."groupId" IS NULL AND t."externalConversationId" IS NULL AND b."archivedAt" IS NULL;
 IF command='start' THEN
  IF NOT g.can_view_payload OR thread_id IS NULL OR rounds IS NULL OR rounds NOT BETWEEN 1 AND 50 THEN RETURN; END IF;
  UPDATE torchling_governance.bot_debug_grants d
   SET capture_id=gen_random_uuid(),capture_thread=thread_id,capture_rounds=rounds,
       capture_after_seq=coalesce((SELECT max(m.seq) FROM public.messages m WHERE m."threadId"=thread_id),-1),
       capture_until=clock_timestamp()+interval '15 minutes'
   WHERE d.org=a.org_id AND d.uid=a.user_id;
 ELSIF command IN ('stop','renew') AND g.can_view_payload AND expected=g.capture_id AND thread_id IS NOT NULL THEN
  UPDATE torchling_governance.bot_debug_grants d
   SET capture_until=CASE WHEN command='renew' THEN clock_timestamp()+interval '15 minutes' END
   WHERE d.org=a.org_id AND d.uid=a.user_id AND (command='stop' OR
     (d.capture_until>clock_timestamp() AND d.capture_until<clock_timestamp()+interval '10 minutes'));
 END IF;
 RETURN QUERY SELECT d.can_view_payload,d.can_export_payload,
   CASE WHEN thread_id IS NOT NULL THEN d.capture_until END,
   CASE WHEN thread_id IS NOT NULL THEN d.capture_id END,
   thread_id,
   CASE WHEN thread_id IS NOT NULL THEN d.capture_rounds END,
   CASE WHEN thread_id IS NOT NULL THEN d.capture_after_seq END
 FROM torchling_governance.bot_debug_grants d WHERE d.org=a.org_id AND d.uid=a.user_id;
END
$$;

-- Do not expose raw router plans to the app. Resolve only a private message
-- in this session's tenant, and omit the intent on metadata-only grants.
CREATE OR REPLACE FUNCTION torchling_governance.debug_decisions(
 sid text,wanted_org text,admin_emails text[],target_thread text,target_message text
) RETURNS TABLE(at timestamptz,mode text,state text,intent text,fallback boolean,recipient text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT p.created_at,p.plan->>'mode',p.plan->>'status',
   CASE WHEN d.can_view_payload THEN p.plan->>'intent' END,
   coalesce(p.plan->'fallback'='true'::jsonb,false),b.name
 FROM torchling_governance.debug_session(sid,wanted_org,admin_emails,'read',NULL,NULL,NULL) d
 CROSS JOIN torchling_governance.router_plans p
 JOIN public.threads t ON t.id=p.conversation AND t."spaceId"=p.space AND t."userId"=p.member_id
 LEFT JOIN public.bots b ON b.id=p.plan->>'contactId' AND b."spaceId"=p.space AND b."userId"=p.member_id
 WHERE p.org=wanted_org AND p.member_id=current_setting('app.user_id',true)
   AND p.space=current_setting('app.space_id',true) AND p.conversation=target_thread AND p.message_ref=target_message
   AND t."groupId" IS NULL AND t."externalConversationId" IS NULL
 ORDER BY p.created_at LIMIT 20
$$;

DO $acl$
DECLARE f regprocedure;
BEGIN
 GRANT CREATE ON SCHEMA torchling_governance TO torchling_workspace_reader;
 FOREACH f IN ARRAY ARRAY[
   'torchling_governance.debug_session(text,text,text[],text,text,integer,uuid)'::regprocedure,
   'torchling_governance.debug_decisions(text,text,text[],text,text)'::regprocedure
 ] LOOP
  EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC',f);
  EXECUTE format('ALTER FUNCTION %s OWNER TO torchling_workspace_reader',f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO rakazo_app',f);
  IF EXISTS (SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) acl WHERE p.oid=f
   AND acl.grantee<>p.proowner AND (acl.grantee<>'rakazo_app'::regrole OR acl.is_grantable))
  THEN RAISE EXCEPTION 'Unexpected debug ACL on %',f; END IF;
 END LOOP;
 REVOKE CREATE ON SCHEMA torchling_governance FROM torchling_workspace_reader;
 IF has_any_column_privilege('rakazo_app','torchling_governance.bot_debug_grants','INSERT,UPDATE')
  OR has_any_column_privilege('rakazo_app','torchling_governance.router_plans','SELECT')
 THEN RAISE EXCEPTION 'Review direct debug privileges'; END IF;
END
$acl$;
SELECT torchling_governance.check_workspace_reader();
COMMIT;
