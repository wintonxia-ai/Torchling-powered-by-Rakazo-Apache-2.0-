-- Comparable across independent restores. Do not expose definitions or row data.
-- Object identity uses names, never database-local OIDs, counters or timestamps.
WITH objects AS (
 SELECT c.oid,c.relname,c.relkind,c.relowner,
        -- On these pre-existing relations a dump omits the explicit, built-in
        -- owner-only ACL. Keep every other grant, including all column ACLs.
        CASE WHEN c.relnamespace='torchling_governance'::regnamespace
          AND c.relkind IN ('r','v')
          AND c.relname IN (
        'bot_device_binding',
        'bot_dm_review_log',
        'customer_audit',
        'customer_gate',
        'customer_record',
        'customer_scope',
        'device_binding_events',
        'directory_grant',
        'directory_grant_event',
        'directory_host_selection',
        'dm_review_scope',
        'execution_attempt',
        'execution_command',
        'execution_route',
        'group_bot_invite_grants',
        'group_member_bindings',
        'group_owner_recoveries',
        'org_transfer_events',
        'principals',
        'project_sources',
        'rakazo_organization_binding',
        'runtime_receipt',
        'work_review_events'
          ) AND c.relacl=pg_catalog.acldefault('r',c.relowner)
          THEN NULL ELSE c.relacl END AS relacl,
        c.relrowsecurity,c.relforcerowsecurity,
        c.relnamespace::regnamespace::text AS ns
 FROM pg_class c
 WHERE c.relnamespace IN ('torchling_governance'::regnamespace,'graphile_worker'::regnamespace)
 AND c.relkind IN ('r','v','p','S','m')
), parts(value) AS (
 SELECT jsonb_build_array('table',ns,relname,relkind,relowner::regrole::text,relrowsecurity,relforcerowsecurity,
     CASE WHEN relkind IN ('v','m') THEN pg_get_viewdef(oid) END,
     (SELECT jsonb_agg(entry::text ORDER BY entry::text) FROM unnest(relacl) entry))
 FROM objects
 UNION ALL
 SELECT jsonb_build_array('column',o.ns,o.relname,a.attname,format_type(a.atttypid,a.atttypmod),
     a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid),
     (SELECT jsonb_agg(entry::text ORDER BY entry::text) FROM unnest(a.attacl) entry))
 FROM objects o JOIN pg_attribute a ON a.attrelid=o.oid AND a.attnum>0 AND NOT a.attisdropped
 LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
 UNION ALL
 SELECT jsonb_build_array('function',p.oid::regprocedure::text,p.proowner::regrole::text,p.prosecdef,
     pg_get_functiondef(p.oid),(SELECT jsonb_agg(entry::text ORDER BY entry::text) FROM unnest(p.proacl) entry))
 FROM pg_proc p WHERE p.pronamespace IN ('torchling_governance'::regnamespace,'graphile_worker'::regnamespace)
 AND p.prokind IN ('f','p')
 UNION ALL
 SELECT jsonb_build_array('trigger',o.ns,o.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid))
 FROM objects o JOIN pg_trigger t ON t.tgrelid=o.oid AND NOT t.tgisinternal
 UNION ALL
 SELECT jsonb_build_array('constraint',o.ns,o.relname,c.conname,pg_get_constraintdef(c.oid))
 FROM objects o JOIN pg_constraint c ON c.conrelid=o.oid
 UNION ALL
 SELECT jsonb_build_array('index',o.ns,o.relname,pg_get_indexdef(i.indexrelid),i.indisvalid,i.indisready)
 FROM objects o JOIN pg_index i ON i.indrelid=o.oid
 UNION ALL
 SELECT jsonb_build_array('policy',o.ns,o.relname,p.polname,p.polcmd,p.polpermissive,
     (SELECT jsonb_agg(r::regrole::text ORDER BY r::regrole::text) FROM unnest(p.polroles) r),
     pg_get_expr(p.polqual,o.oid),pg_get_expr(p.polwithcheck,o.oid))
 FROM objects o JOIN pg_policy p ON p.polrelid=o.oid
)
SELECT encode(sha256(convert_to(jsonb_agg(value ORDER BY value::text COLLATE "C")::text,'UTF8')),'hex') AS fingerprint,
 count(*)::int AS parts FROM parts;
