import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Pool, PrismaClient } from "@rakazo/db";
import { contentEncryptionOf } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import type { LocalGrant } from "../../torchling/execution/local-orca-adapter.js";
import {
  dispatchLocalWork,
  pollLocalWork,
  validateLocalWork,
  verifyLocalGrant,
  workBody,
} from "../../torchling/execution/local-orca-adapter.js";
import type { Inventory } from "../../torchling/execution/local-orca-policy.js";
import { id, snapshot } from "../../torchling/execution/model.js";
import { reviewReceipt } from "../../torchling/execution/receipt.js";
import { appendEvent, beginAttempt } from "../../torchling/wave5/execution-trace.js";
import { taskGate } from "../../torchling/wave5/object-grants.js";
import { bindWavePool, forgetWavePool } from "../../torchling/wave5/pool-role.js";
import { refreshReminders } from "../../torchling/wave5/reminder-scheduler.js";
import { ensureWorkSchedule } from "../../torchling/wave5/schedule-projection.js";
import { reviewFailure } from "../governance/terminal-review.js";
import type { SessionFor } from "../torchling-devices/local-orca.js";
import { localRoute } from "../torchling-devices/local-orca.js";
import { assertLocalStart } from "../torchling-devices/runtime.js";
import { authorizeReadOnly, wavePool } from "./access.js";
import { bindWorkLifecycle } from "./changes.js";
import type { Tx } from "./model.js";
import { check, hash, uuid } from "./model.js";
import { content } from "./storage.js";

const rev = z.int32().positive(),
  positive = z.int().positive();
const reserve = z.strictObject({
  requestId: uuid,
  expectedRevision: rev,
  path: z.literal("orca_local"),
  deviceId: id,
  bindingId: uuid,
  bindingVersion: positive,
});
const pin = z.strictObject({
  expectedRevision: rev,
  attemptId: uuid,
  routeId: uuid,
  generation: positive,
  fence: positive,
});
const dispatch = pin.extend({
  grantId: uuid,
  grantVersion: positive,
  rootRef: z.uuidv4(),
  action: z.literal("execute_local"),
});
type Proof = {
  host: LocalGrant;
  spec: Record<string, string>;
  deviceId: string;
  botId: string;
  bindingId: string;
  bindingVersion: number;
  rootRef: string;
  actions: "execute_local"[];
  localRunId: string;
  orcaSessionId: string;
  workerDispatchId: string;
  workerTaskId: string;
  dispatchState: string;
  lastSequence: number;
  baseline: Inventory;
  outputExcerpt: string;
  snapshot: unknown;
  code?: string;
};
export function bindWave5Execution() {
  bindWorkLifecycle({
    async reviewer(ctx, id, next) {
      await ensureWorkSchedule(ctx, id);
      check(
        (
          await ctx.tx.query(
            "UPDATE torchling_governance.a_w5_work_schedules SET reviewer_id=$2,updated_at=now() WHERE work_id=$1",
            [id, next],
          )
        ).rowCount === 1,
      );
      await refreshReminders(ctx, [{ objectType: "task", objectId: id }], "reviewer_changed");
    },
    async approved(ctx, id) {
      await ctx.tx.query(
        "UPDATE torchling_governance.a_w5_work_schedules SET work_status='approved',updated_at=now() WHERE work_id=$1",
        [id],
      );
      await refreshReminders(ctx, [{ objectType: "task", objectId: id }], "approved", true);
    },
  });
}
export function mountTorchlingWorkExecution(
  app: Hono,
  pool: Pool,
  origin: string,
  sessionFor: SessionFor,
  prisma: PrismaClient,
) {
  const path = "/api/v1/torchling/work/:workId/execution";
  const query =
    "SELECT torchling_governance.execution_dispatch_commit($1,$2,$3,$4,$5,$6::jsonb,$7) AS value";
  const handler = (action: "view" | "reserve" | "dispatch" | "sync" | "cancel") =>
    localRoute(pool, origin, sessionFor, async ({ org, actor, sessionId, c, body }) => {
      const workId = uuid.parse(c.req.param("workId")),
        spaceId = actor.spaceId;
      const executionContext = async (tx: Tx) => {
        if (!wavePool(pool)) return;
        await tx.query("SET LOCAL lock_timeout='4s'");
        await bindWavePool(pool, tx);
        const ctx = await authorizeReadOnly(
          tx,
          { org, spaceId, userId: actor.userId },
          contentEncryptionOf(prisma)?.ring,
        );
        await taskGate(ctx, workId);
        return ctx;
      };
      const scope = [org, spaceId, actor.userId, sessionId, workId];
      // Only open fields from the verified database snapshot. Bind every field
      // to this tenant and work ID, including when reconciling the file digest.
      const openOrder = async (spec: Proof["spec"]) => {
        if (spec.workId !== workId) throw Error("Work snapshot mismatch");
        const { open } = content(
          { org, spaceId, ring: contentEncryptionOf(prisma)?.ring },
          "work_orders",
          workId,
        );
        const order = { ...spec };
        for (const column of ["title", "objective", "scope", "deliverable", "criteria"]) {
          const field = z.string().parse(spec[column]);
          const value = await open(column, field);
          order[column] = value.startsWith("\\") ? `\\${value}` : value;
        }
        return order;
      };
      if (action === "view")
        return (
          await pool.query(
            "SELECT torchling_governance.execution_local_view($1,$2,$3,$4,$5) AS value",
            scope,
          )
        ).rows[0]?.value;
      if (action === "reserve") {
        const r = reserve.parse(body);
        const tx = await pool.connect();
        let committed = false,
          discard = false;
        try {
          await tx.query("BEGIN");
          const ctx = await executionContext(tx);
          const reservation = (
            await tx.query(
              "SELECT torchling_governance.execution_record($1,$2,$3,$4,$5,$6,'reserve',$7,$8,$9,$10,$11) AS value",
              [
                ...scope,
                r.expectedRevision,
                r.requestId,
                r.path,
                r.deviceId,
                r.bindingId,
                r.bindingVersion,
              ],
            )
          ).rows[0]?.value;
          if (!reservation || reservation.code) return reservation;
          // execution_record holds the order lock and checks the actor and digest.
          // Reject invalid plaintext in this transaction so no route survives.
          const {
            rows: [stored],
          } = await tx.query(
            'SELECT id AS "workId",title,objective,scope,deliverable,criteria FROM torchling_governance.work_orders WHERE id=$1 AND org=$2 AND space_id=$3 AND creator_id=$4',
            [workId, org, spaceId, actor.userId],
          );
          if (!stored || !workBody.safeParse(await openOrder(stored)).success)
            return { code: "UNSUPPORTED_LOCAL_ORDER" };
          if (ctx && !reservation.replayed)
            await beginAttempt(ctx, workId, {
              attemptId: uuid.parse(reservation.attemptId),
              dispatchId: r.requestId,
              runId: `local:${reservation.attemptId}`,
              execPath: "local_runtime",
              bindingId: r.bindingId,
              bindingVersion: r.bindingVersion,
              expectedRevision: r.expectedRevision,
            });
          await tx.query("COMMIT");
          committed = true;
          return reservation;
        } finally {
          if (!committed)
            try {
              await tx.query("ROLLBACK");
            } catch {
              discard = true;
            }
          forgetWavePool(tx);
          tx.release(discard);
        }
      }
      const p = action === "dispatch" ? dispatch.parse(body) : pin.parse(body),
        args = [...scope, JSON.stringify(p)];
      if (action === "dispatch") {
        const check = (await pool.query(query, [...args, "inspect"])).rows[0]?.value;
        if (!check || check.code) return check;
        try {
          await verifyLocalGrant(check.host);
        } catch (error) {
          if (!(error instanceof Error)) throw error;
          return { code: "TARGET_OFFLINE" };
        }
        try {
          const order = await openOrder(check.spec);
          validateLocalWork(check.host, p.attemptId, order);
          const review = await pool
            .query("SELECT torchling_governance.review_terminal($1,$2,$3::jsonb,$4) AS decision", [
              sessionId,
              p.attemptId,
              JSON.stringify(p),
              JSON.stringify(order),
            ])
            .catch(() => ({ rows: [] as { decision: string }[] }));
          const issue = reviewFailure(review.rows[0]?.decision);
          if (issue) return { ...issue, botId: order.botId, attempt: p.attemptId, workId };
        } catch (error) {
          if (!(error instanceof Error)) throw error;
          return { code: "INVALID_WORKSPACE_OR_ORDER" };
        }
        const value = (await pool.query(query, [...args, "queue"])).rows[0]?.value;
        if (!value || value.code) return value;
      }
      // Only the insert winner can attempt the external side effect. Locks span
      // the last preflight, bounded command and receipt. An ambiguous failure
      // leaves the durable reservation occupied, never eligible for redispatch.
      const tx = await pool.connect();
      let committed = false,
        discard = false;
      try {
        await tx.query("BEGIN ISOLATION LEVEL READ COMMITTED");
        const ctx = await executionContext(tx);
        const launch = action === "dispatch";
        const proof = (
          await tx.query<{ value: Proof }>(query, [...args, launch ? "launch" : action])
        ).rows[0]?.value;
        if (!proof || proof.code) return proof;
        if (action === "cancel" && !proof.host) {
          await tx.query("COMMIT");
          committed = true;
          return proof;
        }
        const { host, deviceId, botId, bindingId, bindingVersion, rootRef, actions } = proof;
        const grantExpiresAt = Date.parse(host.expires_at),
          snap = snapshot.parse(proof.snapshot);
        await assertLocalStart(
          tx,
          {
            org,
            spaceId,
            sessionId,
            botId,
            deviceId,
            bindingId,
            bindingVersion,
            rootRef,
            action: "execute_local",
          },
          { deviceId, instanceKey: host.instance_key, orcaBotKey: host.orca_bot_key },
          {
            spaceId,
            bindingId,
            rootRef,
            actions,
            expiresAt: new Date(grantExpiresAt),
            revokedAt: null,
          },
        );
        const previous = { localRunId: proof.localRunId, orcaSessionId: proof.orcaSessionId };
        const result = launch
          ? await dispatchLocalWork(host, p.attemptId, await openOrder(proof.spec), async () => {
              // Re-run execution_record, device_current_binding, directory_matches
              // and the live host join under the original launch transaction locks.
              const current = (await tx.query<{ value: Proof }>(query, [...args, "launch"])).rows[0]
                ?.value;
              return isDeepStrictEqual(current, proof);
            })
          : await pollLocalWork(
              host,
              p.attemptId,
              await openOrder(proof.spec),
              {
                ...previous,
                workerDispatchId: proof.workerDispatchId,
                workerTaskId: proof.workerTaskId,
              },
              action === "cancel",
              proof.baseline,
            );
        if (result.kind === "running" && proof.dispatchState === "running")
          return { dispatchState: "running" };
        const kind = result.kind,
          eventSeq = proof.lastSequence + 1,
          now = Date.now(),
          evidenceId = randomUUID(),
          producer = result.localRunId.startsWith("restricted_run:")
            ? "restricted-worker"
            : "orca-cli",
          instanceId = host.runtime_id;
        const verdict = reviewReceipt(
          { ...snap, org, spaceId, evidenceId },
          {
            now,
            evidenceId,
            grantExpiresAt,
            producer,
            instanceId,
            previous: null,
            pinned: launch ? null : { path: "orca_local", ...previous },
            lastSequence: eventSeq - 1,
            event: {
              org,
              spaceId,
              producer,
              instanceId,
              kind,
              eventSeq,
              eventKey: `${p.attemptId}:${eventSeq}`,
              attemptId: p.attemptId,
              workId,
              revision: p.expectedRevision,
              generation: p.generation,
              fence: p.fence,
              occurredAt: now,
              expiresAt: grantExpiresAt,
              bodyHash: hash(result, host.harness, botId),
              run: {
                path: "orca_local",
                localRunId: result.localRunId,
                orcaSessionId: result.orcaSessionId,
              },
            },
          },
        );
        if (verdict.record.receipt !== "recorded") return null;
        const saved = (
          await tx.query(
            "SELECT torchling_governance.execution_receipt_ingest($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb) AS value",
            [
              ...args,
              JSON.stringify({
                ...result,
                harness: host.harness,
                kind,
                eventSeq,
                evidenceId,
                instanceId,
                payloadHash: verdict.record.payloadHash,
              }),
            ],
          )
        ).rows[0]?.value;
        if (!saved || saved.code) return saved;
        if (ctx)
          await appendEvent(ctx, workId, p.attemptId, {
            eventId: evidenceId,
            seq: eventSeq,
            eventKind: kind,
            nodeKey: instanceId,
            execState:
              kind === "failed"
                ? "failed"
                : kind === "cancelled"
                  ? "stopped"
                  : kind === "completed"
                    ? "succeeded_undelivered"
                    : "running",
          });
        await tx.query("COMMIT");
        committed = true;
        return saved;
      } finally {
        if (!committed)
          try {
            await tx.query("ROLLBACK");
          } catch {
            discard = true;
          }
        forgetWavePool(tx);
        tx.release(discard);
      }
    });
  app.get(path, handler("view"));
  for (const name of ["reserve", "dispatch", "sync", "cancel"] as const)
    app.post(`${path}/${name}`, handler(name));
}
