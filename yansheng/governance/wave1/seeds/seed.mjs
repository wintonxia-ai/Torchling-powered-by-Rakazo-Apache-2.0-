import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { seedTorchlingRouter } from "../../../router/install.mjs";
import { check, checkName, fail, session, verifyOwner } from "../acl/local.mjs";
import releases from "./guide-releases.json" with { type: "json" };

async function seedGuide(client, org) {
  const file = new URL("../../../skills/catalog.v1.json", import.meta.url);
  const { guide, guideDigest } = JSON.parse(await readFile(file, "utf8"));
  check(
    typeof guide === "string" &&
      guide.trim() &&
      releases.digests.at(-1) === guideDigest &&
      createHash("sha256").update(guide).digest("hex") === guideDigest,
    "invalid skill engineering snapshot",
  );
  // Serialize with import-catalog.mjs. Preserve the real import time. Both readers
  // distinguish reviewed releases from local methods by verified content.
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtextextended('torchling-skill-catalog-import',0))",
  );
  const result = await client.query(
    `INSERT INTO torchling_governance.skill_center_guides(org,digest,title,content)
     SELECT $1,$2,$4,$3 WHERE NOT EXISTS (
       SELECT FROM torchling_governance.skill_center_guides WHERE org=$1 AND content=$3
     )
     ON CONFLICT(org,digest) DO NOTHING`,
    [org, guideDigest, guide, releases.title],
  );
  const { rows } = await client.query(
    `SELECT content=$3 AS identical FROM torchling_governance.skill_center_guides
     WHERE org=$1 AND digest=$2 FOR SHARE`,
    [org, guideDigest, guide],
  );
  check(rows[0]?.identical, "skill engineering content or digest conflict");
  return { guideInserted: result.rowCount, guideDigest };
}

export async function seedWave1Builtins(client, target, org) {
  checkName(target);
  await verifyOwner(client, target);
  await client.query("BEGIN");
  try {
    const { rows } = await client.query(
      `SELECT org FROM torchling_governance.company_workspaces
       WHERE $1::text IS NULL OR org=$1 LIMIT 2 FOR SHARE`,
      [org ?? null],
    );
    check(rows.length === 1 && rows[0].org, "expected one registered company");
    const router = await seedTorchlingRouter(client);
    const guide = await seedGuide(client, rows[0].org);
    await client.query("COMMIT");
    return { ...router, ...guide };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , target, org] = process.argv;
  await session(target, false, async (client) => {
    console.log(await seedWave1Builtins(client, target, org));
  }).catch(fail);
}
