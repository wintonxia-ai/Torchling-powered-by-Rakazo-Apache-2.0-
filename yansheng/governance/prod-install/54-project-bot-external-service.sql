-- PG15 online increment after 53. Apply as the governance owner.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
DO $$ BEGIN
 IF session_user<>'tlowner' OR current_user<>session_user OR pg_has_role('rakazo_app','tlowner','MEMBER')
 OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('tlowner','rakazo_app','rakazo_external_public_gateway',
 'rakazo_ext_callback_worker') AND (rolsuper OR rolbypassrls))
 THEN RAISE insufficient_privilege; END IF;
END $$;

CREATE TABLE IF NOT EXISTS torchling_governance.a_project_public_bots(
 org_id text NOT NULL REFERENCES public.organization(id), project_space_id text NOT NULL,
 bot_id text NOT NULL REFERENCES public.bots(id), enterprise_owned boolean NOT NULL DEFAULT true CHECK(enterprise_owned),
 custodian_user_id text NOT NULL REFERENCES public."user"(id),
 external_publish_authorized boolean NOT NULL DEFAULT false, authorized_by text, authorized_at timestamptz,
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','retired')),
 version int NOT NULL DEFAULT 1 CHECK(version>0), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org_id,bot_id), UNIQUE(org_id,project_space_id,bot_id),
 FOREIGN KEY(project_space_id,org_id) REFERENCES public.spaces(id,"organizationId"),
 CHECK(NOT external_publish_authorized OR (authorized_by IS NOT NULL AND authorized_at IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS torchling_governance.a_project_public_bot_events(
 org_id text NOT NULL, bot_id text NOT NULL, version int NOT NULL, actor text NOT NULL,
 action text NOT NULL CHECK(action IN ('register','authorizeProjectBot','reassignCustodian')),
 old_custodian text, custodian text NOT NULL, authorized boolean NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(org_id,bot_id,version)
);
ALTER TABLE a_project_public_bots ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_project_public_bots FORCE ROW LEVEL SECURITY;
ALTER TABLE a_project_public_bot_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_project_public_bot_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON a_project_public_bots,a_project_public_bot_events
 FROM PUBLIC,rakazo_app,rakazo_external_public_gateway,rakazo_ext_callback_worker;
DROP POLICY IF EXISTS project_public_bots_org ON a_project_public_bots;
CREATE POLICY project_public_bots_org ON a_project_public_bots TO tlowner
 USING(org_id=nullif(current_setting('app.org_id',true),''))
 WITH CHECK(org_id=nullif(current_setting('app.org_id',true),''));
DROP POLICY IF EXISTS project_public_history ON a_project_public_bot_events;
CREATE POLICY project_public_history ON a_project_public_bot_events FOR SELECT TO tlowner
 USING(org_id=nullif(current_setting('app.org_id',true),''));
DROP POLICY IF EXISTS project_public_record ON a_project_public_bot_events;
CREATE POLICY project_public_record ON a_project_public_bot_events FOR INSERT TO tlowner
 WITH CHECK(org_id=nullif(current_setting('app.org_id',true),''));
CREATE OR REPLACE TRIGGER immutable_project_bot_history BEFORE UPDATE OR DELETE OR TRUNCATE ON a_project_public_bot_events
 FOR EACH STATEMENT EXECUTE FUNCTION reject_event_change();

-- Quotas run in the cross-Space transaction, which has no guaranteed organization GUC.
-- Restore caller settings before return. PostgreSQL rolls local changes back on exception.
CREATE OR REPLACE FUNCTION torchling_governance.enterprise_owned_bot_ids(uid text) RETURNS text[]
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE prior text:=current_setting('app.org_id',true); o text; ids text[]:='{}';
BEGIN
 IF uid IS NULL OR (uid IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')
   AND public.app_rls_bypass() IS NOT TRUE) THEN RAISE insufficient_privilege; END IF;
 FOR o IN SELECT DISTINCT s."organizationId" FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId"
  WHERE b."userId"=uid AND s."organizationId" IS NOT NULL LOOP
  PERFORM set_config('app.org_id',o,true);
  ids:=ids||ARRAY(SELECT r.bot FROM public_bot_resource_spaces r JOIN public.bots b ON b.id=r.bot
   WHERE r.org=o AND b."userId"=uid
   UNION SELECT p.bot_id FROM a_project_public_bots p JOIN public.bots b ON b.id=p.bot_id
   WHERE p.org_id=o AND b."userId"=uid AND p.enterprise_owned);
 END LOOP;
 PERFORM set_config('app.org_id',coalesce(prior,''),true);
 RETURN ids;
END $$;
REVOKE ALL ON FUNCTION enterprise_owned_bot_ids(text)
 FROM PUBLIC,rakazo_app,rakazo_external_public_gateway,rakazo_ext_callback_worker;
GRANT EXECUTE ON FUNCTION enterprise_owned_bot_ids(text) TO rakazo_app;

-- Resolve lifecycle under its existing FORCE policy, including when the caller
-- is a worker with no user or the administrator is in a different Space.
CREATE OR REPLACE FUNCTION torchling_governance.external_project_open(o text,s text) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp
 AS $$
DECLARE applicant_id text; ok boolean; prev_s text:=current_setting('app.space_id',true);
 prev_u text:=current_setting('app.user_id',true); prev_r text:=current_setting('app.rls_bypass',true);
BEGIN
 IF o IS NULL OR o IS DISTINCT FROM nullif(current_setting('app.org_id',true),'') THEN RAISE insufficient_privilege; END IF;
 SELECT w.applicant INTO applicant_id FROM workspace_requests w JOIN public.spaces sp ON sp.id=w.result_id
 JOIN company_workspaces c ON c.org=w.org AND c.shared<>sp.id
 WHERE w.org=o AND w.kind='project' AND w.state='approved' AND w.result_id=s
 AND sp."organizationId"=o AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL
 AND NOT EXISTS(SELECT FROM personal_workspaces a WHERE a.space=s)
 AND NOT EXISTS(SELECT FROM ai_organizations a WHERE a.space_id=s)
 AND NOT EXISTS(SELECT FROM public_bot_resource_spaces r WHERE r.space=s);
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM set_config('app.space_id',s,true),set_config('app.user_id',applicant_id,true),set_config('app.rls_bypass','off',true);
 ok:=NOT EXISTS(SELECT FROM project_lifecycle l WHERE l.org=o AND l.space_id=s AND l.state='archived');
 PERFORM set_config('app.space_id',coalesce(prev_s,''),true),set_config('app.user_id',coalesce(prev_u,''),true),
  set_config('app.rls_bypass',coalesce(prev_r,''),true);
 RETURN ok;
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.external_project_member(o text,s text,uid text) RETURNS uuid
 LANGUAGE plpgsql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE pid uuid;
BEGIN
 SELECT p.principal_id INTO pid FROM public.member m JOIN public."user" u ON u.id=m."userId"
 JOIN public.space_members sm USING("organizationId","userId")
 JOIN rakazo_organization_binding k ON k.platform_organization_id=m."organizationId"
 JOIN principals p ON p.organization_id=k.organization_id AND p.platform='rakazo' AND p.kind='human'
  AND p.platform_account_id=u.id AND p.status='active'
 WHERE m."organizationId"=o AND u.id=uid AND u."deactivatedAt" IS NULL AND sm."spaceId"=s
 AND sm.role IN ('owner','admin','member') AND m.role IN ('owner','admin','member')
 AND EXISTS(SELECT FROM visible_workspaces(o,uid) v WHERE v.id=s AND v.kind='project')
 FOR SHARE OF m,u,sm,p;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 RETURN pid;
END $$;

-- Authoritative project identity, also used to list eligible but not yet authorized candidates.
CREATE OR REPLACE FUNCTION torchling_governance.external_project_bot(o text,b text) RETURNS SETOF a_project_public_bots
 LANGUAGE sql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT pb.* FROM a_project_public_bots pb
 JOIN public.bots bot ON bot.id=pb.bot_id AND bot."spaceId"=pb.project_space_id AND bot."userId"=pb.custodian_user_id
 JOIN rakazo_organization_binding k ON k.platform_organization_id=pb.org_id
 JOIN principals p ON p.organization_id=k.organization_id AND p.bot_id=bot.id AND p.platform='rakazo'
  AND p.kind='private_ai' AND p.status='active' AND p.platform_account_id='project-public-bot:'||bot.id
 WHERE pb.org_id=o AND pb.bot_id=b AND pb.enterprise_owned AND pb.status='active'
 AND bot."archivedAt" IS NULL AND bot."parentBotId" IS NULL AND bot."spawnKey" IS NULL
 AND external_project_open(o,pb.project_space_id) AND bot_principal_active(o,b)
 AND NOT EXISTS(SELECT FROM public_bot_resource_spaces r WHERE r.bot=b)
 AND NOT EXISTS(SELECT FROM representative_posts rp WHERE rp.bot=b)
 AND NOT EXISTS(SELECT FROM public_bot_catalog c WHERE c.bot=b)
$$;

CREATE OR REPLACE FUNCTION torchling_governance.external_service_bot_active(o text,b text,u text DEFAULT NULL)
 RETURNS TABLE(bot_scope text,source_space_id text,ledger_disk_id uuid,custodian_user_id text)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 IF o IS NULL OR o IS DISTINCT FROM nullif(current_setting('app.org_id',true),'') THEN RAISE insufficient_privilege; END IF;
 IF u IS NOT NULL THEN
  IF NOT EXISTS(SELECT FROM public.member m JOIN public."user" usr ON m."userId"=usr.id
   WHERE m."organizationId"=o AND usr.id=u AND m.role IN ('owner','admin') AND usr."deactivatedAt" IS NULL)
  THEN RETURN; END IF;
  -- Serialize publication with suspension, principal revocation and project archival.
  PERFORM FROM a_project_public_bots pb WHERE pb.org_id=o AND pb.bot_id=b FOR SHARE;
  PERFORM FROM public.bots bot JOIN public.spaces sp ON sp.id=bot."spaceId"
   JOIN rakazo_organization_binding k ON k.platform_organization_id=sp."organizationId"
   JOIN principals p ON p.organization_id=k.organization_id AND p.platform='rakazo' AND p.bot_id=bot.id
   WHERE bot.id=b AND sp."organizationId"=o FOR SHARE OF bot,sp,p;
 END IF;
 RETURN QUERY SELECT 'project_public'::text,pb.project_space_id,NULL::uuid,pb.custodian_user_id
 FROM external_project_bot(o,b) pb WHERE pb.external_publish_authorized;
 IF FOUND THEN RETURN; END IF;
 IF u IS NOT NULL AND NOT ledger_active(o,b,u) THEN RETURN; END IF;
 RETURN QUERY SELECT 'enterprise_public'::text,r.space,l.resource_file_space_id,bot."userId"
 FROM public_bot_resource_spaces r JOIN public.bots bot ON bot.id=r.bot AND bot."spaceId"=r.space AND bot."archivedAt" IS NULL
 JOIN public.spaces s ON s.id=r.space AND s."organizationId"=o AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 JOIN rakazo_organization_binding k ON k.platform_organization_id=o
 JOIN principals p ON p.organization_id=k.organization_id AND p.bot_id=b
  AND p.kind='public_ai' AND p.platform='rakazo' AND p.status='active'
 JOIN public_roster a ON a.principal_id=p.principal_id AND a.position_id IS NOT NULL
 LEFT JOIN a_public_bot_ledger_policies l ON l.org_id=o AND l.bot_id=b
 WHERE r.org=o AND r.bot=b AND (u IS NULL OR l.resource_file_space_id IS NOT NULL)
 AND NOT EXISTS(SELECT FROM a_project_public_bots pb WHERE pb.org_id=o AND pb.bot_id=b);
END $$;
REVOKE ALL ON FUNCTION external_service_bot_active(text,text,text),external_project_open(text,text),
 external_project_member(text,text,text),external_project_bot(text,text)
 FROM PUBLIC,rakazo_app,rakazo_external_public_gateway,rakazo_ext_callback_worker;

CREATE OR REPLACE FUNCTION torchling_governance.external_reviewer_active(o text,b text)
 RETURNS boolean LANGUAGE sql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT EXISTS(SELECT FROM external_service_bot_active(o,b,NULL))
$$;
REVOKE ALL ON FUNCTION external_reviewer_active(text,text) FROM PUBLIC,rakazo_app,rakazo_external_public_gateway,rakazo_ext_callback_worker;

-- New policies may point to a project Bot without constructing a ledger disk.
ALTER TABLE a_public_bot_task_policy
 ADD COLUMN IF NOT EXISTS bot_scope text NOT NULL DEFAULT 'enterprise_public',
 DROP CONSTRAINT IF EXISTS a_public_bot_task_policy_org_id_bot_id_fkey;
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='a_public_bot_task_policy'::regclass AND conname='task_bot_scope') THEN
  ALTER TABLE a_public_bot_task_policy
   ADD CONSTRAINT task_bot_scope CHECK(bot_scope IN ('enterprise_public','project_public')) NOT VALID,
   ADD CONSTRAINT task_bot_org FOREIGN KEY(org_id) REFERENCES public.organization(id) NOT VALID,
   ADD CONSTRAINT task_bot_ref FOREIGN KEY(bot_id) REFERENCES public.bots(id) NOT VALID;
 END IF;
END $$;
-- Replace the old (PG-truncated name) FK with explicit MATCH SIMPLE. Non-NULL
-- company links retain deletion protection. Only project assignments may omit the disk.
ALTER TABLE a_org_linked_public_bots
 DROP CONSTRAINT IF EXISTS a_org_linked_public_bots_org_id_public_bot_id_source_file__fkey,
 ALTER COLUMN source_file_space_id DROP NOT NULL;
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='a_org_linked_public_bots'::regclass AND conname='linked_enterprise_disk') THEN
  ALTER TABLE a_org_linked_public_bots ADD CONSTRAINT linked_enterprise_disk
   FOREIGN KEY(org_id,public_bot_id,source_file_space_id)
   REFERENCES a_public_bot_ledger_policies(org_id,bot_id,resource_file_space_id) MATCH SIMPLE NOT VALID;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION torchling_governance.external_assignment() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE scope text;
BEGIN
 SELECT service_scope INTO scope FROM ai_organizations WHERE id=NEW.ai_org_id AND org=NEW.org_id;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 IF scope='external_public' THEN
  IF TG_OP='UPDATE' AND NEW.status<>'active' AND
    ROW(OLD.org_id,OLD.ai_org_id,OLD.public_bot_id,OLD.source_file_space_id) IS NOT DISTINCT FROM
    ROW(NEW.org_id,NEW.ai_org_id,NEW.public_bot_id,NEW.source_file_space_id) THEN RETURN NEW; END IF;
  SELECT p.bot_scope INTO scope FROM a_external_service_clients c JOIN a_public_bot_task_policy p USING(org_id)
   CROSS JOIN LATERAL external_service_bot_active(p.org_id,p.bot_id,NULL) svc
   WHERE c.org_id=NEW.org_id AND c.ai_org_id=NEW.ai_org_id AND p.bot_id=NEW.public_bot_id AND p.strict_task_mode
   AND p.bot_scope=svc.bot_scope AND c.nodes @> jsonb_build_array(jsonb_build_object('botId',NEW.public_bot_id));
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  IF scope='project_public' THEN
   IF NEW.source_file_space_id IS NOT NULL THEN RAISE insufficient_privilege; END IF;
   RETURN NEW;
  END IF;
 END IF;
 IF NEW.source_file_space_id IS NULL OR NOT EXISTS(SELECT FROM a_public_bot_ledger_policies l
  WHERE l.org_id=NEW.org_id AND l.bot_id=NEW.public_bot_id AND l.resource_file_space_id=NEW.source_file_space_id)
 THEN RAISE insufficient_privilege; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER external_active_assignment BEFORE INSERT OR UPDATE ON a_org_linked_public_bots
 FOR EACH ROW EXECUTE FUNCTION external_assignment();
REVOKE ALL ON FUNCTION external_assignment() FROM PUBLIC,rakazo_app,rakazo_external_public_gateway,rakazo_ext_callback_worker;

CREATE OR REPLACE FUNCTION torchling_governance.guard_external_duty() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE target text; o text; prior text:=current_setting('app.org_id',true); team uuid; project text;
BEGIN
 CASE TG_TABLE_NAME
 WHEN 'public_roster' THEN SELECT bot_id INTO target FROM principals WHERE principal_id=OLD.principal_id AND platform='rakazo' AND kind='public_ai';
 WHEN 'principals' THEN target:=OLD.bot_id;
 WHEN 'bots' THEN target:=OLD.id;
 WHEN 'a_project_public_bots' THEN
  IF TG_OP='UPDATE' AND NEW.status='active' AND NEW.external_publish_authorized THEN RETURN NEW; END IF;
  target:=OLD.bot_id;
 WHEN 'spaces' THEN project:=OLD.id; o:=OLD."organizationId";
 WHEN 'project_lifecycle' THEN
  project:=NEW.space_id;
  SELECT "organizationId" INTO o FROM public.spaces WHERE id=project AND "organizationId"=NEW.org FOR UPDATE;
 WHEN 'a_org_linked_public_bots' THEN
  target:=OLD.public_bot_id; team:=OLD.ai_org_id;
  IF TG_OP='UPDATE' AND NEW.status='active' AND NEW.public_bot_id=target AND NEW.ai_org_id=team AND NEW.org_id=OLD.org_id THEN RETURN NEW; END IF;
 END CASE;
 IF target IS NOT NULL THEN
  -- Do not read any FORCE-scoped registry until the native row identifies the tenant.
  SELECT s."organizationId" INTO o FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId" WHERE b.id=target;
 END IF;
 IF o IS NOT NULL THEN
  PERFORM set_config('app.org_id',o,true);
  IF EXISTS(SELECT FROM a_org_linked_public_bots l JOIN ai_organizations ai ON ai.id=l.ai_org_id AND ai.org=l.org_id
    WHERE l.org_id=o AND l.status='active' AND (team IS NULL OR ai.id=team)
    AND ai.service_scope='external_public' AND ai.public_publish_state='published'
    AND (l.public_bot_id=target OR (project IS NOT NULL AND EXISTS(SELECT FROM public.bots b
      WHERE b.id=l.public_bot_id AND b."spaceId"=project))))
  THEN RAISE EXCEPTION '请先补位替换成员，或先整组一键下线' USING ERRCODE='23514',DETAIL='EXTERNAL_DUTY_ACTIVE'; END IF;
  PERFORM set_config('app.org_id',coalesce(prior,''),true);
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 PERFORM set_config('app.org_id',coalesce(prior,''),true);
 RAISE;
END $$;
REVOKE ALL ON FUNCTION guard_external_duty() FROM PUBLIC,rakazo_app,rakazo_external_public_gateway,rakazo_ext_callback_worker;
CREATE OR REPLACE TRIGGER external_principal BEFORE UPDATE OF status ON principals FOR EACH ROW
 WHEN (OLD.platform='rakazo' AND OLD.kind IN ('public_ai','private_ai') AND NEW.status<>'active') EXECUTE FUNCTION guard_external_duty();
CREATE OR REPLACE TRIGGER external_project_bot BEFORE UPDATE OF status,external_publish_authorized OR DELETE ON a_project_public_bots
 FOR EACH ROW EXECUTE FUNCTION guard_external_duty();
CREATE OR REPLACE TRIGGER external_project_archive BEFORE INSERT OR UPDATE OF state ON project_lifecycle
 FOR EACH ROW WHEN (NEW.state='archived') EXECUTE FUNCTION guard_external_duty();
CREATE OR REPLACE TRIGGER external_project_pause BEFORE UPDATE OF "pausedAt","deletingAt" ON public.spaces
 FOR EACH ROW WHEN (NEW."pausedAt" IS NOT NULL OR NEW."deletingAt" IS NOT NULL) EXECUTE FUNCTION guard_external_duty();

-- Preserve immutable identities. The only owner transition must match an audited,
-- same-transaction handoff and both native and registered custody.
CREATE OR REPLACE FUNCTION torchling_governance.guard_principal() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Revoke a principal to retain its identity history'; END IF;
 IF TG_OP='UPDATE' THEN
  IF ROW(OLD.principal_id,OLD.organization_id,OLD.kind,OLD.platform,OLD.platform_account_id,OLD.bot_id,OLD.created_at)
    IS DISTINCT FROM ROW(NEW.principal_id,NEW.organization_id,NEW.kind,NEW.platform,NEW.platform_account_id,NEW.bot_id,NEW.created_at)
    OR (OLD.status='revoked' AND NEW.status<>'revoked') THEN RAISE EXCEPTION 'Principal binding is immutable'; END IF;
  IF OLD.owner_id IS DISTINCT FROM NEW.owner_id THEN
   IF current_user<>'tlowner' OR OLD.kind<>'private_ai' OR OLD.platform<>'rakazo' OR OLD.status<>'active'
    OR NEW.status<>'active' OR OLD.platform_account_id<>'project-public-bot:'||OLD.bot_id OR NOT EXISTS(
     SELECT FROM a_project_public_bots pb JOIN a_project_public_bot_events ev USING(org_id,bot_id,version)
     JOIN rakazo_organization_binding k ON k.platform_organization_id=pb.org_id AND k.organization_id=OLD.organization_id
     JOIN public.bots b ON b.id=pb.bot_id AND b."spaceId"=pb.project_space_id AND b."userId"=pb.custodian_user_id
     JOIN principals h ON h.principal_id=NEW.owner_id AND h.kind='human' AND h.status='active' AND h.platform='rakazo'
      AND h.platform_account_id=pb.custodian_user_id AND h.organization_id=k.organization_id
     WHERE pb.bot_id=OLD.bot_id AND pb.status='active' AND ev.action='reassignCustodian'
     AND ev.custodian=pb.custodian_user_id AND ev.xmin=pg_current_xact_id()::xid)
   THEN RAISE EXCEPTION 'Principal binding is immutable'; END IF;
  END IF;
  NEW.updated_at:=clock_timestamp();
 END IF;
 IF TG_OP='INSERT' AND NEW.status<>'pending' THEN RAISE EXCEPTION 'New registrations must be pending'; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.register_project_public_bot(
 o text,project_space_id text,bot_id text,custodian_uid text,authorize_external boolean,actor text,internal_disk_read boolean DEFAULT false)
 RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE owner_pid uuid; disk uuid; pid uuid;
BEGIN
 IF session_user<>'tlowner' OR current_user<>'tlowner' OR o IS NULL OR o IS DISTINCT FROM current_setting('app.org_id',true)
 OR NOT EXISTS(SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
  WHERE m."organizationId"=o AND m."userId"=actor AND m.role IN ('owner','admin'))
 THEN RAISE insufficient_privilege; END IF;
 PERFORM FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId"
 WHERE b.id=$3 AND s.id=$2 AND s."organizationId"=o AND b."userId"=custodian_uid AND b."archivedAt" IS NULL
 AND b."parentBotId" IS NULL AND b."spawnKey" IS NULL AND b."computerId" IS NULL
 AND NOT b."crossSpaceCommunication" AND NOT b."dailyCheckIns" AND NOT b."fleetManagement"
 AND b.xmin=pg_current_xact_id()::xid AND NOT EXISTS(SELECT FROM representative_posts rp WHERE rp.bot=b.id)
 AND NOT EXISTS(SELECT FROM public_bot_resource_spaces r WHERE r.bot=b.id) FOR UPDATE OF b,s;
 IF NOT FOUND OR NOT external_project_open(o,$2) THEN RAISE insufficient_privilege; END IF;
 owner_pid:=external_project_member(o,$2,custodian_uid);
 INSERT INTO principals(organization_id,kind,platform,platform_account_id,owner_id,bot_id,verification_reference)
 SELECT organization_id,'private_ai','rakazo','project-public-bot:'||$3,owner_pid,$3,'project-public:'||$2
 FROM rakazo_organization_binding WHERE platform_organization_id=o RETURNING principal_id INTO STRICT pid;
 UPDATE principals SET status='active' WHERE principal_id=pid;
 INSERT INTO a_project_public_bots(org_id,project_space_id,bot_id,custodian_user_id,external_publish_authorized,authorized_by,authorized_at)
 VALUES(o,$2,$3,custodian_uid,authorize_external,CASE WHEN authorize_external THEN actor END,CASE WHEN authorize_external THEN clock_timestamp() END);
 INSERT INTO a_project_public_bot_events(org_id,bot_id,version,actor,action,custodian,authorized)
 VALUES(o,$3,1,actor,'register',custodian_uid,authorize_external);
 IF internal_disk_read THEN
  SELECT f.id INTO STRICT disk FROM file_spaces f WHERE f.org=o AND f.native=$2 AND f.kind='project';
  INSERT INTO space_grants(space_id,subject_type,subject_id,role) VALUES(disk,'bot',$3,'access');
  INSERT INTO file_grant_events(org,actor,space_id,subject_type,subject_id,new_role) VALUES(o,actor,disk,'bot',$3,'access');
 END IF;
END $$;
REVOKE ALL ON FUNCTION register_project_public_bot(text,text,text,text,boolean,text,boolean)
 FROM PUBLIC,rakazo_app,rakazo_external_public_gateway,rakazo_ext_callback_worker;

CREATE OR REPLACE FUNCTION torchling_governance.external_project_change(o text,actor text,x jsonb) RETURNS jsonb
 LANGUAGE plpgsql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE pb a_project_public_bots; op text:=x->>'action'; next_uid text:=x->>'custodianUserId';
 new_owner uuid; old_uid text; grant_publish boolean;
BEGIN
 SELECT * INTO pb FROM a_project_public_bots WHERE org_id=o AND bot_id=x->>'botId' AND status='active' FOR UPDATE;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 IF pb.version IS DISTINCT FROM (x->>'expectedVersion')::int THEN RAISE serialization_failure; END IF;
 PERFORM FROM public.bots b JOIN public.spaces sp ON sp.id=b."spaceId" AND sp."organizationId"=o
  WHERE b.id=pb.bot_id AND b."spaceId"=pb.project_space_id AND b."archivedAt" IS NULL
   AND b."userId"=pb.custodian_user_id FOR UPDATE OF b FOR SHARE OF sp;
 IF NOT FOUND OR NOT EXISTS(SELECT FROM external_project_bot(o,pb.bot_id)) THEN RAISE insufficient_privilege; END IF;
 old_uid:=pb.custodian_user_id;
 IF op='authorizeProjectBot' THEN
  IF jsonb_typeof(x->'authorized') IS DISTINCT FROM 'boolean' THEN RAISE check_violation; END IF;
  grant_publish:=(x->>'authorized')::boolean;
  UPDATE a_project_public_bots SET external_publish_authorized=grant_publish,
   authorized_by=CASE WHEN grant_publish THEN actor END,authorized_at=CASE WHEN grant_publish THEN clock_timestamp() END,
   version=version+1,updated_at=clock_timestamp() WHERE org_id=o AND bot_id=pb.bot_id RETURNING * INTO pb;
 ELSIF op='reassignCustodian' THEN
  new_owner:=external_project_member(o,pb.project_space_id,next_uid);
  UPDATE a_project_public_bots SET custodian_user_id=next_uid,version=version+1,updated_at=clock_timestamp()
   WHERE org_id=o AND bot_id=pb.bot_id RETURNING * INTO pb;
  UPDATE public.bots SET "userId"=next_uid,"updatedAt"=now() WHERE id=pb.bot_id AND "spaceId"=pb.project_space_id;
  UPDATE public.threads t SET "userId"=next_uid WHERE t."botId"=pb.bot_id AND t."spaceId"=pb.project_space_id
   AND t."userId"=old_uid AND t."groupId" IS NULL AND t."helperBotId" IS NULL AND t."externalConversationId" IS NULL
   AND coalesce((to_jsonb(t)->>'isHome')::boolean,true);
  UPDATE public.agent_skills s SET "userId"=next_uid,"updatedAt"=now()
   WHERE s."spaceId"=pb.project_space_id AND s."userId"=old_uid AND s."organizationId" IS NULL AND s.source='user'
   AND NOT s."allSpaces" AND EXISTS(SELECT FROM bot_skill_bindings b WHERE b.org=o AND b.space_id=pb.project_space_id
    AND b.bot_id=pb.bot_id AND b.user_id=old_uid AND b.skill=s.id AND b.bind_kind='direct'
    AND b.source_kind IN ('custom','trained') AND b.state<>'unbound')
   AND NOT EXISTS(SELECT FROM bot_skill_bindings other WHERE other.skill=s.id AND other.bot_id<>pb.bot_id);
  UPDATE bot_skill_bindings SET user_id=next_uid,updated_at=clock_timestamp()
   WHERE org=o AND bot_id=pb.bot_id AND space_id=pb.project_space_id AND user_id=old_uid;
 ELSE RAISE insufficient_privilege; END IF;
 INSERT INTO a_project_public_bot_events(org_id,bot_id,version,actor,action,old_custodian,custodian,authorized)
 VALUES(o,pb.bot_id,pb.version,actor,op,old_uid,pb.custodian_user_id,pb.external_publish_authorized);
 IF op='reassignCustodian' THEN
  UPDATE principals SET owner_id=new_owner WHERE platform='rakazo' AND bot_id=pb.bot_id AND kind='private_ai'
   AND status='active' AND platform_account_id='project-public-bot:'||pb.bot_id;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 END IF;
 RETURN jsonb_build_object('version',pb.version);
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.external_bot_candidates(o text,actor text) RETURNS jsonb
 LANGUAGE sql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 WITH choices AS (
  SELECT r.bot id,'enterprise_public' scope,NULL::text project,NULL::text custodian,true authorized,1 ver
  FROM public_bot_resource_spaces r WHERE r.org=o AND ledger_active(o,r.bot,actor)
   AND NOT EXISTS(SELECT FROM a_project_public_bots x WHERE x.org_id=o AND x.bot_id=r.bot)
   AND NOT EXISTS(SELECT FROM personal_workspaces h WHERE h.space=r.space)
   AND NOT EXISTS(SELECT FROM ai_organizations a WHERE a.space_id=r.space)
  UNION ALL
  SELECT pb.bot_id,'project_public',pb.project_space_id,pb.custodian_user_id,pb.external_publish_authorized,pb.version
  FROM a_project_public_bots r CROSS JOIN LATERAL external_project_bot(o,r.bot_id) pb WHERE r.org_id=o
 )
 SELECT jsonb_build_object('bots',coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
  'botId',b.id,'name',b.name,'botScope',c.scope,'projectSpaceId',c.project,'projectSpaceName',sp.name,
  'custodianUserId',c.custodian,'custodianName',usr.name,'externalPublishAuthorized',c.authorized,
  'version',c.ver,'hasLedger',l.bot_id IS NOT NULL,'hasPolicy',p.bot_id IS NOT NULL,
  'boundSkills',ARRAY(SELECT k.skill FROM bot_skill_bindings k JOIN public.agent_skills sk ON sk.id=k.skill
   WHERE k.org=o AND k.bot_id=b.id AND k.space_id=b."spaceId" AND sk."spaceId"=k.space_id
   AND k.user_id=b."userId" AND sk."userId"=k.user_id AND k.state='enabled' AND k.bind_kind='direct'
   AND k.source_kind IN ('custom','trained') AND sk.source='user' AND sk."organizationId" IS NULL
   AND (c.scope='enterprise_public' OR NOT sk."allSpaces")
   AND k.skill !~* '^(platform|builtin):' AND NOT EXISTS(SELECT FROM skill_center_installs i WHERE i.native_id=sk.id)
   AND k.version=encode(sha256(convert_to(sk.content,'UTF8')),'hex') ORDER BY k.skill)
 )) ORDER BY b.name,b.id),'[]'::jsonb)) FROM choices c JOIN public.bots b ON b.id=c.id
 LEFT JOIN public.spaces sp ON sp.id=c.project LEFT JOIN public."user" usr ON usr.id=c.custodian
 LEFT JOIN a_public_bot_ledger_policies l ON l.org_id=o AND l.bot_id=b.id
 LEFT JOIN a_public_bot_task_policy p ON p.org_id=o AND p.bot_id=b.id AND p.bot_scope=c.scope AND p.strict_task_mode
$$;

-- The tenant policy hides other organizations even from tlowner. Check for
-- identifier conflicts without exporting their keys or weakening that policy.
CREATE OR REPLACE FUNCTION torchling_governance.external_identifiers_used(clients text[],kids text[]) RETURNS boolean
 LANGUAGE plpgsql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE prior text:=current_setting('app.org_id',true); tenant text; taken boolean:=false;
BEGIN
 FOR tenant IN SELECT id FROM public.organization LOOP
  PERFORM set_config('app.org_id',tenant,true);
  taken:=EXISTS(SELECT FROM a_external_service_clients c WHERE c.org_id=tenant
   AND (c.client_id=ANY(clients) OR c.key_id=ANY(kids)));
  EXIT WHEN taken;
 END LOOP;
 PERFORM set_config('app.org_id',coalesce(prior,''),true);
 RETURN taken;
END $$;
REVOKE ALL ON FUNCTION external_identifiers_used(text[],text[])
 FROM PUBLIC,rakazo_app,rakazo_external_public_gateway,rakazo_ext_callback_worker;

-- Share the same freeze and topology checks with the owner-only provisioning scripts.
CREATE OR REPLACE FUNCTION torchling_governance.external_service_command(o text,actor text,x jsonb) RETURNS jsonb
 LANGUAGE plpgsql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE op text:=x->>'action'; cfg jsonb:=x->'client'; svc record;
 c a_external_service_clients; team uuid; dest text; bot text; policy jsonb; ids text[]; bundle jsonb;
 graph jsonb; n jsonb; result jsonb; was_live boolean;
BEGIN
 IF o IS NULL OR o IS DISTINCT FROM nullif(current_setting('app.org_id',true),'') OR actor IS NULL OR NOT EXISTS(
 SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 WHERE m."organizationId"=o AND u.id=actor AND m.role IN ('owner','admin')) THEN RAISE insufficient_privilege; END IF;

 IF op='policy' THEN
  bot:=x->>'botId'; policy:=x->'policy';
  SELECT * INTO svc FROM external_service_bot_active(o,bot,actor);
  IF NOT FOUND OR policy->>'strictTaskMode' IS DISTINCT FROM 'true' THEN RAISE insufficient_privilege; END IF;
  ids:=ARRAY(SELECT jsonb_array_elements_text(policy->'boundSkillIds'));
  -- Freeze only explicitly bound, digest-verified, bot-local dedicated skills.
  SELECT jsonb_agg(jsonb_build_object('skill',b.skill,'body',s.content,'version',b.version,'sourceKind',b.source_kind))
  INTO bundle FROM bot_skill_bindings b JOIN public.bots botrow ON botrow.id=b.bot_id AND botrow."spaceId"=b.space_id
  JOIN public.agent_skills s ON s.id=b.skill AND s."spaceId"=b.space_id AND s."userId"=botrow."userId"
  WHERE b.org=o AND b.bot_id=bot AND b.skill=ANY(ids) AND b.user_id=botrow."userId"
    AND b.bind_kind='direct' AND b.state='enabled' AND b.source_kind IN ('custom','trained')
    AND (svc.bot_scope='enterprise_public' OR NOT s."allSpaces")
    AND b.skill !~* '^(platform|builtin):' AND s.source='user' AND s."organizationId" IS NULL
    AND NOT EXISTS(SELECT FROM skill_center_installs i WHERE i.native_id=s.id)
    AND b.version=encode(sha256(convert_to(s.content,'UTF8')),'hex');
  IF coalesce(jsonb_array_length(bundle),0)<>cardinality(ids) OR cardinality(ids) NOT BETWEEN 1 AND 2 THEN
   RAISE check_violation USING DETAIL='BOT_POLICY_REQUIRED'; END IF;
  INSERT INTO a_public_bot_task_policy AS p(org_id,bot_id,bot_scope,strict_task_mode,allowed_tools,bound_skill_ids,skill_bundle,
    exploration_cap,caution_floor,verification_floor,out_of_scope_reply)
  VALUES(o,bot,svc.bot_scope,true,ARRAY(SELECT jsonb_array_elements_text(policy->'allowedTools')),ids,bundle,
   (policy->>'explorationCap')::int,(policy->>'cautionFloor')::int,(policy->>'verificationFloor')::int,policy->>'outOfScopeReply')
  ON CONFLICT(org_id,bot_id) DO UPDATE SET bot_scope=excluded.bot_scope,strict_task_mode=true,allowed_tools=excluded.allowed_tools,
   bound_skill_ids=excluded.bound_skill_ids,skill_bundle=excluded.skill_bundle,exploration_cap=excluded.exploration_cap,
   caution_floor=excluded.caution_floor,verification_floor=excluded.verification_floor,
   out_of_scope_reply=excluded.out_of_scope_reply,version=p.version+1
  WHERE NOT EXISTS(SELECT FROM a_external_service_clients ec WHERE ec.org_id=o AND ec.status='published'
    AND ec.nodes @> jsonb_build_array(jsonb_build_object('botId',bot)))
  RETURNING jsonb_build_object('version',version) INTO result;
  IF result IS NULL THEN RAISE serialization_failure; END IF;
  RETURN result;
 ELSIF op='create' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(cfg->>'keyId',1160));
  IF external_identifiers_used(ARRAY[cfg->>'clientId'],ARRAY[cfg->>'keyId']) THEN RAISE unique_violation; END IF;
  team:=gen_random_uuid(); dest:='external-'||team; graph:=x->'nodes';
  INSERT INTO public.spaces(id,"organizationId",name) VALUES(dest,o,x->>'name');
  INSERT INTO ai_organizations(id,org,owner_id,space_id,leader,kind,name,charter,request_id,service_scope)
  VALUES(team,o,actor,dest,graph#>>'{0,botId}','custom',x->>'name',x->>'charter',(x->>'requestId')::uuid,'external_public');
  INSERT INTO a_external_service_clients(org_id,client_id,ai_org_id,key_id,ed25519_public_key,canary_percent,
   daily_budget_micros,monthly_budget_micros,per_user_rpm,concurrency_limit,allowed_media_hosts,allowed_tool_hosts,
   tools,callback_base,offline_notice,retention_days,nodes,review_routes)
  VALUES(o,cfg->>'clientId',team,cfg->>'keyId',cfg->>'publicKey',(cfg->>'canaryPercent')::int,
   (cfg->>'dailyBudgetMicros')::bigint,(cfg->>'monthlyBudgetMicros')::bigint,(cfg->>'perUserRpm')::int,
   (cfg->>'concurrency')::int,ARRAY(SELECT jsonb_array_elements_text(cfg->'allowedMediaHosts')),
   ARRAY(SELECT jsonb_array_elements_text(cfg->'allowedToolHosts')),cfg->'tools',cfg->>'callbackBase',
   cfg->>'offlineNotice',(cfg->>'retentionDays')::int,graph,coalesce(cfg->'reviewRoutes','{}')) RETURNING * INTO c;
 ELSE
  SELECT * INTO c FROM a_external_service_clients WHERE org_id=o AND client_id=x->>'clientId' FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  team:=c.ai_org_id; graph:=c.nodes;
  IF op='audit' THEN
   SELECT jsonb_build_object('clientId',c.client_id,'status',c.status,'version',c.version,'edition',c.workflow_edition,
    'canaryPercent',c.canary_percent,'nodes',graph,'turns',count(*),'tokens',coalesce(sum(tokens),0),
    'costMicros',coalesce(sum(cost_micros),0),'lastTurnAt',max(created_at)) INTO result
   FROM a_external_session_turns WHERE org_id=o AND client_id=c.client_id AND retention_until>now();
   RETURN result;
  END IF;
  IF c.version IS DISTINCT FROM (x->>'expectedVersion')::int THEN RAISE serialization_failure; END IF;
  PERFORM FROM ai_organizations WHERE org=o AND id=team AND service_scope='external_public' AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  was_live:=c.status='published';
  IF op='replace' THEN
    IF NOT graph @> jsonb_build_array(jsonb_build_object('botId',x->>'botId'))
     OR graph @> jsonb_build_array(jsonb_build_object('botId',x->>'replacementId')) THEN RAISE check_violation; END IF;
    SELECT jsonb_agg(CASE WHEN a->>'botId'=x->>'botId' THEN a||jsonb_build_object('botId',x->>'replacementId',
      'botName',x->>'replacementName') ELSE a END ORDER BY i) INTO graph FROM jsonb_array_elements(graph) WITH ORDINALITY AS e(a,i);
    SELECT coalesce(jsonb_object_agg(key,CASE WHEN value=x->>'botId' THEN x->>'replacementId' ELSE value END),'{}')
     INTO c.review_routes FROM jsonb_each_text(c.review_routes);
    UPDATE a_external_service_clients SET nodes=graph,review_routes=c.review_routes WHERE org_id=o AND client_id=c.client_id;
  ELSIF op='offline' THEN
    c.status:='offline'; c.offline_notice:=coalesce(x->>'offlineNotice',c.offline_notice);
  ELSIF op='publish' THEN
    c.status:='published'; c.canary_percent:=(x->>'canaryPercent')::int;
  ELSE RAISE insufficient_privilege; END IF;
 END IF;
 IF op<>'offline' THEN
  IF jsonb_typeof(c.review_routes)<>'object' OR EXISTS(SELECT FROM jsonb_each(c.review_routes) route
    WHERE jsonb_typeof(route.value)<>'string' OR NOT graph @> jsonb_build_array(jsonb_build_object('botId',route.value)))
  THEN RAISE check_violation USING DETAIL='BOT_POLICY_REQUIRED'; END IF;
  FOR n IN SELECT value FROM jsonb_array_elements(graph) ORDER BY value->>'botId' LOOP
   bot:=n->>'botId';
   SELECT * INTO svc FROM external_service_bot_active(o,bot,actor);
   IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
   PERFORM FROM a_public_bot_task_policy p WHERE p.org_id=o AND p.bot_id=bot AND p.bot_scope=svc.bot_scope
    AND p.strict_task_mode AND cardinality(p.bound_skill_ids) BETWEEN 1 AND 2
    AND jsonb_array_length(p.skill_bundle)=cardinality(p.bound_skill_ids) FOR SHARE OF p;
   IF NOT FOUND THEN RAISE check_violation USING DETAIL='BOT_POLICY_REQUIRED'; END IF;
   INSERT INTO a_org_linked_public_bots AS a(org_id,ai_org_id,public_bot_id,source_file_space_id,alias_role,linked_by)
   VALUES(o,team,bot,svc.ledger_disk_id,left(n->>'nodeName',80),actor) ON CONFLICT(org_id,ai_org_id,public_bot_id)
   DO UPDATE SET status='active',linked_by=actor,source_file_space_id=excluded.source_file_space_id,
    retired_at=NULL,unlinked_at=NULL,version=a.version+1 WHERE a.status<>'active';
  END LOOP;
 END IF;
 IF op='replace' THEN
   -- Replace first, then detach the previous member in this same transaction.
   UPDATE ai_organizations SET public_publish_state='draft' WHERE org=o AND id=team;
   UPDATE a_org_linked_public_bots SET status='unlinked',unlinked_at=clock_timestamp(),version=version+1
    WHERE org_id=o AND ai_org_id=team AND public_bot_id=x->>'botId' AND status<>'unlinked';
   IF NOT FOUND THEN RAISE serialization_failure; END IF;
 END IF;
 IF op<>'create' THEN
  UPDATE a_external_service_clients SET nodes=graph,status=c.status,version=version+1,canary_percent=c.canary_percent,
   offline_notice=c.offline_notice,workflow_edition=CASE WHEN c.status='published' THEN coalesce(workflow_edition,0)+1 ELSE workflow_edition END
   WHERE org_id=o AND client_id=c.client_id RETURNING * INTO c;
  UPDATE ai_organizations SET public_publish_state=c.status,active_workflow_edition=c.workflow_edition,
   leader=graph#>>'{0,botId}',revision=revision+1 WHERE org=o AND id=team;
  IF was_live OR op='offline' THEN
   PERFORM pg_notify('a_ext_service_changed',jsonb_build_object('orgId',o,'clientId',c.client_id,'version',c.version)::text);
  END IF;
 END IF;
 RETURN jsonb_build_object('aiOrgId',team,'clientId',c.client_id,'version',c.version,'status',c.status,'edition',c.workflow_edition);
END $$;
REVOKE ALL ON FUNCTION external_service_command(text,text,jsonb),external_project_change(text,text,jsonb),
 external_bot_candidates(text,text) FROM PUBLIC,rakazo_app,rakazo_external_public_gateway,rakazo_ext_callback_worker;

CREATE OR REPLACE FUNCTION torchling_governance.external_admin(o text,sid text,x jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE actor text:=current_setting('app.user_id',true); op text:=x->>'action';
BEGIN
 IF session_user<>'rakazo_app' OR o IS NULL OR current_setting('app.org_id',true) IS DISTINCT FROM o
 OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
 OR coalesce(org_role(o,sid),'') NOT IN ('owner','admin') THEN RAISE insufficient_privilege; END IF;
 IF op='candidates' THEN RETURN external_bot_candidates(o,actor);
 ELSIF op='list' THEN
  RETURN (SELECT jsonb_build_object('services',coalesce(jsonb_agg(jsonb_build_object(
    'clientId',c.client_id,'name',a.name,'status',c.status,'version',c.version,'edition',c.workflow_edition,
    'canaryPercent',c.canary_percent,'nodes',d.nodes,'botScopes',d.scopes) ORDER BY c.client_id),'[]'::jsonb))
   FROM a_external_service_clients c JOIN ai_organizations a ON a.org=c.org_id AND a.id=c.ai_org_id
   CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(jsonb_build_object('nodeId',n->>'nodeId','nodeName',n->>'nodeName',
    'botId',n->>'botId','botName',n->>'botName') ORDER BY i),'[]') nodes,
    coalesce(jsonb_agg(p.bot_scope ORDER BY i) FILTER(WHERE p.bot_scope IS NOT NULL),'[]') scopes
    FROM jsonb_array_elements(c.nodes) WITH ORDINALITY AS t(n,i)
    LEFT JOIN a_public_bot_task_policy p ON p.org_id=o AND p.bot_id=n->>'botId') d
   WHERE c.org_id=o AND a.service_scope='external_public');
 ELSIF op IN ('authorizeProjectBot','reassignCustodian') THEN RETURN external_project_change(o,actor,x);
 END IF;
 RETURN external_service_command(o,actor,x);
END $$;
REVOKE ALL ON FUNCTION external_admin(text,text,jsonb) FROM PUBLIC,rakazo_external_public_gateway,rakazo_ext_callback_worker;
GRANT EXECUTE ON FUNCTION external_admin(text,text,jsonb) TO rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.external_decision_source(dispatch uuid) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT jsonb_build_object('clientId',c.client_id,'botId',e.target_bot_id,'resourceId',e.resource_id,
 'version',e.resource_version,'callbackBase',c.callback_base,'hosts',c.allowed_callback_hosts,
 'summary',e.review_jsonb->>'summary','eventId',e.event_id,
 'kind',CASE e.event_type WHEN 'microgrid.control.requested' THEN 'microgrid_control'
 WHEN 'asset.pack.submitted' THEN 'asset_review' ELSE 'lead_review' END,
 'config',jsonb_build_object('hosts',c.allowed_tool_hosts,'microgrid_static_check',c.job_endpoints->'microgrid_static_check',
 'microgrid_simulate',c.job_endpoints->'microgrid_simulate','tenant',e.ext_tenant_id,'sub',e.ext_user_id,
 'role',e.payload_jsonb#>>'{payload,role}','acl_epoch',e.payload_jsonb#>'{payload,aclEpoch}',
 'stationId',e.payload_jsonb#>>'{payload,stationId}','targetResourceId',e.resource_id,'baseVersion',e.resource_version))
 FROM a_external_inbound_events e JOIN a_external_service_clients c USING(org_id,client_id)
 CROSS JOIN LATERAL external_service_bot_active(e.org_id,e.target_bot_id,NULL) svc
 JOIN a_public_bot_task_policy p ON p.org_id=e.org_id AND p.bot_id=e.target_bot_id
  AND p.strict_task_mode AND p.bot_scope=svc.bot_scope
 LEFT JOIN a_external_acl_watermarks a ON a.org_id=e.org_id AND a.client_id=e.client_id AND a.ext_tenant_id=e.ext_tenant_id AND a.ext_user_id=e.ext_user_id
 WHERE e.org_id=current_setting('app.org_id',true) AND current_setting('app.rls_bypass',true)='off'
 AND EXISTS(SELECT FROM visible_workspaces(e.org_id,current_setting('app.user_id',true)) v
  WHERE v.id=current_setting('app.space_id',true) AND (
   (svc.bot_scope='enterprise_public' AND v.id<>svc.source_space_id AND EXISTS(SELECT FROM public_bot_catalog pub
     WHERE pub.org=e.org_id AND pub.bot=e.target_bot_id AND pub.space=svc.source_space_id))
   OR (svc.bot_scope='project_public' AND v.kind='project' AND v.id=svc.source_space_id
    AND EXISTS(SELECT FROM public.space_members sm JOIN public."user" usr ON usr.id=sm."userId"
     WHERE sm."spaceId"=v.id AND sm."organizationId"=e.org_id AND sm."userId"=current_setting('app.user_id',true)
      AND sm.role IN ('member','owner','admin') AND usr."deactivatedAt" IS NULL))))
 AND e.dispatch_run_id=dispatch AND e.status='reviewed' AND e.review_jsonb->>'summary' IS NOT NULL
 AND c.status='published' AND c.callback_base IS NOT NULL AND c.review_routes->>e.event_type=e.target_bot_id
 AND NOT jsonb_path_exists(e.payload_jsonb,'$.**.disclaimerPreChecked')
 AND NOT jsonb_path_exists(e.review_jsonb,'$.**.disclaimerPreChecked')
 AND (e.event_type<>'microgrid.control.requested' OR
 (e.payload_jsonb#>>'{payload,role}'='station_ops_admin' AND (e.payload_jsonb#>>'{payload,aclEpoch}')::bigint>=coalesce(a.min_acl_epoch,1)))
$$;
REVOKE ALL ON FUNCTION external_decision_source(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION external_decision_source(uuid) TO rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.bot_skill_command(sid text,b text,cmd jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE prior text:=current_setting('app.org_id',true); h record; pb torchling_governance.a_project_public_bots; is_project boolean; o text; s text; u text; owner_id text; public_post boolean; manager boolean; rev int; items jsonb; catalog jsonb;
 prev record; act text:=cmd->>'action'; k text:=cmd->>'skill'; ver text:=cmd->>'version'; src text:=cmd->>'sourceKind'; row_kind text; next_state text;
BEGIN
 SELECT * INTO h FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR session_user<>'rakazo_app' THEN RETURN NULL; END IF;
 o:=h.org_id; u:=h.user_id; s:=h.scope_id;
 PERFORM set_config('app.org_id',o,true);
 SELECT * INTO pb FROM torchling_governance.a_project_public_bots WHERE org_id=o AND bot_id=b FOR SHARE;
 is_project:=FOUND;
 IF is_project THEN
  SELECT EXISTS(SELECT FROM torchling_governance.external_project_bot(o,b)) INTO manager;
 END IF;
 PERFORM set_config('app.org_id',coalesce(prior,''),true);
 IF is_project THEN
  IF s<>pb.project_space_id OR NOT(h.admin OR u=pb.custodian_user_id) OR
   NOT manager
   OR NOT EXISTS(SELECT FROM torchling_governance.visible_workspaces(o,u) v WHERE v.id=s AND v.kind='project')
   THEN RETURN NULL; END IF;
  PERFORM FROM public.bots x WHERE x.id=b AND x."spaceId"=s AND x."userId"=pb.custodian_user_id
   AND x."archivedAt" IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  u:=pb.custodian_user_id; public_post:=false;
 ELSE
 -- Dedicated public Bots live in a resource Space. Only resolve the
 -- catalog linked to the employee's current Space, without changing GUCs.
 SELECT coalesce((SELECT cat.space FROM torchling_governance.public_bot_catalog cat
   WHERE cat.org=o AND cat.catalog=h.scope_id AND cat.bot=b),h.scope_id) INTO s;
 PERFORM FROM torchling_governance.representative_posts rp WHERE rp.bot=b FOR SHARE;
 SELECT x."userId",p.bot IS NOT NULL,(h.admin OR w.applicant=u) INTO owner_id,public_post,manager FROM public.bots x
 LEFT JOIN torchling_governance.representative_posts p ON p.bot=b
 LEFT JOIN torchling_governance.workspace_requests w ON w.org=o AND w.id=p.request AND w.state='approved' AND w.result_id=b
 WHERE x.id=b AND x."spaceId"=s AND x."archivedAt" IS NULL AND x."parentBotId" IS NULL
 AND torchling_governance.bot_access_workspace(o,u,b,s) IS NOT NULL FOR UPDATE OF x;
 IF NOT FOUND OR (public_post AND manager IS NOT TRUE) OR (NOT public_post AND
   (owner_id<>u OR NOT torchling_governance.workspace_private_bot(o,u,s,b))) THEN RETURN NULL; END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(o,s,b)::text,0));
 SELECT coalesce(max(revision),0) INTO rev FROM torchling_governance.bot_skill_bindings WHERE org=o AND space_id=s AND bot_id=b;
 IF is_project THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('skill',x.skill,'version',x.version,'sourceKind',x.source_kind,
   'name',n.name,'role','','kind','direct','state',x.state,'active',x.state='enabled' AND
   x.version=encode(sha256(convert_to(n.content,'UTF8')),'hex'),'canToggle',true,'lockReason',NULL,
   'paramOverrides',x.param_overrides,'botParams',x.param_overrides) ORDER BY x.skill),'[]')
  INTO items FROM torchling_governance.bot_skill_bindings x LEFT JOIN public.agent_skills n
   ON n.id=x.skill AND n."spaceId"=s AND n."userId"=u AND n."organizationId" IS NULL AND n.source='user'
  WHERE x.org=o AND x.space_id=s AND x.bot_id=b AND x.user_id=u AND x.state<>'unbound'
   AND x.bind_kind='direct' AND x.source_kind IN ('custom','trained');
 ELSE
 SELECT coalesce(jsonb_agg(jsonb_build_object('skill',r.skill,'version',r.version,'sourceKind',r.source_kind,
 'name',r.item->>'name','role',r.role_name,'kind',CASE WHEN r.mode='required' THEN 'role_required'
 WHEN r.role_key='direct/'||b THEN 'direct' ELSE 'role_optional' END,'state',r.state,'active',r.active,
 'canToggle',NOT r.necessary,'lockReason',CASE WHEN r.necessary THEN '岗位必需技能不可单 Bot 停用' END,
 'paramOverrides',r.params,'botParams',coalesce((SELECT x.param_overrides FROM torchling_governance.bot_skill_bindings x WHERE x.org=o AND x.space_id=s AND x.bot_id=b AND x.skill=r.skill AND x.version=r.version AND x.source_kind=r.source_kind AND x.state<>'unbound'),'{}')) ORDER BY r.skill,r.role_key),'[]') INTO items FROM
 (SELECT t.*,bool_or(mode='required') OVER(PARTITION BY skill) necessary FROM torchling_governance.bot_skill_rows(o,u,s,b) t) r;
 END IF;
 IF act='list' OR act IN ('mount','resume','update_params') THEN
 SELECT coalesce(jsonb_agg(jsonb_build_object('skill',x.id,'version',x.version,'sourceKind',x.source,'name',x.name)
 ORDER BY x.name),'[]') INTO catalog FROM (
 SELECT v.skill id,v.version,'official' source,v.package->>'name' name FROM torchling_governance.skill_center_versions v
 JOIN torchling_governance.skill_center_active a USING(org,skill,version) WHERE v.org=o AND NOT is_project
 AND NOT EXISTS(SELECT FROM jsonb_array_elements(v.package->'findings') f WHERE f->>'level'='block')
 AND v.package#>'{manifest,dependencies,skills}'='[]' AND v.package#>'{manifest,dependencies,policies}'='[]'
 AND v.package#>'{manifest,tool_requirements,required}'='[]' AND v.package#>>'{manifest,activation,mode}'<>'mandatory'
 UNION ALL SELECT n.id,encode(sha256(convert_to(n.content,'UTF8')),'hex'),CASE WHEN t.skill IS NULL THEN 'custom' ELSE 'trained' END,n.name
 FROM public.agent_skills n LEFT JOIN torchling_governance.personal_skill_training t ON t.skill=n.id AND t.org=o AND t.uid=u AND t.space=s
 WHERE NOT public_post AND (NOT is_project OR (NOT n."allSpaces" AND n.id !~* '^(platform|builtin):')) AND n."userId"=u AND n."spaceId"=s AND n."organizationId" IS NULL AND n.source='user'
 AND NOT EXISTS(SELECT FROM torchling_governance.skill_center_installs i WHERE i.native_id=n.id)) x
 WHERE act IN ('resume','update_params') OR NOT EXISTS(SELECT FROM jsonb_array_elements(items) j WHERE j->>'skill'=x.id);
 END IF;
 IF act='list' THEN RETURN jsonb_build_object('revision',rev,'items',items,'catalog',catalog,'affectedTasks',
 (SELECT count(*) FROM torchling_governance.task_role_bindings t WHERE t.org=o AND t.space=s AND t.bot=b AND t.uid=u)); END IF;
 IF rev IS DISTINCT FROM (cmd->>'expectedRevision')::int THEN RETURN '{"code":"VERSION_CONFLICT"}'; END IF;
 IF act IN ('mount','resume','update_params') AND NOT EXISTS(SELECT FROM jsonb_array_elements(catalog) j WHERE j->>'skill'=k
 AND j->>'version'=ver AND j->>'sourceKind'=src) THEN RETURN '{"code":"SKILL_UNAVAILABLE"}'; END IF;
 IF act IN ('pause','unbind') AND EXISTS(SELECT FROM jsonb_array_elements(items) j WHERE j->>'skill'=k AND j->>'kind'='role_required')
 THEN RETURN '{"code":"REQUIRED_BY_ROLE"}'; END IF;
 SELECT * INTO prev FROM torchling_governance.bot_skill_bindings WHERE org=o AND space_id=s AND bot_id=b AND skill=k FOR UPDATE;
 IF act IN ('mount','update_params') THEN
  IF jsonb_typeof(coalesce(cmd->'paramOverrides','{}'))<>'object' THEN RETURN '{"code":"INVALID_PARAMS"}'; END IF;
  IF (SELECT count(*)>16 OR coalesce(bool_or(key !~ '^[a-zA-Z][a-zA-Z0-9_]{0,39}$' OR key IN ('constructor','prototype')
     OR jsonb_typeof(value) NOT IN ('boolean','number','string') OR length(value#>>'{}')>200),false)
     FROM jsonb_each(coalesce(cmd->'paramOverrides','{}'))) THEN RETURN '{"code":"INVALID_PARAMS"}'; END IF;
 END IF;
 IF act='mount' THEN row_kind:='direct';
 ELSIF act='update_params' THEN
  IF NOT EXISTS(SELECT FROM jsonb_array_elements(items) j WHERE j->>'skill'=k AND j->>'version'=ver AND j->>'sourceKind'=src
   AND j->>'state'='enabled' AND j->>'active'='true')
   OR EXISTS(SELECT FROM jsonb_array_elements(items) j WHERE j->>'skill'=k AND j->>'kind'='role_required')
   THEN RETURN '{"code":"INVALID_TRANSITION"}'; END IF;
  row_kind:=CASE WHEN prev.bind_kind='direct' AND prev.state='enabled' AND prev.version=ver AND prev.source_kind=src THEN 'direct' ELSE 'role_override' END;
 ELSE
  row_kind:=coalesce(prev.bind_kind,'role_override');
  IF act IS NULL OR act NOT IN ('pause','resume','unbind') OR (act='unbind' AND row_kind<>'direct')
   OR NOT EXISTS(SELECT FROM jsonb_array_elements(items) j WHERE j->>'skill'=k AND j->>'version'=ver AND j->>'sourceKind'=src
    AND (act='unbind' OR (j->>'state'='paused')=(act='resume')))
   THEN RETURN '{"code":"INVALID_TRANSITION"}'; END IF;
 END IF;
 next_state:=CASE act WHEN 'unbind' THEN 'unbound' WHEN 'pause' THEN 'paused' ELSE 'enabled' END;
 IF src='official' AND next_state='enabled' AND NOT EXISTS(SELECT FROM torchling_governance.skill_center_active
  WHERE org=o AND skill=k AND version=ver FOR SHARE) THEN RETURN '{"code":"SKILL_UNAVAILABLE"}'; END IF;
 INSERT INTO torchling_governance.bot_skill_bindings(org,space_id,user_id,bot_id,skill,version,source_kind,bind_kind,state,param_overrides,revision)
 VALUES(o,s,u,b,k,ver,src,row_kind,next_state,CASE WHEN act IN ('mount','update_params') THEN coalesce(cmd->'paramOverrides','{}') ELSE coalesce(prev.param_overrides,'{}') END,rev+1)
 ON CONFLICT(org,space_id,bot_id,skill) DO UPDATE SET user_id=u,version=ver,source_kind=src,bind_kind=row_kind,state=next_state,
 param_overrides=excluded.param_overrides,revision=rev+1,updated_at=clock_timestamp();
 INSERT INTO torchling_governance.bot_skill_events(org,space_id,bot_id,skill,version,action,actor_id,reason,revision)
 VALUES(o,s,b,k,ver,act,h.user_id,coalesce(cmd->>'reason',''),rev+1);
 RETURN jsonb_build_object('revision',rev+1,'state',next_state);
END $$;
REVOKE ALL ON FUNCTION bot_skill_command(text,text,jsonb) FROM PUBLIC,rakazo_external_public_gateway,rakazo_ext_callback_worker;
GRANT EXECUTE ON FUNCTION bot_skill_command(text,text,jsonb) TO rakazo_app;
COMMIT;

-- Release metadata locks before scanning older rows. A validation timeout is safe to rerun.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
ALTER TABLE a_public_bot_task_policy VALIDATE CONSTRAINT task_bot_scope,
 VALIDATE CONSTRAINT task_bot_org, VALIDATE CONSTRAINT task_bot_ref;
ALTER TABLE a_org_linked_public_bots VALIDATE CONSTRAINT linked_enterprise_disk;
COMMIT;
