import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { multiPositionAfterTool as ex } from "@rakazo/contracts/stage-a/fixtures";
import { Client } from "pg";
import { bindSchedule } from "./repository.ts";

const { I1 } = JSON.parse(readFileSync(0, "utf8"));
const port = Number(process.argv[2]);
assert(Number.isInteger(port) && port > 1024 && ![55434, 54134, 56134, 53134].includes(port));
const client = () =>
  new Client({
    host: "127.0.0.1",
    port,
    user: "rakazo_app",
    database: "a3_test",
    connectionTimeoutMillis: 3000,
  });
const tx = client();
const ctx = ex.before;
const setup = async (conn) => {
  await conn.connect();
  await conn.query("BEGIN; SET LOCAL app.space_id='space'; SET LOCAL app.user_id='actor'");
  return bindSchedule(conn, ctx.scope);
};
try {
  const db = await setup(tx);
  const dims = ex.snapshot.personality;
  assert.equal(await db.currentMode(), null);
  const first = await db.appendMode(dims, ctx.identity, "0");
  assert.equal(first.rev, "1");
  assert.deepEqual((await db.currentMode()).dims, dims);
  await assert.rejects(() => db.appendMode(dims, ctx.identity, "0"), /Stale/);
  const text = JSON.stringify(ctx.position.six);
  const refs = {
    pin: ctx.position.primary,
    text: { ...ctx.identity, digest: createHash("sha256").update(text).digest("hex") },
    snapshot: first,
    attempt: "a1",
  };
  for (const phase of ["sent", "usage"]) {
    const observed = { phase, wireDigest: I1.observed.wireDigest };
    const view = {
      ...I1.record,
      metrics: { ...I1.record.metrics, cacheHitTokens: phase === "usage" ? 0 : null },
    };
    await db.appendTrace(ctx.trace, view, observed, refs);
    const [record] = await db.readTurn("turn", "R", async () => text, "I1");
    assert.equal(record.metrics.injectedText, text);
    assert.equal(record.metrics.cacheHitTokens, phase === "usage" ? 0 : null);
  }
  assert.equal((await db.readTurn("turn", "wrong", async () => text)).length, 0);
  await assert.rejects(() => db.readTurn("turn", "R", async () => "changed"), /Changed/);
  await tx.query("COMMIT");
  const append = async () => {
    const conn = client();
    try {
      const store = await setup(conn);
      const result = await store.appendMode(dims, ctx.identity, "1");
      await conn.query("COMMIT");
      return result.rev;
    } finally {
      await conn.end();
    }
  };
  const results = await Promise.allSettled([append(), append()]);
  assert.equal(results.filter((r) => r.status === "fulfilled" && r.value === "2").length, 1);
  assert.equal(
    results.filter(
      (r) =>
        r.status === "rejected" &&
        (r.reason.code === "23505" || String(r.reason).includes("Stale")),
    ).length,
    1,
  );
  process.stdout.write(
    JSON.stringify({
      modeRevisions: 2,
      competingWriters: 2,
      commitsAtRevision2: 1,
      tracePhases: 2,
      cacheZero: true,
      fragmentHash: true,
    }),
  );
} finally {
  await tx.end();
}
