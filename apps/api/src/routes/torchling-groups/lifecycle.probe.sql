-- DESTRUCTIVE FIXTURE OPERATIONS INSIDE ROLLBACK. Governance owner only.
-- Empty disposable isolated database, no other sessions. See groups-contract.md.
-- owner = admin/operator, source_reader = real external lead, reader = disposable member.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='45s';
SET LOCAL row_security=off;
SELECT set_config('app.rls_bypass','off',true),
       set_config('app.space_id',:'space',true),
       set_config('app.user_id',:'source_reader',true),
       set_config('probe.org',:'org',true),
       set_config('probe.operator',:'owner',true),
       set_config('probe.reader',:'reader',true),
       set_config('probe.other_space',:'other_space',true),
       set_config('probe.disposable',:'disposable',true);

DO $exercise$
DECLARE
  company text := current_setting('probe.org');
  ws text := current_setting('app.space_id');
  control_ws text := current_setting('probe.other_space');
  admin_uid text := current_setting('probe.operator');
  lead_uid text := current_setting('app.user_id');
  reader_uid text := current_setting('probe.reader');
  src text;
  gid text := 'tlg_'||gen_random_uuid();
  ctrl text := 'tlg_'||gen_random_uuid();
  tid text := 'tlt_'||gen_random_uuid();
  ctrl_tid text := 'tlt_'||gen_random_uuid();
  msg text := 'tlm_'||gen_random_uuid();
  ctrl_msg text := 'tlm_'||gen_random_uuid();
  new_msg text := 'tlm_'||gen_random_uuid();
  lead_period uuid;
  old_period uuid := gen_random_uuid();
  orphan_period uuid := gen_random_uuid();
  live_period uuid := gen_random_uuid();
  old_key text;
  new_key text := gen_random_uuid()::text;
  admin_key text;
  old_invite uuid := gen_random_uuid();
  new_invite uuid := gen_random_uuid();
  pending_id uuid := gen_random_uuid();
  share_token uuid := gen_random_uuid();
  frozen uuid;
  epoch bigint;
  approval uuid := gen_random_uuid();
BEGIN
  IF current_setting('probe.disposable')<>'YES' OR current_user='rakazo_app'
     OR current_setting('session_replication_role')<>'origin'
     OR ws=control_ws OR admin_uid IN (lead_uid,reader_uid) OR lead_uid=reader_uid
     OR NOT EXISTS (SELECT FROM public.member e WHERE e."organizationId"=company
       AND e."userId"=admin_uid AND e.role IN ('owner','admin')) THEN
    RAISE EXCEPTION 'Dedicated fixtures and an isolated governance owner are required';
  END IF;
  SELECT w.source INTO STRICT src FROM torchling_governance.workspace_requests w
    JOIN torchling_governance.project_sources ps ON ps.project_id=w.source
    JOIN torchling_governance.principals p ON p.principal_id=ps.owner_id
    JOIN torchling_governance.rakazo_organization_binding b ON b.organization_id=p.organization_id
    WHERE w.org=company AND w.kind='project' AND w.state='approved' AND w.result_id=ws
      AND w.source<>ws AND ps.state='active' AND ps.enabled AND ps.valid_until>clock_timestamp()
      AND ps.version=ps.highest_seen AND p.kind='human' AND p.platform='rakazo'
      AND b.platform_organization_id=company AND p.platform_account_id=lead_uid FOR UPDATE OF ps;
  IF NOT EXISTS (SELECT FROM torchling_governance.workspace_requests w WHERE w.org=company
      AND w.kind='project' AND w.state='approved' AND w.result_id=control_ws AND w.source<>src) THEN
    RAISE EXCEPTION 'Expected an unrelated approved control project';
  END IF;
  SELECT p.member_key INTO STRICT admin_key FROM torchling_governance.group_people(company,ws,admin_uid) p;
  SELECT p.member_key INTO STRICT old_key FROM torchling_governance.group_people(company,ws,reader_uid) p;
  PERFORM set_config('app.space_id',control_ws,true);
  INSERT INTO torchling_governance.group_conversations(org,space_id,group_id,thread_id,name,creator_id,request_id,next_seq)
    VALUES (company,control_ws,ctrl,ctrl_tid,'Control',lead_uid,gen_random_uuid(),1);
  INSERT INTO torchling_governance.group_messages
    (org,space_id,group_id,message_id,seq,author_period,author_id,request_id,digest,body)
    SELECT company,control_ws,ctrl,ctrl_msg,0,p.participant_id,lead_uid,gen_random_uuid(),'fixture',E'\\control'
    FROM torchling_governance.group_participants p WHERE p.group_id=ctrl AND p.role='owner';
  PERFORM set_config('app.space_id',ws,true);
  INSERT INTO torchling_governance.group_conversations(org,space_id,group_id,thread_id,name,creator_id,request_id,next_seq)
    VALUES (company,ws,gid,tid,'Managed',lead_uid,gen_random_uuid(),1);
  SELECT p.participant_id INTO STRICT lead_period FROM torchling_governance.group_participants p
    WHERE p.group_id=gid AND p.subject_id=lead_uid AND p.role='owner';
  INSERT INTO torchling_governance.group_messages
    (org,space_id,group_id,message_id,seq,author_period,author_id,request_id,digest,body)
    VALUES (company,ws,gid,msg,0,lead_period,lead_uid,gen_random_uuid(),'fixture',E'\\old');
  INSERT INTO torchling_governance.group_participants
    (org,space_id,group_id,participant_id,kind,subject_id,member_key,display_name,role,visible_from)
    VALUES (company,ws,gid,old_period,'human',reader_uid,old_key,'Reader','admin',0);
  INSERT INTO torchling_governance.group_bot_shares(org,space_id,group_id,share_id,owner_id,owner_key,bot_id)
    VALUES (company,ws,gid,share_token,reader_uid,old_key,'fixture-private');
  INSERT INTO torchling_governance.group_participants
    (org,space_id,group_id,kind,subject_id,display_name,bot_kind,share_id,visible_from)
    VALUES (company,ws,gid,'bot','fixture-private','Bot','private',share_token,0);
  INSERT INTO torchling_governance.group_invites
    (org,space_id,group_id,invite_id,inviter_period,inviter_id,inviter_name,kind,target_id,target_key,target_name,state)
    VALUES (company,ws,gid,old_invite,old_period,reader_uid,'Reader','human',admin_uid,admin_key,'Admin','pending');
  PERFORM set_config('app.user_id',reader_uid,true);
  IF NOT EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tid,msg) s WHERE s.active) THEN
    RAISE EXCEPTION 'Old key was not authorized before removal';
  END IF;

  -- Use a disposable, otherwise unused Space member. A delete can cascade in
  -- the native schema. Do not run against an account containing real data.
  DELETE FROM public.space_members WHERE "organizationId"=company AND "spaceId"=ws AND "userId"=reader_uid
    AND id=old_key AND role='member';
  IF NOT FOUND THEN RAISE EXCEPTION 'Disposable ordinary project membership required'; END IF;
  INSERT INTO public.space_members(id,"organizationId","spaceId","userId",role,"createdAt")
    VALUES(new_key,company,ws,reader_uid,'member',clock_timestamp());
  IF EXISTS (SELECT FROM torchling_governance.group_participants p WHERE p.group_id=gid
      AND (p.participant_id=old_period AND (p.revoked_at IS NULL OR p.left_at IS NULL)
        OR p.share_id=share_token AND p.left_at IS NULL))
     OR NOT EXISTS (SELECT FROM torchling_governance.group_invites i WHERE i.invite_id=old_invite AND i.state='withdrawn')
     OR EXISTS (SELECT FROM torchling_governance.group_bot_shares s WHERE s.share_id=share_token AND s.revoked_at IS NULL)
     OR EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tid,msg)) THEN
    RAISE EXCEPTION 'Old membership, invitation, history or private Bot survived removal';
  END IF;

  -- Before this migration a deleted member could still occupy the live unique
  -- index. Seed that exact orphan and a received invitation against its old key.
  INSERT INTO torchling_governance.group_participants
    (org,space_id,group_id,participant_id,kind,subject_id,member_key,display_name,visible_from)
    VALUES (company,ws,gid,orphan_period,'human',reader_uid,old_key,'Legacy occupant',0);
  INSERT INTO torchling_governance.group_invites
    (org,space_id,group_id,inviter_period,inviter_id,inviter_name,kind,target_id,target_key,target_name,state)
    VALUES (company,ws,gid,lead_period,lead_uid,'Lead','human',reader_uid,old_key,'Stale target','pending');
  PERFORM torchling_governance.repair_group_memberships();
  IF NOT EXISTS (SELECT FROM torchling_governance.group_participants p WHERE p.participant_id=orphan_period
      AND p.left_at IS NOT NULL AND p.revoked_at IS NOT NULL)
     OR EXISTS (SELECT FROM torchling_governance.group_invites i WHERE i.group_id=gid
      AND i.target_id=reader_uid AND i.target_key=old_key AND i.state='pending') THEN
    RAISE EXCEPTION 'Legacy occupant or old target invitation still blocks re-entry';
  END IF;

  -- Exercise the same pending -> accepted transition with the replacement key.
  PERFORM set_config('app.user_id',lead_uid,true);
  INSERT INTO torchling_governance.group_invites
    (org,space_id,group_id,invite_id,inviter_period,inviter_id,inviter_name,kind,target_id,target_key,target_name,state)
    VALUES (company,ws,gid,new_invite,lead_period,lead_uid,'Lead','human',reader_uid,new_key,'Reader','pending');
  PERFORM set_config('app.user_id',reader_uid,true);
  UPDATE torchling_governance.group_invites SET state='accepted',decided_by=reader_uid,decided_at=clock_timestamp()
    WHERE invite_id=new_invite AND target_key=new_key AND state='pending';
  INSERT INTO torchling_governance.group_participants
    (org,space_id,group_id,participant_id,kind,subject_id,member_key,display_name,invite_id,visible_from)
    SELECT company,ws,gid,live_period,'human',reader_uid,new_key,'Reader',new_invite,c.next_seq
      FROM torchling_governance.group_conversations c WHERE c.group_id=gid;
  UPDATE torchling_governance.group_conversations SET next_seq=2 WHERE group_id=gid;
  INSERT INTO torchling_governance.group_messages
    (org,space_id,group_id,message_id,seq,author_period,author_id,request_id,digest,body)
    VALUES (company,ws,gid,new_msg,1,live_period,reader_uid,gen_random_uuid(),'fixture',E'\\new');
  -- Simulate a departed pre-migration period that still carries a stale key.
  INSERT INTO torchling_governance.group_participants
    (org,space_id,group_id,kind,subject_id,member_key,display_name,visible_from,left_at,last_visible_seq,end_actor_id,end_kind)
    VALUES (company,ws,gid,'human',reader_uid,old_key,'Stale',0,clock_timestamp(),0,reader_uid,'leave');
  PERFORM torchling_governance.repair_group_memberships();
  SELECT c.visibility_epoch INTO STRICT epoch FROM torchling_governance.group_conversations c WHERE c.group_id=gid;
  PERFORM torchling_governance.repair_group_memberships();
  IF EXISTS (SELECT FROM torchling_governance.group_participants p WHERE p.group_id=gid
       AND p.member_key=old_key AND p.revoked_at IS NULL)
     OR NOT EXISTS (SELECT FROM torchling_governance.group_conversations c
       WHERE c.group_id=gid AND c.visibility_epoch=epoch AND c.freeze_id IS NULL)
     OR NOT EXISTS (SELECT FROM torchling_governance.group_participants p WHERE p.participant_id=live_period
       AND p.member_key=new_key AND p.role='member' AND p.left_at IS NULL)
     OR EXISTS (SELECT FROM torchling_governance.group_readable_messages m WHERE m.message_id=msg)
     OR EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tid,msg))
     OR NOT EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tid,new_msg) s WHERE s.active) THEN
    RAISE EXCEPTION 'Repeated cleanup damaged new period or reopened old history';
  END IF;

  PERFORM set_config('app.user_id',lead_uid,true);
  IF NOT torchling_governance.group_set_admin(company,ws,gid,live_period,true) THEN
    RAISE EXCEPTION 'Fixture admin promotion failed';
  END IF;
  INSERT INTO torchling_governance.group_invites
    (org,space_id,group_id,invite_id,inviter_period,inviter_id,inviter_name,kind,target_id,target_key,target_name,state)
    VALUES (company,ws,gid,pending_id,live_period,reader_uid,'Reader','human',admin_uid,admin_key,'Admin','pending');
  IF NOT EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tid,msg) s WHERE s.active) THEN
    RAISE EXCEPTION 'External lead could not read before revocation';
  END IF;
  UPDATE torchling_governance.project_sources SET enabled=false WHERE project_id=src AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'External source did not change'; END IF;
  SELECT c.freeze_id,c.visibility_epoch INTO STRICT frozen,epoch
    FROM torchling_governance.group_conversations c WHERE c.group_id=gid;
  IF frozen IS NULL OR EXISTS (SELECT FROM torchling_governance.group_readable_messages m WHERE m.message_id=msg)
    OR EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tid,msg))
    OR EXISTS (SELECT FROM torchling_governance.group_participants p WHERE p.group_id=gid AND p.left_at IS NULL
       AND p.role IN ('admin','owner'))
    OR NOT EXISTS (SELECT FROM torchling_governance.group_invites i WHERE i.invite_id=pending_id AND i.state='withdrawn') THEN
    RAISE EXCEPTION 'Loss of sole owner failed to revoke, freeze, demote or withdraw';
  END IF;
  PERFORM set_config('app.space_id',control_ws,true);
  IF NOT EXISTS (SELECT FROM torchling_governance.group_work_source(company,control_ws,ctrl_tid,ctrl_msg) s WHERE s.active)
     OR NOT EXISTS (SELECT FROM torchling_governance.group_readable_messages m WHERE m.message_id=ctrl_msg)
     OR NOT EXISTS (SELECT FROM torchling_governance.group_conversations c WHERE c.group_id=ctrl AND c.freeze_id IS NULL) THEN
    RAISE EXCEPTION 'Unrelated project affected by source revocation';
  END IF;
  PERFORM set_config('app.space_id',ws,true);
  PERFORM set_config('app.user_id',reader_uid,true);
  BEGIN
    UPDATE torchling_governance.group_invites SET state='accepted' WHERE invite_id=pending_id;
    RAISE EXCEPTION 'Withdrawn admin invitation was reusable';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO torchling_governance.group_bot_shares(org,space_id,group_id,owner_id,owner_key,bot_id)
      VALUES(company,ws,gid,reader_uid,new_key,'blocked');
    RAISE EXCEPTION 'Frozen group allowed sharing';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO torchling_governance.group_participants
      (org,space_id,group_id,kind,subject_id,member_key,display_name,visible_from)
      VALUES (company,ws,gid,'human',admin_uid,admin_key,'Blocked',2);
    RAISE EXCEPTION 'Frozen group allowed admission';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF torchling_governance.group_set_admin(company,ws,gid,live_period,true) THEN
    RAISE EXCEPTION 'Former admin self-promoted';
  END IF;
  PERFORM torchling_governance.repair_group_memberships();
  IF NOT EXISTS (SELECT FROM torchling_governance.group_conversations c
       WHERE c.group_id=gid AND c.freeze_id=frozen AND c.visibility_epoch=epoch) THEN
    RAISE EXCEPTION 'Repeat repair rotated existing freeze id or epoch';
  END IF;
  PERFORM set_config('app.user_id',admin_uid,true);
  BEGIN
    PERFORM torchling_governance.recover_group_owner(company,ws,gid,frozen,old_period,approval);
    RAISE EXCEPTION 'Revoked period was promoted';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
  BEGIN
    PERFORM torchling_governance.recover_group_owner(company,ws,gid,gen_random_uuid(),live_period,approval);
    RAISE EXCEPTION 'Stale freeze id allowed recovery' USING ERRCODE='23514';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'Not the requested frozen group' THEN RAISE; END IF;
  END;
  PERFORM torchling_governance.recover_group_owner(company,ws,gid,frozen,live_period,approval);
  PERFORM set_config('app.user_id',lead_uid,true);
  IF NOT EXISTS (SELECT FROM torchling_governance.group_owner_recoveries r WHERE r.freeze_id=frozen
       AND r.participant_id=live_period AND r.approval_id=approval AND r.operator_id=admin_uid)
     OR NOT EXISTS (SELECT FROM torchling_governance.group_participants p WHERE p.participant_id=live_period
       AND p.role='owner' AND p.member_key=new_key AND p.visible_from=1 AND p.left_at IS NULL)
     OR NOT EXISTS (SELECT FROM torchling_governance.group_conversations c WHERE c.group_id=gid AND c.freeze_id IS NULL)
     OR EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tid,msg))
     OR EXISTS (SELECT FROM torchling_governance.group_invites i WHERE i.invite_id=pending_id AND i.state<>'withdrawn') THEN
    RAISE EXCEPTION 'Recovery was not explicit, unique or isolated';
  END IF;
  PERFORM set_config('app.user_id',reader_uid,true);
  IF EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tid,msg))
     OR NOT EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tid,new_msg) s WHERE s.active) THEN
    RAISE EXCEPTION 'Promotion changed the successor history boundary';
  END IF;
  RAISE NOTICE 'A02-5 membership, source revocation, freeze and recovery passed inside rollback';
END;
$exercise$;
ROLLBACK;
