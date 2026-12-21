-- Session-private, transaction-scoped proof. No persistent migration role or procedure.
-- Access only via the single owner connection after the independent window checks.
CREATE TEMP TABLE wave1_permit (
  slot boolean PRIMARY KEY CHECK(slot),
  profile text NOT NULL,
  target_name name NOT NULL,
  target_oid oid NOT NULL,
  proof_xid xid8 NOT NULL,
  opens timestamptz NOT NULL,
  closes timestamptz NOT NULL,
  step integer NOT NULL DEFAULT 0 CHECK (step BETWEEN 0 AND 6),
  digests text[] NOT NULL CHECK(cardinality(digests)=6)
) ON COMMIT DROP;
REVOKE ALL ON pg_temp.wave1_permit FROM PUBLIC, rakazo_app;

CREATE FUNCTION pg_temp.wave1_stage(position_no integer, payload text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $function$
DECLARE
  permit pg_temp.wave1_permit%ROWTYPE;
BEGIN
 SELECT * INTO STRICT permit FROM pg_temp.wave1_permit WHERE slot FOR UPDATE;
 IF NOT ((permit.profile='approved-window' AND permit.target_name='torchling3' AND permit.target_oid=16384)
      OR (permit.profile='snapshot-clone' AND permit.target_name ~ '^torchling_acl_[0-9a-f]{20}$' AND permit.target_oid>16384))
    OR NOT EXISTS (SELECT FROM pg_database WHERE datname=current_database() AND datname=permit.target_name
      AND oid=permit.target_oid AND datdba=current_user::regrole AND NOT datistemplate
      AND datcollate='C' AND datctype='C' AND encoding=6)
    OR current_user<>'tlowner' OR session_user<>current_user
    OR current_setting('server_version_num')::integer/10000<>15 OR pg_is_in_recovery()
    OR inet_client_addr() IS DISTINCT FROM '127.0.0.1'::inet OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR inet_server_port() IS DISTINCT FROM 55434
    OR (SELECT system_identifier FROM pg_control_system()) IS DISTINCT FROM 7718798608938556652
    OR permit.proof_xid IS DISTINCT FROM pg_current_xact_id_if_assigned()
    OR clock_timestamp()<permit.opens OR clock_timestamp()>=permit.closes
    OR position_no IS DISTINCT FROM permit.step+1 OR position_no>6
    OR payload IS NULL OR encode(sha256(convert_to(payload,'UTF8')),'hex') IS DISTINCT FROM permit.digests[position_no]
    OR NOT (SELECT count(*)=1 AND bool_and(id='tl3-local') FROM public.organization)
    OR NOT (SELECT count(*)>=13 AND bool_and(email IS NOT NULL AND email LIKE '%@example.invalid') FROM public."user")
    OR EXISTS(SELECT FROM graphile_worker._private_jobs)
 THEN RAISE EXCEPTION 'Wave 1 stage not authorized'; END IF;
 PERFORM pg_stat_clear_snapshot();
 IF EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid())
    OR EXISTS(SELECT FROM pg_prepared_xacts WHERE database=current_database())
 THEN RAISE EXCEPTION 'Wave 1 requires exclusivity'; END IF;
 -- Static, ordered, digest-checked payload. No SQL can be supplied on the command line.
 EXECUTE payload;
 UPDATE pg_temp.wave1_permit SET step=position_no WHERE slot;
END
$function$;
REVOKE ALL ON FUNCTION pg_temp.wave1_stage(integer,text) FROM PUBLIC,rakazo_app;
