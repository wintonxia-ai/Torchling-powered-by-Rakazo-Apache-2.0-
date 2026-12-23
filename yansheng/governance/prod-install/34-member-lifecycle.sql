-- Independent online increment. Leave installation ledgers unchanged.
BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp;
DO $$ BEGIN IF current_user <> 'tlowner' THEN RAISE EXCEPTION 'Install as tlowner'; END IF; END $$;

CREATE TABLE IF NOT EXISTS torchling_governance.member_lifecycle_events(
 org text NOT NULL,request_id uuid NOT NULL,space_id text NOT NULL,actor text NOT NULL,target text NOT NULL,
 action text NOT NULL CHECK(action IN ('deactivate','reactivate','sendReset')),
 fingerprint text NOT NULL,reason text NOT NULL,previously_active boolean NOT NULL,
 status text NOT NULL CHECK(status IN ('pending','done','failed')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),settled_at timestamptz,
 PRIMARY KEY(org,request_id));
CREATE INDEX IF NOT EXISTS member_lifecycle_target ON member_lifecycle_events(org,target,created_at DESC);
ALTER TABLE member_lifecycle_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_lifecycle_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON member_lifecycle_events FROM PUBLIC,rakazo_app;
DROP POLICY IF EXISTS scoped ON member_lifecycle_events;
-- Tenant-wide read inside the definer is needed for target limits across administrators.
CREATE POLICY scoped ON member_lifecycle_events TO tlowner USING (
 org=current_setting('app.org_id',true) AND current_setting('app.rls_bypass',true)='off'
 AND EXISTS(SELECT FROM public.member m JOIN public.space_members sm ON sm."organizationId"=m."organizationId" AND sm."userId"=m."userId"
 WHERE m."organizationId"=org AND m."userId"=current_setting('app.user_id',true) AND m.role IN ('owner','admin')
 AND sm."spaceId"=current_setting('app.space_id',true)))
 WITH CHECK (org=current_setting('app.org_id',true) AND actor=current_setting('app.user_id',true)
 AND space_id=current_setting('app.space_id',true) AND current_setting('app.rls_bypass',true)='off');

-- Only the latest deactivation matters. A completed retry supersedes the earlier failure.
CREATE OR REPLACE FUNCTION torchling_governance.cleanup_pending(o text,who text) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
 SELECT coalesce((SELECT status<>'done' FROM torchling_governance.member_lifecycle_events
 WHERE org=o AND target=who AND action='deactivate' ORDER BY created_at DESC LIMIT 1),false)
$fn$;
REVOKE ALL ON FUNCTION cleanup_pending(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cleanup_pending(text,text) TO rakazo_app;

CREATE OR REPLACE FUNCTION torchling_governance.member_receipt(o text,r uuid,who text,op text,sig text,why text,
 was_active boolean,phase text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE caller text:=nullif(current_setting('app.user_id',true),''); space text:=current_setting('app.space_id',true);
 prior torchling_governance.member_lifecycle_events;
BEGIN
 IF caller IS NULL OR who=caller OR o IS DISTINCT FROM current_setting('app.org_id',true)
 OR current_setting('app.rls_bypass',true) IS DISTINCT FROM 'off' OR NOT EXISTS(
 SELECT FROM public.member a JOIN public."user" u ON u.id=a."userId" AND u."deactivatedAt" IS NULL
 JOIN public.member b ON b."organizationId"=a."organizationId" AND b."userId"=who
 WHERE a."organizationId"=o AND a."userId"=caller AND a.role IN ('admin','owner')
 AND (b.role='member' OR (a.role='owner' AND b.role='admin')))
 THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO prior FROM torchling_governance.member_lifecycle_events WHERE org=o AND request_id=r FOR UPDATE;
 IF FOUND THEN
  IF prior.actor<>caller OR prior.space_id<>space OR prior.fingerprint<>sig OR prior.target<>who OR prior.action<>op
   THEN RAISE serialization_failure; END IF;
  IF phase IN ('done','failed') AND prior.status='pending' THEN
   UPDATE torchling_governance.member_lifecycle_events SET status=phase,settled_at=clock_timestamp()
   WHERE org=o AND request_id=r; RETURN phase;
  END IF;
  IF phase='begin' AND op='deactivate' AND NOT was_active AND (prior.status='failed' OR (prior.status='pending' AND prior.created_at<clock_timestamp()-interval '5 minutes')) AND NOT EXISTS(SELECT FROM torchling_governance.member_lifecycle_events WHERE org=o AND target=who AND action=op AND created_at>prior.created_at) THEN
   UPDATE torchling_governance.member_lifecycle_events SET status='pending',created_at=clock_timestamp(),settled_at=NULL WHERE org=o AND request_id=r;
   RETURN 'retry';
  END IF;
  RETURN prior.status;
 END IF;
 IF phase<>'begin' THEN RAISE serialization_failure; END IF;
 IF torchling_governance.cleanup_pending(o,who) AND (op<>'deactivate' OR (SELECT status='pending' AND created_at>clock_timestamp()-interval '5 minutes' FROM torchling_governance.member_lifecycle_events WHERE org=o AND target=who AND action='deactivate' ORDER BY created_at DESC LIMIT 1))
 THEN RAISE serialization_failure; END IF;
 IF op='sendReset' AND (SELECT count(*) FILTER(WHERE actor=caller)>=10 OR count(*) FILTER(WHERE target=who)>=3
 FROM torchling_governance.member_lifecycle_events WHERE org=o AND action=op AND created_at>clock_timestamp()-interval '15 minutes')
 THEN RAISE EXCEPTION 'rate limit' USING ERRCODE='P0429'; END IF;
 INSERT INTO torchling_governance.member_lifecycle_events(org,request_id,space_id,actor,target,action,fingerprint,reason,previously_active,status)
 VALUES(o,r,space,caller,who,op,sig,why,was_active,'pending');
 RETURN 'new';
END $$;
REVOKE ALL ON FUNCTION member_receipt(text,uuid,text,text,text,text,boolean,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION member_receipt(text,uuid,text,text,text,text,boolean,text) TO rakazo_app;
COMMIT;
