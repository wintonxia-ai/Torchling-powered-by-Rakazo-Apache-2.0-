-- Run as the governance migration owner after the R1 replay and torchling-governance-access.
-- Keep the separate initialization trigger and the runtime's column ACLs intact.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SELECT torchling_governance.check_workspace_reader();

-- Some native deployments attach bots_tenant to rakazo_app only.
-- No other Bot, owner or Space is made visible to the definer.
DROP POLICY IF EXISTS torchling_private_role_bot ON public.bots;
CREATE POLICY torchling_private_role_bot ON public.bots FOR SELECT TO torchling_workspace_reader
 USING (current_setting('app.rls_bypass',true)='off'
   AND "spaceId"=nullif(current_setting('app.space_id',true),'')
   AND "userId"=nullif(current_setting('app.user_id',true),''));
DROP POLICY IF EXISTS torchling_private_role_lock ON public.bots;
CREATE POLICY torchling_private_role_lock ON public.bots FOR UPDATE TO torchling_workspace_reader
 USING (current_setting('app.rls_bypass',true)='off'
   AND "spaceId"=nullif(current_setting('app.space_id',true),'')
   AND "userId"=nullif(current_setting('app.user_id',true),'')) WITH CHECK(false);

GRANT SELECT(main_bot) ON torchling_governance.personal_workspaces TO torchling_workspace_reader;
GRANT INSERT(bot,owner_id,space_id,roles,revision),UPDATE(roles,revision)
 ON torchling_governance.private_bot_positions TO torchling_workspace_reader;
GRANT SELECT(bot,role_id,active),INSERT(bot,role_id,active,created_at),UPDATE(active,updated_at)
 ON torchling_governance.private_position_records TO torchling_workspace_reader;
GRANT INSERT(id,org,source_bot,applicant,name,duties,definition),UPDATE(status,decided_at,decided_by)
 ON torchling_governance.bot_role_proposals TO torchling_workspace_reader;
GRANT EXECUTE ON FUNCTION torchling_governance.private_position_eligible(text,text,text,text),
 torchling_governance.sync_private_positions(text,boolean),
 torchling_governance.private_roles_for(text,text,text,text) TO torchling_workspace_reader;

CREATE OR REPLACE FUNCTION torchling_governance.gov_save_roles(sid text,wanted text,chosen text[],expected integer)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a record; saved integer;
BEGIN
 SELECT * INTO a FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM FROM public.bots WHERE id=wanted AND "spaceId"=a.scope_id AND "userId"=a.user_id FOR UPDATE;
 IF NOT FOUND OR NOT torchling_governance.workspace_private_bot(a.org_id,a.user_id,a.scope_id,wanted)
   OR EXISTS(SELECT FROM torchling_governance.representative_posts WHERE bot=wanted)
   OR expected IS NULL OR expected NOT BETWEEN 0 AND 2147483646
   OR chosen IS NULL OR cardinality(chosen)>100 OR array_ndims(chosen)>1
   OR cardinality(chosen)<>(SELECT count(DISTINCT k) FROM unnest(chosen) k)
   OR EXISTS(SELECT FROM unnest(chosen) k WHERE k !~ '^ROLE-0(0[1-8]|1[1-5])$'
       AND NOT EXISTS(SELECT FROM torchling_governance.bot_role_proposals p
         WHERE p.id::text=k AND p.org=a.org_id AND p.status='published'))
 THEN RETURN NULL; END IF;
 IF expected=0 THEN
   INSERT INTO torchling_governance.private_bot_positions(bot,owner_id,space_id,roles,revision)
    VALUES(wanted,a.user_id,a.scope_id,chosen,1) ON CONFLICT(bot) DO NOTHING RETURNING revision INTO saved;
 ELSE
   UPDATE torchling_governance.private_bot_positions SET roles=chosen,revision=expected+1
    WHERE bot=wanted AND owner_id=a.user_id AND space_id=a.scope_id AND revision=expected
    RETURNING revision INTO saved;
 END IF;
 RETURN coalesce(saved,0);
END
$$;

-- Duplicate checks must not reveal or claim another applicant's pending name.
CREATE OR REPLACE FUNCTION torchling_governance.gov_pending_role_names(sid text)
RETURNS TABLE(name text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $pending$
 SELECT p.name FROM torchling_governance.gov_employee(sid) a
 JOIN torchling_governance.bot_role_proposals p ON p.org=a.org_id AND p.applicant=a.user_id
 WHERE p.status='pending'
$pending$;

CREATE OR REPLACE FUNCTION torchling_governance.gov_submit_role(sid text,wanted text,label text,job text,spec jsonb)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a record;
BEGIN
 SELECT * INTO a FROM torchling_governance.gov_employee(sid);
 IF NOT FOUND OR jsonb_typeof(spec) IS DISTINCT FROM 'object' OR spec->>'version' IS DISTINCT FROM 'V1.0'
   OR length(btrim(coalesce(label,''))) NOT BETWEEN 1 AND 80 OR length(btrim(coalesce(job,''))) NOT BETWEEN 1 AND 1500
 THEN RETURN false; END IF;
 PERFORM FROM public.bots WHERE id=wanted AND "spaceId"=a.scope_id AND "archivedAt" IS NULL
   AND ("userId"=a.user_id OR torchling_governance.bot_access_workspace(a.org_id,a.user_id,wanted,a.scope_id) IS NOT NULL)
   FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO torchling_governance.bot_role_proposals(id,org,source_bot,applicant,name,duties,definition)
 VALUES(gen_random_uuid(),a.org_id,wanted,a.user_id,label,job,spec) ON CONFLICT DO NOTHING;
 RETURN FOUND;
END
$$;

CREATE OR REPLACE FUNCTION torchling_governance.gov_decide_role(sid text,wanted uuid,publish boolean)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a record;
BEGIN
 SELECT * INTO a FROM torchling_governance.gov_employee(sid) WHERE admin;
 IF NOT FOUND OR publish IS NULL THEN RETURN false; END IF;
 UPDATE torchling_governance.bot_role_proposals
 SET status=CASE WHEN publish THEN 'published' ELSE 'declined' END,decided_at=now(),decided_by=a.user_id
 WHERE id=wanted AND org=a.org_id AND status='pending' AND (NOT publish OR definition->>'version'='V1.0');
 RETURN FOUND;
END
$$;

DO $acl$
DECLARE f regprocedure;
BEGIN
 GRANT CREATE ON SCHEMA torchling_governance TO torchling_workspace_reader;
 FOREACH f IN ARRAY ARRAY[
  'torchling_governance.gov_pending_role_names(text)'::regprocedure,
  'torchling_governance.gov_save_roles(text,text,text[],integer)'::regprocedure,
  'torchling_governance.gov_submit_role(text,text,text,text,jsonb)'::regprocedure,
  'torchling_governance.gov_decide_role(text,uuid,boolean)'::regprocedure
 ] LOOP
  EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC',f);
  EXECUTE format('ALTER FUNCTION %s OWNER TO torchling_workspace_reader',f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO rakazo_app',f);
  IF EXISTS (SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) acl WHERE p.oid=f
    AND acl.grantee<>p.proowner AND (acl.grantee<>'rakazo_app'::regrole OR acl.is_grantable))
  THEN RAISE EXCEPTION 'Unexpected writer ACL on %',f; END IF;
 END LOOP;
 REVOKE CREATE ON SCHEMA torchling_governance FROM torchling_workspace_reader;
 IF has_any_column_privilege('rakazo_app','torchling_governance.private_bot_positions','UPDATE')
   OR has_any_column_privilege('rakazo_app','torchling_governance.bot_role_proposals','INSERT,UPDATE')
 THEN RAISE EXCEPTION 'Review direct position writer privileges'; END IF;
END
$acl$;
SELECT torchling_governance.check_workspace_reader();
COMMIT;
