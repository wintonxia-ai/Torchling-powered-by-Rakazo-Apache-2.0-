import { session } from "../wave1/acl/local.mjs";
import { check } from "../wave1/rehearsal/clone.mjs";

const tables = [
  "appointment_audit",
  "appointments",
  "dm_review_scope",
  "principals",
  "project_sources",
  "rakazo_organization_binding",
  "router_plans",
];
export async function access({ name, report }) {
  const result = {
    when: "after second members, archive and seeds, before startup",
    tables: [],
    denials: 0,
  };
  report.access = result;
  await session(name, true, async (c) => {
    const {
      rows: [role],
    } = await c.query(`SELECT current_user AS login,session_user=current_user AS direct,
  d.oid,r.rolsuper AS superuser,r.rolbypassrls AS bypass,r.rolcreaterole AS create_role,
  EXISTS(SELECT FROM pg_auth_members WHERE member=r.oid) AS memberships,
  current_setting('server_version_num')::integer AS pg,
  current_setting('row_security') AS row_security,
  current_setting('transaction_read_only')='off' AS writable,
  has_schema_privilege('torchling_governance','USAGE') AS schema_usage,
  has_schema_privilege('torchling_governance','CREATE') AS schema_create,
  inet_client_addr()='127.0.0.1' AND inet_server_addr()='127.0.0.1' AND inet_server_port()=55434 AS local
 FROM pg_roles r JOIN pg_database d ON d.datname=current_database()
 WHERE r.rolname=current_user`);
    check(
      role?.login === "rakazo_app" &&
        role.direct &&
        role.local &&
        role.oid === report.clone.oid &&
        role.pg === report.source.version &&
        role.writable &&
        role.schema_usage &&
        !role.schema_create &&
        !role.superuser &&
        !role.bypass &&
        !role.memberships &&
        !role.create_role &&
        role.row_security === "on",
      "database login",
    );
    result.role = role;
    for (const table of tables) {
      const relation = `torchling_governance.${table}`;
      const {
        rows: [snapshot],
      } = await c.query(
        `SELECT cl.relname AS name,
  cl.relowner::regrole::text AS owner, cl.relrowsecurity AS rls,cl.relforcerowsecurity AS forced,
  (SELECT count(*)::int FROM pg_policy WHERE polrelid=cl.oid) AS policies,
  has_table_privilege(cl.oid,'SELECT') AS select_table,
  has_table_privilege(cl.oid,'INSERT') AS insert_table,
  has_table_privilege(cl.oid,'UPDATE') AS update_table,
  has_table_privilege(cl.oid,'DELETE') AS delete_table,
  has_any_column_privilege(cl.oid,'SELECT') AS select_column,
  has_any_column_privilege(cl.oid,'INSERT') AS insert_column,
  has_any_column_privilege(cl.oid,'UPDATE') AS update_column,
  has_any_column_privilege(cl.oid,'REFERENCES') OR has_table_privilege(cl.oid,'TRIGGER,TRUNCATE') AS other,
  (SELECT attname FROM pg_attribute WHERE attrelid=cl.oid AND attnum>0 AND NOT attisdropped
   AND attgenerated='' AND attidentity='' ORDER BY attnum LIMIT 1) AS probe
 FROM pg_class cl WHERE cl.oid=$1::regclass AND cl.relkind='r'`,
        [relation],
      );
      check(
        snapshot?.name === table && /^[a-z][a-z0-9_]*$/.test(snapshot.probe),
        "real table and ordinary column",
      );
      const col = `"${snapshot.probe}"`;
      const record = { snapshot, results: {} };
      result.tables.push(record);
      // Each operation addresses just this relation. Avoid dependencies on SELECT for
      // writes, foreign keys, sequences and any business rows, even if a grant drifts.
      for (const [op, sql] of Object.entries({
        SELECT: `SELECT ${col} FROM ${relation} WHERE false`,
        INSERT: `INSERT INTO ${relation} (${col}) SELECT NULL WHERE false`,
        UPDATE: `UPDATE ${relation} SET ${col}=NULL WHERE false`,
        DELETE: `DELETE FROM ${relation} WHERE false`,
      })) {
        await c.query("BEGIN READ WRITE");
        let rejection;
        try {
          await c.query(sql);
        } catch (e) {
          const target = e.message.split(/[^A-Za-z0-9_]+/).includes(table);
          rejection = { sqlstate: e.code, routine: e.routine, target };
        } finally {
          const rolled = await c.query("ROLLBACK");
          check(rolled.command === "ROLLBACK", "probe rollback");
        }
        record.results[op] = { sql, ...rejection, rolledBack: true };
        check(
          rejection?.sqlstate === "42501" &&
            rejection.target &&
            rejection.routine === "aclcheck_error",
          `table denial ${table} ${op}`,
        );
        result.denials++;
      }
      check(
        Object.entries(snapshot).every(
          ([key, value]) => !(/_table$|_column$|^other$/.test(key) && value),
        ),
        "unexpected direct grant",
      );
    }
  });
  check(result.denials === 28, "all direct operations");
}
