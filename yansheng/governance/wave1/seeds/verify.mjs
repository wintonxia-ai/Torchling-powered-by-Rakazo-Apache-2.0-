// Run from dev with node --import tsx yansheng/governance/wave1/seeds/verify.mjs.
// Never take a database name here. Only the disposable fixture owns these changes.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { installTorchlingRouter } from "../../../router/install.mjs";
import { withClone } from "../acl/fixture.mjs";
import { check, fail, session } from "../acl/local.mjs";
import { verifiedGuide } from "./guide-asset.mjs";
import { verifyGuides } from "./guide-checks.mjs";
import { seedWave1Builtins } from "./seed.mjs";
import { adapters, db } from "./test-workspace.mjs";

const { routerVersion, builtinVersion, compileRouter, skillReadFromTool } = adapters;
const { Prisma, skillEngineeringGuide } = db;
const sha = (text) => createHash("sha256").update(text).digest("hex");
const read = (name) => readFile(new URL(name, import.meta.url), "utf8");
const { guide, guideDigest } = await verifiedGuide();
const source = (await read("../../../router/torchling-v0.1.mjs")).replaceAll("\r\n", "\n");
const method = skillEngineeringGuide(guide);
const input = { name: "torchling/skill-engineering" };

// Use the existing PG client for Prisma's parameterized raw statements so that
// the app's RLS context and the read use exactly the same connection.
function reader(client) {
  return {
    async $queryRaw(strings, ...params) {
      const { text, values } = Prisma.sql(strings, ...params);
      return (await client.query(text, values)).rows;
    },
  };
}

async function counts(client) {
  const {
    rows: [row],
  } = await client.query(`
    SELECT (SELECT count(*)::int FROM torchling_governance.router_versions) AS routers,
           (SELECT count(*)::int FROM torchling_governance.skill_center_guides) AS guides`);
  return row;
}

async function verifyRouter(client, org) {
  const row = await routerVersion(reader(client), org, builtinVersion);
  check(row?.source === source && row.digest === sha(source), "router source or digest");
  const plugin = compileRouter(row.source);
  check(plugin.digest === row.digest && plugin.version === builtinVersion, "router compilation");
  check(plugin.route({ mode: "DIRECT", confidence: 0.5 }) === "CLARIFY", "router decision");
  check(plugin.route({ mode: "DIRECT", confidence: 0.8 }) === "DIRECT", "router direct");
}

async function verifyReads(db, home, stage, expected) {
  await session(db, true, async (client) => {
    await client.query("BEGIN READ ONLY");
    try {
      await client.query(
        `SELECT set_config('app.space_id',$1,true),set_config('app.user_id',$2,true),
                set_config('app.rls_bypass','off',true)`,
        [home.spaceId, home.userId],
      );
      const trace = { runId: "seed-verification", botId: home.botId };
      const scope = { userId: home.userId, spaceId: home.spaceId };
      const api = reader(client);
      const call = (owner, context) => skillReadFromTool(api, owner, input, context, true);
      const result = await call(scope, trace);
      check(result.name === input.name && result.content === expected, stage);
      const attempts = [
        () => call({ ...scope, userId: "wrong-user" }, trace),
        () => call({ ...scope, spaceId: "wrong-space" }, trace),
        () => call(scope, { ...trace, botId: "wrong-bot" }),
        () => call(scope, undefined),
        async () => {
          process.env.TORCHLING_COMPANY_WORKSPACE_ORG = "wrong-org";
          try {
            return await call(scope, trace);
          } finally {
            process.env.TORCHLING_COMPANY_WORKSPACE_ORG = home.org;
          }
        },
      ];
      for (const attempt of attempts) {
        const denied = await attempt();
        check(denied.error && !("content" in denied), "out-of-scope read");
      }
      console.log(stage, {
        sha256: sha(result.content),
        bytes: Buffer.byteLength(result.content),
        denied: attempts.length,
      });
      if (stage === "seeded" && process.argv.includes("--runtime")) {
        await verifyRouter(client, home.org);
        console.log("application router read and compile passed");
      }
    } finally {
      await client.query("ROLLBACK");
    }
  });
}

async function verify(db) {
  if (process.argv.includes("--runtime")) {
    const { queue } = await import("../acl/queue.mjs");
    await queue(db);
    await session(db, false, async (client) => {
      await client.query("SELECT set_config('wave1.target_db',$1,false)", [db]);
      await client.query(await read("../acl/01-runtime.sql"));
    });
  }
  await session(db, false, async (client) => {
    assert.deepEqual(await counts(client), { routers: 0, guides: 0 });
    const {
      rows: [home],
    } = await client.query(`
      SELECT h.org,h.uid AS "userId",h.space AS "spaceId",b.id AS "botId"
      FROM torchling_governance.personal_workspaces h
      JOIN public.bots b ON b.id=h.main_bot AND b."spaceId"=h.space AND b."userId"=h.uid
      WHERE b."archivedAt" IS NULL AND NOT ('skill_read'=ANY(b."disabledBuiltinTools"))
      ORDER BY h.space LIMIT 1`);
    check(home, "expected synthetic private home");
    process.env.NODE_ENV = "test";
    process.env.TORCHLING_ISOLATED_DRAFTS = "1";
    process.env.TORCHLING_COMPANY_WORKSPACE_ORG = home.org;
    const seed = () => seedWave1Builtins(client, db, home.org);
    await verifyReads(db, home, "missing", method);
    await assert.rejects(seedWave1Builtins(client, "torchling_seed_ffffffffffff"), /identity/);
    await assert.rejects(seedWave1Builtins(client, db, "unregistered"), /registered company/);
    for (const inserted of [1, 0]) {
      const result = await seed();
      assert.deepEqual(result, {
        routerDigest: sha(source),
        routerInserted: inserted,
        guideDigest,
        guideInserted: inserted,
      });
      const totals = await counts(client);
      assert.deepEqual(totals, { routers: 1, guides: 1 });
      const {
        rows: [row],
      } = await client.query(
        `SELECT digest,encode(sha256(convert_to(content,'UTF8')),'hex') AS actual
         FROM torchling_governance.skill_center_guides WHERE org=$1`,
        [home.org],
      );
      check(row.digest === guideDigest && row.actual === sha(guide), "guide hash");
      await verifyRouter(client, home.org);
      console.log("verified", result, totals);
    }
    await verifyReads(db, home, "seeded", method);
    await verifyGuides(client, db, home, method, "upgrade");
    for (let i = 0; i < 2; i++) {
      const result = await installTorchlingRouter(client);
      check(result.routerInserted === 0 && result.routerDigest === sha(source), "router reinstall");
    }
    console.log("router installer twice passed");
    await client.query(
      "DELETE FROM torchling_governance.skill_center_guides WHERE org=$1 AND digest=$2",
      [home.org, guideDigest],
    );
    const custom = "local method\n";
    await client.query(
      `INSERT INTO torchling_governance.skill_center_guides(org,digest,title,content,imported_at)
       VALUES ($1,$2,'local',$3,'2020-01-01')`,
      [home.org, sha(custom), custom],
    );
    await client.query(
      `INSERT INTO torchling_governance.router_versions(org,version,source,digest)
       VALUES ($1,'9.9',$2,$3)`,
      [home.org, custom, sha(custom)],
    );
    const parallel = await Promise.allSettled([
      seed(),
      session(db, false, (other) => seedWave1Builtins(other, db)),
    ]);
    const inserts = parallel.map((result) => {
      if (result.status === "rejected") throw result.reason;
      return result.value.guideInserted;
    });
    assert.deepEqual(inserts.sort(), [0, 1]);
    console.log("two concurrent installs inserted one guide");
    assert.deepEqual(await counts(client), { routers: 2, guides: 2 });
    const local = await routerVersion(reader(client), home.org, "9.9");
    check(local.source === custom && local.digest === sha(custom), "custom router preserved");
    await verifyReads(db, home, "custom", skillEngineeringGuide(custom));
    await client.query(
      "UPDATE torchling_governance.router_versions SET source='conflict' WHERE org='' AND version='0.1'",
    );
    await assert.rejects(seed(), /different source or digest/);
    await assert.rejects(installTorchlingRouter(client), /different source or digest/);
    check(
      (await routerVersion(reader(client), home.org, builtinVersion)).source === "conflict",
      "router conflict",
    );
    await client.query(
      "DELETE FROM torchling_governance.router_versions WHERE org='' AND version='0.1'",
    );
    await client.query(
      "UPDATE torchling_governance.skill_center_guides SET content='conflict' WHERE org=$1 AND digest=$2",
      [home.org, guideDigest],
    );
    await assert.rejects(seed(), /content or digest conflict/);
    assert.deepEqual(await counts(client), { routers: 1, guides: 2 });
    console.log("custom preservation, conflict rejection and atomic rollback passed");
    await client.query(
      "DELETE FROM torchling_governance.skill_center_guides WHERE org=$1 AND digest=$2 AND content='conflict'",
      [home.org, guideDigest],
    );
    await seed();
    await verifyGuides(client, db, home, method, "scope");
  });
}

await withClone(verify).catch(fail);
