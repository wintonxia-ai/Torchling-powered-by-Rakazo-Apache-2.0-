-- These constraints were originally deferred to support populated deployments.
-- This path is exclusively for an empty install. Validate both before handoff.
BEGIN;
SET LOCAL lock_timeout='4s';
ALTER TABLE torchling_governance.a_evolution_decisions VALIDATE CONSTRAINT evolution_event_scope;
ALTER TABLE torchling_governance.runtime_receipt VALIDATE CONSTRAINT execution_distinct_runtime_ids;

-- apps/api/src/routes/operations/bot-debug.ts:48-57, mounted by torchling/mount.ts.
-- The old dispatch INSERT is still needed by torchling-router/dispatch-evidence.ts.
-- Only the keyed system job can lock expired rows or append an expiry audit.
ALTER TABLE torchling_governance.provider_dispatch_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.provider_dispatch_events FORCE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.bot_debug_accesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE torchling_governance.bot_debug_accesses FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS dispatch_record ON torchling_governance.provider_dispatch_events;
CREATE POLICY dispatch_record ON torchling_governance.provider_dispatch_events
 FOR INSERT TO rakazo_app WITH CHECK (torchling_governance.worker_scope(org,uid,space));
-- RETURNING also checks the SELECT policy on the cleared row.
DROP POLICY IF EXISTS retention_due ON torchling_governance.provider_dispatch_events;
CREATE POLICY retention_due ON torchling_governance.provider_dispatch_events
 FOR SELECT TO rakazo_app USING (public.app_rls_bypass() AND payload_expires <= now());
DROP POLICY IF EXISTS retention_clear ON torchling_governance.provider_dispatch_events;
CREATE POLICY retention_clear ON torchling_governance.provider_dispatch_events
 FOR UPDATE TO rakazo_app
 USING (public.app_rls_bypass() AND payload_sealed IS NOT NULL AND payload_expires <= now())
 WITH CHECK (public.app_rls_bypass() AND payload_sealed IS NULL AND payload_state = 'expired');
DROP POLICY IF EXISTS retention_audit ON torchling_governance.bot_debug_accesses;
CREATE POLICY retention_audit ON torchling_governance.bot_debug_accesses
 FOR INSERT TO rakazo_app
 WITH CHECK (public.app_rls_bypass() AND operation = 'expire' AND result = 'expired'
             AND attempt IS NOT NULL AND run IS NOT NULL);

-- due (including SKIP LOCKED), cleared RETURNING, and INSERT ... SELECT respectively.
GRANT SELECT(org,attempt,phase,payload_sealed,payload_expires,uid,space,run),
      UPDATE(payload_sealed,payload_state) ON torchling_governance.provider_dispatch_events TO rakazo_app;
GRANT INSERT(org,uid,space,operation,reason,attempt,run,result)
 ON torchling_governance.bot_debug_accesses TO rakazo_app;
COMMIT;
