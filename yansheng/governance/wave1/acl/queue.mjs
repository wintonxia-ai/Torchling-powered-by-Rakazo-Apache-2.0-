import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { check, fail, ownerPool, session, verifyOwner } from "./local.mjs";

const require = createRequire(
  new URL("../../../../packages/adapters/package.json", import.meta.url),
);
const { makeWorkerUtils, Logger } = require("graphile-worker");

// No runner, worker, LISTEN loop or per-role provisioning. Refuse unreviewed upgrades.
export async function queue(db) {
  await session(db, false, async (c) => {
    const {
      rows: [row],
    } = await c.query(`SELECT to_regnamespace('graphile_worker') IS NULL AS fresh,
 (SELECT count(*)>=13 AND bool_and(email LIKE '%@example.invalid') FROM public."user") AS synthetic`);
    check(row.synthetic, "queue target");
    if (!row.fresh) await verifyQueue(c);
  });
  const pool = ownerPool(db);
  try {
    const client = await pool.connect();
    try {
      await verifyOwner(client, db);
    } finally {
      client.release();
    }
    const utils = await makeWorkerUtils({ pgPool: pool, logger: new Logger(() => () => {}) });
    try {
      await utils.migrate();
    } finally {
      await utils.release();
    }
    await verifyQueue(pool);
    console.log("Graphile schema 20 verified");
  } finally {
    await pool.end();
  }
}

async function verifyQueue(db) {
  const {
    rows: [row],
  } = await db.query(`SELECT count(*)=20 AND min(id)=1 AND max(id)=20 AND
 (SELECT nspowner='tlowner'::regrole FROM pg_namespace WHERE nspname='graphile_worker') AS ok
 FROM graphile_worker.migrations`);
  check(row?.ok, "expected Graphile migrations 1..20");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await queue(process.argv[2]).catch(fail);
