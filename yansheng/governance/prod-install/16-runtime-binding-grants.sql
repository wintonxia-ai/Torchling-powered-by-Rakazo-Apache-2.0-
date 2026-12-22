-- RC3 online supplement, or step 527 on a new install. No business or ledger writes.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

DO $guard$
BEGIN
 IF current_user <> 'tlowner' OR session_user <> current_user OR pg_is_in_recovery()
    OR current_setting('server_version_num')::int / 10000 <> 15
    OR NOT EXISTS (SELECT FROM pg_database WHERE datname=current_database() AND datdba=current_user::regrole)
    OR EXISTS (SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls OR rolcreaterole))
    OR NOT pg_try_advisory_xact_lock(195326,681)
    OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('tl_runtime_binding','rakazo_app')
        AND rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolinherit OR rolcreaterole OR rolcreatedb OR rolreplication)) <> 2
    OR EXISTS (SELECT FROM pg_auth_members WHERE member IN ('tl_runtime_binding'::regrole,'rakazo_app'::regrole)
               OR roleid='tl_runtime_binding'::regrole)
    OR has_schema_privilege('tl_runtime_binding','torchling_governance','CREATE')
    OR NOT (SELECT count(*)=149 AND min(step)=378 AND max(step)=526 AND count(DISTINCT plan_sha256)=1
       FROM torchling_install.migrations WHERE step<=526)
    OR NOT EXISTS (SELECT FROM torchling_install.migrations WHERE step=526
       AND path='yansheng/governance/prod-install/15-force.sql'
       AND sha256='103d68f301ebd6cd5ea87500d2506adbf5baa2ef4eb18ceab045538da301b49d')
    OR NOT (SELECT count(*)=311 AND bool_and(relrowsecurity AND relforcerowsecurity)
       FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relkind IN ('r','p'))
    OR EXISTS (SELECT FROM pg_class WHERE oid IN ('public.session'::regclass,'public.bots'::regclass)
               AND NOT relrowsecurity)
 THEN RAISE EXCEPTION 'Unexpected runtime baseline, role or concurrent installation'; END IF;
END
$guard$;

-- This migration owns the rb_* policy names. Never drop or silently replace
-- an existing policy. A complete replay avoids taking table DDL locks.
DO $install$
DECLARE installed integer;
BEGIN
 SELECT count(*) INTO installed FROM (VALUES
   ('torchling_governance.personal_workspaces'::regclass,'rb_home'),
   ('torchling_governance.ai_organizations'::regclass,'rb_teams'),
   ('public.session'::regclass,'rb_session'),
   ('public.bots'::regclass,'rb_bot'),
   ('torchling_governance.representative_posts'::regclass,'rb_post'),
   ('torchling_governance.public_bot_resource_spaces'::regclass,'rb_resource'),
   ('public.user_devices'::regclass,'rb_device'),
   ('public.user_devices'::regclass,'rb_pair'),
   ('public.user_devices'::regclass,'rb_revoke'),
   ('torchling_governance.work_orders'::regclass,'rb_work'),
   ('torchling_governance.bot_device_binding'::regclass,'rb_binding'),
   ('torchling_governance.bot_device_binding'::regclass,'rb_close'),
   ('torchling_governance.bot_device_binding'::regclass,'rb_proof'),
   ('torchling_governance.device_binding_events'::regclass,'rb_event'),
   ('torchling_governance.harness_requests'::regclass,'rb_ticket')
 ) expected(rel,policy_name) JOIN pg_policy p ON p.polrelid=expected.rel AND p.polname=expected.policy_name
 WHERE p.polroles=ARRAY['tl_runtime_binding'::regrole::oid];
 IF installed=15 THEN RETURN; END IF;
 IF installed<>0 THEN RAISE EXCEPTION 'Partial runtime binding policy set'; END IF;

GRANT USAGE ON SCHEMA torchling_governance TO tl_runtime_binding;
GRANT EXECUTE ON FUNCTION torchling_governance.pi_member(text,text,boolean) TO tl_runtime_binding;

-- These relations already have permissive PUBLIC policies. A second permissive
-- policy would leave the old visibility in effect. Home lookup precedes space selection.
GRANT SELECT(org,uid,space) ON torchling_governance.personal_workspaces TO tl_runtime_binding;
CREATE POLICY rb_home ON torchling_governance.personal_workspaces AS RESTRICTIVE
 FOR SELECT TO tl_runtime_binding USING (current_setting('app.rls_bypass',true)='off'
   AND org=nullif(current_setting('app.org_id',true),'')
   AND uid=nullif(current_setting('app.user_id',true),''));

GRANT SELECT(org,space_id,owner_id,name,service_scope) ON torchling_governance.ai_organizations TO tl_runtime_binding;
CREATE POLICY rb_teams ON torchling_governance.ai_organizations AS RESTRICTIVE
 FOR SELECT TO tl_runtime_binding USING (org=nullif(current_setting('app.org_id',true),'')
   AND service_scope='internal' AND torchling_governance.pi_member(org,owner_id));

GRANT SELECT(id,"userId","expiresAt") ON public.session TO tl_runtime_binding;
CREATE POLICY rb_session ON public.session AS RESTRICTIVE FOR SELECT TO tl_runtime_binding
 USING (torchling_governance.pi_member(nullif(current_setting('app.org_id',true),''),"userId")
   AND "expiresAt">timezone('UTC',clock_timestamp()));

-- PostgreSQL requires an UPDATE column for SELECT ... FOR UPDATE. The
-- restrictive WITH CHECK rejects every new tuple, including a no-op UPDATE.
GRANT SELECT(id,"spaceId","userId",name,description,color,"avatarSet","archivedAt","parentBotId","spawnKey"),
 UPDATE("updatedAt") ON public.bots TO tl_runtime_binding;
CREATE POLICY rb_bot ON public.bots AS RESTRICTIVE TO tl_runtime_binding
 USING ("spaceId"=nullif(current_setting('app.space_id',true),'')
   AND torchling_governance.pi_member(nullif(current_setting('app.org_id',true),''),"userId")
   AND "archivedAt" IS NULL AND "parentBotId" IS NULL AND "spawnKey" IS NULL
   AND (EXISTS (SELECT FROM torchling_governance.personal_workspaces h WHERE h.space="spaceId")
     OR EXISTS (SELECT FROM torchling_governance.ai_organizations a WHERE a.space_id="spaceId")))
 WITH CHECK (false);

GRANT SELECT(bot) ON torchling_governance.representative_posts,torchling_governance.public_bot_resource_spaces TO tl_runtime_binding;
GRANT SELECT(bot_id) ON torchling_governance.excluded_runtime_bots TO tl_runtime_binding;
CREATE POLICY rb_post ON torchling_governance.representative_posts FOR SELECT TO tl_runtime_binding
 USING (EXISTS (SELECT FROM public.bots b WHERE b.id=bot));
CREATE POLICY rb_resource ON torchling_governance.public_bot_resource_spaces AS RESTRICTIVE
 FOR SELECT TO tl_runtime_binding USING (EXISTS (SELECT FROM public.bots b WHERE b.id=bot));

-- RC3 user_devices has no RLS and only the application and owner have ACLs.
-- Preserve the existing application rows exactly. Never override prior native policies.
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.user_devices'::regclass) THEN
   IF EXISTS (SELECT FROM pg_policy WHERE polrelid='public.user_devices'::regclass)
      OR EXISTS (SELECT FROM pg_class c, LATERAL aclexplode(c.relacl) x
         WHERE c.oid='public.user_devices'::regclass AND x.grantee NOT IN (c.relowner,'rakazo_app'::regrole))
      OR EXISTS (SELECT FROM pg_attribute WHERE attrelid='public.user_devices'::regclass AND attacl IS NOT NULL)
   THEN RAISE EXCEPTION 'Unexpected device grants or policies'; END IF;
   ALTER TABLE public.user_devices ENABLE ROW LEVEL SECURITY;
   CREATE POLICY rb_existing_device_access ON public.user_devices TO rakazo_app
     USING (current_user='rakazo_app') WITH CHECK (current_user='rakazo_app');
 ELSE
   RAISE EXCEPTION 'Unexpected device RLS';
 END IF;

GRANT SELECT(id,"userId",name,platform,kind,"sessionId","createdAt","revokedAt"),
 INSERT(id,"userId",name,platform,kind,"tokenHash","sessionId"),UPDATE("revokedAt","revokedBy")
 ON public.user_devices TO tl_runtime_binding;
CREATE POLICY rb_device ON public.user_devices FOR SELECT TO tl_runtime_binding
 USING (kind='computer' AND torchling_governance.pi_member(nullif(current_setting('app.org_id',true),''),"userId"));
CREATE POLICY rb_pair ON public.user_devices FOR INSERT TO tl_runtime_binding
 WITH CHECK (kind='computer' AND "revokedAt" IS NULL AND platform IN ('win32','linux','darwin')
   AND EXISTS (SELECT FROM torchling_governance.a_runtime_pair_tokens p JOIN public.session s ON s.id=p.session_id
     WHERE p.org=current_setting('app.org_id',true) AND p.space_id=current_setting('app.space_id',true)
     AND p.user_id=user_devices."userId" AND p.session_id=user_devices."sessionId" AND s."userId"=p.user_id
     AND p.token_hash=current_setting('app.pair_token_hash',true)));
CREATE POLICY rb_revoke ON public.user_devices FOR UPDATE TO tl_runtime_binding
 USING (kind='computer' AND "revokedAt" IS NULL
   AND torchling_governance.pi_member(nullif(current_setting('app.org_id',true),''),"userId"))
 WITH CHECK ("revokedAt" IS NOT NULL AND "revokedBy"='owner');

GRANT SELECT(org,space_id,id,lead_bot_id,default_bot_id,state,showcase_archived_at)
 ON torchling_governance.work_orders TO tl_runtime_binding;
CREATE POLICY rb_work ON torchling_governance.work_orders AS RESTRICTIVE FOR SELECT TO tl_runtime_binding
 USING (org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'')
   AND EXISTS (SELECT FROM public.bots b WHERE b.id IN (lead_bot_id,default_bot_id)));

-- T23 reads to_jsonb(b) for legacy keys, which needs every current column.
-- Enumerate them to avoid granting future columns. Only the end time can change.
GRANT SELECT(id,org,space_id,user_id,bot_id,device_id,binding_version,starts_at,ends_at,proof_ref,
 instance_key,orca_bot_key,harness_host_id,harness_bot_id,harness_bot_name,harness_agent),
 INSERT(org,space_id,user_id,bot_id,device_id,binding_version,proof_ref),UPDATE(ends_at)
 ON torchling_governance.bot_device_binding TO tl_runtime_binding;
CREATE POLICY rb_binding ON torchling_governance.bot_device_binding TO tl_runtime_binding
 USING (org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'')
   AND user_id=nullif(current_setting('app.user_id',true),'') AND EXISTS (SELECT FROM public.bots b WHERE b.id=bot_id));
CREATE POLICY rb_close ON torchling_governance.bot_device_binding AS RESTRICTIVE FOR UPDATE TO tl_runtime_binding
 USING (ends_at IS NULL) WITH CHECK (ends_at IS NOT NULL);
CREATE POLICY rb_proof ON torchling_governance.bot_device_binding AS RESTRICTIVE FOR INSERT TO tl_runtime_binding
 WITH CHECK (EXISTS (SELECT FROM public.user_devices d JOIN public.session s ON s.id=d."sessionId"
   WHERE d.id=device_id AND d."userId"=user_id AND d."revokedAt" IS NULL
   AND proof_ref='user_devices/'||d.id||'/'||extract(epoch FROM d."createdAt")::text));

GRANT SELECT(org,space_id,user_id,bot_id,action,version,new_id,device_id),
 INSERT(org,space_id,user_id,bot_id,request_id,action,version,old_id,new_id,device_id,confirmation_id,session_digest)
 ON torchling_governance.device_binding_events TO tl_runtime_binding;
CREATE POLICY rb_event ON torchling_governance.device_binding_events TO tl_runtime_binding
 USING (org=nullif(current_setting('app.org_id',true),'') AND space_id=nullif(current_setting('app.space_id',true),'')
   AND user_id=nullif(current_setting('app.user_id',true),'') AND EXISTS (SELECT FROM public.bots b WHERE b.id=bot_id));

GRANT SELECT(org,uid,request_id,bot,expected,sid_hash,target,confirmation,expires,result),
 INSERT(org,uid,request_id,bot,expected,sid_hash,target),UPDATE(expires,result)
 ON torchling_governance.harness_requests TO tl_runtime_binding;
CREATE POLICY rb_ticket ON torchling_governance.harness_requests TO tl_runtime_binding
 USING (org=nullif(current_setting('app.org_id',true),'') AND uid=nullif(current_setting('app.user_id',true),'')
   AND target->>'spaceId'=nullif(current_setting('app.space_id',true),'')
   AND EXISTS (SELECT FROM public.bots b WHERE b.id=bot));

END
$install$;

DO $verify$
BEGIN
 IF NOT has_schema_privilege('tl_runtime_binding','torchling_governance','USAGE')
    OR NOT has_column_privilege('tl_runtime_binding','torchling_governance.bot_device_binding','ends_at','UPDATE')
    OR NOT has_column_privilege('tl_runtime_binding','torchling_governance.harness_requests','result','UPDATE')
    OR NOT has_column_privilege('tl_runtime_binding','public.user_devices','tokenHash','INSERT')
    OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.user_devices'::regclass)
    OR NOT EXISTS (SELECT FROM pg_policy WHERE polrelid='public.user_devices'::regclass
       AND polname='rb_existing_device_access' AND polroles=ARRAY['rakazo_app'::regrole::oid])
    OR has_column_privilege('tl_runtime_binding','public.user_devices','tokenHash','SELECT,UPDATE')
    OR has_column_privilege('tl_runtime_binding','public.session','token','SELECT')
    OR has_any_column_privilege('tl_runtime_binding','torchling_governance.a_local_event','SELECT,INSERT,UPDATE')
    OR has_any_column_privilege('rakazo_app','torchling_governance.bot_device_binding','SELECT,INSERT,UPDATE')
    OR has_any_column_privilege('rakazo_app','torchling_governance.device_binding_events','SELECT,INSERT,UPDATE')
    OR has_any_column_privilege('rakazo_app','torchling_governance.harness_requests','SELECT,INSERT,UPDATE')
 THEN RAISE EXCEPTION 'Unexpected runtime binding privileges'; END IF;
END
$verify$;
SELECT torchling_governance.check_governance_access();
SELECT torchling_governance.check_workspace_reader();
COMMIT;
