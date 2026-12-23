import { env } from "node:process";
import { parseArgs } from "node:util";
import { tsImport } from "tsx/esm/api";

async function backfill() {
  const { values: v } = parseArgs({
    options: {
      database: { type: "string" },
      org: { type: "string" },
      space: { type: "string" },
      request: { type: "string" },
      "request-id": { type: "string" },
      "dry-run": { type: "boolean" },
      apply: { type: "boolean" },
    },
  });
  const request = v.request ?? v["request-id"];
  if (
    !v.database ||
    !v.org?.trim() ||
    !!v.space === !!request ||
    (v.request && v["request-id"]) ||
    !!v["dry-run"] === !!v.apply
  )
    throw Error("Invalid options");
  const url = new URL(env.DATABASE_MIGRATION_URL);
  if (
    !["postgresql:", "postgres:"].includes(url.protocol) ||
    decodeURIComponent(url.username) !== "tlowner" ||
    decodeURIComponent(url.pathname.slice(1)) !== v.database
  )
    throw Error("Wrong migration target");
  const { createDb } = await tsImport(
    "../../../packages/db/src/database/client.ts",
    import.meta.url,
  );
  const { runAsTenant } = await tsImport(
    "../../../packages/db/src/database/row-security.ts",
    import.meta.url,
  );
  const { provisionProject } = await tsImport(
    "../../../packages/db/src/spaces/company-workspace.ts",
    import.meta.url,
  );
  const { prisma, pool } = createDb(url.href);
  const rollback = new Error("Dry run");
  let summary;
  try {
    await runAsTenant({ spaceId: "", userId: "" }, () =>
      prisma.$transaction(
        async (tx) => {
          const [check] =
            await tx.$queryRaw`SELECT current_database() as db,current_user AS role,session_user as login`;
          if (check.db !== v.database || check.role !== "tlowner" || check.login !== check.role)
            throw Error("Target mismatch");
          const { disksAdded, membersAdded, botsAdded, conflicts } = await provisionProject(tx, {
            org: v.org,
            request,
            space: v.space,
            preview: !v.apply,
          });
          summary = {
            mode: v.apply ? "apply" : "dry-run",
            disksAdded,
            membersAdded,
            botsAdded,
            conflicts,
          };
          if (!v.apply) throw rollback;
        },
        { timeout: 30000 },
      ),
    );
  } catch (e) {
    if (e !== rollback) throw e;
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
  console.log(JSON.stringify(summary));
}
backfill().catch(() => {
  console.error(
    "项目补齐未完成。请检查迁移连接、治理身份、项目审批状态及参数 --database --org (--space 或 --request) (--dry-run 或 --apply)",
  );
  process.exitCode = 1;
});
