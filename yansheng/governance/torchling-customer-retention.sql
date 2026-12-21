-- Install second. No HTTP role or public grants. G4 assigns EXECUTE per operator.
BEGIN;
SET LOCAL lock_timeout='2s';

CREATE OR REPLACE FUNCTION torchling_governance.customer_revoke(p_org text,p_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
DECLARE removed bigint;
BEGIN
  DELETE FROM torchling_governance.customer_scope WHERE org=p_org AND id=p_id;
  GET DIAGNOSTICS removed=ROW_COUNT;
  IF (removed>0 AND EXISTS (SELECT FROM torchling_governance.customer_record WHERE scope_id=p_id))
     OR EXISTS (SELECT FROM torchling_governance.customer_scope WHERE id=p_id AND org=p_org)
    THEN RAISE EXCEPTION 'Customer revocation incomplete'; END IF;
  IF removed>0 THEN
    INSERT INTO torchling_governance.customer_audit(org,action,affected) VALUES(p_org,'revoke',removed);
  END IF;
  RETURN removed;
END $$;

-- Commit the quarantine independently. All prior requests hold a shared latch
-- until commit. A concurrent recovery with a different generation fences ours.
CREATE OR REPLACE FUNCTION torchling_governance.customer_quarantine(p_org text,p_generation uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
BEGIN
  INSERT INTO torchling_governance.customer_gate(org,generation,database_oid,started,state)
    SELECT p_org,p_generation,oid,pg_postmaster_start_time(),'closed'
      FROM pg_database WHERE datname=current_database()
    ON CONFLICT(org) DO UPDATE SET generation=excluded.generation,database_oid=excluded.database_oid,
      started=excluded.started,state='closed';
  INSERT INTO torchling_governance.customer_audit(org,action,affected) VALUES(p_org,'close',0);
  RETURN true;
END $$;

-- A single statement including verification and audit. A failed pass is
-- retriable without weakening the independent read/write cutoff.
CREATE OR REPLACE FUNCTION torchling_governance.customer_sweep(p_org text,p_generation uuid,p_restore boolean)
RETURNS TABLE(removed bigint,residual bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
DECLARE
  stamp timestamptz;
  invalid uuid[];
BEGIN
  IF p_restore IS NULL OR p_generation IS NULL THEN RAISE EXCEPTION 'Missing cleanup context'; END IF;
  IF p_restore THEN
    PERFORM FROM torchling_governance.customer_gate g WHERE g.org=p_org AND g.generation=p_generation
      AND g.state IN ('closed','purged') FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Quarantine required'; END IF;
  ELSIF NOT torchling_governance.customer_open(p_org,p_generation) THEN
    RAISE EXCEPTION 'Inactive generation';
  END IF;
  stamp:=clock_timestamp();
  SELECT coalesce(array_agg(a.id),'{}'::uuid[]) INTO invalid
    FROM torchling_governance.customer_scope a WHERE a.org=p_org AND
      (p_restore OR a.generation<>p_generation OR a.expires_at<=stamp OR NOT torchling_governance.customer_live(a));
  DELETE FROM torchling_governance.customer_scope WHERE org=p_org AND id=ANY(invalid);
  GET DIAGNOSTICS removed=ROW_COUNT;
  SELECT count(*) INTO residual FROM torchling_governance.customer_scope a
    WHERE a.org=p_org AND (p_restore OR a.generation<>p_generation OR a.id=ANY(invalid) OR a.expires_at<=stamp);
  residual:=residual+(SELECT count(*) FROM torchling_governance.customer_record r
    WHERE r.scope_id=ANY(invalid) OR NOT EXISTS (SELECT FROM torchling_governance.customer_scope a WHERE a.id=r.scope_id));
  IF residual<>0 THEN RAISE EXCEPTION 'Customer cleanup incomplete'; END IF;
  IF p_restore THEN
    UPDATE torchling_governance.customer_gate SET state='purged' WHERE org=p_org AND generation=p_generation;
  END IF;
  IF removed>0 OR p_restore THEN
    INSERT INTO torchling_governance.customer_audit(org,action,affected)
      VALUES(p_org,CASE WHEN p_restore THEN 'purge' ELSE 'sweep' END,removed);
  END IF;
  RETURN NEXT;
END $$;

CREATE OR REPLACE FUNCTION torchling_governance.customer_release(p_org text,p_generation uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='2s' AS $$
BEGIN
  PERFORM FROM torchling_governance.customer_gate g WHERE g.org=p_org AND g.generation=p_generation
    AND g.state='purged' AND g.started=pg_postmaster_start_time()
    AND g.database_oid=(SELECT oid FROM pg_database WHERE datname=current_database()) FOR UPDATE;
  IF NOT FOUND OR EXISTS(SELECT FROM torchling_governance.customer_scope WHERE org=p_org)
    OR EXISTS(SELECT FROM torchling_governance.customer_record r
      WHERE NOT EXISTS(SELECT FROM torchling_governance.customer_scope a WHERE a.id=r.scope_id))
    THEN RETURN false; END IF;
  UPDATE torchling_governance.customer_gate SET state='open' WHERE org=p_org AND generation=p_generation;
  INSERT INTO torchling_governance.customer_audit(org,action,affected) VALUES(p_org,'release',0);
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION torchling_governance.customer_revoke(text,uuid),
  torchling_governance.customer_quarantine(text,uuid),
  torchling_governance.customer_sweep(text,uuid,boolean),
  torchling_governance.customer_release(text,uuid) FROM PUBLIC,rakazo_app;
COMMIT;
