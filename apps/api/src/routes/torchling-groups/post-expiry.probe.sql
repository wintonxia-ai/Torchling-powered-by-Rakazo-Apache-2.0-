-- Supplemental A02-5 comparison. One transition per fresh psql session.
-- Disposable isolated fixtures only. No changes to either installed policy or
-- identity mappings. See groups-contract.md for params, including expectation.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
SET LOCAL app.rls_bypass='off';
SELECT set_config('probe.disposable',:'disposable',true),
       set_config('probe.action',:'transition',true),
       set_config('probe.expectation',:'expectation',true),
       set_config('probe.company',:'org',true),
       set_config('probe.ws',:'space',true),
       set_config('probe.control',:'other_space',true),
       set_config('probe.reader',:'reader',true),
       set_config('probe.lead',:'source_reader',true),
       set_config('probe.successor',:'successor',true),
       set_config('probe.tag',gen_random_uuid()::text,true),
       set_config('probe.other_tag',gen_random_uuid()::text,true),
       set_config('probe.old_mid','tlm_'||gen_random_uuid(),true);

DO $setup$
DECLARE
  company text := current_setting('probe.company');
  ws text := current_setting('probe.ws');
  other_ws text := current_setting('probe.control');
  creator text := current_setting('probe.reader');
  lead_uid text := current_setting('probe.lead');
  action_name text := current_setting('probe.action');
  tag text := current_setting('probe.tag');
  other_tag text := current_setting('probe.other_tag');
  src text;
  successor_id uuid;
  lead_key text;
  prior uuid := gen_random_uuid();
  cutoff timestamptz;
BEGIN
  IF current_setting('probe.disposable')<>'YES' OR current_user='rakazo_app' OR session_user<>current_user
    OR current_setting('session_replication_role')<>'origin' OR creator=lead_uid OR ws=other_ws
    OR action_name NOT IN ('renew','replace','disable','close','stale','delete')
    OR current_setting('probe.expectation') NOT IN ('observe','full','bounded')
    OR NOT EXISTS (SELECT FROM pg_class c WHERE c.oid='torchling_governance.group_conversations'::regclass
          AND c.relowner=current_user::regrole) THEN
    RAISE EXCEPTION 'Dedicated governance owner, distinct fixtures and explicit comparison parameters required';
  END IF;
  SELECT w.source INTO STRICT src FROM workspace_requests w
    JOIN project_sources ps ON ps.project_id=w.source
    WHERE w.org=company AND w.result_id=ws AND w.kind='project' AND w.state='approved'
      AND workspace_lead(company,lead_uid,w.source) AND ps.valid_until>clock_timestamp()+interval '1 minute'
    FOR UPDATE OF ps;
  IF NOT EXISTS (SELECT FROM workspace_requests w WHERE w.org=company AND w.result_id=other_ws
       AND w.kind='project' AND w.state='approved' AND w.source<>src)
     OR EXISTS (SELECT FROM workspace_requests w WHERE w.org=company AND w.source=src
       AND w.kind='project' AND w.state='approved' AND w.result_id<>ws) THEN
    RAISE EXCEPTION 'An unambiguous source and an unrelated approved control space are required';
  END IF;
  IF action_name='delete' AND (EXISTS (SELECT FROM source_owners x WHERE x.project_id=src)
       OR EXISTS (SELECT FROM project_events x WHERE x.project_id=src)) THEN
    RAISE EXCEPTION 'Delete fixture has dependent rows. Use a dedicated source without references';
  END IF;
  IF action_name='replace' THEN
    SELECT p.principal_id INTO STRICT successor_id FROM principals p
      JOIN rakazo_organization_binding b ON b.organization_id=p.organization_id
      WHERE b.platform_organization_id=company AND p.platform='rakazo' AND p.kind='human' AND p.status='active'
        AND p.platform_account_id=current_setting('probe.successor') AND p.platform_account_id<>lead_uid FOR SHARE OF p,b;
    PERFORM set_config('probe.next_owner',successor_id::text,true);
  END IF;
  PERFORM set_config('probe.src',src,true);
  PERFORM set_config('app.space_id',other_ws,true);
  PERFORM set_config('app.user_id',lead_uid,true);
  INSERT INTO group_conversations(org,space_id,group_id,thread_id,name,creator_id,request_id,next_seq)
    VALUES(company,other_ws,'tlg_'||other_tag,'tlt_'||other_tag,'Control',lead_uid,gen_random_uuid(),1);
  INSERT INTO group_messages(org,space_id,group_id,message_id,seq,author_period,author_id,request_id,digest,body)
    SELECT company,other_ws,p.group_id,'tlm_'||other_tag,0,p.participant_id,lead_uid,gen_random_uuid(),'fixture',E'\\control'
    FROM group_participants p WHERE p.group_id='tlg_'||other_tag AND p.role='owner';
  IF NOT EXISTS (SELECT FROM group_work_source(company,other_ws,'tlt_'||other_tag,'tlm_'||other_tag) s WHERE s.active)
    THEN RAISE EXCEPTION 'Control was not readable before the transition'; END IF;

  -- A different human owns the affected group. Losing the external lead
  -- therefore cannot mask the result by freezing an ownerless conversation.
  PERFORM set_config('app.space_id',ws,true);
  PERFORM set_config('app.user_id',creator,true);
  SELECT p.member_key INTO STRICT lead_key FROM group_people(company,ws,lead_uid) p;
  INSERT INTO group_conversations(org,space_id,group_id,thread_id,name,creator_id,request_id,next_seq)
    VALUES(company,ws,'tlg_'||tag,'tlt_'||tag,'Readmission',creator,gen_random_uuid(),1);
  INSERT INTO group_participants(org,space_id,group_id,participant_id,kind,subject_id,member_key,display_name,visible_from)
    VALUES(company,ws,'tlg_'||tag,prior,'human',lead_uid,lead_key,'Original',0);
  INSERT INTO group_messages(org,space_id,group_id,message_id,seq,author_period,author_id,request_id,digest,body)
    SELECT company,ws,p.group_id,current_setting('probe.old_mid'),0,p.participant_id,creator,gen_random_uuid(),'fixture',E'\\old'
    FROM group_participants p WHERE p.group_id='tlg_'||tag AND p.role='owner';
  PERFORM set_config('app.user_id',lead_uid,true);
  IF NOT EXISTS (SELECT FROM group_work_source(company,ws,'tlt_'||tag,current_setting('probe.old_mid')) s WHERE s.active)
    THEN RAISE EXCEPTION 'Original membership did not allow the old message'; END IF;

  UPDATE project_sources SET valid_until=clock_timestamp()+interval '1 second'
    WHERE project_id=src RETURNING valid_until INTO STRICT cutoff;
  PERFORM pg_sleep_until(cutoff+interval '5 milliseconds');
  IF NOT EXISTS (SELECT FROM group_participants p WHERE p.participant_id=prior AND p.revoked_at IS NULL AND p.left_at IS NULL)
     OR EXISTS (SELECT FROM group_readable_messages m WHERE m.message_id=current_setting('probe.old_mid')) THEN
    RAISE EXCEPTION 'Expected passive expiry before cleanup';
  END IF;
  PERFORM expire_group_access(company,ws,lead_uid,cutoff);
  IF NOT EXISTS (SELECT FROM group_participants p WHERE p.participant_id=prior AND p.left_at IS NOT NULL AND p.revoked_at IS NOT NULL)
    THEN RAISE EXCEPTION 'Bounded cleanup did not free the old live participant'; END IF;
  PERFORM set_config('probe.cutoff',cutoff::text,true);
END;
$setup$;

-- Exercise a fresh invitation and acceptance in the SAME group only after
-- cleanup. Use the actual application role and write the message as the peer.
SET LOCAL ROLE rakazo_app;
DO $rejoin$
DECLARE
  company text := current_setting('probe.company');
  ws text := current_setting('probe.ws');
  creator text := current_setting('probe.reader');
  lead_uid text := current_setting('probe.lead');
  tag text := current_setting('probe.tag');
  lead_key text;
  admission uuid := gen_random_uuid();
BEGIN
  PERFORM set_config('app.user_id',creator,true);
  SELECT p.member_key INTO STRICT lead_key FROM group_people(company,ws,lead_uid) p;
  PERFORM 1 FROM group_conversations c WHERE c.group_id='tlg_'||tag FOR UPDATE;
  INSERT INTO group_invites(org,space_id,group_id,invite_id,inviter_period,inviter_id,inviter_name,kind,target_id,target_key,target_name,state)
    SELECT company,ws,p.group_id,admission,p.participant_id,creator,'Peer','human',lead_uid,lead_key,'New','pending'
    FROM group_participants p WHERE p.group_id='tlg_'||tag AND p.role='owner' AND p.subject_id=creator AND p.left_at IS NULL;
  PERFORM set_config('app.user_id',lead_uid,true);
  UPDATE group_invites SET state='accepted',decided_by=lead_uid,decided_at=clock_timestamp()
    WHERE invite_id=admission AND target_id=lead_uid AND target_key=lead_key AND state='pending'
      AND created_at>current_setting('probe.cutoff')::timestamptz;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing fresh human authorization'; END IF;
  INSERT INTO group_participants(org,space_id,group_id,participant_id,kind,subject_id,member_key,display_name,invite_id,visible_from)
    SELECT company,ws,c.group_id,tag::uuid,'human',lead_uid,lead_key,'New',admission,c.next_seq
    FROM group_conversations c WHERE c.group_id='tlg_'||tag;
  PERFORM set_config('app.user_id',creator,true);
  UPDATE group_conversations SET next_seq=next_seq+1 WHERE group_id='tlg_'||tag;
  INSERT INTO group_messages(org,space_id,group_id,message_id,seq,author_period,author_id,request_id,digest,body)
    SELECT company,ws,p.group_id,'tlm_'||tag,1,p.participant_id,creator,gen_random_uuid(),'fixture',E'\\new'
    FROM group_participants p WHERE p.group_id='tlg_'||tag AND p.role='owner';
  PERFORM set_config('app.user_id',lead_uid,true);
  IF NOT EXISTS (SELECT FROM group_participants p WHERE p.participant_id=tag::uuid AND p.left_at IS NULL
        AND p.visible_from=1 AND p.joined_at>current_setting('probe.cutoff')::timestamptz)
    OR NOT EXISTS (SELECT FROM group_readable_messages m WHERE m.message_id='tlm_'||tag)
    OR NOT EXISTS (SELECT FROM group_work_source(company,ws,'tlt_'||tag,'tlm_'||tag) s WHERE s.active)
    OR EXISTS (SELECT FROM group_work_source(company,ws,'tlt_'||tag,current_setting('probe.old_mid'))) THEN
    RAISE EXCEPTION 'Expected only the newly authorized interval before the transition';
  END IF;
END;
$rejoin$;
RESET ROLE;

DO $transition$
DECLARE
  src text := current_setting('probe.src');
BEGIN
  CASE current_setting('probe.action')
    WHEN 'renew' THEN UPDATE project_sources SET valid_until=clock_timestamp()+interval '1 day',
      version=version+1,highest_seen=highest_seen+1 WHERE project_id=src;
    WHEN 'replace' THEN UPDATE project_sources SET owner_id=current_setting('probe.next_owner')::uuid WHERE project_id=src;
    WHEN 'disable' THEN UPDATE project_sources SET enabled=false WHERE project_id=src;
    WHEN 'close' THEN UPDATE project_sources SET state='closed' WHERE project_id=src;
    WHEN 'stale' THEN UPDATE project_sources SET highest_seen=highest_seen+1 WHERE project_id=src;
    WHEN 'delete' THEN DELETE FROM project_sources WHERE project_id=src;
    ELSE RAISE EXCEPTION 'Invalid comparison transition';
  END CASE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The chosen transition changed no source'; END IF;
END;
$transition$;

SET LOCAL ROLE rakazo_app;
DO $compare$
DECLARE
  company text := current_setting('probe.company');
  ws text := current_setting('probe.ws');
  other_ws text := current_setting('probe.control');
  tag text := current_setting('probe.tag');
  other_tag text := current_setting('probe.other_tag');
  action_name text := current_setting('probe.action');
  policy text := current_setting('probe.expectation');
  present boolean;
  closed boolean;
  readable boolean;
  source_count integer;
  active_count integer;
BEGIN
  PERFORM set_config('app.user_id',current_setting('probe.lead'),true);
  SELECT p.left_at IS NULL AND p.revoked_at IS NULL,p.left_at IS NOT NULL AND p.revoked_at IS NOT NULL
    INTO STRICT present,closed FROM group_participants p WHERE p.participant_id=tag::uuid AND p.group_id='tlg_'||tag
      AND p.subject_id=current_setting('probe.lead') AND p.kind='human' AND p.visible_from=1
      AND p.joined_at>current_setting('probe.cutoff')::timestamptz;
  SELECT EXISTS (SELECT FROM group_readable_messages m WHERE m.message_id='tlm_'||tag) INTO readable;
  SELECT count(*),count(*) FILTER (WHERE s.active AND s.group_id='tlg_'||tag)
    INTO source_count,active_count FROM group_work_source(company,ws,'tlt_'||tag,'tlm_'||tag) s;
  RAISE NOTICE 'transition=% expectation=% present=% closed=% message=% sourceRows=% activeRows=%',
    action_name,policy,present,closed,readable,source_count,active_count;
  IF EXISTS (SELECT FROM group_readable_messages m WHERE m.message_id=current_setting('probe.old_mid'))
     OR EXISTS (SELECT FROM group_work_source(company,ws,'tlt_'||tag,current_setting('probe.old_mid')))
     OR NOT ((present AND readable AND source_count=1 AND active_count=1)
          OR (closed AND NOT readable AND source_count=0)) THEN
    RAISE EXCEPTION 'Inconsistent membership, recovered old history or incorrect source visibility';
  END IF;
  PERFORM set_config('app.user_id',current_setting('probe.reader'),true);
  IF NOT group_management_open(company,ws,'tlg_'||tag)
    OR NOT EXISTS (SELECT FROM group_readable_messages m WHERE m.message_id='tlm_'||tag)
    OR NOT EXISTS (SELECT FROM group_work_source(company,ws,'tlt_'||tag,'tlm_'||tag) s WHERE s.active) THEN
    RAISE EXCEPTION 'Independent group owner lost access';
  END IF;
  PERFORM set_config('app.user_id',current_setting('probe.lead'),true);
  PERFORM set_config('app.space_id',other_ws,true);
  IF NOT group_management_open(company,other_ws,'tlg_'||other_tag)
    OR NOT EXISTS (SELECT FROM group_readable_messages m WHERE m.message_id='tlm_'||other_tag)
    OR NOT EXISTS (SELECT FROM group_work_source(company,other_ws,'tlt_'||other_tag,'tlm_'||other_tag) s WHERE s.active) THEN
    RAISE EXCEPTION 'Unrelated project changed';
  END IF;
  IF (action_name='renew' OR policy='bounded') AND NOT present THEN
    RAISE EXCEPTION 'Expected the newly approved interval to remain active';
  ELSIF action_name<>'renew' AND policy='full' AND NOT closed THEN
    RAISE EXCEPTION 'Full revocation must close the new interval and deny both reads';
  END IF;
END;
$compare$;
ROLLBACK;
