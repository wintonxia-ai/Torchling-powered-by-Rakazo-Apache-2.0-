\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = pg_catalog, pg_temp;
WITH entries AS (
 SELECT t.relname AS relation, x.relname AS index_name, i.indisvalid, i.indisready, am.amname,
 pg_get_expr(i.indpred,i.indrelid) AS predicate, pg_get_indexdef(i.indexrelid) AS definition,
 ARRAY(SELECT pg_get_indexdef(i.indexrelid,k,true) FROM generate_series(1,i.indnkeyatts) k ORDER BY k) AS keys
 FROM pg_index i JOIN pg_class t ON t.oid=i.indrelid JOIN pg_class x ON x.oid=i.indexrelid
 JOIN pg_am am ON am.oid=x.relam
 WHERE t.relnamespace='torchling_governance'::regnamespace
 AND t.relname IN ('a_bot_torchlink_bindings','a_bot_external_outbox','a_w5_work_decisions')
)
SELECT e.*,keys[1]='host_bot_id' AND predicate IS NULL AND indisvalid AND indisready AND amname='btree' AS host_prefix,
 keys[1:3]=ARRAY['org_id','locked_until','seq'] AS lease_prefix,
 ARRAY(SELECT f.index_name FROM entries f WHERE f.relation=e.relation AND f.index_name<>e.index_name
  AND f.indisvalid AND f.indisready AND f.amname=e.amname AND f.predicate IS NOT DISTINCT FROM e.predicate
  AND f.keys[1:cardinality(e.keys)]=e.keys ORDER BY 1) AS covering_prefixes
FROM entries e ORDER BY relation,index_name;
COMMIT;
