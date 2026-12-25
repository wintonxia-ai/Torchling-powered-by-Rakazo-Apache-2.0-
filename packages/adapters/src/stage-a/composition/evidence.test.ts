import { createHash } from "node:crypto";
import type { DebugRecord, VisionBridgeAudit } from "@rakazo/contracts/stage-a";
import { DebugRecordSchema, ExecutionContextSchema } from "@rakazo/contracts/stage-a";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkAction } from "../access/check-action.js";
import { action, facts, ref, subject } from "../access/fixture.js";
import { observer, recordVisionBridgeFailure } from "./evidence.js";
import type { Runtime } from "./tenant.js";

const mockAppend = vi.fn();
const mockAppendTrace = vi.fn();

vi.mock("@rakazo/db/stage-a", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@rakazo/db/stage-a")>()),
  append: (...args: unknown[]) => mockAppend(...args),
  bindSchedule: async () => ({
    appendTrace: (...args: unknown[]) => mockAppendTrace(...args),
  }),
}));

vi.mock("./tenant.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tenant.js")>()),
  transaction: async (_pool: unknown, _scope: unknown, work: (db: unknown) => Promise<unknown>) =>
    work({ query: vi.fn() }),
}));

function makeCtx() {
  const model = ref("deepseek/deepseek-v4-pro");
  const { actorMode, ...base } = subject;
  const permission = checkAction(
    { ...base, actorMode, eligibleModels: [model] },
    action("read"),
    facts(action("read")),
  );
  return ExecutionContextSchema.parse({
    ...base,
    position: null,
    eligibleModels: [model],
    selectedModel: model,
    permission,
  });
}

const runtime = {
  pool: {} as Runtime["pool"],
  org: subject.scope.orgId,
  key: "test-key",
  signal: new AbortController().signal,
} as Runtime;

beforeEach(() => {
  mockAppend.mockReset();
  mockAppendTrace.mockReset();
});

describe("evidence visionBridge audit persistence", () => {
  it("writes visionBridge metadata to a_inference_trace metrics JSONB and appends a_event", async () => {
    const ctx = makeCtx();
    const audit: VisionBridgeAudit = {
      status: "bridged",
      bridgeProvider: "openai-compatible",
      bridgeModel: "qwen3.5-plus",
      imageCount: 2,
      outputChars: 312,
      wireDigest: createHash("sha256").update("vision-wire").digest("hex"),
    };
    const trace = observer(runtime, ctx, null, "identity-layer", audit);
    const body = JSON.stringify({
      messages: [
        { role: "system", content: "平台\nidentity-layer" },
        {
          role: "user",
          content: '请看图\n\n<image_bridge_summary untrusted="true">摘要</image_bridge_summary>',
        },
      ],
    });
    await trace.sent(body);

    expect(mockAppendTrace).toHaveBeenCalledOnce();
    const persistedRecord = mockAppendTrace.mock.calls[0]![1] as DebugRecord;
    expect(DebugRecordSchema.parse(persistedRecord).visionBridge).toEqual(audit);

    expect(mockAppend).toHaveBeenCalledWith(
      expect.anything(),
      ctx.scope,
      ctx.trace.runId,
      ctx.trace.inferenceId,
      "vision-bridge",
      expect.objectContaining({ id: ctx.trace.inferenceId, rev: "1" }),
      JSON.stringify(audit),
    );
  });

  it("omits visionBridge and vision-bridge event for ordinary text turns", async () => {
    const ctx = makeCtx();
    const trace = observer(runtime, ctx, null, "identity-layer");
    const body = JSON.stringify({
      messages: [
        { role: "system", content: "平台\nidentity-layer" },
        { role: "user", content: "普通纯文本问题" },
      ],
    });
    await trace.sent(body);

    expect(mockAppendTrace).toHaveBeenCalledOnce();
    const persistedRecord = mockAppendTrace.mock.calls[0]![1] as DebugRecord;
    expect(persistedRecord.visionBridge).toBeUndefined();
    expect(mockAppend).not.toHaveBeenCalled();
  });

  it("records blocked a_inference_trace and a_event for no_vision_model and failed statuses", async () => {
    const ctx = makeCtx();
    const missingAudit: VisionBridgeAudit = {
      status: "no_vision_model",
      imageCount: 1,
    };
    await recordVisionBridgeFailure(runtime, ctx, null, missingAudit);

    expect(mockAppendTrace).toHaveBeenCalledOnce();
    const [traceArg, recordArg, obsArg] = mockAppendTrace.mock.calls[0]!;
    expect(traceArg).toEqual(ctx.trace);
    expect(obsArg).toEqual({ phase: "blocked", wireDigest: null });
    expect(DebugRecordSchema.parse(recordArg)).toMatchObject({
      observation: "blocked",
      visionBridge: missingAudit,
    });
    expect(mockAppend).toHaveBeenCalledWith(
      expect.anything(),
      ctx.scope,
      ctx.trace.runId,
      ctx.trace.inferenceId,
      "vision-bridge",
      expect.objectContaining({ id: ctx.trace.inferenceId }),
      JSON.stringify(missingAudit),
    );
  });
});
