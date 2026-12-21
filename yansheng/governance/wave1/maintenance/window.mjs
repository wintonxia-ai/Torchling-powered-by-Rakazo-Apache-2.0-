import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { check } from "../acl/local.mjs";
import { applyWindow, parseWindow } from "./batch.mjs";

// This is the only deployment entry point. Never fall back to PG* connection
// defaults, use a pool, infer the target, or import a clone-specific runner.
async function main() {
  const options = parseWindow(process.argv.slice(2));
  const require = createRequire(new URL("../../../../packages/db/package.json", import.meta.url));
  const cfg = createRequire(import.meta.url)("../../../../../.local.json");
  const u = new URL(cfg.DATABASE_MIGRATION_URL);
  check(
    ["postgres:", "postgresql:"].includes(u.protocol) &&
      u.hostname === "127.0.0.1" &&
      u.port === "55434" &&
      u.username === "tlowner" &&
      u.password &&
      u.pathname === "/torchling3",
    "expected the approved local owner configuration",
  );
  const { Client } = require("pg");
  const client = new Client({
    database: "torchling3",
    host: "127.0.0.1",
    port: 55434,
    user: "tlowner",
    password: decodeURIComponent(u.password),
    ssl: false,
    connectionTimeoutMillis: 5000,
    application_name: "torchling_offline_window",
    options:
      "-c search_path=pg_catalog,pg_temp -c lock_timeout=2s -c statement_timeout=30s" +
      (options.mode === "preview" ? " -c default_transaction_read_only=on" : ""),
  });
  try {
    await client.connect();
    const result = await applyWindow(client, process.argv.slice(2), (row) =>
      console.log(JSON.stringify(row)),
    );
    console.log(JSON.stringify(result));
  } finally {
    await client.end();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await main().catch((error) => {
    console.error("Maintenance refused", error.wave1 ?? "offline checks or transaction failed");
    process.exitCode = 1;
  });
}
