\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT 1 / ((count(*)=4 AND bool_and(c.relrowsecurity AND c.relforcerowsecurity
 AND NOT r.rolsuper AND NOT r.rolbypassrls AND has_schema_privilege(r.oid,n.oid,'USAGE')
 AND NOT has_schema_privilege(r.oid,n.oid,'CREATE')))::int) AS owner_usage_verified
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_roles r ON r.oid=c.relowner
WHERE n.nspname='torchling_governance' AND r.rolname='tl_stage_a_migrator'
AND c.relkind='r' AND c.relname IN ('a_evolution_proposals','a_evolution_decisions','a_bot_position_profiles','a_evolution_rollout');
COMMIT;
