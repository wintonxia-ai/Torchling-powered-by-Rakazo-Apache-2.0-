import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
} from "node:crypto";
import type {
  DebugRecord,
  ExecutionContext,
  Ref,
  UsageReceipt,
  VisionBridgeAudit,
} from "@rakazo/contracts/stage-a";
import {
  DebugPersonaSchema,
  DebugRecordSchema,
  PositionSixFieldsSchema,
  VisionBridgeAuditSchema,
} from "@rakazo/contracts/stage-a";
import type { PoolClient } from "@rakazo/db";
import { measurePosition } from "@rakazo/db";
import { append, bindSchedule } from "@rakazo/db/stage-a";
import { serializedEvidence } from "../../runtime/pi/stage-a-bridge/hooks.js";
import { reference } from "../intent/digest.js";
import type { Runtime } from "./tenant.js";
import { transaction } from "./tenant.js";
import { observeAttempt } from "./turn.js";

const derive = (key: string, id: string) =>
  createHmac("sha256", key).update(`stage-a/v1/fragment/${id}`).digest();
function seal(key: string, id: string, body: string) {
  const nonce = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", derive(key, id), nonce);
  const encrypted = Buffer.concat([cipher.update(body, "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString("base64");
}
export async function readEvidence(db: PoolClient, key: string, ref: Ref) {
  const row = (
    await db.query(
      "select detail_ref from torchling_governance.a_event where stream_id=$1 and kind='position-text' and object_ref=$1 and digest=$2 and recipient_ref=current_setting('app.user_id',true)",
      [ref.id, ref.digest],
    )
  ).rows;
  if (row.length !== 1) throw Error("岗位证据未找到");
  const raw = Buffer.from(row[0].detail_ref, "base64");
  const decipher = createDecipheriv("aes-256-gcm", derive(key, ref.id), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  const body = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString(
    "utf8",
  );
  const six = PositionSixFieldsSchema.parse(JSON.parse(body));
  return measurePosition(six, 8192).text;
}
export async function recordVisionBridgeFailure(
  r: Runtime,
  ctx: ExecutionContext,
  frozen: Omit<NonNullable<DebugRecord["persona"]>, "layer1Injected"> | null,
  visionBridge: VisionBridgeAudit,
) {
  const parsed = VisionBridgeAuditSchema.parse(visionBridge);
  const persona =
    frozen &&
    DebugPersonaSchema.parse({
      ...frozen,
      layer1Injected: false,
    });
  const record = DebugRecordSchema.parse({
    v: 1,
    entry: "management",
    replyId: ctx.trace.turnId,
    turnId: ctx.trace.turnId,
    inferenceId: ctx.trace.inferenceId,
    ordinal: 0,
    observation: "blocked",
    missingPosition: false,
    reason:
      parsed.status === "no_vision_model" ? "企业模型池无可用视觉桥接模型" : "视觉桥接解析失败",
    metrics: {
      active: null,
      activationReason: "none",
      injectedText: null,
      positionTokens: null,
      duplicateCount: null,
      cacheHitTokens: null,
      compression: "notRun",
      usedLockedVersion: null,
    },
    visionBridge: parsed,
  });
  await transaction(r.pool, ctx.scope, async (db) => {
    const repo = await bindSchedule(db, ctx.scope);
    await append(
      db,
      ctx.scope,
      ctx.trace.runId,
      ctx.trace.inferenceId,
      "vision-bridge",
      reference(ctx.trace.inferenceId, "1", parsed),
      JSON.stringify(parsed),
    );
    await repo.appendTrace(
      ctx.trace,
      record,
      { phase: "blocked", wireDigest: null },
      {
        pin: ctx.position?.primary ?? null,
        text: null,
        snapshot: {
          ...reference(ctx.trace.runId, "1", [ctx.basis, ctx.authEpoch, ctx.selectedModel]),
          persona,
        },
        attempt: randomUUID(),
      },
    );
  });
}

export function observer(
  r: Runtime,
  ctx: ExecutionContext,
  frozen: Omit<NonNullable<DebugRecord["persona"]>, "layer1Injected"> | null,
  identity: string,
  visionBridge?: VisionBridgeAudit,
) {
  const parsedVisionBridge = visionBridge ? VisionBridgeAuditSchema.parse(visionBridge) : undefined;
  // The system slot guard binds the final Layer 1 to the verified outbound bytes.
  const persona =
    frozen &&
    DebugPersonaSchema.parse({
      ...frozen,
      layer1Injected: createHash("sha256").update(identity).digest("hex") === frozen.digest,
    });
  const attempts: { body: string; id: string; inferenceId: string; ordinal: number }[] = [];
  async function persist(
    a: (typeof attempts)[number],
    receipt: UsageReceipt | null,
    cache: number | null,
  ) {
    const phase = receipt ? "usage" : "sent";
    const trace = { ...ctx.trace, inferenceId: a.inferenceId };
    const observed = serializedEvidence(a.body);
    const observedRecord = observeAttempt(
      { ...ctx, trace },
      a.body,
      {
        replyId: ctx.trace.turnId,
        ordinal: a.ordinal,
        attempt: a.id,
        operationId: ctx.trace.inferenceId,
        rootId: ctx.rootId,
        tokens: ctx.position
          ? {
              value: Math.ceil(
                Buffer.byteLength(measurePosition(ctx.position.six, ctx.position.limit).text) / 3,
              ),
              basis: "estimate",
            }
          : null,
        provider: receipt
          ? { attempt: a.id, inferenceId: a.inferenceId, cacheRead: cache }
          : undefined,
      },
      phase,
      receipt,
    );
    const record = parsedVisionBridge
      ? DebugRecordSchema.parse({ ...observedRecord, visionBridge: parsedVisionBridge })
      : observedRecord;
    await transaction(r.pool, ctx.scope, async (db) => {
      const repo = await bindSchedule(db, ctx.scope);
      const text = record.metrics.injectedText;
      const ref = text
        ? {
            id: `fragment:${a.inferenceId}`,
            rev: "1",
            digest: createHash("sha256").update(text).digest("hex"),
          }
        : null;
      if (text && ref && !receipt)
        await append(
          db,
          ctx.scope,
          ref.id,
          a.id,
          "position-text",
          ref,
          seal(r.key, ref.id, JSON.stringify(ctx.position?.six)),
        );
      if (parsedVisionBridge && !receipt && a.ordinal === 1)
        await append(
          db,
          ctx.scope,
          ctx.trace.runId,
          a.inferenceId,
          "vision-bridge",
          reference(a.inferenceId, "1", parsedVisionBridge),
          JSON.stringify(parsedVisionBridge),
        );
      await repo.appendTrace(
        trace,
        record,
        { phase, wireDigest: observed.wireDigest },
        {
          pin: ctx.position?.primary ?? null,
          text: ref,
          snapshot: {
            ...reference(trace.runId, "1", [ctx.basis, ctx.authEpoch, ctx.selectedModel]),
            persona,
          },
          attempt: a.id,
        },
      );
    });
  }
  return {
    async sent(body: string) {
      const a = {
        id: randomUUID(),
        body,
        ordinal: attempts.length + 1,
        inferenceId: attempts.length ? randomUUID() : ctx.trace.inferenceId,
      };
      attempts.push(a);
      await persist(a, null, null);
    },
    async usage(receipt: UsageReceipt, cache: number | null) {
      const a = attempts.at(-1);
      if (!a) throw Error("缺少实发记录");
      await persist(a, receipt, attempts.length === 1 ? cache : null);
    },
  };
}
