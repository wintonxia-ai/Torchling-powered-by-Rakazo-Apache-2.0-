-- Online only. Keep the immutable installation ledger and plan intact.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog, torchling_governance, pg_temp;
DO $guard$
BEGIN
  IF current_user <> 'tlowner' OR NOT EXISTS (
    SELECT FROM torchling_install.migrations
    HAVING min(step)=378 AND max(step) IN (526,530) AND count(*)=max(step)-377
       AND count(DISTINCT step)=count(*)
  ) OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rakazo_app' AND NOT rolsuper AND NOT rolbypassrls)
  THEN RAISE EXCEPTION 'Expected tlowner, restricted app and complete 526/530 installation'; END IF;
END $guard$;

DO $guard$
DECLARE
  entries regclass := 'torchling_governance.a_asr_glossary_entries'::regclass;
BEGIN
  LOCK TABLE a_asr_glossary_entries IN SHARE ROW EXCLUSIVE MODE;
  -- PostgreSQL 15 canonical predicates from capabilities/04-asr-glossary.sql
  -- with the above search_path. Refuse extra policies or changes to either expression.
  IF NOT EXISTS (SELECT FROM pg_class WHERE oid=entries AND relrowsecurity AND relforcerowsecurity)
     OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid=entries AND contype='u'
        AND pg_get_constraintdef(oid)='UNIQUE NULLS NOT DISTINCT (org_id, user_id, wrong_text)')
     OR NOT EXISTS (
       SELECT FROM pg_policy WHERE polrelid=entries
       HAVING count(*)=2 AND bool_and(polroles='{0}' AND polpermissive AND polwithcheck IS NULL)
         AND count(*) FILTER (WHERE polname='asr_read' AND polcmd='r' AND
           md5(pg_get_expr(polqual,polrelid))='d82613d69f10bad3171ebc9d514c5869')=1
         AND count(*) FILTER (WHERE polname='asr_edit' AND polcmd='*' AND
           md5(pg_get_expr(polqual,polrelid))='d3e090e6fd2328e63084afcc8b27e665')=1
     ) OR NOT has_table_privilege('rakazo_app',entries,'SELECT')
       OR has_column_privilege('rakazo_app',entries,'org_id','UPDATE')
       OR has_column_privilege('rakazo_app',entries,'user_id','UPDATE')
  THEN RAISE EXCEPTION 'Unexpected speech glossary schema, access or policies'; END IF;
END $guard$;
GRANT INSERT, DELETE, UPDATE (wrong_text, correct_text, kind)
  ON torchling_governance.a_asr_glossary_entries TO rakazo_app;
COMMIT;
