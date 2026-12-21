import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { cutover } from "./cutover.mjs";
import { withClone } from "./fixture.mjs";
import { check, fail, session } from "./local.mjs";
import { reviewedSources } from "./reviewed-sources.mjs";

// This test only supplies a synthetic review catalog to a separate ESM instance.
// The actual CLI and its source list remain unchanged and must reject this row.
async function withTestCatalog(source) {
  check(/^[0-9a-f]{64}$/.test(source), "fixture digest");
  const fixtureUrl = new URL("./cutover.mjs?wave1-synthetic", import.meta.url).href;
  const entries = [...reviewedSources, [source, "SYNTHETIC-CLONE-ONLY"]];
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === fixtureUrl && specifier === "./reviewed-sources.mjs") {
        const moduleText = "export const reviewedSources=" + JSON.stringify(entries);
        return {
          shortCircuit: true,
          url: "data:text/javascript," + encodeURIComponent(moduleText),
        };
      }
      return next(specifier, context);
    },
  });
  try {
    return (await import(fixtureUrl)).cutover;
  } finally {
    hook.deregister();
  }
}

await withClone(async (db) => {
  const run = (text, values = []) =>
    session(db, false, async (c) => (await c.query(text, values)).rows[0]);
  const stats = () =>
    run(`SELECT count(*) FILTER(WHERE state='pending')::int AS pending,
    md5(string_agg(seq||':'||state||':'||xmin::text,',' ORDER BY seq)) AS rev,
    md5(string_agg(to_jsonb(t)::text,',' ORDER BY seq)) AS complete FROM torchling_governance.bot_dm_turn t`);
  const until = new Date(Date.now() - 1000).toISOString();
  const current = await cutover(db, until);
  let tested = cutover;
  let extra = "15";
  if (current.verified === 12) {
    const row = await run(`WITH t AS (
    INSERT INTO torchling_governance.bot_dm_turn(conversation,nonce,prompt,created_at)
    SELECT conversation,gen_random_uuid(),'SYNTHETIC-CLONE-ONLY',timestamptz '2026-12-14 14:48:00.123456+00'
    FROM torchling_governance.bot_dm_turn WHERE seq=1 RETURNING seq,conversation,nonce,created_at,model_connection)
    SELECT t.seq,encode(sha256(convert_to(jsonb_build_array(d.org,d.id,d.bot,d.member_id,c.space,t.seq,
      t.conversation,t.nonce,t.model_connection,extract(epoch from t.created_at))::text,'UTF8')),'hex') AS source
    FROM t JOIN torchling_governance.bot_dm d ON d.id=t.conversation
    JOIN torchling_governance.public_bot_catalog c ON c.org=d.org AND c.bot=d.bot`);
    extra = row.seq;
    await assert.rejects(() => cutover(db, until), /ineligible/);
    tested = await withTestCatalog(row.source);
    console.log("snapshot 12 + 1 synthetic, normal CLI catalog refuses fixture");
  } else check(current.verified === 13, "unexpected live fixture count");
  const preview = await tested(db, until);
  check(preview.verified === 13 && preview.changed === 0, "verified thirteen");
  const update = (state) =>
    run("UPDATE torchling_governance.bot_dm_turn SET state=$1 WHERE seq=$2 RETURNING seq", [
      state,
      extra,
    ]);
  await update("failed");
  const reduced = await stats();
  check(reduced.pending === 12 && (await tested(db, until)).verified === 12, "eligible twelve");
  await assert.rejects(
    () => tested(db, until, "apply", preview.confirmation),
    /wrong confirmation/,
  );
  assert.deepEqual(await stats(), reduced);
  console.log("13 to 12 eligible, stale apply refused, unchanged", reduced.rev);
  await update("pending");
  await assert.rejects(
    () => tested(db, until, "apply", preview.confirmation),
    /wrong confirmation/,
  );
  const token = (await tested(db, until)).confirmation;
  const snapshot = await stats();
  for (const [mode, n] of [
    ["apply", 13],
    ["apply", 0],
    ["restore", 13],
    ["restore", 0],
  ]) {
    const result = await tested(db, until, mode, token);
    check(
      result.changed === n && (await stats()).pending === (mode === "apply" ? 0 : 13),
      "batch count",
    );
    console.log("13", mode, "changed", n);
  }
  check(snapshot.complete === (await stats()).complete, "exact restore");
  const again = (await tested(db, until)).confirmation;
  check((await tested(db, until, "apply", again)).changed === 13, "second approved batch");
  await run(`INSERT INTO torchling_governance.bot_dm_turn(conversation,nonce,prompt)
  SELECT conversation,gen_random_uuid(),'SYNTHETIC-NEW-PENDING' FROM torchling_governance.bot_dm_turn WHERE seq=1`);
  const newer = await stats();
  check(newer.pending === 1, "new pending");
  for (const mode of ["preview", "apply", "restore"]) {
    await assert.rejects(
      () => tested(db, until, mode, mode === "preview" ? undefined : again),
      /ineligible/,
    );
    assert.deepEqual(await stats(), newer);
  }
  check(
    (await run("SELECT count(*)::int AS n FROM torchling_governance.wave1_cutover")).n === 3,
    "three accepted events",
  );
  console.log(
    "post-apply fresh pending preserved, preview/apply/restore refused; pending 1, audit 3",
    newer.rev,
  );
}).catch(fail);
