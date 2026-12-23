-- Independent increment after 26-project-provision. Keep the historical install ledger intact.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL statement_timeout='45s';
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
DO $check$ BEGIN
 IF session_user <> 'tlowner' OR current_user <> session_user THEN RAISE EXCEPTION 'Expected verified PG15 owner tlowner'; END IF;
 IF pg_is_in_recovery()
 OR current_setting('server_version_num')::int/10000<>15
 OR (SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname='torchling_governance') IS DISTINCT FROM 'tlowner'
 OR NOT EXISTS (SELECT FROM torchling_install.migrations HAVING max(step) IN (526,530) AND count(*)=max(step)-377 AND min(step)=378)
 OR to_regprocedure('torchling_governance.file_rights_before_projects(text,text,text)') IS NULL
 THEN RAISE EXCEPTION 'Expected verified PG15 owner, installation ledger and project grants'; END IF;
END $check$;

CREATE OR REPLACE FUNCTION torchling_governance.composer_private(o text,s text,u text,b text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT session_user='rakazo_app' AND current_setting('app.rls_bypass',true)='off'
 AND current_setting('app.user_id',true)=u AND current_setting('app.space_id',true)=s
 AND EXISTS (SELECT FROM torchling_governance.personal_workspaces h
 JOIN public.spaces w ON w.id=h.space AND w."organizationId"=h.org AND w."pausedAt" IS NULL AND w."deletingAt" IS NULL
 JOIN public.member m ON m."organizationId"=o AND m."userId"=u AND m.role IN ('admin','owner','member')
 JOIN public."user" a ON a.id=u AND a."deactivatedAt" IS NULL
 JOIN public.space_members sm ON sm."spaceId"=s AND sm."organizationId"=o AND sm."userId"=u
 JOIN public.bots x ON x.id=b AND x."userId"=h.uid AND x."spaceId"=h.space AND x."archivedAt" IS NULL AND x."parentBotId" IS NULL
 WHERE h.org=o AND h.space=s AND h.uid=u
 AND NOT EXISTS (SELECT FROM torchling_governance.public_bot_catalog c WHERE c.bot=b)
 AND NOT EXISTS (SELECT FROM torchling_governance.representative_posts p WHERE p.bot=b))
$$;
REVOKE ALL ON FUNCTION composer_private(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION composer_private(text,text,text,text) TO rakazo_app;

-- Topic generations and automatic compaction generations have independent lifetimes.
CREATE OR REPLACE FUNCTION torchling_governance.composer_topic(o text,s text,u text,t text)
RETURNS TABLE(generation bigint,start_seq integer) LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE prior_org text:=current_setting('app.org_id',true);
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
 OR current_setting('app.user_id',true) IS DISTINCT FROM u OR current_setting('app.space_id',true) IS DISTINCT FROM s
 OR NOT EXISTS(SELECT FROM public.threads h JOIN public.spaces w ON w.id=h."spaceId" AND w."organizationId"=o
 WHERE h.id=t AND h."spaceId"=s AND h."userId"=u AND h."groupId" IS NULL AND h."helperBotId" IS NULL
 AND h."externalConversationId" IS NULL AND w."pausedAt" IS NULL AND w."deletingAt" IS NULL) THEN RETURN; END IF;
 IF to_regprocedure('torchling_governance.thread_boundary(text,text,text,text,text)') IS NOT NULL THEN
  -- SQL 33 owns both the row policy and the membership checks. Never substitute zero on denial.
  RETURN QUERY EXECUTE 'SELECT b.generation::bigint,b.start_seq FROM public.threads h
   CROSS JOIN LATERAL torchling_governance.thread_boundary($1,$2,$3,$4,h."botId") b WHERE h.id=$4' USING o,s,u,t;
  PERFORM set_config('app.org_id',coalesce(prior_org,''),true);
  RETURN;
 END IF;
 IF to_regclass('torchling_governance.thread_boundaries') IS NOT NULL THEN RAISE insufficient_privilege; END IF;
 RETURN QUERY SELECT 0::bigint,0;
END $$;
REVOKE ALL ON FUNCTION composer_topic(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION composer_topic(text,text,text,text) TO rakazo_app;

CREATE TABLE IF NOT EXISTS torchling_governance.composer_plans(
 id uuid PRIMARY KEY,org text NOT NULL,space_id text NOT NULL,actor text NOT NULL,bot text NOT NULL,thread_id text NOT NULL,
 topic_generation bigint NOT NULL,request_id uuid NOT NULL,revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),input_digest text NOT NULL,body text NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes',
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','superseded')),
 execution_id uuid UNIQUE,created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(org,actor,request_id),CHECK((state='approved')=(execution_id IS NOT NULL)));
CREATE INDEX IF NOT EXISTS composer_pending ON composer_plans(org,space_id,actor,bot,thread_id) WHERE state='pending';
CREATE TABLE IF NOT EXISTS torchling_governance.personal_skill_drafts(
 id uuid PRIMARY KEY,org text NOT NULL,space_id text NOT NULL,actor text NOT NULL,bot text NOT NULL,thread_id text NOT NULL,
 topic_generation bigint NOT NULL,revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 body text NOT NULL,preview_digest text,previewed_at timestamptz,confirmed_at timestamptz,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',CHECK((preview_digest IS NULL)=(previewed_at IS NULL)));
CREATE TABLE IF NOT EXISTS torchling_governance.personal_skill_owners(
 org text NOT NULL,space_id text NOT NULL,actor text NOT NULL,bot text NOT NULL,source text NOT NULL CHECK(source IN ('recording','chat_teach')),
 skill_id text NOT NULL REFERENCES public.taught_skills(id) ON DELETE CASCADE,scope text NOT NULL DEFAULT 'personal' CHECK(scope='personal'),
 draft_id uuid UNIQUE REFERENCES personal_skill_drafts(id),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(org,space_id,actor,bot,source,skill_id),UNIQUE(skill_id),CHECK((source='chat_teach')=(draft_id IS NOT NULL)));
DO $secure$
DECLARE r text;
BEGIN
 FOREACH r IN ARRAY ARRAY['composer_plans','personal_skill_drafts','personal_skill_owners'] LOOP
  EXECUTE format('ALTER TABLE torchling_governance.%I ENABLE ROW LEVEL SECURITY',r);
  EXECUTE format('ALTER TABLE torchling_governance.%I FORCE ROW LEVEL SECURITY',r);
  EXECUTE format('REVOKE ALL ON torchling_governance.%I FROM PUBLIC,rakazo_app',r);
  EXECUTE format('GRANT SELECT,INSERT ON torchling_governance.%I TO rakazo_app',r);
  EXECUTE format('DROP POLICY IF EXISTS composer_owner ON torchling_governance.%I',r);
  EXECUTE format('CREATE POLICY composer_owner ON torchling_governance.%I TO rakazo_app
   USING (org=current_setting(''app.org_id'',true) AND torchling_governance.composer_private(org,space_id,actor,bot))
   WITH CHECK (org=current_setting(''app.org_id'',true) AND torchling_governance.composer_private(org,space_id,actor,bot))',r);
 END LOOP;
END $secure$;
GRANT UPDATE(state,execution_id,revision) ON composer_plans TO rakazo_app;
GRANT UPDATE(body,revision,preview_digest,previewed_at,confirmed_at) ON personal_skill_drafts TO rakazo_app;

-- Existing shared skills keep their identity. Every new personal skill is marked before returning its row.
ALTER TABLE public.taught_skills ADD COLUMN IF NOT EXISTS personal_scope boolean NOT NULL DEFAULT false;
CREATE OR REPLACE FUNCTION torchling_governance.mark_personal_skill() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF current_setting('app.composer_personal',true)='on' THEN
   IF torchling_governance.composer_private(current_setting('app.org_id',true),NEW."spaceId",NEW."userId",NEW."botId") IS NOT TRUE
   THEN RAISE insufficient_privilege; END IF;
   NEW.personal_scope:=true;
  END IF;
 ELSIF OLD.personal_scope AND (NOT NEW.personal_scope OR (NEW."userId",NEW."spaceId",NEW."botId") IS DISTINCT FROM (OLD."userId",OLD."spaceId",OLD."botId"))
 THEN RAISE insufficient_privilege; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mark_personal_skill() FROM PUBLIC;
DROP TRIGGER IF EXISTS mark_personal_skill ON public.taught_skills;
CREATE TRIGGER mark_personal_skill BEFORE INSERT OR UPDATE ON public.taught_skills FOR EACH ROW EXECUTE FUNCTION torchling_governance.mark_personal_skill();
DROP POLICY IF EXISTS taught_personal ON public.taught_skills;
CREATE POLICY taught_personal ON public.taught_skills AS RESTRICTIVE TO rakazo_app
 USING (NOT personal_scope OR public.app_rls_bypass() OR ("userId"=current_setting('app.user_id',true)
 AND "spaceId"=current_setting('app.space_id',true) AND EXISTS (SELECT FROM public.spaces s WHERE s.id="spaceId"
 AND torchling_governance.composer_private(s."organizationId","spaceId","userId","botId"))));

-- Do not elevate document reads. This function supplies disk IDs only. The caller reads assets through normal document RLS.
CREATE OR REPLACE FUNCTION torchling_governance.composer_disks(o text,sid text,agent text)
RETURNS TABLE(disk uuid,kind text,name text,native text,readable boolean,authority boolean)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH allowed AS MATERIALIZED (
 SELECT h.user_id AS uid FROM torchling_governance.gov_employee(sid) h
 WHERE h.org_id=o AND h.user_id=current_setting('app.user_id',true) AND h.scope_id=current_setting('app.space_id',true)
 AND o=current_setting('app.org_id',true) AND torchling_governance.composer_private(o,h.scope_id,h.user_id,agent)
 UNION ALL
 -- A background run has no HTTP session. Require a committed message from this actor and Bot.
 SELECT t."userId" FROM public.threads t JOIN public.messages m ON m."threadId"=t.id
 WHERE sid IS NULL AND m.id=current_setting('app.composer_source',true) AND m.role='user'
 AND (m."authorUserId" IS NULL OR m."authorUserId"=t."userId")
 AND t."botId"=agent AND t."groupId" IS NULL AND t."helperBotId" IS NULL AND t."externalConversationId" IS NULL
 AND o=current_setting('app.org_id',true) AND torchling_governance.composer_private(o,t."spaceId",t."userId",agent))
 SELECT d.id,d.kind,d.name,d.native,
 EXISTS(SELECT FROM torchling_governance.file_rights(o,h.uid,agent) br WHERE br.id=d.id)
 OR (d.kind='project' AND EXISTS(SELECT FROM torchling_governance.space_grants g
 WHERE g.space_id=d.id AND g.subject_type='bot' AND g.subject_id=agent AND g.role IN ('access','manage'))),
 d.authority
 FROM allowed h CROSS JOIN LATERAL torchling_governance.file_rights(o,h.uid,NULL) d
 WHERE d.kind IN ('private','company','project') AND (d.kind<>'private' OR d.native=current_setting('app.space_id',true))
$$;
REVOKE ALL ON FUNCTION composer_disks(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION composer_disks(text,text,text) TO rakazo_app;
CREATE OR REPLACE FUNCTION torchling_governance.composer_entry(o text,sid text,agent text,d uuid,entry text)
RETURNS TABLE(parent uuid,folder text,found boolean)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT f.parent_id,p.name,true FROM torchling_governance.space_entries f
 LEFT JOIN torchling_governance.space_entries p ON p.space_id=f.space_id AND p.id=f.parent_id AND p.trashed IS NULL AND p.folder
 WHERE f.id::text=entry AND f.space_id=d AND NOT f.folder AND f.trashed IS NULL AND (f.parent_id IS NULL OR p.id IS NOT NULL)
 AND EXISTS (SELECT FROM torchling_governance.composer_disks(o,sid,agent) s WHERE s.disk=d AND s.readable)
$$;
REVOKE ALL ON FUNCTION composer_entry(text,text,text,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION composer_entry(text,text,text,uuid,text) TO rakazo_app;
CREATE OR REPLACE FUNCTION torchling_governance.composer_mentions(o text,sid text,agent text,needle text,chosen uuid,doc uuid,rev uuid,skip_rows integer)
RETURNS TABLE(disk uuid,kind text,"driveName" text,native text,"docId" uuid,"revisionId" uuid,name text,parent uuid,folder text)
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 WITH disks AS MATERIALIZED (SELECT * FROM torchling_governance.composer_disks(o,sid,agent) d WHERE d.readable AND (chosen IS NULL OR d.disk=chosen))
 SELECT d.disk,d.kind,d.name,d.native,a.id,a.current_revision_id,a.file_name,e.parent,e.folder
 FROM disks d JOIN torchling_governance.a_doc_assets a ON a.org=o AND a.source_file_space_id=d.disk::text AND a.owner_kind=d.kind||'_disk'
 LEFT JOIN LATERAL torchling_governance.composer_entry(o,sid,agent,d.disk,a.legacy_ref) e ON a.legacy_ref IS NOT NULL
 WHERE a.deleted_at IS NULL AND a.security_state='verified' AND a.current_revision_id IS NOT NULL
 AND (a.legacy_ref IS NULL OR e.found)
 AND (doc IS NULL OR (a.id=doc AND a.current_revision_id=rev)) AND strpos(lower(a.file_name),lower(needle))>0
 ORDER BY d.kind,d.name,a.file_name,a.id LIMIT 40 OFFSET least(greatest(skip_rows,0),10000)
$$;
REVOKE ALL ON FUNCTION composer_mentions(text,text,text,text,uuid,uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION composer_mentions(text,text,text,text,uuid,uuid,uuid,integer) TO rakazo_app;
COMMIT;
