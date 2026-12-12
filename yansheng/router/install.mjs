import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// Accept a live connection so migrations and the built-in source commit together.
export async function installTorchlingRouter(client) {
  const source = await readFile(new URL("./torchling-v0.1.mjs", import.meta.url), "utf8");
  const digest = createHash("sha256").update(source.replaceAll("\r\n", "\n")).digest("hex");
  const sql = await readFile(new URL("./schema.sql", import.meta.url), "utf8");
  await client.query("BEGIN");
  try {
    await client.query(sql);
    const result = await client.query(
      `INSERT INTO torchling_governance.router_versions(org,version,source,digest) VALUES('','0.1',$1,$2)
       ON CONFLICT(org,version) DO UPDATE SET source=excluded.source WHERE router_versions.digest=excluded.digest`,
      [source.replaceAll("\r\n", "\n"), digest],
    );
    if (result.rowCount !== 1) throw Error("Torchling V0.1 was already registered with different source");
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (!process.env.DATABASE_URL) throw Error("Set DATABASE_URL to the target Torchling database");
  const { Client } = createRequire(new URL("../../packages/db/package.json", import.meta.url))("pg");
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try { await installTorchlingRouter(client); } finally { await client.end(); }
}
