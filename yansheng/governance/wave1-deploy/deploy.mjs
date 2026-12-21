import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { check } from "../wave1/acl/local.mjs";
import { loadBundle } from "./bundle.mjs";
import { fixedWindow, parse } from "./migration.mjs";

async function main(args) {
  const options = parse(args);
  loadBundle();
  const require = createRequire(new URL("../../../packages/db/package.json", import.meta.url));
  const cfg = createRequire(import.meta.url)("../../../../.local.json");
  const url = new URL(cfg.DATABASE_MIGRATION_URL);
  check(
    ["postgres:", "postgresql:"].includes(url.protocol) &&
      url.username === "tlowner" &&
      url.password &&
      url.hostname === "127.0.0.1" &&
      url.port === "55434" &&
      url.pathname === "/torchling3",
    "local control profile required",
  );
  const { Client } = require("pg");
  const c = new Client({
    host: "127.0.0.1",
    port: 55434,
    database: "torchling3",
    user: "tlowner",
    ssl: false,
    password: decodeURIComponent(url.password),
    application_name: "torchling_wave1_deployment",
    connectionTimeoutMillis: 5000,
    options:
      "-c search_path=pg_catalog,pg_temp -c lock_timeout=2s -c statement_timeout=30s" +
      (options.mode === "preview" ? " -c default_transaction_read_only=on" : ""),
  });
  try {
    await c.connect();
    console.log(JSON.stringify(await fixedWindow(c, args)));
  } finally {
    await c.end();
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await main(process.argv.slice(2)).catch((error) => {
    console.error(
      "Deployment stopped",
      error.wave1 ?? "connection, configuration or transaction failed",
    );
    process.exitCode = 1;
  });
