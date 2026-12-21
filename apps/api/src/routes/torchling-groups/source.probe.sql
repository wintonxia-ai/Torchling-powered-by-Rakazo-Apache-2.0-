-- Isolated fixture only, not a migration. Use psql variables org, space, owner, reader
-- from an isolated two-member project. No login, credentials or connection string here.
-- Run as rakazo_app in a new session. No persistent rows, no native communication.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='2s';
-- Gate even the original four-variable probe on the real T47 hook. A direct
-- group_revoke_member call alone cannot prove that governance ever invokes it.
DO $install$
DECLARE
  grants_table oid := to_regclass('torchling_governance.project_admin_grant');
  hook oid := to_regprocedure('torchling_governance.on_project_leader_revoked()');
  revoke_all oid := to_regprocedure('torchling_governance.revoke_group_access(text,text,text)');
  expire_access oid := to_regprocedure('torchling_governance.expire_group_access(text,text,text,timestamptz)');
  period_check oid := to_regprocedure('torchling_governance.project_group_period_valid(text,text,text,timestamptz)');
  canonical_hook oid := to_regprocedure('torchling_governance.require_canonical_project()');
  source_hook oid := to_regprocedure('torchling_governance.on_source_leader_revoked()');
  resolver oid := to_regprocedure('torchling_governance.resolve_admin_space(text,text,text)');
BEGIN
  IF current_user <> 'rakazo_app' OR current_setting('session_replication_role') <> 'origin'
     OR EXISTS (SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'A02-5 requires the ordinary isolated rakazo_app login and origin triggers';
  END IF;
  IF grants_table IS NULL OR hook IS NULL OR revoke_all IS NULL OR NOT EXISTS (
    SELECT FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
    JOIN pg_attribute a ON a.attrelid=t.tgrelid AND a.attname='revoked_at' AND NOT a.attisdropped
    WHERE t.tgrelid=grants_table AND t.tgname='project_leader_group_access'
      AND NOT t.tgisinternal AND t.tgenabled IN ('O','A')
      AND t.tgtype=17 AND t.tgattr::text=a.attnum::text
      AND t.tgfoid=hook AND p.prosecdef AND p.proowner<>'rakazo_app'::regrole
      AND EXISTS (SELECT FROM unnest(p.proconfig) cfg(setting)
        WHERE replace(cfg.setting,' ','') IN ('search_path=pg_catalog','search_path=pg_catalog,pg_temp'))
      AND has_function_privilege(p.proowner,revoke_all,'EXECUTE')
      AND lower(pg_get_triggerdef(t.oid)) LIKE '%old.revoked_at is null%'
      AND lower(pg_get_triggerdef(t.oid)) LIKE '%new.revoked_at is not null%'
  ) THEN
    RAISE EXCEPTION 'A02-5 missing, disabled or misbound project_leader_group_access. Apply torchling-project-group-access.sql after project and groups migrations';
  END IF;
  IF resolver IS NULL OR canonical_hook IS NULL OR NOT EXISTS (
    SELECT FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
    WHERE t.tgrelid=grants_table AND t.tgname='require_canonical_project'
      AND NOT t.tgisinternal AND t.tgenabled IN ('O','A')
      AND t.tgtype=7 AND t.tgfoid=canonical_hook AND p.prosecdef
      AND p.proowner<>'rakazo_app'::regrole
  ) THEN
    RAISE EXCEPTION 'A02-5 missing canonical project resolver or BEFORE INSERT trigger. Recheck torchling-project.sql and torchling-project-group-access.sql';
  END IF;
  IF expire_access IS NULL OR period_check IS NULL OR source_hook IS NULL OR NOT EXISTS (
    SELECT FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
    WHERE t.tgrelid=to_regclass('torchling_governance.project_sources')
      AND t.tgname='source_leader_group_access' AND t.tgtype=25 AND t.tgfoid=source_hook
      AND NOT t.tgisinternal AND t.tgenabled IN ('O','A') AND p.prosecdef
      AND p.proowner<>'rakazo_app'::regrole AND has_function_privilege(p.proowner,revoke_all,'EXECUTE')
      AND has_function_privilege(p.proowner,expire_access,'EXECUTE')
      AND lower(p.prosrc) LIKE '%expire_group_access(%old.valid_until%'
  ) THEN RAISE EXCEPTION 'A02-5 missing, stale or disabled source_leader_group_access or expiration dependency'; END IF;
  IF EXISTS (
    SELECT FROM (VALUES
      ('public.space_members','close_old_group_membership','on_group_membership_removed',25),
      ('torchling_governance.group_conversations','bootstrap_group_owner','bootstrap_group_owner',5),
      ('torchling_governance.group_participants','freeze_after_owner_exit','on_group_owner_exit',17),
      ('torchling_governance.group_participants','guard_group_period','guard_group_admission',23),
      ('torchling_governance.group_messages','guard_group_message','guard_group_message',23),
      ('torchling_governance.group_invites','guard_group_invitation','guard_group_admission',23),
      ('torchling_governance.group_bot_shares','guard_group_share','guard_group_admission',23),
      ('torchling_governance.group_bot_invite_grants','bind_group_project_grant','bind_group_project_grant',7)
    ) expected(parent,trigger_name,fn,kind)
    WHERE NOT EXISTS (SELECT FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      WHERE t.tgrelid=to_regclass(expected.parent) AND t.tgname=expected.trigger_name
        AND t.tgfoid=to_regprocedure('torchling_governance.'||expected.fn||'()')
        AND NOT t.tgisinternal AND t.tgenabled IN ('O','A') AND t.tgtype=expected.kind
        AND p.prosecdef AND p.proowner<>'rakazo_app'::regrole)
  ) THEN RAISE EXCEPTION 'A02-5 missing or disabled group lifecycle trigger'; END IF;
  IF has_function_privilege(current_user,revoke_all,'EXECUTE')
     OR has_function_privilege(current_user,expire_access,'EXECUTE')
     OR has_function_privilege(current_user,'torchling_governance.close_group_periods(text,text,text,text,timestamptz)','EXECUTE')
     OR NOT has_function_privilege(current_user,period_check,'EXECUTE')
     OR NOT has_function_privilege(current_user,'torchling_governance.group_management_open(text,text,text)','EXECUTE')
     OR NOT has_function_privilege(current_user,'torchling_governance.group_invite_valid(text,uuid,text,timestamptz)','EXECUTE')
     OR NOT has_function_privilege(current_user,'torchling_governance.group_share_valid(text,uuid)','EXECUTE')
     OR has_function_privilege(current_user,'torchling_governance.recover_group_owner(text,text,text,uuid,uuid,uuid)','EXECUTE')
     OR has_function_privilege(current_user,'torchling_governance.close_group_periods(text,text,text,text)','EXECUTE')
     OR has_function_privilege(current_user,'torchling_governance.freeze_group_management(text)','EXECUTE')
     OR has_function_privilege(current_user,'torchling_governance.repair_group_memberships()','EXECUTE')
     OR has_column_privilege(current_user,'torchling_governance.group_participants','role','INSERT,UPDATE')
     OR has_column_privilege(current_user,'torchling_governance.group_conversations','freeze_id','INSERT,UPDATE')
     OR has_table_privilege(current_user,'torchling_governance.group_owner_recoveries','INSERT,UPDATE,DELETE')
     OR NOT has_function_privilege(current_user,'torchling_governance.group_set_admin(text,text,text,uuid,boolean)','EXECUTE')
     OR has_function_privilege(current_user,'torchling_governance.close_group_access(text,text,text)','EXECUTE')
     OR NOT has_function_privilege(current_user,resolver,'EXECUTE')
     OR NOT has_function_privilege(current_user,'torchling_governance.group_work_source(text,text,text,text)','EXECUTE')
     OR NOT has_column_privilege(current_user,grants_table,'revoked_at','UPDATE') THEN
    RAISE EXCEPTION 'A02-5 invalid runtime permissions on T47 or the group functions';
  END IF;
END;
$install$;
SELECT set_config('app.rls_bypass','off',true),
       set_config('app.space_id',:'space',true),
       set_config('app.user_id',:'owner',true),
       set_config('probe.org',:'org',true),
       set_config('probe.reader',:'reader',true);
DO $probe$
DECLARE
  company text := current_setting('probe.org');
  ws text := current_setting('app.space_id');
  creator text := current_setting('app.user_id');
  viewer text := current_setting('probe.reader');
  creator_key text;
  viewer_key text;
  gid text := 'tlg_'||gen_random_uuid();
  other_gid text := 'tlg_'||gen_random_uuid();
  tid text := 'tlt_'||gen_random_uuid();
  other_tid text := 'tlt_'||gen_random_uuid();
  msg20 text := 'tlm_'||gen_random_uuid();
  msg21 text := 'tlm_'||gen_random_uuid();
  msg31 text := 'tlm_'||gen_random_uuid();
  msg40 text := 'tlm_'||gen_random_uuid();
  creator_period uuid;
  later_period uuid := gen_random_uuid();
  x record;
BEGIN
  IF current_user<>'rakazo_app' OR creator=viewer THEN
    RAISE EXCEPTION 'Requires isolated app login and two distinct fixture users';
  END IF;
  BEGIN
    PERFORM torchling_governance.expire_group_access(company,ws,viewer,clock_timestamp());
    RAISE EXCEPTION 'A02-5 ordinary application login executed governance expiry';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF has_function_privilege(current_user,'torchling_governance.revoke_group_access(text,text,text)','EXECUTE')
     OR has_table_privilege(current_user,'torchling_governance.group_bot_invite_grants','INSERT')
     OR has_column_privilege(current_user,'torchling_governance.group_messages','body','SELECT') THEN
    RAISE EXCEPTION 'App has excess governance privileges';
  END IF;
  SELECT a.member_key INTO STRICT creator_key FROM torchling_governance.group_people(company,ws,creator) a;
  SELECT a.member_key INTO STRICT viewer_key FROM torchling_governance.group_people(company,ws,viewer) a;
  INSERT INTO torchling_governance.group_conversations
    (org,space_id,group_id,thread_id,name,creator_id,request_id,next_seq)
    VALUES (company,ws,gid,tid,'Fixture',creator,gen_random_uuid(),41),
           (company,ws,other_gid,other_tid,'Other',creator,gen_random_uuid(),0);
  SELECT p.participant_id INTO STRICT creator_period FROM torchling_governance.group_participants p
    WHERE p.group_id=gid AND p.role='owner' AND p.member_key=creator_key AND p.subject_id=creator;
  INSERT INTO torchling_governance.group_participants
    (org,space_id,group_id,kind,subject_id,member_key,display_name,visible_from,
     left_at,end_kind,end_actor_id,last_visible_seq)
    VALUES (company,ws,gid,'human',viewer,viewer_key,'Reader',10,clock_timestamp(),'leave',viewer,30);
  INSERT INTO torchling_governance.group_messages
    (org,space_id,group_id,message_id,seq,author_period,author_id,request_id,digest,body)
    SELECT company,ws,gid,mid,n,creator_period,creator,gen_random_uuid(),'fixture',E'\\fixture'
    FROM (VALUES(msg20,20),(msg21,21),(msg31,31),(msg40,40)) q(mid,n);
  UPDATE torchling_governance.group_messages SET revoked_at=clock_timestamp(),revoked_by=creator
    WHERE group_id=gid AND message_id=msg21;
  PERFORM set_config('app.user_id',viewer,true);
  SELECT * INTO STRICT x FROM torchling_governance.group_work_source(company,ws,tid,msg20);
  IF x.group_id IS DISTINCT FROM gid OR x.origin_bot_id IS NOT NULL
     OR x.active IS DISTINCT FROM false OR x.bot_ids IS DISTINCT FROM ARRAY[]::text[] THEN
    RAISE EXCEPTION 'Former member source is not history only';
  END IF;
  IF EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tid,msg21))
     OR EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tid,msg31))
     OR EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,other_tid,msg20))
     OR EXISTS (SELECT FROM torchling_governance.group_work_source(company||'-other',ws,tid,msg20))
     OR EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws||'-other',tid,msg20)) THEN
    RAISE EXCEPTION 'Revoked, later, mixed or foreign source disclosed';
  END IF;
  PERFORM set_config('app.user_id','',true);
  IF EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tid,msg20)) THEN
    RAISE EXCEPTION 'Missing actor disclosed a source';
  END IF;
  PERFORM set_config('app.user_id',creator,true);
  INSERT INTO torchling_governance.group_participants
    (org,space_id,group_id,participant_id,kind,subject_id,member_key,display_name,visible_from)
    VALUES (company,ws,gid,later_period,'human',viewer,viewer_key,'Reader',40);
  PERFORM set_config('app.user_id',viewer,true);
  SELECT * INTO STRICT x FROM torchling_governance.group_work_source(company,ws,tid,msg40);
  IF x.active IS DISTINCT FROM true OR x.bot_ids IS DISTINCT FROM ARRAY[]::text[]
     OR EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tid,msg31))
     OR NOT EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tid,msg20)) THEN
    RAISE EXCEPTION 'Re-entry did not preserve disjoint periods';
  END IF;
  PERFORM set_config('app.user_id',creator,true);
  IF NOT torchling_governance.group_revoke_member(company,ws,gid,later_period) THEN
    RAISE EXCEPTION 'Owner revocation failed';
  END IF;
  PERFORM set_config('app.user_id',viewer,true);
  IF EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tid,msg20))
     OR EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tid,msg40)) THEN
    RAISE EXCEPTION 'Old periods survived revocation';
  END IF;
END;
$probe$;
ROLLBACK;
