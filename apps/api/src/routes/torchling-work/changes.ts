import { randomUUID } from "node:crypto";
import { ClientError } from "@rakazo/core";
import { startPrivateWorkflow } from "@rakazo/db";
import type { z } from "zod";
import { closeRound } from "../../torchling/wave5/collab-config.js";
import { verifyEvidence } from "../../torchling/wave5/collab-lineage-guard.js";
import { activePerson, isWave5 } from "./access.js";
import type { BotSubmission, Delegation } from "./bot-delivery.js";
import { botProof } from "./bot-delivery.js";
import type { Change, ConfirmedOrder, Context, Order, Result, review, submit } from "./model.js";
import { check, hash, permissions, reviewerOf, WorkError } from "./model.js";
import { reviewBlock } from "./review-guard/ledger.js";
import { content, loadOrder, receipt, record } from "./storage.js";

type Batch = {
  batch_no: number;
  criteria_version: number;
  summary: string;
  version: string;
  evidence: string;
  manifest_hash: string;
  decision: "approve" | "return" | null;
  failed: boolean;
  conflict: boolean;
};

async function batch(ctx: Context, work: Order, id: string) {
  const { tx, org, spaceId } = ctx;
  check(id === work.current_delivery_id);
  const {
    rows: [row],
  } = await tx.query<Batch>(
    `SELECT d.batch_no,d.criteria_version,d.summary,d.version,d.evidence,d.manifest_hash,r.decision,
            guard.failed,guard.conflict
       FROM torchling_governance.work_deliveries d
       LEFT JOIN torchling_governance.work_reviews r
         ON r.org=d.org AND r.space_id=d.space_id AND r.work_id=d.work_id AND r.delivery_id=d.id
       CROSS JOIN LATERAL (
         SELECT coalesce(bool_or(g.kind='failed'),false) AS failed,
                coalesce(bool_or(g.kind='conflict'),false) AS conflict
           FROM torchling_governance.work_review_ledger(d.org,d.space_id,d.work_id) g
          WHERE g.delivery_id=d.id AND g.active
       ) guard
      WHERE d.org=$1 AND d.space_id=$2 AND d.work_id=$3 AND d.id=$4`,
    [org, spaceId, work.id, id],
  );
  check(row && row.criteria_version === work.criteria_version);
  return row;
}

async function deliver(
  ctx: Context,
  work: ConfirmedOrder,
  data: z.infer<typeof submit>,
  digest: string,
  delegation?: Delegation,
): Promise<Result> {
  const { tx, org, me, spaceId } = ctx;
  const submitter = delegation?.bot ?? me;
  check(
    data.criteriaVersion === work.criteria_version &&
      data.previousDeliveryId === work.current_delivery_id,
  );
  let batchNo = 1;
  if (data.previousDeliveryId !== null) {
    const prior = await batch(ctx, work, data.previousDeliveryId);
    check(work.state === "returned" && prior.decision === "return");
    batchNo = prior.batch_no + 1;
  } else check(work.state === "open");

  const original = content(ctx, "work_orders", work.id);
  try {
    await startPrivateWorkflow.intent.checkEntry({
      kind: "task",
      trigger: "09",
      phase: "deliver",
      org,
      actor: ctx.userId,
      space: spaceId,
      tx,
      version: String(work.criteria_version),
      orderTx: tx,
      delivery: {
        original: async () => ({
          title: await original.open("title", work.title),
          objective: await original.open("objective", work.objective),
          criteria: await original.open("criteria", work.criteria),
          scope: await original.open("scope", work.scope),
          deliverable: await original.open("deliverable", work.deliverable),
        }),
        confirmId: work.confirm_id,
        revision: String(work.preview_revision),
        manifest: hash(data.summary, data.version, data.evidence),
        evidence: data.evidence,
      },
      data: { id: work.id, reviewer: work.reviewer_id, requestId: data.requestId, digest },
    });
  } catch (error) {
    if (error instanceof ClientError) {
      if (error.kind === "FORBIDDEN") throw new WorkError(403);
      if (error.message.includes("证据")) throw new WorkError(400, false, "evidence");
      throw new WorkError(409, false, "intent");
    }
    throw error;
  }
  const deliveryId = randomUUID();
  const { seal } = content(ctx, "work_deliveries", deliveryId);
  const { requestId, summary, version, evidence, criteriaVersion } = data;
  const saved = await tx.query(
    `INSERT INTO torchling_governance.work_deliveries
      (id,org,space_id,work_id,batch_no,previous_delivery_id,submitter_id,submitter_name,criteria_version,
       request_id,command_hash,manifest_hash,summary,version,evidence,submitter_is_bot,
       delegated_by_user_id,delegated_by_name,run_id,artifact_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) ON CONFLICT DO NOTHING`,
    [
      deliveryId,
      org,
      spaceId,
      work.id,
      batchNo,
      data.previousDeliveryId,
      submitter.id,
      submitter.name,
      criteriaVersion,
      requestId,
      digest,
      hash(summary, version, evidence),
      await seal("summary", summary),
      await seal("version", version),
      await seal("evidence", evidence),
      !!delegation,
      delegation ? me.id : null,
      delegation ? me.name : null,
      delegation?.runId ?? null,
      delegation?.artifactId ?? null,
    ],
  );
  check(saved.rowCount === 1);
  return {
    workId: work.id,
    revision: work.revision + 1,
    action: "submit",
    state: "pending_review",
    deliveryId,
    replayed: false,
  };
}

async function decide(
  ctx: Context,
  work: Order,
  data: z.infer<typeof review>,
  digest: string,
): Promise<Result> {
  const { tx, org, spaceId, me } = ctx;
  const { deliveryId, decision, reason, criteriaVersion } = data;
  check(criteriaVersion === work.criteria_version);
  const current = await batch(ctx, work, deliveryId);
  check(current.decision === null);
  const block = reviewBlock(current);
  if (block) throw new WorkError(409, false, block);
  const { open } = content(ctx, "work_deliveries", deliveryId);
  const summary = await open("summary", current.summary);
  const version = await open("version", current.version);
  const evidence = await open("evidence", current.evidence);
  check(
    summary.trim() &&
      version.trim() &&
      evidence.trim() &&
      current.manifest_hash === hash(summary, version, evidence),
  );
  const { seal } = content(ctx, "work_reviews", deliveryId);
  const saved = await tx.query(
    `INSERT INTO torchling_governance.work_reviews
       (delivery_id,org,space_id,work_id,reviewer_id,reviewer_name,criteria_version,expected_revision,
        request_id,command_hash,decision,reason)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING`,
    [
      deliveryId,
      org,
      spaceId,
      work.id,
      me.id,
      me.name,
      criteriaVersion,
      data.expectedRevision,
      data.requestId,
      digest,
      decision,
      reason === null ? null : await seal("reason", reason),
    ],
  );
  check(saved.rowCount === 1);
  return {
    workId: work.id,
    revision: work.revision + 1,
    action: decision,
    state: decision === "approve" ? "approved" : "returned",
    deliveryId,
    replayed: false,
  };
}

type Lifecycle = {
  reviewer: (ctx: Context, id: string, next: string) => Promise<void>;
  approved: (ctx: Context, id: string) => Promise<void>;
};
let lifecycle: Lifecycle | undefined;
export function bindWorkLifecycle(hooks: Lifecycle) {
  lifecycle = hooks;
}
export async function changeOrder(
  ctx: Context,
  id: string,
  command: Change | { kind: "submitBot"; data: BotSubmission },
) {
  const { tx, org, spaceId, userId } = ctx;
  const work = await loadOrder(ctx, id, true);
  // A receipt proves what happened, never who is allowed to read it now.
  check((command.kind === "review" ? work.reviewer_id : work.creator_id) === userId, 403);
  const { requestId, expectedRevision } = command.data;
  const proof = command.kind === "submitBot" ? await botProof(ctx, work, command.data) : undefined;
  const digest = proof
    ? hash(
        org,
        spaceId,
        userId,
        id,
        command.kind,
        command.data,
        proof.delegation.bot.id,
        proof.submission,
      )
    : hash(org, spaceId, userId, id, command.kind, command.data);
  const prior = await receipt(ctx, id, requestId, digest, proof?.delegation.bot);
  if (prior) return prior;
  if (expectedRevision !== work.revision) {
    throw new WorkError(409, false, command.kind === "submit" ? "stale" : undefined);
  }
  const previous = reviewerOf(work);
  let reviewer = previous;
  let result: Result;
  if (command.kind === "setReviewer") {
    check(
      permissions(work, userId, false).canSetReviewer && command.data.reviewerId !== previous.id,
    );
    const next = await activePerson(ctx, command.data.reviewerId);
    check(next);
    reviewer = next;
    result = {
      workId: id,
      revision: work.revision + 1,
      action: "setReviewer",
      state: work.state,
      deliveryId: work.current_delivery_id,
      replayed: false,
    };
  } else {
    if (isWave5(ctx)) {
      const evidence =
        command.kind === "submitBot"
          ? proof?.submission.evidence
          : command.kind === "submit"
            ? command.data.evidence
            : null;
      if (command.kind !== "review" && !evidence?.trim())
        throw new WorkError(400, false, "evidence");
      if (command.kind !== "review" && work.current_delivery_id) {
        const previousBatch = await batch(ctx, work, work.current_delivery_id);
        const blocked = reviewBlock(previousBatch);
        if (blocked) throw new WorkError(409, false, blocked);
      }
      const round = await verifyEvidence(ctx, id, proof?.delegation.bot.id);
      if (round?.state === "active" && command.kind !== "review")
        await closeRound(ctx, round, "done");
    }
    const allowed = permissions(work, userId, !!(await activePerson(ctx, work.reviewer_id)));
    if (command.kind === "submitBot") {
      check(allowed.canSubmit && proof);
      result = await deliver(ctx, work, proof.submission, digest, proof.delegation);
    } else if (command.kind === "submit") {
      check(allowed.canSubmit);
      result = await deliver(ctx, work, command.data, digest);
    } else {
      check(allowed.canReview);
      result = await decide(ctx, work, command.data, digest);
    }
  }
  const saved = await tx.query(
    `UPDATE torchling_governance.work_orders SET state=$5,revision=revision+1,
       current_delivery_id=$6,reviewer_id=$7,reviewer_name=$8,updated_at=clock_timestamp()
     WHERE org=$1 AND space_id=$2 AND id=$3 AND revision=$4 AND state=$9
       AND current_delivery_id IS NOT DISTINCT FROM $10 AND reviewer_id=$11 AND criteria_version=$12`,
    [
      org,
      spaceId,
      id,
      expectedRevision,
      result.state,
      result.deliveryId,
      reviewer.id,
      reviewer.name,
      work.state,
      work.current_delivery_id,
      work.reviewer_id,
      work.criteria_version,
    ],
  );
  check(saved.rowCount === 1);
  if (isWave5(ctx)) {
    if (result.state === "pending_review" || result.state === "approved") {
      await tx.query(
        `UPDATE torchling_governance.a_w5_work_decisions
         SET status='superseded',version=version+1,updated_at=clock_timestamp()
         WHERE org_id=$1 AND space_id=$2 AND work_item_id=$3 AND status='open'`,
        [org, spaceId, id],
      );
      if (ctx.userId === work.creator_id)
        await tx.query(
          `UPDATE torchling_governance.a_w5_work_attempts
         SET exec_state='running',waiting_for_user_id=NULL,waiting_question_id=NULL,updated_at=clock_timestamp()
         WHERE org=$1 AND space_id=$2 AND work_id=$3 AND is_current AND exec_state='waiting_input'`,
          [org, spaceId, id],
        );
    }
    if (command.kind === "setReviewer") await lifecycle?.reviewer(ctx, id, reviewer.id);
    if (result.action === "approve") await lifecycle?.approved(ctx, id);
    await tx.query(
      "UPDATE torchling_governance.a_w5_work_dynamic_cards SET latest_revision=greatest(latest_revision,$2),updated_at=now() WHERE work_id=$1",
      [id, result.revision],
    );
  }
  return record(
    ctx,
    requestId,
    digest,
    result,
    reviewer,
    command.kind === "setReviewer" ? previous : undefined,
    proof?.delegation.bot,
  );
}
