-- Independent online increment. Leave installation ledgers unchanged.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
DO $$ BEGIN IF current_user <> 'tlowner' THEN RAISE EXCEPTION 'Install as tlowner'; END IF; END $$;

CREATE TABLE IF NOT EXISTS torchling_governance.project_lifecycle(
 org text NOT NULL,space_id text NOT NULL,request uuid NOT NULL REFERENCES workspace_requests(id),state text NOT NULL CHECK(state IN ('active','archived')),
 version integer NOT NULL DEFAULT 1,archived_at timestamptz,actor text NOT NULL,reason text NOT NULL,
 paused_routines text[] NOT NULL DEFAULT '{}',PRIMARY KEY(org,space_id),UNIQUE(request),
 CHECK((state='archived')=(archived_at IS NOT NULL)),FOREIGN KEY(space_id,org) REFERENCES public.spaces(id,"organizationId"));
CREATE TABLE IF NOT EXISTS torchling_governance.project_lifecycle_events(
 org text NOT NULL,space_id text NOT NULL,actor text NOT NULL,request_id uuid NOT NULL,action text NOT NULL,
 fingerprint text NOT NULL,version int NOT NULL,reason text NOT NULL,checklist jsonb NOT NULL,
 target text,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org,space_id,request_id),FOREIGN KEY(org,space_id) REFERENCES project_lifecycle(org,space_id));
ALTER TABLE project_lifecycle_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_lifecycle_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON project_lifecycle_events FROM PUBLIC,rakazo_app;
DROP POLICY IF EXISTS scoped ON project_lifecycle_events;
CREATE POLICY scoped ON project_lifecycle_events TO tlowner USING (
 org=current_setting('app.org_id',true) AND space_id=current_setting('app.space_id',true)
 AND actor=nullif(current_setting('app.user_id',true),'') AND current_setting('app.rls_bypass',true)='off');

ALTER TABLE project_lifecycle ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_lifecycle FORCE ROW LEVEL SECURITY;
REVOKE ALL ON project_lifecycle FROM PUBLIC,rakazo_app;
DROP POLICY IF EXISTS scoped ON project_lifecycle;
CREATE POLICY scoped ON project_lifecycle TO tlowner USING(
 org=current_setting('app.org_id',true) AND space_id=current_setting('app.space_id',true)
 AND nullif(current_setting('app.user_id',true),'') IS NOT NULL AND current_setting('app.rls_bypass',true)='off');
-- Workers and system callbacks have no browser tenant. Only the write guard can see this bit.
DROP POLICY IF EXISTS guarded_write ON project_lifecycle;
CREATE POLICY guarded_write ON project_lifecycle FOR SELECT TO tlowner USING(pg_trigger_depth()>0);

-- Only the approved applicant may change governance resources via the definer.
CREATE OR REPLACE FUNCTION torchling_governance.project_manager(o text,s text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT current_setting('app.rls_bypass',true)='off' AND o=current_setting('app.org_id',true)
 AND s=current_setting('app.space_id',true) AND EXISTS(
 SELECT FROM torchling_governance.workspace_requests w JOIN public.spaces x ON x.id=w.result_id AND x."organizationId"=w.org
 JOIN public.space_members sm ON sm."organizationId"=o AND sm."spaceId"=s AND sm."userId"=w.applicant
 JOIN public.member m ON m."organizationId"=o AND m."userId"=sm."userId" AND m.role IN ('owner','admin','member')
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 WHERE w.org=o AND w.result_id=s AND w.state='approved' AND w.kind='project' AND w.applicant=current_setting('app.user_id',true)
 AND x."pausedAt" IS NULL AND x."deletingAt" IS NULL AND (w.snapshot->>'origin'='proposal' OR
 (w.authority_epoch IS NOT NULL AND torchling_governance.workspace_lead(o,w.applicant,w.source,w.authority_epoch))))
$$;
REVOKE ALL ON FUNCTION project_manager(text,text) FROM PUBLIC,rakazo_app;
DO $policy$
DECLARE t text; predicate text;
BEGIN
 FOREACH t IN ARRAY ARRAY['a_w5_object_grants','a_w5_work_decisions','a_w5_work_attempts','a_w5_reminder_schedules','a_work_delegations'] LOOP
 predicate:=format('torchling_governance.project_manager(%I,space_id)',CASE WHEN t='a_w5_work_decisions' THEN 'org_id' ELSE 'org' END);
 EXECUTE format('DROP POLICY IF EXISTS project_lifecycle_read ON torchling_governance.%I',t);
 EXECUTE format('CREATE POLICY project_lifecycle_read ON torchling_governance.%I FOR SELECT TO tlowner USING (%s)',t,predicate);
 IF t IN ('a_w5_object_grants','a_w5_reminder_schedules','a_work_delegations') THEN
 EXECUTE format('DROP POLICY IF EXISTS project_lifecycle_close ON torchling_governance.%I',t);
 EXECUTE format('CREATE POLICY project_lifecycle_close ON torchling_governance.%I FOR UPDATE TO tlowner USING (%s) WITH CHECK (%s AND %s)',t,predicate,predicate,
 CASE WHEN t='a_w5_object_grants' THEN 'revoked_at IS NOT NULL' WHEN t='a_work_delegations' THEN 'state=''stopped''' ELSE 'state=''invalidated''' END);
 END IF;
 END LOOP;
END $policy$;

-- Document permissions are fenced by source as well as the native space.
DROP POLICY IF EXISTS project_ticket_assets ON a_doc_assets;
CREATE POLICY project_ticket_assets ON a_doc_assets FOR SELECT TO tlowner USING(
 project_manager(org,current_setting('app.space_id',true)) AND
 (current_setting('app.space_id',true) IN (space_id,source_project_id)
 OR EXISTS(SELECT FROM file_spaces f WHERE f.org=a_doc_assets.org AND f.id::text=a_doc_assets.source_file_space_id
 AND f.kind='project' AND f.native=current_setting('app.space_id',true))));
DROP POLICY IF EXISTS project_ticket_read ON a_doc_open_tickets;
CREATE POLICY project_ticket_read ON a_doc_open_tickets FOR SELECT TO tlowner USING(
 EXISTS(SELECT FROM a_doc_assets a WHERE a.org=a_doc_open_tickets.org AND a.id=a_doc_open_tickets.doc_id));
DROP POLICY IF EXISTS project_ticket_end ON a_doc_open_tickets;
CREATE POLICY project_ticket_end ON a_doc_open_tickets FOR UPDATE TO tlowner USING(
 EXISTS(SELECT FROM a_doc_assets a WHERE a.org=a_doc_open_tickets.org AND a.id=a_doc_open_tickets.doc_id))
 WITH CHECK (revoked_at IS NOT NULL AND revoke_reason='membership_ended');

CREATE OR REPLACE FUNCTION torchling_governance.project_command(o text,s text,sid text,op text,r uuid,v int,
 target text,period text,why text,confirm_bots text[],resume_jobs text[],additional text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE who text:=current_setting('app.user_id',true); w workspace_requests; p project_lifecycle;
 old_space text:=current_setting('app.space_id',true); old_org text:=current_setting('app.org_id',true);
 prior project_lifecycle_events; sig text; result jsonb; checklist jsonb; jobs text[]; agents text[]; blocked int;
BEGIN
 IF op IS NULL OR op NOT IN ('inspect','removeMember','archive','restore','share')
 OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off' OR NOT EXISTS(
 SELECT FROM public.session ss WHERE ss.id=sid AND ss."userId"=who AND ss."expiresAt">now()
 AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=o) FOR SHARE)
 THEN RAISE insufficient_privilege; END IF;
 PERFORM set_config('app.org_id',o,true),set_config('app.space_id',s,true);
 IF op='inspect' THEN
 SELECT * INTO w FROM workspace_requests WHERE org=o AND result_id=s AND kind='project' AND state='approved';
 ELSE
 SELECT * INTO w FROM workspace_requests WHERE org=o AND result_id=s AND kind='project' AND state='approved' FOR UPDATE;
 END IF;
 IF NOT FOUND OR project_manager(o,s) IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO p FROM project_lifecycle WHERE org=o AND space_id=s AND request=w.id;
 IF NOT FOUND THEN p.state:='active'; p.version:=1;p.paused_routines:='{}'; END IF;
 sig:=encode(sha256(convert_to(jsonb_build_array(op,v,target,period,why,confirm_bots,resume_jobs,additional)::text,'UTF8')),'hex');
 SELECT * INTO prior FROM project_lifecycle_events WHERE org=o AND space_id=s AND request_id=r;
 IF FOUND THEN
  IF prior.fingerprint<>sig THEN RAISE serialization_failure; END IF;
  result:=jsonb_build_object('version',prior.version,'replay',true);
 ELSE
 SELECT coalesce(array_agg(b.id ORDER BY b.id),'{}') INTO agents FROM public.bots b
 WHERE b."spaceId"=s AND b."archivedAt" IS NULL;
 SELECT coalesce(array_agg(j.id ORDER BY j.id),'{}') INTO jobs FROM public.routines j
 WHERE j."spaceId"=s AND (j.active OR j.id=ANY(p.paused_routines));
 blocked:=(SELECT count(*) FROM public.runs WHERE "spaceId"=s AND status IN ('queued','leased','running','waiting_input','waiting_takeover'))
  +(SELECT count(*) FROM a_w5_work_attempts WHERE org=o AND space_id=s AND is_current AND exec_state IN ('queued','running','waiting_input','disconnected_reconciling','succeeded_undelivered'))
  +(SELECT count(*) FROM a_w5_reminder_schedules WHERE org=o AND space_id=s AND state IN ('sending','reconciling'))
  +(SELECT count(*) FROM a_w5_work_decisions WHERE org_id=o AND space_id=s AND status='open');
 checklist:=jsonb_build_object('blocked',blocked,
 'tasks',(SELECT count(*) FROM work_orders WHERE org=o AND space_id=s AND state<>'approved'),
 'approvals',(SELECT count(*) FROM work_orders WHERE org=o AND space_id=s AND state='pending_review'),
 'reminders',(SELECT count(*) FROM a_w5_reminder_schedules WHERE org=o AND space_id=s AND state='scheduled'),
 'jobs',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY id),'[]') FROM public.routines WHERE id=ANY(jobs)),
 'bots',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY id),'[]') FROM public.bots WHERE id=ANY(agents)));
 IF op='inspect' THEN
 result:=checklist||jsonb_build_object('state',p.state,'version',p.version,'members',
 (SELECT coalesce(jsonb_agg(jsonb_build_object('id',sm."userId",'period',sm.id,'name',u.name) ORDER BY sm.id),'[]')
 FROM public.space_members sm JOIN public."user" u ON u.id=sm."userId"
 WHERE sm."organizationId"=o AND sm."spaceId"=s AND sm."userId"=ANY(w.audience) AND sm."userId"<>who));
 ELSE
 IF p.version IS DISTINCT FROM v OR r IS NULL OR nullif(btrim(why),'') IS NULL OR (p.state='archived')<>(op='restore')
 THEN RAISE serialization_failure; END IF;
 IF op='removeMember' THEN
 IF target IS NULL OR target=w.applicant OR NOT (target=ANY(w.audience)) OR NOT EXISTS(
 SELECT FROM public.space_members sm WHERE sm."spaceId"=s AND sm."organizationId"=o AND sm."userId"=target AND sm.id=period
 AND sm.role='member' FOR UPDATE) THEN RAISE insufficient_privilege; END IF;
 IF EXISTS(SELECT FROM project_admin_grant WHERE org_id=o AND project_id=s AND user_id=target AND revoked_at IS NULL)
 AND NOT EXISTS(SELECT FROM project_admin_grant g JOIN public."user" u ON u.id=g.user_id AND u."deactivatedAt" IS NULL
 JOIN public.space_members sm ON sm."userId"=g.user_id AND sm."organizationId"=o AND sm."spaceId"=s
 WHERE g.org_id=o AND g.project_id=s AND g.user_id<>target AND g.revoked_at IS NULL FOR SHARE OF g,sm,u)
 THEN RAISE serialization_failure; END IF;
 UPDATE project_admin_grant SET revoked_at=clock_timestamp(),revoked_by_user_id=who,revision=revision+1
 WHERE org_id=o AND project_id=s AND user_id=target AND revoked_at IS NULL;
 UPDATE a_w5_object_grants SET revoked_at=clock_timestamp(),revoked_by=who
 WHERE org=o AND space_id=s AND (grantee_user_id=target OR granted_by=target) AND revoked_at IS NULL;
 UPDATE a_work_delegations SET state='stopped',updated_at=clock_timestamp()
 WHERE org=o AND space_id=s AND actor_id=target AND state IN ('queued','running','accepted','stopping','reconciling');
 UPDATE a_w5_reminder_schedules SET state='invalidated',invalidation_reason='membership_ended',updated_at=clock_timestamp()
 WHERE org=o AND space_id=s AND (recipient_user_id=target OR owner_user_id=target) AND state IN ('scheduled','blocked_no_recipient');
 UPDATE bot_file_grants SET revoked_by=who,revoked_at=clock_timestamp(),revision=revision+1
 WHERE org=o AND project=s AND revoked_at IS NULL AND (granted_by=target OR member_id=period);
 UPDATE a_doc_open_tickets t SET revoked_at=clock_timestamp(),revoke_reason='membership_ended'
 WHERE t.org=o AND t.user_id=target AND t.revoked_at IS NULL AND EXISTS(
 SELECT FROM a_doc_assets a WHERE a.org=o AND a.id=t.doc_id AND (s IN (a.space_id,a.source_project_id)
 OR EXISTS(SELECT FROM file_spaces f WHERE f.org=o AND f.kind='project' AND f.native=s AND f.id::text=a.source_file_space_id)));
 UPDATE public.routines SET active=false,"resumeOnRestore"=false WHERE "spaceId"=s AND "userId"=target;
 UPDATE workspace_requests SET audience=array_remove(audience,target)
 WHERE id=w.id AND org=o AND result_id=s AND state='approved' AND kind='project';
 DELETE FROM public.space_members WHERE "organizationId"=o AND "spaceId"=s AND "userId"=target AND id=period;
 IF NOT FOUND OR EXISTS(SELECT FROM file_spaces f JOIN space_grants a ON a.space_id=f.id
 WHERE f.org=o AND f.native=s AND a.subject_type='user' AND a.subject_id=target) THEN RAISE serialization_failure; END IF;
 ELSIF op='archive' THEN
 IF blocked<>0 OR agents IS DISTINCT FROM confirm_bots THEN RAISE serialization_failure; END IF;
 UPDATE public.routines SET active=false,"resumeOnRestore"=false WHERE id=ANY(jobs);
 UPDATE a_w5_reminder_schedules SET state='invalidated',invalidation_reason='project_archived',updated_at=clock_timestamp()
 WHERE org=o AND space_id=s AND state='scheduled';
 INSERT INTO torchling_discussion.switches AS sw(org,space_id,group_id,pause_version)
 SELECT o,s,g.group_id,1 FROM group_conversations g WHERE g.org=o AND g.space_id=s AND g.dissolved_at IS NULL
 ON CONFLICT(org,space_id,group_id) DO UPDATE SET pause_version=sw.pause_version+1;
 UPDATE torchling_discussion.replies SET state='discarded',answered_at=clock_timestamp()
 WHERE org=o AND space_id=s AND state IN ('queued','running');
 p.state:='archived';p.paused_routines:=jobs;
 ELSIF op='restore' THEN
 IF agents IS DISTINCT FROM confirm_bots OR NOT (resume_jobs<@jobs)
 OR EXISTS(SELECT FROM unnest(w.audience||ARRAY[who]) a(uid) WHERE NOT EXISTS(
 SELECT FROM public.space_members sm JOIN public.member m ON m."organizationId"=o AND m."userId"=sm."userId"
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL WHERE sm."spaceId"=s AND sm."organizationId"=o
 AND sm."userId"=a.uid AND m.role IN ('owner','admin','member') FOR SHARE OF sm,m,u))
 OR EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=s AND sm."userId"<>who AND NOT sm."userId"=ANY(w.audience))
 THEN RAISE serialization_failure; END IF;
 p.state:='active';p.paused_routines:='{}';
 END IF;
 INSERT INTO project_lifecycle(org,space_id,request,state,version,archived_at,actor,reason,paused_routines)
 VALUES(o,s,w.id,p.state,v+1,CASE WHEN p.state='archived' THEN clock_timestamp() END,who,why,p.paused_routines)
 ON CONFLICT(org,space_id) DO UPDATE SET state=excluded.state,version=excluded.version,actor=who,
 reason=why,archived_at=excluded.archived_at,paused_routines=excluded.paused_routines WHERE project_lifecycle.version=v AND project_lifecycle.request=w.id;
 IF NOT FOUND THEN RAISE serialization_failure; END IF;
 IF op='restore' THEN
 UPDATE public.routines j SET active=true WHERE j.id=ANY(resume_jobs) AND j."spaceId"=s AND j."nextRunAt">now()
 AND (j."endsAt" IS NULL OR j."endsAt">now()) AND NOT j."failurePaused" AND j."botId"=ANY(agents)
 AND EXISTS(SELECT FROM public.space_members sm WHERE sm."userId"=j."userId" AND sm."spaceId"=s);
 END IF;
 INSERT INTO project_lifecycle_events(org,space_id,actor,request_id,action,fingerprint,version,reason,checklist,target)
 VALUES(o,s,who,r,op,sig,v+1,why,checklist,target);
 result:=jsonb_build_object('version',v+1,'replay',false);
 END IF;
 END IF;
 PERFORM set_config('app.space_id',coalesce(old_space,''),true),set_config('app.org_id',coalesce(old_org,''),true);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION project_command(text,text,text,text,uuid,int,text,text,text,text[],text[],text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION project_command(text,text,text,text,uuid,int,text,text,text,text[],text[],text[]) TO rakazo_app;

-- The native departure hook uses an unqualified calendar table. Pin that lookup during a nested deletion.
ALTER FUNCTION public.schedule_departed_calendar_disconnect() SET search_path=pg_catalog,public,pg_temp;

-- A shared lock on the approved request serializes archive with concurrent writers,
-- including first archive when no lifecycle row exists. Revocations remain possible.
CREATE OR REPLACE FUNCTION torchling_governance.project_write_guard() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE s text; rec jsonb; o text;
BEGIN
 IF TG_TABLE_NAME='bots' AND TG_OP='UPDATE' THEN
 IF NEW."screenGeneration">OLD."screenGeneration" AND
 (to_jsonb(NEW)-'screenGeneration'-'updatedAt')=(to_jsonb(OLD)-'screenGeneration'-'updatedAt') THEN RETURN NEW; END IF; END IF;
 rec:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 s:=rec->>TG_ARGV[0];
 IF TG_ARGV[0]='disk' THEN
  SELECT native INTO s FROM file_spaces WHERE id=(rec->>'space_id')::uuid AND kind='project';
 ELSIF TG_ARGV[0]='thread' THEN
  SELECT "spaceId" INTO s FROM public.threads WHERE id=rec->>'threadId';
 END IF;
 IF s IS NOT NULL THEN
 SELECT org INTO o FROM workspace_requests WHERE kind='project' AND state='approved' AND result_id=s FOR SHARE;
 IF FOUND AND EXISTS(SELECT FROM project_lifecycle WHERE org=o AND space_id=s AND state='archived')
 THEN RAISE EXCEPTION 'Project archived' USING ERRCODE='P0409'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION project_write_guard() FROM PUBLIC,rakazo_app;
DO $guards$
DECLARE t text; col text;
BEGIN
 FOREACH t IN ARRAY ARRAY['work_orders','work_assignments','work_deliveries','work_events','work_previews','goals',
  'a_w5_work_decisions','a_w5_work_attempts','a_w5_work_schedules','a_w5_work_intents','a_w5_reminder_schedules',
  'a_w5_reminder_dispatch_intents','a_work_delegations','a_doc_assets','space_entries','group_messages','group_files',
  'torchling_discussion.replies','torchling_discussion.switches',
  'public.bots','public.tasks','public.threads','public.runs','public.routines','public.messages']
 LOOP
 col:=CASE WHEN t='space_entries' THEN 'disk' WHEN t='public.messages' THEN 'thread'
      WHEN t LIKE 'public.%' THEN 'spaceId' ELSE 'space_id' END;
 EXECUTE format('CREATE OR REPLACE TRIGGER project_archived BEFORE INSERT OR UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION torchling_governance.project_write_guard(%L)',t,col);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['group_conversations','group_invites','group_participants','group_bot_shares','a_w5_object_grants','space_grants','project_admin_grant','public.space_members']
 LOOP
 col:=CASE WHEN t='project_admin_grant' THEN 'project_id' WHEN t='space_grants' THEN 'disk'
      WHEN t='public.space_members' THEN 'spaceId' ELSE 'space_id' END;
 EXECUTE format('CREATE OR REPLACE TRIGGER project_archived BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION torchling_governance.project_write_guard(%L)',t,col);
 END LOOP;
END $guards$;
CREATE OR REPLACE TRIGGER project_archived_update BEFORE UPDATE OF name,dissolved_at ON group_conversations
 FOR EACH ROW EXECUTE FUNCTION project_write_guard('space_id');
CREATE OR REPLACE TRIGGER project_archived_roles BEFORE UPDATE OF role ON group_participants
 FOR EACH ROW WHEN (NEW.left_at IS NULL AND NEW.role IN ('owner','admin')) EXECUTE FUNCTION project_write_guard('space_id');
CREATE OR REPLACE FUNCTION torchling_governance.project_read_only(o text,s text) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM torchling_governance.project_lifecycle p WHERE p.org=o AND p.space_id=s AND p.state='archived')
$$;
REVOKE ALL ON FUNCTION project_read_only(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION project_read_only(text,text) TO rakazo_app;
COMMIT;
