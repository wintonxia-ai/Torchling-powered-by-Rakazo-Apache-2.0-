// Ordered installer for the organization structure SQL. It always applies
// torchling-org.sql first and org/torchling-org-departments.sql second, so the
// legacy org_view definition can never overwrite the department/business
// projection. Safe to run repeatedly (every script is transactional/idempotent).
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ORG_MIGRATIONS = [
  {
    order: 1,
    file: path.join(here, "..", "torchling-org.sql"),
    name: "yansheng/governance/torchling-org.sql",
  },
  {
    order: 2,
    file: path.join(here, "torchling-org-departments.sql"),
    name: "yansheng/governance/org/torchling-org-departments.sql",
  },
];

const { Client } = createRequire(new URL("../../../packages/db/package.json", import.meta.url))(
  "pg",
);
// biome-ignore lint/suspicious/noUndeclaredEnvVars: standalone migration CLI reads its connection URL directly, not through a Turborepo task.
const raw = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL;
const url = new URL(raw || "about:blank");
if (
  !["postgresql:", "postgres:"].includes(url.protocol) ||
  !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
  url.search
) {
  throw Error("请指定回环地址上的 PostgreSQL 迁移连接（DATABASE_MIGRATION_URL 或 DATABASE_URL）");
}

const roundsArg = process.argv.find((arg) => arg.startsWith("--rounds="));
const rounds = roundsArg ? Number(roundsArg.slice("--rounds=".length)) : 1;
if (!Number.isInteger(rounds) || rounds < 1 || rounds > 10) {
  throw Error("--rounds= expects an integer from 1 to 10");
}

const client = new Client({ connectionString: url.href });
try {
  await client.connect();
  await client.query("SELECT pg_advisory_lock(hashtext('torchling.org-structure.migrations'))");
  for (let round = 1; round <= rounds; round += 1) {
    console.log(`ROUND ${round} START ${new Date().toISOString()}`);
    for (const migration of ORG_MIGRATIONS) {
      const sql = await readFile(migration.file, "utf8");
      await client.query(sql);
      console.log(`APPLIED round=${round} order=${migration.order} ${migration.name}`);
    }
    const [{ def }] = (
      await client.query(
        "SELECT pg_get_functiondef('torchling_governance.org_view(text,text,boolean)'::regprocedure) AS def",
      )
    ).rows;
    const checks = {
      revision: def.includes("'revision'"),
      departmentId: def.includes("'departmentId'"),
      businessTitle: def.includes("'businessTitle'"),
      nodeAdd: Boolean(
        (
          await client.query(
            "SELECT to_regprocedure('torchling_governance.org_node_add(text,text,uuid,text,text,text,text,text,text)') IS NOT NULL AS ok",
          )
        ).rows[0].ok,
      ),
      nodeAdjust: Boolean(
        (
          await client.query(
            "SELECT to_regprocedure('torchling_governance.org_node_adjust(text,text,uuid,text,text,text,text,integer)') IS NOT NULL AS ok",
          )
        ).rows[0].ok,
      ),
      nodeDelete: Boolean(
        (
          await client.query(
            "SELECT to_regprocedure('torchling_governance.org_node_delete(text,text,uuid,text,integer)') IS NOT NULL AS ok",
          )
        ).rows[0].ok,
      ),
    };
    if (Object.values(checks).some((value) => !value)) {
      throw Error(
        `org_view overwritten or incomplete after round ${round}: ${JSON.stringify(checks)}`,
      );
    }
    console.log(`ROUND ${round} OK ${JSON.stringify(checks)} END ${new Date().toISOString()}`);
  }
} finally {
  await client
    .query("SELECT pg_advisory_unlock(hashtext('torchling.org-structure.migrations'))")
    .catch(() => {});
  await client.end();
}
