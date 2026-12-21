import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { env } from "node:process";
import { pathToFileURL } from "node:url";
import type { Pool, PoolClient } from "../../../packages/db/src/index.js";

// Resolve the workspace's existing driver without installing a script dependency.
const driver = createRequire(new URL("../../../packages/db/package.json", import.meta.url))(
  "pg",
) as { Pool: new (config: { connectionString: string }) => Pool };
const roots = `SELECT org,space_id,id,thread_id,message_id,
 CASE WHEN left(thread_id,4)='tlt_' THEN 'managed_group' ELSE 'native_group' END origin_kind
 FROM torchling_governance.work_orders WHERE thread_id IS NOT NULL`;
export async function backfill(tx: PoolClient, apply: boolean) {
  await tx.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
  try {
    await tx.query("SET LOCAL lock_timeout='4s'");
    const identity = await tx.query(
      "SELECT rolbypassrls AND NOT rolsuper AND current_user='tl_stage_a_backfill' AS allowed FROM pg_roles WHERE rolname=current_user",
    );
    if (!identity.rows[0]?.allowed)
      throw new Error("An isolated backfill role with full row visibility is required");
    // The deployment window stops writers. Serialize maintenance invocations
    // without requiring UPDATE on the two legacy sources just to lock them.
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('w5:backfill',0))");
    const { rows: conflicts } = await tx.query(`SELECT org,origin_kind,thread_id,message_id,
 json_agg(json_build_object('spaceId',space_id,'workId',id) ORDER BY space_id,id) AS roots
 FROM (${roots}) r GROUP BY org,origin_kind,thread_id,message_id HAVING count(*)>1 ORDER BY org,origin_kind,thread_id,message_id`);
    if (conflicts.length) {
      await tx.query("ROLLBACK");
      return { applied: false, conflicts };
    }
    const counts: Record<string, number> = {};
    for (const type of ["goal", "task"] as const) {
      const source = type === "task" ? "work_orders" : "goals",
        actor = type === "task" ? "creator_id" : "owner_id",
        prefix = type === "task" ? "T-" : "G-";
      const inserted = await tx.query(
        `WITH numbered AS (
 SELECT w.org,w.space_id,w.id,w.${actor} actor, (greatest(coalesce(c.next_serial-1,0),coalesce(r.high,0))+
 row_number() OVER(PARTITION BY w.org ORDER BY w.created_at,w.id))::int AS n
 FROM torchling_governance.${source} w LEFT JOIN torchling_governance.a_w5_serial_counters c ON c.org=w.org AND c.object_type=$1
 LEFT JOIN (SELECT org,max(serial_no) high FROM torchling_governance.a_w5_serial_registry WHERE object_type=$1 GROUP BY org) r ON r.org=w.org
 WHERE NOT EXISTS(SELECT FROM torchling_governance.a_w5_serial_registry x WHERE x.org=w.org AND x.object_type=$1 AND x.object_id=w.id))
 INSERT INTO torchling_governance.a_w5_serial_registry(id,org,space_id,object_type,serial_no,display_code,object_id,status,allocated_by)
 SELECT gen_random_uuid(),org,space_id,$1,n,$2||lpad(n::text,greatest(3,length(n::text)),'0'),id,'active',actor FROM numbered`,
        [type, prefix],
      );
      counts[type] = inserted.rowCount ?? 0;
    }
    const ext =
      await tx.query(`INSERT INTO torchling_governance.a_w5_work_extensions(org,space_id,work_id,serial_no,task_no,origin_kind,is_group_root,origin_thread_id,origin_message_id,assigned_user_id)
 SELECT w.org,w.space_id,w.id,s.serial_no,s.display_code,coalesce(g.origin_kind,'manual'),g.id IS NOT NULL,w.thread_id,w.message_id,w.creator_id
 FROM torchling_governance.work_orders w JOIN torchling_governance.a_w5_serial_registry s
 ON s.org=w.org AND s.space_id=w.space_id AND s.object_type='task' AND s.object_id=w.id
 LEFT JOIN (${roots}) g ON g.id=w.id WHERE NOT EXISTS(SELECT FROM torchling_governance.a_w5_work_extensions e WHERE e.work_id=w.id)`);
    counts.extensions = ext.rowCount ?? 0;
    await tx.query(`INSERT INTO torchling_governance.a_w5_serial_counters AS c(org,object_type,next_serial)
 SELECT org,object_type,max(serial_no)+1 FROM torchling_governance.a_w5_serial_registry GROUP BY org,object_type
 ON CONFLICT(org,object_type) DO UPDATE SET next_serial=excluded.next_serial,updated_at=clock_timestamp() WHERE c.next_serial<excluded.next_serial`);
    const missing =
      await tx.query(`SELECT id FROM torchling_governance.work_orders w WHERE NOT EXISTS(SELECT FROM torchling_governance.a_w5_work_extensions e WHERE e.work_id=w.id AND e.org=w.org AND e.space_id=w.space_id)
 UNION ALL SELECT id FROM torchling_governance.goals g WHERE NOT EXISTS(SELECT FROM torchling_governance.a_w5_serial_registry s WHERE s.object_type='goal' AND s.org=g.org AND s.space_id=g.space_id AND s.object_id=g.id) LIMIT 1`);
    if (missing.rowCount) throw new Error("Registry mismatch");
    await tx.query(apply ? "COMMIT" : "ROLLBACK");
    return { counts, applied: apply, conflicts };
  } catch (error) {
    await tx.query("ROLLBACK");
    throw error;
  }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [mode, file, ...extra] = process.argv.slice(2);
  if (!mode || !["--dry-run", "--apply"].includes(mode) || extra.length)
    throw new Error("Use --dry-run or --apply [new-conflict-file.json]");
  const connectionString = env.W5_BACKFILL_DATABASE_URL;
  if (!connectionString)
    throw new Error("Set W5_BACKFILL_DATABASE_URL for a stopped-writer maintenance window");
  const pool = new driver.Pool({ connectionString });
  try {
    const tx = await pool.connect();
    try {
      const result = await backfill(tx, mode === "--apply");
      if (result.conflicts.length) {
        await writeFile(
          file ?? "w5-root-conflicts.json",
          JSON.stringify(result.conflicts, null, 2),
          { flag: "wx", mode: 0o600 },
        );
        process.exitCode = 2;
      }
      process.stdout.write(
        JSON.stringify({
          applied: result.applied,
          counts: result.counts,
          conflicts: result.conflicts.length,
        }) + "\n",
      );
    } finally {
      tx.release();
    }
  } finally {
    await pool.end();
  }
}
