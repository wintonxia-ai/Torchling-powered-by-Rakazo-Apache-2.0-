import { randomUUID } from "node:crypto";
import { z } from "zod";
import { wave5Mechanisms } from "../../../../../packages/contracts/src/torchling-wave5-collab.js";
import type {
  Wave5IntentResult,
  Wave5Origin,
} from "../../../../../packages/contracts/src/torchling-wave5-work.js";
import {
  activeReader,
  authorizeReadOnly,
  bindSpace,
  ref,
} from "../../routes/torchling-work/access.js";
import type { Context, Draft } from "../../routes/torchling-work/model.js";
import { check, draft, hash, source, uuid } from "../../routes/torchling-work/model.js";
import { WaveError } from "./group-intake-bridge.js";
import { allocateLocked, lockSerial, settleReservation } from "./serial-allocator.js";
import { anchorCard, mappedBot, resolveAnchor } from "./work-dynamic-cards.js";
import { visibleSpaces } from "./work-overview.js";

const fields = {
  reviewerId: draft.shape.reviewerId.nullish(),
  criteria: z.string().max(4000).nullish(),
};
export const intake = draft.extend({
  ...fields,
  spaceId: draft.shape.spaceId.optional(),
  source: source.nullish(),
  collabMechanism: z.enum(wave5Mechanisms).default("single"),
  originKind: z.enum(["workbench", "messaging", "native_group", "managed_group", "manual"]),
  idempotencyKey: uuid,
});
export const requirements = z.strictObject({
  ...fields,
  intentRevision: z.int32().positive(),
  cancel: z.boolean().optional(),
});
type Intent = {
  id: string;
  creator_id: string;
  reserved_serial_no: number;
  reserved_display_code: string;
  lead_bot_id: string;
  reviewer_id: string | null;
  criteria: string | null;
  missing_fields: ("reviewerId" | "criteria")[];
  intent_revision: number;
  title: string;
  objective: string;
  scope: string;
  deliverable: string;
  state: "ready_to_confirm" | "incomplete" | "cancelled" | "converted";
  collab_mechanism: z.infer<typeof intake>["collabMechanism"];
  origin_kind: Wave5Origin;
  origin_thread_id: string | null;
  origin_message_id: string | null;
  payload_digest: string;
  preview_digest: string | null;
  converted_work_id: string | null;
};
export function checkCriteria(value: string) {
  const key = value.replace(/\s+/gu, "").toLowerCase();
  if (!key || ["待定", "略", "无", "暂无", "tbd", "todo", "n/a", "none", "-", "..."].includes(key))
    throw new WaveError(422, "PLACEHOLDER_CRITERIA_FORBIDDEN", "请填写可核验的具体交付标准。");
}
function missing(reviewer?: string | null, criteria?: string | null) {
  return [...(!reviewer ? ["reviewerId"] : []), ...(!criteria ? ["criteria"] : [])];
}
export function intentAnchor(row: Intent) {
  return {
    kind: row.origin_kind,
    bot: row.lead_bot_id,
    source:
      row.origin_thread_id && row.origin_message_id
        ? { threadId: row.origin_thread_id, messageId: row.origin_message_id }
        : null,
  };
}
async function result(ctx: Context, row: Intent): Promise<Wave5IntentResult> {
  check(row.state === "incomplete" || row.state === "ready_to_confirm");
  const anchor = intentAnchor(row);
  const bot = await mappedBot(ctx, anchor);
  check(bot, 403);
  // Group cards are attached only after the winning root transaction.
  if (["messaging", "workbench"].includes(anchor.kind))
    await anchorCard(ctx, anchor, {
      intentId: row.id,
      workId: null,
      revision: row.intent_revision,
    });
  return {
    ok: true,
    outcome: row.state,
    intentId: row.id,
    intentRevision: row.intent_revision,
    reservedSerialNo: row.reserved_serial_no,
    reservedDisplayCode: row.reserved_display_code,
    spaceId: ctx.spaceId,
    leadBot: ref(bot),
    missingFields: row.missing_fields,
    collabMechanism: row.collab_mechanism,
    recommendedSummary: {
      single: "负责人单做",
      "04": "分头找漏，封卷后汇总，最多一轮",
      "05": "双方独立锁稿后交换核实",
      "06": "按冻结标准独立评估与改进",
    }[row.collab_mechanism],
    formalWorkOrderCreated: false,
    dispatched: false,
  };
}
export function intersectSpaces(...sets: ReadonlySet<string>[]) {
  return [...(sets[0] ?? [])].filter((id) => sets.every((set) => set.has(id))).sort();
}
export async function beginIntent(
  ctx: Context,
  data: z.infer<typeof intake>,
): Promise<Wave5IntentResult> {
  const { tx, org, userId, spaceId } = ctx;
  const anchor = { kind: data.originKind, source: data.source ?? null, bot: data.leadBotId };
  const visible = await visibleSpaces(ctx);
  const requested = data.spaceId;
  const bots = new Set<string>(),
    threads = new Set<string>(),
    actions = new Set<string>();
  for (const space of visible) {
    if (requested && requested !== space.id) continue;
    const scoped = await authorizeReadOnly(tx, { org, userId, spaceId: space.id }, ctx.ring);
    const resolved = await resolveAnchor(scoped, anchor);
    if (resolved.bot) bots.add(space.id);
    if (resolved.thread && (anchor.source || requested)) threads.add(space.id);
    if (resolved.action) actions.add(space.id);
  }
  await bindSpace(tx, ctx);
  const spaceIds = intersectSpaces(new Set(visible.map((s) => s.id)), bots, threads, actions);
  if (spaceIds.length !== 1)
    return {
      ok: true,
      outcome: spaceIds.length ? "selection_required" : "advisory_only",
      spaceIds,
      formalWorkOrderCreated: false,
      dispatched: false,
    };
  check(spaceIds[0] === spaceId, 403);
  if (data.criteria != null) checkCriteria(data.criteria);
  await lockSerial(ctx, "task");
  check(await mappedBot(ctx, anchor), 403);
  if (data.reviewerId) check(await activeReader(ctx, data.reviewerId), 400);
  const digest = hash(data);
  const {
    rows: [prior],
  } = await tx.query<Intent>(
    "SELECT * FROM torchling_governance.a_w5_work_intents WHERE org=$1 AND space_id=$2 AND creator_id=$3 AND idempotency_key=$4",
    [org, spaceId, userId, data.idempotencyKey],
  );
  if (prior) {
    check(prior.payload_digest === digest);
    return result(ctx, prior);
  }
  const id = randomUUID(),
    serial = await allocateLocked(ctx, "task", { intentId: id });
  const absent = missing(data.reviewerId, data.criteria);
  const {
    rows: [row],
  } = await tx.query<Intent>(
    `INSERT INTO torchling_governance.a_w5_work_intents
 (id,org,space_id,creator_id,reserved_serial_no,reserved_display_code,title,objective,scope,deliverable,lead_bot_id,reviewer_id,criteria,
 missing_fields,collab_mechanism,origin_kind,origin_thread_id,origin_message_id,idempotency_key,payload_digest,state)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING *`,
    [
      id,
      org,
      spaceId,
      userId,
      serial.n,
      serial.code,
      data.title,
      data.objective,
      data.scope,
      data.deliverable,
      data.leadBotId,
      data.reviewerId ?? null,
      data.criteria?.trim() ?? null,
      JSON.stringify(absent),
      data.collabMechanism,
      data.originKind,
      data.source?.threadId ?? null,
      data.source?.messageId ?? null,
      data.idempotencyKey,
      digest,
      absent.length ? "incomplete" : "ready_to_confirm",
    ],
  );
  check(row);
  return result(ctx, row);
}
async function lockIntent(ctx: Context, id: string) {
  const args = [ctx.org, ctx.spaceId, ctx.userId, id];
  const {
    rows: [row],
  } = await ctx.tx.query<Intent>(
    "SELECT * FROM torchling_governance.a_w5_work_intents WHERE org=$1 AND space_id=$2 AND creator_id=$3 AND id=$4 AND state IN ('incomplete','ready_to_confirm') FOR UPDATE",
    args,
  );
  if (row) return row;
  const {
    rows: [final],
  } = await ctx.tx.query<Intent>(
    "SELECT * FROM torchling_governance.a_w5_work_intents WHERE org=$1 AND space_id=$2 AND creator_id=$3 AND id=$4 AND state='converted'",
    args,
  );
  check(final, 404);
  return final;
}
export async function reviseIntent(ctx: Context, id: string, data: z.infer<typeof requirements>) {
  await lockSerial(ctx, "task");
  const old = await lockIntent(ctx, id);
  check(old.intent_revision === data.intentRevision && old.state !== "converted");
  check(data.cancel || data.reviewerId !== undefined || data.criteria !== undefined, 400);
  const reviewer = data.reviewerId === undefined ? old.reviewer_id : data.reviewerId;
  const criteria = data.criteria === undefined ? old.criteria : data.criteria;
  if (criteria !== null) checkCriteria(criteria);
  if (reviewer) check(await activeReader(ctx, reviewer), 400);
  const absent = missing(reviewer, criteria);
  if (data.cancel) await settleReservation(ctx, id, null);
  const {
    rows: [row],
  } = await ctx.tx.query<Intent>(
    `UPDATE torchling_governance.a_w5_work_intents SET reviewer_id=$2,criteria=$3,missing_fields=$4,
 preview_digest=NULL,state=$5,intent_revision=intent_revision+1,updated_at=clock_timestamp() WHERE id=$1 AND intent_revision=$6 RETURNING *`,
    [
      id,
      reviewer,
      criteria?.trim() ?? null,
      JSON.stringify(absent),
      data.cancel ? "cancelled" : absent.length ? "incomplete" : "ready_to_confirm",
      old.intent_revision,
    ],
  );
  check(row);
  if (data.cancel) return { ok: true, cancelled: true, intentId: id };
  return { ...(await result(ctx, row)), oldPreviewInvalidated: true };
}
export async function verifyIntent(
  ctx: Context,
  id: string,
  revision: number,
  d: Draft,
  digest?: string,
) {
  const row = await lockIntent(ctx, id);
  check(
    row.intent_revision === revision &&
      (row.state === "ready_to_confirm" || (digest && row.state === "converted")),
  );
  const anchor = intentAnchor(row);
  check(await mappedBot(ctx, anchor), 403);
  check(
    row.title === d.title &&
      row.objective === d.objective &&
      row.scope === d.scope &&
      row.deliverable === d.deliverable &&
      row.reviewer_id === d.reviewerId &&
      row.criteria === d.criteria &&
      row.lead_bot_id === d.leadBotId,
  );
  check(
    hash(d.source) ===
      hash(["native_group", "managed_group"].includes(row.origin_kind) ? anchor.source : null),
  );
  if (digest) check(row.preview_digest === digest);
  return row;
}
export async function previewIntent(ctx: Context, id: string, digest: string) {
  check(
    (
      await ctx.tx.query(
        "UPDATE torchling_governance.a_w5_work_intents SET preview_digest=$2 WHERE id=$1 AND state='ready_to_confirm'",
        [id, digest],
      )
    ).rowCount === 1,
  );
}
export async function convertIntent(ctx: Context, id: string, workId: string) {
  const serial = await settleReservation(ctx, id, workId);
  check(
    (
      await ctx.tx.query(
        `UPDATE torchling_governance.a_w5_work_intents SET state='converted',converted_work_id=$2,updated_at=clock_timestamp()
 WHERE id=$1 AND state='ready_to_confirm' AND reserved_serial_no=$3`,
        [id, workId, serial.n],
      )
    ).rowCount === 1,
  );
  return serial;
}
