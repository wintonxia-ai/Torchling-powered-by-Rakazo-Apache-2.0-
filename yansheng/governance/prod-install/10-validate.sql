-- These constraints were originally deferred to support populated deployments.
-- This path is exclusively for an empty install. Validate both before handoff.
BEGIN;
SET LOCAL lock_timeout='4s';
ALTER TABLE torchling_governance.a_evolution_decisions VALIDATE CONSTRAINT evolution_event_scope;
ALTER TABLE torchling_governance.runtime_receipt VALIDATE CONSTRAINT execution_distinct_runtime_ids;
COMMIT;
