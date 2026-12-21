import { randomUUID } from "node:crypto";
import type { IntentReviewDecision } from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import { startPrivateWorkflow } from "@rakazo/db";
import { z } from "zod";
import { configSchema, defaultConfig, newConfig } from "../../torchling/wave5/collab-config.js";
import { groupIntake, groupKind } from "../../torchling/wave5/group-intake-bridge.js";
import { taskGate } from "../../torchling/wave5/object-grants.js";
import { allocateLocked, lockSerial } from "../../torchling/wave5/serial-allocator.js";
import { anchorCard, mappedBot } from "../../torchling/wave5/work-dynamic-cards.js";
import {
  checkCriteria,
  convertIntent,
  intentAnchor,
  previewIntent,
  verifyIntent,
} from "../../torchling/wave5/work-intents.js";
import { activePerson, candidates, isWave5, ref } from "./access.js";
import type { ConfirmedOrder, Context, create, Draft, preview } from "./model.js";
import {
  create as baseCreate,
  preview as basePreview,
  check,
  hash,
  uuid,
  WorkError,
} from "./model.js";
import { content, loadOrderReadOnly, receipt, record } from "./storage.js";

const extras = {
  intentId: uuid.optional(),
  intentRevision: z.int32().positive().optional(),
  parentWorkId: uuid.optional(),
  breakdownKey: z.string().trim().min(1).max(128).optional(),
  collab: configSchema.optional(),
};
export const orderPreview = basePreview.extend(extras);
export const orderCreate = baseCreate.extend(extras);
type Meta = Pick<z.infer<typeof orderCreate>, keyof typeof extras>;
function metadata(x: Meta): Meta {
  check(!!x.intentId === !!x.intentRevision && !!x.parentWorkId === !!x.breakdownKey, 400);
  return {
    intentId: x.intentId,
    intentRevision: x.intentRevision,
    parentWorkId: x.parentWorkId,
    breakdownKey: x.breakdownKey,
    collab: x.collab,
  };
}
function boundDigest(digest: string, m: Meta) {
  return m.intentId || m.parentWorkId || m.collab ? hash(digest, metadata(m)) : digest;
}
async function parentChain(ctx: Context, id: string) {
  const visited = new Set<string>();
  let next: string | null = id;
  while (next) {
    check(!visited.has(next) && visited.size < 8);
    visited.add(next);
    const p = await loadOrderReadOnly(ctx, next);
    check(p.creator_id === ctx.userId, 403);
    const result: { rows: { parent_work_id: string | null }[] } = await ctx.tx.query<{
      parent_work_id: string | null;
    }>(
      "SELECT parent_work_id FROM torchling_governance.a_w5_work_extensions WHERE org=$1 AND space_id=$2 AND work_id=$3",
      [ctx.org, ctx.spaceId, next],
    );
    check(result.rows[0], 404);
    next = result.rows[0].parent_work_id;
  }
}
type PreviewRow = {
  revision: number;
  digest: string;
  default_bot_id: string;
  thread_id: string | null;
  message_id: string | null;
  valid: boolean;
};

async function selected(ctx: Context, draft: Draft) {
  check(draft.spaceId === ctx.spaceId, 403);
  if (isWave5(ctx)) checkCriteria(draft.criteria);
  const group = await candidates(ctx, draft.source);
  check(group, 404);
  const leadBot = group.bots.find((b) => b.id === draft.leadBotId);
  const reviewer = await activePerson(ctx, draft.reviewerId);
  check(leadBot && reviewer && group.defaultBot);
  return { defaultBot: group.defaultBot, leadBot, reviewer };
}

function previewHash(raw: string, d: IntentReviewDecision) {
  return hash(raw, d.subject, d.basis, d.deltaDigest, d.constraints, d.status, d.parent);
}
async function reviewOrder(
  ctx: Context,
  draft: Draft,
  confirmId: string,
  revision: number,
  digest: string,
  workId?: string,
) {
  try {
    const decision = await startPrivateWorkflow.intent.checkEntry({
      kind: "task",
      trigger: "04",
      phase: workId ? "confirm" : "preview",
      org: ctx.org,
      actor: ctx.userId,
      space: ctx.spaceId,
      tx: ctx.tx,
      orderTx: ctx.tx,
      version: String(revision),
      data: { ...draft, id: confirmId, revision, digest },
    });
    check(decision);
    return { review: decision, digest: previewHash(digest, decision) };
  } catch (error) {
    if (error instanceof ClientError) throw new WorkError(error.kind === "FORBIDDEN" ? 403 : 409);
    throw error;
  }
}
function digestOf(
  ctx: Context,
  id: string,
  revision: number,
  draft: Draft,
  choice: Awaited<ReturnType<typeof selected>>,
) {
  return hash(ctx.org, ctx.userId, ctx.spaceId, id, revision, draft, choice);
}

async function lockPreview(ctx: Context, id: string) {
  const { tx, org, userId, spaceId } = ctx;
  const {
    rows: [row],
  } = await tx.query<PreviewRow>(
    `SELECT revision,digest,default_bot_id,thread_id,message_id,expires_at>clock_timestamp() AS valid
       FROM torchling_governance.work_previews
      WHERE org=$1 AND creator_id=$2 AND confirm_id=$3 AND space_id=$4 FOR UPDATE`,
    [org, userId, id, spaceId],
  );
  check(row);
  return row;
}

async function existing(ctx: Context, id: string) {
  const { tx, org, userId, spaceId } = ctx;
  const {
    rows: [row],
  } = await tx.query<{ id: string; command_hash: string }>(
    `SELECT id,command_hash FROM torchling_governance.work_orders
      WHERE org=$1 AND creator_id=$2 AND confirm_id=$3 AND space_id=$4 FOR SHARE`,
    [org, userId, id, spaceId],
  );
  return row;
}

export async function recheckOrder(ctx: Context, w: ConfirmedOrder) {
  const { open } = content(ctx, "work_orders", w.id);
  const draft: Draft = {
    spaceId: ctx.spaceId,
    source: null,
    title: await open("title", w.title),
    objective: await open("objective", w.objective),
    scope: await open("scope", w.scope),
    deliverable: await open("deliverable", w.deliverable),
    criteria: await open("criteria", w.criteria),
    leadBotId: w.lead_bot_id,
    reviewerId: w.reviewer_id,
  };
  const choice = await selected(ctx, draft);
  check(choice.leadBot.authority === "ai-organization", 403);
  const current = await reviewOrder(
    ctx,
    draft,
    w.confirm_id,
    w.preview_revision,
    digestOf(ctx, w.confirm_id, w.preview_revision, draft, choice),
  );
  let expected = current.digest;
  if (isWave5(ctx)) {
    const {
      rows: [e],
    } = await ctx.tx.query(
      `SELECT e.origin_kind,e.origin_thread_id,e.origin_message_id,e.parent_work_id,e.breakdown_key,i.id intent_id,i.intent_revision,
   c.mechanism,c.max_parallel,c.max_steps,c.max_duration_sec,c.max_rounds,c.frozen_metric,c.roles_json,c.on_gap_action
   FROM torchling_governance.a_w5_work_extensions e LEFT JOIN torchling_governance.a_w5_work_intents i ON i.converted_work_id=e.work_id
   LEFT JOIN torchling_governance.a_w5_collab_configs c ON c.work_id=e.work_id WHERE e.work_id=$1`,
      [w.id],
    );
    check(e);
    check(
      await mappedBot(ctx, {
        kind: e.origin_kind,
        source: e.origin_thread_id
          ? { threadId: e.origin_thread_id, messageId: e.origin_message_id }
          : null,
        bot: w.lead_bot_id,
      }),
      403,
    );
    const m = {
      intentId: e.intent_id ?? undefined,
      intentRevision: e.intent_revision ?? undefined,
      parentWorkId: e.parent_work_id ?? undefined,
      breakdownKey: e.breakdown_key ?? undefined,
    };
    expected = boundDigest(current.digest, m);
    if (expected !== w.preview_digest)
      expected = boundDigest(current.digest, {
        ...m,
        collab: configSchema.parse({
          mechanism: e.mechanism,
          maxParallel: e.max_parallel,
          maxRounds: e.max_rounds,
          maxSteps: e.max_steps,
          maxDurationSec: e.max_duration_sec,
          frozenMetric: e.frozen_metric,
          onGapAction: e.on_gap_action,
          slots: e.roles_json,
        }),
      });
  }
  check(expected === w.preview_digest && current.review.status === "pass");
  return { draft, review: current.review };
}

export async function prepare(ctx: Context, input: z.infer<typeof preview> & Meta) {
  const {
    confirmId,
    previewRevision,
    intentId,
    intentRevision,
    parentWorkId,
    breakdownKey,
    collab,
    ...draft
  } = input;
  const meta = metadata({ intentId, intentRevision, parentWorkId, breakdownKey, collab });
  if (isWave5(ctx) && intentId && intentRevision) {
    await lockSerial(ctx, "task");
    const row = await verifyIntent(ctx, intentId, intentRevision, draft);
    check(!collab || collab.mechanism === row.collab_mechanism, 400);
  }
  if (parentWorkId) await parentChain(ctx, parentWorkId);
  const { org, userId, spaceId, tx } = ctx;
  const choice = await selected(ctx, draft);
  const thread = draft.source?.threadId ?? null;
  const message = draft.source?.messageId ?? null;
  const bind = async (rev: number) => {
    const current = await reviewOrder(
      ctx,
      draft,
      confirmId,
      rev,
      digestOf(ctx, confirmId, rev, draft, choice),
    );
    return { ...current, digest: boundDigest(current.digest, meta) };
  };
  const first = previewRevision === null ? await bind(1) : undefined;
  if (first) {
    await tx.query(
      `INSERT INTO torchling_governance.work_previews
         (org,creator_id,confirm_id,space_id,thread_id,message_id,revision,digest,default_bot_id)
       VALUES ($1,$2,$3,$4,$5,$6,1,$7,$8) ON CONFLICT DO NOTHING`,
      [org, userId, confirmId, spaceId, thread, message, first.digest, choice.defaultBot.id],
    );
  }
  const row = await lockPreview(ctx, confirmId);
  check(
    row.valid &&
      row.thread_id === thread &&
      row.message_id === message &&
      !(await existing(ctx, confirmId)),
  );
  let revision = row.revision;
  let { digest, review } = first && revision === 1 ? first : await bind(revision);
  if (row.digest !== digest) {
    check(previewRevision === revision);
    revision++;
    ({ digest, review } = await bind(revision));
    const updated = await tx.query(
      `UPDATE torchling_governance.work_previews SET revision=$5,digest=$6,default_bot_id=$7
        WHERE org=$1 AND creator_id=$2 AND confirm_id=$3 AND space_id=$4 AND revision=$8
          AND expires_at>clock_timestamp()`,
      [org, userId, confirmId, spaceId, revision, digest, choice.defaultBot.id, previewRevision],
    );
    check(updated.rowCount === 1);
  } else {
    check(
      previewRevision === null
        ? revision === 1
        : previewRevision === revision || previewRevision === revision - 1,
    );
  }
  if (intentId) await previewIntent(ctx, intentId, digest);
  return {
    ...meta,
    review: review && {
      status: review.status,
      conditions: review.constraints.map((c) => c.passWhen),
      summary: review.status === "exempt" ? undefined : review.findings,
    },
    confirmId,
    previewRevision: revision,
    previewDigest: digest,
    draft,
    defaultBot: ref(choice.defaultBot),
    leadBot: ref(choice.leadBot),
    reviewer: choice.reviewer,
    requiresReassignment: choice.defaultBot.id !== choice.leadBot.id,
  };
}

export async function createOrder(
  ctx: Context,
  input: z.infer<typeof create> & Meta,
  routine = false,
) {
  const run = () => commitOrder(ctx, input, routine);
  if (isWave5(ctx) && input.draft.source && !input.parentWorkId) {
    return groupIntake(ctx, input.draft.source, input.confirmId, input.draft.leadBotId, run);
  }
  return run();
}
async function commitOrder(ctx: Context, input: z.infer<typeof create> & Meta, routine: boolean) {
  const meta = metadata(input);
  if (isWave5(ctx)) await lockSerial(ctx, "task");
  const pending =
    meta.intentId && meta.intentRevision
      ? await verifyIntent(
          ctx,
          meta.intentId,
          meta.intentRevision,
          input.draft,
          input.previewDigest,
        )
      : null;
  const { confirmId, previewRevision, previewDigest, draft, reassignmentDigest } = input;
  const { tx, org, userId, spaceId, me } = ctx;
  check(draft.spaceId === spaceId, 403);
  const preview = await lockPreview(ctx, confirmId);
  check(
    preview.thread_id === (draft.source?.threadId ?? null) &&
      preview.message_id === (draft.source?.messageId ?? null),
  );
  const digest = hash(org, userId, spaceId, "create", input);
  const prior = await existing(ctx, confirmId);
  if (prior) {
    if (draft.source) check(await candidates(ctx, draft.source), 404);
    check(prior.command_hash === digest);
    const original = await receipt(ctx, prior.id, confirmId, digest);
    check(original);
    if (!isWave5(ctx)) return original;
    check(!pending || pending.converted_work_id === prior.id);
    const {
      rows: [number],
    } = await tx.query<{ task_no: string }>(
      "SELECT task_no FROM torchling_governance.a_w5_work_extensions WHERE work_id=$1",
      [prior.id],
    );
    check(number);
    return { ...original, taskNo: number.task_no };
  }
  check(preview.valid && preview.revision === previewRevision && preview.digest === previewDigest);
  const choice = await selected(ctx, draft);
  const { leadBot, defaultBot, reviewer } = choice;
  check(preview.default_bot_id === defaultBot.id);
  check(reassignmentDigest === (defaultBot.id === leadBot.id ? null : previewDigest));
  const workId = randomUUID();
  const current = await reviewOrder(
    ctx,
    draft,
    confirmId,
    previewRevision,
    digestOf(ctx, confirmId, previewRevision, draft, choice),
    workId,
  );
  check(boundDigest(current.digest, meta) === previewDigest);
  if (isWave5(ctx)) {
    const ids = meta.parentWorkId ? [meta.parentWorkId, workId].sort() : [workId];
    for (const id of ids) await taskGate(ctx, id);
    if (meta.parentWorkId) {
      // The child has no physical row until INSERT. Its gate protects the absent key.
      const locked = await tx.query(
        "SELECT id FROM torchling_governance.work_orders WHERE org=$1 AND space_id=$2 AND id=ANY($3::uuid[]) ORDER BY id FOR UPDATE",
        [org, spaceId, ids],
      );
      check(locked.rowCount === 1 && locked.rows[0]?.id === meta.parentWorkId);
      const ext = await tx.query(
        "SELECT work_id FROM torchling_governance.a_w5_work_extensions WHERE org=$1 AND space_id=$2 AND work_id=ANY($3::uuid[]) ORDER BY work_id FOR UPDATE",
        [org, spaceId, ids],
      );
      check(ext.rowCount === 1 && ext.rows[0]?.work_id === meta.parentWorkId);
      await parentChain(ctx, meta.parentWorkId);
    }
  }
  const { seal } = content(ctx, "work_orders", workId);
  const saved = await tx.query(
    `INSERT INTO torchling_governance.work_orders
       (id,org,space_id,creator_id,creator_name,confirm_id,preview_revision,preview_digest,
        default_bot_id,reassignment_digest,command_hash,thread_id,message_id,title,objective,scope,
        deliverable,criteria,lead_bot_id,lead_bot_name,reviewer_id,reviewer_name)
     SELECT $1,org,space_id,creator_id,$5,confirm_id,revision,digest,default_bot_id,$7,$8,CASE WHEN $18::boolean THEN thread_id END,
            CASE WHEN $18::boolean THEN message_id END,$9,$10,$11,$12,$13,$14,$15,$16,$17
       FROM torchling_governance.work_previews
      WHERE org=$2 AND space_id=$3 AND creator_id=$4 AND confirm_id=$6 AND expires_at>clock_timestamp()`,
    [
      workId,
      org,
      spaceId,
      userId,
      me.name,
      confirmId,
      reassignmentDigest,
      digest,
      await seal("title", draft.title),
      await seal("objective", draft.objective),
      await seal("scope", draft.scope),
      await seal("deliverable", draft.deliverable),
      await seal("criteria", draft.criteria),
      leadBot.id,
      leadBot.name,
      reviewer.id,
      reviewer.name,
      !!draft.source && !meta.parentWorkId,
    ],
  );
  check(saved.rowCount === 1);
  const assigned = await tx.query(
    `INSERT INTO torchling_governance.work_assignments
       (org,space_id,work_id,bot_id,granted_by,authority,ai_org_id,leader_revision)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      org,
      spaceId,
      workId,
      leadBot.id,
      userId,
      leadBot.authority,
      leadBot.ai_org_id,
      leadBot.leader_revision,
    ],
  );
  check(assigned.rowCount === 1);
  let taskNo: string | undefined;
  if (isWave5(ctx)) {
    const serial = pending
      ? await convertIntent(ctx, pending.id, workId)
      : await allocateLocked(ctx, "task", { objectId: workId });
    const anchor: import("../../torchling/wave5/work-dynamic-cards.js").Anchor = pending
      ? intentAnchor(pending)
      : {
          kind: draft.source
            ? groupKind(draft.source)
            : routine
              ? ("routine" as const)
              : ("manual" as const),
          source: draft.source,
          bot: leadBot.id,
        };
    const config =
      meta.collab ?? defaultConfig(pending?.collab_mechanism ?? "single", draft.criteria);
    check(!pending || pending.collab_mechanism === config.mechanism);
    const ext = await tx.query(
      `INSERT INTO torchling_governance.a_w5_work_extensions(org,space_id,work_id,serial_no,task_no,parent_work_id,breakdown_key,origin_kind,is_group_root,origin_thread_id,origin_message_id,collab_mechanism,assigned_user_id)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        org,
        spaceId,
        workId,
        serial.n,
        serial.code,
        meta.parentWorkId ?? null,
        meta.breakdownKey ?? null,
        anchor.kind,
        !!draft.source && !meta.parentWorkId,
        anchor.source?.threadId ?? null,
        anchor.source?.messageId ?? null,
        config.mechanism,
        userId,
      ],
    );
    check(ext.rowCount === 1);
    await newConfig(ctx, workId, config);
    if (!meta.parentWorkId)
      await anchorCard(ctx, anchor, {
        intentId: pending?.id ?? null,
        workId,
        revision: pending?.intent_revision ?? 1,
      });
    taskNo = serial.code;
  }
  const created = await record(
    ctx,
    confirmId,
    digest,
    { workId, revision: 1, action: "create", state: "open", deliveryId: null, replayed: false },
    reviewer,
  );
  return taskNo ? { ...created, taskNo } : created;
}
