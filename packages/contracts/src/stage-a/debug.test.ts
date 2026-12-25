import { describe, expect, it } from "vitest";
import { DebugRecordSchema, VisionBridgeAuditSchema } from "./debug.js";

const baseRecord = {
  v: 1 as const,
  replyId: "turn-1",
  turnId: "turn-1",
  inferenceId: "inf-1",
  ordinal: 1,
  entry: "management" as const,
  observation: "sent" as const,
  missingPosition: false,
  reason: null,
  metrics: {
    active: null,
    activationReason: "none" as const,
    injectedText: null,
    positionTokens: null,
    duplicateCount: 0,
    cacheHitTokens: null,
    compression: "notRun" as const,
    usedLockedVersion: null,
  },
};

describe("DebugRecordSchema visionBridge compatibility", () => {
  it("parses historical rows without visionBridge", () => {
    const parsed = DebugRecordSchema.parse(baseRecord);
    expect(parsed.visionBridge).toBeUndefined();
  });

  it("parses bridged, no_vision_model, and failed visionBridge audit payloads", () => {
    const digest = "a".repeat(64);
    const bridged = DebugRecordSchema.parse({
      ...baseRecord,
      visionBridge: {
        status: "bridged",
        bridgeProvider: "openai-compatible",
        bridgeModel: "qwen3.5-plus",
        imageCount: 2,
        outputChars: 420,
        wireDigest: digest,
      },
    });
    expect(bridged.visionBridge).toEqual({
      status: "bridged",
      bridgeProvider: "openai-compatible",
      bridgeModel: "qwen3.5-plus",
      imageCount: 2,
      outputChars: 420,
      wireDigest: digest,
    });

    const missing = DebugRecordSchema.parse({
      ...baseRecord,
      observation: "blocked",
      visionBridge: { status: "no_vision_model", imageCount: 1 },
    });
    expect(missing.visionBridge).toEqual({ status: "no_vision_model", imageCount: 1 });

    const failed = DebugRecordSchema.parse({
      ...baseRecord,
      observation: "blocked",
      visionBridge: {
        status: "failed",
        bridgeProvider: "openrouter",
        bridgeModel: "openai/gpt-4o",
        imageCount: 1,
      },
    });
    expect(failed.visionBridge?.status).toBe("failed");
  });

  it("rejects malformed visionBridge payloads", () => {
    expect(() =>
      VisionBridgeAuditSchema.parse({
        status: "invalid",
        imageCount: 1,
      }),
    ).toThrow();
    expect(() =>
      VisionBridgeAuditSchema.parse({
        status: "bridged",
        imageCount: 1,
        wireDigest: "not-a-sha256",
      }),
    ).toThrow();
    expect(() =>
      VisionBridgeAuditSchema.parse({
        status: "bridged",
        imageCount: -1,
      }),
    ).toThrow();
    expect(() =>
      VisionBridgeAuditSchema.parse({
        status: "bridged",
        imageCount: 1,
        extraField: true,
      }),
    ).toThrow();
  });
});
