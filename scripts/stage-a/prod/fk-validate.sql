\set ON_ERROR_STOP on
-- Approved table owner only. Validate historical rows, never rewrite or delete them.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '5min';
SET LOCAL search_path = pg_catalog, pg_temp;
LOCK TABLE torchling_governance.a_evolution_decisions IN SHARE UPDATE EXCLUSIVE MODE;
SELECT 1 / count(*) AS expected_definition
FROM pg_constraint c
WHERE c.conrelid='torchling_governance.a_evolution_decisions'::regclass
 AND c.contype='f' AND c.conname='evolution_event_scope'
 AND regexp_replace(pg_get_constraintdef(c.oid), ' NOT VALID$', '') =
 'FOREIGN KEY (org, space_id, actor_id, audit_event_id) REFERENCES torchling_governance.a_event(org, space_id, recipient_ref, event_id) ON DELETE RESTRICT';
SELECT NOT convalidated AS needs_validation FROM pg_constraint
WHERE conrelid='torchling_governance.a_evolution_decisions'::regclass AND conname='evolution_event_scope' AND contype='f' \gset
\if :needs_validation
ALTER TABLE torchling_governance.a_evolution_decisions
 VALIDATE CONSTRAINT evolution_event_scope;
\endif
SELECT bool_and(convalidated) AS convalidated, 1 / (count(*)=1 AND bool_and(convalidated))::int AS verified
FROM pg_constraint WHERE conrelid='torchling_governance.a_evolution_decisions'::regclass
 AND conname='evolution_event_scope' AND contype='f';
COMMIT;
