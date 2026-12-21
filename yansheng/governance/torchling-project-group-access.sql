-- Run after torchling-project.sql and torchling-groups.sql.
-- Only the project Space named by an approved workspace request is authoritative.
-- A legacy source ID or a revoked grant replay must never close unrelated groups.
BEGIN;
SET LOCAL lock_timeout = '5s';
-- Never silently migrate an old grant or reinterpret an ambiguous source as a new grant.
LOCK TABLE torchling_governance.project_admin_grant IN SHARE ROW EXCLUSIVE MODE;
DO $check$
BEGIN
  IF EXISTS (
    SELECT 1 FROM torchling_governance.project_admin_grant g
    WHERE g.revoked_at IS NULL AND NOT EXISTS (
      SELECT 1 FROM torchling_governance.workspace_requests w
      JOIN public.spaces s ON s.id=w.result_id AND s."organizationId"=w.org
      WHERE w.org=g.org_id AND w.kind='project' AND w.state='approved'
        AND (w.result_id=g.project_id OR w.source=g.project_id)
      HAVING count(DISTINCT w.result_id)=1 AND min(w.result_id)=g.project_id
    )
  ) THEN
    RAISE EXCEPTION 'T47 active noncanonical project grants require reconciliation';
  END IF;
END;
$check$;
CREATE OR REPLACE FUNCTION torchling_governance.require_canonical_project()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog AS $function$
BEGIN
  IF NOT torchling_governance.lock_project_admin_project(NEW.org_id, NEW.project_id, NEW.granted_by_user_id) THEN
    RAISE EXCEPTION 'T47 project grant requires an approved enterprise space';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION torchling_governance.require_canonical_project() FROM PUBLIC;
DROP TRIGGER IF EXISTS require_canonical_project ON torchling_governance.project_admin_grant;
CREATE TRIGGER require_canonical_project BEFORE INSERT ON torchling_governance.project_admin_grant
FOR EACH ROW EXECUTE FUNCTION torchling_governance.require_canonical_project();

CREATE OR REPLACE FUNCTION torchling_governance.on_project_leader_revoked()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $function$
BEGIN
  -- OLD is the canonical space verified at insertion. Do not re-resolve the alias
  -- here: deleting a source must never silently skip an existing revocation.
  PERFORM torchling_governance.revoke_group_access(OLD.org_id,OLD.project_id,OLD.user_id);
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION torchling_governance.on_project_leader_revoked() FROM PUBLIC;
DROP TRIGGER IF EXISTS project_leader_group_access ON torchling_governance.project_admin_grant;
CREATE TRIGGER project_leader_group_access
AFTER UPDATE OF revoked_at ON torchling_governance.project_admin_grant
FOR EACH ROW WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL)
EXECUTE FUNCTION torchling_governance.on_project_leader_revoked();

-- A change of the external authority is independent of the T47 grant ledger.
-- Only the old principal's verified enterprise and that exact approved source
-- can identify the group space. Never resolve a source as a result ID here.
CREATE OR REPLACE FUNCTION torchling_governance.on_source_leader_revoked()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog AS $function$
DECLARE
  target record;
  checked_at timestamptz := clock_timestamp();
  continuing boolean := false;
BEGIN
  IF TG_OP='UPDATE' THEN
    continuing := NEW.owner_id IS NOT DISTINCT FROM OLD.owner_id
      AND NEW.enabled AND NEW.state='active' AND NEW.version=NEW.highest_seen
      AND NEW.valid_until>checked_at;
  END IF;
  IF continuing AND OLD.valid_until>checked_at THEN
    RETURN NEW;
  END IF;
  FOR target IN
    SELECT w.org, w.result_id, p.platform_account_id
    FROM torchling_governance.principals p
    JOIN torchling_governance.rakazo_organization_binding b ON b.organization_id=p.organization_id
    JOIN torchling_governance.workspace_requests w ON w.org=b.platform_organization_id
    JOIN public.spaces s ON s.id=w.result_id AND s."organizationId"=w.org
    WHERE p.principal_id=OLD.owner_id AND p.kind='human' AND p.platform='rakazo'
      AND w.kind='project' AND w.state='approved' AND w.source=OLD.project_id
    FOR SHARE OF p,b,w,s
  LOOP
    IF continuing THEN
      -- Even a renewal for the same owner cannot restore a lapsed participation
      -- period. A genuinely new admission after the cutoff has its own rights.
      PERFORM torchling_governance.expire_group_access(
        target.org,target.result_id,target.platform_account_id,OLD.valid_until);
    ELSE
      -- A change of owner, invalidation or removal is a new revocation,
      -- including periods admitted after a previous expiry.
      PERFORM torchling_governance.revoke_group_access(target.org,target.result_id,target.platform_account_id);
    END IF;
  END LOOP;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION torchling_governance.on_source_leader_revoked() FROM PUBLIC;
DROP TRIGGER IF EXISTS source_leader_group_access ON torchling_governance.project_sources;
CREATE TRIGGER source_leader_group_access
AFTER UPDATE OF owner_id,enabled,state,version,highest_seen,valid_until OR DELETE
ON torchling_governance.project_sources
FOR EACH ROW WHEN (OLD.owner_id IS NOT NULL AND OLD.state='active' AND OLD.enabled)
EXECUTE FUNCTION torchling_governance.on_source_leader_revoked();
COMMIT;
