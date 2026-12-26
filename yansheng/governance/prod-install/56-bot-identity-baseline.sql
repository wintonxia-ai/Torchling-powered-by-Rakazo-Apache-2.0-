-- 1136 P2A. Run as tlowner after 54 and 55. Live meetings are an optional install.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog, torchling_governance, pg_temp;
DO $$
BEGIN
 IF current_user<>'tlowner' OR session_user<>current_user OR pg_has_role('rakazo_app','tlowner','MEMBER')
    OR EXISTS (SELECT FROM pg_roles WHERE rolname IN ('tlowner','rakazo_app') AND (rolsuper OR rolbypassrls))
 THEN RAISE insufficient_privilege; END IF;
 PERFORM 'torchling_governance.a_project_public_bots'::regclass,
         'torchling_governance.personal_bot_home(text,text,text,text,text,text)'::regprocedure;
END $$;

-- Absence or a non-active row confers no external authority. Private assistants need no
-- enrollment. Keep unbound rows so a reinstall cannot reinstate an old main assistant.
CREATE TABLE IF NOT EXISTS torchling_governance.a_bot_identities (
 org_id text NOT NULL REFERENCES public.organization(id),
 bot_id text NOT NULL REFERENCES public.bots(id) ON DELETE RESTRICT,
 identity_class text NOT NULL CHECK (identity_class IN
  ('personal_external','enterprise_public','project_public','private_internal')),
 owner_type text NOT NULL CHECK (owner_type IN ('human','enterprise')),
 owner_user_id text REFERENCES public."user"(id),
 custodian_user_id text REFERENCES public."user"(id),
 project_space_id text,
 directory_visible boolean NOT NULL DEFAULT false,
 external_comm_enabled boolean NOT NULL DEFAULT false,
 custodian_needs_reassign boolean NOT NULL DEFAULT false,
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','unbound','revoked')),
 version integer NOT NULL DEFAULT 1 CHECK (version>0),
 bound_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 unbound_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (org_id,bot_id),
 FOREIGN KEY (project_space_id,org_id) REFERENCES public.spaces(id,"organizationId"),
 CHECK ((owner_type='human')=(identity_class IN ('personal_external','private_internal'))),
 CHECK ((owner_type='human')=(owner_user_id IS NOT NULL)),
 CHECK ((identity_class='project_public')=(project_space_id IS NOT NULL)),
 CHECK (owner_type='enterprise' OR (custodian_user_id IS NULL AND NOT custodian_needs_reassign)),
 CHECK (identity_class<>'private_internal' OR (NOT directory_visible AND NOT external_comm_enabled)),
 CHECK ((status='active')=(unbound_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS a_bot_identities_one_personal_ext
 ON a_bot_identities(org_id,owner_user_id)
 WHERE identity_class='personal_external' AND status='active';
ALTER TABLE a_bot_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE a_bot_identities FORCE ROW LEVEL SECURITY;
REVOKE ALL ON a_bot_identities FROM PUBLIC,rakazo_app;
DROP POLICY IF EXISTS identity_owner ON a_bot_identities;
CREATE POLICY identity_owner ON a_bot_identities TO tlowner
 USING (current_user='tlowner') WITH CHECK (current_user='tlowner');

-- Authoritative catalogues also cover registrations and changes after installation.
-- The project publication flag is independent of participation in its own project.
CREATE OR REPLACE FUNCTION torchling_governance.sync_service_identity(o text,b text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE prior text:=current_setting('app.org_id',true);
BEGIN
 PERFORM set_config('app.org_id',o,true);
 INSERT INTO a_bot_identities AS i
 (org_id,bot_id,identity_class,owner_type,custodian_user_id,project_space_id,
  directory_visible,external_comm_enabled,custodian_needs_reassign,status,unbound_at)
 SELECT o,b,x.kind,'enterprise',x.custodian,x.project,x.enabled,x.enabled AND x.authorized,
        NOT EXISTS (SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId"
          WHERE m."organizationId"=o AND m."userId"=x.custodian AND m.role IN ('owner','admin','member')
          AND u."deactivatedAt" IS NULL),
        CASE WHEN x.enabled THEN 'active' ELSE 'revoked' END,
        CASE WHEN NOT x.enabled THEN clock_timestamp() END
 FROM (
   SELECT 'project_public' AS kind,p.custodian_user_id AS custodian,p.project_space_id AS project,
          p.status='active' AND bot."archivedAt" IS NULL AS enabled,p.external_publish_authorized AS authorized
   FROM a_project_public_bots p JOIN public.bots bot ON bot.id=p.bot_id AND bot."spaceId"=p.project_space_id
   WHERE p.org_id=o AND p.bot_id=b AND p.enterprise_owned
   UNION ALL
   SELECT 'enterprise_public',bot."userId",NULL,bot."archivedAt" IS NULL,true
   FROM public_bot_catalog c JOIN public.bots bot ON bot.id=c.bot AND bot."spaceId"=c.space
   JOIN public.spaces sp ON sp.id=c.space AND sp."organizationId"=c.org
   WHERE c.org=o AND c.bot=b AND bot."parentBotId" IS NULL AND bot."spawnKey" IS NULL
     AND NOT EXISTS (SELECT FROM a_project_public_bots p WHERE p.org_id=o AND p.bot_id=b)
 ) x
 ON CONFLICT(org_id,bot_id) DO UPDATE SET
  custodian_user_id=excluded.custodian_user_id,
  custodian_needs_reassign=excluded.custodian_needs_reassign,
  directory_visible=excluded.directory_visible,external_comm_enabled=excluded.external_comm_enabled,
  status=excluded.status,unbound_at=excluded.unbound_at,updated_at=clock_timestamp(),version=i.version+1
 WHERE i.identity_class=excluded.identity_class AND i.project_space_id IS NOT DISTINCT FROM excluded.project_space_id
 AND (i.custodian_user_id,i.custodian_needs_reassign,i.directory_visible,i.external_comm_enabled,i.status)
 IS DISTINCT FROM (excluded.custodian_user_id,excluded.custodian_needs_reassign,excluded.directory_visible,
                   excluded.external_comm_enabled,excluded.status);
 PERFORM set_config('app.org_id',coalesce(prior,''),true);
END $$;
REVOKE ALL ON FUNCTION sync_service_identity(text,text) FROM PUBLIC,rakazo_app;

-- Bind holds the bot FOR SHARE. An archive or transfer must serialize with
-- that check and may proceed only after the identity has been retired.
CREATE OR REPLACE FUNCTION torchling_governance.keep_external_bot_active() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 PERFORM FROM a_bot_identities i WHERE i.bot_id=OLD.id
   AND i.identity_class='personal_external' AND i.status='active' FOR SHARE;
 IF FOUND THEN
  RAISE EXCEPTION '请先解绑当前对外身份 Bot' USING ERRCODE='P0409';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION keep_external_bot_active() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER keep_external_bot_active BEFORE UPDATE OF "spaceId","userId","archivedAt" ON public.bots
 FOR EACH ROW WHEN (NEW."spaceId" IS DISTINCT FROM OLD."spaceId" OR NEW."userId" IS DISTINCT FROM OLD."userId"
   OR NEW."archivedAt" IS DISTINCT FROM OLD."archivedAt")
 EXECUTE FUNCTION keep_external_bot_active();

CREATE OR REPLACE FUNCTION torchling_governance.seed_external_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE company text; prior text:=current_setting('app.org_id',true);
BEGIN
 IF TG_TABLE_NAME='personal_workspaces' THEN
  INSERT INTO a_bot_identities(org_id,bot_id,identity_class,owner_type,owner_user_id,directory_visible,external_comm_enabled)
  SELECT NEW.org,NEW.main_bot,'personal_external','human',NEW.uid,true,true
  WHERE private_resource_home(NEW.org,NEW.space,NEW.uid,NEW.main_bot)=NEW.space
    AND NOT EXISTS (SELECT FROM a_bot_identities WHERE org_id=NEW.org AND owner_user_id=NEW.uid
                     AND identity_class='personal_external')
  ON CONFLICT DO NOTHING;
 ELSIF TG_TABLE_NAME='a_project_public_bots' THEN
  PERFORM sync_service_identity(NEW.org_id,NEW.bot_id);
 ELSIF TG_TABLE_NAME='public_bot_resource_spaces' THEN
  PERFORM sync_service_identity(NEW.org,NEW.bot);
 ELSE
  -- Project registrations are FORCE RLS scoped by app.org_id. Derive that
  -- tenant from the bot's actual space, including during owner maintenance.
  SELECT "organizationId" INTO company FROM public.spaces WHERE id=NEW."spaceId";
  IF FOUND THEN
   PERFORM set_config('app.org_id',company,true);
   IF EXISTS (SELECT FROM a_project_public_bots p WHERE p.org_id=company AND p.bot_id=NEW.id)
      OR EXISTS (SELECT FROM public_bot_catalog c WHERE c.org=company AND c.bot=NEW.id) THEN
    PERFORM sync_service_identity(company,NEW.id);
   END IF;
   PERFORM set_config('app.org_id',coalesce(prior,''),true);
  END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION seed_external_identity() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER seed_external_identity AFTER INSERT ON personal_workspaces
 FOR EACH ROW EXECUTE FUNCTION seed_external_identity();
CREATE OR REPLACE TRIGGER seed_external_identity AFTER INSERT OR UPDATE ON a_project_public_bots
 FOR EACH ROW EXECUTE FUNCTION seed_external_identity();
CREATE OR REPLACE TRIGGER seed_external_identity AFTER INSERT OR UPDATE ON public_bot_resource_spaces
 FOR EACH ROW EXECUTE FUNCTION seed_external_identity();
CREATE OR REPLACE TRIGGER seed_external_identity AFTER INSERT OR UPDATE OF "userId","archivedAt","spaceId" ON public.bots
 FOR EACH ROW EXECUTE FUNCTION seed_external_identity();

DO $$
DECLARE company text;
BEGIN
 FOR company IN SELECT id FROM public.organization LOOP
  PERFORM set_config('app.org_id',company,true);
  PERFORM sync_service_identity(company,p.bot_id) FROM a_project_public_bots p WHERE p.org_id=company;
  PERFORM sync_service_identity(company,c.bot) FROM public_bot_catalog c WHERE c.org=company;
 END LOOP;
END $$;
INSERT INTO a_bot_identities(org_id,bot_id,identity_class,owner_type,owner_user_id,directory_visible,external_comm_enabled)
 SELECT h.org,h.main_bot,'personal_external','human',h.uid,true,true FROM personal_workspaces h
 WHERE private_resource_home(h.org,h.space,h.uid,h.main_bot)=h.space
 AND NOT EXISTS (SELECT FROM a_bot_identities i WHERE i.org_id=h.org AND i.owner_user_id=h.uid
                 AND i.identity_class='personal_external')
 ON CONFLICT DO NOTHING;

-- Pin the caller and the actual bot. Neither an old mailbox nor a manager's role
-- grants a private bot an identity. Hold the row until the caller commits.
CREATE OR REPLACE FUNCTION torchling_governance.external_bot_class(o text,s text,u text,b text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE kind text; prior text:=current_setting('app.org_id',true);
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
 OR current_setting('app.space_id',true) IS DISTINCT FROM s OR current_setting('app.user_id',true) IS DISTINCT FROM u
 OR coalesce(nullif(current_setting('app.org_id',true),''),o) IS DISTINCT FROM o
 THEN RETURN 'private_internal'; END IF;
 PERFORM set_config('app.org_id',o,true);
 SELECT i.identity_class INTO kind FROM a_bot_identities i
 JOIN public.bots bot ON bot.id=i.bot_id AND bot."spaceId"=s AND bot."archivedAt" IS NULL
 JOIN public.spaces sp ON sp.id=s AND sp."organizationId"=o AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL
 JOIN public.member m ON m."organizationId"=o AND m."userId"=u AND m.role IN ('owner','admin','member')
 JOIN public."user" usr ON usr.id=u AND usr."deactivatedAt" IS NULL
 WHERE (EXISTS (SELECT FROM public.space_members sm WHERE sm."organizationId"=o AND sm."spaceId"=s AND sm."userId"=u)
   OR (i.identity_class='enterprise_public' AND m.role IN ('owner','admin')
       AND EXISTS (SELECT FROM public_bot_resource_spaces rs JOIN company_workspaces cw ON cw.org=rs.org
        JOIN public.space_members cm ON cm."spaceId"=cw.shared AND cm."organizationId"=o AND cm."userId"=u
        WHERE rs.org=o AND rs.bot=b AND rs.space=s)))
 AND i.org_id=o AND i.bot_id=b AND i.status='active' AND i.external_comm_enabled
 AND bot."parentBotId" IS NULL AND bot."spawnKey" IS NULL AND bot_principal_active(o,b)
 AND (
  (i.identity_class='personal_external' AND i.owner_user_id=u AND private_resource_home(o,s,u,b)=s)
  OR (i.owner_type='enterprise' AND (i.custodian_user_id=u OR m.role IN ('owner','admin'))
    AND ((i.identity_class='enterprise_public' AND EXISTS (SELECT FROM public_bot_catalog c
         WHERE c.org=o AND c.space=s AND c.bot=b))
      OR (i.identity_class='project_public' AND i.project_space_id=s AND EXISTS (
         SELECT FROM external_project_bot(o,b) p WHERE p.project_space_id=s AND p.external_publish_authorized))))
 ) FOR SHARE OF i;
 PERFORM set_config('app.org_id',coalesce(prior,''),true);
 RETURN coalesce(kind,'private_internal');
END $$;
REVOKE ALL ON FUNCTION external_bot_class(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION external_bot_class(text,text,text,text) TO rakazo_app;

-- Direct writes from older API instances must also serialize against unbinding.
CREATE OR REPLACE FUNCTION torchling_governance.guard_outbound_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE o text; s text; b text;
BEGIN
 IF session_user<>'rakazo_app' THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='bot_email_addresses' THEN
   b:=NEW."botId";
   IF b IS NULL THEN RETURN NEW; END IF;
   SELECT sp."organizationId",sp.id INTO o,s FROM public.bots bot JOIN public.spaces sp ON sp.id=bot."spaceId"
   JOIN company_workspaces c ON c.org=sp."organizationId" WHERE bot.id=b;
   IF NOT FOUND THEN RETURN NEW; END IF;
 ELSIF TG_TABLE_NAME='a_live_meeting_seats' THEN
   b:=NEW.bot_id; o:=NEW.org_id; s:=NEW.space_id;
 ELSE
   b:=NEW.host_bot_id; o:=NEW.org_id; s:=NEW.space_id;
 END IF;
 IF external_bot_class(o,s,current_setting('app.user_id',true),b)='private_internal'
 THEN RAISE EXCEPTION 'PRIVATE_BOT_EXTERNAL_DISABLED' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION guard_outbound_identity() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER guard_outbound_identity BEFORE INSERT OR UPDATE OF "botId" ON public.bot_email_addresses
 FOR EACH ROW EXECUTE FUNCTION guard_outbound_identity();
CREATE OR REPLACE TRIGGER guard_outbound_identity BEFORE INSERT ON a_bot_torchlink_bindings
 FOR EACH ROW EXECUTE FUNCTION guard_outbound_identity();
CREATE OR REPLACE TRIGGER guard_outbound_identity BEFORE INSERT ON a_bot_external_outbox
 FOR EACH ROW WHEN (NEW.action<>'stop_and_handover') EXECUTE FUNCTION guard_outbound_identity();

-- Only a retired personal identity, only during revocation. No new runtime grants,
-- worker access, bypass flags, or changes to any computer / run policy.
CREATE OR REPLACE FUNCTION torchling_governance.retiring_identity(o text,s text,b text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT o=current_setting('app.org_id',true) AND b=current_setting('app.retiring_bot',true)
 AND EXISTS (SELECT FROM a_bot_identities i JOIN public.bots bot ON bot.id=i.bot_id
  WHERE i.org_id=o AND i.bot_id=b AND i.identity_class='personal_external' AND i.status<>'active'
  AND bot."spaceId"=s AND bot."userId"=i.owner_user_id)
$$;
REVOKE ALL ON FUNCTION retiring_identity(text,text,text) FROM PUBLIC,rakazo_app;
DROP POLICY IF EXISTS retirement_read ON a_bot_torchlink_bindings;
CREATE POLICY retirement_read ON a_bot_torchlink_bindings FOR SELECT TO tlowner
 USING(retiring_identity(org_id,space_id,host_bot_id));
DROP POLICY IF EXISTS retirement_stop ON a_bot_torchlink_bindings;
CREATE POLICY retirement_stop ON a_bot_torchlink_bindings FOR UPDATE TO tlowner
 USING(retiring_identity(org_id,space_id,host_bot_id))
 WITH CHECK(sync_state='revoking' AND retiring_identity(org_id,space_id,host_bot_id));
DROP POLICY IF EXISTS retirement_read ON a_bot_external_outbox;
CREATE POLICY retirement_read ON a_bot_external_outbox FOR SELECT TO tlowner
 USING(retiring_identity(org_id,space_id,host_bot_id));
DROP POLICY IF EXISTS retirement_cancel ON a_bot_external_outbox;
CREATE POLICY retirement_cancel ON a_bot_external_outbox FOR UPDATE TO tlowner
 USING(status='pending' AND retiring_identity(org_id,space_id,host_bot_id))
 WITH CHECK(status='superseded' AND retiring_identity(org_id,space_id,host_bot_id));
DROP POLICY IF EXISTS retirement_enqueue ON a_bot_external_outbox;
CREATE POLICY retirement_enqueue ON a_bot_external_outbox FOR INSERT TO tlowner
 WITH CHECK(action='stop_and_handover' AND status='pending' AND retiring_identity(org_id,space_id,host_bot_id));
DO $$
BEGIN
 IF to_regclass('torchling_governance.a_live_meeting_seats') IS NOT NULL THEN
  CREATE OR REPLACE TRIGGER guard_outbound_identity BEFORE INSERT ON a_live_meeting_seats
   FOR EACH ROW WHEN (NEW.seat_kind='bot') EXECUTE FUNCTION guard_outbound_identity();
  DROP POLICY IF EXISTS retirement_read ON a_live_meeting_seats;
  CREATE POLICY retirement_read ON a_live_meeting_seats FOR SELECT TO tlowner
   USING(seat_kind='bot' AND retiring_identity(org_id,space_id,bot_id));
  DROP POLICY IF EXISTS retirement_evict ON a_live_meeting_seats;
  CREATE POLICY retirement_evict ON a_live_meeting_seats FOR UPDATE TO tlowner
   USING(seat_kind='bot' AND retiring_identity(org_id,space_id,bot_id))
   WITH CHECK(state='evicted' AND retiring_identity(org_id,space_id,bot_id));
 END IF;
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.retire_personal_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE prior text:=current_setting('app.org_id',true); previous_bot text:=current_setting('app.retiring_bot',true);
 s text; payload text:='{"successorType":"none","reason":"Personal identity revoked"}';
BEGIN
 PERFORM set_config('app.org_id',OLD.org_id,true),set_config('app.retiring_bot',OLD.bot_id,true);
 SELECT "spaceId" INTO STRICT s FROM public.bots WHERE id=OLD.bot_id;
 WITH withdrawn AS (
   UPDATE group_bot_shares SET revoked_at=clock_timestamp()
   WHERE org=OLD.org_id AND bot_id=OLD.bot_id AND revoked_at IS NULL
   RETURNING group_id,share_id,owner_id,revoked_at
 ), closed AS (
   UPDATE group_participants p SET left_at=w.revoked_at,end_kind='share_revoked',end_actor_id=w.owner_id,
    last_visible_seq=c.next_seq-1 FROM withdrawn w JOIN group_conversations c ON c.group_id=w.group_id
   WHERE p.group_id=w.group_id AND p.share_id=w.share_id AND p.kind='bot' AND p.left_at IS NULL
 )
 UPDATE group_conversations c SET visibility_epoch=visibility_epoch+1 WHERE c.group_id IN (SELECT group_id FROM withdrawn);

 -- Reserve the alias permanently. Never deliver an old conversation to a replacement.
 UPDATE public.bot_email_addresses SET "botId"=NULL WHERE "botId"=OLD.bot_id;
 IF to_regclass('torchling_governance.a_live_meeting_seats') IS NOT NULL THEN
  UPDATE a_live_meeting_seats SET state='evicted',active_turn_id=NULL
  WHERE org_id=OLD.org_id AND bot_id=OLD.bot_id AND seat_kind='bot' AND state NOT IN ('left','evicted');
 END IF;
 PERFORM pg_notify('a_live_meeting_revoke',json_build_object('orgId',OLD.org_id,'botId',OLD.bot_id,'reason','revoked')::text);
 UPDATE a_bot_torchlink_bindings SET sync_state='revoking',version=version+1,updated_at=clock_timestamp()
 WHERE org_id=OLD.org_id AND space_id=s AND host_bot_id=OLD.bot_id AND sync_state NOT IN ('revoking','revoked');
 IF FOUND THEN
  UPDATE a_bot_external_outbox SET status='superseded',updated_at=clock_timestamp()
  WHERE org_id=OLD.org_id AND space_id=s AND host_bot_id=OLD.bot_id AND status='pending' AND action<>'stop_and_handover';
  INSERT INTO a_bot_external_outbox(event_id,org_id,space_id,host_bot_id,external_bot_id,actor_user_id,actor_role,
     action,payload_jsonb,payload_digest,max_attempts)
  VALUES(gen_random_uuid(),OLD.org_id,s,OLD.bot_id,OLD.bot_id,OLD.owner_user_id,
   coalesce((SELECT role FROM public.member WHERE "organizationId"=OLD.org_id AND "userId"=OLD.owner_user_id
             AND role IN ('owner','admin','member')),'member'),
   'stop_and_handover',payload::jsonb,encode(sha256(convert_to(payload,'UTF8')),'hex'),12);
 END IF;
 PERFORM set_config('app.org_id',coalesce(prior,''),true),set_config('app.retiring_bot',coalesce(previous_bot,''),true);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION retire_personal_identity() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER retire_personal_identity AFTER UPDATE OF status ON a_bot_identities
 FOR EACH ROW WHEN (OLD.identity_class='personal_external' AND OLD.status='active' AND NEW.status<>'active')
 EXECUTE FUNCTION retire_personal_identity();

CREATE OR REPLACE FUNCTION torchling_governance.bind_personal_external_bot(o text,sid text,target_bot_id text,op text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE actor record; home text; result integer;
BEGIN
 IF session_user<>'rakazo_app' OR coalesce(nullif(current_setting('app.org_id',true),''),o) IS DISTINCT FROM o
 OR coalesce(nullif(current_setting('app.channel',true),''),'native')<>'native'
 OR coalesce(current_setting('app.exec_bot_id',true),'')<>'' THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO actor FROM gov_employee(sid) WHERE org_id=o;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 -- Same serialization point for first bind, unbind and a concurrent main-bot change.
 SELECT h.space INTO home FROM personal_workspaces h WHERE h.org=o AND h.uid=actor.user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 IF op='unbind' THEN
  UPDATE a_bot_identities SET status='unbound',directory_visible=false,external_comm_enabled=false,
   unbound_at=clock_timestamp(),updated_at=clock_timestamp(),version=version+1
  WHERE org_id=o AND bot_id=target_bot_id AND owner_user_id=actor.user_id
   AND identity_class='personal_external' AND status='active' RETURNING version INTO result;
  IF NOT FOUND THEN RAISE EXCEPTION 'External identity changed' USING ERRCODE='P0409'; END IF;
 ELSIF op='bind' THEN
  IF EXISTS (SELECT FROM a_bot_identities WHERE org_id=o AND owner_user_id=actor.user_id
              AND identity_class='personal_external' AND status='active')
  THEN RAISE EXCEPTION 'Unbind the current external bot first' USING ERRCODE='P0409'; END IF;
  PERFORM FROM public.bots b WHERE b.id=target_bot_id AND b."userId"=actor.user_id AND b."spaceId"=home
   AND private_resource_home(o,home,actor.user_id,b.id)=home
   AND NOT EXISTS (SELECT FROM ai_org_members seat WHERE seat.bot=b.id AND seat.link_space_id IS NULL)
   FOR SHARE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  INSERT INTO a_bot_identities AS i(org_id,bot_id,identity_class,owner_type,owner_user_id,directory_visible,external_comm_enabled)
  VALUES(o,target_bot_id,'personal_external','human',actor.user_id,true,true)
  ON CONFLICT(org_id,bot_id) DO UPDATE SET identity_class='personal_external',status='active',
   directory_visible=true,external_comm_enabled=true,unbound_at=NULL,bound_at=clock_timestamp(),
   updated_at=clock_timestamp(),version=i.version+1
  WHERE i.owner_type='human' AND i.owner_user_id=actor.user_id AND i.status<>'revoked'
  RETURNING version INTO result;
  IF result IS NULL THEN RAISE insufficient_privilege; END IF;
 ELSE RAISE insufficient_privilege;
 END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION bind_personal_external_bot(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bind_personal_external_bot(text,text,text,text) TO rakazo_app;

-- Only the public handle and label are projected. Never expose a home-space id or inbox.
CREATE OR REPLACE FUNCTION torchling_governance.external_bot_directory(o text,sid text)
RETURNS TABLE(owner_id text,bot_id text,display_name text) LANGUAGE sql SECURITY DEFINER
SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
 SELECT i.owner_user_id,i.bot_id,b.name FROM gov_employee(sid) actor
 JOIN a_bot_identities i ON i.org_id=actor.org_id AND i.identity_class='personal_external'
 JOIN public.bots b ON b.id=i.bot_id AND b."userId"=i.owner_user_id
 WHERE actor.org_id=o AND session_user='rakazo_app' AND i.status='active'
 AND i.directory_visible AND i.external_comm_enabled
 AND coalesce(nullif(current_setting('app.org_id',true),''),o)=o
 AND private_resource_home(o,b."spaceId",i.owner_user_id,b.id)=b."spaceId"
$$;
REVOKE ALL ON FUNCTION external_bot_directory(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION external_bot_directory(text,text) TO rakazo_app;

-- No human principal is required to retire a pre-registration employee.
CREATE OR REPLACE FUNCTION torchling_governance.stop_company_human(o text,account text,leaving boolean) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE pid uuid;
BEGIN
 IF leaving THEN
  UPDATE a_bot_identities SET status='revoked',unbound_at=clock_timestamp(),updated_at=clock_timestamp(),
    directory_visible=false,external_comm_enabled=false,version=version+1
  WHERE org_id=o AND owner_user_id=account AND identity_class='personal_external' AND status='active';
  UPDATE a_bot_identities SET custodian_needs_reassign=true,updated_at=clock_timestamp(),version=version+1
  WHERE org_id=o AND custodian_user_id=account AND owner_type='enterprise' AND NOT custodian_needs_reassign;
 END IF;
 SELECT p.principal_id INTO pid FROM principals p JOIN rakazo_organization_binding ob USING(organization_id)
 WHERE ob.platform_organization_id=o AND p.platform='rakazo' AND p.platform_account_id=account AND p.kind='human'
 FOR UPDATE OF p;
 IF NOT FOUND THEN RETURN; END IF;
 WITH removed AS (DELETE FROM appointment_approvers WHERE org=o AND principal_id=pid RETURNING *)
 INSERT INTO approver_history(org,space_id,principal_id,granted,reason,operator_name)
 SELECT org,space_id,principal_id,false,CASE WHEN leaving THEN 'Employment ended' ELSE 'Admin role removed' END,session_user FROM removed;
 IF leaving THEN
  UPDATE appointment_people SET enabled=false WHERE principal_id=pid AND enabled;
  UPDATE principals SET status='revoked' WHERE principal_id=pid AND status<>'revoked';
 END IF;
END $$;
REVOKE ALL ON FUNCTION stop_company_human(text,text,boolean) FROM PUBLIC,rakazo_app;
CREATE OR REPLACE FUNCTION torchling_governance.company_authority_lost() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='user' THEN
   PERFORM stop_company_human(x.org,OLD.id,true) FROM (
    SELECT ob.platform_organization_id AS org FROM rakazo_organization_binding ob JOIN principals p USING(organization_id)
      WHERE p.kind='human' AND p.platform='rakazo' AND p.platform_account_id=OLD.id
    UNION SELECT org_id FROM a_bot_identities WHERE owner_user_id=OLD.id OR custodian_user_id=OLD.id
   ) x;
 ELSIF TG_OP='DELETE' OR (OLD."organizationId",OLD."userId") IS DISTINCT FROM (NEW."organizationId",NEW."userId")
   OR NEW.role NOT IN ('owner','admin','member') THEN
   PERFORM stop_company_human(OLD."organizationId",OLD."userId",true);
 ELSIF OLD.role IN ('owner','admin') AND NEW.role='member' THEN
   PERFORM stop_company_human(OLD."organizationId",OLD."userId",false);
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION company_authority_lost() FROM PUBLIC,rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.group_bots(p_org text,p_space text,p_group text)
RETURNS TABLE(id text,name text,bot_kind text,own_private boolean,share_id uuid,
              can_invite boolean,participant_id uuid,joined_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  caller text := NULLIF(current_setting('app.user_id',true),'');
  login_key text;
BEGIN
  IF caller IS NULL THEN RETURN; END IF;
  SELECT x.member_key INTO login_key FROM torchling_governance.group_people(p_org,p_space,caller) x;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM 1 FROM torchling_governance.group_conversations c
    WHERE c.org=p_org AND c.space_id=p_space AND c.group_id=p_group FOR SHARE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM torchling_governance.group_participants p
      WHERE p.group_id=p_group AND p.kind='human' AND p.subject_id=caller AND p.member_key=login_key
        AND p.left_at IS NULL AND p.revoked_at IS NULL
        AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE)
    THEN RETURN; END IF;

  PERFORM 1 FROM torchling_governance.group_bot_invite_grants g
    WHERE g.org=p_org AND g.user_id=caller
      AND (g.project_space_id IS NULL OR g.project_space_id=p_space)
    ORDER BY g.grant_id FOR SHARE;
  PERFORM 1 FROM torchling_governance.personal_workspaces h
    WHERE h.org=p_org AND (h.uid=caller OR EXISTS (
      SELECT 1 FROM torchling_governance.group_bot_shares s
      WHERE s.group_id=p_group AND s.owner_id=h.uid AND s.revoked_at IS NULL))
    ORDER BY h.uid FOR SHARE;
  PERFORM 1 FROM public.space_members sm JOIN torchling_governance.company_workspaces c
    ON c.org=sm."organizationId" AND c.shared=sm."spaceId"
    WHERE c.org=p_org AND sm."userId"=caller FOR SHARE OF sm;
  PERFORM 1 FROM torchling_governance.public_bot_resource_spaces r
    WHERE r.org=p_org ORDER BY r.bot FOR SHARE;
  PERFORM 1 FROM torchling_governance.public_bot_resource_spaces r
    JOIN torchling_governance.representative_posts post ON post.bot=r.bot
    JOIN torchling_governance.workspace_requests req ON req.id=post.request
    WHERE r.org=p_org ORDER BY r.bot FOR SHARE OF post,req;

  RETURN QUERY
    WITH permitted AS MATERIALIZED (
      SELECT g.bot_kind FROM torchling_governance.group_bot_invite_grants g
      WHERE g.org=p_org AND g.user_id=caller AND g.revoked_at IS NULL
        AND g.granted_at<=clock_timestamp() AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp())
        AND ((g.bot_kind='public' AND g.project_space_id IS NULL)
          OR (g.bot_kind='project' AND g.project_space_id=p_space AND g.project_member_key=login_key))
    ), shares AS MATERIALIZED (
      SELECT s.* FROM torchling_governance.group_bot_shares s
      JOIN LATERAL torchling_governance.group_people(p_org,p_space,s.owner_id) a
        ON a.id=s.owner_id AND a.member_key=s.owner_key
      WHERE s.org=p_org AND s.space_id=p_space AND s.group_id=p_group AND s.revoked_at IS NULL
        AND torchling_governance.group_share_valid(s.group_id,s.share_id)
    ), ai_scope AS MATERIALIZED (
      SELECT v.id FROM torchling_governance.visible_workspaces(p_org,caller) v
      WHERE v.id=p_space AND v.kind='ai-organization'
    ), visible AS MATERIALIZED (
      SELECT b.id,b.name,
        CASE WHEN h.uid IS NOT NULL THEN 'private' WHEN r.bot IS NOT NULL THEN 'public' ELSE 'project' END AS category,
        (h.uid IS NOT NULL AND h.uid=caller) AS mine,s.share_id,ai.id IS NOT NULL AS team_seat
      FROM public.bots b
      JOIN public.spaces ws ON ws.id=b."spaceId" AND ws."organizationId"=p_org
      JOIN torchling_governance.company_workspaces c ON c.org=p_org
      JOIN public.spaces catalog ON catalog.id=c.shared AND catalog."organizationId"=p_org
      LEFT JOIN torchling_governance.personal_workspaces h ON h.org=p_org AND h.space=ws.id AND h.uid=b."userId"
      LEFT JOIN shares s ON s.bot_id=b.id AND s.owner_id=h.uid
      LEFT JOIN ai_scope ai ON ai.id=ws.id
      LEFT JOIN torchling_governance.public_bot_resource_spaces r ON r.org=p_org AND r.space=ws.id AND r.bot=b.id
      WHERE b."archivedAt" IS NULL AND b."parentBotId" IS NULL AND b."spawnKey" IS NULL
        AND ws."pausedAt" IS NULL AND ws."deletingAt" IS NULL
        AND ((ai.id IS NOT NULL AND ws.id=p_space AND h.uid IS NULL AND r.bot IS NULL
              AND coalesce(nullif(current_setting('app.org_id',true),''),p_org)=p_org
              AND EXISTS (SELECT FROM torchling_governance.ai_organizations a
                JOIN torchling_governance.ai_org_members m ON m.ai_org=a.id AND m.bot=b.id AND m.link_space_id IS NULL
                WHERE a.org=p_org AND a.space_id=p_space AND a.owner_id=caller AND b."userId"=a.owner_id
                  AND a.archived_at IS NULL AND a.paused_at IS NULL AND a.service_scope='internal')
              AND torchling_governance.bot_principal_active(p_org,b.id)
              AND torchling_governance.bot_access_workspace(p_org,caller,b.id,ws.id)=p_space)
          OR (NOT EXISTS (SELECT FROM ai_scope) AND (
             (h.uid IS NOT NULL AND EXISTS (
               SELECT FROM torchling_governance.a_bot_identities i WHERE i.org_id=p_org AND i.bot_id=b.id
               AND i.identity_class='personal_external' AND i.owner_user_id=h.uid AND i.status='active'
               AND i.external_comm_enabled) AND r.bot IS NULL AND (h.uid=caller OR s.share_id IS NOT NULL)
              AND torchling_governance.private_resource_home(p_org,ws.id,h.uid,b.id)=ws.id
              AND torchling_governance.bot_access_workspace(p_org,h.uid,b.id,ws.id)=ws.id)
          OR (r.bot IS NOT NULL AND h.uid IS NULL AND EXISTS (
              SELECT FROM torchling_governance.a_bot_identities i WHERE i.org_id=p_org AND i.bot_id=b.id
               AND i.identity_class='enterprise_public' AND i.status='active') AND catalog."pausedAt" IS NULL AND catalog."deletingAt" IS NULL
              AND EXISTS (SELECT 1 FROM torchling_governance.public_bot_catalog pub
                          WHERE pub.org=p_org AND pub.catalog=c.shared AND pub.bot=b.id AND pub.space=ws.id)
              AND NOT EXISTS (SELECT 1 FROM torchling_governance.representative_posts rp
                WHERE rp.bot=b.id AND NOT EXISTS (
                  SELECT 1 FROM torchling_governance.workspace_requests w WHERE w.org=p_org AND w.id=rp.request
                    AND w.result_id=b.id AND w.kind='bot' AND w.state='approved'))
              AND torchling_governance.bot_access_workspace(p_org,caller,b.id,ws.id)=c.shared)
          OR (r.bot IS NULL AND h.uid IS NULL AND ws.id=p_space AND EXISTS (
              SELECT FROM torchling_governance.a_bot_identities i WHERE i.org_id=p_org AND i.bot_id=b.id
               AND i.identity_class='project_public' AND i.project_space_id=p_space AND i.status='active')
              AND EXISTS (SELECT 1 FROM torchling_governance.visible_workspaces(p_org,caller) v
                          WHERE v.id=p_space AND v.kind='project')
              AND torchling_governance.bot_access_workspace(p_org,caller,b.id,ws.id)=p_space))))
      ORDER BY b.id FOR SHARE OF b,ws,catalog
    )
    SELECT v.id,v.name,v.category,v.mine,v.share_id,
      torchling_governance.group_management_open(p_org,p_space,p_group) AND
        CASE WHEN v.team_seat THEN false
             WHEN v.category='private' THEN v.share_id IS NOT NULL
             WHEN v.category='public' THEN EXISTS (SELECT FROM torchling_discussion.candidates(p_org,p_space) d WHERE d.kind='public' AND d.id=v.id)
             ELSE EXISTS (SELECT 1 FROM permitted a WHERE a.bot_kind=v.category) END,
      p.participant_id,p.joined_at
    FROM visible v LEFT JOIN torchling_governance.group_participants p
      ON p.group_id=p_group AND p.kind='bot' AND p.subject_id=v.id AND p.bot_kind=v.category
      AND p.share_id IS NOT DISTINCT FROM v.share_id AND p.left_at IS NULL AND p.revoked_at IS NULL
    WHERE NOT v.team_seat OR p.participant_id IS NOT NULL
    ORDER BY p.joined_at,v.id;
END;
$$;

REVOKE ALL ON FUNCTION group_bots(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION group_bots(text,text,text) TO rakazo_app;

-- Enforce the same identity on direct inserts, including older API instances during rollout.
CREATE OR REPLACE FUNCTION torchling_governance.require_group_main_bot()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
BEGIN
 PERFORM FROM personal_workspaces h
 JOIN a_bot_identities i ON i.org_id=h.org AND i.owner_user_id=h.uid
 WHERE h.org=NEW.org AND h.uid=NEW.owner_id AND i.bot_id=NEW.bot_id
 AND i.identity_class='personal_external' AND i.status='active' AND i.external_comm_enabled
 AND private_resource_home(h.org,h.space,h.uid,NEW.bot_id)=h.space FOR SHARE;
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION require_group_main_bot() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER require_group_main_bot BEFORE INSERT ON group_bot_shares
 FOR EACH ROW EXECUTE FUNCTION require_group_main_bot();

-- Re-read the native run in its original tenant, including its worker fence. Only
-- lock ownership rows. Computer and grant reads remain ordinary, RLS-bound queries.
CREATE OR REPLACE FUNCTION torchling_governance.private_execution_home(
 o text,s text,u text,b text,r text,worker text,worker_fence integer)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,torchling_governance,pg_temp AS $$
DECLARE home text;
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.space_id',true) IS DISTINCT FROM s
 OR current_setting('app.user_id',true) IS DISTINCT FROM u OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
 THEN RETURN NULL; END IF;
 SELECT h.space INTO home FROM personal_workspaces h
 JOIN ai_organizations a ON a.org=h.org AND a.owner_id=h.uid AND a.space_id=s
 JOIN ai_org_members seat ON seat.ai_org=a.id AND seat.bot=b AND seat.link_space_id IS NULL
 JOIN public.space_members sm ON sm."spaceId"=s AND sm."userId"=u
 JOIN public.space_members hm ON hm."spaceId"=h.space AND hm."userId"=u
 JOIN public.member emp ON emp."organizationId"=o AND emp."userId"=u
 JOIN public."user" usr ON usr.id=u
 JOIN public.spaces src ON src.id=s JOIN public.spaces dest ON dest.id=h.space
 JOIN public.bots bot ON bot.id=b AND bot."spaceId"=s AND bot."userId"=u AND NOT bot."computerSwitching"
 JOIN public.runs run ON run.id=r AND run."botId"=b AND run."userId"=u AND run."spaceId"=s
 JOIN public.threads t ON t.id=run."threadId" AND t."botId"=b AND t."spaceId"=s AND t."userId"=u
 WHERE h.org=o AND h.uid=u AND h.space<>s AND run.status='running'
 AND run."leaseOwner"=worker AND run."leaseFence"=worker_fence AND run."leaseExpiresAt">clock_timestamp()
 AND (coalesce(current_setting('app.exec_bot_id',true),'')='' OR current_setting('app.exec_bot_id',true)=b)
 AND h.space=personal_bot_home(o,s,u,b,t.id,r)
 FOR SHARE OF h,a,seat,sm,hm,emp,usr,src,dest,bot,t;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN home;
END $$;
REVOKE ALL ON FUNCTION private_execution_home(text,text,text,text,text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private_execution_home(text,text,text,text,text,text,integer) TO rakazo_app;

COMMIT;
