import { readFileSync } from "node:fs";
import { appointmentReads, appointments } from "./appointment-checks.mjs";
import { archive, legacyArchive, rejectForeign } from "./archive-checks.mjs";
import { catalog } from "./catalog-checks.mjs";
import { withClone } from "./fixture.mjs";
import { check, fail, session } from "./local.mjs";
import { inventory, report } from "./matrix.mjs";
import { queue } from "./queue.mjs";
import { denied, runtime } from "./runtime-checks.mjs";

process.env.NODE_ENV = "test";
process.env.TORCHLING_ISOLATED_DRAFTS = "1";
process.env.TORCHLING_COMPANY_WORKSPACE_ORG = "tl3-local";
const runtimeSql = readFileSync(new URL("./01-runtime.sql", import.meta.url), "utf8");
const earlierSql = ["03-dispatch.sql", "04-publishing.sql", "05-appointments.sql"]
  .map((name) => readFileSync(new URL(name, import.meta.url), "utf8"))
  .join("\n");
const readsSql = readFileSync(new URL("./06-appointment-reads.sql", import.meta.url), "utf8");
const dispatchSql = earlierSql + "\n" + readsSql;
const sql = runtimeSql + "\n" + dispatchSql;
const collect = (db) => session(db, false, inventory);
async function verify() {
  await withClone(async (db) => {
    const before = await collect(db);
    await appointmentReads(db, "snapshot", true);
    let installed;
    await denied(
      () =>
        session(db, false, async (c) => {
          await c.query("SELECT set_config('wave1.target_db','wrong',false)");
          await c.query(sql);
        }),
      "P0001",
    );
    for (const round of [1, 2]) {
      await queue(db);
      await session(db, false, async (c) => c.query(sql));
      await session(db, false, async (c) => c.query(dispatchSql));
      await appointmentReads(db, "round " + round, false);
      const after = await collect(db);
      if (round === 1) {
        report(before, after);
        installed = JSON.stringify(after);
      } else check(JSON.stringify(after) === installed, "second install drift");
      console.log("pass", round);
    }
    await archive(db);
    await runtime(db);
    await appointments(db);
  });
  await withClone(async (db) => {
    await queue(db);
    const members = process.argv.includes("--members")
      ? readFileSync(new URL("../organization/01-members.sql", import.meta.url), "utf8")
      : "";
    await session(db, false, (c) => c.query([runtimeSql, earlierSql, members].join("\n")));
    await appointmentReads(db, members ? "05+members" : "05", true);
    await session(db, false, (c) => c.query([readsSql, sql, members].join("\n")));
    await appointmentReads(db, members ? "06+members" : "06", false);
    await catalog(db);
    await rejectForeign(db);
  });
  await withClone(async (db) => {
    await legacyArchive(db);
    await session(db, false, (c) => c.query(sql));
    await runtime(db);
  });
  await withClone(
    async (db) => {
      await session(db, false, async (c) =>
        check(
          (await c.query("SELECT to_regnamespace('graphile_worker') IS NULL AS fresh")).rows[0]
            .fresh,
          "empty Graphile schema",
        ),
      );
      await queue(db);
      await queue(db);
      await denied(() => session(db, false, (c) => c.query(sql)), "P0001");
      console.log("fresh Graphile installation x2, missing approved RLS refused");
    },
    { freshQueue: true },
  );
  console.log("verification complete");
}
await verify().catch((error) => {
  fail(error);
  const frame = error.stack
    ?.split("\n")
    .filter((l) => l.includes(" at ") && l.includes("acl/"))
    .map((l) => l.match(/[a-z-]+\.mjs:\d+:\d+/)?.[0])
    .filter(Boolean)
    .slice(0, 4);
  console.error(
    "location",
    frame,
    error.routine,
    error.table,
    error.meta?.driverAdapterError?.cause?.originalCode,
  );
});
