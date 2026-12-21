import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { check, pgEnv, session } from "./local.mjs";

function pg(program, db, args, input) {
  const r = spawnSync("D:/Program Files/pg15/bin/" + program + ".exe", args, {
    env: pgEnv(db),
    input,
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  check(r.status === 0 && !r.error, program + " failed");
  return r.stdout;
}

export async function withClone(fn, { freshQueue = false } = {}) {
  const db = "torchling_acl_" + randomBytes(10).toString("hex");
  await session("postgres", false, async (admin) => {
    const {
      rows: [src],
    } = await admin.query(
      `SELECT oid=16384 AND datdba='tlowner'::regrole AND datcollate='C' AND datctype='C' AND encoding=6
 AND NOT EXISTS (SELECT FROM pg_database WHERE datname=$1) AS ok FROM pg_database WHERE datname='torchling3'`,
      [db],
    );
    check(src?.ok, "source identity");
    for (const tool of ["pg_dump", "pg_restore"])
      check(pg(tool, "postgres", ["--version"]).toString().includes(" 15."), "PG15 utilities");
    const dump = pg("pg_dump", "torchling3", [
      "-w",
      "-Fc",
      "--lock-wait-timeout=2s",
      ...(freshQueue ? ["-N", "graphile_worker"] : []),
    ]);
    check(dump.subarray(0, 5).toString() === "PGDMP", "snapshot");
    console.log("snapshot", dump.length, createHash("sha256").update(dump).digest("hex"));
    await admin.query(
      `CREATE DATABASE "${db}" TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C'`,
    );
    let oid;
    try {
      const {
        rows: [dst],
      } = await admin.query(
        "SELECT oid FROM pg_database WHERE datname=$1 AND datdba='tlowner'::regrole AND oid<>16384 AND datcollate='C' AND datctype='C' AND encoding=6",
        [db],
      );
      check(dst?.oid, "clone metadata");
      oid = dst.oid;
      console.log("clone", db, oid);
      pg("pg_restore", db, ["-w", "--single-transaction", "--exit-on-error", "-d", db], dump);
      dump.fill(0);
      await session(db, false, async (c) => {
        const {
          rows: [row],
        } = await c.query(
          `SELECT count(*)>=13 AND bool_and(email LIKE '%@example.invalid') AS ok FROM public."user"`,
        );
        check(row?.ok, "synthetic accounts");
      });
      await fn(db);
    } finally {
      // DROP without FORCE waits for normally closing sockets and never disconnects any user.
      const { rowCount } = await admin.query(
        "SELECT FROM pg_database WHERE oid=$1 AND datname=$2 AND datdba='tlowner'::regrole AND oid<>16384",
        [oid, db],
      );
      check(rowCount === 1, "clone cleanup guard");
      await admin.query(`DROP DATABASE "${db}"`);
      check(
        !(await admin.query("SELECT FROM pg_database WHERE oid=$1 OR datname=$2", [oid, db]))
          .rowCount,
        "clone removal",
      );
      console.log("removed", db);
    }
  });
}
