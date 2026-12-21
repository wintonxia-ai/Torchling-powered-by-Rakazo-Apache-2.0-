-- T47, after torchling-project.sql and torchling-project-group-access.sql.
-- Run as the existing table owner. No role changes, system bypass policy,
-- new table grants, rewriting of old records or changes to the group hooks.
BEGIN;
SET LOCAL lock_timeout='3s';
LOCK TABLE torchling_governance.project_admin_grant,
  torchling_governance.project_admin_grant_request IN ACCESS EXCLUSIVE MODE;

-- Older installations granted UPDATE on the entire ledger. PostgreSQL also
-- revokes column privileges with it. Restore only the five revocation fields
-- in the same transaction, leaving any other preflight failure fatal.
DO $legacy_update$
BEGIN
  IF has_table_privilege('rakazo_app','torchling_governance.project_admin_grant','UPDATE') THEN
    REVOKE UPDATE ON torchling_governance.project_admin_grant FROM rakazo_app;
    GRANT UPDATE(revoked_by_user_id,revoked_at,revision,revoke_request_id,revoke_command_hash)
      ON torchling_governance.project_admin_grant TO rakazo_app;
  END IF;
END;
$legacy_update$;

DO $preflight$
DECLARE
  g regclass := 'torchling_governance.project_admin_grant'::regclass;
  r regclass := 'torchling_governance.project_admin_grant_request'::regclass;
BEGIN
  -- The narrow lead predicate below must read through the existing owner
  -- without re-entering its own policy. Fail closed on a different ownership model.
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rakazo_app' AND NOT rolsuper AND NOT rolbypassrls)
     OR NOT has_schema_privilege('rakazo_app','torchling_governance','USAGE')
     OR EXISTS (SELECT FROM pg_class c WHERE c.oid IN (g,r)
        AND (c.relkind<>'r' OR c.relowner<>current_user::regrole OR c.relforcerowsecurity
          OR pg_has_role('rakazo_app',c.relowner,'MEMBER')
          OR has_table_privilege('rakazo_app',c.oid,'TRUNCATE,TRIGGER,UPDATE,DELETE')
          OR NOT has_table_privilege('rakazo_app',c.oid,'SELECT')
          OR NOT has_table_privilege('rakazo_app',c.oid,'INSERT')))
     OR EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid IN (g,r)
       AND a.attnum>0 AND NOT a.attisdropped
       AND has_column_privilege('rakazo_app',a.attrelid,a.attnum,'UPDATE') IS DISTINCT FROM
         (a.attrelid=g AND a.attname IN ('revoked_by_user_id','revoked_at','revision',
                                         'revoke_request_id','revoke_command_hash'))) THEN
    RAISE EXCEPTION 'T47 requires the existing table owner and a separate, least-privilege app role';
  END IF;
  IF EXISTS (SELECT FROM pg_policy WHERE
    (polrelid=g AND polname NOT IN ('t47_read','t47_grant','t47_revoke')) OR
    (polrelid=r AND polname NOT IN ('t47_receipt_read','t47_receipt_insert'))) THEN
    RAISE EXCEPTION 'Review existing project policies before installing T47 RLS';
  END IF;
  IF EXISTS (SELECT FROM pg_proc p
      WHERE p.oid=to_regprocedure('torchling_governance.t47_current_lead(text,text)')
        AND p.proowner<>current_user::regrole) THEN
    RAISE EXCEPTION 'T47 lead predicate and grant ledger must have the same owner';
  END IF;
  IF EXISTS (SELECT FROM (VALUES ('assign_project_admin_revision'),('require_canonical_project'),
                                ('project_leader_group_access')) AS required(name)
    WHERE NOT EXISTS (SELECT FROM pg_trigger t WHERE t.tgrelid=g AND t.tgname=required.name
      AND NOT t.tgisinternal AND t.tgenabled IN ('O','A'))) THEN
    RAISE EXCEPTION 'Install the canonical project, revision and group revocation hooks first';
  END IF;
  IF EXISTS (SELECT FROM torchling_governance.project_admin_grant_request q
    WHERE NOT EXISTS (SELECT FROM torchling_governance.project_admin_grant a
                       WHERE a.id=q.grant_id AND a.org_id=q.org_id)) THEN
    RAISE EXCEPTION 'T47 receipt and grant organizations disagree: reconcile before enabling RLS';
  END IF;
END;
$preflight$;

-- The session Space anchors the enterprise. It need not be the project being
-- administered, and neither Space membership nor a Space role confers admin.
CREATE OR REPLACE FUNCTION torchling_governance.t47_role(p_org text)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT m.role FROM public.member m
  JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
  JOIN public.spaces s ON s."organizationId"=m."organizationId"
    AND s.id=nullif(current_setting('app.space_id',true),'')
  JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."organizationId"=m."organizationId"
    AND sm."userId"=m."userId" AND sm.role IN ('owner','member')
  WHERE m."organizationId"=p_org AND m."userId"=nullif(current_setting('app.user_id',true),'')
    AND m.role IN ('owner','admin','member') AND current_setting('app.rls_bypass',true)='off'
    AND s."deletingAt" IS NULL AND s."pausedAt" IS NULL
    AND EXISTS (SELECT FROM torchling_governance.visible_workspaces(p_org,m."userId") v
      WHERE v.id=s.id AND (v.kind<>'shared' OR v.manager))
$$;

-- The only owner-side lookup is the *current* caller's membership of one
-- approved roster. No subject parameter, history, response or row data.
CREATE OR REPLACE FUNCTION torchling_governance.t47_current_lead(p_org text,p_project text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  caller text := nullif(current_setting('app.user_id',true),'');
BEGIN
  IF caller IS NULL OR row_security_active('torchling_governance.project_admin_grant'::regclass)
     OR torchling_governance.t47_role(p_org) IS DISTINCT FROM 'member' THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT FROM torchling_governance.project_admin_grant g
      WHERE g.org_id=p_org AND g.project_id=p_project AND g.user_id=caller AND g.revoked_at IS NULL)
    THEN RETURN false; END IF;
  RETURN torchling_governance.lock_project_admin_project(p_org,p_project,caller) IS TRUE;
END;
$$;

-- Receipt writes refer to the actual active or just-revoked grant. The caller
-- may also record a no-op grant issued by another administrator. Old snapshots
-- are never compared with a later revision when replayed.
CREATE OR REPLACE FUNCTION torchling_governance.t47_receipt_valid(
  p_org text,p_request uuid,p_action text,p_hash text,p_grant uuid,p_response jsonb
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM torchling_governance.project_admin_grant g
    WHERE g.org_id=p_org AND g.id=p_grant
      AND torchling_governance.t47_role(p_org) IN ('owner','admin')
      AND p_hash NOT LIKE 'legacy:%'
      AND p_response @> '{"ok":true,"replayed":false}'::jsonb AND NOT p_response ? 'legacy'
      AND jsonb_typeof(p_response->'grant')='object'
      AND p_response->'grant' ?& ARRAY['memberName','grantedByName','revokedByName','grantedAt','revokedAt']
      AND p_response->'grant' @> jsonb_build_object('id',g.id,'projectId',g.project_id,
        'memberId',g.user_id,'revision',g.revision,'grantedBy',g.granted_by_user_id,
        'requestId',g.request_id,'revokedBy',g.revoked_by_user_id,
        'revokeRequestId',g.revoke_request_id,'active',g.revoked_at IS NULL)
      AND ((p_action='grant' AND g.revoked_at IS NULL AND
          ((p_response->'changed'='true'::jsonb AND p_request=g.request_id AND p_hash=g.command_hash
             AND g.granted_by_user_id=nullif(current_setting('app.user_id',true),''))
           OR (p_response->'changed'='false'::jsonb AND p_request<>g.request_id
             AND torchling_governance.lock_project_admin_project(p_org,g.project_id,
               nullif(current_setting('app.user_id',true),''))
             AND EXISTS (SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId"
               WHERE m."organizationId"=p_org AND m."userId"=g.user_id
                 AND m.role IN ('member','owner','admin') AND u."deactivatedAt" IS NULL))))
        OR (p_action='revoke' AND g.revoked_at IS NOT NULL AND p_response->'changed'='true'::jsonb
          AND p_request=g.revoke_request_id AND p_hash=g.revoke_command_hash
          AND g.revoked_by_user_id=nullif(current_setting('app.user_id',true),'')))
  )
$$;

REVOKE ALL ON FUNCTION torchling_governance.t47_role(text),
  torchling_governance.t47_current_lead(text,text),
  torchling_governance.t47_receipt_valid(text,uuid,text,text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION torchling_governance.t47_role(text),
  torchling_governance.t47_current_lead(text,text),
  torchling_governance.t47_receipt_valid(text,uuid,text,text,uuid,jsonb) TO rakazo_app;

-- A policy can compare the proposed actor, but not OLD and NEW together.
-- Keep the existing column grants and require a single closing transition.
CREATE OR REPLACE FUNCTION torchling_governance.t47_close_once()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR NEW.revision<>OLD.revision+1
    OR NEW.revoked_by_user_id IS DISTINCT FROM nullif(current_setting('app.user_id',true),'')
    OR (NEW.org_id,NEW.project_id,NEW.user_id,NEW.id,NEW.granted_by_user_id,NEW.granted_at,
        NEW.request_id,NEW.command_hash,NEW.principal_id)
       IS DISTINCT FROM
       (OLD.org_id,OLD.project_id,OLD.user_id,OLD.id,OLD.granted_by_user_id,OLD.granted_at,
        OLD.request_id,OLD.command_hash,OLD.principal_id)
  THEN RAISE EXCEPTION 'Invalid T47 revocation transition' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION torchling_governance.t47_close_once() FROM PUBLIC,rakazo_app;
CREATE OR REPLACE TRIGGER t47_close_once BEFORE UPDATE ON torchling_governance.project_admin_grant
  FOR EACH ROW WHEN (pg_catalog.row_security_active('torchling_governance.project_admin_grant'::regclass))
  EXECUTE FUNCTION torchling_governance.t47_close_once();

ALTER TABLE torchling_governance.project_admin_grant ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.project_admin_grant_request ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS t47_read ON torchling_governance.project_admin_grant;
CREATE POLICY t47_read ON torchling_governance.project_admin_grant FOR SELECT TO rakazo_app
  USING (CASE torchling_governance.t47_role(org_id)
    WHEN 'owner' THEN true WHEN 'admin' THEN true
    WHEN 'member' THEN revoked_at IS NULL AND torchling_governance.t47_current_lead(org_id,project_id)
    ELSE false END);

DROP POLICY IF EXISTS t47_grant ON torchling_governance.project_admin_grant;
CREATE POLICY t47_grant ON torchling_governance.project_admin_grant FOR INSERT TO rakazo_app
  WITH CHECK (torchling_governance.t47_role(org_id) IN ('owner','admin')
    AND granted_by_user_id=nullif(current_setting('app.user_id',true),'')
    AND revoked_at IS NULL AND revoked_by_user_id IS NULL AND revoke_request_id IS NULL
    AND revoke_command_hash IS NULL AND btrim(command_hash)<>'' AND command_hash NOT LIKE 'legacy:%'
    AND torchling_governance.lock_project_admin_project(org_id,project_id,granted_by_user_id)
    AND EXISTS (SELECT FROM public.member m JOIN public."user" u ON u.id=m."userId"
      WHERE m."organizationId"=project_admin_grant.org_id AND m."userId"=project_admin_grant.user_id
        AND m.role IN ('member','owner','admin') AND u."deactivatedAt" IS NULL)
    AND (principal_id IS NULL OR EXISTS (SELECT FROM torchling_governance.principals p
      WHERE p.principal_id=project_admin_grant.principal_id AND p.kind='human' AND p.platform='rakazo'
        AND p.status='active' AND p.platform_account_id=project_admin_grant.user_id)));

-- PostgreSQL also checks UPDATE USING for grants.ts activeGrant FOR SHARE.
-- Permit the holder to lock only their own open row. WITH CHECK still requires
-- an enterprise admin for every UPDATE. A departed target must be revocable.
DROP POLICY IF EXISTS t47_revoke ON torchling_governance.project_admin_grant;
CREATE POLICY t47_revoke ON torchling_governance.project_admin_grant FOR UPDATE TO rakazo_app
  USING (revoked_at IS NULL AND
    (torchling_governance.t47_role(org_id) IN ('owner','admin') OR
      (user_id=nullif(current_setting('app.user_id',true),'')
       AND torchling_governance.t47_current_lead(org_id,project_id))))
  WITH CHECK (torchling_governance.t47_role(org_id) IN ('owner','admin')
    AND revoked_by_user_id=nullif(current_setting('app.user_id',true),'')
    AND revoked_at IS NOT NULL AND revoke_request_id IS NOT NULL
    AND nullif(btrim(revoke_command_hash),'') IS NOT NULL
    AND revoke_command_hash NOT LIKE 'legacy:%'
    AND EXISTS (SELECT FROM public.spaces s WHERE s.id=project_admin_grant.project_id
                AND s."organizationId"=project_admin_grant.org_id));

DROP POLICY IF EXISTS t47_receipt_read ON torchling_governance.project_admin_grant_request;
CREATE POLICY t47_receipt_read ON torchling_governance.project_admin_grant_request FOR SELECT TO rakazo_app
  USING (torchling_governance.t47_role(org_id) IN ('owner','admin'));
DROP POLICY IF EXISTS t47_receipt_insert ON torchling_governance.project_admin_grant_request;
CREATE POLICY t47_receipt_insert ON torchling_governance.project_admin_grant_request FOR INSERT TO rakazo_app
  WITH CHECK (torchling_governance.t47_receipt_valid(
    org_id,request_id,action,command_hash,grant_id,response));
COMMIT;
