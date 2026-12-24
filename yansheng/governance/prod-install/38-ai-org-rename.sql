-- Apply as tlowner after 37, in one transaction.
-- Only the original name qualifies. A separately customized Space keeps its own name.
WITH upgraded AS (
 UPDATE torchling_governance.ai_organizations
 SET name='我的 AI 进化组织'
 WHERE is_default = true AND kind='evolution' AND archived_at IS NULL AND name='我的进化组织'
 RETURNING space_id,org,name
)
UPDATE public.spaces s SET name=u.name
FROM upgraded u
WHERE s.id=u.space_id AND s."organizationId"=u.org AND s.name='我的进化组织';

CREATE OR REPLACE FUNCTION torchling_governance.rename_ai_organization(
 p_org text,p_session_id text,p_team uuid,p_expected_revision int,p_new_name text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp SET lock_timeout='3s' AS $rename$
DECLARE
 actor record;
 a torchling_governance.ai_organizations;
 denied constant jsonb:='{"code":"FORBIDDEN"}';
 -- PostgreSQL rejects NUL before a text argument reaches this function.
 trimmed text:=btrim(p_new_name,U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
BEGIN
 IF session_user<>'rakazo_app' OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off'
 THEN RETURN denied; END IF;

 -- Same lock order as archive. The composite membership FK also locks this Space.
 PERFORM FROM public.spaces s JOIN torchling_governance.ai_organizations t
 ON t.space_id=s.id AND t.org=s."organizationId"
 WHERE t.id=p_team AND t.org=p_org AND t.owner_id=current_setting('app.user_id',true)
 AND s.id=current_setting('app.space_id',true) AND s."deletingAt" IS NULL AND s."pausedAt" IS NULL
 FOR UPDATE OF s;
 IF NOT FOUND THEN RETURN denied; END IF;

 SELECT * INTO actor FROM torchling_governance.gov_employee(p_session_id);
 IF NOT FOUND OR actor.org_id IS DISTINCT FROM p_org THEN RETURN denied; END IF;
 SELECT * INTO a FROM torchling_governance.ai_organizations t
 WHERE t.id=p_team AND t.org=p_org AND t.owner_id=actor.user_id AND t.space_id=actor.scope_id
 AND t.archived_at IS NULL AND t.service_scope='internal'
 AND EXISTS(SELECT FROM public.space_members own WHERE own."spaceId"=t.space_id
  AND own."organizationId"=t.org AND own."userId"=t.owner_id AND own.role='owner')
 AND NOT EXISTS(SELECT FROM public.space_members other
  WHERE other."spaceId"=t.space_id AND other."userId"<>t.owner_id)
 FOR UPDATE OF t;
 IF NOT FOUND THEN RETURN denied; END IF;
 IF a.revision IS DISTINCT FROM p_expected_revision THEN RETURN '{"code":"CONFLICT"}'; END IF;
 IF trimmed IS NULL OR char_length(trimmed) NOT BETWEEN 1 AND 60 THEN RETURN '{"code":"INVALID_NAME"}'; END IF;

 UPDATE torchling_governance.ai_organizations SET name=trimmed,revision=revision+1
 WHERE id=a.id AND revision=p_expected_revision RETURNING revision INTO STRICT a.revision;
 UPDATE public.spaces SET name=trimmed WHERE id=a.space_id AND "organizationId"=a.org;
 IF NOT FOUND THEN RAISE serialization_failure; END IF;
 RETURN jsonb_build_object('id',a.id,'name',trimmed,'revision',a.revision,'spaceId',a.space_id);
END $rename$;
REVOKE ALL ON FUNCTION torchling_governance.rename_ai_organization(text,text,uuid,int,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.rename_ai_organization(text,text,uuid,int,text) TO rakazo_app;
