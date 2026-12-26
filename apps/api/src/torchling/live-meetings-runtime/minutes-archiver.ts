import { randomUUID } from "node:crypto";
import { digest } from "@rakazo/adapters/stage-a";
import type { LiveMeetingSummary, LiveMeetingTranscript } from "@rakazo/contracts/live-meetings";
import { LiveMeetingSummarySchema } from "@rakazo/contracts/live-meetings";
import { DescriptionSchema, IdSchema } from "@rakazo/contracts/stage-a";
import { ClientError, withAbort } from "@rakazo/core";
import { z } from "zod";
import type { CardTransport } from "./group-card-sync.js";
import { syncGroupCard } from "./group-card-sync.js";
import { safeText } from "./output-guard.js";
import { fenceTranscript } from "./transcript-fence.js";

const scopeSchema = z.strictObject({
  orgId: IdSchema,
  spaceId: IdSchema,
  meetingId: IdSchema,
  userId: IdSchema,
  sessionId: IdSchema,
});
type Scope = z.infer<typeof scopeSchema>;
const line = DescriptionSchema.trim()
  .min(1)
  .transform((s) => safeText(s));
const minutesSchema = z.strictObject({
  conclusions: z.array(line),
  actionItems: z.array(line),
  openIssues: z.array(line),
  decisions: z.array(z.strictObject({ title: line, summary: line })).max(100),
});
type Minutes = z.infer<typeof minutesSchema>;
export type ArchiveReceipt = { minutesFileId: string; actionCount: number; decisionCount: number };
type Tx = { query: (sql: string, values: unknown[]) => Promise<{ rows: unknown[] }> };
export type ArchiveDependencies = {
  // LM-1 loads human finals with attendee ACL; no turns or private drafts.
  source: (
    scope: Scope,
    signal: AbortSignal,
  ) => Promise<{
    orgId: string;
    room: LiveMeetingSummary;
    transcripts: readonly LiveMeetingTranscript[];
  }>;
  summarize: (input: {
    channel: "live_meeting";
    tainted: true;
    group: true;
    tools: never[];
    history: never[];
    transcripts: string[];
    signal: AbortSignal;
  }) => Promise<unknown>;
  transaction: <T>(scope: Scope, work: (tx: Tx) => Promise<T>) => Promise<T>;
  // Lock the ended room in the same RLS transaction, recheck membership,
  // and return its durable receipt on replay. The work order is server-bound.
  lockEnded: (
    tx: Tx,
    scope: Scope,
  ) => Promise<{ receipt: ArchiveReceipt | null; workItemId: string | null }>;
  attach: (tx: Tx, scope: Scope, receipt: ArchiveReceipt) => Promise<void>;
  cards: CardTransport;
};

function render(minutes: Minutes) {
  const section = (heading: string, items: string[]) =>
    [heading, ...(items.length ? items : ["暂无"]).map((value) => "· " + value)].join("\n");
  return [
    "在线会议纪要",
    section("结论", minutes.conclusions),
    section("行动项", minutes.actionItems),
    section("未决分歧", minutes.openIssues),
    section(
      "待审批决议",
      minutes.decisions.map((d) => d.title + "　" + d.summary),
    ),
  ].join("\n\n");
}

async function upload(tx: Tx, s: Scope, minutes: Minutes) {
  const { rows } = await tx.query(
    `SELECT entry->>'id' AS id FROM jsonb_array_elements(
    torchling_governance.files($1,$2,'catalog_existing','{}'::jsonb)->'spaces') entry
   WHERE entry->>'native'=$3 AND entry->>'kind' IN ('project','ai-org','private')
   AND entry->>'permission'='manage'
   AND current_setting('app.org_id',true)=$1 AND current_setting('app.space_id',true)=$3
   AND current_setting('app.user_id',true)=$4 AND current_setting('app.rls_bypass',true)='off'`,
    [s.orgId, s.sessionId, s.spaceId, s.userId],
  );
  if (rows.length !== 1)
    throw new ClientError(
      "FORBIDDEN",
      "会议已结束。主持人缺少当前空间的微盘管理权限，请联系空间管理员授权后重试归档。",
    );
  const [{ id: space }] = z.tuple([z.object({ id: z.uuid() })]).parse(rows);
  const file = {
    space,
    name: "在线会议纪要-" + digest(s.meetingId).slice(0, 16) + ".txt",
    media: "text/plain",
    content: Buffer.from(render(minutes), "utf8").toString("base64"),
  };
  const result = await tx.query(
    "SELECT torchling_governance.files($1,$2,'upload',$3::jsonb)->>'id' AS id",
    [s.orgId, s.sessionId, JSON.stringify(file)],
  );
  return z.object({ id: z.uuid() }).parse(result.rows[0]).id;
}

async function recordDecision(tx: Tx, s: Scope, work: string, d: Minutes["decisions"][number]) {
  const id = randomUUID(),
    workId = randomUUID();
  const key = "live_meeting:" + id;
  const title = Array.from(d.title).slice(0, 140).join("");
  const summary = Array.from(d.summary).slice(0, 1200).join("");
  const options = [
    { label: "同意", summary: "同意本项会议决议" },
    { label: "需讨论", summary: "补充信息后复议" },
  ];
  // The work queue owns the FK target. A conflict with an unrelated work
  // order or a closed task must roll back the upload and both inserts.
  const written = await tx.query(
    `INSERT INTO torchling_governance.a_w5_work_decisions
 (org_id,space_id,work_item_id,decision_id,source_host_kind,source_thread_id,source_message_id,
 requester_bot_id,target_user_id,question,context,options_jsonb,recommended_index,idempotency_key,decision_digest)
 SELECT org,space_id,id,$4,'workbench',$5,$6,lead_bot_id,$7,$8,$9,$10::jsonb,1,$11,$12
 FROM torchling_governance.work_orders WHERE org=$1 AND space_id=$2 AND id=$3
 AND state IN ('open','returned') AND showcase_archived_at IS NULL AND (creator_id=$7 OR reviewer_id=$7)
 RETURNING decision_id`,
    [
      s.orgId,
      s.spaceId,
      work,
      workId,
      s.meetingId,
      id,
      s.userId,
      title,
      summary,
      JSON.stringify(options),
      key,
      digest({ title, summary, options }),
    ],
  );
  if (written.rows.length !== 1) throw Error("缺少可审批的关联工单");
  const linked = await tx.query(
    `INSERT INTO torchling_governance.a_live_meeting_decisions
 (org_id,space_id,meeting_id,decision_id,work_decision_id,title,summary)
 VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING decision_id`,
    [s.orgId, s.spaceId, s.meetingId, id, workId, title, summary],
  );
  if (linked.rows.length !== 1) throw Error("会议决议未写入");
}

export async function archiveMinutes(
  deps: ArchiveDependencies,
  input: Scope,
  signal = new AbortController().signal,
) {
  const scope = scopeSchema.parse(input);
  signal.throwIfAborted();
  const source = await withAbort(deps.source(scope, signal), signal);
  const room = LiveMeetingSummarySchema.parse(source.room);
  if (
    source.orgId !== scope.orgId ||
    room.meetingId !== scope.meetingId ||
    room.spaceId !== scope.spaceId ||
    room.state !== "ended" ||
    room.hostUserId !== scope.userId
  )
    throw Error("会议归档授权无效");
  // No inference inside a transaction. Recheck the room after summarization
  // so concurrent closers cannot append another file or another set of decisions.
  let minutes: Minutes | undefined;
  if (!room.minutesFileId) {
    const transcripts = fenceMinutes(room.meetingId, source.transcripts);
    const raw = await withAbort(
      deps.summarize({
        channel: "live_meeting",
        tainted: true,
        group: true,
        tools: [],
        history: [],
        transcripts,
        signal,
      }),
      signal,
    );
    const parsed = minutesSchema.safeParse(raw);
    if (!parsed.success) throw Error("纪要格式无效");
    minutes = parsed.data;
  }
  signal.throwIfAborted();
  const receipt = await deps.transaction(scope, async (tx) => {
    const locked = await deps.lockEnded(tx, scope);
    if (locked.receipt) return locked.receipt;
    if (!minutes) throw Error("会议归档记录不一致");
    signal.throwIfAborted();
    const minutesFileId = await upload(tx, scope, minutes);
    if (locked.workItemId)
      for (const decision of minutes.decisions) {
        signal.throwIfAborted();
        await recordDecision(tx, scope, z.uuid().parse(locked.workItemId), decision);
      }
    const saved = {
      minutesFileId,
      actionCount: minutes.actionItems.length,
      decisionCount: locked.workItemId ? minutes.decisions.length : 0,
    };
    signal.throwIfAborted();
    await deps.attach(tx, scope, saved);
    return saved;
  });
  await syncGroupCard(
    deps.cards,
    scope.orgId,
    { ...room, minutesFileId: receipt.minutesFileId },
    receipt.actionCount,
  );
  return receipt;
}

// Archive all segments, including early ones outside the speaking window.
function fenceMinutes(meetingId: string, rows: readonly LiveMeetingTranscript[]) {
  const ordered = [...rows].sort((a, b) => a.seq - b.seq);
  const unique = new Map(ordered.map((row) => [row.seq, row]));
  if (rows.some((row) => row.meetingId !== meetingId)) throw Error("会议转写范围不符");
  const result: string[] = [];
  let group: LiveMeetingTranscript[] = [];
  let size = 0,
    seq = 0;
  for (const row of unique.values()) {
    if (row.seq !== ++seq) throw Error("会议转写尚未补齐");
    const bytes = JSON.stringify(row).length * 5;
    if (group.length && size + bytes > 64000) {
      result.push(fenceTranscript(meetingId, group));
      group = [];
      size = 0;
    }
    group.push(row);
    size += bytes;
  }
  if (group.length) result.push(fenceTranscript(meetingId, group));
  return result;
}
