import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { wave5CrossDelegation } from "../../../../../packages/contracts/src/torchling-wave5-trace-cross.js";
import { createOrder, orderCreate } from "../../routes/torchling-work/creation.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, hash, parse } from "../../routes/torchling-work/model.js";
import { loadOrder } from "../../routes/torchling-work/storage.js";
import { ensureWorkSchedule } from "./schedule-projection.js";
import { gate } from "./serial-allocator.js";

export async function crossDelegate(
  ctx: Context,
  workId: string,
  x: z.infer<typeof wave5CrossDelegation>,
) {
  const { org, spaceId, userId, tx } = ctx;
  const {
    rows: [head],
  } = await tx.query(
    "SELECT workflow_id,source_space_id,target_space_id FROM torchling_governance.a_cross_org_run_deliveries WHERE org=$1 AND id=$2",
    [org, x.crossDeliveryId],
  );
  const target = x.endpointSide === "target";
  check(head && (target ? head.target_space_id : head.source_space_id) === spaceId, 404);
  await gate(ctx, `cwf:flow:${org}:${head.workflow_id}`);
  await gate(ctx, `cwf:pair:${org}:${head.source_space_id}->${head.target_space_id}`);
  // Claim the target slot before touching the number pool or creating T14.
  await gate(
    ctx,
    "w5:handoff:" +
      hash(org, head.source_space_id, head.target_space_id, x.handoffKey, x.endpointSide),
  );
  const {
    rows: [proof],
  } = await tx.query(
    `SELECT d.id,d.run_id,d.workflow_id,d.edge_id,d.graph_digest,d.workflow_auth_version
 FROM torchling_governance.a_cross_org_run_deliveries d JOIN torchling_governance.a_cross_org_run_delivery_payloads dp ON dp.org=d.org AND dp.delivery_id=d.id
 WHERE d.org=$1 AND d.id=$2 AND d.source_space_id=$3 AND d.target_space_id=$4 AND d.delivery_state='delivered' AND d.approval_state IN ('approved','not_required')
 AND dp.delivered_payload_json->>'artifactRef'=$5 AND dp.artifact_version::text=$6 AND dp.artifact_hash=$7`,
    [
      org,
      x.crossDeliveryId,
      head.source_space_id,
      head.target_space_id,
      x.artifactRef,
      x.artifactVersion,
      x.artifactHash,
    ],
  );
  check(proof, 403);
  const {
    rows: [prior],
  } = await tx.query(
    `SELECT local_work_id,local_task_no,cross_delivery_id,handoff_key FROM torchling_governance.a_w5_cross_space_delegations
 WHERE org=$1 AND local_space_id=$2 AND endpoint_side=$3 AND (cross_delivery_id=$4 OR (handoff_key=$5 AND source_space_id=$6 AND target_space_id=$7))`,
    [
      org,
      spaceId,
      x.endpointSide,
      x.crossDeliveryId,
      x.handoffKey,
      head.source_space_id,
      head.target_space_id,
    ],
  );
  if (prior) {
    check(
      prior.handoff_key === x.handoffKey &&
        prior.cross_delivery_id === x.crossDeliveryId &&
        (target || prior.local_work_id === workId),
    );
    return {
      ok: true,
      localWorkId: prior.local_work_id,
      localTaskNo: prior.local_task_no,
      replayed: true,
    };
  }
  let local = workId;
  if (target) {
    const order = parse(orderCreate, x.order);
    check(
      order.confirmId === workId &&
        !order.draft.source &&
        !order.parentWorkId &&
        order.draft.spaceId === spaceId,
      403,
    );
    local = (await createOrder(ctx, order)).workId;
    await ensureWorkSchedule(ctx, local);
  } else {
    check(!x.order, 400);
    check((await loadOrder(ctx, local, true)).creator_id === userId, 403);
  }
  const {
    rows: [saved],
  } = await tx.query(
    `INSERT INTO torchling_governance.a_w5_cross_space_delegations(id,org,endpoint_side,local_space_id,local_work_id,local_task_no,source_space_id,target_space_id,handoff_key,cross_workflow_id,workflow_auth_version,graph_digest,cross_edge_id,cross_run_id,cross_delivery_id,approved_artifact_id,approved_artifact_version,approved_artifact_digest,created_by)
 SELECT $1,$2,$3,$4,$5,task_no,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18 FROM torchling_governance.a_w5_work_extensions WHERE work_id=$5 AND space_id=$4 AND org=$2 RETURNING local_task_no`,
    [
      randomUUID(),
      org,
      x.endpointSide,
      spaceId,
      local,
      head.source_space_id,
      head.target_space_id,
      x.handoffKey,
      proof.workflow_id,
      proof.workflow_auth_version,
      proof.graph_digest,
      proof.edge_id,
      proof.run_id,
      proof.id,
      x.artifactRef,
      x.artifactVersion,
      x.artifactHash,
      userId,
    ],
  );
  check(saved);
  return { ok: true, localWorkId: local, localTaskNo: saved.local_task_no, replayed: false };
}
