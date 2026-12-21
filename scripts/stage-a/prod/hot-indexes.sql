\set ON_ERROR_STOP on
-- Run using psql -X without -1. Abort on a conflicting name or invalid remnant.
-- D1b (lease expiry) and D1c (decision inbox) require isolated load tests first:
-- P95 or read blocks improve >=20%, write P95 regression <=10%, identical results.
SET lock_timeout = '3s';
SET search_path = pg_catalog, pg_temp;
SELECT pg_try_advisory_lock(hashtextextended('torchling:d1a',0)) AS acquired \gset
\if :acquired
\else
SELECT 1/0 AS d1a_already_running;
\endif
WITH targets(tab,name) AS (
 VALUES ('torchling_governance.a_bot_torchlink_bindings'::regclass,'a_bot_tl_bindings_host_idx'),
        ('torchling_governance.a_bot_external_outbox'::regclass,'a_bot_ext_outbox_host_idx')
), candidates AS (
 SELECT t.tab,t.name,x.relname, i.indisvalid, i.indisready,
    (i.indrelid=t.tab AND
     i.indisvalid AND i.indisready AND i.indislive AND i.indpred IS NULL AND
     am.amname='btree' AND a.attname='host_bot_id' AND a.attcollation=i.indcollation[0]
     AND op.opcdefault AND i.indnkeyatts>=1) AS usable,
    (i.indnatts=1 AND NOT i.indisunique AND i.indoption[0]=0) AS exact
 FROM targets t CROSS JOIN pg_class x
 LEFT JOIN pg_index i ON i.indexrelid=x.oid
 LEFT JOIN pg_am am ON am.oid=x.relam
 LEFT JOIN pg_opclass op ON op.oid=i.indclass[0]
 LEFT JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=i.indkey[0]
 WHERE x.relnamespace='torchling_governance'::regnamespace AND
 (x.relname=t.name OR i.indrelid=t.tab)
)
SELECT 1 / (count(*) FILTER (WHERE relname=name AND (usable AND exact) IS NOT TRUE)=0)::int AS valid_names,
 count(*) FILTER (WHERE usable AND name='a_bot_tl_bindings_host_idx')=0 AS create_bindings,
 count(*) FILTER (WHERE usable AND name='a_bot_ext_outbox_host_idx')=0 AS create_outbox
FROM candidates \gset
\if :create_bindings
CREATE INDEX CONCURRENTLY IF NOT EXISTS a_bot_tl_bindings_host_idx
 ON torchling_governance.a_bot_torchlink_bindings (host_bot_id);
\endif
\if :create_outbox
CREATE INDEX CONCURRENTLY IF NOT EXISTS a_bot_ext_outbox_host_idx
 ON torchling_governance.a_bot_external_outbox (host_bot_id);
\endif
WITH targets(tab,name) AS (
 VALUES ('torchling_governance.a_bot_torchlink_bindings'::regclass,'a_bot_tl_bindings_host_idx'),
        ('torchling_governance.a_bot_external_outbox'::regclass,'a_bot_ext_outbox_host_idx')
), candidates AS (
 SELECT t.tab,t.name,x.relname, i.indisvalid, i.indisready,
    (i.indrelid=t.tab AND
     i.indisvalid AND i.indisready AND i.indislive AND i.indpred IS NULL AND
     am.amname='btree' AND a.attname='host_bot_id' AND a.attcollation=i.indcollation[0]
     AND op.opcdefault AND i.indnkeyatts>=1) AS usable,
    (i.indnatts=1 AND NOT i.indisunique AND i.indoption[0]=0) AS exact
 FROM targets t CROSS JOIN pg_class x
 LEFT JOIN pg_index i ON i.indexrelid=x.oid
 LEFT JOIN pg_am am ON am.oid=x.relam
 LEFT JOIN pg_opclass op ON op.oid=i.indclass[0]
 LEFT JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=i.indkey[0]
 WHERE x.relnamespace='torchling_governance'::regnamespace AND
 (x.relname=t.name OR i.indrelid=t.tab)
)
SELECT 1 / (count(DISTINCT tab) FILTER (WHERE usable)=2 AND
 count(*) FILTER (WHERE relname=name AND (usable AND exact) IS NOT TRUE)=0)::int AS verified_prefixes,
 array_agg(relname ORDER BY relname) FILTER (WHERE usable) AS indexes,
 bool_and(indisvalid) FILTER (WHERE usable) AS indisvalid,
 bool_and(indisready) FILTER (WHERE usable) AS indisready
FROM candidates;
SELECT pg_advisory_unlock(hashtextextended('torchling:d1a',0));
RESET lock_timeout;
RESET search_path;
