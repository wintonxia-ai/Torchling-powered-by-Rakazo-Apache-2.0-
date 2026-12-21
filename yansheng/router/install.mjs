import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// The caller owns the transaction. A matching digest alone does not prove that the
// stored source is intact, and reinstalling a version must never rewrite history.
export async function seedTorchlingRouter(client) {
  const raw = await readFile(new URL("./torchling-v0.1.mjs", import.meta.url), "utf8");
  const source = raw.replaceAll("\r\n", "\n");
  const digest = createHash("sha256").update(source).digest("hex");
  const inserted = await client.query(
    `INSERT INTO torchling_governance.router_versions(org,version,source,digest)
     VALUES('','0.1',$1,$2) ON CONFLICT(org,version) DO NOTHING`,
    [source, digest],
  );
  const { rows } = await client.query(
    `SELECT source=$1 AND digest=$2 AS identical FROM torchling_governance.router_versions
     WHERE org='' AND version='0.1' FOR SHARE`,
    [source, digest],
  );
  if (!rows[0]?.identical)
    throw Error("Torchling V0.1 was already registered with different source or digest");
  return { routerInserted: inserted.rowCount, routerDigest: digest };
}

// Accept a live connection so migrations and the built-in source commit together.
export async function installTorchlingRouter(client) {
  const sql = await readFile(new URL("./schema.sql", import.meta.url), "utf8");
  await client.query("BEGIN");
  try {
    await client.query(sql);
    const result = await seedTorchlingRouter(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (!process.env.DATABASE_URL) throw Error("Set DATABASE_URL to the target Torchling database");
  const { Client } = createRequire(new URL("../../packages/db/package.json", import.meta.url))(
    "pg",
  );
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await installTorchlingRouter(client);
  } finally {
    await client.end();
  }
}
