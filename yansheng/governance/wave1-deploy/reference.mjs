import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { withClone } from "../wave1/acl/fixture.mjs";
import { check, fail, session } from "../wave1/acl/local.mjs";
import { queue } from "../wave1/acl/queue.mjs";
import { loadBundle, sha } from "./bundle.mjs";
import order from "./order.json" with { type: "json" };

// A separate, disposable reference restore runs the frozen clone scripts verbatim.
// There is no path from the maintenance launcher to this module.
export async function reference() {
  loadBundle();
  const report = { checks: [] };
  await withClone(async (db) => {
    check(/^torchling_acl_[a-f0-9]{20}$/.test(db), "reference clone");
    for (const pass of [0, 1, 2]) {
      if (pass) await queue(db);
      await session(db, false, async (c) => {
        const {
          rows: [row],
        } = await c.query(
          "SELECT oid FROM pg_database WHERE datname=current_database() AND oid>16384",
        );
        check(row?.oid && (!report.oid || report.oid === row.oid), "reference OID");
        report.oid = row.oid;
        if (pass)
          for (const item of order) {
            const file = new URL(`../wave1/${item.origin}`, import.meta.url);
            const raw = readFileSync(file, "utf8");
            check(sha(raw) === item.sourceSha256, "reference digest");
            await c.query(raw);
          }
        await c.query("BEGIN READ ONLY; SET LOCAL search_path=pg_catalog,pg_temp");
        const checkQueue = (
          await c.query(readFileSync(new URL("./sql/00-queue.sql", import.meta.url), "utf8"))
        ).rows[0];
        check(checkQueue.ready, "reference queue");
        const shape = (
          await c.query(readFileSync(new URL("./sql/catalog.sql", import.meta.url), "utf8"))
        ).rows[0];
        await c.query("ROLLBACK");
        report.checks.push(shape);
      });
    }
  });
  check(report.checks[1].fingerprint === report.checks[2].fingerprint, "unstable reference");
  return { ...report, removed: true };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await reference()
    .then((r) => console.log(JSON.stringify(r)))
    .catch(fail);
