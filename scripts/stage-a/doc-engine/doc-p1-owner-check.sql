\set ON_ERROR_STOP on
-- Run as the disposable cluster owner only. Every fixture is rolled back.
BEGIN;
SET LOCAL search_path=pg_catalog,torchling_governance,public,pg_temp;
SET LOCAL lock_timeout='5s';
SELECT 1/((count(*)=13 AND bool_and(relrowsecurity AND relforcerowsecurity
 AND relowner='tl_stage_a_migrator'::regrole))::int) AS thirteen_owned
 FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relkind='r' AND left(relname,6)='a_doc_';
SELECT 1/((count(*)=3 AND bool_and(NOT rolsuper AND NOT rolbypassrls AND NOT rolinherit
 AND rolcanlogin=(rolname<>'tl_stage_a_migrator') AND NOT rolcreaterole AND NOT rolcreatedb))::int)
 FROM pg_roles WHERE rolname IN ('tl_stage_a_migrator','rakazo_app','rakazo_doc_engine');
SELECT 1/(NOT EXISTS(SELECT FROM pg_roles a,pg_roles b WHERE a.oid<>b.oid
 AND a.rolname IN ('tl_stage_a_migrator','rakazo_app','rakazo_doc_engine')
 AND b.rolname IN ('tl_stage_a_migrator','rakazo_app','rakazo_doc_engine')
 AND pg_has_role(a.oid,b.oid,'MEMBER')))::int;
SELECT 1/(NOT has_any_column_privilege('rakazo_doc_engine','public.member','UPDATE')
 AND NOT has_any_column_privilege('rakazo_app','a_doc_assets','UPDATE')
 AND NOT has_any_column_privilege('rakazo_app','a_doc_revisions','INSERT')
 AND NOT has_any_column_privilege('rakazo_doc_engine','a_doc_audit_events','UPDATE')
 AND NOT has_table_privilege('rakazo_app','a_doc_revocation_fences','DELETE'))::int;
SELECT 1/(NOT EXISTS(SELECT FROM pg_class c WHERE c.relnamespace='torchling_governance'::regnamespace
 AND relname IN ('file_spaces','space_grants','file_officers','file_rights')
 AND (has_any_column_privilege('rakazo_doc_engine',c.oid,'SELECT') OR has_any_column_privilege('rakazo_app',c.oid,'SELECT'))))::int;
SELECT 1/((count(*)=48)::int) FROM pg_policies WHERE left(policyname,4)='doc_';
INSERT INTO public.organization(id,name,slug,"createdAt") VALUES('p1-check','p1','p1-check',now()),('p1-other','other','p1-other',now());
INSERT INTO public."user"(id,name,email,"updatedAt") VALUES('p1-u','test','p1@example.invalid',now());
INSERT INTO public.member VALUES('p1-m','p1-check','p1-u','member',now()),('p1-x','p1-other','p1-u','member',now());
INSERT INTO public.session(id,"expiresAt",token,"updatedAt","userId","activeOrganizationId")
 SELECT 'p1-s'||v,now()+interval '1 hour',gen_random_uuid()::text,now(),'p1-u',CASE WHEN v=3 THEN 'p1-other' ELSE 'p1-check' END FROM generate_series(1,3) v;
INSERT INTO public.spaces(id,"organizationId",name) VALUES('p1-sp','p1-check','test');
INSERT INTO public.space_members(id,"spaceId","organizationId","userId","createdAt") VALUES('p1-sm','p1-sp','p1-check','p1-u',now());
SET LOCAL ROLE rakazo_doc_engine;
SET LOCAL app.rls_bypass='off';
SET LOCAL app.org_id='p1-check';
SET LOCAL app.session_id='p1-s1';
SET LOCAL app.member_id='p1-m';
SET LOCAL app.user_id='p1-u';
SET LOCAL app.bot_id='';
SET LOCAL app.conversation_id='';
SELECT pg_backend_pid() AS backend \gset
SELECT pg_advisory_xact_lock(hashtextextended('doc-member:p1-check:p1-m',0));
SELECT 1/((count(*)=1 AND min(id)='p1-m')::int) FROM public.member;
SELECT 1/((count(*)=1 AND min(id)='p1-s1')::int) FROM public.session;
SELECT 1/count(*) FROM public."user" WHERE id='p1-u' AND "deactivatedAt" IS NULL;
SELECT pg_advisory_xact_lock(hashtextextended('doc-fence:p1-check:'||kind||':'||k,0))
 FROM (VALUES ('user_all','p1-u'),('role_subject','p1-u'),('space','p1-sp'),
 ('ref_target','work_order_input:'||repeat('a',160)),('ref_target','enterprise_standard_version:'||repeat('b',160))) AS t(kind,k)
 ORDER BY kind,k;
INSERT INTO a_doc_revocation_fences(org,scope_kind,scope_key,reason,actor_id)
 SELECT 'p1-check',kind,k,'init','p1-u'
 FROM (VALUES ('user_all','p1-u'),('role_subject','p1-u'),('space','p1-sp'),
 ('ref_target','work_order_input:'||repeat('a',160)),('ref_target','enterprise_standard_version:'||repeat('b',160))) AS t(kind,k);
SELECT 1/((min(length(scope_key))=177 AND max(length(scope_key))=188 AND count(*)=2)::int)
 FROM a_doc_revocation_fences WHERE scope_kind='ref_target' AND fence_seq=1;
INSERT INTO a_doc_ref_target_grants(id,org,member_id,subject_user_id,target_kind,target_id,target_space_id,target_scope_kind,target_scope_key)
 SELECT gen_random_uuid(),org,'p1-m','p1-u',split_part(scope_key,':',1),split_part(scope_key,':',2),'p1-sp',scope_kind,scope_key
 FROM a_doc_revocation_fences WHERE scope_kind='ref_target';
SELECT gen_random_uuid() AS doc,gen_random_uuid() AS rev,gen_random_uuid() AS nextrev \gset
SELECT pg_advisory_xact_lock(hashtextextended('doc:p1-check:'||:'doc',0));
INSERT INTO a_doc_assets(id,org,namespace,owner_kind,owner_object_id,source_kind,file_name,ext,detected_mime,size_bytes,sha256,current_etag,current_revision_id,created_by,created_member_snapshot_id,created_member_id)
 VALUES(:'doc','p1-check','torchling-attachments','private_disk','p1-u','native_upload','fixture.txt','txt','text/plain',1,repeat('a',64),'revision-1',:'rev','p1-u','p1-m','p1-m');
INSERT INTO a_doc_access_grants(id,org,doc_id,subject_user_id,member_id,source_layer,effective_perm,user_fence_seq,role_fence_seq,synced_by)
 VALUES(gen_random_uuid(),'p1-check',:'doc','p1-u','p1-m','private_owner','edit',1,1,'p1-u');
INSERT INTO a_doc_revisions(id,org,doc_id,revision_no,etag,storage_backend,storage_key,content_sha256,size_bytes,actor_type,actor_id,actor_member_snapshot_id,actor_member_id)
 VALUES(:'rev','p1-check',:'doc',1,'revision-1','local_managed','fixture1',repeat('a',64),1,'human','p1-u','p1-m','p1-m');
INSERT INTO a_doc_audit_events(event_id,org,doc_id,action,actor_type,actor_id) VALUES(gen_random_uuid(),'p1-check',:'doc','uploaded','human','p1-u');
SET CONSTRAINTS ALL IMMEDIATE;
SET LOCAL app.org_id='p1-other';
SELECT 1/((count(*)=0)::int) FROM a_doc_assets WHERE id=:'doc';
SELECT 1/((count(*)=0)::int) FROM public.session;
SET LOCAL app.org_id='p1-check';
SAVEPOINT before_save;
INSERT INTO a_doc_revisions(id,org,doc_id,revision_no,parent_revision_id,etag,storage_backend,storage_key,content_sha256,size_bytes,actor_type,actor_id,actor_member_snapshot_id,actor_member_id)
 VALUES(:'nextrev','p1-check',:'doc',2,:'rev','revision-2','local_managed','fixture2',repeat('b',64),1,'human','p1-u','p1-m','p1-m');
UPDATE a_doc_assets SET current_revision_id=:'nextrev',current_revision_no=2,current_etag='revision-2' WHERE id=:'doc';
SELECT 1/count(*) FROM a_doc_assets WHERE current_revision_id=:'nextrev';
\set ON_ERROR_STOP off
INSERT INTO a_doc_audit_events(event_id,org,doc_id,action,actor_type,actor_id) VALUES(gen_random_uuid(),'p1-check',:'doc','invalid_action','human','p1-u');
\set audit_failure :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK TO before_save;
SELECT 1/((:'audit_failure'='23514' AND pg_backend_pid()=:backend)::int) AS audit_rollback;
SELECT 1/count(*) FROM a_doc_assets WHERE id=:'doc' AND current_revision_id=:'rev' AND current_revision_no=1;
SELECT 1/((count(*)=1)::int) FROM a_doc_revisions WHERE doc_id=:'doc';
SET LOCAL ROLE rakazo_app;
SELECT 1/count(*) FROM a_doc_assets WHERE id=:'doc';
SELECT 1/((count(*)=2)::int) FROM a_doc_ref_target_grants;
UPDATE a_doc_revocation_fences SET fence_seq=fence_seq+1,fenced_at=clock_timestamp(),reason='revoke' WHERE scope_kind='ref_target';
SELECT 1/((count(*)=2)::int) FROM a_doc_revocation_fences WHERE scope_kind='ref_target' AND fence_seq=2;
SELECT 1/((count(*)=0)::int) AS target_denied FROM a_doc_ref_target_grants;
SELECT 1/count(*) FROM a_doc_assets WHERE id=:'doc';
UPDATE a_doc_revocation_fences SET fence_seq=fence_seq+1,fenced_at=clock_timestamp(),reason='pause_sync' WHERE scope_kind='user_all';
SELECT 1/((count(*)=0)::int) AS paused_sync_denied FROM a_doc_assets WHERE id=:'doc';
SELECT 1/((count(*)=0)::int) FROM a_doc_revisions WHERE doc_id=:'doc';
ROLLBACK;
\echo DOC-P1 owner, RLS, 177/188, atomic rollback and paused-sync checks passed
