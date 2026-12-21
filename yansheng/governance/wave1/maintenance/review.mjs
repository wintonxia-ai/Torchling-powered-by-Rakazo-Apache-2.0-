import { createHash } from "node:crypto";
import { check } from "../acl/local.mjs";
import { reviewedSources } from "../acl/reviewed-sources.mjs";

// Snapshot of acl/cutover.mjs scan, using the same six physical tuple versions.
// These fixed synthetic fixtures are only selected after name and OID checks.
const fixture = {
  original: "78b591b822778fa601f9530192aad3e7f99c61fd60760a1356d267c944018d73",
  resource: "36b8c8a670ad89a44880d42b396c36ce07e44fb5f4b2e515c608a19a75fe7b36",
  reviewed: new Map([
    ["6561585c87af9e36cf7a4a557c17e8415f6882cf2b5837eef2208d1d86a51f87", "OFFLINE-TEST"],
  ]),
};
const approved = {
  original: "836764574a52942c1bd3e9f3c964af3d3556945ab4be3a121a57a665d11ae806",
  resource: "1eb6cf43adda2ddd4821cacbfba4af0e3a2e93f727347f070897cec42fba8154",
  reviewed: new Map(reviewedSources),
};
const legacy = [1, 2, 3, 4, 7, 8, 9, 10, 11, 12, 13, 14];
const hash = (data) => createHash("sha256").update(JSON.stringify(data)).digest("hex");

// Tuple xmin is 32 bits. Only the nearest
// preceding epoch is admissible, and only within the unambiguous half range.
// Include this transaction's own freshly updated tuples in the upper bound.
const metadata = `WITH clock AS (
 SELECT greatest(pg_snapshot_xmax(pg_current_snapshot())::text::numeric,
                 pg_current_xact_id_if_assigned()::text::numeric) AS upper_xid
) SELECT t.seq::text AS seq, t.state, versions.unambiguous,
 to_char(t.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created,
 t.created_at>=timestamptz '2026-12-14 00:00:00+00' AND t.created_at<$1::timestamptz AS in_window,
 t.prompt IS NOT NULL AND t.answer IS NULL AND t.model_connection IS NULL AS unclaimed,
 d.org='tl3-local' AND c.catalog='local-shared'
   AND encode(sha256(convert_to(jsonb_build_array(c.org,c.space,c.bot,c.catalog)::text,'UTF8')),'hex')=$2
   AND b."archivedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL AS scope_ok,
 u.email ~ '^tester([0-9]|1[0-3])@example[.]invalid$' AND u."deactivatedAt" IS NULL
   AND m.role IN ('member','admin','owner') AS synthetic,
 encode(sha256(convert_to(jsonb_build_array(d.org,d.id,d.bot,d.member_id,c.space,t.seq,t.conversation,t.nonce,
           t.model_connection,extract(epoch from t.created_at))::text,'UTF8')),'hex') AS source,
 encode(sha256(convert_to(jsonb_build_array(versions.full_xmin,m.id,u.email,m.role,t.state,
           sha256(convert_to(t.prompt,'UTF8')))::text,'UTF8')),'hex') AS revision,
 encode(sha256(convert_to(jsonb_build_array(versions.full_xmin[2:6],m.id,u.email,m.role,
           sha256(convert_to(t.prompt,'UTF8')))::text,'UTF8')),'hex') AS invariant,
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

export async function scan(c, target, saved, emit) {
  const { original, resource, reviewed } = target.kind === "fixture-clone" ? fixture : approved;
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
  let clean =
    (rows.length === 12 || rows.length === 13) &&
    proof.ok &&
    legacy.every((seq) => rows.some((r) => r.seq === String(seq)));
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
    if (emit)
      emit({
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
      });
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
    review: hash(rows.map(({ seq, source, reason }) => ({ seq, source, reason }))),
    invariant: hash(rows.map(({ source, invariant }) => [source, invariant])),
    sources: rows.map(({ source, reason }) => ({ source, reason })),
  };
}
