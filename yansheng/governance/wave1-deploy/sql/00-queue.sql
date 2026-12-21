-- The approved installation already has all Graphile Worker migrations and RLS.
-- An absent, partial or unfamiliar queue is never bootstrapped in this window.
WITH policies AS (
 SELECT c.relname, c.relkind='r' AND c.relowner=current_user::regrole AND c.relrowsecurity
   AND p.polname='rakazo_app_queue' AND p.polroles=ARRAY['rakazo_app'::regrole::oid]
   AND p.polcmd='*' AND p.polpermissive AND pg_get_expr(p.polqual,c.oid)='true'
   AND pg_get_expr(p.polwithcheck,c.oid)='true' AS trusted
 FROM pg_class c LEFT JOIN pg_policy p ON p.polrelid=c.oid
 WHERE c.relnamespace='graphile_worker'::regnamespace
   AND c.relname IN ('_private_jobs','_private_tasks','_private_job_queues','_private_known_crontabs')
)
SELECT
 (SELECT nspowner=current_user::regrole AND NOT has_schema_privilege('rakazo_app',oid,'CREATE')
    FROM pg_namespace WHERE nspname='graphile_worker')
 AND (SELECT count(*)=20 AND count(DISTINCT id)=20 AND min(id)=1 AND max(id)=20
        AND bool_and(id BETWEEN 1 AND 20) FROM graphile_worker.migrations)
 AND (SELECT count(*)=4 AND count(DISTINCT relname)=4 AND bool_and(trusted IS TRUE) FROM policies)
 AND (SELECT count(DISTINCT proname)=3 FROM pg_proc
        WHERE pronamespace='graphile_worker'::regnamespace
        AND proname IN ('add_job','add_jobs','remove_job') AND proowner=current_user::regrole
        AND has_function_privilege('rakazo_app',oid,'EXECUTE'))
 AND NOT EXISTS(SELECT FROM graphile_worker._private_jobs) AS ready;
