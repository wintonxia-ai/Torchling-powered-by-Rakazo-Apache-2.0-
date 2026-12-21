-- A02-5. Isolated psql session only. See groups-contract.md for the six
-- fixture variables. Both T47 test grants must already exist. Never grant here.
\set ON_ERROR_STOP on
\ir source.probe.sql
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';
SELECT set_config('app.rls_bypass','off',true),
       set_config('app.space_id',:'space',true),
       set_config('app.user_id',:'owner',true),
       set_config('probe.org',:'org',true),
       set_config('probe.reader',:'reader',true),
       set_config('probe.source_reader',:'source_reader',true),
       set_config('probe.other_space',:'other_space',true);

DO $exercise$
DECLARE
  company text := current_setting('probe.org');
  ws text := current_setting('app.space_id');
  control_ws text := current_setting('probe.other_space');
  admin_uid text := current_setting('app.user_id');
  space_reader text := current_setting('probe.reader');
  source_reader text := current_setting('probe.source_reader');
  project_source text;
  canonical text;
  route record;
  grant_row record;
  which integer;
  spaces text[] := ARRAY[ws,control_ws];
  gids text[];
  tids text[];
  mids text[];
  owner_key text;
  reader_key text;
  author_period uuid;
  msg_ok boolean;
  source_ok boolean;
  still_present boolean;
BEGIN
  IF current_user<>'rakazo_app' OR ws=control_ws OR space_reader=source_reader
     OR admin_uid IN (space_reader,source_reader)
     OR NOT EXISTS (SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId"
       WHERE m."organizationId"=company AND m."userId"=admin_uid
         AND m.role IN ('owner','admin') AND u."deactivatedAt" IS NULL) THEN
    RAISE EXCEPTION 'A02-5 requires two distinct fixture projects, an enterprise admin and two other fixture readers';
  END IF;

  -- Resolve independently of the trigger. A proposal or an id collision would
  -- make this a misleading success even if only result_id were implemented.
  SELECT w.source INTO STRICT project_source
    FROM torchling_governance.workspace_requests w
    JOIN torchling_governance.project_sources ps ON ps.project_id=w.source
    JOIN public.spaces s ON s.id=w.result_id AND s."organizationId"=w.org
    WHERE w.org=company AND w.kind='project' AND w.state='approved'
      AND w.result_id=ws AND w.source<>w.result_id AND coalesce(w.snapshot->>'origin','')<>'proposal';
  IF EXISTS (SELECT FROM torchling_governance.workspace_requests w
             WHERE w.org=company AND w.kind='project' AND w.state='approved'
               AND (w.result_id=project_source OR w.source=ws))
     OR NOT EXISTS (SELECT FROM torchling_governance.workspace_requests w
             WHERE w.org=company AND w.kind='project' AND w.state='approved'
               AND w.result_id=control_ws AND w.source<>project_source) THEN
    RAISE EXCEPTION 'A02-5 ambiguous project ids or missing independent approved control project';
  END IF;

  FOR route IN SELECT * FROM (VALUES
      (1,'space',ws,space_reader),
      (2,'source',project_source,source_reader)
    ) AS cases(n,kind,project_id,reader_id) ORDER BY n
  LOOP
    PERFORM set_config('app.space_id',ws,true);
    PERFORM set_config('app.user_id',admin_uid,true);
    -- Both public identifiers must resolve before the canonical T47 lookup.
    -- No raw source-id grant may survive the bridge migration.
    canonical := torchling_governance.resolve_admin_space(company,route.project_id,admin_uid);
    IF canonical IS DISTINCT FROM ws
       OR torchling_governance.lock_project_admin_project(company,canonical,admin_uid) IS NOT TRUE THEN
      RAISE EXCEPTION 'A02-5 % route did not resolve to the approved fixture space',route.kind;
    END IF;
    SELECT a.id,a.revision INTO STRICT grant_row
      FROM torchling_governance.project_admin_grant a
      WHERE a.org_id=company AND a.project_id=canonical AND a.user_id=route.reader_id
        AND a.revoked_at IS NULL FOR UPDATE;
    IF EXISTS (SELECT FROM torchling_governance.project_admin_grant a
         WHERE a.org_id=company AND a.project_id IN (ws,project_source) AND a.user_id=route.reader_id
           AND a.id<>grant_row.id AND a.revoked_at IS NULL) THEN
      RAISE EXCEPTION 'A02-5 % fixture has another grant for the same business project',route.kind;
    END IF;

    gids := ARRAY['tlg_'||gen_random_uuid(),'tlg_'||gen_random_uuid()];
    tids := ARRAY['tlt_'||gen_random_uuid(),'tlt_'||gen_random_uuid()];
    mids := ARRAY['tlm_'||gen_random_uuid(),'tlm_'||gen_random_uuid()];
    FOR which IN 1..2 LOOP
      PERFORM set_config('app.space_id',spaces[which],true);
      PERFORM set_config('app.user_id',admin_uid,true);
      SELECT p.member_key INTO STRICT owner_key FROM torchling_governance.group_people(company,spaces[which],admin_uid) p;
      SELECT p.member_key INTO STRICT reader_key FROM torchling_governance.group_people(company,spaces[which],route.reader_id) p;
      INSERT INTO torchling_governance.group_conversations
        (org,space_id,group_id,thread_id,name,creator_id,request_id,next_seq)
        VALUES (company,spaces[which],gids[which],tids[which],'A02-5 fixture',admin_uid,gen_random_uuid(),1);
      SELECT p.participant_id INTO STRICT author_period FROM torchling_governance.group_participants p
        WHERE p.group_id=gids[which] AND p.role='owner' AND p.subject_id=admin_uid AND p.member_key=owner_key;
      INSERT INTO torchling_governance.group_participants
        (org,space_id,group_id,kind,subject_id,member_key,display_name,visible_from)
        VALUES (company,spaces[which],gids[which],'human',route.reader_id,reader_key,'Fixture reader',0);
      INSERT INTO torchling_governance.group_messages
        (org,space_id,group_id,message_id,seq,author_period,author_id,request_id,digest,body)
        VALUES (company,spaces[which],gids[which],mids[which],0,author_period,admin_uid,gen_random_uuid(),'probe',E'\\probe');

      PERFORM set_config('app.user_id',route.reader_id,true);
      IF NOT EXISTS (SELECT FROM torchling_governance.group_readable_messages m
             WHERE m.group_id=gids[which] AND m.message_id=mids[which] AND m.body=E'\\probe')
        OR NOT EXISTS (SELECT FROM torchling_governance.group_work_source(company,spaces[which],tids[which],mids[which]) src
             WHERE src.group_id=gids[which] AND src.active) THEN
        RAISE EXCEPTION 'A02-5 % route must start with both reads allowed in project %',route.kind,which;
      END IF;
    END LOOP;

    -- Exercise the same transition as grants.ts. Never call the group helper to
    -- simulate the result. The only path to closure here is the installed trigger.
    PERFORM set_config('app.space_id',ws,true);
    PERFORM set_config('app.user_id',admin_uid,true);
    UPDATE torchling_governance.project_admin_grant a
      SET revoked_by_user_id=admin_uid,revoked_at=clock_timestamp(),revision=a.revision+1,
          revoke_request_id=gen_random_uuid(),revoke_command_hash='A02-5-fixture'
      WHERE a.id=grant_row.id AND a.org_id=company AND a.project_id=canonical
        AND a.user_id=route.reader_id AND a.revision=grant_row.revision AND a.revoked_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'A02-5 % grant did not transition',route.kind; END IF;

    -- Check the independent project first so an over-broad revocation is visible.
    PERFORM set_config('app.user_id',route.reader_id,true);
    FOR which IN REVERSE 2..1 LOOP
      PERFORM set_config('app.space_id',spaces[which],true);
      SELECT EXISTS (SELECT FROM torchling_governance.group_readable_messages m
        WHERE m.group_id=gids[which] AND m.message_id=mids[which]) INTO msg_ok;
      SELECT EXISTS (SELECT FROM torchling_governance.group_work_source(company,spaces[which],tids[which],mids[which]) src
        WHERE which=1 OR (src.group_id=gids[which] AND src.active))
        INTO source_ok;
      SELECT EXISTS (SELECT FROM torchling_governance.group_participants p
        WHERE p.group_id=gids[which] AND p.kind='human' AND p.subject_id=route.reader_id
          AND p.left_at IS NULL AND p.revoked_at IS NULL) INTO still_present;
      IF which=2 AND (NOT msg_ok OR NOT source_ok OR NOT still_present) THEN
        RAISE EXCEPTION 'A02-5 % route damaged the unrelated project',route.kind;
      ELSIF which=1 AND (msg_ok OR source_ok OR still_present) THEN
        RAISE EXCEPTION 'A02-5 % route leaked after revocation (message %, source %, active %)',
          route.kind,msg_ok,source_ok,still_present;
      END IF;
    END LOOP;
    PERFORM set_config('app.user_id',admin_uid,true);
    IF NOT EXISTS (SELECT FROM torchling_governance.group_readable_messages m WHERE m.message_id=mids[1])
       OR NOT EXISTS (SELECT FROM torchling_governance.group_work_source(company,ws,tids[1],mids[1]) src WHERE src.active)
       OR NOT EXISTS (SELECT FROM torchling_governance.group_participants p
           WHERE p.group_id=gids[1] AND p.kind='human' AND p.subject_id=route.reader_id
             AND p.left_at IS NOT NULL AND p.revoked_at IS NOT NULL AND p.end_kind='leader_revoked') THEN
      RAISE EXCEPTION 'A02-5 % wrong participant closed or the original message was lost',route.kind;
    END IF;
    RAISE NOTICE 'A02-5 % route passed within rollback transaction',route.kind;
  END LOOP;
END;
$exercise$;
ROLLBACK;
