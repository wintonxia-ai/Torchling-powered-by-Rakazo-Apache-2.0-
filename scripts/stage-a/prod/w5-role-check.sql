-- Safe before preparation, during overlap and after cutover.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path=pg_catalog;
SELECT current_database(), current_setting('server_version_num'), session_user, current_user;
SELECT rolname,rolcanlogin,rolinherit,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole,rolreplication
 FROM pg_roles WHERE rolname IN ('tl_w5_seal_session','tl_w5_base','rakazo_app',
    'rakazo_w5_seal_closer',
    'rakazo_w5_schedule',
    'rakazo_w5_goal_complete',
    'rakazo_w5_reminder_worker',
    'rakazo_w5_reminder_rebinder',
    'rakazo_w5_replan_coordinator') ORDER BY 1;
WITH RECURSIVE edges AS (
 SELECT r.oid AS root,r.oid AS node,ARRAY[r.rolname] AS path FROM pg_roles r
 WHERE r.rolname IN ('tl_w5_seal_session','tl_w5_base','rakazo_app')
 UNION ALL
 SELECT e.root,m.roleid,e.path||r.rolname FROM edges e
 JOIN pg_auth_members m ON m.member=e.node JOIN pg_roles r ON r.oid=m.roleid
 WHERE NOT r.rolname=ANY(e.path)
)
SELECT path,cardinality(path)=2 AS direct,m.grantor::regrole,m.admin_option,
 pg_has_role(root,node,'MEMBER') AS member,pg_has_role(root,node,'USAGE') AS usage
 FROM edges e JOIN pg_auth_members m ON m.roleid=e.node AND m.member=e.path[cardinality(path)-1]::regrole
 WHERE cardinality(path)>1 ORDER BY 1;
WITH principals AS (SELECT unnest(ARRAY['tl_w5_seal_session','tl_w5_base','rakazo_app']) AS principal),
 targets AS (SELECT unnest(ARRAY['tl_w5_seal_session','tl_w5_base','rakazo_app','rakazo_tl_outbox_worker',
    'rakazo_w5_seal_closer',
    'rakazo_w5_schedule',
    'rakazo_w5_goal_complete',
    'rakazo_w5_reminder_worker',
    'rakazo_w5_reminder_rebinder',
    'rakazo_w5_replan_coordinator']) AS target)
SELECT principal,target,a.oid IS NOT NULL AND b.oid IS NOT NULL AS present,
 m.member IS NOT NULL AS direct,pg_has_role(a.oid,b.oid,'MEMBER') AS member,
 pg_has_role(a.oid,b.oid,'USAGE') AS usage,m.admin_option
 FROM principals CROSS JOIN targets LEFT JOIN pg_roles a ON a.rolname=principal
 LEFT JOIN pg_roles b ON b.rolname=target LEFT JOIN pg_auth_members m ON m.member=a.oid AND m.roleid=b.oid
 WHERE principal<>target ORDER BY 1,2;
SELECT member::regrole,roleid::regrole,grantor::regrole,admin_option FROM pg_auth_members
 WHERE roleid IN (SELECT oid FROM pg_roles WHERE rolname IN ('tl_w5_base','tl_w5_seal_session',
    'rakazo_w5_seal_closer',
    'rakazo_w5_schedule',
    'rakazo_w5_goal_complete',
    'rakazo_w5_reminder_worker',
    'rakazo_w5_reminder_rebinder',
    'rakazo_w5_replan_coordinator')) ORDER BY 1,2;
COMMIT;
