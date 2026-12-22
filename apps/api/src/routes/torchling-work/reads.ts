import { isolatedOrg } from "../../torchling/directory-grants/model.js";
import { localOrcaHostEnabled } from "../../torchling/execution/local-orca-policy.js";
import { blind, disclose, progress, sealAccess } from "../../torchling/wave5/collab-blind-seal.js";
import { board } from "../../torchling/wave5/collab-board.js";
import { latestRound } from "../../torchling/wave5/collab-config.js";
import { detailProjection } from "../../torchling/wave5/work-overview.js";
import { supplements } from "../../torchling/wave5/work-supplements.js";
import { activePerson, activeReader, candidates, isWave5, workReader } from "./access.js";
import { delegationSummary } from "./delegations.js";
import type { Action, Context, Order, Source, State } from "./model.js";
import { permissions, reviewerOf } from "./model.js";
import { dispatchState } from "./review-guard/dispatch-state.js";
import { reviewLedger } from "./review-guard/ledger.js";
import { content, loadOrder, loadOrderReadOnly } from "./storage.js";

type Summary = Omit<
  Order,
  "objective" | "scope" | "deliverable" | "criteria" | "thread_id" | "message_id"
>;

async function summarize(ctx: Context, row: Summary) {
  return {
    id: row.id,
    title: await content(ctx, "work_orders", row.id).open("title", row.title),
    state: row.state,
    revision: row.revision,
    criteriaVersion: row.criteria_version,
    currentDeliveryId: row.current_delivery_id,
    creator: { id: row.creator_id, name: row.creator_name },
    reviewer: reviewerOf(row),
    leadBot: { id: row.lead_bot_id, name: row.lead_bot_name },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

type ListRow = Summary & Pick<Order, "objective"> & { project: boolean };
type Page = {
  limit: number;
  offset: number;
  q?: string;
  state?: State;
  collaboration?: "created" | "review" | "joint";
  updated?: "asc" | "desc";
};
const scope =
  "FROM torchling_governance.work_orders WHERE org=$1 AND space_id=$2 AND (creator_id=$3 OR reviewer_id=$3) AND showcase_archived_at IS NULL";
const legacyProjection = `SELECT id,title,objective,state,revision,criteria_version,current_delivery_id,creator_id,
 creator_name,reviewer_id,reviewer_name,lead_bot_id,lead_bot_name,created_at,updated_at,
 EXISTS(SELECT 1 FROM torchling_governance.visible_workspaces($1,$3) WHERE id=$2 AND kind='project') AS project
 ${scope}`;

async function listItem(ctx: Context, row: ListRow) {
  const item = await summarize(ctx, row);
  const objective = await content(ctx, "work_orders", row.id).open("objective", row.objective);
  return {
    item: {
      ...item,
      space: ctx.space,
      projectName: row.project ? ctx.space.name : null,
      assignee: { ...item.leadBot, kind: "bot" as const },
      summary: Array.from(objective.trim().replace(/[^\S\r\n]+/gu, " "))
        .slice(0, 180)
        .join(""),
    },
    objective,
  };
}

export async function list(
  ctx: Context,
  { limit, offset, q, state, collaboration, updated }: Page,
) {
  const { org, spaceId, userId, space, tx, me } = ctx;
  const restrict =
    collaboration === "joint"
      ? " AND creator_id<>reviewer_id"
      : collaboration === "created"
        ? " AND creator_id=$3"
        : collaboration === "review"
          ? " AND reviewer_id=$3"
          : "";
  const sort = updated === "asc" ? "ORDER BY updated_at ASC,id" : "ORDER BY updated_at DESC,id";
  const args = [org, spaceId, userId];
  const projection = isWave5(ctx)
    ? legacyProjection.replace("(creator_id=$3 OR reviewer_id=$3)", workReader)
    : legacyProjection;
  const authorizedScope = isWave5(ctx)
    ? scope.replace("(creator_id=$3 OR reviewer_id=$3)", workReader)
    : scope;
  const counts = { open: 0, pending_review: 0, returned: 0, approved: 0 };
  const items: Awaited<ReturnType<typeof listItem>>["item"][] = [];
  const needle = q?.normalize("NFKC").toLowerCase();
  if (!needle) {
    const grouped = await tx.query<{ state: State; n: number }>(
      `SELECT state,count(*)::int AS n ${authorizedScope}${restrict} GROUP BY state`,
      args,
    );
    for (const row of grouped.rows) counts[row.state] = row.n;
    const { rows } = await tx.query<ListRow>(
      `${projection}${restrict} AND ($4::text IS NULL OR state=$4)
 ${sort} LIMIT $5 OFFSET $6`,
      [...args, state ?? null, limit, offset],
    );
    for (const row of rows) items.push((await listItem(ctx, row)).item);
  } else {
    // Never search ciphertext or materialize an unbounded plaintext set. The cursor
    // belongs to this request's transaction. Only authorized rows reach the codec.
    await tx.query(
      `DECLARE work_search NO SCROLL CURSOR FOR ${projection}${restrict} ${sort}`,
      args,
    );
    let matched = 0;
    for (;;) {
      const { rows } = await tx.query<ListRow>("FETCH FORWARD 64 FROM work_search");
      for (const row of rows) {
        const { item, objective } = await listItem(ctx, row);
        if (
          ![
            item.title,
            objective,
            item.creator.name,
            item.reviewer.name,
            item.leadBot.name,
            item.space.name,
          ].some((v) => v.normalize("NFKC").toLowerCase().includes(needle))
        )
          continue;
        counts[row.state]++;
        if (state && state !== row.state) continue;
        if (matched++ >= offset && items.length < limit) items.push(item);
      }
      if (rows.length < 64) break;
    }
    await tx.query("CLOSE work_search");
  }
  const total = state ? counts[state] : Object.values(counts).reduce((n, v) => n + v, 0);
  return { me, space, items, counts, total, hasMore: offset + items.length < total };
}

type DeliveryRow = {
  id: string;
  batch_no: number;
  submitter_id: string;
  submitter_name: string;
  submitter_is_bot: boolean;
  delegated_by_user_id: string | null;
  delegated_by_name: string | null;
  submitted_at: Date;
  summary: string;
  version: string;
  evidence: string;
  criteria_version: number;
  decision: "approve" | "return" | null;
  reviewer_id: string | null;
  reviewer_name: string | null;
  reason: string | null;
  reviewed_at: Date | null;
};

async function deliveries(ctx: Context, id: string) {
  const { rows } = await ctx.tx.query<DeliveryRow>(
    `SELECT d.id,d.batch_no,d.submitter_id,d.submitter_name,d.submitted_at,d.criteria_version,d.summary,
            d.submitter_is_bot,d.delegated_by_user_id,d.delegated_by_name,
            d.version,d.evidence,r.decision,r.reviewer_id,r.reviewer_name,r.reason,r.reviewed_at
       FROM torchling_governance.work_deliveries d
       LEFT JOIN torchling_governance.work_reviews r
         ON r.org=d.org AND r.space_id=d.space_id AND r.work_id=d.work_id AND r.delivery_id=d.id
      WHERE d.org=$1 AND d.space_id=$2 AND d.work_id=$3 ORDER BY d.batch_no`,
    [ctx.org, ctx.spaceId, id],
  );
  return Promise.all(
    rows.map(async (row) => {
      const { open } = content(ctx, "work_deliveries", row.id);
      return {
        id: row.id,
        batchNo: row.batch_no,
        submitter: { id: row.submitter_id, name: row.submitter_name },
        submitterKind: row.submitter_is_bot ? "bot" : "human",
        delegatedBy:
          row.delegated_by_user_id === null
            ? null
            : { id: row.delegated_by_user_id, name: row.delegated_by_name },
        submittedAt: row.submitted_at,
        summary: await open("summary", row.summary),
        version: await open("version", row.version),
        evidence: await open("evidence", row.evidence),
        criteriaVersion: row.criteria_version,
        review:
          row.decision === null
            ? null
            : {
                reviewer: { id: row.reviewer_id, name: row.reviewer_name },
                decision: row.decision,
                reviewedAt: row.reviewed_at,
                reason:
                  row.reason === null
                    ? null
                    : await content(ctx, "work_reviews", row.id).open("reason", row.reason),
              },
      };
    }),
  );
}

type EventRow = {
  revision: number;
  action: Action;
  actor_id: string;
  actor_name: string;
  actor_is_bot: boolean;
  occurred_at: Date;
  delivery_id: string | null;
  previous_reviewer_id: string | null;
  previous_reviewer_name: string | null;
  reviewer_id: string;
  reviewer_name: string;
};

async function events(ctx: Context, id: string) {
  const { rows } = await ctx.tx.query<EventRow>(
    `SELECT revision,action,actor_id,actor_name,actor_is_bot,occurred_at,delivery_id,previous_reviewer_id,
            previous_reviewer_name,reviewer_id,reviewer_name
       FROM torchling_governance.work_events
      WHERE org=$1 AND space_id=$2 AND work_id=$3 ORDER BY revision`,
    [ctx.org, ctx.spaceId, id],
  );
  return rows.map((row) => ({
    revision: row.revision,
    action: row.action,
    actor: { id: row.actor_id, name: row.actor_name },
    actorKind: row.actor_is_bot ? "bot" : "human",
    at: row.occurred_at,
    deliveryId: row.delivery_id,
    reviewer: { id: row.reviewer_id, name: row.reviewer_name },
    previousReviewer:
      row.previous_reviewer_id === null
        ? null
        : { id: row.previous_reviewer_id, name: row.previous_reviewer_name },
  }));
}

async function readableGroup(ctx: Context, pair: Source) {
  const managed = pair.threadId.startsWith("tlt_");
  const {
    rows: [row],
  } = await ctx.tx.query<{ id: string }>(
    managed
      ? `SELECT g.group_id id FROM torchling_governance.group_conversations g
 JOIN torchling_governance.group_readable_messages m ON m.group_id=g.group_id AND m.org=g.org AND m.space_id=g.space_id
 WHERE g.org=$1 AND g.space_id=$2 AND g.thread_id=$3 AND m.message_id=$4`
      : `SELECT g.id FROM public.chat_groups g JOIN public.threads t ON t."groupId"=g.id JOIN public.messages m ON m."threadId"=t.id
 WHERE g."userId"=$1 AND g."spaceId"=$2 AND t.id=$3 AND m.id=$4 AND g."archivedAt" IS NULL`,
    [managed ? ctx.org : ctx.userId, ctx.spaceId, pair.threadId, pair.messageId],
  );
  return row ? { managedGroupId: managed ? row.id : null } : null;
}
// Read only the same redacted columns as the maintenance projection. The
// legacy function requests share locks internally, even for the detail page.
async function readLedger(ctx: Context, row: Order) {
  const { rows } = await ctx.tx.query(
    `SELECT event_id,delivery_id,kind,late,resolves,expected_revision,revision,occurred_at FROM torchling_governance.work_review_events
 WHERE org=$1 AND space_id=$2 AND work_id=$3 ORDER BY ordinal`,
    [ctx.org, ctx.spaceId, row.id],
  );
  const cleared = new Set(
    rows.filter((r) => !r.late && r.kind === "recovered").map((r) => r.resolves),
  );
  const active = rows.filter(
    (r) => !r.late && r.delivery_id === row.current_delivery_id && !cleared.has(r.event_id),
  );
  const block = active.some((r) => r.kind === "failed")
    ? ("failed" as const)
    : active.some((r) => r.kind === "conflict")
      ? ("conflict" as const)
      : null;
  return {
    block,
    reviewEvents: rows.map((r) => ({
      eventId: r.event_id,
      deliveryId: r.delivery_id,
      kind: r.late ? "late_" + r.kind : r.kind,
      resolves: r.resolves,
      expectedRevision: r.expected_revision,
      revision: r.revision,
      at: r.occurred_at,
      source: "maintenance",
    })),
  };
}
export async function detail(
  ctx: Context,
  id: string,
  dispatchEnabled = false,
  trustedSlot?: (dispatch: string, slot: string) => Promise<boolean>,
  fiveB = false,
) {
  const p1 = isWave5(ctx);
  const row = p1 ? await loadOrderReadOnly(ctx, id) : await loadOrder(ctx, id, false);
  const reviewerActive = !!(await (p1 ? activeReader : activePerson)(ctx, row.reviewer_id));
  const { block, reviewEvents } = p1 ? await readLedger(ctx, row) : await reviewLedger(ctx, row);
  const sealProgress = p1 ? await progress(ctx, id) : null;
  let source: Source | null = null;
  let sourceGroupId: string | null = null;
  if (
    row.thread_id &&
    row.message_id &&
    (row.creator_id === ctx.userId || row.thread_id.startsWith("tlt_"))
  ) {
    const pair = { threadId: row.thread_id, messageId: row.message_id };
    const permitted = p1 ? await readableGroup(ctx, pair) : await candidates(ctx, pair);
    if (permitted) {
      source = pair;
      sourceGroupId = permitted.managedGroupId ?? null;
    }
  }
  const { open } = content(ctx, "work_orders", row.id);
  const history = await deliveries(ctx, id);
  const current = history.find((d) => d.id === row.current_delivery_id);
  const allowed = permissions(row, ctx.userId, reviewerActive, block);
  allowed.canReview =
    allowed.canReview &&
    current?.criteriaVersion === row.criteria_version &&
    current.review === null;
  const canDispatch =
    dispatchEnabled &&
    allowed.canSubmit &&
    !row.thread_id &&
    !row.message_id &&
    row.state === "open" &&
    row.creator_id === ctx.userId &&
    (
      await ctx.tx.query(
        "SELECT 1 FROM torchling_governance.work_assignments WHERE org=$1 AND space_id=$2 AND work_id=$3 AND granted_by=$4 AND bot_id=$5 AND authority='ai-organization'",
        [ctx.org, ctx.spaceId, row.id, ctx.userId, row.lead_bot_id],
      )
    ).rowCount === 1;
  const round = p1 ? await latestRound(ctx, id) : null;
  const active = round?.state === "active" && row.creator_id === ctx.userId && row.state === "open";
  const seal = active ? await sealAccess(ctx, round) : undefined;
  const slots = p1 ? await board(ctx, id) : [];
  for (const slot of slots) {
    slot.canClaim = !!(
      active &&
      !blind(round) &&
      !round.expired &&
      slot.state === "ready" &&
      round.roles_json.some((s) => s.slotKey === slot.slotKey) &&
      (await trustedSlot?.(round.dispatch_id, slot.slotKey))
    );
  }
  const buttons = {
    canUnseal: seal?.canUnseal === true,
    canClaim: slots.some((s) => s.canClaim),
    ...allowed,
    canDispatch,
    canApprove: allowed.canReview,
    canReturn: allowed.canReview,
  };

  const projection = p1 ? await detailProjection(ctx, id, buttons) : undefined;
  const extra = p1
    ? {
        ...projection,
        supplements: await supplements(ctx, id),
        sealProgress,
        board: slots,
        unsealedDrafts: await disclose(ctx, id),
        collabProgress: round
          ? {
              ...sealProgress,
              mechanism: round.mechanism,
              roundNo: round.round_no,
              dispatchId: round.dispatch_id,
              targetVersion: seal?.targetVersion,
              maxRounds: round.max_rounds,
              noImproveStreak: round.no_improve_streak,
              board: slots,
            }
          : undefined,
      }
    : {};
  return {
    me: ctx.me,
    space: ctx.space,
    work: {
      ...(await summarize(ctx, row)),
      ...extra,
      source,
      sourceGroupId,
      reviewerActive,
      delegations: await delegationSummary(ctx, row),
      ...(await dispatchState(ctx, row, block, dispatchEnabled)),
      objective: await open("objective", row.objective),
      scope: await open("scope", row.scope),
      deliverable: await open("deliverable", row.deliverable),
      criteria: await open("criteria", row.criteria),
    },
    ...(p1 ? { localExecutionEnabled: isolatedOrg() === ctx.org && localOrcaHostEnabled() } : {}),
    ...(fiveB &&
    projection &&
    (!["04", "05"].includes(projection.collabMechanism) ||
      (sealProgress && "bodyAccessible" in sealProgress && sealProgress.bodyAccessible))
      ? {
          fiveB: { enabled: true, canPlan: projection.allowedActions.includes("reschedule") },
        }
      : {}),
    permissions: p1 ? buttons : canDispatch ? { ...allowed, canDispatch } : allowed,
    reviewEvents,
    deliveries: history,
    events: await events(ctx, id),
  };
}
