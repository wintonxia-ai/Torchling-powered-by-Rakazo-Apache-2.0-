\set ON_ERROR_STOP on
-- Only disposable cluster owners may run these synthetic, rollback-only probes.
BEGIN;
SET LOCAL search_path=pg_catalog,torchling_governance,public,pg_temp;
SET LOCAL lock_timeout='5s';
SELECT 1/((count(*)=5 AND bool_and(relrowsecurity AND relforcerowsecurity
 AND relowner='tl_stage_a_migrator'::regrole AND NOT has_any_column_privilege('rakazo_app',oid,'UPDATE')
 AND NOT has_any_column_privilege('rakazo_app',oid,'INSERT')))::int) AS owned
 FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relkind='r'
 AND relname IN ('a_doc_upload_sessions','a_doc_upload_chunks','a_doc_upload_events','a_doc_upload_receipts','a_doc_promotion_grants');
SELECT 1/(NOT has_table_privilege('rakazo_app','a_doc_upload_receipts','SELECT')
 AND NOT has_table_privilege('rakazo_doc_engine','a_doc_upload_receipts','DELETE'))::int;
SELECT 1/(NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='torchling_governance'
 AND tablename IN ('a_doc_upload_sessions','a_doc_upload_chunks','a_doc_upload_receipts','a_doc_upload_events','a_doc_promotion_grants')
 AND concat(qual,with_check) ~* ('(FROM|JOIN)\s+(torchling_governance\.)?'||tablename||'\M')))::int AS no_self_reference;
INSERT INTO public.organization(id,name,slug,"createdAt") VALUES('p2-org','test','p2-org',now());
INSERT INTO public."user"(id,name,email,"updatedAt") VALUES('p2-user','fixture','fixture-p2@example.invalid',now());
INSERT INTO public.member VALUES('p2-member','p2-org','p2-user','member',now());
INSERT INTO public.session(id,"expiresAt",token,"updatedAt","userId","activeOrganizationId")
 VALUES('p2-session',now()+interval '1 hour',gen_random_uuid()::text,now(),'p2-user','p2-org');
SET LOCAL ROLE rakazo_doc_engine;
SET LOCAL app.org_id='p2-org';
SET LOCAL app.user_id='p2-user';
SET LOCAL app.member_id='p2-member';
SET LOCAL app.session_id='p2-session';
SET LOCAL app.bot_id='';
SET LOCAL app.conversation_id='';
SET LOCAL app.rls_bypass='off';
SELECT pg_backend_pid() AS backend, gen_random_uuid() AS doc, gen_random_uuid() AS rev \gset
SELECT pg_advisory_xact_lock(hashtextextended('doc-member:p2-org:p2-member',0));
INSERT INTO a_doc_revocation_fences(org,scope_kind,scope_key,reason,actor_id)
 SELECT 'p2-org',kind,k,'init','p2-user' FROM (VALUES ('customer','c1'),('group','g1'),('user_all','p2-user')) s(kind,k);
INSERT INTO a_doc_upload_sessions(id,org,namespace,owner_kind,owner_object_id,uploader_user_id,uploader_member_id,
 file_name,expected_size_bytes,expected_sha256,chunk_size_bytes,total_chunks,idempotency_key,
 requires_customer_fence,customer_id,customer_fence_seq,target_scope_kind,target_scope_key,target_scope_fence_seq,expires_at)
 SELECT gen_random_uuid(),'p2-org','torchling-attachments','group_chat','g1','p2-user','p2-member','fixture.mp4',
 536870912,repeat('a',64),8388608,64,k,true,'c1',1,'group','g1',1,now()+interval '1 hour'
 FROM unnest(ARRAY['complete','incomplete','cancelled']) k;
SELECT id AS completed FROM a_doc_upload_sessions WHERE idempotency_key='complete' \gset
SELECT id AS abort FROM a_doc_upload_sessions WHERE idempotency_key='cancelled' \gset
INSERT INTO a_doc_upload_receipts(org,upload_session_snapshot_id) SELECT org,id FROM a_doc_upload_sessions;
INSERT INTO a_doc_upload_events(org,event_id,upload_session_snapshot_id,upload_id,actor_user_id,actor_member_snapshot_id,actor_member_id,event_type,detail_json)
 SELECT org,gen_random_uuid(),id,id,'p2-user','p2-member','p2-member','upload_initiated','{"fixture":1}' FROM a_doc_upload_sessions;
INSERT INTO a_doc_upload_chunks(org,upload_id,total_chunks,chunk_index,chunk_size,chunk_sha256,temp_storage_key)
 SELECT org,id,total_chunks,0,chunk_size_bytes,repeat('a',64),'temporary' FROM a_doc_upload_sessions;
DO $$
BEGIN
 BEGIN
  INSERT INTO a_doc_upload_sessions(id,org,namespace,owner_kind,owner_object_id,uploader_user_id,uploader_member_id,
   file_name,expected_size_bytes,expected_sha256,chunk_size_bytes,total_chunks,idempotency_key,expires_at)
  VALUES(gen_random_uuid(),'p2-org','torchling-attachments','direct_dialogue','peer','p2-user','p2-member',
   'fixture.mp4',536870913,repeat('a',64),8388608,65,'oversized',now()+interval '1 hour');
  RAISE EXCEPTION 'oversize accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  INSERT INTO a_doc_upload_sessions(id,org,namespace,owner_kind,owner_object_id,uploader_user_id,uploader_member_id,
   file_name,expected_size_bytes,expected_sha256,chunk_size_bytes,total_chunks,idempotency_key,expires_at,requires_customer_fence)
  VALUES(gen_random_uuid(),'p2-org','torchling-attachments','direct_dialogue','peer','p2-user','p2-member',
   'fixture.mp4',536870912,repeat('a',64),8388608,64,'unfenced',now()+interval '1 hour',true);
  RAISE EXCEPTION 'customer scope absent';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
END $$;
SET LOCAL ROLE rakazo_app;
SELECT 1/((count(*)=3)::int) FROM a_doc_upload_sessions;
SELECT 1/((count(*)=3)::int) FROM a_doc_upload_chunks;
SELECT 1/((count(*)=3)::int) FROM a_doc_upload_events;
SAVEPOINT fresh;
UPDATE a_doc_revocation_fences SET fence_seq=2 WHERE scope_kind='customer';
SELECT 1/(NOT EXISTS(SELECT FROM a_doc_upload_sessions) AND NOT EXISTS(SELECT FROM a_doc_upload_chunks)
 AND NOT EXISTS(SELECT FROM a_doc_upload_events))::int AS customer_revoked;
ROLLBACK TO fresh;
UPDATE a_doc_revocation_fences SET fence_seq=2 WHERE scope_kind='group';
SELECT 1/(NOT EXISTS(SELECT FROM a_doc_upload_sessions) AND NOT EXISTS(SELECT FROM a_doc_upload_chunks)
 AND NOT EXISTS(SELECT FROM a_doc_upload_events))::int AS group_revoked;
ROLLBACK TO fresh;
SET LOCAL ROLE rakazo_doc_engine;
UPDATE a_doc_upload_sessions SET status='aborted' WHERE id=:'abort';
UPDATE a_doc_upload_receipts SET terminal_state='aborted' WHERE upload_session_snapshot_id=:'abort';
INSERT INTO a_doc_upload_events(org,event_id,upload_session_snapshot_id,upload_id,actor_user_id,actor_member_snapshot_id,actor_member_id,event_type)
 VALUES('p2-org',gen_random_uuid(),:'abort',:'abort','p2-user','p2-member','p2-member','upload_aborted');
DELETE FROM a_doc_upload_chunks WHERE upload_id=:'abort';
SELECT 1/(NOT EXISTS(SELECT FROM a_doc_assets) AND EXISTS(SELECT FROM a_doc_upload_events
 WHERE event_type='upload_aborted' AND resulting_doc_id IS NULL))::int AS zero_asset_cancel;
INSERT INTO a_doc_assets(id,org,namespace,owner_kind,owner_object_id,source_kind,file_name,ext,detected_mime,size_bytes,sha256,current_etag,
 current_revision_id,created_by,created_member_snapshot_id,created_member_id,customer_id,customer_expires_at)
 VALUES(:'doc','p2-org','torchling-attachments','group_chat','g1','group_file','fixture.mp4','mp4','video/mp4',536870912,
 repeat('a',64),'revision-1',:'rev','p2-user','p2-member','p2-member','c1',now()+interval '1 hour');
INSERT INTO a_doc_revisions(id,org,doc_id,revision_no,etag,storage_backend,storage_key,content_sha256,size_bytes,actor_type,actor_id,actor_member_snapshot_id,actor_member_id)
 VALUES(:'rev','p2-org',:'doc',1,'revision-1','local_managed','fixture',repeat('a',64),536870912,'human','p2-user','p2-member','p2-member');
UPDATE a_doc_upload_sessions SET status='completed',result_doc_id=:'doc' WHERE id=:'completed';
UPDATE a_doc_upload_receipts SET terminal_state='completed',resulting_doc_id=:'doc' WHERE upload_session_snapshot_id=:'completed';
INSERT INTO a_doc_upload_events(org,event_id,upload_session_snapshot_id,upload_id,actor_user_id,actor_member_snapshot_id,actor_member_id,event_type,resulting_doc_id)
 VALUES('p2-org',gen_random_uuid(),:'completed',:'completed','p2-user','p2-member','p2-member','upload_completed',:'doc');
SET CONSTRAINTS ALL IMMEDIATE;
EXPLAIN (COSTS OFF) UPDATE a_doc_upload_events SET redacted_expired_event=true,detail_json='{"redacted":true}';
RESET ROLE;
DELETE FROM public.member WHERE id='p2-member';
SET LOCAL ROLE rakazo_doc_engine;
SELECT 1/(NOT EXISTS(SELECT FROM a_doc_upload_sessions) AND NOT EXISTS(SELECT FROM a_doc_upload_chunks)
 AND (SELECT count(*)=5 FROM a_doc_upload_events WHERE upload_id IS NULL))::int AS durable_history;
UPDATE a_doc_upload_receipts SET terminal_state='member_departed_incomplete' WHERE terminal_state='open';
UPDATE a_doc_upload_receipts SET terminal_state='expired';
SELECT 1/count(*) FROM a_doc_upload_receipts WHERE terminal_state='completed' AND resulting_doc_id=:'doc';
DO $$
BEGIN
 BEGIN
  UPDATE a_doc_upload_events SET redacted_expired_event=true,detail_json='{"redacted":true}' WHERE resulting_doc_id IS NOT NULL;
  RAISE EXCEPTION 'premature';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
UPDATE a_doc_upload_events SET redacted_expired_event=true,detail_json='{"redacted":true}' WHERE upload_session_snapshot_id<>:'completed';
SELECT 1/((count(*)=3)::int) AS incomplete_purged FROM a_doc_upload_events WHERE redacted_expired_event;
RESET ROLE;
UPDATE a_doc_assets SET customer_expires_at=clock_timestamp()-interval '1 second' WHERE id=:'doc';
SET LOCAL ROLE rakazo_doc_engine;
UPDATE a_doc_upload_events SET redacted_expired_event=true,detail_json='{"redacted":true}';
UPDATE a_doc_upload_events SET redacted_expired_event=true,detail_json='{"redacted":true}';
UPDATE a_doc_upload_events SET redacted_expired_event=false,detail_json='{}' WHERE redacted_expired_event;
SELECT 1/((pg_backend_pid()=:backend AND count(*)=5 AND bool_and(redacted_expired_event AND detail_json='{"redacted":true}'))::int)
 AS all_redacted_and_irreversible FROM a_doc_upload_events;
ROLLBACK;
\echo DOC-P2 owner checks passed
