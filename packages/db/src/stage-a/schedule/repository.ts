import { createHash } from "node:crypto";
import type {
  DebugRecord,
  InferenceObservation,
  PersonalitySixDims,
  Ref,
  Scope,
  Trace,
} from "@rakazo/contracts/stage-a";
import {
  DebugRecordSchema,
  PersonalitySixDimsSchema,
  RefSchema,
  ScopeSchema,
  TraceSchema,
} from "@rakazo/contracts/stage-a";
import { z } from "zod";
import type { PoolClient } from "../../database/client.js";
import { readJsonColumn } from "../../database/json-column.js";

const snapshotSchema = z.object({ persona: DebugRecordSchema.unwrap().shape.persona });

// Call only inside the composition root's tenant transaction with a verified target.
export async function bindSchedule(tx: Pick<PoolClient, "query">, input: Scope) {
  const s = ScopeSchema.parse(input);
  await tx
    .query(
      `SELECT set_config('app.org_id',$1,true),set_config('app.bot_id',$2,true),
 set_config('app.thread_id',$3,true) WHERE current_setting('app.space_id',true)=$4
 AND current_setting('app.user_id',true)=$5`,
      [s.orgId, s.botId, s.threadId, s.spaceId, s.userId],
    )
    .then((r) => {
      if (r.rowCount !== 1) throw Error("Wrong tenant");
    });
  const key = [s.orgId, s.spaceId, s.botId];
  return {
    async currentMode() {
      const result = await tx.query(
        `SELECT personality_revision::text AS revision,six_levels,source_ref FROM torchling_governance.a_bot_mode WHERE org=$1 AND space_id=$2 AND bot_id=$3 ORDER BY personality_revision DESC LIMIT 1`,
        key,
      );
      const row = result.rows[0];
      return row
        ? {
            revision: String(row.revision),
            dims: PersonalitySixDimsSchema.parse(row.six_levels),
            source: RefSchema.parse(row.source_ref),
          }
        : null;
    },
    async appendMode(input: PersonalitySixDims, origin: Ref, previous: string): Promise<Ref> {
      const dims = PersonalitySixDimsSchema.parse(input),
        source = RefSchema.parse(origin);
      const result = await tx.query(
        `INSERT INTO torchling_governance.a_bot_mode
 (org,space_id,bot_id,changed_by,personality_revision,six_levels,preset_revision,source_ref)
 SELECT $1,$2,$3,$4,$5::bigint+1,$6::jsonb,$7,$8::jsonb
 WHERE $5::bigint=COALESCE((SELECT max(personality_revision) FROM torchling_governance.a_bot_mode WHERE org=$1 AND space_id=$2 AND bot_id=$3),0)
 RETURNING personality_revision::text AS rev`,
        [...key, s.userId, previous, JSON.stringify(dims), source.rev, JSON.stringify(source)],
      );
      if (!result.rows[0]) throw Error("Stale personality revision");
      return RefSchema.parse({
        id: s.botId,
        rev: result.rows[0].rev,
        digest: createHash("sha256").update(JSON.stringify({ dims, source })).digest("hex"),
      });
    },
    async appendTrace(
      t: Trace,
      input: DebugRecord,
      event: InferenceObservation,
      refs: {
        pin: Ref | null;
        text: Ref | null;
        snapshot: Ref & { persona?: DebugRecord["persona"] };
        attempt: string;
      },
    ) {
      const trace = TraceSchema.parse(t),
        data = DebugRecordSchema.parse(input);
      if (
        trace.turnId !== data.turnId ||
        trace.inferenceId !== data.inferenceId ||
        Boolean(refs.text) !== Boolean(data.metrics.injectedText)
      )
        throw Error("Invalid trace linkage");
      if (
        refs.text &&
        createHash("sha256")
          .update(data.metrics.injectedText ?? "")
          .digest("hex") !== refs.text.digest
      )
        throw Error("Position text mismatch");
      const view = DebugRecordSchema.parse({
        ...data,
        metrics: { ...data.metrics, injectedText: null },
      });
      await tx.query(
        `INSERT INTO torchling_governance.a_inference_trace
 (org,space_id,bot_id,uid,thread_id,inference_id,phase,turn_id,reply_id,ordinal,run_id,pin_ref,position_text_ref,metrics,snapshot_ref,wire_digest,provider_attempt)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14::jsonb,$15::jsonb,$16,$17)`,
        [
          ...key,
          s.userId,
          s.threadId,
          trace.inferenceId,
          event.phase,
          trace.turnId,
          data.replyId,
          data.ordinal,
          trace.runId,
          refs.pin,
          refs.text,
          view,
          refs.snapshot,
          event.wireDigest,
          refs.attempt,
        ],
      );
    },
    async readTurn(
      turnId: string,
      replyId: string,
      readFragment: (ref: Ref) => Promise<string>,
      inferenceId?: string,
    ) {
      const result = await tx.query(
        `SELECT inference_id,ordinal,metrics,snapshot_ref,position_text_ref,phase,provider_attempt,wire_digest,run_id FROM torchling_governance.a_inference_trace
 WHERE org=$1 AND space_id=$2 AND bot_id=$3 AND uid=$4 AND thread_id=$5 AND turn_id=$6 AND reply_id=$7
 AND ($8::text IS NULL OR inference_id=$8) ORDER BY ordinal,phase`,
        [...key, s.userId, s.threadId, turnId, replyId, inferenceId ?? null],
      );
      const records = new Map<
        string,
        { record: DebugRecord; attempt: string; digest: string; run: string }
      >();
      for (const row of result.rows) {
        const data = DebugRecordSchema.parse(row.metrics);
        if (
          data.turnId !== turnId ||
          data.replyId !== replyId ||
          data.ordinal !== row.ordinal ||
          data.inferenceId !== row.inference_id
        )
          throw Error("Invalid trace");
        const prior = records.get(data.inferenceId);
        if (row.phase === "usage") {
          if (
            !prior ||
            prior.attempt !== row.provider_attempt ||
            prior.digest !== row.wire_digest ||
            prior.run !== row.run_id ||
            prior.record.observation !== "sent" ||
            prior.record.ordinal !== data.ordinal
          )
            throw Error("Unpaired usage");
          prior.record = DebugRecordSchema.parse({
            ...prior.record,
            metrics: { ...prior.record.metrics, cacheHitTokens: data.metrics.cacheHitTokens },
          });
          continue;
        }
        if (prior) throw Error("Ambiguous observation");
        const ref = row.position_text_ref ? RefSchema.parse(row.position_text_ref) : null;
        const text = ref ? await readFragment(ref) : null;
        if (ref && (!text || createHash("sha256").update(text).digest("hex") !== ref.digest))
          throw Error("Changed position fragment");
        const snapshot = readJsonColumn(
          snapshotSchema,
          row.snapshot_ref,
          {
            table: "a_inference_trace",
            column: "snapshot_ref",
            id: data.inferenceId,
          },
          { fallback: { persona: null } },
        );
        records.set(data.inferenceId, {
          attempt: row.provider_attempt,
          digest: row.wire_digest,
          run: row.run_id,
          record: DebugRecordSchema.parse({
            ...data,
            runId: row.run_id,
            persona: snapshot.persona ?? null,
            metrics: { ...data.metrics, injectedText: text, cacheHitTokens: null },
          }),
        });
      }
      return [...records.values()].map((v) => v.record);
    },
  };
}
