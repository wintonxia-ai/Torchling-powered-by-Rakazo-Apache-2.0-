-- Online after step 529. Leave existing migration ledgers unchanged.
BEGIN;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '120s';
SET LOCAL search_path = pg_catalog;
DO $upgrade$
BEGIN
  IF current_setting('server_version_num')::int / 10000 <> 15
    OR session_user <> 'tlowner' OR current_user <> 'tlowner'
    OR NOT pg_try_advisory_xact_lock(195326,681) THEN
    RAISE EXCEPTION 'Requires PG15, tlowner and an idle installation';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='rakazo_w5_schedule' AND NOT
       (rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication))
    OR EXISTS (SELECT FROM pg_auth_members WHERE member='rakazo_w5_schedule'::regrole)
    OR NOT pg_has_role('tl_w5_seal_session','rakazo_w5_schedule','MEMBER')
    OR NOT pg_has_role('tl_w5_seal_session','tl_w5_base','MEMBER')
    OR pg_has_role('rakazo_app','rakazo_w5_schedule','MEMBER') THEN
    RAISE EXCEPTION 'Unsafe W5 roles';
  END IF;
  IF NOT (SELECT count(*)=311 AND bool_and(relrowsecurity AND relforcerowsecurity)
          FROM pg_class WHERE relnamespace='torchling_governance'::regnamespace AND relkind IN ('r','p'))
    OR NOT (SELECT count(*)=2 AND bool_and(relrowsecurity AND relowner='tlowner'::regrole)
            FROM pg_class WHERE oid IN ('public.member'::regclass,'public."user"'::regclass)) THEN
    RAISE EXCEPTION 'Check governance and membership RLS';
  END IF;
END
$upgrade$;

-- The grant predicate joins these columns as the specialist, not the pool base.
GRANT USAGE ON SCHEMA torchling_governance TO rakazo_w5_schedule;
GRANT SELECT ("organizationId", "userId", role) ON TABLE public.member TO rakazo_w5_schedule;
GRANT SELECT (id, "deactivatedAt") ON TABLE public."user" TO rakazo_w5_schedule;

-- evolution_legacy is permissive. Restrict both sides of the join independently.
DROP POLICY IF EXISTS narrow_w5_schedule ON public.member;
CREATE POLICY narrow_w5_schedule ON public.member AS RESTRICTIVE FOR SELECT TO rakazo_w5_schedule
 USING (current_setting('app.rls_bypass',true)='off'
   AND nullif(current_setting('app.space_id',true),'') IS NOT NULL
   AND "organizationId"=nullif(current_setting('app.org_id',true),'')
   AND "userId"=nullif(current_setting('app.user_id',true),'')
   AND role IN ('owner','admin','member'));
DROP POLICY IF EXISTS narrow_w5_schedule ON public."user";
CREATE POLICY narrow_w5_schedule ON public."user" AS RESTRICTIVE FOR SELECT TO rakazo_w5_schedule
 USING (current_setting('app.rls_bypass',true)='off'
   AND nullif(current_setting('app.space_id',true),'') IS NOT NULL
   AND id=nullif(current_setting('app.user_id',true),'')
   AND "deactivatedAt" IS NULL
   AND EXISTS (SELECT FROM public.member m
     WHERE m."organizationId"=nullif(current_setting('app.org_id',true),'')
       AND m."userId"="user".id AND m.role IN ('owner','admin','member')));

DO $verify$
BEGIN
  IF NOT (SELECT has_schema_privilege('rakazo_w5_schedule','torchling_governance','USAGE')
      AND NOT has_schema_privilege('rakazo_w5_schedule','torchling_governance','CREATE')
      AND bool_and(c.relrowsecurity
        AND NOT has_table_privilege('rakazo_w5_schedule',c.oid,'SELECT,DELETE,TRUNCATE,TRIGGER')
        AND NOT has_any_column_privilege('rakazo_w5_schedule',c.oid,'INSERT,UPDATE,REFERENCES')
        AND ARRAY(SELECT attname::text FROM pg_attribute
          WHERE attrelid=c.oid AND attnum>0 AND NOT attisdropped
            AND has_column_privilege('rakazo_w5_schedule',c.oid,attnum,'SELECT')
          ORDER BY attname COLLATE "C") = expected.columns
        AND EXISTS (SELECT FROM pg_policy WHERE polrelid=c.oid AND polname='narrow_w5_schedule'
          AND NOT polpermissive AND polcmd='r' AND polroles=ARRAY['rakazo_w5_schedule'::regrole::oid]))
      AS ready
    FROM (VALUES ('public.member'::regclass,ARRAY['organizationId','role','userId']),
                 ('public."user"'::regclass,ARRAY['deactivatedAt','id'])) AS expected(rel,columns)
    JOIN pg_class c ON c.oid=expected.rel) THEN
    RAISE EXCEPTION 'Unexpected schedule privileges or policies';
  END IF;
END
$verify$;
COMMIT;
