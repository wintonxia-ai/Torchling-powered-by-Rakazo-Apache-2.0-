import { verifyOwner } from "../acl/local.mjs";
import { check } from "./clone.mjs";

// Only the disposable control connection sees this journal. The approved batch and
// its digest come from the original archive script. No selection by age or offset.
export async function quarantine({ db, name, report }, archive) {
  await verifyOwner(db, name);
  const list = archive.match(/expected CONSTANT bigint\[\] := ARRAY\[([0-9,]+)\]/)?.[1].split(",");
  const proof = archive.match(/proof CONSTANT text := '([0-9a-f]{64})'/)?.[1];
  check(list?.length === 12 && new Set(list).size === 12 && proof, "approved archive manifest");
  const one = async (sql, args) => (await db.query(sql, args)).rows[0];
  await db.query("begin");
  try {
    await db.query(`lock table torchling_governance.bot_dm_turn,torchling_governance.bot_dm,torchling_governance.engineering_requests,
 torchling_governance.router_plans,torchling_governance.task_delegations,graphile_worker._private_jobs,public.runs in share row exclusive mode nowait;
 lock table public."user",public.bots,public.member,torchling_governance.public_bot_catalog in share mode nowait`);
    const before = await one(
      `select
 (select count(*)::int from torchling_governance.bot_dm_turn where state='pending') as pending,
 (select count(*)::int from torchling_governance.bot_dm_turn where state='pending' and seq<>all($1::bigint[])) as extra,
 (select count(*)::int from graphile_worker._private_jobs) jobs,
 (select count(*)::int from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid()) others,
 count(*)=12 and count(distinct t.seq)=12 and count(distinct t.conversation)=6 and count(distinct d.member_id)=6
 and count(distinct d.bot)=1 and count(distinct t.nonce)=12
 and bool_and(t.answer is null and t.model_connection is null and t.state='pending')
 and encode(sha256(convert_to(jsonb_agg(jsonb_build_array(d.org,d.id,d.bot,d.member_id,c.space,t.seq,t.conversation,t.nonce,t.prompt,t.answer,t.model_connection,extract(epoch from t.created_at)) order by t.seq)::text,'UTF8')),'hex')=$2 as manifest
 from torchling_governance.bot_dm_turn t join torchling_governance.bot_dm d on d.id=t.conversation and d.org='tl3-local'
 join torchling_governance.public_bot_catalog c on c.bot=d.bot and c.org=d.org join public.bots b on b.id=d.bot and b."spaceId"=c.space
 join public."user" u on u.id=d.member_id and u.email like '%@example.invalid'
 join public.member m on m."userId"=u.id and m."organizationId"=d.org where t.seq=any($1::bigint[])`,
      [list, proof],
    );
    report.quarantine = { before };
    check(
      before.manifest &&
        !before.jobs &&
        !before.others &&
        before.pending === 12 + before.extra &&
        before.extra <= 1,
      "isolated difference",
    );
    await db.query(
      `create temp table wave_extra on commit preserve rows as
 select t.seq,t.conversation,t.nonce,t.state,t.created_at,
 encode(sha256(convert_to(jsonb_build_array(d.org,d.id,d.bot,d.member_id,c.space,t.seq,t.conversation,t.nonce,t.model_connection,extract(epoch from t.created_at))::text,'UTF8')),'hex') as signature
 from torchling_governance.bot_dm_turn t join torchling_governance.bot_dm d on d.id=t.conversation
 join public."user" u on u.id=d.member_id and u.email like '%@example.invalid'
 join public.member m on m."organizationId"=d.org and m."userId"=d.member_id and m.role in ('owner','admin','member')
 join torchling_governance.public_bot_catalog c on c.bot=d.bot and c.org=d.org
 join public.bots b on b.id=d.bot and b."spaceId"=c.space and b."archivedAt" is null
 where t.seq=15 and t.model_connection is null and u."deactivatedAt" is null and not exists(select from torchling_governance.bot_dm_turn t2 where t2.conversation=t.conversation and t2.seq<>t.seq)
 and t.state='pending' and t.seq<>all($1::bigint[]) and t.answer is null and d.org='tl3-local'
 and not exists(select from torchling_governance.engineering_requests where turn_seq=t.seq)
 and not exists(select from torchling_governance.task_delegations where engineering_turn=t.seq)
 and not exists(select from torchling_governance.router_plans where conversation=t.conversation::text or run_key=t.conversation::text||':'||t.seq)
 and not exists(select from public.runs where "threadId"=t.conversation::text or id=t.conversation::text||':'||t.seq)`,
      [list],
    );
    const entry = await one(
      `select count(*)::int n,min(signature) as fingerprint from pg_temp.wave_extra`,
    );
    check(entry.n === before.extra, "exact extra count");
    if (!before.extra) {
      report.quarantine.remaining = before.pending;
      await db.query("commit");
      return;
    }
    check(
      entry.n === 1 &&
        entry.fingerprint === "b837d6da85c02370ac5c6b527eb0ef1966f6e9be98403eae993693c9310f7d4b",
      "unlinked extra",
    );
    report.quarantine.identity = entry.fingerprint;
    async function change(restore) {
      const result =
        await db.query(`update torchling_governance.bot_dm_turn t set state=${restore ? "q.state" : "'failed'"}
 from pg_temp.wave_extra q where (q.seq,q.conversation,q.nonce)=(t.seq,t.conversation,t.nonce)
 and q.created_at=t.created_at and t.model_connection is null and t.answer is null and t.state=${restore ? "'failed'" : "q.state"}`);
      check(result.rowCount === 1, "unique reversible quarantine");
    }
    await change(false);
    await db.query("savepoint restore_check");
    await change(true);
    check(
      (
        await one(
          "select count(*)=13 ok from torchling_governance.bot_dm_turn where state='pending'",
        )
      ).ok,
      "extra restore",
    );
    await db.query("rollback to restore_check");
    report.quarantine.restoreChecked = true;
    const { pending } = await one(
      "select count(*)::int pending from torchling_governance.bot_dm_turn where state='pending'",
    );
    check(pending === 12, "approved batch pending");
    report.quarantine.remaining = pending;
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}
export async function verifyIsolation({ one, report }, key) {
  const result = await one(`select
 (select count(*)::int from torchling_governance.bot_dm_turn t join pg_temp.wave_extra q using(seq,conversation,nonce)
 where t.state='failed' and q.state='pending' and q.created_at=t.created_at and t.model_connection is null and t.answer is null) isolated,
 (select count(*)::int from torchling_governance.bot_dm_turn t cross join torchling_governance.wave1_scripted_archive a
 where t.seq=any(a.seqs) and t.state='failed' and t.answer is null and not exists(select from pg_temp.wave_extra q where q.seq=t.seq)) archived,
 (select count(*)::int from torchling_governance.bot_dm_turn where state='pending') pending,
 (select count(*)::int from graphile_worker._private_jobs j where exists(select from torchling_governance.bot_dm_turn t where t.state='failed'
 and (strpos(j.payload::text,t.nonce::text)>0 or strpos(j.payload::text,t.conversation::text)>0))) replay`);
  report.quarantine[key] = result;
  check(
    result.isolated === report.quarantine.before.extra &&
      result.archived === 12 &&
      !result.pending &&
      !result.replay,
    "history stays isolated",
  );
}
