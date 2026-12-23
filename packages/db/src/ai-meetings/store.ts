import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { PoolClient } from "pg";
import { meetingRate } from "../../../contracts/src/ai-meetings/currency.js";
import { topicKey, uniqueEvidence } from "../../../contracts/src/ai-meetings/logic.js";
import type {
  Creation,
  Decision,
  Detail,
  EntryInput,
  Escalation,
  ListInput,
  Meeting,
  Minutes,
  PreflightInput,
  Seat,
  Statement,
} from "../../../contracts/src/ai-meetings/types.js";
import { containsMemoryCredential } from "../../../memory/src/entry-policy.js";

export type Context = {
  tx: Pick<PoolClient, "query">;
  org: string;
  spaceId: string;
  userId: string;
};
const g = "torchling_governance.";
export const meetings = `${g}a_ai_meetings`,
  seats = `${g}a_ai_meeting_participants`,
  entries = `${g}a_ai_meeting_entries`,
  decisions = `${g}a_ai_meeting_decisions`,
  queue = `${g}a_w5_work_decisions`;
export class MeetingFault extends Error {
  constructor(
    readonly status: 400 | 403 | 409,
    readonly code: string,
  ) {
    super(code);
  }
}
export function ensure(ok: unknown, status: 400 | 403 | 409 = 403, code = "FORBIDDEN"): asserts ok {
  if (!ok) throw new MeetingFault(status, code);
}
export function clean(value: unknown) {
  ensure(!containsMemoryCredential(JSON.stringify(value)), 400, "CREDENTIAL_BLOCKED");
}
const digest = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const fields = `m.*,(SELECT w.state FROM torchling_governance.work_orders w WHERE w.org=m.org_id AND w.space_id=m.space_id AND w.id=m.linked_work_id) implementation_state, (m.linked_doc_ref_jsonb IS NOT NULL AND NOT EXISTS(
 SELECT FROM torchling_governance.a_doc_assets d WHERE d.org=m.org_id AND d.space_id=m.space_id
 AND d.id::text=m.linked_doc_ref_jsonb->>'docId' AND d.current_revision_no::text=m.linked_doc_ref_jsonb->>'version')) version_stale`;
export async function find(c: Context, id: string, lock = false) {
  const {
    rows: [m],
  } = await c.tx.query<Meeting>(
    `SELECT ${fields} FROM ${meetings} m WHERE m.meeting_id=$1 ${lock ? "FOR UPDATE" : ""}`,
    [id],
  );
  ensure(m);
  return m;
}
export function controller(c: Context, m: Meeting, expected: number) {
  ensure(c.userId === m.host_user_id || c.userId === m.decision_owner_user_id);
  ensure(m.version === expected, 409, "VERSION_CONFLICT");
}
export async function sync(c: Context) {
  await c.tx.query(`UPDATE ${decisions} d SET status=CASE WHEN w.selected_option_index=0 THEN 'approved' ELSE 'rejected' END FROM ${queue} w
 WHERE d.work_decision_id=w.decision_id AND d.status='pending_approval' AND w.status='answered' AND w.answered_by=w.target_user_id`);
  await c.tx.query(`UPDATE ${decisions} d SET status='superseded' WHERE d.status IN ('approved','advisory_delivered')
 AND EXISTS(SELECT FROM ${decisions} n WHERE n.supersedes_decision_id=d.meeting_decision_id AND n.status IN ('approved','advisory_delivered'))`);
}
async function similar(c: Context, topic: string) {
  return (
    await c.tx.query<Decision>(
      `SELECT d.* FROM ${decisions} d JOIN ${meetings} m USING(meeting_id)
 WHERE d.topic_key=$1 AND d.status IN ('approved','advisory_delivered','pending_approval') ORDER BY m.created_at DESC,d.decision_no`,
      [topicKey(topic)],
    )
  ).rows;
}
// Resolve the resource space only on the server. The meeting stays in c.spaceId.
export async function bots(c: Context) {
  return (
    await c.tx.query<{ id: string; name: string; kind: string; resource: string }>(
      `SELECT * FROM torchling_planner.eligible_bots()`,
    )
  ).rows;
}
async function originFor(c: Context, q: PreflightInput | Creation) {
  // A new user-authored agenda has no chat history, message or AI producer.
  if (
    q.sourceHostKind === "workbench" &&
    q.sourceThreadId === "meeting-center" &&
    q.sourceMessageId === "agenda"
  ) {
    ensure(!q.linkedWorkId && !q.linkedDocRef && (!("advisoryOnly" in q) || q.advisoryOnly), 400);
    return { producer: null, bot: null };
  }
  const origin = await source(c, q.sourceHostKind, q.sourceThreadId, q.sourceMessageId);
  ensure(origin);
  return origin;
}
async function linked(c: Context, q: PreflightInput | Creation) {
  const doc = q.linkedDocRef
    ? (
        await c.tx.query<{ bot_id: string | null }>(
          `SELECT bot_id FROM torchling_governance.a_doc_assets WHERE org=$1 AND space_id=$2 AND id=$3`,
          [c.org, c.spaceId, q.linkedDocRef.docId],
        )
      ).rows[0]
    : null;
  ensure(!q.linkedDocRef || doc);
  const work = q.linkedWorkId
    ? (
        await c.tx.query<{ lead_bot_id: string }>(
          `SELECT lead_bot_id FROM torchling_governance.work_orders WHERE org=$1 AND space_id=$2 AND id=$3 AND $4 IN (creator_id,reviewer_id) AND state IN ('open','returned') AND showcase_archived_at IS NULL`,
          [c.org, c.spaceId, q.linkedWorkId, c.userId],
        )
      ).rows[0]
    : null;
  ensure(!q.linkedWorkId || work);
  return { docProducer: doc?.bot_id, workProducer: work?.lead_bot_id };
}
export async function preview(c: Context, q: PreflightInput) {
  ensure(q.spaceId === c.spaceId);
  const similarDecisions = await similar(c, q.topic);
  const origin = await originFor(c, q);
  const { workProducer, docProducer } = await linked(c, q);
  const available = await bots(c);
  const exposed = new Set(
    (
      await c.tx.query<{ id: string }>(
        `SELECT id FROM unnest($1::text[]) id WHERE torchling_governance.meeting_exposed($2,id)`,
        [available.map((b) => b.id), topicKey(q.topic)],
      )
    ).rows.map((b) => b.id),
  );
  const suggestedParticipants = available
    .filter(
      (b) => ![origin.producer, workProducer, docProducer].includes(b.id) && !exposed.has(b.id),
    )
    .map(({ id, name, kind }) => ({ id, name, kind }));
  return {
    rate: meetingRate,
    similarDecisions,
    suggestedParticipants,
    suggestedTemplate: q.templateKind ?? "expert_panel",
    eligibleOwners: (
      await c.tx.query<{ id: string; name: string }>(
        `SELECT DISTINCT u.id,u.name FROM public.space_members sm JOIN public.member mm USING("userId","organizationId") JOIN public."user" u ON u.id=sm."userId"
    WHERE sm."organizationId"=$1 AND sm."spaceId"=$2 AND mm.role IN ('owner','admin','member') AND u."deactivatedAt" IS NULL ORDER BY u.name`,
        [c.org, c.spaceId],
      )
    ).rows,
    estimatedCostMicros: null,
    warnings: [
      ...(similarDecisions.length ? ["已有同题决议，请查看结果或发起复议"] : []),
      ...(suggestedParticipants.length < 2
        ? [
            "可独立评审的成员不足两位。仅列出有权使用的成员，已排除来源作者及看过同题讨论的成员。请切换空间或选择其他来源。",
          ]
        : []),
    ],
  };
}
export async function source(
  c: Context,
  kind: string,
  thread?: string,
  message?: string,
  bot?: string,
) {
  const {
    rows: [row],
  } = await c.tx.query<{
    thread: string;
    message: string;
    bot: string;
    producer: string | null;
    nested: boolean;
  }>(
    kind === "workbench"
      ? `
 SELECT t.id thread,m.id message,t."botId" bot,CASE WHEN m.role IN ('bot','assistant') THEN coalesce(m."botId",t."botId") END producer,
 r.trigger='ai_meeting' nested FROM public.threads t JOIN public.messages m ON m."threadId"=t.id
 LEFT JOIN public.runs r ON r.id=m."runId"
 WHERE t."spaceId"=$2 AND t."userId"=$3 AND t."groupId" IS NULL AND t."externalConversationId" IS NULL
 AND t."botId" IS NOT NULL AND ($4::text IS NULL OR t.id=$4) AND ($5::text IS NULL OR m.id=$5) AND ($6::text IS NULL OR t."botId"=$6)
 AND NOT torchling_governance.workbench_hidden('thread',t.id,m.id) AND $1::text IS NOT NULL ORDER BY m.seq DESC LIMIT 1`
      : `
 SELECT d.id::text thread,t.seq::text message,d.bot,d.bot producer,false nested FROM torchling_governance.bot_dm d JOIN torchling_governance.bot_dm_turn t ON t.conversation=d.id JOIN public.bots b ON b.id=d.bot
 WHERE d.org=$1 AND d.member_id=$3 AND t.state='done' AND ($4::text IS NULL OR d.id::text=$4)
 AND ($5::text IS NULL OR t.seq::text=$5) AND ($6::text IS NULL OR d.bot=$6) AND b."archivedAt" IS NULL
 AND torchling_governance.bot_access_workspace($1,$3,d.bot,b."spaceId")=$2
 AND NOT torchling_governance.workbench_hidden('service',d.id::text,t.seq::text) ORDER BY t.seq DESC LIMIT 1`,
    [c.org, c.spaceId, c.userId, thread ?? null, message ?? null, bot ?? null],
  );
  ensure(!row?.nested, 403, "NESTED_MEETING_FORBIDDEN");
  return row;
}
export async function create(c: Context, q: Creation, key: string) {
  const { org, spaceId, userId, tx } = c,
    topic = topicKey(q.title);
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    JSON.stringify([org, spaceId, topic]),
  ]);
  const {
    rows: [old],
  } = await tx.query<Meeting & { request_hash: string }>(
    `SELECT * FROM ${meetings} WHERE host_user_id=$1 AND idempotency_key=$2`,
    [userId, key],
  );
  if (old) {
    ensure(old.request_hash === digest(q), 409, "IDEMPOTENCY_KEY_REUSED");
    return { meeting: await find(c, old.meeting_id), replayed: true };
  }
  const prior = await similar(c, topic);
  ensure(
    q.reconsiderId
      ? prior.some(
          (d) => d.meeting_decision_id === q.reconsiderId && d.status !== "pending_approval",
        )
      : !prior.length,
    409,
    "RECONSIDERATION_REQUIRED",
  );
  const anchor = await originFor(c, q);
  const { workProducer, docProducer } = await linked(c, q);
  const producer = workProducer ?? anchor.producer;
  if (!q.advisoryOnly) ensure(anchor.bot === workProducer);
  const available = await bots(c);
  const users = new Map<string, string>([[userId, "host"]]);
  for (const p of q.participants) {
    if (p.participantKind === "user") {
      if (p.participantId !== userId) users.set(p.participantId, p.role);
      continue;
    }
    ensure(available.some((b) => b.id === p.participantId));
    if (p.role !== "observer") {
      ensure(
        p.role === "proposer" ||
          ![producer, anchor.producer, docProducer, q.producerBotId].includes(p.participantId),
        403,
        "SELF_REVIEW_FORBIDDEN",
      );
      const exposed = await tx.query("SELECT 1 WHERE torchling_governance.meeting_exposed($1,$2)", [
        topic,
        p.participantId,
      ]);
      ensure(!exposed.rowCount, 403, "BLIND_REENTRY_FORBIDDEN");
    }
  }
  if (q.decisionOwnerUserId !== userId) users.set(q.decisionOwnerUserId, "expert");
  const people = await tx.query(
    `SELECT DISTINCT u.id FROM public.space_members s JOIN public.member m USING("userId","organizationId") JOIN public."user" u ON u.id=m."userId"
 WHERE s."organizationId"=$1 AND s."spaceId"=$2 AND u.id=ANY($3) AND m.role IN ('owner','admin','member') AND u."deactivatedAt" IS NULL`,
    [org, spaceId, [...users.keys()]],
  );
  ensure(people.rowCount === users.size);
  const {
    rows: [record],
  } = await tx.query<{ meeting_id: string }>(
    `INSERT INTO ${meetings}
 (org_id,space_id,title,topic_key,template_kind,advisory_only,forbidden_actions_jsonb,source_host_kind,source_thread_id,source_message_id,linked_work_id,linked_doc_ref_jsonb,host_user_id,decision_owner_user_id,producer_bot_id,max_rounds,max_cost_micros,idempotency_key,request_hash,vote_threshold,reconsider_id)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING meeting_id`,
    [
      org,
      spaceId,
      q.title,
      topic,
      q.templateKind,
      q.advisoryOnly,
      JSON.stringify(q.forbiddenActions),
      q.sourceHostKind,
      q.sourceThreadId,
      q.sourceMessageId,
      q.linkedWorkId,
      q.linkedDocRef,
      userId,
      q.decisionOwnerUserId,
      producer ?? docProducer ?? q.producerBotId,
      q.maxRounds,
      q.maxCostMicros,
      key,
      digest(q),
      q.voteThreshold,
      q.reconsiderId,
    ],
  );
  ensure(record);
  const meeting = await find(c, record.meeting_id);
  ensure(!meeting.version_stale, 409, "DOCUMENT_VERSION_STALE");
  for (const p of [
    ...q.participants.filter((p) => p.participantKind === "bot"),
    ...[...users].map(([participantId, role]) => ({
      participantKind: "user",
      participantId,
      role,
    })),
  ])
    await tx.query(
      `INSERT INTO ${seats}(org_id,space_id,meeting_id,participant_kind,participant_id,role) VALUES($1,$2,$3,$4,$5,$6)`,
      [org, spaceId, meeting.meeting_id, p.participantKind, p.participantId, p.role],
    );
  return { meeting, replayed: false };
}
export async function inspect(c: Context, meeting: Meeting): Promise<Detail> {
  const a = [meeting.meeting_id];
  const participants = (
    await c.tx.query<Seat>(
      `SELECT p.*,coalesce(u.name,b.name,'已离开') name FROM ${seats} p LEFT JOIN public."user" u ON p.participant_kind='user' AND p.participant_id=u.id LEFT JOIN torchling_planner.eligible_bots() b ON p.participant_kind='bot' AND p.participant_id=b.id WHERE p.meeting_id=$1 ORDER BY role,participant_id`,
      a,
    )
  ).rows;
  const statements = (
    await c.tx.query<Statement>(
      `SELECT * FROM ${entries} WHERE meeting_id=$1 ORDER BY created_at,entry_id`,
      a,
    )
  ).rows;
  return {
    meeting,
    rate: meetingRate,
    participants,
    entries: statements,
    decisions: (
      await c.tx.query<Decision>(
        `SELECT * FROM ${decisions} WHERE meeting_id=$1 ORDER BY decision_no`,
        a,
      )
    ).rows,
    evidenceSummary: uniqueEvidence(statements.flatMap((s) => s.evidence_refs_jsonb)),
  };
}
export async function catalog(c: Context, q: ListInput) {
  ensure(!q.spaceId || q.spaceId === c.spaceId);
  const anchor = q.sourceBotId
    ? await source(c, "service_message", undefined, undefined, q.sourceBotId)
    : undefined;
  const scope = `FROM ${meetings} m LEFT JOIN ${seats} p ON p.meeting_id=m.meeting_id AND p.participant_kind='user' AND p.participant_id=$1`;
  const pending = `NOT EXISTS(SELECT FROM ${entries} e WHERE e.meeting_id=m.meeting_id AND e.author_kind='user' AND e.author_id=$1 AND e.round_no=m.current_round) AND m.status IN ('running','paused') AND p.role NOT IN ('observer','host') AND p.status IN ('pending','invited')`;
  const {
    rows: [counts],
  } = await c.tx.query(
    `SELECT count(*) FILTER(WHERE m.status='running')::int "runningMeetings",count(*) FILTER(WHERE ${pending})::int "pendingMeMeetings",
 (SELECT count(*)::int FROM ${decisions} d JOIN ${meetings} x USING(meeting_id) WHERE x.decision_owner_user_id=$1 AND d.status='pending_approval') "pendingMyDecisions" ${scope}`,
    [c.userId],
  );
  const filters = {
    all: "true",
    mine: "p.participant_id IS NOT NULL",
    running: "m.status='running'",
    closed: "m.status IN ('closed','canceled')",
    pending_me: pending,
  };
  const { rows } = await c.tx.query<Meeting>(
    `SELECT ${fields},coalesce((SELECT jsonb_agg(d ORDER BY decision_no) FROM ${decisions} d WHERE d.meeting_id=m.meeting_id),'[]') decisions
 ${scope} WHERE (${filters[q.view]}) AND ($2::text IS NULL OR m.template_kind=$2) AND
 ($3::text IS NULL OR position(lower($3) IN lower(m.title))>0 OR EXISTS(SELECT FROM ${decisions} d WHERE d.meeting_id=m.meeting_id AND position(lower($3) IN lower(d.summary))>0))
 AND ($4::uuid IS NULL OR (m.created_at,m.meeting_id)<(SELECT created_at,meeting_id FROM ${meetings} WHERE meeting_id=$4))
 AND ($5::text IS NULL OR m.source_thread_id=$5) ORDER BY m.created_at DESC,m.meeting_id DESC LIMIT $6`,
    [
      c.userId,
      q.templateKind,
      q.q,
      q.cursor,
      q.sourceBotId ? (anchor?.thread ?? "") : q.sourceThreadId,
      q.limit + 1,
    ],
  );
  return {
    items: rows.slice(0, q.limit),
    counts,
    nextCursor: rows.length > q.limit ? rows[q.limit - 1]?.meeting_id : null,
    anchor,
  };
}
export async function submit(c: Context, m: Meeting, q: EntryInput, key: string) {
  const refs = q.sourceLabel
    ? uniqueEvidence([
        ...q.evidenceRefs,
        {
          sourceKind: "human_note",
          sourceId: q.sourceLabel,
          version: m.linked_doc_ref_jsonb?.version ?? "1",
          label: q.sourceLabel,
          snippet: q.bodyText.slice(0, 480),
          excerptSha256: createHash("sha256").update(q.bodyText).digest("hex"),
        },
      ])
    : q.evidenceRefs;
  await c.tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    JSON.stringify([m.meeting_id, c.userId, key]),
  ]);
  const a = [m.meeting_id, `user:${c.userId}:${key}`];
  const {
    rows: [old],
  } = await c.tx.query<Statement>(
    `SELECT * FROM ${entries} WHERE meeting_id=$1 AND idempotency_key=$2`,
    a,
  );
  if (old) {
    ensure(
      old.body_text === q.bodyText &&
        old.round_no === q.roundNo &&
        old.entry_kind === q.entryKind &&
        isDeepStrictEqual(old.evidence_refs_jsonb, refs),
      409,
      "IDEMPOTENCY_KEY_REUSED",
    );
    return { entry: old, replayed: true };
  }
  ensure(
    ["running", "paused"].includes(m.status) && m.current_round === q.roundNo,
    409,
    "ROUND_CLOSED",
  );
  const {
    rows: [saved],
  } = await c.tx.query(
    `INSERT INTO ${entries}(org_id,space_id,meeting_id,round_no,phase,author_kind,author_id,entry_kind,body_text,visibility,evidence_refs_jsonb,doc_version_seen,idempotency_key)
 VALUES($3,$4,$1,$5,'public','user',$6,$7,$8,'unsealed',$9,$10,$2) RETURNING *`,
    [
      ...a,
      c.org,
      c.spaceId,
      q.roundNo,
      c.userId,
      q.entryKind,
      q.bodyText,
      JSON.stringify(refs),
      m.linked_doc_ref_jsonb?.version,
    ],
  );
  return { entry: saved, replayed: false };
}
export async function bridge(c: Context, m: Meeting, no: number, q: Escalation, key: string) {
  ensure(!m.advisory_only, 403, "ADVISORY_ONLY_MEETING");
  ensure(
    q.targetUserId === m.decision_owner_user_id &&
      [m.host_user_id, m.decision_owner_user_id].includes(c.userId),
  );
  ensure(!m.version_stale, 409, "DOCUMENT_VERSION_STALE");
  const {
    rows: [old],
  } = await c.tx.query<Decision & { request_hash: string }>(
    `SELECT * FROM ${decisions} WHERE meeting_id=$1 AND idempotency_key=$2`,
    [m.meeting_id, key],
  );
  if (old) {
    ensure(old.request_hash === digest(q) && old.decision_no === no, 409, "IDEMPOTENCY_KEY_REUSED");
    return { meetingDecision: old, workDecisionId: old.work_decision_id, replayed: true };
  }
  controller(c, m, q.expectedVersion);
  ensure(m.status === "closed" && m.minutes_status === "ready", 409, "MINUTES_REQUIRED");
  // W5's delivery worker needs a native, non-group thread. Retain the service origin on the meeting.
  const receipt =
    m.source_host_kind === "service_message"
      ? await c.tx.query<{ thread: string; message: string }>(
          `
   SELECT t.id thread,ms.id message FROM torchling_governance.work_orders w JOIN public.threads t ON t."spaceId"=w.space_id
   AND t."botId"=w.lead_bot_id AND t."userId"=w.creator_id AND t."groupId" IS NULL AND t."externalConversationId" IS NULL
   JOIN public.messages ms ON ms."threadId"=t.id WHERE w.org=$1 AND w.space_id=$2 AND w.id=$3 AND w.creator_id=$4 ORDER BY ms.seq DESC LIMIT 1`,
          [c.org, c.spaceId, m.linked_work_id, c.userId],
        )
      : undefined;
  ensure(!receipt || receipt.rows[0], 409, "NATIVE_RECEIPT_REQUIRED");
  const mid = randomUUID(),
    id = randomUUID();
  const result = await c.tx.query(
    `INSERT INTO ${queue}(decision_id,org_id,space_id,work_item_id,source_host_kind,source_thread_id,source_message_id,requester_bot_id,target_user_id,question,context,options_jsonb,recommended_index,idempotency_key,decision_digest)
 SELECT $1,org,space_id,id,$5,$6,$7,lead_bot_id,$8,$9,$10,$11,$12,$13,$14 FROM torchling_governance.work_orders WHERE org=$2 AND space_id=$3 AND id=$4 AND state IN ('open','returned') AND showcase_archived_at IS NULL`,
    [
      id,
      c.org,
      c.spaceId,
      m.linked_work_id,
      m.source_host_kind,
      receipt?.rows[0]?.thread ?? m.source_thread_id,
      receipt?.rows[0]?.message ?? m.source_message_id,
      q.targetUserId,
      `是否批准第 ${no} 项会议决议？`,
      `${q.question}\n${q.context}`.slice(0, 1200),
      JSON.stringify(q.options),
      q.recommendedIndex,
      `meeting:${mid}`,
      digest(q),
    ],
  );
  ensure(result.rowCount);
  const meetingDecision = await decision(
    c,
    m,
    mid,
    no,
    id,
    q.question,
    m.minutes_jsonb,
    key,
    digest(q),
  );
  await c.tx.query(`UPDATE ${meetings} SET version=version+1 WHERE meeting_id=$1`, [m.meeting_id]);
  return { meetingDecision, workDecisionId: id, replayed: false };
}
async function decision(
  c: Context,
  m: Meeting,
  mid: string,
  no: number,
  id: string | null,
  summary: string,
  minutes: Minutes | null,
  key: string,
  hash: string,
) {
  return (
    await c.tx.query<Decision>(
      `INSERT INTO ${decisions}(org_id,space_id,meeting_id,meeting_decision_id,decision_no,topic_key,effect_kind,summary,dissent_jsonb,evidence_refs_jsonb,doc_version_locked,work_decision_id,supersedes_decision_id,status,idempotency_key,request_hash)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
      [
        c.org,
        c.spaceId,
        m.meeting_id,
        mid,
        no,
        m.topic_key,
        id ? "requires_approval" : "advisory_only",
        summary,
        JSON.stringify(minutes?.dissent ?? []),
        JSON.stringify(minutes?.evidence ?? []),
        m.linked_doc_ref_jsonb?.version,
        id,
        no === 1 ? m.reconsider_id : null,
        id ? "pending_approval" : "advisory_delivered",
        key,
        hash,
      ],
    )
  ).rows[0];
}
export function summarize(d: Detail, actor: string): Minutes {
  const reports = d.entries.filter((e) => e.visibility === "unsealed" && e.author_kind === "bot");
  const gaps = d.participants
    .filter(
      (p) => p.participant_kind === "bot" && p.role !== "observer" && p.status !== "submitted",
    )
    .map((p) => `${p.name} 未提交`);
  const dissent = reports
    .filter((e) => e.entry_kind === "rebuttal" || e.body_text === "反对")
    .map((e) => e.body_text);
  if (
    d.meeting.template_kind === "red_blue_review" &&
    !reports.some((e) => e.entry_kind === "rebuttal" && e.evidence_refs_jsonb.length)
  )
    gaps.push("反证不足，需补充可核验的来源");
  const latest = reports.filter((e) => e.round_no === d.meeting.current_round);
  let summary =
    (latest.length ? latest : reports).map((e) => e.body_text).join("\n\n") ||
    "暂无独立意见，需人工复核";
  if (d.meeting.template_kind === "blind_vote") {
    const count = (value: string) => reports.filter((r) => r.body_text === value).length;
    summary =
      "赞成 " +
      count("赞成") +
      " 票，反对 " +
      count("反对") +
      " 票，弃权 " +
      count("弃权") +
      " 票。门槛 " +
      d.meeting.vote_threshold +
      (count("赞成") >= (d.meeting.vote_threshold ?? Infinity)
        ? " 票，已达到门槛，仅供参考"
        : " 票，未达到门槛，仅供参考");
  } else if (d.meeting.template_kind === "expert_panel")
    dissent.push(...reports.filter((e) => e.round_no === 1).map((e) => e.body_text));
  return { summary, gaps, dissent, evidence: d.evidenceSummary, actor };
}
export async function minutesFor(c: Context, m: Meeting) {
  // Keep the close and all entries durable if the independent minutes projection fails.
  await c.tx.query("SAVEPOINT meeting_minutes");
  try {
    const d = await inspect(c, m);
    const next = summarize(d, c.userId);
    clean(next);
    await c.tx.query(
      `UPDATE ${meetings} SET minutes_status='ready',minutes_revision=minutes_revision+1,minutes_jsonb=$2,
 minutes_history=minutes_history||jsonb_build_array(jsonb_build_object('before',minutes_jsonb,'after',$2::jsonb,'actor',$3::text,'at',clock_timestamp())),version=version+1 WHERE meeting_id=$1`,
      [m.meeting_id, next, c.userId],
    );
    if (m.advisory_only && !d.decisions.length) {
      await decision(
        c,
        m,
        randomUUID(),
        1,
        null,
        next.summary,
        next,
        `minutes:${m.meeting_id}`,
        digest(next),
      );
      await sync(c);
    }

    await c.tx.query("RELEASE SAVEPOINT meeting_minutes");
  } catch (error) {
    await c.tx.query("ROLLBACK TO SAVEPOINT meeting_minutes");
    if (
      !(error instanceof MeetingFault) &&
      (!(error instanceof Error) || !("code" in error) || error.code !== "P0001")
    )
      throw error;
    await c.tx.query(
      `UPDATE ${meetings} SET minutes_status='failed',version=version+1 WHERE meeting_id=$1`,
      [m.meeting_id],
    );
  }
}
