import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { check, fail, session } from "./local.mjs";
import { reviewedSources } from "./reviewed-sources.mjs";

// Additional sources require independent review. There is deliberately no accept-unknown flag.
const reviewed = new Map(reviewedSources);
const original = "836764574a52942c1bd3e9f3c964af3d3556945ab4be3a121a57a665d11ae806";
const resource = "1eb6cf43adda2ddd4821cacbfba4af0e3a2e93f727347f070897cec42fba8154";
const legacy = [1, 2, 3, 4, 7, 8, 9, 10, 11, 12, 13, 14];
const hash = (data) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const ledger = "torchling_governance.wave1_cutover";
// Tuple xmin is 32 bits. On a fresh restored database only the nearest
// preceding epoch is admissible, and only within the unambiguous half range.
// Include this transaction's own freshly updated tuples in the upper bound.
const metadata = `WITH clock AS (
 SELECT greatest(pg_snapshot_xmax(pg_current_snapshot())::text::numeric,
                 pg_current_xact_id_if_assigned()::text::numeric) AS upper_xid
) SELECT t.seq::text AS seq, t.state, versions.unambiguous,
 to_char(t.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created,
 t.created_at>=timestamptz '2026-12-14 00:00:00+00' AND t.created_at<$1::timestamptz AS in_window,
 t.answer IS NULL AND t.model_connection IS NULL AS unclaimed,
 d.org='tl3-local' AND c.catalog='local-shared'
   AND encode(sha256(convert_to(jsonb_build_array(c.org,c.space,c.bot,c.catalog)::text,'UTF8')),'hex')=$2
   AND b."archivedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL AS scope_ok,
 u.email ~ '^tester([0-9]|1[0-3])@example[.]invalid$' AND u."deactivatedAt" IS NULL
   AND m.role IN ('member','admin','owner') AS synthetic,
 encode(sha256(convert_to(jsonb_build_array(d.org,d.id,d.bot,d.member_id,c.space,t.seq,t.conversation,t.nonce,
           t.model_connection,extract(epoch from t.created_at))::text,'UTF8')),'hex') AS source,
 encode(sha256(convert_to(jsonb_build_array(versions.full_xmin,m.id,u.email,m.role,t.state,
           sha256(convert_to(t.prompt,'UTF8')))::text,'UTF8')),'hex') AS revision,
 EXISTS (SELECT FROM torchling_governance.engineering_requests WHERE turn_seq=t.seq)
 OR EXISTS (SELECT FROM torchling_governance.task_delegations WHERE engineering_turn=t.seq)
 OR EXISTS (SELECT FROM torchling_governance.router_plans p WHERE p.run_key=t.conversation::text||':'||t.seq
     OR (p.conversation=t.conversation::text AND p.message_ref=t.seq::text))
 OR EXISTS (SELECT FROM public.runs r WHERE r.id=t.conversation::text||':'||t.seq OR r."threadId"=t.conversation::text)
 OR EXISTS (SELECT FROM graphile_worker._private_jobs j JOIN graphile_worker._private_tasks k ON k.id=j.task_id
    WHERE concat_ws(' ',k.identifier,j.key,j.payload::text) ~* '(bot[-_ .]?dm|private[-_ .]?chat|turn[-_ .]?(seq|id)|dm[-_ .]?turn)'
      OR strpos(concat_ws(' ',j.key,j.payload::text),t.conversation::text)>0
      OR strpos(concat_ws(' ',j.key,j.payload::text),t.nonce::text)>0)
 AS linked
 FROM torchling_governance.bot_dm_turn t
 LEFT JOIN torchling_governance.bot_dm d ON d.id=t.conversation
 LEFT JOIN torchling_governance.public_bot_catalog c ON c.org=d.org AND c.bot=d.bot
 LEFT JOIN public.bots b ON b.id=d.bot AND b."spaceId"=c.space
 LEFT JOIN public.spaces s ON s.id=c.space AND s."organizationId"=c.org
 LEFT JOIN public."user" u ON u.id=d.member_id
 LEFT JOIN public.member m ON m."organizationId"=d.org AND m."userId"=d.member_id
 CROSS JOIN clock
 CROSS JOIN LATERAL (
   SELECT array_agg(full_id ORDER BY pos) AS full_xmin,
     count(full_id)=6 AND bool_and(low>=3 AND full_id>=3 AND clock.upper_xid-full_id<2147483648) AS unambiguous
   FROM unnest(ARRAY[t.xmin,d.xmin,b.xmin,u.xmin,m.xmin,s.xmin]) WITH ORDINALITY v(x,pos)
   CROSS JOIN LATERAL (SELECT x::text::numeric AS low) w
   CROSS JOIN LATERAL (SELECT low+floor((clock.upper_xid-low)/4294967296)*4294967296 AS full_id) f
 ) versions
 WHERE t.state='pending' OR t.seq=ANY($3::bigint[]) ORDER BY t.seq`;

async function scan(c, target, saved, print) {
  const archived = saved?.event === "apply";
  const {
    rows: [proof],
  } = await c.query(
    `SELECT count(*)=12 AND encode(sha256(convert_to(jsonb_agg(jsonb_build_array(d.org,d.id,d.bot,d.member_id,c.space,t.seq,t.conversation,t.nonce,t.prompt,t.answer,t.model_connection,extract(epoch from t.created_at)) order by t.seq)::text,'UTF8')),'hex')=$2 AS ok
 FROM torchling_governance.bot_dm_turn t JOIN torchling_governance.bot_dm d ON d.id=t.conversation
 JOIN torchling_governance.public_bot_catalog c ON c.org=d.org AND c.bot=d.bot WHERE t.seq=ANY($1::bigint[])`,
    [legacy, original],
  );
  const { rows } = await c.query(metadata, [target.until, resource, saved?.seqs ?? []]);
  const seen = new Set();
  let clean = proof.ok && legacy.every((seq) => rows.some((r) => r.seq === String(seq)));
  for (const r of rows) {
    const reason = legacy.includes(Number(r.seq))
      ? proof.ok
        ? "scripted-12"
        : "invalid-legacy"
      : reviewed.get(r.source);
    const eligible = !!(
      reason &&
      reason !== "invalid-legacy" &&
      !seen.has(r.seq) &&
      r.scope_ok &&
      r.unambiguous &&
      r.synthetic &&
      r.in_window &&
      r.unclaimed &&
      !r.linked &&
      r.state === (archived ? "failed" : "pending")
    );
    seen.add(r.seq);
    clean &&= eligible;
    r.reason = reason ?? "unknown";
    // No body, email, code, user, conversation, nonce or Bot identifiers leave PostgreSQL.
    if (print)
      console.log(
        JSON.stringify({
          seq: r.seq,
          utc: r.created,
          state: r.state,
          source: r.source,
          basis: r.reason,
          synthetic: r.synthetic,
          scope: r.scope_ok,
          versionKnown: r.unambiguous,
          inWindow: r.in_window,
          unclaimed: r.unclaimed,
          linked: r.linked,
          eligible,
        }),
      );
  }
  check(clean, "ineligible, unknown, changed or active turn; preview again");
  const seqs = rows.map((r) => r.seq);
  check(
    !saved || JSON.stringify(saved.seqs) === JSON.stringify(seqs),
    "batch changed; preview again",
  );
  return {
    seqs,
    digest: hash({ target, rows }),
    sources: rows.map(({ source, reason }) => ({ source, reason })),
  };
}

async function history(c) {
  const {
    rows: [r],
  } =
    await c.query(`SELECT to_regclass('torchling_governance.wave1_scripted_archive') IS NULL AS isolated,
  to_regclass('torchling_governance.wave1_cutover') IS NOT NULL AS present`);
  check(r.isolated, "legacy ledger exists; use a fresh clone");
  if (!r.present) return null;
  const { rowCount } =
    await c.query(`SELECT FROM pg_class t WHERE t.oid='torchling_governance.wave1_cutover'::regclass
  AND t.relowner=current_user::regrole AND relkind='r' AND NOT (relhastriggers OR relhasrules OR relhassubclass OR relrowsecurity)
  AND NOT EXISTS(SELECT FROM aclexplode(coalesce(t.relacl,acldefault('r',t.relowner))) a WHERE a.grantee<>t.relowner)
  AND NOT has_any_column_privilege('rakazo_app',t.oid,'SELECT,INSERT,UPDATE,REFERENCES')`);
  check(rowCount === 1, "unsafe cutover ledger");
  const {
    rows: [last],
  } = await c.query(`SELECT * FROM ${ledger} ORDER BY ordinal DESC LIMIT 1`);
  check(last, "missing audit history");
  return last;
}

export async function cutover(db, until, mode = "preview", confirm, print = false) {
  check(
    ["preview", "apply", "restore"].includes(mode) &&
      (mode === "preview" ? confirm === undefined : /^[0-9a-f]{64}$/.test(confirm)),
    "invalid mode or confirmation",
  );
  check(
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(until) &&
      Number.isFinite(Date.parse(until)) &&
      new Date(until).toISOString() === until,
    "expected ISO UTC cutoff",
  );
  return session(db, false, async (c) => {
    const preview = mode === "preview";
    await c.query(preview ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN");
    try {
      await c.query("SET LOCAL search_path=pg_catalog,pg_temp");
      if (!preview)
        await c.query(`LOCK TABLE torchling_governance.bot_dm_turn,torchling_governance.bot_dm,
        torchling_governance.engineering_requests,torchling_governance.task_delegations,
        torchling_governance.router_plans,graphile_worker._private_jobs,graphile_worker._private_tasks,
        public.runs,public.spaces,public.bots,public."user",public.member,public.organization,
        torchling_governance.public_bot_catalog IN EXCLUSIVE MODE NOWAIT`);
      const {
        rows: [r],
      } = await c.query(
        `SELECT oid, $1::timestamptz<=clock_timestamp() AS valid,
       NOT EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()
        AND backend_type='client backend') AS alone,
       (SELECT count(*)=1 AND bool_and(id='tl3-local') FROM public.organization) AS single_org
       FROM pg_database WHERE datname=current_database()`,
        [until],
      );
      check(r.valid && r.single_org, "invalid target or future cutoff");
      const target = { db, oid: r.oid, until, format: 2 };
      const last = await history(c);
      const saved =
        last?.event === "apply" || (last?.event === "restore" && mode === "restore") ? last : null;
      const batch = await scan(c, target, saved, print);
      check(r.alone, "stop consumers and writers; disconnect other clients first");
      if (saved)
        check(
          saved.after_hash === batch.digest,
          "post-archive drift; verify current target and cutoff",
        );
      const token = saved?.confirmation ?? batch.digest;
      const idempotent = mode === saved?.event;
      if (!preview) {
        check(
          confirm === token && (mode === "apply" || saved),
          "wrong confirmation, target, cutoff or batch; preview again",
        );
        if (!idempotent) {
          if (!last) {
            await c.query(`CREATE TABLE ${ledger} (
            ordinal bigint PRIMARY KEY,event text NOT NULL CHECK(event IN ('apply','restore')),
            confirmation text NOT NULL, cutoff timestamptz NOT NULL, db_oid oid NOT NULL, seqs bigint[] NOT NULL,
            before_hash text NOT NULL, after_hash text NOT NULL, sources jsonb NOT NULL,
            actor name NOT NULL DEFAULT session_user, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp());
            REVOKE ALL ON ${ledger} FROM PUBLIC,rakazo_app`);
          }
          const states = mode === "apply" ? ["pending", "failed"] : ["failed", "pending"];
          const changed = await c.query(
            `UPDATE torchling_governance.bot_dm_turn SET state=$2 WHERE state=$1
           AND seq=ANY($3::bigint[]) AND answer IS NULL AND model_connection IS NULL`,
            [...states, batch.seqs],
          );
          check(changed.rowCount === batch.seqs.length, "archive count mismatch");
          const after = await scan(c, target, { seqs: batch.seqs, event: mode }, false);
          await c.query(
            `INSERT INTO ${ledger}(ordinal,event,confirmation,cutoff,db_oid,seqs,before_hash,after_hash,sources)
           SELECT coalesce(max(ordinal),0)+1,$1,$2,$3,$4,$5,$6,$7,$8 FROM ${ledger}`,
            [
              mode,
              token,
              until,
              target.oid,
              batch.seqs,
              batch.digest,
              after.digest,
              JSON.stringify(batch.sources),
            ],
          );
        }
      }
      await c.query("COMMIT");
      return {
        target,
        mode,
        verified: batch.seqs.length,
        changed: preview || idempotent ? 0 : batch.seqs.length,
        confirmation: token,
      };
    } catch (error) {
      await c.query("ROLLBACK");
      throw error;
    }
  });
}

async function main() {
  const [db, cutoff, action = "--preview", ...rest] = process.argv.slice(2);
  const match = /^--(apply|restore)=([0-9a-f]{64})$/.exec(action);
  check(
    !rest.length && cutoff?.startsWith("--until=") && (match || action === "--preview"),
    "usage: cutover.mjs CLONE --until=ISO-UTC [--preview | --apply=SHA256 | --restore=SHA256]",
  );
  console.log(JSON.stringify(await cutover(db, cutoff.slice(8), match?.[1], match?.[2], true)));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main().catch(fail);
