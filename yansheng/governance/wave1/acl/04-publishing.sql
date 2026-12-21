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

SELECT torchling_governance.check_workspace_reader();

-- Request and publication only. No decision, credential, grant, withdrawal or
-- publisher reassignment. Keep the original caller's native tenant RLS.
CREATE OR REPLACE FUNCTION torchling_governance.pi_publish_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $guard$
DECLARE actor_uid text:=nullif(current_setting('app.user_id',true),'');
 sid text:=nullif(current_setting('app.space_id',true),'');
 company text; manager boolean;
BEGIN
 IF current_user<>'rakazo_app' THEN RETURN NEW; END IF;
 IF session_user='rakazo_app' AND current_setting('app.rls_bypass',true)='off' THEN
   SELECT s."organizationId",m.role IN ('owner','admin') INTO company,manager
   FROM public.spaces s JOIN public.member m ON m."organizationId"=s."organizationId"
   JOIN public."user" u ON u.id=m."userId"
   WHERE s.id=sid AND m."userId"=actor_uid AND m.role IN ('owner','admin','member')
    AND u."deactivatedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL FOR SHARE OF s,u,m;
 END IF;
 IF company IS NULL THEN RAISE EXCEPTION 'active tenant required' USING ERRCODE='42501'; END IF;
 IF TG_TABLE_NAME='workspace_requests' THEN
   IF NEW.org=company AND NEW.applicant=actor_uid AND NEW.state='pending' AND NEW.authority_epoch IS NULL
     AND NEW.result_id IS NULL AND NEW.decided_by IS NULL AND NEW.decided_at IS NULL
     AND EXISTS(SELECT FROM public.space_members sm WHERE sm."spaceId"=sid AND sm."userId"=actor_uid
        AND sm."organizationId"=company AND sm.role IN ('owner','member') FOR SHARE) THEN
    IF NEW.kind='bot' AND cardinality(NEW.audience)=0 AND NEW.snapshot->'representative'='true'::jsonb
     AND EXISTS(SELECT FROM torchling_governance.personal_workspaces h
       JOIN public.bots b ON b."userId"=h.uid AND b."spaceId"=h.space
       WHERE h.org=company AND h.uid=actor_uid AND h.space=sid AND b.id=NEW.source
         AND b."archivedAt" IS NULL AND b.name=NEW.snapshot->>'name' FOR SHARE OF b,h)
    THEN RETURN NEW; END IF;
    IF NEW.kind='project' AND NEW.snapshot->>'origin'='proposal' AND length(btrim(NEW.snapshot->>'name'))>0
     AND NEW.source='proposal:['||to_json(actor_uid)::text||','||to_json(lower(NEW.snapshot->>'name'))::text||']'
     AND cardinality(NEW.audience)<=100 AND NOT EXISTS(
       SELECT FROM unnest(NEW.audience) x WHERE x=actor_uid OR NOT EXISTS(
        SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
         WHERE m."organizationId"=company AND u.id=x AND m.role IN ('member','owner','admin') FOR SHARE OF m,u))
    THEN RETURN NEW; END IF;
   END IF;
 ELSIF TG_TABLE_NAME='bot_specs' THEN
   IF NEW.active AND length(btrim(NEW.title)) BETWEEN 1 AND 120 AND NEW.payload<>'{}'::jsonb
    AND ((TG_OP='INSERT' AND NEW.version=1) OR (TG_OP='UPDATE' AND OLD.active AND NEW.id=OLD.id
          AND NEW.publisher=OLD.publisher AND NEW.version=OLD.version+1))
    AND EXISTS (SELECT FROM torchling_governance.public_bot_catalog c
      JOIN public.bots b ON b."spaceId"=c.space AND b.id=c.bot AND b."archivedAt" IS NULL
      LEFT JOIN torchling_governance.representative_posts p ON p.bot=c.bot
      LEFT JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=c.org
      AND w.result_id=c.bot AND w.state='approved' AND w.kind='bot'
      WHERE c.bot=NEW.publisher AND c.space=sid AND c.org=company
       AND (p.recipients IS NULL OR actor_uid=ANY(p.recipients) OR w.applicant=actor_uid)
       AND (manager OR w.applicant=actor_uid) FOR SHARE OF b)
   THEN RETURN NEW; END IF;
 END IF;
 RAISE EXCEPTION 'publication outside authorized scope' USING ERRCODE='42501';
END
$guard$;
REVOKE EXECUTE ON FUNCTION torchling_governance.pi_publish_guard() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER pi_request_only BEFORE INSERT ON torchling_governance.workspace_requests
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.pi_publish_guard();
CREATE OR REPLACE TRIGGER pi_manager_only BEFORE INSERT OR UPDATE ON torchling_governance.bot_specs
 FOR EACH ROW EXECUTE FUNCTION torchling_governance.pi_publish_guard();
GRANT INSERT(id,org,applicant,kind,source,snapshot,audience,reason,authority_epoch)
 ON torchling_governance.workspace_requests TO rakazo_app;
GRANT INSERT(publisher,title,payload),UPDATE(title,payload,version) ON torchling_governance.bot_specs TO rakazo_app;
DO $verify$
BEGIN
 IF has_any_column_privilege('rakazo_app','torchling_governance.workspace_requests','UPDATE')
 OR has_column_privilege('rakazo_app','torchling_governance.workspace_requests','state','INSERT')
 OR has_column_privilege('rakazo_app','torchling_governance.bot_specs','active','UPDATE')
 OR has_column_privilege('rakazo_app','torchling_governance.bot_specs','publisher','UPDATE')
 OR has_any_column_privilege('rakazo_app','torchling_governance.bot_spec_grants','INSERT,UPDATE')
 THEN RAISE EXCEPTION 'unexpected decision or publisher privilege'; END IF;
 PERFORM torchling_governance.check_workspace_reader();
END
$verify$;
COMMIT;
