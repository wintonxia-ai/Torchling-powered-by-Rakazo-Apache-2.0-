import { check, verifyOwner } from "../wave1/acl/local.mjs";
import { scan } from "../wave1/maintenance/review.mjs";

export const baseline = "b51cf04da1a5476c46e1634aeef04d8b47cf6088ef805129ca359012ed1d3fef";
export const installed = "3640f0bb4e87250c46f4a6d751574749d2091aaffee5445282e3f3967f9ea6e5";

export async function identity(c, scope) {
  await verifyOwner(c, scope.db);
  const {
    rows: [r],
  } = await c.query(
    `SELECT d.oid=$1 AND d.datdba=current_user::regrole
 AND d.datcollate='C' AND d.datctype='C' AND d.encoding=6 AND NOT d.datistemplate
 AND inet_client_addr()='127.0.0.1'::inet
 AND EXISTS(SELECT FROM pg_namespace WHERE nspname='torchling_governance' AND nspowner=d.datdba)
 AND current_setting('session_replication_role')='origin'
 AND current_setting('row_security')='on'
 AND current_setting('check_function_bodies')='on'
 AND current_setting('standard_conforming_strings')='on' AS ok,
 $2::timestamptz <= clock_timestamp() AND clock_timestamp() < $3::timestamptz AS active,
 extract(epoch from pg_postmaster_start_time())::text AS started
 FROM pg_database d WHERE d.datname=current_database()`,
    [scope.oid, scope.from, scope.expires],
  );
  check(r?.ok, "unexpected deployment identity");
  check(r.active, "outside approved window");
  await c.query("SELECT pg_stat_clear_snapshot()");
  const { rowCount } =
    await c.query(`SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()
 UNION ALL SELECT FROM pg_prepared_xacts WHERE database=current_database()`);
  check(!rowCount, "exclusive window required");
  return r.started;
}

export async function prerequisite(c, sql) {
  const {
    rows: [r],
  } = await c.query(sql);
  check(r?.ready, "expected Graphile schema 1-20, four approved queue policies and zero jobs");
}

export async function inspect(c, scope, bundle) {
  const started = await identity(c, scope);
  await prerequisite(c, bundle.queue);
  const {
    rows: [r],
  } = await c.query(`SELECT
 (SELECT count(*)=1 AND bool_and(id='tl3-local') FROM public.organization)
 AND (SELECT count(*)>=13 AND bool_and(email IS NOT NULL AND email LIKE '%@example.invalid') FROM public."user")
 AND EXISTS(SELECT FROM pg_roles WHERE rolname='rakazo_app' AND rolcanlogin AND NOT
  (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication))
 AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member='rakazo_app'::regrole)
 AND NOT has_schema_privilege('rakazo_app','torchling_governance','CREATE')
 AND NOT has_schema_privilege('rakazo_app','public','CREATE')
 AND to_regclass('torchling_governance.wave1_scripted_archive') IS NULL
 AND to_regclass('torchling_governance.wave1_cutover') IS NULL
 AND to_regclass('torchling_governance.wave1_maintenance') IS NULL
 AND to_regprocedure('public.signal_lease_topic(text)') IS NOT NULL
 AND EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.bots'::regclass AND tgenabled='O'
      AND tgfoid='public.signal_bot_computer_change()'::regprocedure)
 AND NOT has_any_column_privilege('rakazo_app','torchling_governance.router_plans','SELECT,INSERT,UPDATE')
 AS ready`);
  check(r.ready, "expected pre-archive synthetic baseline");
  const {
    rows: [catalog],
  } = await c.query(bundle.catalog);
  check(
    (catalog.fingerprint === baseline && catalog.parts === 2766) ||
      (catalog.fingerprint === installed && catalog.parts === 2832),
    "unexpected governance or Graphile catalog",
  );
  await c.query(`SELECT torchling_governance.check_governance_access(),
 torchling_governance.check_workspace_reader(),torchling_governance.check_home_role()`);
  const proof = await scan(c, {
    db: scope.db,
    oid: scope.oid,
    kind: scope.profile,
    until: scope.from,
  });
  return {
    started,
    catalog,
    source: proof.digest,
    reviewed: proof.review,
    count: proof.seqs.length,
  };
}

// Fail fast on actual writers; independent operator isolation is still required.
// Locks are transaction-scoped and never terminate a competing session.
export async function lockInputs(c) {
  await c.query(`LOCK TABLE graphile_worker.migrations,graphile_worker._private_jobs,
 graphile_worker._private_tasks,graphile_worker._private_job_queues,graphile_worker._private_known_crontabs,
 torchling_governance.bot_dm_turn,torchling_governance.bot_dm,torchling_governance.engineering_requests,
 torchling_governance.task_delegations,torchling_governance.router_plans,torchling_governance.public_bot_catalog,
 public.runs,public.spaces,public.bots,public."user",public.member,public.organization
 IN EXCLUSIVE MODE NOWAIT`);
}
