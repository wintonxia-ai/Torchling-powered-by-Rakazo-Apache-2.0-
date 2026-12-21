import { createRequire } from "node:module";
import { join } from "node:path";
import { check, pgPort, root } from "./clone.mjs";

const { Client } = createRequire(join(root, "packages/db/package.json"))("pg");
const reads = {
  appointments: "SELECT id FROM torchling_governance.appointments WHERE false",
  appointment_audit: "SELECT trace_id FROM torchling_governance.appointment_audit WHERE false",
};
export async function directPrivileges({ one }) {
  const result = {};
  for (const table of Object.keys(reads)) {
    result[table] = await one(
      `select has_table_privilege('rakazo_app',$1,'SELECT') as whole,
        has_any_column_privilege('rakazo_app',$1,'SELECT') as any_column`,
      ["torchling_governance." + table],
    );
  }
  return result;
}
// Explicit, read-only negative checks run before the API starts. No request data
// is fetched and no error from a legitimate operation can count as a denial here.
export async function verifyAppointmentDenials({ url, name, report }) {
  const client = new Client({
    connectionString: url,
    options: "-c default_transaction_read_only=on",
    application_name: "wave1_negative",
    connectionTimeoutMillis: 5000,
  });
  await client.connect();
  try {
    const {
      rows: [identity],
    } = await client.query(
      `select current_database()=$1 and oid=$2::oid and current_user='rakazo_app'
      and not (select rolsuper or rolbypassrls from pg_roles where rolname=current_user)
      and current_setting('transaction_read_only')='on' and current_setting('server_version_num')::integer between 150000 and 159999
      and inet_server_addr()='127.0.0.1' and inet_client_addr()='127.0.0.1' and inet_server_port()=$3 as ok
      from pg_database where datname=current_database()`,
      [name, report.clone.oid, pgPort],
    );
    check(identity?.ok, "read denial role");
    report.expectedDirectDenials = {};
    for (const [name, sql] of Object.entries(reads)) {
      try {
        await client.query(sql);
        check(false, "unexpected appointment access");
      } catch (error) {
        if (error.code !== "42501") throw error;
        report.expectedDirectDenials[name] = error.code;
      }
    }
  } finally {
    await client.end();
  }
}
export async function appointmentViews({ http, asMember }, stage) {
  const path = "/api/v1/torchling/governance/appointments";
  const home = async () => {
    const data = await http(path);
    check(
      Array.isArray(data.subjects) && data.positions.length > 0 && Array.isArray(data.requests),
      "authorized appointment view",
    );
    return { positions: data.positions.length, subjects: data.subjects.length };
  };
  stage.admin = await home();
  for (const queue of ["pending", "processed"]) {
    const data = await http(path + "?queue=" + queue);
    check(Array.isArray(data.requests), "admin appointment queue");
  }
  await asMember(async () => {
    stage.member = await home();
    await http(path + "?queue=pending", undefined, { status: 403 });
  });
  stage.memberQueue = 403;
}
