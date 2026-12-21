import {
  externalId,
  inboundEvent,
  noPrecheckedDisclaimer,
} from "@rakazo/contracts/external-ai-org";
import { abortableDelay } from "@rakazo/core";
import { dedicatedProcedures } from "@rakazo/db/external-ai-org";
import { run } from "graphile-worker";
import type { Pool } from "pg";
import { z } from "zod";
import type { Completion } from "./external.js";

const receipt = z.strictObject({ org: externalId, dispatchId: z.uuid() });
const review = z.strictObject({
  summary: z.string().min(1).max(2000),
  flags: z.array(z.string().max(240)).max(32),
  requestMoreEvidence: z.string().max(2000).nullable(),
});
export async function reviewEvent(
  pool: Pool,
  org: string,
  payload: unknown,
  complete: Completion,
  stop: AbortSignal,
) {
  const data = receipt.parse(payload);
  if (data.org !== org) throw Error("Wrong review host");
  const call = async (result: unknown) =>
    (
      await pool.query("SELECT torchling_governance.external_review($1,$2,$3) AS work", [
        org,
        data.dispatchId,
        result,
      ])
    ).rows[0]?.work;
  const raw = await call(null);
  if (!raw) return;
  const work = z
    .strictObject({
      event: inboundEvent,
      botId: externalId,
      boundSkillIds: z.array(externalId),
      bundle: z.unknown(),
    })
    .parse(raw);
  const procedures = dedicatedProcedures(work.bundle, work.boundSkillIds);
  if (!procedures.length || !noPrecheckedDisclaimer(work.event))
    throw Error("Unavailable reviewer");
  const { value } = await complete(
    { botId: work.botId, procedures, event: work.event },
    0,
    AbortSignal.any([stop, AbortSignal.timeout(60_000)]),
  );
  const output = review.safeParse(value);
  if (!output.success) throw Error("Invalid initial review");
  await call(output.data);
}

async function publishReviews(
  pool: Pool,
  org: string,
  stop: AbortSignal,
  poll: number,
  warn: () => void,
) {
  while (!stop.aborted) {
    try {
      const result = await pool.query(
        `WITH due AS MATERIALIZED (
     SELECT torchling_governance.external_next_review($1::text) AS id)
     SELECT graphile_worker.add_job('external.review',json_build_object('org',$1::text,'dispatchId',id),
      job_key:='external-review:'||id::text,max_attempts:=8) FROM due WHERE id IS NOT NULL`,
        [org],
      );
      if (result.rowCount) continue;
    } catch {
      if (!stop.aborted) warn();
    }
    await abortableDelay(poll, stop);
  }
}

export async function runExternalReviews(
  pool: Pool,
  org: string,
  complete: Completion,
  stop: AbortSignal,
  pollInterval: number,
  warn: () => void,
) {
  while (!stop.aborted) {
    try {
      const runner = await run({
        pgPool: pool,
        concurrency: 1,
        pollInterval,
        noHandleSignals: true,
        taskList: {
          "external.review": async (payload) => reviewEvent(pool, org, payload, complete, stop),
        },
      });
      const halt = () => {
        void runner.stop().catch(warn);
      };
      stop.addEventListener("abort", halt, { once: true });
      if (stop.aborted) halt();
      const stopped = new AbortController();
      const publishing = publishReviews(
        pool,
        org,
        AbortSignal.any([stop, stopped.signal]),
        pollInterval,
        warn,
      );
      try {
        await runner.promise;
      } finally {
        stopped.abort();
        await publishing;
        stop.removeEventListener("abort", halt);
      }
    } catch {
      if (!stop.aborted) warn();
    }
    await abortableDelay(5000, stop);
  }
}
