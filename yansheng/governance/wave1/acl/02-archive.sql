BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
DO $target$
BEGIN
 IF current_setting('wave1.target_db',true) IS DISTINCT FROM current_database()::text
 OR current_database() !~ '^torchling_[a-z0-9_]*[a-f0-9]{10,}$'
 OR current_user <> 'tlowner' OR session_user <> current_user
 OR current_setting('server_version_num')::int / 10000 <> 15 OR pg_is_in_recovery()
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR inet_server_port() <> 55434
 OR (SELECT system_identifier FROM pg_control_system()) <> 7718798608938556652
 OR NOT EXISTS (SELECT FROM pg_database d JOIN pg_namespace n ON n.nspowner=d.datdba
    WHERE d.datname=current_database() AND d.datdba='tlowner'::regrole AND d.oid<>16384
    AND d.datcollate='C' AND d.datctype='C' AND d.encoding=6 AND n.nspname='torchling_governance')
 OR (SELECT count(*)<>1 OR bool_and(id='tl3-local') IS NOT TRUE FROM public.organization)
 OR (SELECT count(*)<13 OR bool_and(email LIKE '%@example.invalid') IS NOT TRUE FROM public."user")
 THEN RAISE EXCEPTION 'expected verified local Wave 1 clone'; END IF;
END
$target$;

-- The worker polls pending by seq. No queue deletion or task cancellation.
DO $isolate$
DECLARE
  mode text := coalesce(current_setting('wave1.mode',true),'preview');
  expected CONSTANT bigint[] := ARRAY[1,2,3,4,7,8,9,10,11,12,13,14];
  proof CONSTANT text := '836764574a52942c1bd3e9f3c964af3d3556945ab4be3a121a57a665d11ae806';
  ledger regclass := to_regclass('torchling_governance.wave1_scripted_archive');
  archived boolean := false;
  actual record;
  n integer;
BEGIN
  IF mode NOT IN ('preview','apply','restore') THEN RAISE EXCEPTION 'invalid archive mode'; END IF;
  IF to_regclass('torchling_governance.wave1_cutover') IS NOT NULL THEN
    RAISE EXCEPTION 'cutover ledger exists; use a fresh clone';
  END IF;
  -- Serialize claims, identity changes and queue inserts through commit. Preview has no DDL or DML.
  IF mode <> 'preview' THEN
    LOCK TABLE torchling_governance.bot_dm_turn, torchling_governance.bot_dm,
      torchling_governance.engineering_requests, torchling_governance.router_plans,
      torchling_governance.task_delegations, graphile_worker._private_jobs,
      graphile_worker._private_tasks, public.runs IN EXCLUSIVE MODE NOWAIT;
    LOCK TABLE public."user", public.bots, public.member, public.spaces, torchling_governance.public_bot_catalog IN SHARE MODE NOWAIT;
  END IF;
  IF ledger IS NOT NULL THEN
    IF NOT EXISTS (SELECT FROM pg_class WHERE oid=ledger AND relowner=current_user::regrole AND relkind='r'
        AND NOT relrowsecurity AND NOT relhassubclass AND NOT relhasrules AND NOT relhastriggers)
       OR has_any_column_privilege('rakazo_app',ledger,'SELECT,UPDATE,INSERT,REFERENCES')
       OR has_table_privilege('rakazo_app',ledger,'DELETE,TRUNCATE,TRIGGER')
    THEN RAISE EXCEPTION 'unsafe archive ledger'; END IF;
    SELECT count(*),bool_and(batch=proof AND seqs=expected AND old_state='pending' AND new_state='failed')
      INTO n,archived FROM torchling_governance.wave1_scripted_archive;
    IF n>1 OR (n=1 AND archived IS NOT TRUE) THEN RAISE EXCEPTION 'unexpected archive proof'; END IF;
    archived := n=1;
  END IF;
  SELECT count(*) AS total,count(DISTINCT t.conversation) AS conversations,
    count(DISTINCT d.member_id) AS members,count(DISTINCT d.bot) AS bots,count(DISTINCT t.nonce) AS nonces,
    bool_and(t.answer IS NULL AND t.model_connection IS NULL AND t.state=CASE WHEN archived THEN 'failed' ELSE 'pending' END) AS eligible,
    encode(sha256(convert_to(jsonb_agg(jsonb_build_array(d.org,d.id,d.bot,d.member_id,c.space,t.seq,t.conversation,t.nonce,t.prompt,t.answer,t.model_connection,extract(epoch from t.created_at)) order by t.seq)::text,'UTF8')),'hex') AS fingerprint
  INTO actual
  FROM torchling_governance.bot_dm_turn t
  JOIN torchling_governance.bot_dm d ON d.id=t.conversation AND d.org='tl3-local'
  JOIN torchling_governance.public_bot_catalog c ON c.bot=d.bot AND c.org=d.org AND c.catalog='local-shared'
  JOIN public.spaces s ON s.id=c.space AND s."organizationId"=d.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
  JOIN public.bots b ON b.id=d.bot AND b."spaceId"=c.space AND b."archivedAt" IS NULL
  JOIN public."user" u ON u.id=d.member_id AND u.email ~ '^tester([0-9]|1[0-3])@example[.]invalid$' AND u."deactivatedAt" IS NULL
  JOIN public.member m ON m."userId"=u.id AND m."organizationId"=d.org AND m.role IN ('member','admin','owner')
  WHERE t.seq=ANY(expected);
  IF actual.total<>12 OR actual.conversations<>6 OR actual.members<>6 OR actual.bots<>1 OR actual.nonces<>12
    OR actual.eligible IS NOT TRUE OR actual.fingerprint IS DISTINCT FROM proof
    OR EXISTS (SELECT FROM torchling_governance.bot_dm_turn WHERE state='pending' AND NOT seq=ANY(expected))
  THEN RAISE EXCEPTION 'historical count, identity, scope, source or state mismatch'; END IF;
  IF EXISTS (SELECT FROM torchling_governance.engineering_requests WHERE turn_seq=ANY(expected))
    OR EXISTS (SELECT FROM torchling_governance.task_delegations WHERE engineering_turn=ANY(expected))
    OR EXISTS (
      SELECT FROM torchling_governance.bot_dm_turn t WHERE t.seq=ANY(expected) AND (
        EXISTS (SELECT FROM torchling_governance.router_plans p WHERE p.run_key=t.conversation::text||':'||t.seq
          OR (p.conversation=t.conversation::text AND p.message_ref=t.seq::text))
        OR EXISTS (SELECT FROM public.runs r WHERE r.id=t.conversation::text||':'||t.seq OR r."threadId"=t.conversation::text)
        OR EXISTS (SELECT FROM graphile_worker._private_jobs j JOIN graphile_worker._private_tasks k ON k.id=j.task_id
          WHERE concat_ws(' ',k.identifier,j.key,j.payload::text) ~* '(bot[-_ .]?dm|private[-_ .]?chat|turn[-_ .]?(seq|id)|dm[-_ .]?turn)'
             OR strpos(concat_ws(' ',j.key,j.payload::text),t.conversation::text)>0
             OR strpos(concat_ws(' ',j.key,j.payload::text),t.nonce::text)>0)))
  THEN RAISE EXCEPTION 'linked dispatch or queue replay risk'; END IF;

  IF mode='preview' OR (mode='apply')=archived THEN
    RAISE NOTICE 'mode=%, verified=12, archived=%, changed=0',mode,archived;
    RETURN;
  END IF;
  IF mode='apply' THEN
    IF ledger IS NULL THEN
      CREATE TABLE torchling_governance.wave1_scripted_archive (
        batch text PRIMARY KEY, seqs bigint[] NOT NULL, old_state text NOT NULL, new_state text NOT NULL,
        archived_at timestamptz NOT NULL DEFAULT clock_timestamp()
      );
      REVOKE ALL ON torchling_governance.wave1_scripted_archive FROM PUBLIC,rakazo_app;
    END IF;
    INSERT INTO torchling_governance.wave1_scripted_archive(batch,seqs,old_state,new_state)
      VALUES(proof,expected,'pending','failed');
  ELSE
    DELETE FROM torchling_governance.wave1_scripted_archive WHERE batch=proof AND seqs=expected;
    IF NOT FOUND THEN RAISE EXCEPTION 'missing archive proof'; END IF;
  END IF;
  UPDATE torchling_governance.bot_dm_turn SET state=CASE WHEN archived THEN 'pending' ELSE 'failed' END
    WHERE seq=ANY(expected) AND state=CASE WHEN archived THEN 'failed' ELSE 'pending' END;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>12 THEN RAISE EXCEPTION 'archive changed unexpected count'; END IF;
  RAISE NOTICE 'mode=%, verified=12, changed=12',mode;
END
$isolate$;
COMMIT;
