\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '60s';
SET LOCAL row_security = off;
SET LOCAL search_path = pg_catalog, pg_temp;
SELECT c.conrelid::regclass AS child_table,c.conname,c.convalidated,
       pg_get_constraintdef(c.oid) AS definition
FROM pg_constraint c
WHERE c.contype='f' AND (NOT c.convalidated OR
 (c.conrelid='torchling_governance.a_evolution_decisions'::regclass AND c.conname='evolution_event_scope'))
ORDER BY 1,2;
SELECT 1 / count(*) AS expected_definition
FROM pg_constraint c
WHERE c.conrelid='torchling_governance.a_evolution_decisions'::regclass
 AND c.contype='f' AND c.conname='evolution_event_scope'
 AND regexp_replace(pg_get_constraintdef(c.oid), ' NOT VALID$', '') =
 'FOREIGN KEY (org, space_id, actor_id, audit_event_id) REFERENCES torchling_governance.a_event(org, space_id, recipient_ref, event_id) ON DELETE RESTRICT';
SELECT count(*) AS orphan_count, count(*)=0 AS clean
FROM torchling_governance.a_evolution_decisions d
WHERE d.org IS NOT NULL AND d.space_id IS NOT NULL
  AND d.actor_id IS NOT NULL AND d.audit_event_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM torchling_governance.a_event e
    WHERE (e.org,e.space_id,e.recipient_ref,e.event_id)
        = (d.org,d.space_id,d.actor_id,d.audit_event_id)
  ) \gset
SELECT :orphan_count::bigint AS orphan_count;
\if :clean
COMMIT;
\else
SELECT 1/0 AS orphan_reconciliation_required;
\endif
