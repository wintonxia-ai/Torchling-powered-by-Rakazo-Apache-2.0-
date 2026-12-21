-- Governance owner. Only for a disposable isolated DB with the same six
-- fixture ids as lifecycle.probe.sql. The two short waits have no scheduler.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='45s';
SET LOCAL row_security=off;
SELECT set_config('app.rls_bypass','off',true),set_config('app.space_id',:'space',true),
  set_config('app.user_id',:'source_reader',true),set_config('probe.org',:'org',true),
  set_config('probe.operator',:'owner',true),set_config('probe.reader',:'reader',true),
  set_config('probe.other_space',:'other_space',true),set_config('probe.disposable',:'disposable',true);
DO $expiry$
DECLARE
  company text := current_setting('probe.org');
  ws text := current_setting('app.space_id');
  other_ws text := current_setting('probe.other_space');
  lead_uid text := current_setting('app.user_id');
  reader_uid text := current_setting('probe.reader');
  operator_uid text := current_setting('probe.operator');
  source_id text;
  lead_key text;
  reader_key text;
  operator_key text;
  -- 1: expiring sole owner, 2: equality, 3: disjoint old and new, 4: other project
  gids text[] := ARRAY[]::text[];
  tids text[] := ARRAY[]::text[];
  mids text[] := ARRAY[]::text[];
  owners uuid[] := ARRAY[]::uuid[];
  owner_period uuid;
  n int;
  current_ws text;
  creator text;
  delegated uuid := gen_random_uuid();
  on_boundary uuid := gen_random_uuid();
  departed uuid := gen_random_uuid();
  replacement uuid := gen_random_uuid();
  old_share uuid := gen_random_uuid();
  fresh_share uuid := gen_random_uuid();
  pending_admin uuid := gen_random_uuid();
  pending_issuer uuid := gen_random_uuid();
  pending_target uuid := gen_random_uuid();
  fresh_pending uuid := gen_random_uuid();
  fresh_invite uuid := gen_random_uuid();
  new_msg text := 'tlm_'||gen_random_uuid();
  deadline timestamptz;
  renewal timestamptz;
  before_epoch bigint;
  frozen uuid;
BEGIN
  IF current_setting('probe.disposable')<>'YES' OR current_user='rakazo_app'
     OR current_setting('session_replication_role')<>'origin' OR ws=other_ws
     OR lead_uid=reader_uid OR operator_uid IN (lead_uid,reader_uid) THEN
    RAISE EXCEPTION 'A02-5 expiry requires an isolated owner connection and distinct fixtures';
  END IF;
  SELECT w.source INTO STRICT source_id FROM torchling_governance.workspace_requests w
    JOIN torchling_governance.project_sources ps ON ps.project_id=w.source
    WHERE w.org=company AND w.kind='project' AND w.state='approved' AND w.result_id=ws
      AND ps.enabled AND ps.state='active' AND ps.version=ps.highest_seen
      AND ps.valid_until>clock_timestamp()+interval '1 minute'
      AND torchling_governance.workspace_lead(company,lead_uid,w.source)
    FOR UPDATE OF ps;
  IF NOT EXISTS (SELECT FROM torchling_governance.workspace_requests w WHERE w.org=company
       AND w.kind='project' AND w.state='approved' AND w.result_id=other_ws AND w.source<>source_id) THEN
    RAISE EXCEPTION 'Expected an unrelated control project';
  END IF;
  SELECT p.member_key INTO STRICT lead_key FROM torchling_governance.group_people(company,ws,lead_uid) p;
  SELECT p.member_key INTO STRICT reader_key FROM torchling_governance.group_people(company,ws,reader_uid) p;
  SELECT p.member_key INTO STRICT operator_key FROM torchling_governance.group_people(company,ws,operator_uid) p;
  FOR n IN 1..4 LOOP
    current_ws := CASE WHEN n=4 THEN other_ws ELSE ws END;
    creator := CASE WHEN n IN (1,4) THEN lead_uid ELSE reader_uid END;
    PERFORM set_config('app.space_id',current_ws,true);
    PERFORM set_config('app.user_id',creator,true);
    gids[n] := 'tlg_'||gen_random_uuid();
    tids[n] := 'tlt_'||gen_random_uuid();
    mids[n] := 'tlm_'||gen_random_uuid();
    INSERT INTO torchling_governance.group_conversations(org,space_id,group_id,thread_id,name,creator_id,request_id,next_seq)
      VALUES(company,current_ws,gids[n],tids[n],'Expiry fixture',creator,gen_random_uuid(),1);
    SELECT p.participant_id INTO STRICT owner_period FROM torchling_governance.group_participants p
      WHERE p.group_id=gids[n] AND p.role='owner' AND p.subject_id=creator;
    owners[n] := owner_period;
    INSERT INTO torchling_governance.group_messages
      (org,space_id,group_id,message_id,seq,author_period,author_id,request_id,digest,body)
      VALUES(company,current_ws,gids[n],mids[n],0,owners[n],creator,gen_random_uuid(),'fixture',E'\\old');
  END LOOP;
  PERFORM set_config('app.space_id',ws,true);
  PERFORM set_config('app.user_id',lead_uid,true);
  INSERT INTO torchling_governance.group_participants
    (org,space_id,group_id,kind,participant_id,subject_id,member_key,display_name,role,visible_from)
    VALUES(company,ws,gids[1],'human',delegated,reader_uid,reader_key,'Admin','admin',0);
  INSERT INTO torchling_governance.group_participants
    (org,space_id,group_id,kind,participant_id,subject_id,member_key,display_name,visible_from,left_at,last_visible_seq,end_kind,end_actor_id)
    VALUES(company,ws,gids[3],'human',departed,lead_uid,lead_key,'Former',0,clock_timestamp(),0,'leave',lead_uid);
  INSERT INTO torchling_governance.group_bot_shares(org,space_id,group_id,owner_id,owner_key,bot_id,share_id)
    VALUES(company,ws,gids[1],lead_uid,lead_key,'fixture-private',old_share);
  INSERT INTO torchling_governance.group_participants
    (org,space_id,group_id,kind,subject_id,display_name,bot_kind,share_id,visible_from)
    VALUES(company,ws,gids[1],'bot','fixture-private','Private','private',old_share,0);
  INSERT INTO torchling_governance.group_invites
    (org,space_id,group_id,invite_id,inviter_period,inviter_id,inviter_name,kind,target_id,target_key,target_name,state)
    VALUES(company,ws,gids[1],pending_admin,delegated,reader_uid,'Admin','human',operator_uid,operator_key,'Operator','pending'),
          (company,ws,gids[3],pending_target,owners[3],reader_uid,'Reader','human',lead_uid,lead_key,'Lead','pending');
  IF NOT torchling_governance.group_share_valid(gids[1],old_share)
     OR NOT EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tids[1],mids[1]) s WHERE s.active)
     OR NOT EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tids[3],mids[3]) s WHERE NOT s.active) THEN
    RAISE EXCEPTION 'Expiry fixtures have no initial authority';
  END IF;

  -- A future cutoff is installed while the source is still valid. The exact
  -- boundary is also the stored joined_at of one synthetic period.
  deadline := clock_timestamp()+interval '2 seconds';
  UPDATE torchling_governance.project_sources SET valid_until=deadline WHERE project_id=source_id;
  INSERT INTO torchling_governance.group_participants
    (org,space_id,group_id,kind,participant_id,subject_id,member_key,display_name,role,joined_at,visible_from)
    VALUES(company,ws,gids[2],'human',on_boundary,lead_uid,lead_key,'Boundary','admin',deadline,0);
  INSERT INTO torchling_governance.group_invites
    (org,space_id,group_id,invite_id,inviter_period,inviter_id,inviter_name,kind,target_id,target_key,target_name,state,created_at)
    VALUES(company,ws,gids[2],pending_issuer,on_boundary,lead_uid,'Lead','human',operator_uid,operator_key,'Operator','pending',deadline);
  IF clock_timestamp()>=deadline OR NOT torchling_governance.project_group_period_valid(company,ws,lead_uid,deadline) THEN
    RAISE EXCEPTION 'Fixture did not start before the boundary';
  END IF;
  PERFORM pg_sleep_until(deadline+interval '5 milliseconds');
  -- No further source write, no call to the cleanup function. Prove the stored
  -- rows are still open before checking the live predicates and both reads.
  IF NOT EXISTS (SELECT FROM torchling_governance.group_participants p WHERE p.participant_id=owners[1]
       AND p.left_at IS NULL AND p.revoked_at IS NULL)
     OR NOT EXISTS (SELECT FROM torchling_governance.group_conversations c WHERE c.group_id=gids[1] AND c.freeze_id IS NULL)
     OR torchling_governance.project_group_period_valid(company,ws,lead_uid,deadline)
     OR NOT torchling_governance.project_group_period_valid(company,ws,lead_uid,deadline+interval '1 microsecond')
     OR torchling_governance.group_management_open(company,ws,gids[1])
     OR torchling_governance.group_share_valid(gids[1],old_share)
     OR NOT torchling_governance.group_management_open(company,ws,gids[2])
     OR EXISTS (SELECT FROM torchling_governance.group_invites i WHERE i.invite_id IN (pending_target,pending_issuer)
       AND torchling_governance.group_invite_valid(i.group_id,i.inviter_period,i.target_id,i.created_at))
     OR EXISTS (SELECT FROM torchling_governance.group_invites i WHERE i.invite_id=pending_admin
       AND torchling_governance.group_management_open(i.org,i.space_id,i.group_id)) THEN
    RAISE EXCEPTION 'Passive expiration or equal cutoff failed';
  END IF;
  FOR n IN 1..3 LOOP
    IF EXISTS (SELECT FROM torchling_governance.group_readable_messages m WHERE m.message_id=mids[n])
       OR EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tids[n],mids[n])) THEN
      RAISE EXCEPTION 'Expired subject read history or work source in fixture %',n;
    END IF;
  END LOOP;
  IF torchling_governance.group_set_admin(company,ws,gids[1],delegated,false)
     OR torchling_governance.group_revoke_member(company,ws,gids[1],delegated)
     OR EXISTS (SELECT FROM torchling_governance.group_bots(company,ws,gids[1])) THEN
    RAISE EXCEPTION 'Expired owner retained management or directory access';
  END IF;
  BEGIN
    INSERT INTO torchling_governance.group_messages
      (org,space_id,group_id,message_id,seq,author_period,author_id,request_id,digest,body)
      VALUES(company,ws,gids[1],'tlm_'||gen_random_uuid(),1,owners[1],lead_uid,gen_random_uuid(),'fixture',E'\\denied');
    RAISE EXCEPTION 'Expired owner posted a message';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE torchling_governance.group_invites SET state='accepted',decided_at=clock_timestamp(),decided_by=lead_uid
      WHERE invite_id=pending_target;
    RAISE EXCEPTION 'Expired recipient reused an old invitation';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO torchling_governance.group_invites
      (org,space_id,group_id,inviter_period,inviter_id,inviter_name,kind,target_id,target_key,target_name,state)
      VALUES(company,ws,gids[2],on_boundary,lead_uid,'Lead','human',operator_uid,operator_key,'Other','pending');
    RAISE EXCEPTION 'New issue time replaced an expired inviter period';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO torchling_governance.group_bot_shares(org,space_id,group_id,owner_id,owner_key,bot_id)
      VALUES(company,ws,gids[2],lead_uid,lead_key,'must-not-share');
    RAISE EXCEPTION 'New share time replaced an expired owner period';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('app.user_id',reader_uid,true);
  IF NOT EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tids[1],mids[1]) s WHERE s.active)
     OR NOT EXISTS (SELECT FROM torchling_governance.group_readable_messages m WHERE m.message_id=mids[1])
     OR NOT torchling_governance.group_management_open(company,ws,gids[3]) THEN
    RAISE EXCEPTION 'Normal member or unrelated group lost access';
  END IF;

  -- Approved admission after expiry in a group with a previously ended period.
  UPDATE torchling_governance.group_invites SET state='withdrawn',decided_at=clock_timestamp(),decided_by=reader_uid
    WHERE invite_id=pending_target;
  INSERT INTO torchling_governance.group_invites
    (org,space_id,group_id,invite_id,inviter_period,inviter_id,inviter_name,kind,target_id,target_key,target_name,state)
    VALUES(company,ws,gids[3],fresh_invite,owners[3],reader_uid,'Reader','human',lead_uid,lead_key,'Lead','pending');
  PERFORM set_config('app.user_id',lead_uid,true);
  UPDATE torchling_governance.group_invites SET state='accepted',decided_at=clock_timestamp(),decided_by=lead_uid
    WHERE invite_id=fresh_invite;
  INSERT INTO torchling_governance.group_participants
    (org,space_id,group_id,kind,participant_id,subject_id,member_key,display_name,invite_id,visible_from)
    VALUES(company,ws,gids[3],'human',replacement,lead_uid,lead_key,'Replacement',fresh_invite,1);
  INSERT INTO torchling_governance.group_bot_shares(org,space_id,group_id,owner_id,owner_key,bot_id,share_id)
    VALUES(company,ws,gids[3],lead_uid,lead_key,'fixture-fresh',fresh_share);
  INSERT INTO torchling_governance.group_participants
    (org,space_id,group_id,kind,subject_id,display_name,bot_kind,share_id,visible_from)
    VALUES(company,ws,gids[3],'bot','fixture-fresh','Fresh','private',fresh_share,1);
  PERFORM set_config('app.user_id',reader_uid,true);
  IF NOT torchling_governance.group_set_admin(company,ws,gids[3],replacement,true) THEN
    RAISE EXCEPTION 'New period could not receive an independent role';
  END IF;
  PERFORM set_config('app.user_id',lead_uid,true);
  INSERT INTO torchling_governance.group_invites
    (org,space_id,group_id,invite_id,inviter_period,inviter_id,inviter_name,kind,target_id,target_key,target_name,state)
    VALUES(company,ws,gids[3],fresh_pending,replacement,lead_uid,'Lead','human',operator_uid,operator_key,'Operator','pending');
  UPDATE torchling_governance.group_conversations SET next_seq=2 WHERE group_id=gids[3];
  INSERT INTO torchling_governance.group_messages
    (org,space_id,group_id,message_id,seq,author_period,author_id,request_id,digest,body)
    VALUES(company,ws,gids[3],new_msg,1,replacement,lead_uid,gen_random_uuid(),'fixture',E'\\new');
  BEGIN
    PERFORM torchling_governance.expire_group_access(company,ws,lead_uid,NULL);
    RAISE EXCEPTION 'NULL expiry accepted';
  EXCEPTION WHEN SQLSTATE '22004' THEN NULL;
  END;
  BEGIN
    PERFORM torchling_governance.expire_group_access(company,ws,lead_uid,clock_timestamp()+interval '1 day');
    RAISE EXCEPTION 'Future expiry accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  PERFORM torchling_governance.expire_group_access(company||'-foreign',ws,lead_uid,deadline);
  IF EXISTS (SELECT FROM torchling_governance.group_participants p WHERE p.participant_id=on_boundary AND p.revoked_at IS NOT NULL)
     OR EXISTS (SELECT FROM torchling_governance.group_work_source(company||'-foreign',ws,tids[3],new_msg)) THEN
    RAISE EXCEPTION 'Cross-tenant expiry or source disclosure';
  END IF;

  -- The bridge must retire the OLD deadline and keep the newer period.
  UPDATE torchling_governance.project_sources SET valid_until=clock_timestamp()+interval '1 day' WHERE project_id=source_id;
  SELECT c.freeze_id INTO STRICT frozen FROM torchling_governance.group_conversations c WHERE c.group_id=gids[1];
  IF frozen IS NULL OR EXISTS (SELECT FROM torchling_governance.group_participants p
       WHERE p.participant_id IN (owners[1],on_boundary,departed) AND p.revoked_at IS NULL)
     OR EXISTS (SELECT FROM torchling_governance.group_participants p WHERE p.share_id=old_share AND p.left_at IS NULL)
     OR EXISTS (SELECT FROM torchling_governance.group_invites i WHERE i.invite_id IN (pending_admin,pending_issuer) AND i.state='pending')
     OR NOT EXISTS (SELECT FROM torchling_governance.group_invites i WHERE i.invite_id=fresh_pending AND i.state='pending')
     OR NOT EXISTS (SELECT FROM torchling_governance.group_participants p WHERE p.share_id=fresh_share AND p.left_at IS NULL)
     OR NOT torchling_governance.group_share_valid(gids[3],fresh_share)
     OR NOT EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tids[3],new_msg) s WHERE s.active)
     OR EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tids[3],mids[3])) THEN
    RAISE EXCEPTION 'Delayed expiry restored history or damaged a new admission';
  END IF;
  SELECT c.visibility_epoch INTO STRICT before_epoch FROM torchling_governance.group_conversations c WHERE c.group_id=gids[3];
  PERFORM torchling_governance.expire_group_access(company,ws,lead_uid,deadline);
  IF NOT EXISTS (SELECT FROM torchling_governance.group_conversations c WHERE c.group_id=gids[3] AND c.visibility_epoch=before_epoch)
     OR NOT EXISTS (SELECT FROM torchling_governance.group_conversations c WHERE c.group_id=gids[1] AND c.freeze_id=frozen)
     OR NOT EXISTS (SELECT FROM torchling_governance.group_participants p WHERE p.participant_id=replacement
       AND p.joined_at>deadline AND p.left_at IS NULL AND p.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'Replayed expiry changed a later grant or a freeze token';
  END IF;

  -- Separate case: absolutely no request between clock expiry and renewal.
  renewal := clock_timestamp()+interval '1 second';
  UPDATE torchling_governance.project_sources SET valid_until=renewal WHERE project_id=source_id;
  IF NOT EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tids[3],new_msg) s WHERE s.active)
     OR clock_timestamp()>=renewal THEN RAISE EXCEPTION 'Direct renewal scenario not prepared'; END IF;
  PERFORM pg_sleep_until(renewal+interval '5 milliseconds');
  UPDATE torchling_governance.project_sources SET valid_until=clock_timestamp()+interval '1 day' WHERE project_id=source_id;
  IF EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tids[3],new_msg))
     OR EXISTS (SELECT FROM torchling_governance.group_readable_messages m WHERE m.message_id=new_msg)
     OR NOT EXISTS (SELECT FROM torchling_governance.group_participants p WHERE p.participant_id=replacement AND p.revoked_at IS NOT NULL)
     OR NOT EXISTS (SELECT FROM torchling_governance.group_invites i WHERE i.invite_id=fresh_pending AND i.state='withdrawn')
     OR EXISTS (SELECT FROM torchling_governance.group_participants p WHERE p.share_id=fresh_share AND p.left_at IS NULL)
     OR torchling_governance.group_share_valid(gids[3],fresh_share) THEN
    RAISE EXCEPTION 'Renewal without an intervening request revived expired access';
  END IF;
  PERFORM set_config('app.space_id',other_ws,true);
  IF NOT EXISTS (SELECT FROM torchling_governance.group_work_source(company,other_ws,tids[4],mids[4]) s WHERE s.active)
     OR NOT torchling_governance.group_management_open(company,other_ws,gids[4]) THEN
    RAISE EXCEPTION 'Expiry affected unrelated project';
  END IF;
  RAISE NOTICE 'A02-5 passive expiry, inclusive cutoff, new period and no-request renewal passed inside rollback';
END;
$expiry$;
ROLLBACK;
