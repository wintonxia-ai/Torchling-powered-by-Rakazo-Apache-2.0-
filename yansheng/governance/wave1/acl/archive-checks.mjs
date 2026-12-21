import { readFileSync } from "node:fs";
import { cutover } from "./cutover.mjs";
import { check, session } from "./local.mjs";

const legacy = readFileSync(new URL("./02-archive.sql", import.meta.url), "utf8");
async function refuse(fn, expected) {
  try {
    await fn();
  } catch (e) {
    if (e.wave1?.includes(expected) || e.code === expected) return;
    throw e;
  }
  check(false, "expected batch rejection");
}
const before = `SELECT count(*) FILTER(WHERE state='pending')::int AS pending,
  md5(string_agg(seq||':'||state||':'||xmin::text,',' ORDER BY seq)) AS revision,
  md5(string_agg(to_jsonb(t)::text,',' ORDER BY seq)) AS complete,
  md5(string_agg(to_jsonb(t)::text,',' ORDER BY seq) FILTER(WHERE seq IN(5,6))) AS others,
  to_regclass('torchling_governance.wave1_scripted_archive') IS NULL AS unmodified
  FROM torchling_governance.bot_dm_turn t`;
const stats = (db) => session(db, false, async (c) => (await c.query(before)).rows[0]);
const run = (db, text) => session(db, false, async (c) => c.query(text));
async function job(db, linked) {
  return session(db, true, async (c) =>
    c.query(
      linked
        ? `SELECT count(*) FROM graphile_worker.add_job('test-dm-turn','{}'::json,job_key:='wave1-linked')`
        : `SELECT count(*) FROM graphile_worker.add_job('test-generic','{}'::json,job_key:='wave1-unrelated')`,
    ),
  );
}
export async function archive(db) {
  const until = new Date(Date.now() - 1000).toISOString();
  const initial = await stats(db);
  check(initial.pending >= 12, "expected verified snapshot");
  const preview = await cutover(db, until);
  const token = preview.confirmation;
  check(preview.changed === 0 && preview.verified === initial.pending, "preview batch");
  await refuse(() => cutover(db, until, "apply", "0".repeat(64)), "wrong confirmation");
  await refuse(
    () => cutover(db, new Date(Date.parse(until) - 1).toISOString(), "apply", token),
    "wrong confirmation",
  );
  await refuse(() => cutover(db, "2026-12-14T10:00:00.000Z"), "ineligible");
  const {
    rows: [extra],
  } = await run(
    db,
    `INSERT INTO torchling_governance.bot_dm_turn(conversation,nonce,prompt)
   SELECT conversation,gen_random_uuid(),'wave1-test' FROM torchling_governance.bot_dm_turn WHERE seq=1 RETURNING seq`,
  );
  const expanded = await stats(db);
  for (const mode of ["preview", "apply"]) {
    await refuse(
      () =>
        session(db, false, async (c) => {
          if (mode === "apply") await c.query("select set_config('wave1.mode','apply',false)");
          await c.query(legacy);
        }),
      "P0001",
    );
    const now = await stats(db);
    check(now.unmodified && now.revision === expanded.revision, "legacy refusal without changes");
  }
  await refuse(() => cutover(db, until, "apply", token), "ineligible");
  await session(db, false, (c) =>
    c.query("UPDATE torchling_governance.bot_dm_turn SET state='failed' WHERE seq=$1", [extra.seq]),
  );
  // An application role holding any candidate prevents an apply. No waits or forced disconnects.
  await session(db, true, async (c) => {
    await c.query("BEGIN");
    await c.query("SELECT seq FROM torchling_governance.bot_dm_turn WHERE seq=1 FOR UPDATE");
    await refuse(() => cutover(db, until, "apply", token), "55P03");
    await c.query("ROLLBACK");
  });
  await job(db, true);
  await refuse(() => cutover(db, until, "apply", token), "ineligible");
  await session(db, true, async (c) =>
    c.query("SELECT count(*) FROM graphile_worker.remove_job('wave1-linked')"),
  );
  await job(db, false);
  const last = initial.pending === 13 ? 15 : 1;
  await session(db, false, (c) =>
    c.query("UPDATE torchling_governance.bot_dm_turn SET state='failed' WHERE seq=$1", [last]),
  );
  await refuse(
    () => cutover(db, until, "apply", token),
    initial.pending === 13 ? "wrong confirmation" : "ineligible",
  );
  await session(db, false, (c) =>
    c.query("UPDATE torchling_governance.bot_dm_turn SET state='pending' WHERE seq=$1", [last]),
  );
  await refuse(() => cutover(db, until, "apply", token), "wrong confirmation");
  const snapshot = await stats(db);
  const current = (await cutover(db, until)).confirmation;
  for (const [mode, n] of [
    ["apply", initial.pending],
    ["apply", 0],
    ["restore", initial.pending],
    ["restore", 0],
  ]) {
    const result = await cutover(db, until, mode, current);
    const actual = await stats(db);
    check(
      result.changed === n &&
        actual.others === initial.others &&
        actual.pending === (mode === "apply" ? 0 : initial.pending),
      "state transition",
    );
  }
  check((await stats(db)).complete === snapshot.complete, "all rows restored exactly");
  const {
    rows: [status],
  } = await run(
    db,
    `SELECT (SELECT count(*) FROM graphile_worker._private_jobs WHERE key='wave1-unrelated')=1 AS preserved,
   (SELECT array_agg(event ORDER BY ordinal) FROM torchling_governance.wave1_cutover)=ARRAY['apply','restore'] AS audited`,
  );
  check(status.preserved && status.audited, "queue and audit");
  await refuse(() => cutover(db, until, "apply", current), "wrong confirmation");
  await session(db, true, async (c) =>
    c.query("SELECT count(*) FROM graphile_worker.remove_job('wave1-unrelated')"),
  );
  console.log(
    "archive",
    initial.pending,
    "legacy rejection, preview, stale cutoff, wrong token, count, lock, queue, revision, apply x2, restore x2, audit OK",
  );
}

export async function legacyArchive(db) {
  const initial = await stats(db);
  if (initial.pending !== 12) {
    await refuse(() => run(db, legacy), "P0001");
    check((await stats(db)).revision === initial.revision, "non-12 snapshot unchanged");
    return;
  }
  for (const mode of ["preview", "apply", "apply", "restore", "restore"]) {
    await session(db, false, async (c) => {
      if (mode !== "preview") await c.query("select set_config('wave1.mode',$1,false)", [mode]);
      await c.query(legacy);
    });
    const current = await stats(db);
    check(
      current.pending === (mode === "apply" ? 0 : 12) && current.others === initial.others,
      "legacy counts",
    );
  }
  check((await stats(db)).complete === initial.complete, "legacy full restore");
  await refuse(() => cutover(db, new Date(Date.now() - 1000).toISOString()), "legacy ledger");
  console.log("legacy 12 preview/apply/apply/restore/restore, exclusive ledger OK");
}

export async function rejectForeign(db) {
  // Last destructive fixture in this disposable clone only. Keep email synthetic.
  await run(
    db,
    `UPDATE public."user" SET email='tester14@example.invalid' WHERE id=(
   SELECT d.member_id FROM torchling_governance.bot_dm_turn t JOIN torchling_governance.bot_dm d ON t.conversation=d.id WHERE t.seq=1)`,
  );
  await refuse(() => cutover(db, new Date().toISOString()), "ineligible");
  console.log("tester14 rejected");
}
